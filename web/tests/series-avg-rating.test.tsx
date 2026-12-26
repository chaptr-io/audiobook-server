import { describe, expect, it } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { SeriesMetadataHeader } from '../src/components/library/SeriesMetadataHeader';
import { RatingBadge } from '../src/components/shared/RatingBadge';
import { summarizeSeriesBookStatus } from '../src/lib/series-metadata';
import type { MissingSeriesBookItem } from '../src/lib/series-missing';
import type { LibrarySummary, SeriesDetail } from '../src/types/api';

const testLibrary: LibrarySummary = {
  id: 'lib-1',
  name: 'litrpg',
  icon: 'sword',
  usePathFallback: true,
  organization: {
    seriesFolderTemplate: '',
    standaloneFolderTemplate: '',
    renameAudioFiles: false,
    singleFileTemplate: '',
    multiFileTemplate: '',
    bookNumberPadding: 'auto',
    groupMultiAuthorSeries: false,
    cleanEmptyFolders: false,
  },
  displayOrder: 0,
  bookCount: 2,
  isScanning: false,
  folders: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

type SeriesBook = SeriesDetail['books'][number];

function makeBook(overrides: Partial<SeriesBook> = {}): SeriesBook {
  return {
    id: 'book-1',
    libraryId: 'lib-1',
    title: 'Book 1',
    subtitle: null,
    author: 'Matt Dinniman',
    authors: [],
    narrator: null,
    narrators: [],
    series: 'Dungeon Crawler Carl',
    seriesIndex: null,
    seriesList: [],
    sequence: null,
    description: null,
    publishedYear: 2026,
    publishedDate: '2026-01-01',
    publisher: null,
    language: 'en',
    isbn: null,
    asin: null,
    explicit: false,
    abridged: false,
    genres: [],
    tags: [],
    durationSec: 3600,
    sizeBytes: 1000,
    chapterCount: 0,
    isSingleFile: true,
    isOrganized: null,
    organizedAt: null,
    fileMetadataSynced: null,
    fileMetadataDiffCount: null,
    hasCover: false,
    coverUrl: null,
    loudness: null,
    isMatched: false,
    matchedSource: null,
    matchedMethod: null,
    matchedAt: null,
    missingAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    progress: null,
    rating: null,
    ratingCount: null,
    ratingSource: null,
    ...overrides,
  };
}

function makeMissingItem(overrides: Partial<MissingSeriesBookItem> = {}): MissingSeriesBookItem {
  return {
    key: 'missing-1',
    sequence: '3',
    sequenceSort: 3,
    title: 'Missing Book',
    authorLabel: 'Matt Dinniman',
    coverUrl: null,
    publishedDate: '2026-01-01',
    publishedYear: 2026,
    durationSec: 3600,
    rating: null,
    ratingCount: null,
    audibleUrl: 'https://www.audible.com/pd/B000000001',
    audibleTld: 'com',
    customSearchLinks: [],
    source: 'audible',
    asin: 'B000000001',
    isUpcoming: false,
    ...overrides,
  };
}

function renderHeader(books: SeriesBook[], missingBooks: MissingSeriesBookItem[] = []): string {
  const detail: SeriesDetail = {
    id: 'series-1',
    name: 'Dungeon Crawler Carl',
    description: null,
    fallbackDescription: null,
    fallbackDescriptionBookTitle: null,
    audibleMissingCount: missingBooks.length,
    audibleCheckedAt: '2026-12-16T00:00:00.000Z',
    audibleCheckedRegion: 'us',
    audibleMissingBooks: [],
    ignoreMissingReleased: false,
    tracked: false,
    trackedLibraryId: null,
    trackedAuthorHint: null,
    bookCount: books.length,
    completedCount: 0,
    totalDurationSec: books.reduce((sum, b) => sum + b.durationSec, 0),
    commonFolder: null,
    distinctFolders: [],
    books,
  };

  return renderToStaticMarkup(
    <MemoryRouter initialEntries={['/library/lib-1/series/series-1']}>
      <SeriesMetadataHeader
        detail={detail}
        libraryId="lib-1"
        libraries={[testLibrary]}
        isAdmin={true}
        canDownload={true}
        isOnline={true}
        seriesAuthors={[]}
        seriesBookStatus={summarizeSeriesBookStatus(detail.books)}
        downloadSummary={null}
        missingSequences={[]}
        missingBooks={missingBooks}
        missingCount={missingBooks.length}
        upcomingCount={0}
        unmonitoredCount={missingBooks.filter((m) => m.isUnmonitored).length}
        showUnmonitored={false}
        onToggleShowUnmonitored={() => {}}
        activeFilter="all"
        onFilterChange={() => {}}
        filterCounts={{
          all: books.length + missingBooks.length,
          missing: missingBooks.length,
          upcoming: 0,
        }}
        audibleRegion="us"
        onAudibleRegionChange={() => {}}
        customSearchLinks={[]}
        onCustomSearchLinksChange={() => {}}
        audibleChecked={true}
        checkingAudible={false}
        audibleCheckError={null}
        onDismissAudibleCheckError={() => {}}
        onCheckAudible={() => {}}
        togglingIgnoreMissing={false}
        onToggleIgnoreMissing={() => {}}
        isQuickMatching={false}
        isCancellingQuickMatch={false}
        onOpenDownloadModal={() => {}}
        onCancelDownloads={() => {}}
        onRequestDelete={() => {}}
        editing={false}
        onToggleEdit={() => {}}
        name={detail.name}
        onNameChange={() => {}}
        trackedAuthorHint=""
        onTrackedAuthorHintChange={() => {}}
        trackedLibraryId="lib-1"
        onTrackedLibraryIdChange={() => {}}
        saving={false}
        error={null}
        onSave={(e) => e.preventDefault()}
        viewMode="grid"
        onViewModeChange={() => {}}
        cardSizePx={180}
        canShrinkCardSize={true}
        canGrowCardSize={true}
        onShrinkCardSize={() => {}}
        onGrowCardSize={() => {}}
      />
    </MemoryRouter>
  );
}

describe('RatingBadge', () => {
  it('keeps default count placement and ratings tooltip unchanged', () => {
    const html = renderToStaticMarkup(<RatingBadge rating={4.8} ratingCount={77123} />);
    expect(html).toContain('(77.1k)');
    expect(html).toContain('77,123 ratings');
  });

  it('renders count with unit after suffix when countAfterSuffix and countUnit are set', () => {
    const html = renderToStaticMarkup(
      <RatingBadge
        rating={4.9}
        ratingCount={330600}
        suffix="across 8 books"
        countAfterSuffix
        countUnit={['review', 'reviews']}
      />
    );
    const suffixIndex = html.indexOf('across 8 books');
    const countIndex = html.indexOf('(330.6k reviews)');
    expect(suffixIndex).toBeGreaterThan(-1);
    expect(countIndex).toBeGreaterThan(suffixIndex);
    expect(html).toContain('330,600 reviews');
  });

  it('uses singular unit label when count is 1', () => {
    const html = renderToStaticMarkup(
      <RatingBadge
        rating={4.9}
        ratingCount={1}
        suffix="across 1 book"
        countAfterSuffix
        countUnit={['review', 'reviews']}
      />
    );
    expect(html).toContain('(1 review)');
    expect(html).toContain('title="4.9 / 5 · 1 review"');
  });

  it('omits parentheses and review label when ratingCount is null or zero', () => {
    const nullHtml = renderToStaticMarkup(
      <RatingBadge
        rating={4.9}
        ratingCount={null}
        suffix="across 8 books"
        countAfterSuffix
        countUnit={['review', 'reviews']}
      />
    );
    expect(nullHtml).toContain('across 8 books');
    expect(nullHtml).not.toContain('(');
    expect(nullHtml).not.toContain('review');

    const zeroHtml = renderToStaticMarkup(
      <RatingBadge
        rating={4.9}
        ratingCount={0}
        suffix="across 8 books"
        countAfterSuffix
        countUnit={['review', 'reviews']}
      />
    );
    expect(zeroHtml).toContain('across 8 books');
    expect(zeroHtml).not.toContain('(');
    expect(zeroHtml).not.toContain('review');
  });
});

describe('SeriesMetadataHeader Avg Rating', () => {
  it('sums reviews across owned and monitored missing books while excluding unmonitored missing books', () => {
    const html = renderHeader(
      [
        makeBook({ id: 'b1', rating: 4.8, ratingCount: 77100 }),
        makeBook({ id: 'b2', rating: 4.9, ratingCount: 43900 }),
      ],
      [
        makeMissingItem({ key: 'm1', asin: 'B1', rating: 5.0, ratingCount: 12000 }),
        makeMissingItem({
          key: 'm2',
          asin: 'B2',
          rating: 4.0,
          ratingCount: 50000,
          isUnmonitored: true,
        }),
      ]
    );

    const suffixIndex = html.indexOf('across 3 books');
    const countIndex = html.indexOf('(133k reviews)');
    expect(suffixIndex).toBeGreaterThan(-1);
    expect(countIndex).toBeGreaterThan(suffixIndex);
    expect(html).toContain('133,000 reviews');
    expect(html).not.toContain('183k');
  });

  it('omits parenthesized review count when rated books have no ratingCount', () => {
    const html = renderHeader([
      makeBook({ id: 'b1', rating: 4.7, ratingCount: null }),
      makeBook({ id: 'b2', rating: 4.9, ratingCount: null }),
    ]);

    expect(html).toContain('Avg Rating');
    expect(html).toContain('across 2 books');
    expect(html).not.toContain('review');
  });

  it('uses singular book and review labels', () => {
    const html = renderHeader([makeBook({ id: 'b1', rating: 5.0, ratingCount: 1 })]);

    const suffixIndex = html.indexOf('across 1 book');
    const countIndex = html.indexOf('(1 review)');
    expect(suffixIndex).toBeGreaterThan(-1);
    expect(countIndex).toBeGreaterThan(suffixIndex);
    expect(html).toContain('title="5.0 / 5 · 1 review"');
  });
});
