import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { ServerLogViewer } from '../src/components/admin/ServerLogViewer';
import { BookAudioTracksAccordion } from '../src/components/book-detail/BookAudioTracksAccordion';
import { BookChaptersAccordion } from '../src/components/book-detail/BookChaptersAccordion';
import { api } from '../src/lib/api';
import type { AudioTracksTreeRow } from '../src/lib/library-files-tree';
import type { BookDetail } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

const initialDom = setupDomEnvironment();
const { cleanup, fireEvent, render, waitFor } = await import('@testing-library/react');
initialDom.cleanup();

function makeBookDetail(chapterCount: number, trackCount: number): BookDetail {
  const chapters = Array.from({ length: chapterCount }, (_, i) => ({
    id: `ch-${i}`,
    chapterIndex: i + 1,
    title: `Chapter ${i + 1}`,
    startSec: i * 60,
    endSec: (i + 1) * 60,
    trackId: `tr-0`,
  }));
  const tracks = Array.from({ length: trackCount }, (_, i) => ({
    id: `tr-${i}`,
    trackIndex: i,
    filename: `part-${String(i + 1).padStart(4, '0')}.mp3`,
    relativePath: `book/part-${String(i + 1).padStart(4, '0')}.mp3`,
    durationSec: 600,
    sizeBytes: 1024 * 1024,
    mimeType: 'audio/mpeg',
    streamUrl: `/api/books/book-1/tracks/tr-${i}/stream`,
    downloadUrl: `/api/books/book-1/tracks/tr-${i}/download`,
  }));

  return {
    id: 'book-1',
    libraryId: 'lib-1',
    title: 'Long Epic',
    subtitle: null,
    author: 'Author Name',
    authors: ['Author Name'],
    narrator: 'Narrator Name',
    narrators: ['Narrator Name'],
    series: null,
    seriesSequence: null,
    seriesEntries: [],
    description: null,
    publisher: null,
    publishedYear: null,
    language: null,
    isbn: null,
    asin: null,
    genres: [],
    tags: [],
    durationSec: chapterCount * 60,
    sizeBytes: trackCount * 1024 * 1024,
    coverUrl: null,
    coverMime: null,
    addedAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    folderPath: '/books/long-epic',
    relativePath: 'long-epic',
    chapters,
    tracks,
  } as unknown as BookDetail;
}

describe('Virtualized large lists regression tests', () => {
  let dom: DomTestEnvironment;
  const originalGetServerLogs = api.getServerLogs;

  beforeEach(() => {
    dom = setupDomEnvironment();
  });

  afterEach(async () => {
    cleanup();
    await new Promise((resolve) => setTimeout(resolve, 0));
    dom.cleanup();
    api.getServerLogs = originalGetServerLogs;
  });

  it('ServerLogViewer virtualizes 2,000 log lines and supports wrap toggle', async () => {
    const entries = Array.from({ length: 2000 }, (_, i) => ({
      seq: i + 1,
      timestamp: '2026-12-25T12:00:00.000Z',
      level: (i % 4 === 0 ? 'error' : 'info') as 'error' | 'info',
      scope: 'scanner',
      message: `Log message #${i + 1}`,
    }));

    api.getServerLogs = mock(async () => ({
      entries,
      scopes: ['scanner'],
      totalBuffered: 2000,
      latestSeq: 2000,
    })) as typeof api.getServerLogs;

    const { container, getByRole, getByTitle } = render(<ServerLogViewer />);

    fireEvent.click(getByRole('button', { name: /Server Logs/i }));

    await waitFor(() => {
      const renderedRows = container.querySelectorAll('[data-index]');
      expect(renderedRows.length).toBeGreaterThan(0);
      expect(renderedRows.length).toBeLessThan(80);
    });

    // Toggling line wrap should keep rendering without error
    fireEvent.click(getByTitle('Toggle line wrap'));
    expect(container.querySelectorAll('[data-index]').length).toBeGreaterThan(0);
  });

  it('BookChaptersAccordion virtualizes 1,000 chapters into a bounded DOM window', () => {
    const detail = makeBookDetail(1000, 1);
    const { container } = render(
      <BookChaptersAccordion
        detail={detail}
        open
        onToggle={() => {}}
        isCurrentBook={false}
        chapterBookStartById={new Map()}
        onPlayChapter={() => {}}
      />
    );

    const dataRows = container.querySelectorAll('tbody tr:not([aria-hidden="true"])');
    expect(dataRows.length).toBeGreaterThan(0);
    expect(dataRows.length).toBeLessThan(80);
  });

  it('BookAudioTracksAccordion virtualizes 1,000 audio tracks into a bounded DOM window', () => {
    const detail = makeBookDetail(1, 1000);
    const rows: AudioTracksTreeRow[] = detail.tracks.map((track, idx) => ({
      kind: 'track',
      key: `track:${track.id}`,
      name: track.filename,
      relativePath: track.relativePath,
      depth: 1,
      isCollapsed: false,
      track,
      trackIndex: idx,
    }));

    const { container } = render(
      <BookAudioTracksAccordion
        detail={detail}
        open
        onToggle={() => {}}
        audioTrackRows={rows}
        isCurrentBook={false}
        activeTrackId={null}
        canDownload
        openMenuKey={null}
        setOpenMenuReference={() => {}}
        setOpenMenuFloating={() => {}}
        rowMenuReferenceProps={{}}
        rowMenuFloatingProps={{}}
        rowMenuPopoverStyle={{}}
        onSetOpenMenuKey={() => {}}
        onToggleTrackDir={() => {}}
        onPlayTrackFromStart={() => {}}
      />
    );

    const dataRows = container.querySelectorAll('tbody tr:not([aria-hidden="true"])');
    expect(dataRows.length).toBeGreaterThan(0);
    expect(dataRows.length).toBeLessThan(80);
  });
});
