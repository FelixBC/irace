/**
 * Scoped logging for Node (Vercel API routes, server utilities, scripts).
 *
 * Production-shaped JSON one line per record (queryable in Vercel / log aggregators).
 * Dev mode keeps a compact human-friendly form so the terminal stays readable.
 *
 * - `debug`: verbose tracing; off in production unless `LOG_DEBUG=1`.
 * - `info` / `warn` / `error`: always emitted (keep `info` for meaningful audit lines).
 */

const REDACT_KEY_PATTERN = /^(.*token.*|.*secret.*|.*password.*|.*authorization.*|.*access[-_]?token.*|.*refresh[-_]?token.*|.*api[-_]?key.*|cookie|set[-_]?cookie)$/i;

function redact(value: unknown, depth = 0): unknown {
  if (value == null) return value;
  if (depth > 4) return '[depth-limit]';
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  if (value instanceof Error) {
    return {
      name: value.name,
      message: value.message,
      stack: value.stack,
    };
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (REDACT_KEY_PATTERN.test(k)) {
        out[k] = '[redacted]';
      } else {
        out[k] = redact(v, depth + 1);
      }
    }
    return out;
  }
  return value;
}

type Level = 'debug' | 'info' | 'warn' | 'error';

function isProd(): boolean {
  return process.env.NODE_ENV === 'production';
}

function debugAllowed(): boolean {
  if (process.env.LOG_DEBUG === '1') return true;
  if (process.env.LOG_DEBUG === '0') return false;
  return !isProd();
}

function emit(level: Level, scope: string, message: unknown, args: unknown[]) {
  const fields = args.length > 0 ? args.map((a) => redact(a)) : undefined;
  if (isProd()) {
    const record = {
      level,
      time: new Date().toISOString(),
      scope,
      message: typeof message === 'string' ? message : redact(message),
      ...(fields ? { fields } : {}),
    };
    const line = JSON.stringify(record);
    if (level === 'error') console.error(line);
    else if (level === 'warn') console.warn(line);
    else console.log(line);
    return;
  }
  const prefix = `[${scope}]`;
  if (level === 'error') console.error(prefix, message, ...args);
  else if (level === 'warn') console.warn(prefix, message, ...args);
  else console.log(prefix, message, ...args);
}

export function createLogger(scope: string) {
  return {
    debug(message: unknown, ...args: unknown[]) {
      if (debugAllowed()) emit('debug', scope, message, args);
    },
    info(message: unknown, ...args: unknown[]) {
      emit('info', scope, message, args);
    },
    warn(message: unknown, ...args: unknown[]) {
      emit('warn', scope, message, args);
    },
    error(message: unknown, ...args: unknown[]) {
      emit('error', scope, message, args);
    },
  };
}
