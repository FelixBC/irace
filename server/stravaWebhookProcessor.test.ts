import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  handleStravaWebhookVerification,
  processStravaWebhookEvent,
} from './stravaWebhookProcessor.js';

describe('handleStravaWebhookVerification', () => {
  const origToken = process.env.STRAVA_WEBHOOK_VERIFY_TOKEN;
  afterEach(() => {
    if (origToken === undefined) delete process.env.STRAVA_WEBHOOK_VERIFY_TOKEN;
    else process.env.STRAVA_WEBHOOK_VERIFY_TOKEN = origToken;
  });

  it('503s when the verify token env is missing', () => {
    delete process.env.STRAVA_WEBHOOK_VERIFY_TOKEN;
    const out = handleStravaWebhookVerification({ 'hub.mode': 'subscribe', 'hub.verify_token': 'x', 'hub.challenge': 'c' });
    expect(out.status).toBe(503);
  });

  it('echoes the challenge on a matching verify token', () => {
    process.env.STRAVA_WEBHOOK_VERIFY_TOKEN = 'secret-token';
    const out = handleStravaWebhookVerification({
      'hub.mode': 'subscribe',
      'hub.verify_token': 'secret-token',
      'hub.challenge': 'echo-me',
    });
    expect(out.status).toBe(200);
    expect(out.body).toEqual({ 'hub.challenge': 'echo-me' });
  });

  it('forbids a wrong verify token', () => {
    process.env.STRAVA_WEBHOOK_VERIFY_TOKEN = 'secret-token';
    const out = handleStravaWebhookVerification({
      'hub.mode': 'subscribe',
      'hub.verify_token': 'wrong',
      'hub.challenge': 'c',
    });
    expect(out.status).toBe(403);
  });
});

describe('processStravaWebhookEvent payload validation', () => {
  let originalFetch: typeof fetch;
  beforeEach(() => {
    originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(() => Promise.reject(new Error('fetch should not be called for invalid payloads'))) as unknown as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('ignores non-objects', async () => {
    await expect(processStravaWebhookEvent(null)).resolves.toBeUndefined();
    await expect(processStravaWebhookEvent('hi')).resolves.toBeUndefined();
    await expect(processStravaWebhookEvent([1, 2])).resolves.toBeUndefined();
  });

  it('ignores unknown object_type values', async () => {
    await expect(
      processStravaWebhookEvent({ object_type: 'route', aspect_type: 'create', object_id: 1, owner_id: 1 })
    ).resolves.toBeUndefined();
  });

  it('ignores unknown aspect_type values', async () => {
    await expect(
      processStravaWebhookEvent({ object_type: 'activity', aspect_type: 'review', object_id: 1, owner_id: 1 })
    ).resolves.toBeUndefined();
  });

  it('ignores payloads with non-numeric IDs', async () => {
    await expect(
      processStravaWebhookEvent({ object_type: 'activity', aspect_type: 'create', object_id: 'abc', owner_id: 1 })
    ).resolves.toBeUndefined();
    await expect(
      processStravaWebhookEvent({ object_type: 'activity', aspect_type: 'create', object_id: 1, owner_id: -5 })
    ).resolves.toBeUndefined();
  });
});
