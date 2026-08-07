/**
 * Sentry init for the React bundle — no-op until `VITE_SENTRY_DSN` is set.
 *
 * Side effect: when active, exposes `window.Sentry` so the shared `createLogger`
 * can forward warn/error log lines without importing `@sentry/react` itself
 * (keeps the bundle clean for non-React utilities).
 */
import * as Sentry from '@sentry/react';

export function initClientObservability(): void {
  const dsn = import.meta.env.VITE_SENTRY_DSN;
  if (!dsn || typeof dsn !== 'string') return;

  Sentry.init({
    dsn,
    environment: import.meta.env.MODE,
    release: import.meta.env.VITE_GIT_COMMIT_SHA || undefined,
    tracesSampleRate: 0,
    sendDefaultPii: false,
    beforeSend(event) {
      if (event.request?.headers && typeof event.request.headers === 'object') {
        for (const k of Object.keys(event.request.headers)) {
          if (/authorization|cookie|token|secret/i.test(k)) {
            (event.request.headers as Record<string, unknown>)[k] = '[redacted]';
          }
        }
      }
      return event;
    },
  });

  (window as unknown as { Sentry: typeof Sentry }).Sentry = Sentry;
}
