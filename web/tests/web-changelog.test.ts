import { describe, expect, it } from 'bun:test';
import { WEB_APP_VERSION, WEB_CHANGELOG } from '../src/data/web-changelog';
import { compareAppVersions } from '../src/lib/app-version';

describe('WEB_CHANGELOG', () => {
  it('uses SemVer starting at 1.0.0 in strictly descending order', () => {
    expect(WEB_CHANGELOG.length).toBeGreaterThan(0);
    expect(WEB_APP_VERSION).toBe(WEB_CHANGELOG[0]!.version);

    const seen = new Set<string>();
    for (let i = 0; i < WEB_CHANGELOG.length; i++) {
      const entry = WEB_CHANGELOG[i]!;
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
        const prev = WEB_CHANGELOG[i - 1]!;
        expect(compareAppVersions(prev.version, entry.version)).toBe(1);
      }
    }

    const oldest = WEB_CHANGELOG[WEB_CHANGELOG.length - 1]!;
    expect(oldest.version).toBe('1.0.0');
  });
});
