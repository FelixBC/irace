import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createLogger } from '../../../server/logger.js';
import { createFreshPrismaClient } from '../../../server/prisma.js';
import { applyOptionalInsecureTlsFromEnv } from '../../../server/optionalInsecureTls.js';
import { getUsersStatsUserId } from '../../../server/vercelQuery.js';
import { resolveBearerUserId } from '../../../server/authSession.js';
import { sendJsonError } from '../../../server/apiHelpers.js';
import { applyCors } from '../../../server/cors.js';
import { RETENTION_DAYS } from '../../../server/stravaLedger.js';

const log = createLogger('users/stats');

function dateKey(d: Date): string {
  return d.toISOString().split('T')[0];
}

function computeStreaks(days: Set<string>): { current: number; longest: number } {
  if (days.size === 0) return { current: 0, longest: 0 };
  const sorted = [...days].sort();

  let longest = 1;
  let run = 1;
  for (let i = 1; i < sorted.length; i++) {
    const prev = new Date(sorted[i - 1] + 'T00:00:00Z');
    const curr = new Date(sorted[i] + 'T00:00:00Z');
    if (Math.round((curr.getTime() - prev.getTime()) / 86_400_000) === 1) {
      if (++run > longest) longest = run;
    } else {
      run = 1;
    }
  }

  // Current streak: walk back from today (or yesterday if today has no activity)
  const todayStr = dateKey(new Date());
  const yesterStr = dateKey(new Date(Date.now() - 86_400_000));
  const startStr = days.has(todayStr) ? todayStr : days.has(yesterStr) ? yesterStr : null;

  let current = 0;
  if (startStr) {
    let d = new Date(startStr + 'T00:00:00Z');
    while (days.has(dateKey(d))) {
      current++;
      d = new Date(d.getTime() - 86_400_000);
    }
  }

  return { current, longest };
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  applyOptionalInsecureTlsFromEnv();
  applyCors(req, res);
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET') return sendJsonError(res, 405, 'Method not allowed');

  const userId = getUsersStatsUserId(req);
  if (!userId) return sendJsonError(res, 400, 'userId is required');

  const prisma = createFreshPrismaClient();

  try {
    const sessionUserId = await resolveBearerUserId(prisma, req);
    if (!sessionUserId) return sendJsonError(res, 401, 'Unauthorized');
    if (sessionUserId !== userId) return sendJsonError(res, 403, 'Forbidden');

    /* `Activity` is a 7-day cache — the retention job deletes anything older, per the
       Strava API Policy. Anything that must outlive that window is derived from data we
       are allowed to keep: challenge participation, and an opaque count of activities
       credited. See server/stravaLedger.ts. */
    const [user, activities, completed, allParticipations, countedActivities] = await Promise.all([
      prisma.user.findUnique({ where: { id: userId }, select: { createdAt: true } }),
      prisma.activity.findMany({
        where: { userId },
        select: { date: true, distance: true, duration: true, sport: true },
        orderBy: { date: 'asc' },
      }),
      prisma.participation.findMany({
        where: { userId, status: 'COMPLETED' },
        select: { finishPosition: true },
      }),
      prisma.participation.findMany({
        where: { userId },
        select: { currentDistance: true, finalDistance: true, status: true },
      }),
      prisma.syncedActivityRef.count({ where: { userId } }),
    ]);
    const participations = completed;

    // Streaks
    const daySet = new Set(activities.map(a => dateKey(a.date)));
    const { current, longest } = computeStreaks(daySet);

    // Weekly stats (Mon–Sun UTC)
    const now = new Date();
    const dow = now.getUTCDay();
    const daysFromMon = dow === 0 ? 6 : dow - 1;
    const thisMonday = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - daysFromMon)
    );
    const lastMonday = new Date(thisMonday.getTime() - 7 * 86_400_000);
    const lastSundayEnd = new Date(thisMonday.getTime() - 1);

    let weekDist = 0;
    let lastWeekDist = 0;
    for (const a of activities) {
      if (a.date >= thisMonday) weekDist += a.distance;
      else if (a.date >= lastMonday && a.date <= lastSundayEnd) lastWeekDist += a.distance;
    }

    /* Challenge totals, not lifetime Strava totals. Distance comes from participation
       rows we retain, so this survives the cache purge; time and elevation cannot be
       reconstructed once per-activity detail is gone and are reported as null rather
       than as a seven-day figure wearing a lifetime label. */
    const totalDistanceKm = allParticipations.reduce(
      (sum, p) => sum + Number(p.finalDistance ?? p.currentDistance ?? 0),
      0
    );
    const sportBreakdown: Record<string, number> = {};
    for (const a of activities) {
      sportBreakdown[a.sport] = (sportBreakdown[a.sport] ?? 0) + a.distance;
    }

    // Personal bests (no elevation in schema — omitted)
    const longestActivityKm = activities.reduce((m, a) => Math.max(m, a.distance), 0);
    const runActivities = activities.filter(
      a => a.sport === 'RUNNING' && a.distance > 0.1 && a.duration > 0
    );
    const fastestPaceSecPerKm =
      runActivities.length > 0
        ? Math.min(...runActivities.map(a => a.duration / a.distance))
        : null;

    /* Bounded by retention, not by taste: activities older than the window no longer
       exist, so asking for 365 days would render a year of empty cells as if the athlete
       had done nothing. */
    const cutoff = new Date(Date.now() - RETENTION_DAYS * 86_400_000);
    const byDay = new Map<string, { distance: number; count: number }>();
    for (const a of activities) {
      if (a.date < cutoff) continue;
      const key = dateKey(a.date);
      const prev = byDay.get(key) ?? { distance: 0, count: 0 };
      byDay.set(key, { distance: prev.distance + a.distance, count: prev.count + 1 });
    }
    const heatmap = [...byDay.entries()].map(([date, d]) => ({ date, ...d }));

    // Win record
    const wins = participations.filter(p => p.finishPosition === 1).length;
    const totalRaced = participations.length;
    const losses = totalRaced - wins;
    const rate = totalRaced > 0 ? Math.round((wins / totalRaced) * 100) : 0;

    return res.status(200).json({
      memberSince: user?.createdAt?.toISOString() ?? null,
      /* Lets the UI say which window a number covers instead of implying "all time". */
      retentionDays: RETENTION_DAYS,
      streaks: { current, longest, hoursUntilLost: null },
      weeklyStats: { distance: weekDist, distanceLastWeek: lastWeekDist },
      lifetimeStats: {
        totalDistanceKm,
        totalTimeSeconds: null,
        totalActivities: countedActivities,
        totalElevationM: null,
        sportBreakdown,
      },
      personalBests: { longestActivityKm, fastestPaceSecPerKm },
      heatmap,
      winRecord: { wins, losses, rate },
    });
  } catch (error) {
    log.error('stats fetch failed', error);
    return sendJsonError(res, 500, 'Failed to fetch stats');
  } finally {
    await prisma.$disconnect().catch(() => {});
  }
}
