import { getStravaCallbackUrl } from '../config/urls';
import { createLogger } from '../lib/logger';

const log = createLogger('stravaService');

function getClientId(): string {
  return import.meta.env.VITE_STRAVA_CLIENT_ID || '';
}

/**
 * Build the Strava authorization URL. `state` carries a same-origin return
 * path; the server-side callback validates it before redirecting.
 */
export function getStravaAuthUrl(returnPath?: string): string {
  const clientId = getClientId();
  if (!clientId) {
    log.error('VITE_STRAVA_CLIENT_ID is not set');
  }
  const redirectUri = getStravaCallbackUrl();
  const scope = 'read,activity:read_all';

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    approval_prompt: 'auto',
    scope,
  });

  if (returnPath && returnPath.startsWith('/')) {
    params.set('state', returnPath);
  }
  return `https://www.strava.com/oauth/authorize?${params.toString()}`;
}
