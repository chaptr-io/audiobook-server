import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { act, cleanup, render } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  useBookLocalCoverUrl,
  useDownloadEntry,
  useDownloadProgress,
  useDownloadsOptional,
  useIsBookDownloaded,
  useIsOnline,
} from '../src/context/DownloadsContext';
import {
  type DownloadEntry,
  resetDownloadsStore,
  updateDownloadsItemsMap,
  updateDownloadsProgressMap,
  useDownloadsStore,
} from '../src/stores/downloads-store';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

function makeEntry(bookId: string, overrides?: Partial<DownloadEntry>): DownloadEntry {
  return {
    bookId,
    title: `Book ${bookId}`,
    author: 'Author',
    coverUrl: null,
    durationSec: 3600,
    status: 'downloading',
    bytesDownloaded: 0,
    totalBytes: 1000,
    error: null,
    downloadedAt: null,
    progress: null,
    localCoverObjectUrl: null,
    ...overrides,
  };
}

describe('downloads Zustand store & selector isolation', () => {
  let dom: DomTestEnvironment;

  beforeEach(() => {
    dom = setupDomEnvironment();
    resetDownloadsStore();
  });

  afterEach(() => {
    cleanup();
    resetDownloadsStore();
    dom.cleanup();
  });

  it('isolates useDownloadProgress(bookId) so ticks for book-b do not re-render book-a', () => {
    let bookARenders = 0;
    let bookALatestBytes = 0;

    function BookAProgressProbe() {
      bookARenders += 1;
      const prog = useDownloadProgress('book-a');
      bookALatestBytes = prog?.bytesDownloaded ?? 0;
      return <span data-testid="bytes">{bookALatestBytes}</span>;
    }

    render(<BookAProgressProbe />);
    expect(bookARenders).toBe(1);

    // Tick book-b repeatedly -> book-a must NOT re-render
    act(() => {
      updateDownloadsProgressMap({
        'book-b': { bytesDownloaded: 200, totalBytes: 1000, bytesPerSec: 100 },
      });
    });
    act(() => {
      updateDownloadsProgressMap((prev) => ({
        ...prev,
        'book-b': { bytesDownloaded: 500, totalBytes: 1000, bytesPerSec: 150 },
      }));
    });
    expect(bookARenders).toBe(1);

    // Tick book-a -> book-a re-renders once
    act(() => {
      updateDownloadsProgressMap((prev) => ({
        ...prev,
        'book-a': { bytesDownloaded: 350, totalBytes: 1000, bytesPerSec: 120 },
      }));
    });
    expect(bookARenders).toBe(2);
    expect(bookALatestBytes).toBe(350);
  });

  it('isolates useDownloadEntry(bookId) and updates useIsBookDownloaded/useBookLocalCoverUrl/useIsOnline', () => {
    let entryARenders = 0;
    let isDownloadedA = false;
    let coverA: string | null = null;
    let online = true;

    function BookAEntryProbe() {
      entryARenders += 1;
      useDownloadEntry('book-a');
      isDownloadedA = useIsBookDownloaded('book-a');
      coverA = useBookLocalCoverUrl('book-a');
      online = useIsOnline();
      return null;
    }

    render(<BookAEntryProbe />);
    expect(entryARenders).toBe(1);
    expect(isDownloadedA).toBe(false);
    expect(coverA).toBeNull();
    expect(online).toBe(true);

    // Adding unrelated book-b does not re-render book-a probe
    act(() => {
      updateDownloadsItemsMap({
        'book-b': makeEntry('book-b', { status: 'downloaded' }),
      });
    });
    expect(entryARenders).toBe(1);

    // Updating book-a re-renders and reflects downloaded status + cover URL
    act(() => {
      updateDownloadsItemsMap((prev) => ({
        ...prev,
        'book-a': makeEntry('book-a', {
          status: 'downloaded',
          localCoverObjectUrl: 'blob:cover-a',
        }),
      }));
    });
    expect(entryARenders).toBe(2);
    expect(isDownloadedA).toBe(true);
    expect<string | null>(coverA).toBe('blob:cover-a');

    // Offline flip updates useIsOnline
    act(() => {
      useDownloadsStore.setState({ isOnline: false });
    });
    expect(online).toBe(false);

    // Reset clears everything cleanly
    act(() => {
      resetDownloadsStore();
    });
    expect(useDownloadsStore.getState().items).toEqual([]);
    expect(useDownloadsStore.getState().mounted).toBe(false);
    expect(useDownloadsStore.getState().isOnline).toBe(true);
  });

  it('returns clean defaults during SSR renderToStaticMarkup without DownloadsProvider', () => {
    function SsrProbe() {
      const online = useIsOnline();
      const downloaded = useIsBookDownloaded('book-1');
      const cover = useBookLocalCoverUrl('book-1');
      const optional = useDownloadsOptional();
      return (
        <div>
          {String(online)}:{String(downloaded)}:{String(cover)}:{String(optional === null)}
        </div>
      );
    }

    const html = renderToStaticMarkup(<SsrProbe />);
    expect(html).toContain('true:false:null:true');
  });
});
