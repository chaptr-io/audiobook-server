import { describe, expect, it } from 'bun:test';
import {
  clearSessionDetailCache,
  readSessionDetail,
  removeSessionDetail,
  writeSessionDetail,
} from '../src/lib/detail-session-cache';

describe('detail-session-cache', () => {
  it('persists, restores, invalidates, and clears detail entries in sessionStorage', () => {
    const store = new Map<string, string>();
    const prevWindow = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = {
      sessionStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
        removeItem: (k: string) => {
          store.delete(k);
        },
      },
    };

    try {
      writeSessionDetail('book:b1', { id: 'b1', title: 'Book One' });
      writeSessionDetail('series:lib1:s1', { id: 's1', name: 'Dungeon Crawler Carl' });
      writeSessionDetail('author:lib1:a1', { id: 'a1', name: 'Matt Dinniman' });
      writeSessionDetail('narrator:lib1:n1', { id: 'n1', name: 'Jeff Hays' });
      writeSessionDetail('stats:overview', { totalSeconds: 123 });

      expect(readSessionDetail('book:b1')).toEqual({ id: 'b1', title: 'Book One' });
      expect(readSessionDetail('series:lib1:s1')).toEqual({
        id: 's1',
        name: 'Dungeon Crawler Carl',
      });
      expect(readSessionDetail('author:lib1:a1')).toEqual({ id: 'a1', name: 'Matt Dinniman' });
      expect(readSessionDetail('narrator:lib1:n1')).toEqual({ id: 'n1', name: 'Jeff Hays' });
      // Non-detail prefixes are not persisted
      expect(readSessionDetail('stats:overview')).toBeUndefined();

      removeSessionDetail('series:lib1:s1');
      expect(readSessionDetail('series:lib1:s1')).toBeUndefined();
      expect(readSessionDetail('author:lib1:a1')).toEqual({ id: 'a1', name: 'Matt Dinniman' });

      removeSessionDetail('author:', { prefix: true });
      expect(readSessionDetail('author:lib1:a1')).toBeUndefined();
      expect(readSessionDetail('narrator:lib1:n1')).toEqual({ id: 'n1', name: 'Jeff Hays' });

      clearSessionDetailCache();
      expect(readSessionDetail('book:b1')).toBeUndefined();
      expect(readSessionDetail('narrator:lib1:n1')).toBeUndefined();
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = prevWindow;
      }
    }
  });
});
