/**
 * Per-request bootstrap for serverless handlers.
 *
 * Despite the historic name, this hook also doubles as the place where each
 * handler eagerly initializes process-level concerns (Sentry, TLS overrides).
 * Keep it cheap and idempotent — it can run on every request.
 *
 * The TLS escape hatch (`ALLOW_INSECURE_TLS=1`) disables certificate validation
 * process-wide for database, Strava, and any other `https`. Use only for
 * broken local CA setups; never in production.
 */
import { initObservability } from './observability.js';

export function applyOptionalInsecureTlsFromEnv(): void {
  initObservability();

  const allowInsecureTls = process.env.ALLOW_INSECURE_TLS?.trim().toLowerCase();
  if (allowInsecureTls === '1' || allowInsecureTls === 'true' || allowInsecureTls === 'yes') {
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
  }
}
