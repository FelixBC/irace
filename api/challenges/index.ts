import type { VercelRequest, VercelResponse } from '@vercel/node';
import type { Sport } from '@prisma/client';
import { normalizeSports } from '../../server/normalizeSports.js';
import { createLogger } from '../../server/logger.js';
import { createFreshPrismaClient } from '../../server/prisma.js';
import { applyOptionalInsecureTlsFromEnv } from '../../server/optionalInsecureTls.js';
import { getQueryString } from '../../server/vercelQuery.js';
import { resolveBearerUserId } from '../../server/authSession.js';
import { applyCors } from '../../server/cors.js';
import { rateLimitAsync, getClientIp } from '../../server/rateLimit.js';

const log = createLogger('challenges');

const SPORT_ENUM = new Set<string>([
  'RUNNING',
  'CYCLING',
  'SWIMMING',
  'WALKING',
  'HIKING',
  'YOGA',
  'WEIGHT_TRAINING',
]);

const CHALLENGE_TYPE_SET = new Set(['DISTANCE', 'TIME', 'FREQUENCY']);
const CHALLENGE_STATUS_SET = new Set(['ACTIVE', 'COMPLETED', 'CANCELLED', 'DRAFT']);

const DEMO_INVITE_CODE = 'DEMO123';
const DEMO_CHALLENGE_ID = 'demo-challenge';

function demoChallengePayload() {
  return {
    id: DEMO_CHALLENGE_ID,
    name: 'Demo Challenge',
    description: 'A demo fitness challenge with running and cycling',
    sports: ['RUNNING', 'CYCLING'],
    challengeType: 'DISTANCE',
    goal: 50,
    goalUnit: 'km',
    sportGoals: { RUNNING: 30, CYCLING: 20 },
    duration: '30 days',
    startDate: new Date().toISOString(),
    endDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
    isPublic: true,
    inviteCode: DEMO_INVITE_CODE,
    maxParticipants: 10,
    status: 'ACTIVE',
    creatorId: 'demo-user',
    createdAt: new Date().toISOString(),
    participants: [
      {
        user: { id: 'demo-1', name: 'Alex', image: null, stravaId: null },
        distance: 25,
        percentage: 0,
        dailyProgress: [],
        joinedAt: new Date().toISOString(),
        progress: { RUNNING: 15, CYCLING: 10 },
        lastActivityDate: null,
        finishedAt: null,
        finishPosition: null,
        finalDistance: null,
      },
      {
        user: { id: 'demo-2', name: 'Jordan', image: null, stravaId: null },
        distance: 35,
        percentage: 0,
        dailyProgress: [],
        joinedAt: new Date().toISOString(),
        progress: { RUNNING: 20, CYCLING: 15 },
        lastActivityDate: null,
        finishedAt: null,
        finishPosition: null,
        finalDistance: null,
      },
    ],
  };
}

function prismaSportsFromInput(raw: unknown): Sport[] {
  const base =
    Array.isArray(raw) && raw.length > 0 ? (raw as unknown[]) : (['RUNNING'] as unknown[]);
  const normalized = normalizeSports(base);
  const out = normalized
    .map((s) => String(s).toUpperCase())
    .filter((s) => SPORT_ENUM.has(s)) as Sport[];
  return out.length ? out : ['RUNNING'];
}

type JoinBody = {
  challengeId?: string;
  challengeDataConsentAccepted?: boolean;
  challengeDataConsentVersion?: string;
};

type CreateChallengeBody = {
  name?: unknown;
  description?: unknown;
  sports?: unknown;
  challengeType?: unknown;
  goal?: unknown;
  goalUnit?: unknown;
  sportGoals?: unknown;
  duration?: unknown;
  startDate?: unknown;
  endDate?: unknown;
  isPublic?: unknown;
  inviteCode?: unknown;
  maxParticipants?: unknown;
  status?: unknown;
  creatorParticipantSharingAck?: unknown;
};

function asString(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}

function asNumber(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function asBoolean(v: unknown, fallback: boolean): boolean {
  return typeof v === 'boolean' ? v : fallback;
}

function clampInt(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.max(min, Math.min(max, Math.round(v)));
}

function parseSportGoals(v: unknown): Record<string, number> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const out: Record<string, number> = {};
  for (const [k, raw] of Object.entries(v as Record<string, unknown>)) {
    if (SPORT_ENUM.has(String(k).toUpperCase()) && typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
      out[String(k).toUpperCase()] = raw;
    }
  }
  return out;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  applyOptionalInsecureTlsFromEnv();
  log.debug(req.method, req.url || '');

  try {
    applyCors(req, res);
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

    if (req.method === 'OPTIONS') {
      res.status(200).end();
      return;
    }

    if (req.method === 'DELETE') {
      const challengeId = getQueryString(req, 'challengeId')?.trim();
      if (!challengeId) {
        return res.status(400).json({ error: 'challengeId is required' });
      }

      const prisma = createFreshPrismaClient();
      try {
        const userId = await resolveBearerUserId(prisma, req);
        if (!userId) {
          return res.status(401).json({ error: 'Unauthorized' });
        }

        const challenge = await prisma.challenge.findUnique({
          where: { id: challengeId },
          select: { id: true, creatorId: true },
        });

        if (!challenge) {
          return res.status(404).json({ error: 'Challenge not found' });
        }

        if (challenge.creatorId !== userId) {
          return res.status(403).json({ error: 'Only the challenge creator can delete this challenge' });
        }

        await prisma.$transaction([
          prisma.activity.updateMany({
            where: { challengeId },
            data: { challengeId: null },
          }),
          prisma.challenge.delete({ where: { id: challengeId } }),
        ]);

        log.info('challenge deleted', { challengeId, userId });
        return res.status(200).json({ ok: true });
      } catch (dbError) {
        log.error('delete challenge failed', dbError);
        return res.status(500).json({ error: 'Failed to delete challenge' });
      } finally {
        await prisma.$disconnect().catch((e) => {
          log.warn('prisma disconnect failed', e?.message ?? e);
        });
      }
    }

    if (req.method === 'PATCH') {
      const challengeId = getQueryString(req, 'challengeId')?.trim();
      if (!challengeId) {
        return res.status(400).json({ error: 'challengeId is required' });
      }

      const ip = getClientIp(req);
      const rl = await rateLimitAsync(`editChallenge:${ip}`, { limit: 30, windowMs: 60_000 });
      if (!rl.ok) return res.status(429).json({ error: 'Too many requests' });

      const prisma = createFreshPrismaClient();
      try {
        const userId = await resolveBearerUserId(prisma, req);
        if (!userId) {
          return res.status(401).json({ error: 'Unauthorized' });
        }

        const existing = await prisma.challenge.findUnique({
          where: { id: challengeId },
          select: {
            id: true,
            creatorId: true,
            status: true,
            startDate: true,
            endDate: true,
            _count: { select: { participants: true } },
          },
        });

        if (!existing) {
          return res.status(404).json({ error: 'Challenge not found' });
        }
        if (existing.creatorId !== userId) {
          return res.status(403).json({ error: 'Only the challenge creator can edit this challenge' });
        }
        if (existing.status === 'COMPLETED' || existing.status === 'CANCELLED') {
          return res
            .status(409)
            .json({ error: 'A finished challenge cannot be edited' });
        }

        const body = (req.body ?? {}) as Record<string, unknown>;
        const data: Record<string, unknown> = {};

        if (body.name !== undefined) {
          const name = asString(body.name).trim();
          if (!name || name.length > 80) {
            return res.status(400).json({ error: 'name must be 1–80 characters' });
          }
          data.name = name;
        }

        if (body.description !== undefined) {
          data.description = asString(body.description).trim().slice(0, 500);
        }

        if (body.goal !== undefined) {
          const goal = asNumber(body.goal, 0);
          if (!(goal > 0 && goal <= 100_000)) {
            return res.status(400).json({ error: 'goal must be between 1 and 100000' });
          }
          data.goal = goal;
        }

        if (body.sportGoals !== undefined) {
          data.sportGoals = parseSportGoals(body.sportGoals);
        }

        if (body.endDate !== undefined) {
          const endDate = new Date(asString(body.endDate));
          if (Number.isNaN(endDate.getTime())) {
            return res.status(400).json({ error: 'endDate must be a valid ISO date' });
          }
          if (endDate <= existing.startDate) {
            return res.status(400).json({ error: 'endDate must be after startDate' });
          }
          const maxDurationMs = 366 * 24 * 60 * 60 * 1000;
          if (endDate.getTime() - existing.startDate.getTime() > maxDurationMs) {
            return res.status(400).json({ error: 'Challenge duration must be 1 year or less' });
          }
          data.endDate = endDate;
        }

        if (body.maxParticipants !== undefined) {
          const max = clampInt(asNumber(body.maxParticipants, existing._count.participants), 2, 100);
          /* Refuse to set a cap below the people already racing — the alternative is a
             challenge that is permanently over capacity and silently rejects rejoins. */
          if (max < existing._count.participants) {
            return res.status(400).json({
              error: `maxParticipants cannot be below the ${existing._count.participants} participants already joined`,
            });
          }
          data.maxParticipants = max;
        }

        if (body.isPublic !== undefined) {
          data.isPublic = asBoolean(body.isPublic, true);
        }

        if (Object.keys(data).length === 0) {
          return res.status(400).json({ error: 'No editable fields supplied' });
        }

        const updated = await prisma.challenge.update({
          where: { id: challengeId },
          data,
        });

        log.info('challenge updated', { challengeId, fields: Object.keys(data) });
        return res.status(200).json({
          success: true,
          data: {
            id: updated.id,
            name: updated.name,
            description: updated.description || '',
            sports: normalizeSports(updated.sports),
            challengeType: updated.challengeType,
            goal: updated.goal,
            goalUnit: updated.goalUnit,
            sportGoals: updated.sportGoals ?? {},
            duration: updated.duration,
            startDate: updated.startDate.toISOString(),
            endDate: updated.endDate.toISOString(),
            isPublic: updated.isPublic,
            inviteCode: updated.inviteCode,
            maxParticipants: updated.maxParticipants,
            status: updated.status,
            creatorId: updated.creatorId,
          },
        });
      } catch (error) {
        log.error('challenge update failed', error);
        return res.status(500).json({ error: 'Failed to update challenge' });
      } finally {
        await prisma.$disconnect().catch(() => {});
      }
    }

    if (req.method === 'POST' && getQueryString(req, 'action') === 'join') {
      const ip = getClientIp(req);
      const rl = await rateLimitAsync(`join:${ip}`, { limit: 30, windowMs: 60_000 });
      if (!rl.ok) return res.status(429).json({ error: 'Too many requests' });

      const body = (req.body ?? {}) as JoinBody;
      const challengeId = typeof body.challengeId === 'string' ? body.challengeId : '';
      const consentAccepted = body.challengeDataConsentAccepted === true;
      const consentVersion = typeof body.challengeDataConsentVersion === 'string' ? body.challengeDataConsentVersion : '';

      if (!challengeId) {
        log.warn('join rejected: missing challengeId');
        return res.status(400).json({ error: 'Challenge ID is required' });
      }

      if (!consentAccepted || consentVersion !== '1') {
        return res.status(400).json({
          error:
            'You must agree that aggregated challenge stats may be shown to other participants in this challenge.',
        });
      }

      const prisma = createFreshPrismaClient();

      try {
        const userId = await resolveBearerUserId(prisma, req);
        if (!userId) {
          return res.status(401).json({ error: 'Unauthorized' });
        }

        log.debug('join', { challengeId, userId });

        const challenge = await prisma.challenge.findUnique({
          where: { id: challengeId },
          select: { id: true, maxParticipants: true, status: true },
        });

        if (!challenge) {
          return res.status(404).json({ error: 'Challenge not found' });
        }

        if (challenge.status !== 'ACTIVE') {
          return res.status(400).json({ error: 'Challenge is not active' });
        }

        const activeCount = await prisma.participation.count({
          where: { challengeId, status: 'ACTIVE' },
        });

        if (activeCount >= challenge.maxParticipants) {
          return res.status(400).json({ error: 'Challenge is full' });
        }

        const user = await prisma.user.findUnique({
          where: { id: userId },
          select: { id: true },
        });

        if (!user) {
          return res.status(404).json({ error: 'User not found' });
        }

        const existing = await prisma.participation.findUnique({
          where: { userId_challengeId: { userId, challengeId } },
        });

        if (existing) {
          return res.status(400).json({ error: 'User is already participating in this challenge' });
        }

        const created = await prisma.participation.create({
          data: {
            userId,
            challengeId,
            status: 'ACTIVE',
            progress: {},
            currentDistance: 0,
            challengeDataConsentAt: new Date(),
            challengeDataConsentVersion: consentVersion || '1',
          },
          select: { id: true },
        });

        log.info('user joined challenge', { challengeId, userId });

        res.status(201).json({
          success: true,
          message: 'Successfully joined challenge',
          participationId: created.id,
        });
      } catch (dbError) {
        log.error('join database error', dbError);
        return res.status(500).json({ error: 'Failed to join challenge' });
      } finally {
        await prisma.$disconnect().catch((e) => {
          log.warn('prisma disconnect failed', e?.message ?? e);
        });
      }

      return;
    }

    if (req.method === 'POST') {
      const ip = getClientIp(req);
      const rl = await rateLimitAsync(`createChallenge:${ip}`, { limit: 20, windowMs: 60_000 });
      if (!rl.ok) return res.status(429).json({ error: 'Too many requests' });

      const challengeData = (req.body ?? {}) as CreateChallengeBody;

      if (challengeData.creatorParticipantSharingAck !== true) {
        return res.status(400).json({
          error:
            "You must acknowledge that participants in this challenge will see each other's challenge progress (aggregated stats for this challenge only).",
        });
      }

      const startRaw = asString(challengeData.startDate);
      const endRaw = asString(challengeData.endDate);
      if (!startRaw || !endRaw) {
        return res.status(400).json({ error: 'startDate and endDate are required' });
      }

      const startDate = new Date(startRaw);
      const endDate = new Date(endRaw);
      if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) {
        return res.status(400).json({ error: 'startDate and endDate must be valid ISO dates' });
      }
      if (endDate <= startDate) {
        return res.status(400).json({ error: 'endDate must be after startDate' });
      }
      /* Cap duration to ~1 year so a single user can't pin an indefinite challenge to the index. */
      const maxDurationMs = 366 * 24 * 60 * 60 * 1000;
      if (endDate.getTime() - startDate.getTime() > maxDurationMs) {
        return res.status(400).json({ error: 'Challenge duration must be 1 year or less' });
      }

      const name = asString(challengeData.name).trim();
      if (!name || name.length > 80) {
        return res.status(400).json({ error: 'name must be 1–80 characters' });
      }
      const description = asString(challengeData.description).trim().slice(0, 500);

      const challengeType = (() => {
        const t = String(asString(challengeData.challengeType, 'DISTANCE')).toUpperCase();
        return CHALLENGE_TYPE_SET.has(t) ? (t as 'DISTANCE' | 'TIME' | 'FREQUENCY') : 'DISTANCE';
      })();
      const status = (() => {
        const t = String(asString(challengeData.status, 'ACTIVE')).toUpperCase();
        return CHALLENGE_STATUS_SET.has(t) ? (t as 'ACTIVE' | 'COMPLETED' | 'CANCELLED' | 'DRAFT') : 'ACTIVE';
      })();
      const goal = (() => {
        const g = asNumber(challengeData.goal, 50);
        return g > 0 && g <= 100_000 ? g : 50;
      })();
      const goalUnit = asString(challengeData.goalUnit, 'km').slice(0, 20) || 'km';
      const duration = asString(challengeData.duration, '30 days').slice(0, 40);
      const isPublic = asBoolean(challengeData.isPublic, true);
      const maxParticipants = clampInt(asNumber(challengeData.maxParticipants, 10), 2, 100);
      const sportGoals = parseSportGoals(challengeData.sportGoals);
      const sports = prismaSportsFromInput(challengeData.sports);

      const inviteCodeRaw = asString(challengeData.inviteCode).trim();
      const inviteCode = /^[A-Z0-9]{6,12}$/.test(inviteCodeRaw)
        ? inviteCodeRaw
        : Math.random().toString(36).substring(2, 8).toUpperCase();

      const prisma = createFreshPrismaClient();

      try {
        const creatorId = await resolveBearerUserId(prisma, req);
        if (!creatorId) {
          return res.status(401).json({ error: 'Unauthorized' });
        }

        const created = await prisma.$transaction(async (tx) => {
          const c = await tx.challenge.create({
            data: {
              name,
              description: description || null,
              sports,
              challengeType,
              goal,
              goalUnit,
              sportGoals,
              duration,
              startDate,
              endDate,
              isPublic,
              inviteCode,
              maxParticipants,
              status,
              creatorId,
              creatorParticipantSharingAckAt: new Date(),
            },
            select: { id: true, inviteCode: true },
          });

          await tx.participation.create({
            data: {
              userId: creatorId,
              challengeId: c.id,
              status: 'ACTIVE',
              progress: {},
              currentDistance: 0,
              challengeDataConsentAt: new Date(),
              challengeDataConsentVersion: '1',
            },
          });

          return c;
        });

        log.info('challenge created', { challengeId: created.id });
        res.status(201).json({
          success: true,
          message: 'Challenge created successfully',
          challengeId: created.id,
          data: {
            id: created.id,
            name,
            description: description || '',
            sports,
            challengeType,
            goal,
            goalUnit,
            sportGoals,
            duration,
            startDate: startDate.toISOString(),
            endDate: endDate.toISOString(),
            isPublic,
            inviteCode: created.inviteCode,
            maxParticipants,
            status,
            creatorId,
          },
        });
      } catch (dbError) {
        log.error('create challenge database error', dbError);
        res.status(500).json({ error: 'Failed to create challenge' });
      } finally {
        await prisma.$disconnect().catch((e) => {
          log.warn('prisma disconnect failed', e?.message ?? e);
        });
      }

      return;
    }

    if (req.method === 'GET') {
      const id = getQueryString(req, 'id');

      if (id) {
        if (id === DEMO_CHALLENGE_ID || id === DEMO_INVITE_CODE) {
          res.status(200).json(demoChallengePayload());
          return;
        }

        const prisma = createFreshPrismaClient();

        try {
          let challenge = await prisma.challenge.findFirst({
            where: { inviteCode: id },
            include: {
              participants: {
                where: { status: { in: ['ACTIVE', 'COMPLETED'] } },
                include: {
                  user: { select: { id: true, name: true, image: true, stravaId: true } },
                },
              },
            },
          });

          if (!challenge) {
            log.warn('challenge not found for inviteCode', id);
            return res.status(404).json({ error: 'Challenge not found' });
          }

          if (challenge.status === 'ACTIVE') {
            await prisma.challenge.updateMany({
              where: {
                id: challenge.id,
                status: 'ACTIVE',
                endDate: { lte: new Date() },
              },
              data: {
                status: 'COMPLETED',
                completedAt: new Date(),
              },
            });
            challenge = await prisma.challenge.findFirst({
              where: { id: challenge.id },
              include: {
                participants: {
                  where: { status: { in: ['ACTIVE', 'COMPLETED'] } },
                  include: {
                    user: { select: { id: true, name: true, image: true, stravaId: true } },
                  },
                },
              },
            });
          }

          if (!challenge) {
            return res.status(404).json({ error: 'Challenge not found' });
          }

          const { participants: rawParticipants, ...challengeRest } = challenge;

          const sorted = [...rawParticipants].sort((a, b) => {
            const fa = a.finishPosition ?? Number.MAX_SAFE_INTEGER;
            const fb = b.finishPosition ?? Number.MAX_SAFE_INTEGER;
            if (fa !== fb) return fa - fb;
            return a.joinedAt.getTime() - b.joinedAt.getTime();
          });

          const participants = sorted.map((row) => ({
            user: {
              id: row.user.id,
              name: row.user.name,
              image: row.user.image,
              stravaId: row.user.stravaId,
            },
            distance: row.currentDistance || 0,
            percentage: 0,
            dailyProgress: [] as unknown[],
            joinedAt: row.joinedAt,
            progress: row.progress || {},
            lastActivityDate: row.lastActivityDate,
            finishedAt: row.finishedAt,
            finishPosition: row.finishPosition,
            finalDistance: row.finalDistance,
          }));

          const challengeWithParticipants = {
            ...challengeRest,
            sports: normalizeSports(challenge.sports),
            participants,
          };

          res.status(200).json(challengeWithParticipants);
        } catch (dbError) {
          log.error('get challenge database error', dbError);
          res.status(500).json({ error: 'Failed to fetch challenge' });
        } finally {
          await prisma.$disconnect().catch((e) => {
            log.warn('prisma disconnect failed', e?.message ?? e);
          });
        }

        return;
      }

      const prisma = createFreshPrismaClient();

      try {
        const rows = await prisma.challenge.findMany({
          where: { isPublic: true },
          orderBy: { createdAt: 'desc' },
          take: 100,
        });

        const challenges = rows.map((row) => ({
          id: row.id,
          name: row.name,
          description: row.description,
          sports: normalizeSports(row.sports),
          challengeType: row.challengeType,
          goal: row.goal,
          goalUnit: row.goalUnit,
          sportGoals: row.sportGoals,
          duration: row.duration,
          startDate: row.startDate,
          endDate: row.endDate,
          isPublic: row.isPublic,
          inviteCode: row.inviteCode,
          maxParticipants: row.maxParticipants,
          status: row.status,
          creatorId: row.creatorId,
          createdAt: row.createdAt,
          participants: [],
        }));

        res.status(200).json(challenges);
      } catch (dbError) {
        log.error('list challenges database error', dbError);
        res.status(500).json({ error: 'Failed to fetch challenges' });
      } finally {
        await prisma.$disconnect().catch((e) => {
          log.warn('prisma disconnect failed', e?.message ?? e);
        });
      }

      return;
    }

    return res.status(405).json({ error: `Method ${req.method} Not Allowed` });
  } catch (error) {
    log.error('handler error', error);
    res.status(500).json({ error: 'Challenges API error' });
  }
}
