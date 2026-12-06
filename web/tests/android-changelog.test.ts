import { describe, expect, it } from 'bun:test';
import { ANDROID_CHANGELOG, compareAppVersions } from '../src/data/android-changelog';

describe('compareAppVersions', () => {
  it('compares SemVer and major.minor strings numerically', () => {
    expect(compareAppVersions('1.2.3', '1.2.2')).toBe(1);
    expect(compareAppVersions('1.2.2', '1.2.3')).toBe(-1);
    expect(compareAppVersions('1.2.3', '1.2.3')).toBe(0);
    expect(compareAppVersions('1.10.0', '1.2.9')).toBe(1);
    expect(compareAppVersions('2.0.0', '1.99.99')).toBe(1);
    expect(compareAppVersions('1.27', '1.26')).toBe(1);
  });

  it('tolerates leading v prefix and whitespace', () => {
    expect(compareAppVersions(' v1.27 ', '1.27')).toBe(0);
    expect(compareAppVersions('V1.28', 'v1.27')).toBe(1);
  });

  it('handles different segment lengths and malformed inputs safely', () => {
    expect(compareAppVersions('1.26.1', '1.26')).toBe(1);
    expect(compareAppVersions('1.26.0', '1.26')).toBe(0);
    expect(compareAppVersions('', '1.00')).toBe(-1);
    expect(compareAppVersions('1.00', 'invalid')).toBe(1);
    expect(compareAppVersions('invalid', 'also-invalid')).toBe(0);
  });
});

describe('ANDROID_CHANGELOG', () => {
  it('contains unique, strictly descending entries with valid dates and changes', () => {
    expect(ANDROID_CHANGELOG.length).toBeGreaterThan(0);

    const seen = new Set<string>();
    for (let i = 0; i < ANDROID_CHANGELOG.length; i++) {
      const entry = ANDROID_CHANGELOG[i]!;
      expect(entry.version).toMatch(/^\d+\.\d+\.\d+$/);
      expect(compareAppVersions(entry.version, '1.0.0')).toBeGreaterThanOrEqual(0);
      expect(seen.has(entry.version)).toBe(false);
      seen.add(entry.version);

      expect(entry.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(entry.title.trim().length).toBeGreaterThan(0);
      expect(entry.changes.length).toBeGreaterThan(0);
      for (const change of entry.changes) {
        expect(change.trim().length).toBeGreaterThan(0);
      }

      if (i > 0) {
        const prev = ANDROID_CHANGELOG[i - 1]!;
        expect(compareAppVersions(prev.version, entry.version)).toBe(1);
      }
    }
  });
});
