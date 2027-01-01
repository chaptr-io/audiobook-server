import { describe, expect, it } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { SeriesMetadataHeader } from '../src/components/library/SeriesMetadataHeader';
import { summarizeSeriesBookStatus } from '../src/lib/series-metadata';
import type { LibrarySummary, SeriesDetail } from '../src/types/api';

const testLibrary: LibrarySummary = {
  id: 'lib-1',
  name: 'fantasy',
  icon: 'wand',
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
  bookCount: 0,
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
    title: 'Alcatraz versus the Evil Librarians',
    subtitle: null,
    author: 'Brandon Sanderson',
    authors: [],
    narrator: null,
    narrators: [],
    series: 'Alcatraz versus the Evil Librarians',
    seriesIndex: '1',
    seriesList: [],
    sequence: '1',
    description: null,
    publishedYear: 2011,
    publishedDate: '2011-08-09',
    publisher: null,
    language: 'en',
    isbn: null,
    asin: null,
    explicit: false,
    abridged: false,
    dramatized: false,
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

function renderSeriesHeader(opts: {
  books: SeriesBook[];
  standardMissingCount: number;
  dramatizedMissingCount: number;
  standardItemCount: number;
  dramatizedItemCount: number;
  editionFilter?: 'all' | 'standard' | 'dramatized';
}) {
  const detail: SeriesDetail = {
    id: 'series-1',
    name: 'Alcatraz versus the Evil Librarians',
    books: opts.books,
    bookCount: opts.books.length,
    completedCount: 0,
    totalDurationSec: opts.books.reduce((acc, b) => acc + b.durationSec, 0),
    tracked: true,
    trackedAuthorHint: 'Brandon Sanderson',
    trackedLibraryId: 'lib-1',
    audibleMissingBooks: [],
    audibleMissingCount: opts.standardMissingCount + opts.dramatizedMissingCount,
    audibleCheckedAt: '2026-01-01T00:00:00.000Z',
    audibleCheckedRegion: 'us',
    ignoreMissingReleased: false,
    commonFolder: null,
    description: null,
    distinctFolders: [],
    fallbackDescription: null,
    fallbackDescriptionBookTitle: null,
  };

  const totalMissing = opts.standardMissingCount + opts.dramatizedMissingCount;
  const standardBookCount = opts.books.filter((b) => !b.dramatized).length;
  const dramatizedBookCount = opts.books.filter((b) => Boolean(b.dramatized)).length;

  return renderToStaticMarkup(
    <MemoryRouter>
      <SeriesMetadataHeader
        detail={detail}
        libraryId="lib-1"
        libraries={[testLibrary]}
        isAdmin={true}
        canDownload={false}
        isOnline={true}
        seriesAuthors={[]}
        seriesBookStatus={summarizeSeriesBookStatus(opts.books)}
        downloadSummary={null}
        missingSequences={[]}
        missingBooks={[]}
        missingCount={totalMissing}
        standardMissingCount={opts.standardMissingCount}
        standardItemCount={opts.standardItemCount}
        dramatizedItemCount={opts.dramatizedItemCount}
        upcomingCount={0}
        unmonitoredCount={0}
        showUnmonitored={false}
        onToggleShowUnmonitored={() => {}}
        activeFilter="all"
        onFilterChange={() => {}}
        filterCounts={{
          all: opts.books.length + totalMissing,
          missing: totalMissing,
          upcoming: 0,
        }}
        editionFilter={opts.editionFilter ?? 'all'}
        onEditionFilterChange={() => {}}
        standardBookCount={standardBookCount}
        dramatizedBookCount={dramatizedBookCount}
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
        onSave={() => {}}
        viewMode="grid"
        onViewModeChange={() => {}}
        cardSizePx={160}
        canShrinkCardSize={true}
        canGrowCardSize={true}
        onShrinkCardSize={() => {}}
        onGrowCardSize={() => {}}
      />
    </MemoryRouter>
  );
}

describe('SeriesMetadataHeader dramatized edition accuracy', () => {
  it('separates standard and dramatized missing counts instead of inflating the main missing pill', () => {
    const html = renderSeriesHeader({
      books: [],
      standardMissingCount: 6,
      dramatizedMissingCount: 5,
      standardItemCount: 6,
      dramatizedItemCount: 5,
    });

    expect(html).toContain('6 missing');
    expect(html).not.toContain('5 dramatized missing');
    expect(html).not.toContain('11 missing');
    expect(html).toContain('Standard (6)');
    expect(html).toContain('Dramatized (5)');
  });

  it('shows standard vs dramatized breakdown in the Books row when owned books are mixed', () => {
    const html = renderSeriesHeader({
      books: [
        makeBook({ id: 'b1', sequence: '1', dramatized: false }),
        makeBook({ id: 'b2', sequence: '2', dramatized: false }),
        makeBook({ id: 'b3', sequence: '1', dramatized: true }),
      ],
      standardMissingCount: 0,
      dramatizedMissingCount: 0,
      standardItemCount: 2,
      dramatizedItemCount: 1,
    });

    expect(html).toContain('3 Books');
    expect(html).toContain('(2 standard · 1 dramatized)');
  });

  it('labels the Books row as dramatized when all owned books are dramatized', () => {
    const html = renderSeriesHeader({
      books: [
        makeBook({ id: 'b1', sequence: '1', dramatized: true }),
        makeBook({ id: 'b2', sequence: '2', dramatized: true }),
      ],
      standardMissingCount: 0,
      dramatizedMissingCount: 0,
      standardItemCount: 0,
      dramatizedItemCount: 2,
    });

    expect(html).toContain('2 Books');
    expect(html).toContain('(dramatized)');
  });

  it('keeps the edition selector visible when filtered to Standard or Dramatized', () => {
    const standardHtml = renderSeriesHeader({
      books: [],
      standardMissingCount: 6,
      dramatizedMissingCount: 5,
      standardItemCount: 6,
      dramatizedItemCount: 5,
      editionFilter: 'standard',
    });

    expect(standardHtml).toContain('All Editions');
    expect(standardHtml).toContain('Standard (6)');
    expect(standardHtml).toContain('Dramatized (5)');

    const dramatizedHtml = renderSeriesHeader({
      books: [],
      standardMissingCount: 6,
      dramatizedMissingCount: 5,
      standardItemCount: 6,
      dramatizedItemCount: 5,
      editionFilter: 'dramatized',
    });

    expect(dramatizedHtml).toContain('All Editions');
    expect(dramatizedHtml).toContain('Standard (6)');
    expect(dramatizedHtml).toContain('Dramatized (5)');
  });
});
