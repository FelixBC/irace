import { describe, it, expect } from 'vitest';
import { rateLimit } from './rateLimit.js';

describe('rateLimit (in-memory fallback path)', () => {
  it('allows requests up to the limit then rejects', () => {
    const key = `t1:${Math.random()}`;
    const opts = { limit: 3, windowMs: 1_000 };
    expect(rateLimit(key, opts).ok).toBe(true);
    expect(rateLimit(key, opts).ok).toBe(true);
    expect(rateLimit(key, opts).ok).toBe(true);
    expect(rateLimit(key, opts).ok).toBe(false);
  });

  it('resets after the window elapses', async () => {
    const key = `t2:${Math.random()}`;
    const opts = { limit: 1, windowMs: 50 };
    expect(rateLimit(key, opts).ok).toBe(true);
    expect(rateLimit(key, opts).ok).toBe(false);
    await new Promise((r) => setTimeout(r, 80));
    expect(rateLimit(key, opts).ok).toBe(true);
  });

  it('reports remaining accurately', () => {
    const key = `t3:${Math.random()}`;
    const opts = { limit: 5, windowMs: 1_000 };
    const r1 = rateLimit(key, opts);
    const r2 = rateLimit(key, opts);
    expect(r1.remaining).toBe(4);
    expect(r2.remaining).toBe(3);
  });
});
