import { describe, expect, it } from 'bun:test';
import { clearStoredActiveLibraryId } from '../src/hooks/useLibraryWorkspaceData';
import { groupAndSortMissingBooksBySeries } from '../src/lib/library-display';
import {
  clearSharedLibraryFilters,
  SHARED_LIBRARY_FILTERS_STORAGE_KEY,
} from '../src/lib/library-filters';
import { computeIsWorkspaceLoading, libraryPaths } from '../src/lib/library-routes';
import { computeFullLibrarySnapshotFingerprint } from '../src/lib/library-snapshot-idb';
import type { BookSummary, SeriesSummary } from '../src/types/api';

function makeBook(overrides: Partial<BookSummary> = {}): BookSummary {
  return {
    id: 'book-1',
    libraryId: 'lib-a',
    title: 'Test Book',
    updatedAt: '2025-01-01T00:00:00Z',
    rating: 4.5,
    ratingCount: 100,
    userRating: null,
    userReview: null,
    coverUrl: null,
    isOrganized: null,
    fileMetadataSynced: null,
    progress: null,
    ...overrides,
  } as unknown as BookSummary;
}

describe('Library Audit Phase 2 & 3 Web Regressions', () => {
  it('computeFullLibrarySnapshotFingerprint detects userRating, userReview, libraryId, isOrganized, and overallPositionSec changes', () => {
    const base = [makeBook()];
    const series: SeriesSummary[] = [];
    const fpBase = computeFullLibrarySnapshotFingerprint(base, series);

    expect(computeFullLibrarySnapshotFingerprint([makeBook({ userRating: 5 })], series)).not.toBe(
      fpBase
    );
    expect(
      computeFullLibrarySnapshotFingerprint([makeBook({ userReview: 'Great!' })], series)
    ).not.toBe(fpBase);
    expect(
      computeFullLibrarySnapshotFingerprint([makeBook({ libraryId: 'lib-b' })], series)
    ).not.toBe(fpBase);
    expect(
      computeFullLibrarySnapshotFingerprint([makeBook({ isOrganized: true })], series)
    ).not.toBe(fpBase);

    const fpTrack2Reset = computeFullLibrarySnapshotFingerprint(
      [
        makeBook({
          progress: {
            bookId: 'book-1',
            trackId: 't2',
            positionSec: 0,
            overallPositionSec: 1800,
            isFinished: false,
            finishedAt: null,
            playbackRate: 1,
            clientUpdatedAt: '2025-01-02T00:00:00Z',
            serverUpdatedAt: '2025-01-02T00:00:00Z',
          },
        }),
      ],
      series
    );
    const fpTrack1Reset = computeFullLibrarySnapshotFingerprint(
      [
        makeBook({
          progress: {
            bookId: 'book-1',
            trackId: 't1',
            positionSec: 0,
            overallPositionSec: 0,
            isFinished: false,
            finishedAt: null,
            playbackRate: 1,
            clientUpdatedAt: '2025-01-02T00:00:00Z',
            serverUpdatedAt: '2025-01-02T00:00:00Z',
          },
        }),
      ],
      series
    );
    expect(fpTrack2Reset).not.toBe(fpTrack1Reset);
  });

  it('clears stored active library ID and shared library filters on cross-user cleanup helpers', () => {
    const store = new Map<string, string>();
    const prev = (globalThis as { localStorage?: Storage }).localStorage;
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    };
    try {
      localStorage.setItem('audiobook_active_library_id', 'lib-secret');
      localStorage.setItem(
        SHARED_LIBRARY_FILTERS_STORAGE_KEY,
        JSON.stringify({ author: 'Secret' })
      );

      clearStoredActiveLibraryId();
      clearSharedLibraryFilters();

      expect(localStorage.getItem('audiobook_active_library_id')).toBeNull();
      expect(localStorage.getItem(SHARED_LIBRARY_FILTERS_STORAGE_KEY)).toBeNull();
    } finally {
      if (prev === undefined) {
        delete (globalThis as { localStorage?: Storage }).localStorage;
      } else {
        (globalThis as { localStorage?: Storage }).localStorage = prev;
      }
    }
  });

  it('encodes dynamic route IDs, scopes trackedBookDetail under libraryId, and unblocks /library/:id/add', () => {
    const scoped = libraryPaths('lib/1');
    expect(scoped.trackedBookDetail('tb/2')).toBe('/library/lib%2F1/tracked-books/tb%2F2');
    expect(scoped.seriesDetail('s/3')).toBe('/library/lib%2F1/series/s%2F3');
    expect(scoped.authorDetail('a/4')).toBe('/library/lib%2F1/authors/a%2F4');
    expect(scoped.narratorDetail('n/5')).toBe('/library/lib%2F1/narrators/n%2F5');

    expect(
      computeIsWorkspaceLoading({
        pathname: '/library/lib-1/add',
        loading: true,
        activeLibraryId: 'lib-1',
        loadedLibraryId: null,
        hasFullLibraryData: false,
        hasActiveLibrary: true,
        librariesLoaded: true,
        hasCachedAuthors: false,
        hasCachedNarrators: false,
        hasError: false,
      })
    ).toBe(false);
  });

  it('groupAndSortMissingBooksBySeries normalizes publishedDate and respects publishedYear-only entries', () => {
    const groups = groupAndSortMissingBooksBySeries(
      [
        {
          key: 's1-b1',
          seriesId: 's1',
          seriesName: 'Series One',
          seriesHref: '/library/lib-a/series/s1',
          missing: {
            title: 'Book 1',
            asin: 'B001',
            authorLabel: 'Author A',
            publishedDate: '2025-06-01',
            publishedYear: 2025,
            durationSec: 3600,
            rating: 4.5,
            ratingCount: 100,
            coverUrl: null,
          },
        },
        {
          key: 's1-b2',
          seriesId: 's1',
          seriesName: 'Series One',
          seriesHref: '/library/lib-a/series/s1',
          missing: {
            title: 'Book 2',
            asin: 'B002',
            authorLabel: 'Author A',
            publishedDate: null,
            publishedYear: 2027,
            durationSec: 3600,
            rating: 4.5,
            ratingCount: 100,
            coverUrl: null,
          },
        },
        {
          key: 's2-b1',
          seriesId: 's2',
          seriesName: 'Series Two',
          seriesHref: '/library/lib-a/series/s2',
          missing: {
            title: 'Other Book',
            asin: 'B003',
            authorLabel: 'Author B',
            publishedDate: '2026-03-01',
            publishedYear: 2026,
            durationSec: 3600,
            rating: 4.5,
            ratingCount: 100,
            coverUrl: null,
          },
        },
      ],
      [],
      'published',
      'desc'
    );

    // Series One has a 2027 publishedYear entry so it must sort ahead of Series Two (2026-03-01) in desc order
    expect(groups.map((g) => g.seriesId)).toEqual(['s1', 's2']);
  });
});
