/**
 * Bookkeeping for Strava activities we have credited to challenge progress.
 *
 * `Activity` is a transient 7-day cache (Strava API Policy: "You may not retain Strava
 * Data in your cache for longer than seven (7) days"), so it cannot be the source of
 * truth for either deduplication or reversal — after a purge, a re-sync would see no
 * existing row and credit the same kilometres twice.
 *
 * `SyncedActivityRef` is that source of truth. It survives the purge and holds only an
 * opaque Strava activity id plus the distance we actually credited to each challenge,
 * which is the minimum needed to recognise an already-counted activity and to undo our
 * own arithmetic exactly when Strava reports the activity was edited or deleted. It
 * stores no activity detail — no sport, date, duration, route, or heart rate.
 */
import type { PrismaClient } from '@prisma/client';
import { createLogger } from './logger.js';

const log = createLogger('stravaLedger');

/** Strava API Policy — cached Strava Data may not outlive seven days. */
export const RETENTION_DAYS = 7;

type LedgerDb = Pick<PrismaClient, 'syncedActivityRef' | 'participation'>;
type PurgeDb = Pick<PrismaClient, 'activity'>;

/** `{ challengeId: kilometresCredited }` */
export type Credits = Record<string, number>;

export function parseCredits(value: unknown): Credits {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out: Credits = {};
  for (const [challengeId, km] of Object.entries(value as Record<string, unknown>)) {
    if (!challengeId) continue;
    /* Reject before coercing: Number(null), Number(''), Number(true) and Number([]) are
       all finite, so a bare Number() would turn junk into a real 0 km credit. */
    if (typeof km === 'number') {
      if (Number.isFinite(km)) out[challengeId] = km;
      continue;
    }
    if (typeof km === 'string' && km.trim() !== '') {
      const n = Number(km);
      if (Number.isFinite(n)) out[challengeId] = n;
    }
  }
  return out;
}

/** True when this activity has already been credited, purged cache or not. */
export async function hasCountedActivity(db: LedgerDb, stravaActivityId: string): Promise<boolean> {
  const existing = await db.syncedActivityRef.findUnique({
    where: { stravaActivityId },
    select: { stravaActivityId: true },
  });
  return existing !== null;
}

/**
 * Record that an activity was seen, and what it contributed to each challenge.
 *
 * Idempotent: a repeat for the same activity leaves the ledger alone and reports
 * `counted: false`, so callers can use the result to decide whether to add progress.
 */
export async function recordCountedActivity(
  db: LedgerDb,
  params: { stravaActivityId: string; userId: string; credits?: Credits }
): Promise<{ counted: boolean }> {
  const { stravaActivityId, userId, credits = {} } = params;
  if (await hasCountedActivity(db, stravaActivityId)) {
    return { counted: false };
  }
  await db.syncedActivityRef.create({
    data: { stravaActivityId, userId, credits },
  });
  return { counted: true };
}

/** Add a challenge credit to an activity already in the ledger. */
export async function addCredit(
  db: LedgerDb,
  stravaActivityId: string,
  challengeId: string,
  distanceKm: number
): Promise<void> {
  const ref = await db.syncedActivityRef.findUnique({ where: { stravaActivityId } });
  if (!ref) return;
  const credits = parseCredits(ref.credits);
  credits[challengeId] = (credits[challengeId] ?? 0) + distanceKm;
  await db.syncedActivityRef.update({ where: { stravaActivityId }, data: { credits } });
}

/**
 * Undo every credit for an activity Strava says no longer exists, and forget it.
 *
 * Dropping the ledger row is deliberate: the activity is gone upstream, so there is
 * nothing left to deduplicate against, and keeping the id would retain Strava-derived
 * state we are obliged to delete.
 */
export async function reverseCountedActivity(
  db: LedgerDb,
  stravaActivityId: string
): Promise<{ reversed: boolean; challenges: number }> {
  const ref = await db.syncedActivityRef.findUnique({ where: { stravaActivityId } });
  if (!ref) return { reversed: false, challenges: 0 };

  const credits = parseCredits(ref.credits);
  for (const [challengeId, km] of Object.entries(credits)) {
    if (km !== 0) await decrementProgress(db, ref.userId, challengeId, km);
  }
  await db.syncedActivityRef.delete({ where: { stravaActivityId } });

  log.info('reversed counted activity', {
    stravaActivityId,
    challenges: Object.keys(credits).length,
  });
  return { reversed: true, challenges: Object.keys(credits).length };
}

/**
 * Re-credit an activity whose distance changed upstream, applying only the difference to
 * each challenge it counted toward.
 *
 * Activities we never counted are ignored. Treating an unknown edit as new would credit
 * the distance here and again on the next sync.
 */
export async function adjustCountedActivity(
  db: LedgerDb,
  stravaActivityId: string,
  newDistanceKm: number
): Promise<{ adjusted: boolean }> {
  const ref = await db.syncedActivityRef.findUnique({ where: { stravaActivityId } });
  if (!ref) return { adjusted: false };

  const credits = parseCredits(ref.credits);
  const next: Credits = {};
  let changed = false;

  for (const [challengeId, previousKm] of Object.entries(credits)) {
    const delta = newDistanceKm - previousKm;
    next[challengeId] = newDistanceKm;
    if (delta === 0) continue;
    changed = true;

    if (delta > 0) {
      await db.participation.updateMany({
        where: { userId: ref.userId, challengeId },
        data: { currentDistance: { increment: delta } },
      });
    } else {
      await decrementProgress(db, ref.userId, challengeId, -delta);
    }
  }

  if (!changed) return { adjusted: false };

  await db.syncedActivityRef.update({ where: { stravaActivityId }, data: { credits: next } });
  log.info('adjusted counted activity', { stravaActivityId, newDistanceKm });
  return { adjusted: true };
}

/**
 * Subtract from a participant's progress without letting it fall below zero.
 *
 * A bare `{ decrement }` can drive the total negative whenever the ledger and the
 * aggregate disagree — and they can, since rows backfilled by the migration take their
 * amount from a cache that may already have been edited. A negative total would render
 * as a negative leaderboard entry, so the floor is enforced here.
 */
async function decrementProgress(
  db: LedgerDb,
  userId: string,
  challengeId: string,
  amountKm: number
): Promise<void> {
  const participation = await db.participation.findUnique({
    where: { userId_challengeId: { userId, challengeId } },
    select: { currentDistance: true },
  });
  if (!participation) return;

  const next = Math.max(0, Number(participation.currentDistance) - amountKm);
  await db.participation.updateMany({
    where: { userId, challengeId },
    data: { currentDistance: next },
  });
}

/**
 * Erase everything derived from a user's Strava account and undo the progress it produced.
 *
 * Reversing is not optional tidying. Disconnecting drops the ledger, so a later reconnect
 * starts deduplication from empty and re-credits every activity it finds; leaving
 * `currentDistance` alone would then double it. Zeroing keeps disconnect → reconnect
 * idempotent, and matches what the user was told — those numbers came from Strava data
 * we are deleting.
 */
export async function purgeUserStravaData(
  db: LedgerDb & PurgeDb,
  userId: string
): Promise<{ reversed: number; purgedActivities: number }> {
  const refs = await db.syncedActivityRef.findMany({ where: { userId } });

  const byChallenge = new Map<string, number>();
  for (const ref of refs) {
    for (const [challengeId, km] of Object.entries(parseCredits(ref.credits))) {
      byChallenge.set(challengeId, (byChallenge.get(challengeId) ?? 0) + km);
    }
  }
  for (const [challengeId, amount] of byChallenge) {
    if (amount !== 0) await decrementProgress(db, userId, challengeId, amount);
  }

  await db.syncedActivityRef.deleteMany({ where: { userId } });
  const purged = await db.activity.deleteMany({ where: { userId } });

  log.info('purged user strava data', {
    userId,
    reversed: refs.length,
    purgedActivities: purged.count,
  });
  return { reversed: refs.length, purgedActivities: purged.count };
}

/**
 * Drop cached Strava activity detail past the retention window.
 *
 * Only `Activity` rows go. `SyncedActivityRef` stays, and that is precisely what stops a
 * later sync from re-crediting the same kilometres.
 */
export async function purgeExpiredActivities(
  db: PurgeDb,
  { retentionDays = RETENTION_DAYS, now = new Date() }: { retentionDays?: number; now?: Date } = {}
): Promise<{ purged: number; cutoff: Date }> {
  const cutoff = new Date(now.getTime() - retentionDays * 86_400_000);
  const result = await db.activity.deleteMany({ where: { createdAt: { lt: cutoff } } });
  log.info('purged expired cached activities', {
    purged: result.count,
    cutoff: cutoff.toISOString(),
  });
  return { purged: result.count, cutoff };
}
