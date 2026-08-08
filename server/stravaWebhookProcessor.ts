import type { VercelRequest } from '@vercel/node';
import { Prisma } from '@prisma/client';
import { normalizeSports } from './normalizeSports.js';
import { getValidStravaAccessToken } from './stravaTokenRefresh.js';
import { closeChallengeIfEnded, maybeMarkParticipantFinished } from './challengeLifecycle.js';
import { createFreshPrismaClient } from './prisma.js';
import { applyOptionalInsecureTlsFromEnv } from './optionalInsecureTls.js';
import { createLogger } from './logger.js';
import { mapStravaActivityTypeToSport } from '../shared/stravaSportType.js';
import {
  hasCountedActivity,
  recordCountedActivity,
  reverseCountedActivity,
  adjustCountedActivity,
  addCredit,
} from './stravaLedger.js';

const log = createLogger('stravaWebhook');

type StravaActivityDetail = {
  type?: string;
  sport_type?: string;
  distance?: number;
  moving_time?: number;
  start_date: string;
};

function activitySportKey(activity: StravaActivityDetail): string | undefined {
  return activity.sport_type || activity.type;
}

/**
 * Strava subscription validation (GET). Echo hub.challenge as JSON.
 */
export function handleStravaWebhookVerification(query: VercelRequest['query']) {
  const expected = process.env.STRAVA_WEBHOOK_VERIFY_TOKEN?.trim();
  if (!expected) {
    return { status: 503 as const, body: { error: 'STRAVA_WEBHOOK_VERIFY_TOKEN is not set' } };
  }

  const mode = query['hub.mode'];
  const token = query['hub.verify_token'];
  const challenge = query['hub.challenge'];

  if (mode === 'subscribe' && token === expected && typeof challenge === 'string' && challenge.length > 0) {
    return { status: 200 as const, body: { 'hub.challenge': challenge } };
  }

  return { status: 403 as const, body: { error: 'Forbidden' } };
}

type WebhookPayload = {
  object_type?: string;
  aspect_type?: string;
  object_id?: number | string;
  owner_id?: number | string;
  updates?: Record<string, string>;
};

const ALLOWED_OBJECT_TYPES = new Set(['activity', 'athlete']);
const ALLOWED_ASPECT_TYPES = new Set(['create', 'update', 'delete']);

function isValidStravaIdLike(v: unknown): v is number | string {
  if (typeof v === 'number') return Number.isFinite(v) && v > 0 && v < Number.MAX_SAFE_INTEGER;
  if (typeof v === 'string') return /^[0-9]{1,20}$/.test(v);
  return false;
}

/**
 * Process a Strava webhook POST body (see https://developers.strava.com/docs/webhooks/).
 * Unauthenticated by spec; we mitigate via strict payload shape + only act on payloads
 * whose `owner_id` already maps to a known local user.
 */
export async function processStravaWebhookEvent(payload: unknown): Promise<void> {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return;

  const p = payload as WebhookPayload;
  if (typeof p.object_type !== 'string' || !ALLOWED_OBJECT_TYPES.has(p.object_type)) return;
  if (typeof p.aspect_type !== 'string' || !ALLOWED_ASPECT_TYPES.has(p.aspect_type)) return;
  if (!isValidStravaIdLike(p.object_id) || !isValidStravaIdLike(p.owner_id)) return;

  applyOptionalInsecureTlsFromEnv();

  const prisma = createFreshPrismaClient();

  try {
    const objectType = p.object_type;
    const aspectType = p.aspect_type;
    const objectId = p.object_id;
    const ownerId = p.owner_id;
    const updates = p.updates && typeof p.updates === 'object' ? p.updates : {};

    if (objectType === 'athlete' && aspectType === 'update' && updates.authorized === 'false') {
      await prisma.user.updateMany({
        where: { stravaId: String(ownerId) },
        data: { stravaTokens: Prisma.DbNull },
      });
      log.info('athlete deauthorized', { ownerId });
      return;
    }

    if (objectType !== 'activity' || objectId == null || ownerId == null) {
      return;
    }

    const stravaId = String(ownerId);

    if (aspectType === 'delete') {
      /* Reverse before deleting: the ledger is the only record of what this activity
         contributed, so progress must be corrected while it still exists. Without this
         the distance stays on the leaderboard forever, and an athlete could bank a
         result and then remove the activity from Strava to hide it. */
      await reverseCountedActivity(prisma, String(objectId));
      await prisma.activity.deleteMany({
        where: { stravaActivityId: String(objectId) },
      });
      log.info('activity deleted', { objectId });
      return;
    }

    if (aspectType !== 'create' && aspectType !== 'update') {
      return;
    }

    const userRow = await prisma.user.findFirst({
      where: { stravaId },
      select: { id: true, stravaTokens: true },
    });

    if (!userRow) {
      log.debug('no local user for stravaId', stravaId);
      return;
    }

    const userId = userRow.id;

    const accessToken = await getValidStravaAccessToken(prisma, userRow);

    const actRes = await fetch(`https://www.strava.com/api/v3/activities/${objectId}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });

    if (actRes.status === 404) {
      log.debug('activity not found (404)', objectId);
      return;
    }

    if (!actRes.ok) {
      const t = await actRes.text();
      log.warn('activity fetch failed', actRes.status, t.slice(0, 200));
      return;
    }

    const activity = (await actRes.json()) as StravaActivityDetail;

    /* Ask the ledger, not the cache. Cached rows are purged after 7 days, so a missing
       Activity row does not mean the activity is new — and treating it as new would
       credit its distance a second time. */
    const isNew = !(await hasCountedActivity(prisma, String(objectId)));

    const sport = mapStravaActivityTypeToSport(activitySportKey(activity));
    const distanceKm = activity.distance != null ? activity.distance / 1000 : 0;
    const duration = activity.moving_time ?? 0;
    const startDate = new Date(activity.start_date);

    if (isNew) {
      await recordCountedActivity(prisma, {
        stravaActivityId: String(objectId),
        userId,
        credits: {},
      });

      const activityId = `activity_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
      await prisma.activity.create({
        data: {
          id: activityId,
          stravaActivityId: String(objectId),
          userId,
          challengeId: null,
          sport,
          distance: distanceKm,
          duration,
          date: startDate,
          synced: true,
        },
      });

      const activeParticipations = await prisma.participation.findMany({
        where: { userId, status: 'ACTIVE' },
        include: { challenge: true },
      });

      for (const part of activeParticipations) {
        const row = part.challenge;

        if (row.endDate <= new Date()) {
          await closeChallengeIfEnded(prisma, row.id);
          continue;
        }
        if (row.status !== 'ACTIVE') continue;

        const start = new Date(row.startDate);
        const end = new Date(row.endDate);
        if (startDate < start || startDate > end) continue;

        const sports = normalizeSports(row.sports);
        const mappedSport = mapStravaActivityTypeToSport(activitySportKey(activity));
        if (!sports.includes(mappedSport)) continue;

        await prisma.$transaction(async (tx) => {
          const ended = await closeChallengeIfEnded(tx, row.id);
          if (ended) return;

          await tx.participation.updateMany({
            where: { userId, challengeId: row.id },
            data: {
              currentDistance: { increment: distanceKm },
              lastActivityDate: startDate,
              lastActivityAt: startDate,
            },
          });

          await maybeMarkParticipantFinished(tx, { challengeId: row.id, userId });
        });

        /* Record the credit only after the transaction commits, so a rolled-back
           increment can't leave the ledger claiming distance nobody received. */
        await addCredit(prisma, String(objectId), row.id, distanceKm);
      }

      log.info('activity created', { objectId, userId });
    } else {
      /* Apply the difference to every challenge this activity counted toward — an athlete
         correcting a 10 km run to 5 km must lose the 5 km, not keep the original credit. */
      await adjustCountedActivity(prisma, String(objectId), distanceKm);

      /* Upsert rather than update: the cached row may already have been purged while the
         ledger lives on, and an update would throw on the missing record. */
      await prisma.activity.upsert({
        where: { stravaActivityId: String(objectId) },
        create: {
          stravaActivityId: String(objectId),
          userId,
          challengeId: null,
          sport,
          distance: distanceKm,
          duration,
          date: startDate,
          synced: true,
        },
        update: {
          sport,
          distance: distanceKm,
          duration,
          date: startDate,
          synced: true,
        },
      });
      log.info('activity updated', { objectId });
    }
  } finally {
    await prisma.$disconnect().catch(() => {});
  }
}
