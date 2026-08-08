/**
 * Sentry init for Vercel serverless handlers — no-op until `SENTRY_DSN` is set.
 *
 * Call `initObservability()` at the top of every handler module; it idempotently
 * configures Sentry exactly once per Node process. Use `captureHandlerError()` to
 * forward a thrown error after logging.
 */
import * as Sentry from '@sentry/node';

let initialized = false;

export function initObservability(): void {
  if (initialized) return;
  const dsn = process.env.SENTRY_DSN?.trim();
  if (!dsn) {
    initialized = true;
    return;
  }
  Sentry.init({
    dsn,
    environment: process.env.VERCEL_ENV || process.env.NODE_ENV || 'production',
    release: process.env.VERCEL_GIT_COMMIT_SHA || undefined,
    tracesSampleRate: 0,
    sendDefaultPii: false,
    beforeSend(event) {
      /* Last-line defense: drop common token-shaped fields if any sneak in. */
      const req = event.request;
      if (req?.headers && typeof req.headers === 'object') {
        for (const k of Object.keys(req.headers)) {
          if (/authorization|cookie|token|secret/i.test(k)) {
            (req.headers as Record<string, unknown>)[k] = '[redacted]';
          }
        }
      }
      return event;
    },
  });
  initialized = true;
}

export function captureHandlerError(err: unknown, context?: Record<string, unknown>): void {
  if (!process.env.SENTRY_DSN) return;
  try {
    Sentry.withScope((scope) => {
      if (context) {
        for (const [k, v] of Object.entries(context)) scope.setExtra(k, v);
      }
      if (err instanceof Error) Sentry.captureException(err);
      else Sentry.captureMessage(String(err));
    });
  } catch {
    /* observability must never crash the request */
  }
}
