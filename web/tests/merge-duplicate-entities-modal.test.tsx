import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { MergeDuplicateAuthorsModal } from '../src/components/library/MergeDuplicateAuthorsModal';
import { MergeDuplicateNarratorsModal } from '../src/components/library/MergeDuplicateNarratorsModal';
import { api } from '../src/lib/api';
import type { AuthorSummary, BatchJob, NarratorSummary } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

function fakeJob(kind: BatchJob['kind']): BatchJob {
  return {
    jobId: 'job-1',
    kind,
    status: 'queued',
    totalBooks: 1,
    completedBooks: 0,
    percent: 0,
    succeededCount: 0,
    skippedCount: 0,
    failedCount: 0,
    currentBookId: null,
    currentBookTitle: null,
    startedAt: '2026-01-01T00:00:00.000Z',
    finishedAt: null,
    error: null,
    results: [],
  };
}

describe('MergeDuplicateEntitiesModal visibleGroups regression', () => {
  let dom: DomTestEnvironment;

  beforeEach(() => {
    dom = setupDomEnvironment();
  });

  afterEach(() => {
    cleanup();
    dom.cleanup();
  });

  it('hides a submitted author group and decrements Merge All count', async () => {
    const spy = spyOn(api, 'batchMergeAuthors').mockResolvedValue(fakeJob('merge_authors'));
    const authors: AuthorSummary[] = [
      {
        id: 'a1',
        name: 'J.K. Rowling',
        bio: null,
        imageUrl: null,
        bookCount: 7,
        completedCount: 0,
        totalDurationSec: 3600,
        previewBooks: [],
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'a2',
        name: 'J. K. Rowling',
        bio: null,
        imageUrl: null,
        bookCount: 1,
        completedCount: 0,
        totalDurationSec: 1200,
        previewBooks: [],
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'b1',
        name: 'Frank Herbert',
        bio: null,
        imageUrl: null,
        bookCount: 6,
        completedCount: 0,
        totalDurationSec: 3600,
        previewBooks: [],
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'b2',
        name: 'Herbert, Frank',
        bio: null,
        imageUrl: null,
        bookCount: 1,
        completedCount: 0,
        totalDurationSec: 1200,
        previewBooks: [],
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ];

    const view = render(
      <MergeDuplicateAuthorsModal
        authors={authors}
        onClose={() => {}}
        onMerged={() => {}}
        onBatchJobUpdate={() => {}}
      />
    );
    expect(view.getByText('Merge All (2 Groups)')).toBeTruthy();

    const mergeButtons = view.getAllByRole('button', { name: 'Merge' });
    fireEvent.click(mergeButtons[0]!);

    await waitFor(() => {
      expect(view.getByText('Merge All (1 Group)')).toBeTruthy();
      expect(view.queryByText('J.K. Rowling')).toBeNull();
    });
    spy.mockRestore();
  });

  it('hides a submitted narrator group and decrements Merge All count', async () => {
    const spy = spyOn(api, 'batchMergeNarrators').mockResolvedValue(fakeJob('merge_narrators'));
    const narrators: NarratorSummary[] = [
      { id: 'n1', name: 'R.C. Bray', bookCount: 5, totalDurationSec: 50000, previewBooks: [] },
      { id: 'n2', name: 'R. C. Bray', bookCount: 2, totalDurationSec: 12000, previewBooks: [] },
      { id: 'm1', name: 'José Rivera', bookCount: 3, totalDurationSec: 10000, previewBooks: [] },
      { id: 'm2', name: 'Jose Rivera', bookCount: 1, totalDurationSec: 4000, previewBooks: [] },
    ];

    const view = render(
      <MergeDuplicateNarratorsModal
        narrators={narrators}
        onClose={() => {}}
        onMerged={() => {}}
        onBatchJobUpdate={() => {}}
      />
    );
    expect(view.getByText('Merge All (2 Groups)')).toBeTruthy();

    const mergeButtons = view.getAllByRole('button', { name: 'Merge' });
    fireEvent.click(mergeButtons[0]!);

    await waitFor(() => {
      expect(view.getByText('Merge All (1 Group)')).toBeTruthy();
      expect(view.queryByText('R.C. Bray')).toBeNull();
    });
    spy.mockRestore();
  });
});
