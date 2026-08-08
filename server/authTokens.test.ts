import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  signAccessToken,
  verifyAccessToken,
  hashOpaqueToken,
  randomTokenUrlSafe,
} from './authTokens.js';

describe('authTokens', () => {
  const orig = process.env.AUTH_SESSION_SECRET;
  beforeEach(() => {
    process.env.AUTH_SESSION_SECRET = 'a'.repeat(32);
  });
  afterEach(() => {
    if (orig === undefined) delete process.env.AUTH_SESSION_SECRET;
    else process.env.AUTH_SESSION_SECRET = orig;
  });

  it('signs and verifies access tokens', () => {
    const token = signAccessToken({ userId: 'u1', sessionId: 's1' });
    const claims = verifyAccessToken(token);
    expect(claims).toEqual({ userId: 'u1', sessionId: 's1' });
  });

  it('rejects tokens with a tampered payload', () => {
    const token = signAccessToken({ userId: 'u1', sessionId: 's1' });
    const [h, b, sig] = token.split('.');
    const decoded = JSON.parse(Buffer.from(b, 'base64url').toString('utf8')) as Record<string, unknown>;
    decoded.sub = 'attacker';
    const tampered = Buffer.from(JSON.stringify(decoded), 'utf8').toString('base64url').replace(/=+$/g, '');
    expect(verifyAccessToken(`${h}.${tampered}.${sig}`)).toBeNull();
  });

  it('rejects tokens signed with a different secret', () => {
    const token = signAccessToken({ userId: 'u1', sessionId: 's1' });
    process.env.AUTH_SESSION_SECRET = 'b'.repeat(32);
    expect(verifyAccessToken(token)).toBeNull();
  });

  it('rejects garbage', () => {
    expect(verifyAccessToken('not-a-jwt')).toBeNull();
    expect(verifyAccessToken('a.b')).toBeNull();
    expect(verifyAccessToken('')).toBeNull();
  });

  it('hashOpaqueToken is deterministic and changes with secret', () => {
    const a = hashOpaqueToken('value');
    const b = hashOpaqueToken('value');
    expect(a).toBe(b);
    process.env.AUTH_SESSION_SECRET = 'b'.repeat(32);
    const c = hashOpaqueToken('value');
    expect(c).not.toBe(a);
  });

  it('randomTokenUrlSafe produces fresh url-safe tokens', () => {
    const a = randomTokenUrlSafe();
    const b = randomTokenUrlSafe();
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[A-Za-z0-9_-]+$/);
  });
});
