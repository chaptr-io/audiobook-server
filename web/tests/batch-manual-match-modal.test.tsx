import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { BatchManualMatchModal } from '../src/components/batch/BatchManualMatchModal';
import { api } from '../src/lib/api';
import type { BookSummary } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

function makeBook(overrides: Partial<BookSummary> & { id: string; title: string }): BookSummary {
  return {
    libraryId: 'lib-1',
    subtitle: null,
    author: 'Guiltythree',
    authors: [{ id: 'author-1', name: 'Guiltythree' }],
    narrator: null,
    narrators: [],
    series: 'Shadow Slave',
    seriesIndex: '1',
    seriesList: [{ id: 'series-1', name: 'Shadow Slave', sequence: '1' }],
    publisher: null,
    description: null,
    publishedYear: null,
    publishedDate: null,
    genres: [],
    tags: [],
    language: 'English',
    asin: null,
    isbn: null,
    explicit: false,
    abridged: false,
    durationSec: 3600,
    sizeBytes: 1024,
    chapterCount: 0,
    isSingleFile: true,
    hasCover: false,
    coverUrl: null,
    isMatched: false,
    matchedSource: null,
    matchedMethod: null,
    matchedAt: null,
    isOrganized: false,
    organizedAt: null,
    fileMetadataSynced: null,
    fileMetadataDiffCount: null,
    missingAt: null,
    loudness: null,
    rating: null,
    ratingCount: null,
    ratingSource: null,
    createdAt: '2026-10-01T00:00:00.000Z',
    updatedAt: '2026-10-01T00:00:00.000Z',
    progress: null,
    ...overrides,
  };
}

describe('BatchManualMatchModal', () => {
  let dom: DomTestEnvironment;
  const originalBatchManualMatch = api.batchManualMatch;

  beforeEach(() => {
    dom = setupDomEnvironment();
  });

  afterEach(() => {
    api.batchManualMatch = originalBatchManualMatch;
    cleanup();
    dom.cleanup();
  });

  it('defaults to Mark Verified when unmatched books are present and submits expected payload', async () => {
    const books = [
      makeBook({ id: 'b1', title: 'Shadow Slave Vol 1' }),
      makeBook({
        id: 'b2',
        title: 'Shadow Slave Vol 2',
        isMatched: true,
        matchedSource: 'audible',
        matchedMethod: 'quick',
        matchedAt: '2026-10-01T00:00:00.000Z',
      }),
    ];

    const batchMock = mock(async () => ({
      updatedCount: 1,
      skippedCount: 1,
      sidecarsWritten: 1,
      items: [books[0]!],
    }));
    api.batchManualMatch = batchMock;

    const onSaved = mock(() => {});
    const onClose = mock(() => {});

    const { container, getByRole, getByText } = render(
      <BatchManualMatchModal books={books} onClose={onClose} onSaved={onSaved} />
    );

    expect(container.querySelector('input[name="writeSidecar"]')).toBeNull();
    expect(getByRole('radio', { name: /Mark Verified/i }).getAttribute('aria-checked')).toBe(
      'true'
    );
    const submitBtn = getByRole('button', { name: /Mark 1 book Verified/i });
    expect(submitBtn.hasAttribute('disabled')).toBe(false);

    // Enabling provider-matched opt-in updates the affected count to 2
    const overwriteCheckbox = getByText(/Also overwrite 1 book matched via an external provider/i);
    fireEvent.click(overwriteCheckbox);
    expect(getByRole('button', { name: /Mark 2 books Verified/i })).toBeTruthy();

    fireEvent.click(getByRole('button', { name: /Mark 2 books Verified/i }));

    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledTimes(1);
    });
    expect(batchMock).toHaveBeenCalledTimes(1);
    expect(batchMock).toHaveBeenCalledWith(['b1', 'b2'], {
      action: 'mark',
      includeProviderMatched: true,
      writeSidecar: true,
    });
  });

  it('defaults to Clear Match when all selected books are already matched and resets provider opt-in on mode switch', async () => {
    const books = [
      makeBook({
        id: 'b1',
        title: 'Shadow Slave Vol 1',
        isMatched: true,
        matchedSource: 'manual',
        matchedMethod: 'manual',
        matchedAt: '2026-10-01T00:00:00.000Z',
      }),
      makeBook({
        id: 'b2',
        title: 'Audible Book',
        isMatched: true,
        matchedSource: 'audible',
        matchedMethod: 'quick',
        matchedAt: '2026-10-01T00:00:00.000Z',
      }),
    ];

    const batchMock = mock(async () => ({
      updatedCount: 1,
      skippedCount: 1,
      sidecarsWritten: 1,
      items: [books[0]!],
    }));
    api.batchManualMatch = batchMock;

    const onSaved = mock(() => {});
    const { getByRole, getByText } = render(
      <BatchManualMatchModal
        books={books}
        scopeLabel="Shadow Slave"
        onClose={() => {}}
        onSaved={onSaved}
      />
    );

    // Defaults to Clear Match and only targets the 1 manual book by default
    expect(getByRole('radio', { name: /Clear Match/i }).getAttribute('aria-checked')).toBe('true');
    expect(getByRole('button', { name: /Clear Match \(1\)/i })).toBeTruthy();

    // Check provider opt-in, then switch to Mark Verified -> opt-in resets to false
    fireEvent.click(getByText(/Also clear 1 book matched via an external provider/i));
    expect(getByRole('button', { name: /Clear Match \(2\)/i })).toBeTruthy();

    fireEvent.click(getByRole('radio', { name: /Mark Verified/i }));
    const markSubmit = getByRole('button', { name: /Mark 0 books Verified/i });
    expect(markSubmit.hasAttribute('disabled')).toBe(true);

    // Switch back to Clear Match and submit (provider opt-in is false again -> only 1 cleared)
    fireEvent.click(getByRole('radio', { name: /Clear Match/i }));
    fireEvent.click(getByRole('button', { name: /Clear Match \(1\)/i }));

    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledTimes(1);
    });
    expect(batchMock).toHaveBeenCalledTimes(1);
    expect(batchMock).toHaveBeenCalledWith(['b1', 'b2'], {
      action: 'clear',
      includeProviderMatched: false,
      writeSidecar: true,
    });
  });
});
