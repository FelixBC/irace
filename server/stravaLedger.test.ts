import { describe, it, expect } from 'vitest';
import {
  hasCountedActivity,
  recordCountedActivity,
  addCredit,
  reverseCountedActivity,
  adjustCountedActivity,
  purgeUserStravaData,
  purgeExpiredActivities,
  parseCredits,
  RETENTION_DAYS,
} from './stravaLedger.js';

type Ref = { stravaActivityId: string; userId: string; credits: unknown; createdAt: Date };
type Part = { userId: string; challengeId: string; currentDistance: number };
type Act = { stravaActivityId: string; userId: string; createdAt: Date };

/**
 * In-memory stand-in shaped like the slice of PrismaClient the ledger touches. Real
 * arithmetic against real objects — the point is to catch double-counting and sign
 * errors, which a mock returning canned values cannot do.
 */
function makeDb(seed: { refs?: Ref[]; parts?: Part[]; acts?: Act[] } = {}) {
  const refs = [...(seed.refs ?? [])];
  const parts = [...(seed.parts ?? [])];
  const acts = [...(seed.acts ?? [])];

  return {
    _refs: refs,
    _parts: parts,
    _acts: acts,
    syncedActivityRef: {
      findUnique: async ({ where }: never) =>
        refs.find((r) => r.stravaActivityId === (where as { stravaActivityId: string }).stravaActivityId) ?? null,
      findMany: async ({ where }: never) =>
        refs.filter((r) => r.userId === (where as { userId: string }).userId),
      create: async ({ data }: never) => {
        const row: Ref = { createdAt: new Date(), ...(data as Omit<Ref, 'createdAt'>) };
        refs.push(row);
        return row;
      },
      update: async ({ where, data }: never) => {
        const row = refs.find(
          (r) => r.stravaActivityId === (where as { stravaActivityId: string }).stravaActivityId
        );
        if (row) Object.assign(row, data);
        return row;
      },
      delete: async ({ where }: never) => {
        const i = refs.findIndex(
          (r) => r.stravaActivityId === (where as { stravaActivityId: string }).stravaActivityId
        );
        if (i >= 0) refs.splice(i, 1);
        return null;
      },
      deleteMany: async ({ where }: never) => {
        const userId = (where as { userId: string }).userId;
        let count = 0;
        for (let i = refs.length - 1; i >= 0; i--) {
          if (refs[i].userId === userId) {
            refs.splice(i, 1);
            count++;
          }
        }
        return { count };
      },
    },
    participation: {
      findUnique: async ({ where }: never) => {
        const key = (where as { userId_challengeId: { userId: string; challengeId: string } })
          .userId_challengeId;
        return parts.find((p) => p.userId === key.userId && p.challengeId === key.challengeId) ?? null;
      },
      updateMany: async ({ where, data }: never) => {
        const w = where as { userId: string; challengeId: string };
        const d = data as { currentDistance: number | { increment: number } };
        let count = 0;
        for (const p of parts) {
          if (p.userId !== w.userId || p.challengeId !== w.challengeId) continue;
          p.currentDistance =
            typeof d.currentDistance === 'object'
              ? p.currentDistance + d.currentDistance.increment
              : d.currentDistance;
          count++;
        }
        return { count };
      },
    },
    activity: {
      deleteMany: async ({ where }: never) => {
        const w = where as { userId?: string; createdAt?: { lt: Date } };
        let count = 0;
        for (let i = acts.length - 1; i >= 0; i--) {
          const matchUser = w.userId ? acts[i].userId === w.userId : true;
          const matchAge = w.createdAt ? acts[i].createdAt < w.createdAt.lt : true;
          if (matchUser && matchAge) {
            acts.splice(i, 1);
            count++;
          }
        }
        return { count };
      },
    },
  };
}

/* eslint-disable @typescript-eslint/no-explicit-any */
const db = (d: ReturnType<typeof makeDb>) => d as any;

describe('parseCredits', () => {
  it('keeps finite numeric entries and drops everything else', () => {
    expect(parseCredits({ a: 5, b: '3', c: 'nope', d: null })).toEqual({ a: 5, b: 3 });
    expect(parseCredits(null)).toEqual({});
    expect(parseCredits([1, 2])).toEqual({});
  });

  it('does not coerce falsy junk into a zero credit', () => {
    /* Number(null), Number(''), Number(true) and Number([]) are all finite, so anything
       that reaches the ledger malformed must be rejected before coercion — a phantom
       0 km credit would later be "reversed" against real progress. */
    expect(parseCredits({ a: null, b: '', c: true, d: [], e: {}, f: undefined })).toEqual({});
  });

  it('drops non-finite numbers', () => {
    expect(parseCredits({ a: NaN, b: Infinity, c: -Infinity, d: 2 })).toEqual({ d: 2 });
  });
});

describe('deduplication survives the cache purge', () => {
  it('reports an activity as counted even with no cached Activity row', async () => {
    const d = makeDb({
      refs: [{ stravaActivityId: '1', userId: 'u1', credits: { c1: 10 }, createdAt: new Date() }],
      acts: [],
    });
    expect(await hasCountedActivity(db(d), '1')).toBe(true);
  });

  it('refuses to record the same activity twice', async () => {
    const d = makeDb();
    const first = await recordCountedActivity(db(d), {
      stravaActivityId: '1',
      userId: 'u1',
      credits: { c1: 10 },
    });
    const second = await recordCountedActivity(db(d), {
      stravaActivityId: '1',
      userId: 'u1',
      credits: { c1: 10 },
    });

    expect(first.counted).toBe(true);
    expect(second.counted).toBe(false);
    expect(d._refs).toHaveLength(1);
  });
});

describe('reverseCountedActivity', () => {
  it('subtracts the credited distance from every challenge it counted toward', async () => {
    const d = makeDb({
      refs: [{ stravaActivityId: '1', userId: 'u1', credits: { c1: 10, c2: 10 }, createdAt: new Date() }],
      parts: [
        { userId: 'u1', challengeId: 'c1', currentDistance: 25 },
        { userId: 'u1', challengeId: 'c2', currentDistance: 10 },
      ],
    });

    const out = await reverseCountedActivity(db(d), '1');

    expect(out).toEqual({ reversed: true, challenges: 2 });
    expect(d._parts.find((p) => p.challengeId === 'c1')!.currentDistance).toBe(15);
    expect(d._parts.find((p) => p.challengeId === 'c2')!.currentDistance).toBe(0);
    expect(d._refs).toHaveLength(0);
  });

  it('floors progress at zero rather than going negative', async () => {
    const d = makeDb({
      refs: [{ stravaActivityId: '1', userId: 'u1', credits: { c1: 50 }, createdAt: new Date() }],
      parts: [{ userId: 'u1', challengeId: 'c1', currentDistance: 5 }],
    });

    await reverseCountedActivity(db(d), '1');

    expect(d._parts[0].currentDistance).toBe(0);
  });

  it('is a no-op for an activity it never counted', async () => {
    const d = makeDb({ parts: [{ userId: 'u1', challengeId: 'c1', currentDistance: 12 }] });

    expect(await reverseCountedActivity(db(d), 'unknown')).toEqual({ reversed: false, challenges: 0 });
    expect(d._parts[0].currentDistance).toBe(12);
  });
});

describe('adjustCountedActivity', () => {
  it('applies only the difference when a distance is corrected downward', async () => {
    const d = makeDb({
      refs: [{ stravaActivityId: '1', userId: 'u1', credits: { c1: 10 }, createdAt: new Date() }],
      parts: [{ userId: 'u1', challengeId: 'c1', currentDistance: 30 }],
    });

    await adjustCountedActivity(db(d), '1', 5);

    expect(d._parts[0].currentDistance).toBe(25);
    expect(parseCredits(d._refs[0].credits)).toEqual({ c1: 5 });
  });

  it('applies only the difference when a distance is corrected upward', async () => {
    const d = makeDb({
      refs: [{ stravaActivityId: '1', userId: 'u1', credits: { c1: 10 }, createdAt: new Date() }],
      parts: [{ userId: 'u1', challengeId: 'c1', currentDistance: 30 }],
    });

    await adjustCountedActivity(db(d), '1', 12);

    expect(d._parts[0].currentDistance).toBe(32);
  });

  it('ignores an edit to an activity it never counted', async () => {
    const d = makeDb({ parts: [{ userId: 'u1', challengeId: 'c1', currentDistance: 30 }] });

    expect(await adjustCountedActivity(db(d), 'unknown', 99)).toEqual({ adjusted: false });
    expect(d._parts[0].currentDistance).toBe(30);
  });
});

describe('addCredit', () => {
  it('attaches a challenge credit to an activity already in the ledger', async () => {
    const d = makeDb({
      refs: [{ stravaActivityId: '1', userId: 'u1', credits: {}, createdAt: new Date() }],
    });

    await addCredit(db(d), '1', 'c1', 7.5);

    expect(parseCredits(d._refs[0].credits)).toEqual({ c1: 7.5 });
  });
});

describe('purgeUserStravaData', () => {
  it('reverses every credit and clears both the ledger and the cache', async () => {
    const d = makeDb({
      refs: [
        { stravaActivityId: '1', userId: 'u1', credits: { c1: 10 }, createdAt: new Date() },
        { stravaActivityId: '2', userId: 'u1', credits: { c1: 5 }, createdAt: new Date() },
        { stravaActivityId: '3', userId: 'u2', credits: { c1: 99 }, createdAt: new Date() },
      ],
      parts: [
        { userId: 'u1', challengeId: 'c1', currentDistance: 20 },
        { userId: 'u2', challengeId: 'c1', currentDistance: 99 },
      ],
      acts: [
        { stravaActivityId: '1', userId: 'u1', createdAt: new Date() },
        { stravaActivityId: '3', userId: 'u2', createdAt: new Date() },
      ],
    });

    const out = await purgeUserStravaData(db(d), 'u1');

    expect(out).toEqual({ reversed: 2, purgedActivities: 1 });
    expect(d._parts.find((p) => p.userId === 'u1')!.currentDistance).toBe(5);
    expect(d._parts.find((p) => p.userId === 'u2')!.currentDistance).toBe(99);
    expect(d._refs.map((r) => r.stravaActivityId)).toEqual(['3']);
  });

  it('leaves disconnect then reconnect idempotent rather than doubling progress', async () => {
    const d = makeDb({
      refs: [{ stravaActivityId: '1', userId: 'u1', credits: { c1: 10 }, createdAt: new Date() }],
      parts: [{ userId: 'u1', challengeId: 'c1', currentDistance: 10 }],
      acts: [{ stravaActivityId: '1', userId: 'u1', createdAt: new Date() }],
    });

    await purgeUserStravaData(db(d), 'u1');
    expect(d._parts[0].currentDistance).toBe(0);

    /* Reconnect: dedup starts empty, so the same activity is credited afresh. */
    const { counted } = await recordCountedActivity(db(d), {
      stravaActivityId: '1',
      userId: 'u1',
      credits: { c1: 10 },
    });
    await d.participation.updateMany({
      where: { userId: 'u1', challengeId: 'c1' },
      data: { currentDistance: { increment: 10 } },
    } as never);

    expect(counted).toBe(true);
    expect(d._parts[0].currentDistance).toBe(10);
  });
});

describe('purgeExpiredActivities', () => {
  const now = new Date('2026-08-07T00:00:00Z');
  const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000);

  it('drops cached activities past the retention window and keeps the rest', async () => {
    const d = makeDb({
      acts: [
        { stravaActivityId: 'old', userId: 'u1', createdAt: daysAgo(8) },
        { stravaActivityId: 'edge', userId: 'u1', createdAt: daysAgo(RETENTION_DAYS) },
        { stravaActivityId: 'fresh', userId: 'u1', createdAt: daysAgo(1) },
      ],
    });

    const out = await purgeExpiredActivities(db(d), { now });

    expect(out.purged).toBe(1);
    expect(d._acts.map((a) => a.stravaActivityId).sort()).toEqual(['edge', 'fresh']);
  });

  it('never touches the ledger, so purged activities stay deduplicated', async () => {
    const d = makeDb({
      refs: [{ stravaActivityId: 'old', userId: 'u1', credits: { c1: 10 }, createdAt: daysAgo(30) }],
      acts: [{ stravaActivityId: 'old', userId: 'u1', createdAt: daysAgo(30) }],
    });

    await purgeExpiredActivities(db(d), { now });

    expect(d._acts).toHaveLength(0);
    expect(await hasCountedActivity(db(d), 'old')).toBe(true);
  });
});
