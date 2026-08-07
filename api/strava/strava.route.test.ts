import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { makeReq, makeRes, makePrismaStub, firstArg } from '../../server/testing/httpHarness.js';

const prismaState: { client: unknown } = { client: makePrismaStub({}) };

vi.mock('../../server/prisma.js', () => ({
  createFreshPrismaClient: () => prismaState.client,
}));
vi.mock('../../server/cors.js', () => ({ applyCors: () => {} }));
vi.mock('../../server/optionalInsecureTls.js', () => ({
  applyOptionalInsecureTlsFromEnv: () => {},
}));
vi.mock('../../server/rateLimit.js', () => ({
  rateLimitAsync: async () => ({ ok: true }),
  getClientIp: () => '127.0.0.1',
}));
vi.mock('../../server/authSession.js', () => ({ resolveBearerUserId: async () => 'u1' }));

const { default: handler } = await import('./[action].js');

const ORIGINAL_SECRET = process.env.CRON_SECRET;

function stubActivities(deleted: number) {
  const deleteMany = vi.fn(async () => ({ count: deleted }));
  prismaState.client = makePrismaStub({ activity: { deleteMany } });
  return deleteMany;
}

async function callCleanup(headers: Record<string, string> = {}, method = 'POST') {
  const { res, captured } = makeRes();
  await handler(makeReq({ method, query: { action: 'cleanup' }, headers }), res);
  return captured;
}

beforeEach(() => {
  process.env.CRON_SECRET = 'cron-credential';
});

afterEach(() => {
  if (ORIGINAL_SECRET === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = ORIGINAL_SECRET;
});

describe('/api/strava/cleanup — authorization', () => {
  it('refuses to run when no credential is configured, rather than defaulting to open', async () => {
    delete process.env.CRON_SECRET;
    const deleteMany = stubActivities(0);

    const captured = await callCleanup({ authorization: 'Bearer anything' });

    expect(captured.statusCode).toBe(503);
    /* The point of the 503: an unauthenticated endpoint here is a public button that
       wipes every athlete's cached activities. */
    expect(deleteMany).not.toHaveBeenCalled();
  });

  it('rejects a missing bearer credential', async () => {
    const deleteMany = stubActivities(0);
    const captured = await callCleanup();
    expect(captured.statusCode).toBe(401);
    expect(deleteMany).not.toHaveBeenCalled();
  });

  it('rejects a wrong bearer credential', async () => {
    const deleteMany = stubActivities(0);
    const captured = await callCleanup({ authorization: 'Bearer wrong' });
    expect(captured.statusCode).toBe(401);
    expect(deleteMany).not.toHaveBeenCalled();
  });

  it('rejects the raw value without the Bearer scheme', async () => {
    const deleteMany = stubActivities(0);
    const captured = await callCleanup({ authorization: 'cron-credential' });
    expect(captured.statusCode).toBe(401);
    expect(deleteMany).not.toHaveBeenCalled();
  });

  it('rejects methods a cron would never use', async () => {
    const deleteMany = stubActivities(0);
    const { res, captured } = makeRes();
    await handler(
      makeReq({
        method: 'DELETE',
        query: { action: 'cleanup' },
        headers: { authorization: 'Bearer cron-credential' },
      }),
      res
    );
    expect(captured.statusCode).toBe(405);
    expect(deleteMany).not.toHaveBeenCalled();
  });
});

describe('/api/strava/cleanup — purge', () => {
  it('purges with the correct credential and reports the cutoff', async () => {
    const deleteMany = stubActivities(12);

    const captured = await callCleanup({ authorization: 'Bearer cron-credential' });

    expect(captured.statusCode).toBe(200);
    const body = captured.body as { purged: number; retentionDays: number; cutoff: string };
    expect(body.purged).toBe(12);
    expect(body.retentionDays).toBe(7);
    expect(deleteMany).toHaveBeenCalledTimes(1);
  });

  it('deletes by age only, never scoped to a user', async () => {
    const deleteMany = stubActivities(3);

    await callCleanup({ authorization: 'Bearer cron-credential' });

    const where = firstArg<{ where: Record<string, unknown> }>(deleteMany).where;
    expect(where).toHaveProperty('createdAt');
    expect(where).not.toHaveProperty('userId');
  });

  it('sets the cutoff a full retention window back', async () => {
    stubActivities(0);
    const before = Date.now();

    const captured = await callCleanup({ authorization: 'Bearer cron-credential' });

    const { cutoff } = captured.body as { cutoff: string };
    const ageMs = before - new Date(cutoff).getTime();
    const sevenDays = 7 * 86_400_000;
    /* Generous bound — the assertion is "roughly seven days back", not a precise clock. */
    expect(ageMs).toBeGreaterThan(sevenDays - 60_000);
    expect(ageMs).toBeLessThan(sevenDays + 60_000);
  });

  it('answers 500 rather than pretending success when the purge throws', async () => {
    prismaState.client = makePrismaStub({
      activity: {
        deleteMany: async () => {
          throw new Error('connection lost');
        },
      },
    });

    const captured = await callCleanup({ authorization: 'Bearer cron-credential' });

    expect(captured.statusCode).toBe(500);
  });
});

describe('/api/strava/:action routing', () => {
  it('404s an unknown action', async () => {
    const { res, captured } = makeRes();
    await handler(makeReq({ method: 'POST', query: { action: 'nope' } }), res);
    expect(captured.statusCode).toBe(404);
  });

  it('404s a missing action rather than falling through to a handler', async () => {
    const { res, captured } = makeRes();
    await handler(makeReq({ method: 'POST', query: {} }), res);
    expect(captured.statusCode).toBe(404);
  });
});
