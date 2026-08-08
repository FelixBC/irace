import { describe, it, expect, vi, beforeEach } from 'vitest';
import { makePrismaStub, firstArg } from './testing/httpHarness.js';

/**
 * The delete path in isolation. It is worth its own file because it is the only route by
 * which credited distance ever comes back off a leaderboard — and it silently did not,
 * before the ledger existed.
 */
const prismaState: { client: unknown } = { client: makePrismaStub({}) };

vi.mock('./prisma.js', () => ({ createFreshPrismaClient: () => prismaState.client }));
vi.mock('./optionalInsecureTls.js', () => ({ applyOptionalInsecureTlsFromEnv: () => {} }));

const { processStravaWebhookEvent } = await import('./stravaWebhookProcessor.js');

function deletePayload(objectId: number | string = 555) {
  return { object_type: 'activity', aspect_type: 'delete', object_id: objectId, owner_id: 42 };
}

beforeEach(() => {
  globalThis.fetch = vi.fn(() =>
    Promise.reject(new Error('the delete path must not call Strava'))
  ) as unknown as typeof fetch;
});

describe('webhook delete — reverses credited progress', () => {
  it('subtracts the credited distance from every challenge before deleting the cache row', async () => {
    const participations = [
      { userId: 'u1', challengeId: 'c1', currentDistance: 30 },
      { userId: 'u1', challengeId: 'c2', currentDistance: 12 },
    ];
    const updateMany = vi.fn(async ({ where, data }: never) => {
      const w = where as { userId: string; challengeId: string };
      const d = data as { currentDistance: number };
      const row = participations.find((p) => p.userId === w.userId && p.challengeId === w.challengeId);
      if (row) row.currentDistance = d.currentDistance;
      return { count: 1 };
    });
    const refDelete = vi.fn(async () => null);
    const activityDeleteMany = vi.fn(async () => ({ count: 1 }));

    prismaState.client = makePrismaStub({
      syncedActivityRef: {
        findUnique: async () => ({
          stravaActivityId: '555',
          userId: 'u1',
          credits: { c1: 10, c2: 12 },
        }),
        delete: refDelete,
      },
      participation: {
        findUnique: async ({ where }: never) => {
          const key = (where as { userId_challengeId: { userId: string; challengeId: string } })
            .userId_challengeId;
          return participations.find(
            (p) => p.userId === key.userId && p.challengeId === key.challengeId
          ) ?? null;
        },
        updateMany,
      },
      activity: { deleteMany: activityDeleteMany },
    });

    await processStravaWebhookEvent(deletePayload());

    expect(participations.find((p) => p.challengeId === 'c1')!.currentDistance).toBe(20);
    expect(participations.find((p) => p.challengeId === 'c2')!.currentDistance).toBe(0);
    expect(refDelete).toHaveBeenCalledTimes(1);
    expect(activityDeleteMany).toHaveBeenCalledTimes(1);
  });

  it('never drives a leaderboard negative when the ledger overstates the credit', async () => {
    const participation = { userId: 'u1', challengeId: 'c1', currentDistance: 4 };
    const updateMany = vi.fn(async ({ data }: never) => {
      participation.currentDistance = (data as { currentDistance: number }).currentDistance;
      return { count: 1 };
    });

    prismaState.client = makePrismaStub({
      syncedActivityRef: {
        findUnique: async () => ({ stravaActivityId: '555', userId: 'u1', credits: { c1: 99 } }),
        delete: async () => null,
      },
      participation: { findUnique: async () => participation, updateMany },
      activity: { deleteMany: async () => ({ count: 1 }) },
    });

    await processStravaWebhookEvent(deletePayload());

    expect(participation.currentDistance).toBe(0);
  });

  it('still clears the cached row for an activity it never credited', async () => {
    const activityDeleteMany = vi.fn(async () => ({ count: 1 }));
    prismaState.client = makePrismaStub({
      syncedActivityRef: { findUnique: async () => null },
      activity: { deleteMany: activityDeleteMany },
    });

    await processStravaWebhookEvent(deletePayload());

    /* Deletion must not depend on having credited the activity — an uncredited row is
       still Strava data we are obliged to remove. */
    expect(activityDeleteMany).toHaveBeenCalledTimes(1);
  });

  it('scopes the deletion to the activity Strava named', async () => {
    const activityDeleteMany = vi.fn(async () => ({ count: 1 }));
    prismaState.client = makePrismaStub({
      syncedActivityRef: { findUnique: async () => null },
      activity: { deleteMany: activityDeleteMany },
    });

    await processStravaWebhookEvent(deletePayload(777));

    const where = firstArg<{ where: Record<string, unknown> }>(activityDeleteMany).where;
    expect(where).toEqual({ stravaActivityId: '777' });
  });
});

describe('webhook athlete deauthorization', () => {
  it('clears stored tokens when Strava reports the athlete revoked access', async () => {
    const updateMany = vi.fn(async () => ({ count: 1 }));
    prismaState.client = makePrismaStub({ user: { updateMany } });

    await processStravaWebhookEvent({
      object_type: 'athlete',
      aspect_type: 'update',
      object_id: 42,
      owner_id: 42,
      updates: { authorized: 'false' },
    });

    expect(updateMany).toHaveBeenCalledTimes(1);
    const call = firstArg<{ where: Record<string, unknown> }>(updateMany);
    expect(call.where).toEqual({ stravaId: '42' });
  });
});
