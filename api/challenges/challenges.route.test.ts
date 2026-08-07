import { describe, it, expect, vi, beforeEach } from 'vitest';
import { makeReq, makeRes, makePrismaStub, firstArg } from '../../server/testing/httpHarness.js';

/* Mocked at the module boundary so the handler runs for real — its routing, query
   parsing, authorization checks and status codes are the things under test. */
const prismaState: { client: unknown } = { client: makePrismaStub({}) };
let currentUserId: string | null = 'creator-1';

vi.mock('../../server/prisma.js', () => ({
  createFreshPrismaClient: () => prismaState.client,
}));
vi.mock('../../server/authSession.js', () => ({
  resolveBearerUserId: async () => currentUserId,
}));
vi.mock('../../server/rateLimit.js', () => ({
  rateLimitAsync: async () => ({ ok: true }),
  getClientIp: () => '127.0.0.1',
}));
vi.mock('../../server/cors.js', () => ({ applyCors: () => {} }));
vi.mock('../../server/optionalInsecureTls.js', () => ({
  applyOptionalInsecureTlsFromEnv: () => {},
}));

const { default: handler } = await import('./index.js');

const ACTIVE_CHALLENGE = {
  id: 'ch-1',
  creatorId: 'creator-1',
  status: 'ACTIVE' as const,
  startDate: new Date('2026-08-01T00:00:00Z'),
  endDate: new Date('2026-09-01T00:00:00Z'),
  _count: { participants: 3 },
};

function updatedChallenge(overrides: Record<string, unknown> = {}) {
  return {
    id: 'ch-1',
    name: 'Renamed',
    description: '',
    sports: ['RUNNING'],
    challengeType: 'DISTANCE',
    goal: 50,
    goalUnit: 'km',
    sportGoals: {},
    duration: '30 days',
    startDate: ACTIVE_CHALLENGE.startDate,
    endDate: ACTIVE_CHALLENGE.endDate,
    isPublic: true,
    inviteCode: 'ABC123',
    maxParticipants: 10,
    status: 'ACTIVE',
    creatorId: 'creator-1',
    ...overrides,
  };
}

async function callPatch(
  body: unknown,
  opts: { challengeId?: string; existing?: unknown; update?: unknown } = {}
) {
  const update = vi.fn(async () => opts.update ?? updatedChallenge());
  prismaState.client = makePrismaStub({
    challenge: {
      findUnique: async () => ('existing' in opts ? opts.existing : ACTIVE_CHALLENGE),
      update,
    },
  });
  const { res, captured } = makeRes();
  const query: Record<string, string> = {};
  if (opts.challengeId !== undefined) query.challengeId = opts.challengeId;
  else query.challengeId = 'ch-1';

  await handler(makeReq({ method: 'PATCH', query, body }), res);
  return { captured, update };
}

beforeEach(() => {
  currentUserId = 'creator-1';
});

describe('PATCH /api/challenges — authorization', () => {
  it('rejects an unauthenticated caller', async () => {
    currentUserId = null;
    const { captured } = await callPatch({ name: 'Renamed' });
    expect(captured.statusCode).toBe(401);
  });

  it('rejects someone who is not the creator', async () => {
    currentUserId = 'someone-else';
    const { captured, update } = await callPatch({ name: 'Renamed' });
    expect(captured.statusCode).toBe(403);
    expect(update).not.toHaveBeenCalled();
  });

  it('404s an unknown challenge', async () => {
    const { captured } = await callPatch({ name: 'Renamed' }, { existing: null });
    expect(captured.statusCode).toBe(404);
  });

  it('requires a challengeId', async () => {
    const { captured } = await callPatch({ name: 'Renamed' }, { challengeId: '' });
    expect(captured.statusCode).toBe(400);
  });

  it('refuses to edit a finished challenge', async () => {
    const { captured, update } = await callPatch(
      { name: 'Renamed' },
      { existing: { ...ACTIVE_CHALLENGE, status: 'COMPLETED' } }
    );
    expect(captured.statusCode).toBe(409);
    expect(update).not.toHaveBeenCalled();
  });
});

describe('PATCH /api/challenges — validation', () => {
  it('rejects an empty name', async () => {
    const { captured } = await callPatch({ name: '   ' });
    expect(captured.statusCode).toBe(400);
  });

  it('rejects a name over 80 characters', async () => {
    const { captured } = await callPatch({ name: 'x'.repeat(81) });
    expect(captured.statusCode).toBe(400);
  });

  it('rejects a non-positive goal', async () => {
    const { captured } = await callPatch({ goal: 0 });
    expect(captured.statusCode).toBe(400);
  });

  it('rejects an endDate at or before startDate', async () => {
    const { captured } = await callPatch({ endDate: '2026-07-01T00:00:00Z' });
    expect(captured.statusCode).toBe(400);
  });

  it('rejects an unparseable endDate', async () => {
    const { captured } = await callPatch({ endDate: 'not-a-date' });
    expect(captured.statusCode).toBe(400);
  });

  it('rejects a duration longer than a year', async () => {
    const { captured } = await callPatch({ endDate: '2028-01-01T00:00:00Z' });
    expect(captured.statusCode).toBe(400);
  });

  it('refuses a participant cap below the people already joined', async () => {
    const { captured, update } = await callPatch({ maxParticipants: 2 });
    expect(captured.statusCode).toBe(400);
    expect(update).not.toHaveBeenCalled();
  });

  it('rejects a body with no editable fields', async () => {
    const { captured } = await callPatch({ inviteCode: 'HACKED', creatorId: 'someone-else' });
    expect(captured.statusCode).toBe(400);
  });
});

describe('PATCH /api/challenges — applied changes', () => {
  it('writes only the fields supplied', async () => {
    const { captured, update } = await callPatch({ name: 'Renamed' });

    expect(captured.statusCode).toBe(200);
    expect(update).toHaveBeenCalledTimes(1);
    const call = firstArg<{ where: unknown; data: Record<string, unknown> }>(update);
    expect(call.where).toEqual({ id: 'ch-1' });
    expect(Object.keys(call.data)).toEqual(['name']);
    expect(call.data.name).toBe('Renamed');
  });

  it('never lets the body rewrite identity or ownership', async () => {
    const { update } = await callPatch({
      name: 'Renamed',
      id: 'other-id',
      creatorId: 'attacker',
      inviteCode: 'STOLEN',
      status: 'COMPLETED',
    });

    const data = firstArg<{ data: Record<string, unknown> }>(update).data;
    expect(data).not.toHaveProperty('id');
    expect(data).not.toHaveProperty('creatorId');
    expect(data).not.toHaveProperty('inviteCode');
    expect(data).not.toHaveProperty('status');
  });

  it('accepts a participant cap at or above the current count', async () => {
    const { captured, update } = await callPatch({ maxParticipants: 3 });
    expect(captured.statusCode).toBe(200);
    expect(firstArg<{ data: Record<string, unknown> }>(update).data.maxParticipants).toBe(3);
  });

  it('trims the name and caps description length', async () => {
    const { update } = await callPatch({ name: '  Spaced  ', description: 'y'.repeat(600) });
    const data = firstArg<{ data: Record<string, unknown> }>(update).data;
    expect(data.name).toBe('Spaced');
    expect((data.description as string).length).toBe(500);
  });

  it('returns the updated challenge with ISO dates', async () => {
    const { captured } = await callPatch({ name: 'Renamed' });
    const body = captured.body as { success: boolean; data: Record<string, unknown> };
    expect(body.success).toBe(true);
    expect(body.data.id).toBe('ch-1');
    expect(typeof body.data.startDate).toBe('string');
    expect(typeof body.data.endDate).toBe('string');
  });
});

describe('GET /api/challenges?id= — invite-code lookup', () => {
  it('resolves by invite code, which is what the race route passes', async () => {
    const findFirst = vi.fn(async () => null);
    prismaState.client = makePrismaStub({ challenge: { findFirst } });
    const { res, captured } = makeRes();

    await handler(makeReq({ method: 'GET', query: { id: 'ABC123' } }), res);

    expect(captured.statusCode).toBe(404);
    /* Guards the bug that broke every profile dashboard link: the lookup is by
       inviteCode, so passing a Challenge.id can never match. */
    const where = firstArg<{ where: Record<string, unknown> }>(findFirst).where;
    expect(where).toEqual({ inviteCode: 'ABC123' });
  });
});

describe('DELETE /api/challenges', () => {
  it('refuses a non-creator', async () => {
    currentUserId = 'someone-else';
    prismaState.client = makePrismaStub({
      challenge: { findUnique: async () => ({ id: 'ch-1', creatorId: 'creator-1' }) },
    });
    const { res, captured } = makeRes();

    await handler(makeReq({ method: 'DELETE', query: { challengeId: 'ch-1' } }), res);

    expect(captured.statusCode).toBe(403);
  });

  it('requires a challengeId', async () => {
    const { res, captured } = makeRes();
    await handler(makeReq({ method: 'DELETE', query: {} }), res);
    expect(captured.statusCode).toBe(400);
  });
});

describe('CORS preflight', () => {
  it('advertises PATCH so the browser does not block the edit request', async () => {
    const { res, captured } = makeRes();
    await handler(makeReq({ method: 'OPTIONS' }), res);
    expect(captured.headers['Access-Control-Allow-Methods']).toContain('PATCH');
  });
});
