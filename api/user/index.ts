/**
 * /api/user:
 *  - POST   — Internal upsert of a Strava-linked user + session mint (Bearer
 *             INTERNAL_USER_UPSERT_SECRET; server-to-server / tooling only).
 *  - DELETE — Self-serve account deletion for the authenticated user. Cascades
 *             clear out challenges they created, participations, taunts, push
 *             subscriptions, Strava tokens, and their sessions. Strava is
 *             deauthorized first if we still hold a token for them.
 */
import { timingSafeEqual } from 'node:crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { Prisma } from '@prisma/client';
import { createLogger } from '../../server/logger.js';
import { createFreshPrismaClient } from '../../server/prisma.js';
import { applyCors } from '../../server/cors.js';
import {
  REFRESH_TOKEN_TTL_MS,
  hashOpaqueToken,
  randomTokenUrlSafe,
  signAccessToken,
  ACCESS_TOKEN_TTL_SEC,
} from '../../server/authTokens.js';
import { rateLimitAsync, getClientIp } from '../../server/rateLimit.js';
import { initObservability } from '../../server/observability.js';
import { resolveBearerUserId } from '../../server/authSession.js';
import { applyOptionalInsecureTlsFromEnv } from '../../server/optionalInsecureTls.js';
import { encryptTokens, decryptTokens } from '../../server/stravaTokenCrypto.js';

const log = createLogger('api/user');

type PostBody = {
  name?: string;
  email?: string;
  image?: string;
  stravaId?: string;
  stravaTokens?: {
    access_token?: string;
    refresh_token?: string;
    expires_at?: number;
    expires_in?: number;
  };
};

function constantTimeEqualString(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

function jsonAccessToken(tokens: unknown): string | undefined {
  let plain: unknown = tokens;
  try {
    plain = decryptTokens(tokens);
  } catch {
    return undefined;
  }
  if (plain && typeof plain === 'object' && 'access_token' in plain) {
    const t = (plain as { access_token?: unknown }).access_token;
    return typeof t === 'string' ? t : undefined;
  }
  return undefined;
}

async function handleDelete(req: VercelRequest, res: VercelResponse) {
  const ip = getClientIp(req);
  const rl = await rateLimitAsync(`accountDelete:${ip}`, { limit: 5, windowMs: 60_000 });
  if (!rl.ok) return res.status(429).json({ error: 'Too many requests' });

  applyOptionalInsecureTlsFromEnv();
  const prisma = createFreshPrismaClient();
  try {
    const userId = await resolveBearerUserId(prisma, req);
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, stravaTokens: true },
    });
    if (!user) return res.status(404).json({ error: 'User not found' });

    /* Best-effort Strava deauthorization so we don't leave orphan grants. */
    const accessToken = jsonAccessToken(user.stravaTokens);
    if (accessToken) {
      try {
        const deauthRes = await fetch('https://www.strava.com/oauth/deauthorize', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ access_token: accessToken }),
        });
        if (!deauthRes.ok) {
          log.warn('Strava deauthorize non-OK during account delete', deauthRes.status);
        }
      } catch (deauthError) {
        log.warn('Strava deauthorize failed during account delete', deauthError);
      }
    }

    /**
     * Cascade order:
     *   activities → participations → taunts → push subs → sessions → user
     * Prisma `onDelete: Cascade` already handles most of these, but we run the
     * deletes explicitly to make the audit log clear and so the transaction
     * fails closed if any one step errors out.
     */
    await prisma.$transaction([
      prisma.activity.deleteMany({ where: { userId } }),
      prisma.challengeTaunt.deleteMany({ where: { userId } }),
      prisma.pushSubscription.deleteMany({ where: { userId } }),
      prisma.participation.deleteMany({ where: { userId } }),
      /* Challenges created by this user — cascades drop their participations / taunts / activities. */
      prisma.challenge.deleteMany({ where: { creatorId: userId } }),
      prisma.session.deleteMany({ where: { userId } }),
      prisma.account.deleteMany({ where: { userId } }),
      prisma.user.update({
        where: { id: userId },
        data: { stravaTokens: Prisma.DbNull },
      }),
      prisma.user.delete({ where: { id: userId } }),
    ]);

    log.info('account deleted', { userId });
    return res.status(200).json({ ok: true });
  } catch (err) {
    log.error('account delete failed', err);
    return res.status(500).json({ error: 'Failed to delete account' });
  } finally {
    await prisma.$disconnect().catch(() => {});
  }
}

async function handlePost(req: VercelRequest, res: VercelResponse) {
  const ip = getClientIp(req);
  const rl = await rateLimitAsync(`internalUserUpsert:${ip}`, { limit: 10, windowMs: 60_000 });
  if (!rl.ok) return res.status(429).json({ error: 'Too many requests' });

  const secret = process.env.INTERNAL_USER_UPSERT_SECRET?.trim();
  if (!secret || secret.length < 24) {
    log.warn('INTERNAL_USER_UPSERT_SECRET missing or too short (need >= 24 chars) — refusing user upsert');
    return res.status(503).json({ error: 'User upsert is not configured' });
  }

  const authHeader = req.headers.authorization;
  const provided = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : '';
  if (!provided || !constantTimeEqualString(secret, provided)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const body = (req.body ?? {}) as PostBody;
  const { name, email, image, stravaId, stravaTokens } = body;

  if (!stravaId || !stravaTokens?.access_token || !stravaTokens?.refresh_token) {
    return res.status(400).json({ error: 'stravaId, access_token, and refresh_token are required' });
  }

  const prisma = createFreshPrismaClient();

  try {
    const tokens = encryptTokens({
      access_token: stravaTokens.access_token,
      refresh_token: stravaTokens.refresh_token,
      expires_at: stravaTokens.expires_at,
      expires_in: stravaTokens.expires_in,
    }) as Prisma.InputJsonValue;

    const user = await prisma.user.upsert({
      where: { stravaId: String(stravaId) },
      create: {
        name: name || 'Strava User',
        email: email || null,
        image: image || null,
        stravaId: String(stravaId),
        stravaTokens: tokens,
      },
      update: {
        name: name || 'Strava User',
        email: email || null,
        image: image || null,
        stravaTokens: tokens,
      },
    });

    const refreshPlain = randomTokenUrlSafe(32);
    const refreshExpiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_MS);

    const session = await prisma.session.create({
      data: {
        userId: user.id,
        refreshTokenHash: hashOpaqueToken(refreshPlain),
        refreshExpiresAt,
      },
    });

    const accessToken = signAccessToken({ userId: user.id, sessionId: session.id });

    return res.status(200).json({
      accessToken,
      refreshToken: refreshPlain,
      expiresIn: ACCESS_TOKEN_TTL_SEC,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        image: user.image,
        stravaId: user.stravaId,
        hasStravaLink: true,
      },
    });
  } catch (err) {
    log.error('POST failed', err);
    return res.status(500).json({ error: 'Failed to create session' });
  } finally {
    await prisma.$disconnect().catch(() => {});
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  initObservability();
  applyCors(req, res);
  res.setHeader('Access-Control-Allow-Methods', 'POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method === 'POST') {
    return handlePost(req, res);
  }

  if (req.method === 'DELETE') {
    return handleDelete(req, res);
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
