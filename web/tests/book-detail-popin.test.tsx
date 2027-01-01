import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { cleanup, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { BookChaptersAccordion } from '../src/components/book-detail/BookChaptersAccordion';
import { BookMetadataGrid } from '../src/components/book-detail/BookMetadataGrid';
import { clearHardcoverEnabledCache } from '../src/components/books/hardcover-row-utils';
import { HardcoverBookRow } from '../src/components/books/HardcoverBookRow';
import { api } from '../src/lib/api';
import { libraryPaths } from '../src/lib/library-routes';
import type { BookDetail, HardcoverBookMapping } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

function makePreviewBook(): BookDetail {
  return {
    id: 'book-1',
    libraryId: 'lib-1',
    title: 'Sample Book',
    subtitle: null,
    author: 'Author Name',
    narrator: null,
    series: null,
    seriesIndex: null,
    authors: [{ id: 'a1', name: 'Author Name' }],
    narrators: [],
    seriesList: [],
    publisher: null,
    description: null,
    hasDescription: true,
    publishedYear: 2025,
    publishedDate: null,
    genres: [],
    tags: [],
    language: 'en',
    asin: null,
    isbn: null,
    explicit: false,
    abridged: false,
    durationSec: 3600,
    sizeBytes: 1024,
    chapterCount: 14,
    isSingleFile: true,
    isOrganized: true,
    organizedAt: null,
    fileMetadataSynced: true,
    fileMetadataDiffCount: 0,
    hasCover: false,
    coverUrl: null,
    loudness: null,
    rating: null,
    ratingCount: null,
    ratingSource: null,
    isMatched: false,
    matchedSource: null,
    matchedMethod: null,
    matchedAt: null,
    missingAt: null,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    progress: {
      bookId: 'book-1',
      trackId: 't1',
      positionSec: 3600,
      overallPositionSec: 3600,
      isFinished: true,
      finishedAt: '2026-01-02T00:00:00Z',
      clientUpdatedAt: '2026-01-02T00:00:00Z',
      serverUpdatedAt: '2026-01-02T00:00:00Z',
    },
    folderId: null,
    folderFullPath: '',
    relativePath: '',
    fullPath: '',
    pathKind: 'file',
    tracks: [],
    chapters: [],
    bookmarks: [],
    ebooks: [],
  };
}

const SAMPLE_MAPPING: HardcoverBookMapping = {
  bookId: 'book-1',
  hardcoverBookId: 42,
  hardcoverEditionId: null,
  hardcoverSlug: 'sample-book',
  hardcoverTitle: 'Sample Book',
  hardcoverUrl: 'https://hardcover.app/books/sample-book',
  matchMethod: 'auto',
  editionAudioSeconds: null,
  editionPages: null,
  lastSyncedPositionSec: null,
  lastSyncedFinished: false,
  lastSyncedAt: null,
  lastError: null,
};

describe('BookDetail pop-in prevention', () => {
  let dom: DomTestEnvironment;

  beforeEach(() => {
    dom = setupDomEnvironment();
    clearHardcoverEnabledCache();
  });

  afterEach(() => {
    cleanup();
    dom.cleanup();
  });

  it('HardcoverBookRow renders immediately from initialStatus without extra API fetch and reserves space during preview when enabled', () => {
    const fetchSpy = spyOn(api, 'getBookHardcoverStatus');
    try {
      const first = render(
        <dl>
          <HardcoverBookRow
            bookId="book-1"
            bookTitle="Sample Book"
            bookAuthor="Author Name"
            userId="user-1"
            initialStatus={{ enabled: true, mapping: SAMPLE_MAPPING }}
            loadingDetail={false}
          />
        </dl>
      );
      expect(first.getByText('Hardcover')).toBeTruthy();
      expect(first.getByText('Sample Book')).toBeTruthy();
      expect(fetchSpy).toHaveBeenCalledTimes(0);
      first.unmount();

      // Simulate a cold refresh (in-memory cache cleared, localStorage persists):
      // Next navigation starts in summaryPreview (initialStatus=null, loadingDetail=true):
      // because Hardcover is known enabled for user-1 in localStorage and the book meets
      // the progress threshold, the row is reserved without fetching.
      clearHardcoverEnabledCache({ clearStorage: false });
      const second = render(
        <dl>
          <HardcoverBookRow
            bookId="book-2"
            bookTitle="Next Book"
            bookAuthor="Author Name"
            userId="user-1"
            overallPositionSec={600}
            durationSec={3600}
            initialStatus={null}
            loadingDetail={true}
          />
        </dl>
      );
      expect(second.getByText('Hardcover')).toBeTruthy();
      expect(fetchSpy).toHaveBeenCalledTimes(0);
      second.unmount();

      // Unstarted preview should not reserve a skeleton row even when Hardcover is known enabled
      const unstarted = render(
        <dl>
          <HardcoverBookRow
            bookId="book-3"
            bookTitle="Unstarted Book"
            bookAuthor="Author Name"
            userId="user-1"
            overallPositionSec={0}
            durationSec={3600}
            initialStatus={null}
            loadingDetail={true}
          />
        </dl>
      );
      expect(unstarted.queryByText('Hardcover')).toBeNull();
      expect(fetchSpy).toHaveBeenCalledTimes(0);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('BookMetadataGrid renders File Path row clickable, avoids false Not configured for Organized, and disables Edit date during summaryPreview', () => {
    const preview = { ...makePreviewBook(), isOrganized: null };
    const { getByText, queryByText, getByRole } = render(
      <MemoryRouter>
        <BookMetadataGrid
          displayBook={preview}
          detail={null}
          hasFullDetail={false}
          isAdmin={true}
          userId="user-1"
          isFinished={true}
          progressPct={100}
          assignedLibrary={null}
          paths={libraryPaths('lib-1')}
          audibleRegion="us"
          resolvedClientTarget={null}
          protocolHandlerEnabled={false}
          onOpenPathHistory={() => {}}
          onFinishedDateSaved={() => {}}
        />
      </MemoryRouter>
    );

    expect(queryByText('Not configured')).toBeNull();
    expect(getByText('File Path')).toBeTruthy();
    const showPathBtn = getByRole('button', { name: 'Show file path' }) as HTMLButtonElement;
    expect(showPathBtn.disabled).toBe(false);

    const editDateBtn = getByRole('button', { name: 'Edit date' }) as HTMLButtonElement;
    expect(editDateBtn.disabled).toBe(true);
  });

  it('BookChaptersAccordion displays chapterCount and disabled Edit button while detail is null', () => {
    const { getByText, getByRole } = render(
      <BookChaptersAccordion
        detail={null}
        chapterCount={14}
        open={false}
        onToggle={() => {}}
        isCurrentBook={false}
        chapterBookStartById={new Map()}
        onPlayChapter={() => {}}
        canEdit={true}
        onEditChapters={() => {}}
      />
    );

    expect(getByText('14')).toBeTruthy();
    const editBtn = getByRole('button', { name: 'Edit' }) as HTMLButtonElement;
    expect(editBtn.disabled).toBe(true);
  });

  it('BookChaptersAccordion renders sequential 1-based Ids and dash for sub-second durations', () => {
    const detail: BookDetail = {
      ...makePreviewBook(),
      durationSec: 1200,
      chapters: [
        {
          id: 'c1',
          bookId: 'book-1',
          trackId: 't1',
          chapterIndex: 0,
          title: 'Opening',
          startSec: 0,
          endSec: 600,
        },
        {
          id: 'c2',
          bookId: 'book-1',
          trackId: 't2',
          chapterIndex: 0,
          title: 'Tiny Marker',
          startSec: 600,
          endSec: 600.001,
        },
        {
          id: 'c3',
          bookId: 'book-1',
          trackId: 't2',
          chapterIndex: 1,
          title: 'Chapter Two',
          startSec: 600.001,
          endSec: 1200,
        },
      ],
    };
    const starts = new Map([
      ['c1', 0],
      ['c2', 600],
      ['c3', 600.001],
    ]);
    const { container, getByRole } = render(
      <BookChaptersAccordion
        detail={detail}
        open
        onToggle={() => {}}
        isCurrentBook={false}
        chapterBookStartById={starts}
        onPlayChapter={() => {}}
      />
    );

    const rows = Array.from(container.querySelectorAll('tbody tr:not([aria-hidden="true"])'));
    expect(rows).toHaveLength(3);
    expect(rows.map((r) => r.querySelector('td')?.textContent)).toEqual(['1', '2', '3']);
    expect(getByRole('button', { name: 'Play chapter 1: Opening' })).toBeTruthy();
    expect(getByRole('button', { name: 'Play chapter 2: Tiny Marker' })).toBeTruthy();
    expect(getByRole('button', { name: 'Play chapter 3: Chapter Two' })).toBeTruthy();
    const tinyDurationCell = rows[1]!.querySelectorAll('td')[3]?.textContent;
    expect(tinyDurationCell).toBe('—');
  });
});
