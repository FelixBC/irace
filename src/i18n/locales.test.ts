import { describe, it, expect } from 'vitest';
import en from './locales/en.json';
import es from './locales/es.json';

function flattenKeys(value: unknown, prefix = ''): string[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [prefix];
  return Object.entries(value as Record<string, unknown>).flatMap(([key, child]) =>
    flattenKeys(child, prefix ? `${prefix}.${key}` : key)
  );
}

describe('i18n locales', () => {
  const enKeys = flattenKeys(en);
  const esKeys = flattenKeys(es);

  it('define exactly the same keys', () => {
    const inEnOnly = enKeys.filter((k) => !esKeys.includes(k));
    const inEsOnly = esKeys.filter((k) => !enKeys.includes(k));

    expect({ inEnOnly, inEsOnly }).toEqual({ inEnOnly: [], inEsOnly: [] });
  });

  it('have no empty translations', () => {
    const empty = (locale: string, obj: unknown, prefix = ''): string[] => {
      if (typeof obj === 'string') return obj.trim() ? [] : [`${locale}:${prefix}`];
      if (!obj || typeof obj !== 'object') return [];
      return Object.entries(obj as Record<string, unknown>).flatMap(([k, v]) =>
        empty(locale, v, prefix ? `${prefix}.${k}` : k)
      );
    };

    expect([...empty('en', en), ...empty('es', es)]).toEqual([]);
  });

  it('agree on interpolation placeholders for every key', () => {
    const placeholders = (s: string) => (s.match(/\{\{[^}]+\}\}/g) ?? []).sort();
    const read = (obj: unknown, path: string): unknown =>
      path.split('.').reduce<unknown>((acc, k) => (acc as Record<string, unknown>)?.[k], obj);

    const mismatched = enKeys.filter((key) => {
      const a = read(en, key);
      const b = read(es, key);
      if (typeof a !== 'string' || typeof b !== 'string') return false;
      return JSON.stringify(placeholders(a)) !== JSON.stringify(placeholders(b));
    });

    expect(mismatched).toEqual([]);
  });
});
