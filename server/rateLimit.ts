/**
 * Distributed rate limiter backed by Postgres `RateLimitBucket`.
 *
 * Atomic increment via an UPSERT-then-fetch round trip. Falls back to a per-
 * instance in-memory limiter when the DB call fails (e.g. dev without the
 * migration applied) so the API never hard-fails just because rate-limiting is
 * temporarily unavailable.
 */
import type { VercelRequest } from '@vercel/node';
import { Prisma } from '@prisma/client';
import { createFreshPrismaClient } from './prisma.js';
import { createLogger } from './logger.js';

const log = createLogger('rateLimit');

type Bucket = { count: number; resetAt: number };
const memBuckets = new Map<string, Bucket>();
const MAX_TRACKED_MEM = 4000;

function gcMem(now: number) {
  if (memBuckets.size <= MAX_TRACKED_MEM) return;
  for (const [key, bucket] of memBuckets) {
    if (bucket.resetAt <= now) memBuckets.delete(key);
    if (memBuckets.size <= MAX_TRACKED_MEM / 2) break;
  }
}

export function getClientIp(req: VercelRequest): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) {
    return fwd.split(',')[0].trim();
  }
  if (Array.isArray(fwd) && fwd[0]) {
    return String(fwd[0]).split(',')[0].trim();
  }
  const real = req.headers['x-real-ip'];
  if (typeof real === 'string' && real.length > 0) return real;
  return req.socket?.remoteAddress ?? 'unknown';
}

function memLimit(key: string, options: { limit: number; windowMs: number }) {
  const now = Date.now();
  gcMem(now);
  let bucket = memBuckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    bucket = { count: 0, resetAt: now + options.windowMs };
    memBuckets.set(key, bucket);
  }
  bucket.count += 1;
  return {
    ok: bucket.count <= options.limit,
    remaining: Math.max(0, options.limit - bucket.count),
    resetAt: bucket.resetAt,
  };
}

/**
 * Async distributed check. Returns `{ ok, remaining, resetAt }`.
 *
 * The Postgres path runs:
 *   - INSERT with `resetAt = now + windowMs` and `count = 1`
 *   - On conflict: if existing `resetAt <= now`, reset; else increment
 * implemented atomically via a single `INSERT ... ON CONFLICT` round-trip.
 */
export async function rateLimitAsync(
  key: string,
  options: { limit: number; windowMs: number }
): Promise<{ ok: boolean; remaining: number; resetAt: number }> {
  const now = new Date();
  const resetCandidate = new Date(now.getTime() + options.windowMs);
  const prisma = createFreshPrismaClient();
  try {
    const rows = await prisma.$queryRaw<{ count: number; reset_at: Date }[]>(Prisma.sql`
      INSERT INTO "RateLimitBucket" ("key", "count", "resetAt")
      VALUES (${key}, 1, ${resetCandidate})
      ON CONFLICT ("key") DO UPDATE
      SET
        "count" = CASE
          WHEN "RateLimitBucket"."resetAt" <= ${now} THEN 1
          ELSE "RateLimitBucket"."count" + 1
        END,
        "resetAt" = CASE
          WHEN "RateLimitBucket"."resetAt" <= ${now} THEN ${resetCandidate}
          ELSE "RateLimitBucket"."resetAt"
        END
      RETURNING "count" AS count, "resetAt" AS reset_at
    `);
    const row = rows[0];
    if (!row) {
      log.warn('rate-limit upsert returned no row, allowing request', { key });
      return { ok: true, remaining: options.limit, resetAt: resetCandidate.getTime() };
    }
    return {
      ok: row.count <= options.limit,
      remaining: Math.max(0, options.limit - row.count),
      resetAt: new Date(row.reset_at).getTime(),
    };
  } catch (err) {
    log.warn('rate-limit DB path failed, falling back to in-memory', err);
    return memLimit(key, options);
  } finally {
    await prisma.$disconnect().catch(() => {});
  }
}

/**
 * Synchronous in-memory limiter retained as a fast pre-check for places where
 * adding an async/await would require larger refactors. Treat as best-effort.
 */
export function rateLimit(
  key: string,
  options: { limit: number; windowMs: number }
): { ok: boolean; remaining: number; resetAt: number } {
  return memLimit(key, options);
}
