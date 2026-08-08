/**
 * Test harness for exercising Vercel handlers over their real HTTP surface.
 *
 * The existing suite covers pure helpers, which is why three progress bugs survived it:
 * a unit test feeds a function values that are already the right shape, so it cannot catch
 * a handler that reads the wrong query key, skips an authorization check, or returns 200
 * where it meant 404. These drive the exported handler with a raw request instead.
 */
import type { VercelRequest, VercelResponse } from '@vercel/node';

export interface CapturedResponse {
  statusCode: number;
  body: unknown;
  headers: Record<string, string>;
  ended: boolean;
}

/**
 * First argument a spy received, typed.
 *
 * `vi.fn(async () => …)` declares no parameters, so `mock.calls[0][0]` is a type error even
 * though the call is recorded. Throwing on "never called" also turns a silently-skipped
 * assertion into a real failure.
 */
export function firstArg<T>(spy: { mock: { calls: unknown[][] } }): T {
  const call = spy.mock.calls[0];
  if (!call) throw new Error('expected the spy to have been called at least once');
  return call[0] as T;
}

export function makeReq(init: {
  method?: string;
  query?: Record<string, string | string[]>;
  body?: unknown;
  headers?: Record<string, string>;
  url?: string;
}): VercelRequest {
  return {
    method: init.method ?? 'GET',
    query: init.query ?? {},
    body: init.body,
    headers: init.headers ?? {},
    url: init.url ?? '/',
  } as unknown as VercelRequest;
}

export function makeRes(): { res: VercelResponse; captured: CapturedResponse } {
  const captured: CapturedResponse = { statusCode: 0, body: undefined, headers: {}, ended: false };

  const res = {
    status(code: number) {
      captured.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      captured.body = payload;
      return this;
    },
    setHeader(key: string, value: string) {
      captured.headers[key] = value;
      return this;
    },
    end() {
      captured.ended = true;
      return this;
    },
  } as unknown as VercelResponse;

  return { res, captured };
}

/**
 * Minimal stand-in for the slice of PrismaClient a handler touches.
 *
 * Every model method defaults to throwing, so a handler that reaches for a table the test
 * did not deliberately provide fails loudly instead of silently receiving `undefined` and
 * appearing to pass.
 */
export function makePrismaStub(overrides: Record<string, Record<string, unknown>>) {
  const guard = (model: string, method: string) => () => {
    throw new Error(`Unexpected prisma.${model}.${method}() — the test did not stub it`);
  };

  const models = [
    'user',
    'challenge',
    'participation',
    'activity',
    'session',
    'syncedActivityRef',
    'challengeTaunt',
    'pushSubscription',
    'rateLimitBucket',
  ];

  const client: Record<string, unknown> = {
    $disconnect: async () => {},
    $transaction: async (fn: unknown) =>
      typeof fn === 'function' ? (fn as (tx: unknown) => unknown)(client) : undefined,
  };

  for (const model of models) {
    const methods = ['findUnique', 'findFirst', 'findMany', 'create', 'update', 'updateMany', 'upsert', 'delete', 'deleteMany', 'count'];
    const stub: Record<string, unknown> = {};
    for (const method of methods) stub[method] = guard(model, method);
    Object.assign(stub, overrides[model] ?? {});
    client[model] = stub;
  }

  return client;
}
