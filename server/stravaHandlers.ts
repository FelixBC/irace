import type { VercelRequest, VercelResponse } from '@vercel/node';
import { Prisma, type ChallengeStatus, type Sport } from '@prisma/client';
import { normalizeSports } from './normalizeSports.js';
import { closeChallengeIfEnded, maybeMarkParticipantFinished } from './challengeLifecycle.js';
import { getValidStravaAccessToken } from './stravaTokenRefresh.js';
import { createFreshPrismaClient } from './prisma.js';
import { applyOptionalInsecureTlsFromEnv } from './optionalInsecureTls.js';
import { createLogger } from './logger.js';
import { mapStravaActivityTypeToSport } from '../shared/stravaSportType.js';
import { resolveBearerUserId } from './authSession.js';
import { applyCors } from './cors.js';
import { fetchRecentSanitizedActivities } from './stravaActivities.js';
import { rateLimitAsync, getClientIp } from './rateLimit.js';
import { decryptTokens } from './stravaTokenCrypto.js';
import {
  hasCountedActivity,
  recordCountedActivity,
  purgeUserStravaData,
  purgeExpiredActivities,
  RETENTION_DAYS,
} from './stravaLedger.js';

const log = createLogger('stravaSync');

type StravaActivitySummary = {
  id: number;
  type?: string;
  sport_type?: string;
  distance: number;
  moving_time: number;
  start_date: string;
};

function activitySportKey(activity: StravaActivitySummary): string | undefined {
  return activity.sport_type || activity.type;
}

type SyncBody = {
  challengeId?: string;
  /** Unix seconds. Strava activities older than this are fetched next. Omit on the first call. */
  cursor?: number;
  /** Max activities per batch (server clamps to [1, 50]). */
  pageSize?: number;
};

const DEFAULT_PAGE_SIZE = 30;
const MAX_PAGE_SIZE = 50;

function jsonAccessToken(tokens: unknown): string | undefined {
  let plain: unknown;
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

export async function handleStravaSync(req: VercelRequest, res: VercelResponse) {
  applyCors(req, res);
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  log.debug('request', req.method);

  if (req.method !== 'POST') {
    log.warn('method not allowed', req.method);
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const ip = getClientIp(req);
  const rl = await rateLimitAsync(`stravaSync:${ip}`, { limit: 30, windowMs: 60_000 });
  if (!rl.ok) {
    return res.status(429).json({ error: 'Too many requests' });
  }

  try {
    const body = (req.body ?? {}) as SyncBody;
    const challengeId = typeof body.challengeId === 'string' ? body.challengeId : undefined;
    const requestedPageSize = typeof body.pageSize === 'number' && Number.isFinite(body.pageSize)
      ? Math.max(1, Math.min(MAX_PAGE_SIZE, Math.floor(body.pageSize)))
      : DEFAULT_PAGE_SIZE;
    const cursorBefore =
      typeof body.cursor === 'number' && Number.isFinite(body.cursor) && body.cursor > 0
        ? Math.floor(body.cursor)
        : undefined;

    applyOptionalInsecureTlsFromEnv();

    const prisma = createFreshPrismaClient();

    try {
      log.debug('db connected');

      const userId = await resolveBearerUserId(prisma, req);
      if (!userId) {
        return res.status(401).json({ error: 'Unauthorized' });
      }

      log.debug('sync start', { userId, challengeId });

      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, stravaTokens: true, stravaId: true },
      });

      if (!user) {
        return res.status(404).json({ error: 'User not found' });
      }

      if (!user.stravaTokens) {
        return res.status(400).json({ error: 'User not connected to Strava' });
      }

      const accessToken = await getValidStravaAccessToken(prisma, user);

      type ChallengeForSync = {
        id: string;
        sports: Sport[];
        startDate: Date;
        endDate: Date;
        sportGoals: Prisma.JsonValue | null;
        status: ChallengeStatus;
      };
      let challenge: ChallengeForSync | null = null;
      if (challengeId) {
        challenge = await prisma.challenge.findUnique({
          where: { id: challengeId },
          select: {
            id: true,
            sports: true,
            startDate: true,
            endDate: true,
            sportGoals: true,
            status: true,
          },
        });
        if (!challenge) {
          return res.status(404).json({ error: 'Challenge not found' });
        }
        const participation = await prisma.participation.findUnique({
          where: { userId_challengeId: { userId, challengeId } },
          select: { id: true },
        });
        if (!participation) {
          return res.status(403).json({ error: 'Not a participant in this challenge' });
        }
      }

      log.debug('fetching Strava activities batch', { cursorBefore, pageSize: requestedPageSize });
      const fetchParams = new URLSearchParams({ per_page: String(requestedPageSize) });
      if (cursorBefore) fetchParams.set('before', String(cursorBefore));
      /* If we're scoped to a challenge, never look further back than its start date. */
      if (challenge) {
        const challengeAfterSec = Math.floor(new Date(challenge.startDate).getTime() / 1000);
        fetchParams.set('after', String(challengeAfterSec));
      }
      const activitiesResponse = await fetch(
        `https://www.strava.com/api/v3/athlete/activities?${fetchParams.toString()}`,
        { headers: { Authorization: `Bearer ${accessToken}` } }
      );

      if (!activitiesResponse.ok) {
        log.error('Strava activities fetch failed', activitiesResponse.status);
        return res.status(502).json({ error: 'Failed to fetch Strava activities' });
      }

      const activities = (await activitiesResponse.json()) as StravaActivitySummary[];
      log.debug('activities fetched', activities.length);

      /* Strava returns newest-first; nextCursor = oldest activity in this batch. */
      let nextCursor: number | undefined;
      const done = activities.length < requestedPageSize;
      if (!done && activities.length > 0) {
        const oldest = activities[activities.length - 1];
        const oldestSec = Math.floor(new Date(oldest.start_date).getTime() / 1000);
        nextCursor = oldestSec;
      }

      let relevantActivities = activities;
      if (challenge) {
        const challengeStartDate = new Date(challenge.startDate);
        const challengeEndDate = new Date(challenge.endDate);
        const challengeSports = normalizeSports(challenge.sports);

        relevantActivities = activities.filter((activity) => {
          const activityDate = new Date(activity.start_date);
          const isInDateRange = activityDate >= challengeStartDate && activityDate <= challengeEndDate;
          const mapped = mapStravaActivityTypeToSport(activitySportKey(activity));
          const isRelevantSport = challengeSports.includes(mapped);
          return isInDateRange && isRelevantSport;
        });

        log.debug('filtered for challenge', relevantActivities.length);
      }

      let syncedCount = 0;
      let totalDistance = 0;

      for (const activity of relevantActivities) {
        try {
          /* Dedup against the ledger, not the Activity cache: cached rows are purged
             after 7 days, so a cache miss does not mean "never counted". */
          if (await hasCountedActivity(prisma, String(activity.id))) {
            continue;
          }

          const sport = mapStravaActivityTypeToSport(activitySportKey(activity));
          const distance = activity.distance / 1000;
          const duration = activity.moving_time;

          const { counted } = await recordCountedActivity(prisma, {
            stravaActivityId: String(activity.id),
            userId,
            credits: challengeId ? { [challengeId]: distance } : {},
          });
          if (!counted) continue;

          await prisma.activity.create({
            data: {
              stravaActivityId: String(activity.id),
              userId,
              challengeId: challengeId || null,
              sport,
              distance,
              duration,
              date: new Date(activity.start_date),
              synced: true,
            },
          });

          totalDistance += distance;
          syncedCount += 1;
        } catch (activityError) {
          log.error('activity processing error', activity.id, activityError);
        }
      }

      if (challengeId && syncedCount > 0) {
        await prisma.$transaction(async (tx) => {
          const ended = await closeChallengeIfEnded(tx, challengeId);
          if (!ended) {
            await tx.participation.updateMany({
              where: { userId, challengeId },
              data: {
                currentDistance: { increment: totalDistance },
                lastActivityDate: new Date(),
              },
            });
            await maybeMarkParticipantFinished(tx, { challengeId, userId });
            log.info('participation distance updated', {
              userId,
              challengeId,
              deltaKm: totalDistance.toFixed(2),
            });
          }
        });
      }

      log.info('sync batch complete', {
        syncedCount,
        totalDistanceKm: totalDistance.toFixed(2),
        done,
        nextCursor,
      });

      return res.status(200).json({
        success: true,
        message: done
          ? 'Strava activities synced successfully'
          : 'Strava activities batch synced — more pages remain',
        syncedCount,
        totalDistance,
        activities: relevantActivities.length,
        done,
        nextCursor,
      });
    } catch (dbError) {
      log.error('database error', dbError);
      return res.status(500).json({ error: 'Failed to sync Strava activities' });
    } finally {
      await prisma.$disconnect().catch((e) => {
        log.warn('prisma disconnect failed', e?.message ?? e);
      });
    }
  } catch (error) {
    log.error('sync handler error', error);
    return res.status(500).json({ error: 'Strava sync failed' });
  }
}

const logDisconnect = createLogger('stravaDisconnect');

export async function handleStravaDisconnect(req: VercelRequest, res: VercelResponse) {
  applyCors(req, res);
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const prisma = createFreshPrismaClient();

  try {
    const userId = await resolveBearerUserId(prisma, req);
    if (!userId) {
      return res.status(401).json({ error: 'Invalid or expired session' });
    }

    const userRow = await prisma.user.findUnique({
      where: { id: userId },
      select: { stravaTokens: true },
    });
    const tokens = userRow?.stravaTokens;
    const accessToken = jsonAccessToken(tokens);

    if (accessToken) {
      const deauthRes = await fetch('https://www.strava.com/oauth/deauthorize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ access_token: accessToken }),
      });
      if (!deauthRes.ok) {
        logDisconnect.warn('Strava deauthorize non-OK', deauthRes.status);
      }
    }

    await purgeUserStravaData(prisma, userId);
    await prisma.user.update({
      where: { id: userId },
      data: { stravaTokens: Prisma.DbNull },
    });

    return res.status(200).json({ success: true });
  } catch (err) {
    logDisconnect.error('disconnect error', err);
    return res.status(500).json({ error: 'Server error' });
  } finally {
    await prisma.$disconnect().catch(() => {});
  }
}

const logRecent = createLogger('stravaRecentActivities');

/**
 * GET /api/strava/recent-activities — Server-side proxy for the logged-in user's
 * recent Strava activities. Strava tokens never leave the server.
 */
export async function handleStravaRecentActivities(req: VercelRequest, res: VercelResponse) {
  applyCors(req, res);
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const ip = getClientIp(req);
  const rl = await rateLimitAsync(`stravaRecent:${ip}`, { limit: 60, windowMs: 60_000 });
  if (!rl.ok) {
    return res.status(429).json({ error: 'Too many requests' });
  }

  const prisma = createFreshPrismaClient();
  try {
    const userId = await resolveBearerUserId(prisma, req);
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true, image: true, stravaId: true, stravaTokens: true },
    });
    if (!user) return res.status(404).json({ error: 'User not found' });
    if (!user.stravaTokens) {
      return res.status(400).json({ error: 'User not connected to Strava' });
    }

    applyOptionalInsecureTlsFromEnv();

    const sinceDaysRaw = Array.isArray(req.query.sinceDays) ? req.query.sinceDays[0] : req.query.sinceDays;
    const sinceDaysNum = typeof sinceDaysRaw === 'string' ? Number(sinceDaysRaw) : NaN;
    const sinceDays = Number.isFinite(sinceDaysNum) ? Math.max(1, Math.min(30, sinceDaysNum)) : 2;

    const activities = await fetchRecentSanitizedActivities(
      prisma,
      { id: user.id, stravaTokens: user.stravaTokens },
      { sinceDays }
    );

    return res.status(200).json({
      user: {
        id: user.id,
        name: user.name,
        image: user.image,
        stravaId: user.stravaId,
      },
      activities,
      lastSync: new Date().toISOString(),
    });
  } catch (err) {
    logRecent.error('recent activities error', err);
    return res.status(502).json({ error: 'Failed to load Strava activities' });
  } finally {
    await prisma.$disconnect().catch(() => {});
  }
}

const logCleanup = createLogger('stravaCleanup');

/**
 * Retention job — drops cached Strava activity detail older than the policy window.
 *
 * Driven by a Vercel cron rather than anything a user can reach. Vercel signs cron
 * invocations with a bearer credential from `CRON_SECRET`; when that is not configured
 * the endpoint refuses to run instead of defaulting to open, because failing open here
 * would publish a button that wipes every athlete's cached activities.
 */
export async function handleStravaCleanup(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const expected = process.env.CRON_SECRET?.trim();
  if (!expected) {
    logCleanup.error('CRON_SECRET is not configured — refusing to run retention purge');
    return res.status(503).json({ error: 'Retention job not configured' });
  }
  if (req.headers.authorization !== `Bearer ${expected}`) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const prisma = createFreshPrismaClient();
  try {
    const { purged, cutoff } = await purgeExpiredActivities(prisma);
    return res.status(200).json({
      purged,
      cutoff: cutoff.toISOString(),
      retentionDays: RETENTION_DAYS,
    });
  } catch (err) {
    logCleanup.error('retention purge failed', err);
    return res.status(500).json({ error: 'Retention purge failed' });
  } finally {
    await prisma.$disconnect().catch(() => {});
  }
}
