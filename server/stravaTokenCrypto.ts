/**
 * AES-256-GCM at-rest encryption for Strava OAuth tokens.
 *
 * Storage shape:
 *   - encrypted: `{ _enc: 'v1', ct: <b64>, iv: <b64>, tag: <b64> }`
 *   - legacy plaintext: the raw `{ access_token, refresh_token, ... }` object
 *
 * Activation: set `STRAVA_TOKEN_ENCRYPTION_KEY` to a 32-byte value (base64 or hex).
 *   `openssl rand -base64 32`
 *
 * Read path always tries to decrypt; legacy plaintext rows pass through so the
 * migration script (`scripts/encrypt-strava-tokens.ts`) can be run lazily.
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { createLogger } from './logger.js';

const log = createLogger('stravaTokenCrypto');

const ENC_VERSION = 'v1';
const ALGO = 'aes-256-gcm';
const IV_LEN = 12;

let cachedKey: Buffer | null | undefined;

function loadKey(): Buffer | null {
  if (cachedKey !== undefined) return cachedKey;
  const raw = process.env.STRAVA_TOKEN_ENCRYPTION_KEY?.trim();
  if (!raw) {
    cachedKey = null;
    return cachedKey;
  }
  let buf: Buffer | null = null;
  try {
    buf = Buffer.from(raw, 'base64');
  } catch {
    buf = null;
  }
  if (!buf || buf.length !== 32) {
    /* Try hex if base64 wasn't 32 bytes. */
    try {
      const hex = Buffer.from(raw, 'hex');
      if (hex.length === 32) buf = hex;
    } catch {
      /* fall through */
    }
  }
  if (!buf || buf.length !== 32) {
    log.error('STRAVA_TOKEN_ENCRYPTION_KEY is set but not a valid 32-byte base64/hex value — refusing to use it');
    cachedKey = null;
    return cachedKey;
  }
  cachedKey = buf;
  return cachedKey;
}

export function isEncryptionEnabled(): boolean {
  return loadKey() !== null;
}

type EncryptedBlob = {
  _enc: typeof ENC_VERSION;
  ct: string;
  iv: string;
  tag: string;
};

function isEncryptedBlob(value: unknown): value is EncryptedBlob {
  return (
    !!value &&
    typeof value === 'object' &&
    (value as { _enc?: unknown })._enc === ENC_VERSION &&
    typeof (value as { ct?: unknown }).ct === 'string' &&
    typeof (value as { iv?: unknown }).iv === 'string' &&
    typeof (value as { tag?: unknown }).tag === 'string'
  );
}

/**
 * Encrypt a JSON-serializable token blob. When no key is configured, returns
 * the blob unchanged so writes remain transparently backward-compatible.
 */
export function encryptTokens(plain: unknown): unknown {
  const key = loadKey();
  if (!key) return plain;
  const json = JSON.stringify(plain);
  const iv = randomBytes(IV_LEN);
  const cipher = createCipheriv(ALGO, key, iv);
  const ct = Buffer.concat([cipher.update(json, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  const blob: EncryptedBlob = {
    _enc: ENC_VERSION,
    ct: ct.toString('base64'),
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
  };
  return blob;
}

/**
 * Decrypt a token blob if encrypted; pass-through if already plaintext.
 * Throws when the blob is encrypted but no/wrong key is available — fail-loud
 * is the right move because a wrong key means the request can't proceed safely.
 */
export function decryptTokens(stored: unknown): unknown {
  if (!isEncryptedBlob(stored)) return stored;
  const key = loadKey();
  if (!key) {
    throw new Error('Token is encrypted but STRAVA_TOKEN_ENCRYPTION_KEY is not configured');
  }
  const iv = Buffer.from(stored.iv, 'base64');
  const tag = Buffer.from(stored.tag, 'base64');
  const ct = Buffer.from(stored.ct, 'base64');
  const decipher = createDecipheriv(ALGO, key, iv);
  decipher.setAuthTag(tag);
  const json = Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
  return JSON.parse(json);
}
