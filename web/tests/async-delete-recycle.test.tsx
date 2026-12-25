import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { RecycleBinSection } from '../src/components/admin/RecycleBinSection';
import { BatchDeleteModal } from '../src/components/batch/BatchDeleteModal';
import { PlayerProvider } from '../src/context/PlayerContext';
import { api } from '../src/lib/api';
import type { BatchJob, BookSummary, RecycleBinListResponse } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

function makeBookSummary(id = 'book-1'): BookSummary {
  return {
    id,
    libraryId: 'lib-1',
    title: 'Sample Book',
    subtitle: null,
    author: 'Author Name',
    narrator: null,
    series: null,
    seriesIndex: null,
    seriesList: [],
    publishedYear: null,
    durationSec: 1200,
    sizeBytes: 5000,
    trackCount: 1,
    chapterCount: 0,
    hasCover: false,
    coverUrl: null,
    progress: null,
    missingAt: null,
    loudness: null,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  } as unknown as BookSummary;
}

function makeBatchJob(kind: BatchJob['kind'], jobId = 'job-1'): BatchJob {
  return {
    jobId,
    kind,
    status: 'running',
    totalBooks: 1,
    completedBooks: 0,
    succeededCount: 0,
    failedCount: 0,
    skippedCount: 0,
    percent: 0,
    currentBookId: 'book-1',
    currentBookTitle: 'Sample Book',
    stage: 'Processing…',
    startedAt: '2026-12-12T00:00:00Z',
    finishedAt: null,
    error: null,
    results: [],
  };
}

describe('async BatchDeleteModal and RecycleBinSection (H16)', () => {
  let dom: DomTestEnvironment;
  const spies: Array<{ mockRestore: () => void }> = [];

  beforeEach(() => {
    dom = setupDomEnvironment();
  });

  afterEach(() => {
    while (spies.length > 0) {
      spies.pop()?.mockRestore();
    }
    cleanup();
    dom.cleanup();
  });

  it('BatchDeleteModal starts an async server batch job via api.startBatchDelete', async () => {
    const startedJob = makeBatchJob('batch_delete', 'delete-job-1');
    const syncSpy = spyOn(api, 'batchDelete').mockImplementation(() => {
      throw new Error('sync batchDelete must not be called');
    });
    const startSpy = spyOn(api, 'startBatchDelete').mockResolvedValue(startedJob);
    spies.push(syncSpy, startSpy);

    const receivedJobs: BatchJob[] = [];
    render(
      <PlayerProvider>
        <BatchDeleteModal
          books={[makeBookSummary('book-1')]}
          onClose={() => {}}
          onJobStarted={(job) => receivedJobs.push(job)}
        />
      </PlayerProvider>
    );

    const confirmBtn = within(document.body).getByRole('button', {
      name: /Move 1 to Recycle Bin/i,
    });
    await act(async () => {
      fireEvent.click(confirmBtn);
    });

    expect(startSpy).toHaveBeenCalledWith(['book-1'], { mode: 'recycle_bin' });
    expect(syncSpy).not.toHaveBeenCalled();
    expect(receivedJobs).toEqual([startedJob]);
  });

  it('RecycleBinSection uses async startRecycleRestore & startRecycleDelete endpoints and refreshes on completion', async () => {
    const emptyBin: RecycleBinListResponse = {
      total: 1,
      totalSizeBytes: 5000,
      retentionDays: 30,
      items: [
        {
          id: 'rec-1',
          source: 'library',
          sourceKind: 'folder',
          libraryId: 'lib-1',
          libraryName: 'Main Library',
          title: 'Trashed Book',
          author: 'Author Name',
          series: null,
          seriesIndex: null,
          durationSec: 1200,
          hasCover: false,
          coverHash: null,
          originalRelativePath: 'Author Name/Trashed Book',
          trashedAt: '2026-12-12T00:00:00Z',
          trashedByUserId: null,
          trashedByUsername: null,
          filesMoved: true,
          sizeBytes: 5000,
          expiresAt: null,
        },
      ],
    };

    const listSpy = spyOn(api, 'listRecycleBin').mockResolvedValue(emptyBin);
    expect('restoreRecycleBin' in api).toBe(false);
    expect('deleteRecycleBin' in api).toBe(false);
    const restoreJob = makeBatchJob('recycle_restore', 'restore-job-1');
    const deleteJob = makeBatchJob('recycle_delete', 'delete-job-1');
    const startRestoreSpy = spyOn(api, 'startRecycleRestore').mockResolvedValue(restoreJob);
    const startDeleteSpy = spyOn(api, 'startRecycleDelete').mockResolvedValue(deleteJob);
    spies.push(listSpy, startRestoreSpy, startDeleteSpy);

    const startedJobs: BatchJob[] = [];
    let libChangedCalls = 0;

    const { rerender } = render(
      <MemoryRouter>
        <PlayerProvider>
          <RecycleBinSection
            libraries={[]}
            batchJobs={[]}
            onLibraryChanged={() => {
              libChangedCalls += 1;
            }}
            onBatchJobStarted={(job) => startedJobs.push(job)}
          />
        </PlayerProvider>
      </MemoryRouter>
    );

    // Wait for initial listRecycleBin load (SettingsPanel is expanded by default on every load)
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(
      within(document.body)
        .getByRole('button', { name: /Recycle Bin/i })
        .getAttribute('aria-expanded')
    ).toBe('true');

    const restoreBtn = within(document.body).getByRole('button', { name: 'Restore' });
    await act(async () => {
      fireEvent.click(restoreBtn);
    });

    // Clicking Restore should open the confirmation modal rather than restoring immediately
    expect(startRestoreSpy).not.toHaveBeenCalled();
    const restoreDialog = within(document.body).getByRole('dialog');
    expect(within(restoreDialog).getByText('Restore Audiobook?')).toBeTruthy();

    await act(async () => {
      fireEvent.click(within(restoreDialog).getByRole('button', { name: 'Restore' }));
    });

    expect(startRestoreSpy).toHaveBeenCalledWith(['rec-1']);
    expect(startedJobs).toEqual([restoreJob]);

    const initialListCalls = listSpy.mock.calls.length;
    const completedJob: BatchJob = {
      ...restoreJob,
      status: 'completed',
      completedBooks: 1,
      succeededCount: 1,
      percent: 100,
      finishedAt: '2026-12-12T00:01:00Z',
      results: [
        { bookId: 'rec-1', title: 'Trashed Book', status: 'succeeded', message: 'Restored' },
      ],
    };

    await act(async () => {
      rerender(
        <MemoryRouter>
          <PlayerProvider>
            <RecycleBinSection
              libraries={[]}
              batchJobs={[completedJob]}
              onLibraryChanged={() => {
                libChangedCalls += 1;
              }}
              onBatchJobStarted={(job) => startedJobs.push(job)}
            />
          </PlayerProvider>
        </MemoryRouter>
      );
    });

    expect(libChangedCalls).toBe(1);
    expect(listSpy.mock.calls.length).toBeGreaterThan(initialListCalls);

    const emptyBinBtn = within(document.body).getByRole('button', { name: /Empty Bin/i });
    await act(async () => {
      fireEvent.click(emptyBinBtn);
    });
    const step1ConfirmBtn = within(document.body).getByRole('button', {
      name: /^Empty Recycle Bin$/i,
    });
    await act(async () => {
      fireEvent.click(step1ConfirmBtn);
    });
    const finalConfirmBtn = within(document.body).getByRole('button', {
      name: /^Yes, Empty Recycle Bin$/i,
    });
    await act(async () => {
      fireEvent.click(finalConfirmBtn);
    });

    expect(startDeleteSpy).toHaveBeenCalledWith({ libraryId: undefined });
    expect(startedJobs).toEqual([restoreJob, deleteJob]);
  });
});
