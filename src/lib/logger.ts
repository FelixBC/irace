/**
 * Scoped logging for the browser bundle.
 *
 * - `debug` / `info`: dev only.
 * - `warn` / `error`: always emitted. In production they're also forwarded to
 *   the global error reporter (Sentry-compatible) when one is installed.
 */

type Level = 'debug' | 'info' | 'warn' | 'error';

interface ErrorReporter {
  captureMessage?: (
    message: string,
    options?: { level?: Level; tags?: Record<string, string>; extra?: unknown }
  ) => void;
  captureException?: (
    error: unknown,
    options?: { level?: Level; tags?: Record<string, string>; extra?: unknown }
  ) => void;
}

function getReporter(): ErrorReporter | null {
  if (typeof window === 'undefined') return null;
  const sentry = (window as unknown as { Sentry?: ErrorReporter }).Sentry;
  return sentry ?? null;
}

function report(level: 'warn' | 'error', scope: string, message: unknown, args: unknown[]) {
  const reporter = getReporter();
  if (!reporter) return;
  const tags = { scope };
  const extra = args.length > 0 ? { args } : undefined;
  try {
    if (message instanceof Error && reporter.captureException) {
      reporter.captureException(message, { level, tags, extra });
    } else if (reporter.captureMessage) {
      reporter.captureMessage(String(message), { level, tags, extra });
    }
  } catch {
    /* never let the reporter crash the app */
  }
}

export function createLogger(scope: string) {
  const prefix = `[${scope}]`;
  const dev = import.meta.env.DEV;

  return {
    debug(message: unknown, ...args: unknown[]) {
      if (dev) console.log(prefix, message, ...args);
    },
    info(message: unknown, ...args: unknown[]) {
      if (dev) console.log(prefix, message, ...args);
    },
    warn(message: unknown, ...args: unknown[]) {
      console.warn(prefix, message, ...args);
      report('warn', scope, message, args);
    },
    error(message: unknown, ...args: unknown[]) {
      console.error(prefix, message, ...args);
      report('error', scope, message, args);
    },
  };
}
