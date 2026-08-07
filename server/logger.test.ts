import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createLogger } from './logger.js';

describe('createLogger', () => {
  const origEnv = { ...process.env };
  let consoleLog: ReturnType<typeof vi.spyOn>;
  let consoleWarn: ReturnType<typeof vi.spyOn>;
  let consoleError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    consoleLog = vi.spyOn(console, 'log').mockImplementation(() => {});
    consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    consoleLog.mockRestore();
    consoleWarn.mockRestore();
    consoleError.mockRestore();
    process.env = { ...origEnv };
  });

  it('emits JSON in production with redacted secret fields', () => {
    process.env.NODE_ENV = 'production';
    const log = createLogger('test');
    log.info('login', { userId: 'u1', accessToken: 'leak-me', nested: { refresh_token: 'nope' } });

    expect(consoleLog).toHaveBeenCalledTimes(1);
    const arg = consoleLog.mock.calls[0][0] as string;
    expect(() => JSON.parse(arg)).not.toThrow();
    const record = JSON.parse(arg);
    expect(record.level).toBe('info');
    expect(record.scope).toBe('test');
    expect(record.fields[0].userId).toBe('u1');
    expect(record.fields[0].accessToken).toBe('[redacted]');
    expect(record.fields[0].nested.refresh_token).toBe('[redacted]');
  });

  it('errors serialize as structured records', () => {
    process.env.NODE_ENV = 'production';
    const log = createLogger('test');
    log.error('boom', new Error('kaboom'));

    expect(consoleError).toHaveBeenCalledTimes(1);
    const record = JSON.parse(consoleError.mock.calls[0][0] as string);
    expect(record.fields[0].message).toBe('kaboom');
  });

  it('non-production uses human prefix and skips JSON', () => {
    process.env.NODE_ENV = 'test';
    delete process.env.LOG_DEBUG;
    const log = createLogger('scope1');
    log.warn('hello', { a: 1 });
    expect(consoleWarn).toHaveBeenCalledWith('[scope1]', 'hello', { a: 1 });
  });

  it('debug is gated by LOG_DEBUG in production', () => {
    process.env.NODE_ENV = 'production';
    delete process.env.LOG_DEBUG;
    let log = createLogger('test');
    log.debug('off');
    expect(consoleLog).not.toHaveBeenCalled();

    process.env.LOG_DEBUG = '1';
    log = createLogger('test');
    log.debug('on');
    expect(consoleLog).toHaveBeenCalledTimes(1);
  });
});
