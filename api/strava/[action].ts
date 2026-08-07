import type { VercelRequest, VercelResponse } from '@vercel/node';
import {
  handleStravaSync,
  handleStravaDisconnect,
  handleStravaRecentActivities,
  handleStravaCleanup,
} from '../../server/stravaHandlers.js';
import { getQueryString } from '../../server/vercelQuery.js';

/**
 * /api/strava/:action — sync | disconnect | recent-activities (one fn for Vercel Hobby limits).
 *
 * Note: the client no longer holds Strava OAuth tokens. All Strava-side calls run
 * on the server using stored tokens.
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  const action = getQueryString(req, 'action') ?? '';

  if (action === 'sync') {
    return handleStravaSync(req, res);
  }
  if (action === 'disconnect') {
    return handleStravaDisconnect(req, res);
  }
  if (action === 'recent-activities') {
    return handleStravaRecentActivities(req, res);
  }
  if (action === 'cleanup') {
    return handleStravaCleanup(req, res);
  }

  return res.status(404).json({ error: 'Unknown Strava action' });
}
