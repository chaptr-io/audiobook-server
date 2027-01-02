import { describe, expect, it } from 'bun:test';
import {
  computeAutoExpandListSeries,
  computeHasCollapsibleSeries,
  computeLibraryRatingPriors,
  computeLibrarySortOptions,
  computeSeriesIdByName,
  computeStatusFilteredBooks,
  computeStatusPills,
  computeVisibleTotals,
  filterAndSortMissingBooks,
  filterCatalogBooks,
  groupMissingEntries,
  mergeSortedCatalogWithLiveBooks,
  sortCatalogBooks,
} from '../src/components/library/library-book-pipeline';
import {
  computeLibraryFacetOptions,
  computeMissingBookPool,
  computeSeriesIssueSets,
  type MissingBookPoolEntry,
} from '../src/components/library/library-series-issues';
import { DEFAULT_RATING_SORT_PRIOR } from '../src/lib/sort';
import type { BookSummary, SeriesSummary, TrackedBookSummary } from '../src/types/api';

function makeBook(overrides: Partial<BookSummary> = {}): BookSummary {
  return {
    id: 'b1',
    libraryId: 'lib-1',
    title: 'Alpha',
    subtitle: null,
    author: 'Alice Author',
    authors: [{ id: 'a1', name: 'Alice Author' }],
    narrator: 'Nick Narrator',
    narrators: [{ id: 'n1', name: 'Nick Narrator' }],
    series: null,
    seriesIndex: null,
    seriesList: [],
    description: null,
    publisher: null,
    publishedYear: 2024,
    publishedDate: '2024-01-01',
    language: 'en',
    isbn: null,
    asin: 'B00001',
    genres: ['Sci-Fi'],
    tags: ['fav'],
    rating: 4.5,
    ratingCount: 100,
    ratingSource: 'audible',
    userRating: null,
    userReview: null,
    explicit: false,
    abridged: false,
    durationSec: 3600,
    sizeBytes: 1000,
    chapterCount: 5,
    audioCodec: 'aac',
    hasAudio: true,
    hasEbook: false,
    isSingleFile: true,
    hasCover: true,
    coverUrl: '/cover.jpg',
    loudness: null,
    isMatched: true,
    matchedSource: 'audible',
    matchedMethod: 'quick',
    matchedAt: '2026-01-01T00:00:00.000Z',
    missingAt: null,
    isOrganized: true,
    organizedAt: null,
    fileMetadataSynced: true,
    fileMetadataDiffCount: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    progress: null,
    ...overrides,
  } as unknown as BookSummary;
}

function makeSeries(overrides: Partial<SeriesSummary> = {}): SeriesSummary {
  return {
    id: 's1',
    name: 'Test Series',
    description: null,
    fallbackDescription: null,
    fallbackDescriptionBookTitle: null,
    audibleMissingCount: null,
    audibleMissingBooks: null,
    audibleCheckedAt: '2026-01-02T00:00:00.000Z',
    audibleCheckedRegion: 'us',
    ignoreMissingReleased: false,
    hasSplitFolders: false,
    bookCount: 2,
    completedCount: 0,
    totalDurationSec: 7200,
    books: [
      {
        id: 'b1',
        title: 'Book 1',
        sequence: '1',
        coverUrl: null,
        durationSec: 3600,
        isFinished: false,
      },
      {
        id: 'b3',
        title: 'Book 3',
        sequence: '3',
        coverUrl: null,
        durationSec: 3600,
        isFinished: false,
      },
    ],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeMissingEntry(overrides: Partial<MissingBookPoolEntry> = {}): MissingBookPoolEntry {
  return {
    key: 'm1',
    seriesId: 's1',
    seriesName: 'Test Series',
    seriesHref: '/library/lib-1/series/s1',
    seriesBookCount: 1,
    seriesMissingCount: 1,
    trackedBookId: null,
    createdAt: '2026-01-02T00:00:00.000Z',
    missing: {
      key: 'missing-1',
      asin: 'B00010',
      title: 'Missing One',
      authorLabel: 'Alice Author',
      narrators: ['Nick Narrator'],
      sequence: '2',
      sequenceSort: 2,
      publishedYear: 2024,
      publishedDate: '2024-06-01',
      durationSec: 7200,
      rating: 4.5,
      ratingCount: 50,
      coverUrl: null,
      audibleUrl: 'https://www.audible.com/pd/B00010',
      audibleTld: 'com',
      customSearchLinks: [],
      source: 'audible',
      isUpcoming: false,
      isUnmonitored: false,
    },
    ...overrides,
  };
}

describe('library-series-issues helpers', () => {
  it('computeSeriesIssueSets indexes split folders and sequence gaps by id and lowercase name key', () => {
    const sets = computeSeriesIssueSets([
      makeSeries({ id: 's-split', name: ' Split Saga ', hasSplitFolders: true, books: [] }),
      makeSeries({
        id: 's-gap',
        name: 'Gap Saga',
        hasSplitFolders: false,
        books: [
          {
            id: 'b1',
            title: 'One',
            sequence: '1',
            coverUrl: null,
            durationSec: 100,
            isFinished: false,
          },
          {
            id: 'b3',
            title: 'Three',
            sequence: '3',
            coverUrl: null,
            durationSec: 100,
            isFinished: false,
          },
        ],
      }),
      makeSeries({
        id: 's-ok',
        name: 'Clean Saga',
        hasSplitFolders: false,
        books: [
          {
            id: 'b1',
            title: 'One',
            sequence: '1',
            coverUrl: null,
            durationSec: 100,
            isFinished: false,
          },
          {
            id: 'b2',
            title: 'Two',
            sequence: '2',
            coverUrl: null,
            durationSec: 100,
            isFinished: false,
          },
        ],
      }),
    ]);

    expect(sets.splitFolders.has('s-split')).toBe(true);
    expect(sets.splitFolders.has('name:split saga')).toBe(true);
    expect(sets.splitFolders.has('s-gap')).toBe(false);

    expect(sets.sequenceGaps.has('s-gap')).toBe(true);
    expect(sets.sequenceGaps.has('name:gap saga')).toBe(true);
    expect(sets.sequenceGaps.has('s-ok')).toBe(false);
  });

  it('computeMissingBookPool ignores opted-out series, merges tracked books, and sorts upcoming by date', () => {
    const ignored = makeSeries({
      id: 's-ignored',
      name: 'Ignored',
      ignoreMissingReleased: true,
    });
    const active = makeSeries({
      id: 's-active',
      name: 'Active Saga',
      audibleMissingBooks: [
        {
          asin: 'B100',
          title: 'Active Book 2',
          subtitle: null,
          sequence: '2',
          authors: ['Alice Author'],
          narrators: [],
          coverUrl: null,
          publishedDate: '2024-03-01',
          durationSec: 3600,
          rating: 4.5,
          ratingCount: 100,
          audibleUrl: 'https://www.audible.com/pd/B100',
          region: 'us',
        },
        {
          asin: 'B200',
          title: 'Future Book 4',
          subtitle: null,
          sequence: '4',
          authors: ['Alice Author'],
          narrators: [],
          coverUrl: null,
          publishedDate: '2099-05-01',
          durationSec: 3600,
          rating: null,
          ratingCount: null,
          audibleUrl: 'https://www.audible.com/pd/B200',
          region: 'us',
        },
      ],
    });
    const trackedBooks: TrackedBookSummary[] = [
      {
        id: 'tb-enrich',
        title: 'Active Book 2',
        authors: ['Alice Author'],
        narrators: ['Enriched Narrator'],
        asin: 'B100',
        seriesName: 'Active Saga',
        existingSeriesId: 's-active',
        publishedDate: '2024-03-01',
        createdAt: '2026-02-01T00:00:00.000Z',
        isUpcoming: false,
      } as unknown as TrackedBookSummary,
      {
        id: 'tb-upcoming',
        title: 'Early Future Standalone',
        authors: ['Bob Author'],
        narrators: [],
        asin: 'B300',
        seriesName: null,
        existingSeriesId: null,
        publishedDate: '2099-01-01',
        createdAt: '2026-02-02T00:00:00.000Z',
        isUpcoming: true,
      } as unknown as TrackedBookSummary,
    ];

    const pool = computeMissingBookPool({
      seriesList: [ignored, active],
      trackedBooks,
      catalogBooks: [
        makeBook({
          id: 'b1',
          seriesList: [{ id: 's-active', name: 'Active Saga', sequence: '1' }],
        }),
      ],
      audibleRegion: 'us',
      customSearchLinks: [],
      libraryId: 'lib-1',
      unmonitoredKeys: new Set(),
      includeUnmonitoredInPool: false,
    });

    expect(pool.seriesMissingReleasedCounts.has('s-ignored')).toBe(false);
    expect(pool.seriesMissingReleasedCounts.get('s-active')).toBeGreaterThanOrEqual(1);
    const enriched = pool.allMissingReleasedBooks.find((e) => e.missing.asin === 'B100');
    expect(enriched?.trackedBookId).toBe('tb-enrich');
    expect(enriched?.missing.narrators).toEqual(['Enriched Narrator']);
    expect(pool.allUpcomingBooks.map((e) => e.missing.asin)).toEqual(['B300', 'B200']);
  });

  it('computeLibraryFacetOptions dedupes missing rating ASINs and excludes ebook-only books from file metadata', () => {
    const audioBook = makeBook({
      id: 'b-audio',
      hasAudio: true,
      hasEbook: false,
      audioCodec: 'opus',
      fileMetadataSynced: null,
      series: 'Saga',
      seriesList: [{ id: 's1', name: 'Saga', sequence: '1' }],
    });
    const ebookOnly = makeBook({
      id: 'b-ebook',
      hasAudio: false,
      hasEbook: true,
      audioCodec: null,
      durationSec: 0,
      fileMetadataSynced: null,
      rating: null,
      asin: null,
    });
    const missingA = makeMissingEntry({ key: 'm1' });
    const missingDupAsin = makeMissingEntry({ key: 'm2' });

    const facets = computeLibraryFacetOptions({
      catalogBooks: [audioBook, ebookOnly],
      allMissingReleasedBooks: [missingA, missingDupAsin],
      showUnmonitoredMissing: false,
      allMonitoredMissingEntries: [missingA, missingDupAsin],
      seriesIssueSets: { splitFolders: new Set(), sequenceGaps: new Set() },
      seriesList: [],
      showMissingInLibrary: true,
    });

    expect(facets.uncheckedFileMetadataCount).toBe(1);
    // audioBook (4.5) + deduped missing ASIN B00010 (4.5) = 2 (not 3)
    expect(facets.ratingOptions.find((o) => o.value === '4.5_plus')?.count).toBe(2);
    // 'unknown' codec always sorts last
    expect(facets.codecOptions.at(-1)?.value).toBe('unknown');
    expect(facets.authorIdByName.get('alice author')).toBe('a1');
  });
});

describe('library-book-pipeline helpers', () => {
  it('filterCatalogBooks applies facet filters and multi-token search', () => {
    const sciFiSeries = makeBook({
      id: 'b1',
      title: 'Dune Messiah',
      author: 'Frank Herbert',
      authors: [{ id: 'a1', name: 'Frank Herbert' }],
      series: 'Dune',
      seriesList: [{ id: 's-dune', name: 'Dune', sequence: '2' }],
      genres: ['Sci-Fi'],
      tags: ['classic'],
      audioCodec: 'opus',
      hasAudio: true,
      hasEbook: true,
      isMatched: true,
      isOrganized: true,
      fileMetadataSynced: true,
    });
    const standaloneFantasy = makeBook({
      id: 'b2',
      title: 'Standalone Fantasy',
      author: 'Ursula Le Guin',
      authors: [{ id: 'a2', name: 'Ursula Le Guin' }],
      series: null,
      seriesList: [],
      genres: ['Fantasy'],
      tags: ['modern'],
      audioCodec: 'mp3',
      hasAudio: true,
      hasEbook: false,
      isMatched: false,
      isOrganized: false,
      fileMetadataSynced: false,
    });

    const filtered = filterCatalogBooks({
      catalogBooks: [sciFiSeries, standaloneFantasy],
      deferredSearch: 'herbert messiah',
      selectedType: 'series',
      selectedFormat: 'hybrid',
      selectedRating: '4_plus',
      selectedMyRating: '',
      selectedAuthor: 'frank herbert',
      selectedTag: 'classic',
      selectedGenre: 'sci-fi',
      selectedNarrator: '',
      selectedMatch: 'matched',
      selectedOrganization: 'organized',
      selectedFileMetadata: 'in_sync',
      selectedCodecs: ['opus'],
      selectedIssue: '',
      seriesMissingReleasedCounts: new Map(),
      seriesIssueSets: { splitFolders: new Set(), sequenceGaps: new Set() },
    });

    expect(filtered.map((b) => b.id)).toEqual(['b1']);
  });

  it('filterAndSortMissingBooks filters by author/narrator/rating/search and sorts with Bayesian rating', () => {
    const lowCountFiveStar = makeMissingEntry({
      key: 'low-v',
      missing: {
        ...makeMissingEntry().missing,
        asin: 'B001',
        title: 'Obscure Five Star',
        authorLabel: 'Alice Author',
        rating: 5.0,
        ratingCount: 1,
      },
    });
    const highCountStrong = makeMissingEntry({
      key: 'high-v',
      missing: {
        ...makeMissingEntry().missing,
        asin: 'B002',
        title: 'Proven Classic',
        authorLabel: 'Alice Author',
        rating: 4.8,
        ratingCount: 5000,
      },
    });
    const otherAuthor = makeMissingEntry({
      key: 'other',
      missing: {
        ...makeMissingEntry().missing,
        asin: 'B003',
        title: 'Other Book',
        authorLabel: 'Zoe Author',
        rating: 4.9,
        ratingCount: 1000,
      },
    });

    const result = filterAndSortMissingBooks({
      activeMissingPool: [lowCountFiveStar, highCountStrong, otherAuthor],
      deferredSearch: '',
      selectedAuthor: 'Alice Author',
      selectedNarrator: 'Nick Narrator',
      selectedRating: '4.5_plus',
      sort: 'rating',
      sortDir: 'desc',
      ratingPrior: { mean: 4.2, weight: 50 },
    });

    expect(result.map((e) => e.key)).toEqual(['high-v', 'low-v']);
  });

  it('computeLibraryRatingPriors and sortCatalogBooks shrink low-vote books toward the prior', () => {
    const books = [
      makeBook({ id: 'low', title: 'Low Votes', rating: 5.0, ratingCount: 1 }),
      makeBook({ id: 'high', title: 'High Votes', rating: 4.7, ratingCount: 4000 }),
      makeBook({ id: 'baseline-1', title: 'Baseline 1', rating: 4.0, ratingCount: 200 }),
      makeBook({ id: 'baseline-2', title: 'Baseline 2', rating: 4.1, ratingCount: 200 }),
      makeBook({ id: 'unrated', title: 'Unrated', rating: null, ratingCount: null }),
    ];

    const { ratingPrior } = computeLibraryRatingPriors(books);
    const sorted = sortCatalogBooks(
      books,
      'rating',
      'desc',
      new Map(),
      new Map(),
      new Map(),
      ratingPrior
    );

    expect(sorted[0]?.id).toBe('high');
    expect(sorted.at(-1)?.id).toBe('unrated');
  });

  it('handles status filtering, live-progress merging, totals, collapse flags, grouping, and pills', () => {
    const finished = makeBook({
      id: 'b-fin',
      durationSec: 100,
      sizeBytes: 10,
      progress: {
        bookId: 'b-fin',
        trackId: 't1',
        positionSec: 100,
        overallPositionSec: 100,
        isFinished: true,
        finishedAt: '2026-01-01T00:00:00Z',
        clientUpdatedAt: '2026-01-01T00:00:00Z',
        serverUpdatedAt: '2026-01-01T00:00:00Z',
      },
    });
    const inProg = makeBook({
      id: 'b-prog',
      durationSec: 200,
      sizeBytes: 20,
      progress: {
        bookId: 'b-prog',
        trackId: 't1',
        positionSec: 50,
        overallPositionSec: 50,
        isFinished: false,
        finishedAt: null,
        clientUpdatedAt: '2026-01-01T00:00:00Z',
        serverUpdatedAt: '2026-01-01T00:00:00Z',
      },
    });
    const unreadUpNext = makeBook({
      id: 'b-next',
      durationSec: 300,
      sizeBytes: 30,
      series: 'Saga',
      seriesList: [{ id: 's1', name: 'Saga', sequence: '2' }],
    });

    const status = computeStatusFilteredBooks(
      [finished, inProg, unreadUpNext],
      'up_next',
      new Set(['b-next'])
    );
    expect(status.statusCounts).toEqual({
      all: 3,
      inProgress: 1,
      upNext: 1,
      unread: 1,
      finished: 1,
    });
    expect(status.statusFilteredBooks.map((b) => b.id)).toEqual(['b-next']);

    const pills = computeStatusPills(status.statusCounts, 'up_next');
    expect(pills.map((p) => p.key)).toEqual([
      'all',
      'in_progress',
      'up_next',
      'unread',
      'finished',
    ]);

    const updatedNext = { ...unreadUpNext, durationSec: 350 };
    const merged = mergeSortedCatalogWithLiveBooks(
      [finished, inProg, unreadUpNext],
      'up_next',
      status.statusFilteredIdSet,
      new Map([['b-next', updatedNext]])
    );
    expect(merged).toEqual([updatedNext]);

    expect(computeVisibleTotals([finished, inProg])).toEqual({
      totalVisibleDurationSec: 300,
      totalVisibleSizeBytes: 30,
    });

    const seriesIdByName = computeSeriesIdByName([makeSeries({ id: 's1', name: 'Saga' })]);
    expect(
      computeHasCollapsibleSeries({
        catalogBooks: [
          unreadUpNext,
          makeBook({ id: 'b-next-2', seriesList: [{ id: 's1', name: 'Saga', sequence: '3' }] }),
        ],
        authorMissingBooks: [],
        seriesIdByName,
        showMissingInLibrary: false,
        seriesList: [],
        allMonitoredMissingEntries: [],
      })
    ).toBe(true);

    expect(
      computeAutoExpandListSeries({
        deferredSearch: '',
        selectedMatch: '',
        selectedOrganization: '',
        selectedFileMetadata: '',
        selectedCodecsCount: 0,
        selectedIssue: 'missing_released',
      })
    ).toBe(false);
    expect(
      computeAutoExpandListSeries({
        deferredSearch: '',
        selectedMatch: '',
        selectedOrganization: '',
        selectedFileMetadata: '',
        selectedCodecsCount: 1,
        selectedIssue: '',
      })
    ).toBe(true);

    const sortOpts = computeLibrarySortOptions(true, true);
    expect(sortOpts.some((o) => o.value === 'author' || o.value === 'author_last_first')).toBe(
      false
    );
    expect(sortOpts.find((o) => o.value === 'series_books')?.label).toBe('Missing Books');

    const grouped = groupMissingEntries({
      filteredMissingBooks: [
        makeMissingEntry({ key: 'g1' }),
        makeMissingEntry({ key: 'u1', seriesId: null, seriesName: null, seriesHref: null }),
      ],
      books: [],
      sort: 'title',
      sortDir: 'asc',
      ratingPrior: DEFAULT_RATING_SORT_PRIOR,
    });
    expect(grouped.groupedMissingSeries).toHaveLength(1);
    expect(grouped.ungroupedMissingBooks.map((e) => e.key)).toEqual(['u1']);
  });
});
