import { API_BASE_URL } from '../config/api';
import { authFetch, assertOk, parseJsonResponse } from '../lib/apiClient';
import { stravaRecentActivitiesResponseSchema } from '../schemas/apiResponses';
import type { Activity, User, Sport } from '../types';
import { Sport as SportEnum } from '../types';

export interface RecentStravaPayload {
  user: User;
  activities: Activity[];
  lastSync: Date;
}

/**
 * Fetch recent activities for the current user via the server-side proxy. The
 * browser never sees the Strava OAuth tokens — only sanitized activity data.
 */
export async function fetchRecentStravaActivities(sinceDays = 2): Promise<RecentStravaPayload> {
  const res = await authFetch(
    `${API_BASE_URL}/strava/recent-activities?sinceDays=${sinceDays}`
  );
  await assertOk(res, 'Failed to load Strava activities');
  const data = await parseJsonResponse(res, stravaRecentActivitiesResponseSchema);

  const activities: Activity[] = data.activities.map((a) => ({
    id: a.id,
    stravaActivityId: a.stravaActivityId,
    userId: data.user.id,
    sport: a.sport as Sport,
    distance: a.distance,
    duration: a.duration,
    unit: a.unit,
    date: new Date(a.date),
    synced: true,
    heartRate: a.heartRate,
    elevation: a.elevation ? { gain: a.elevation.gain, loss: 0 } : undefined,
    calories: a.calories,
  }));

  /* Filter out activities the UI doesn't display to avoid confusing surface area. */
  const allowedSports = new Set<Sport>(Object.values(SportEnum));
  const filteredActivities = activities.filter((a) => allowedSports.has(a.sport));

  return {
    user: {
      id: data.user.id,
      name: data.user.name ?? undefined,
      image: data.user.image ?? undefined,
      stravaId: data.user.stravaId ?? undefined,
      hasStravaLink: true,
    },
    activities: filteredActivities,
    lastSync: new Date(data.lastSync),
  };
}
