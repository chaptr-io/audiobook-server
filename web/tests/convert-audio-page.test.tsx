import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { HeaderBackProvider } from '../src/context/HeaderBackContext';
import { PlayerProvider } from '../src/context/PlayerContext';
import { buildConvertUrl } from '../src/lib/convert-route';
import { ConvertAudioPage } from '../src/pages/ConvertAudioPage';
import type { BookSummary } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

function makeBook(id: string, title: string): BookSummary {
  return {
    id,
    libraryId: 'lib-1',
    title,
    subtitle: null,
    description: null,
    publisher: null,
    publishedYear: null,
    language: null,
    isbn: null,
    asin: null,
    durationSec: 3600,
    coverPath: null,
    folderPath: `/books/${id}`,
    addedAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    authors: [{ id: 'a-1', name: 'Test Author' }],
    narrators: [],
    seriesList: [],
    tags: [],
    genres: [],
    progress: null,
    isFinished: false,
    versionCount: 1,
    hasPrimaryM4b: false,
  } as unknown as BookSummary;
}

describe('ConvertAudioPage inline A/B preview', () => {
  let dom: DomTestEnvironment;
  const origFetch = globalThis.fetch;
  const origCreateObjectURL = URL.createObjectURL;
  const origRevokeObjectURL = URL.revokeObjectURL;

  beforeEach(() => {
    dom = setupDomEnvironment();
    URL.createObjectURL = () => 'blob:preview-audio';
    URL.revokeObjectURL = () => {};
  });

  afterEach(async () => {
    await act(async () => {
      cleanup();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    globalThis.fetch = origFetch;
    URL.createObjectURL = origCreateObjectURL;
    URL.revokeObjectURL = origRevokeObjectURL;
    dom.cleanup();
  });

  it('renders the 30s A/B Preview inline above the selected book, supports switching books, and can be dismissed', async () => {
    let resolveFirstPreview!: (res: Response) => void;
    const firstPreviewPromise = new Promise<Response>((resolve) => {
      resolveFirstPreview = resolve;
    });

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/books/batch/convert-info')) {
        return new Response(JSON.stringify({ items: {} }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/books/book-2/convert-preview')) {
        return firstPreviewPromise;
      }
      if (url.includes('/api/books/book-1/convert-preview')) {
        return new Response(new Blob(['audio-1'], { type: 'audio/mp4' }), {
          status: 200,
          headers: {
            'X-Preview-Track-Id': 'track-1',
            'X-Preview-Track-Offset-Sec': '5',
            'X-Preview-Duration-Sec': '30',
          },
        });
      }
      return new Response(JSON.stringify({}), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as unknown as typeof fetch;

    const books = [makeBook('book-1', 'The Weight of Order'), makeBook('book-2', 'Knights Errant')];

    const { container, getByLabelText, getByTestId, getByText, queryByTestId } = render(
      <MemoryRouter initialEntries={[buildConvertUrl({ mode: 'selection', books })]}>
        <HeaderBackProvider>
          <PlayerProvider>
            <ConvertAudioPage books={books} onStarted={() => {}} />
          </PlayerProvider>
        </HeaderBackProvider>
      </MemoryRouter>
    );

    const book2PreviewBtn = getByLabelText('Preview audio for Knights Errant');
    fireEvent.click(book2PreviewBtn);

    await waitFor(() => {
      const previewBar = getByTestId('ab-preview-book-2');
      expect(previewBar.textContent).toContain('30s A/B Preview');
      expect(previewBar.textContent).toContain('Generating 30-second preview…');
    });

    // Inline preview bar should be rendered as the first child of book-2's row (above its content)
    const book2Row = container.querySelector('[data-book-row="book-2"]');
    expect(book2Row?.firstElementChild?.getAttribute('data-testid')).toBe('ab-preview-book-2');
    expect(queryByTestId('ab-preview-book-1')).toBeNull();

    resolveFirstPreview(
      new Response(new Blob(['audio-2'], { type: 'audio/mp4' }), {
        status: 200,
        headers: {
          'X-Preview-Track-Id': 'track-2',
          'X-Preview-Track-Offset-Sec': '10',
          'X-Preview-Duration-Sec': '30',
        },
      })
    );

    await waitFor(() => {
      expect(getByText('Original')).toBeTruthy();
      expect(getByText('Converted')).toBeTruthy();
    });

    // Switching to book-1 moves the inline preview above book-1
    fireEvent.click(getByLabelText('Preview audio for The Weight of Order'));

    await waitFor(() => {
      expect(queryByTestId('ab-preview-book-2')).toBeNull();
      const previewBar1 = getByTestId('ab-preview-book-1');
      expect(previewBar1.textContent).toContain('Original');
      expect(previewBar1.textContent).toContain('Converted');
    });

    const book1Row = container.querySelector('[data-book-row="book-1"]');
    expect(book1Row?.firstElementChild?.getAttribute('data-testid')).toBe('ab-preview-book-1');

    // Dismissing with the close button hides the inline preview
    fireEvent.click(getByLabelText('Close audio preview'));

    await waitFor(() => {
      expect(queryByTestId('ab-preview-book-1')).toBeNull();
    });
  });

  it('sends Content-Type: application/json on batch/convert-info and batch/convert requests', async () => {
    const capturedHeaders: Record<string, string | null> = {};
    let startedJobId: string | null = null;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const headers = new Headers(init?.headers);
      if (url.includes('/api/books/batch/convert-info')) {
        capturedHeaders['convert-info'] = headers.get('content-type');
        return new Response(JSON.stringify({ items: {} }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/books/batch/convert')) {
        capturedHeaders.convert = headers.get('content-type');
        return new Response(
          JSON.stringify({
            jobId: 'job-convert-1',
            kind: 'convert',
            status: 'running',
            totalBooks: 2,
            completedBooks: 0,
            failedCount: 0,
            results: [],
          }),
          {
            status: 202,
            headers: { 'Content-Type': 'application/json' },
          }
        );
      }
      return new Response(JSON.stringify({}), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as unknown as typeof fetch;

    const books = [makeBook('book-1', 'Book One'), makeBook('book-2', 'Book Two')];

    const { getByRole } = render(
      <MemoryRouter initialEntries={[buildConvertUrl({ mode: 'selection', books })]}>
        <HeaderBackProvider>
          <PlayerProvider>
            <ConvertAudioPage
              books={books}
              onStarted={(job) => {
                startedJobId = job.jobId;
              }}
            />
          </PlayerProvider>
        </HeaderBackProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(capturedHeaders['convert-info']).toBe('application/json');
    });

    fireEvent.click(getByRole('button', { name: /Convert 2 Books/i }));

    await waitFor(() => {
      expect(capturedHeaders.convert).toBe('application/json');
      expect(startedJobId).toBe('job-convert-1');
    });
  });
});
