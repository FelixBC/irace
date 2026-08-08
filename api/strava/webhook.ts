import type { VercelRequest, VercelResponse } from '@vercel/node';
import { waitUntil } from '@vercel/functions';
import {
  handleStravaWebhookVerification,
  processStravaWebhookEvent,
} from '../../server/stravaWebhookProcessor.js';
import { createLogger } from '../../server/logger.js';
import { parseVercelPostJsonObject } from '../../server/parseVercelPostJson.js';
import { rateLimitAsync, getClientIp } from '../../server/rateLimit.js';
import { initObservability } from '../../server/observability.js';

const log = createLogger('stravaWebhookApi');

/**
 * Strava Push Subscriptions callback — GET validates subscription, POST receives events.
 * @see https://developers.strava.com/docs/webhooks/
 *
 * Strava does not sign webhook POSTs, so we mitigate abuse with:
 *   1. Per-IP rate limiting
 *   2. Strict payload-shape validation in the processor
 *   3. Acting only on payloads whose owner_id maps to a known local user
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  initObservability();
  if (req.method === 'GET') {
    const out = handleStravaWebhookVerification(req.query || {});
    return res.status(out.status).json(out.body);
  }

  if (req.method === 'POST') {
    const ip = getClientIp(req);
    const rl = await rateLimitAsync(`stravaWebhook:${ip}`, { limit: 240, windowMs: 60_000 });
    if (!rl.ok) {
      log.warn('webhook rate-limited', { ip });
      return res.status(429).end();
    }

    const parsed = parseVercelPostJsonObject<Record<string, unknown>>(req, 'stravaWebhook', log.warn.bind(log));
    if (!parsed.ok) {
      /* Always 200 — Strava retries on non-2xx and a bad body should not keep firing. */
      return res.status(200).end();
    }
    const work = processStravaWebhookEvent(parsed.data).catch((err: unknown) => {
      log.error('async process failed', err);
    });
    waitUntil(work);
    return res.status(200).end();
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
