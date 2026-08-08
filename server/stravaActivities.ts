import type { Prisma, PrismaClient } from '@prisma/client';
import { getValidStravaAccessToken } from './stravaTokenRefresh.js';
import { mapStravaActivityTypeToSport } from '../shared/stravaSportType.js';
import { createLogger } from './logger.js';

const log = createLogger('stravaActivities');

type StravaActivity = {
  id: number;
  name?: string;
  type?: string;
  sport_type?: string;
  distance?: number;
  moving_time?: number;
  start_date: string;
  manual?: boolean;
  average_heartrate?: number;
  max_heartrate?: number;
  total_elevation_gain?: number;
  calories?: number;
};

export type SanitizedActivity = {
  id: string;
  stravaActivityId: string;
  sport: ReturnType<typeof mapStravaActivityTypeToSport>;
  distance: number;
  duration: number;
  unit: string;
  date: string;
  heartRate?: { average: number; max: number };
  elevation?: { gain: number };
  calories?: number;
};

function unitForSport(sport: SanitizedActivity['sport']): string {
  if (sport === 'SWIMMING') return 'm';
  if (sport === 'WEIGHT_TRAINING' || sport === 'YOGA') return 'min';
  return 'km';
}

/**
 * Fetch recent activities directly from Strava for the given user and return a
 * sanitized projection safe to expose to the browser. The Strava token never
 * leaves the server.
 */
export async function fetchRecentSanitizedActivities(
  prisma: PrismaClient,
  user: { id: string; stravaTokens: Prisma.JsonValue },
  options: { sinceDays: number }
): Promise<SanitizedActivity[]> {
  const accessToken = await getValidStravaAccessToken(prisma, user);
  const after = Math.floor((Date.now() - options.sinceDays * 86_400_000) / 1000);

  const res = await fetch(
    `https://www.strava.com/api/v3/athlete/activities?after=${after}&per_page=50`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );

  if (!res.ok) {
    log.warn('strava activities fetch failed', res.status);
    throw new Error(`Strava activities fetch failed (${res.status})`);
  }

  const raw = (await res.json()) as StravaActivity[];

  return raw.map((a) => {
    const sport = mapStravaActivityTypeToSport(a.sport_type ?? a.type);
    const distanceMeters = typeof a.distance === 'number' ? a.distance : 0;
    const duration = typeof a.moving_time === 'number' ? a.moving_time : 0;

    const result: SanitizedActivity = {
      id: String(a.id),
      stravaActivityId: String(a.id),
      sport,
      distance: distanceMeters / 1000,
      duration,
      unit: unitForSport(sport),
      date: a.start_date,
    };

    if (typeof a.average_heartrate === 'number' && typeof a.max_heartrate === 'number') {
      result.heartRate = { average: a.average_heartrate, max: a.max_heartrate };
    }
    if (typeof a.total_elevation_gain === 'number') {
      result.elevation = { gain: a.total_elevation_gain };
    }
    if (typeof a.calories === 'number') {
      result.calories = a.calories;
    }
    return result;
  });
}
