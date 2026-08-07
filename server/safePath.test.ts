import { describe, it, expect } from 'vitest';
import { sanitizeReturnPath } from './safePath.js';

describe('sanitizeReturnPath', () => {
  it('accepts simple same-origin paths', () => {
    expect(sanitizeReturnPath('/')).toBe('/');
    expect(sanitizeReturnPath('/profile')).toBe('/profile');
    expect(sanitizeReturnPath('/race/abc?x=1')).toBe('/race/abc?x=1');
    expect(sanitizeReturnPath('%2Fjoin%2FABC')).toBe('/join/ABC');
  });

  it('rejects protocol-relative URLs (open redirect)', () => {
    expect(sanitizeReturnPath('//evil.com')).toBeNull();
    expect(sanitizeReturnPath('///evil.com')).toBeNull();
  });

  it('rejects backslash variants', () => {
    expect(sanitizeReturnPath('/\\evil.com')).toBeNull();
    expect(sanitizeReturnPath('/path\\with\\backslash')).toBeNull();
  });

  it('rejects absolute URLs', () => {
    expect(sanitizeReturnPath('https://evil.com')).toBeNull();
    expect(sanitizeReturnPath('javascript:alert(1)')).toBeNull();
  });

  it('rejects empty / non-string / overlong / non-leading-slash', () => {
    expect(sanitizeReturnPath('')).toBeNull();
    expect(sanitizeReturnPath(null)).toBeNull();
    expect(sanitizeReturnPath(undefined)).toBeNull();
    expect(sanitizeReturnPath('profile')).toBeNull();
    expect(sanitizeReturnPath('/' + 'a'.repeat(300))).toBeNull();
  });
});
