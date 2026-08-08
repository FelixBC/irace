import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

describe('stravaTokenCrypto', () => {
  const origKey = process.env.STRAVA_TOKEN_ENCRYPTION_KEY;

  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    if (origKey === undefined) delete process.env.STRAVA_TOKEN_ENCRYPTION_KEY;
    else process.env.STRAVA_TOKEN_ENCRYPTION_KEY = origKey;
  });

  it('round-trips when a key is configured', async () => {
    process.env.STRAVA_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 1).toString('base64');
    const mod = await import('./stravaTokenCrypto.js');
    const tokens = { access_token: 'a', refresh_token: 'r', expires_at: 1, expires_in: 3600 };
    const encrypted = mod.encryptTokens(tokens) as Record<string, unknown>;
    expect(encrypted._enc).toBe('v1');
    expect(encrypted.access_token).toBeUndefined();
    const decrypted = mod.decryptTokens(encrypted);
    expect(decrypted).toEqual(tokens);
    expect(mod.isEncryptionEnabled()).toBe(true);
  });

  it('passes plaintext through when no key is configured', async () => {
    delete process.env.STRAVA_TOKEN_ENCRYPTION_KEY;
    const mod = await import('./stravaTokenCrypto.js');
    const tokens = { access_token: 'a', refresh_token: 'r' };
    expect(mod.encryptTokens(tokens)).toEqual(tokens);
    expect(mod.decryptTokens(tokens)).toEqual(tokens);
    expect(mod.isEncryptionEnabled()).toBe(false);
  });
});
