import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { RecycleBinSection } from '../src/components/admin/RecycleBinSection';
import { BatchDeleteModal } from '../src/components/batch/BatchDeleteModal';
import { ServerBatchJobToastCard } from '../src/components/batch/toasts/ServerBatchJobToastCard';
import { PlayerProvider } from '../src/context/PlayerContext';
import { api } from '../src/lib/api';
import { groupRecycleBinItems, matchesRecycleBinQuery } from '../src/lib/recycle-bin-list';
import type {
  BatchJob,
  BookSummary,
  RecycleBinListResponse,
  RecycledBookItem,
} from '../src/types/api';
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
          trashedBatchId: null,
          trashedBatchLabel: null,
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

  it('groups multi-item batch deletes into collapsible batch cards and restores the entire batch', async () => {
    const batchId = '11111111-1111-4111-8111-111111111111';
    const makeRecycled = (
      id: string,
      title: string,
      overrides: Partial<RecycledBookItem> = {}
    ): RecycledBookItem => ({
      id,
      source: 'library',
      sourceKind: 'folder',
      libraryId: 'lib-1',
      libraryName: 'Main Library',
      title,
      author: 'Brandon Sanderson',
      series: null,
      seriesIndex: null,
      durationSec: 1200,
      hasCover: false,
      coverHash: null,
      originalRelativePath: `Brandon Sanderson/${title}`,
      trashedAt: '2026-12-12T00:00:00Z',
      trashedByUserId: null,
      trashedByUsername: 'admin',
      trashedBatchId: batchId,
      trashedBatchLabel: 'Author: Brandon Sanderson',
      filesMoved: true,
      sizeBytes: 1000,
      expiresAt: null,
      ...overrides,
    });

    const items = [
      makeRecycled('rec-1', 'Mistborn 1'),
      makeRecycled('rec-2', 'Mistborn 2'),
      makeRecycled('rec-3', 'Standalone', {
        trashedBatchId: '22222222-2222-4222-8222-222222222222',
        trashedBatchLabel: 'Single remainder',
      }),
    ];

    // Grouping helper: 2-item batch becomes 1 batch entry; 1-item batch stays single
    const grouped = groupRecycleBinItems(items, 'trashedAt');
    expect(grouped).toHaveLength(2);
    expect(grouped[0]?.kind).toBe('batch');
    expect(grouped[1]?.kind).toBe('single');
    // Flat fallback under title sort
    expect(groupRecycleBinItems(items, 'title').every((e) => e.kind === 'single')).toBe(true);
    // Search matches trashedBatchLabel
    expect(matchesRecycleBinQuery(items[0]!, 'author: brandon')).toBe(true);

    const listSpy = spyOn(api, 'listRecycleBin').mockResolvedValue({
      total: 3,
      totalSizeBytes: 3000,
      retentionDays: 30,
      items,
    });
    const restoreJob = makeBatchJob('recycle_restore', 'restore-batch-job');
    const startRestoreSpy = spyOn(api, 'startRecycleRestore').mockResolvedValue(restoreJob);
    spies.push(listSpy, startRestoreSpy);

    render(
      <MemoryRouter>
        <PlayerProvider>
          <RecycleBinSection libraries={[]} batchJobs={[]} onLibraryChanged={() => {}} />
        </PlayerProvider>
      </MemoryRouter>
    );

    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });

    // Collapsed by default: batch header is visible, child book titles are hidden
    expect(within(document.body).getByText('Author: Brandon Sanderson')).toBeTruthy();
    expect(within(document.body).queryByText('Mistborn 1')).toBeNull();

    // Expand batch card to reveal child books
    const expandBtn = within(document.body).getByRole('button', {
      name: /^Author: Brandon Sanderson/i,
      expanded: false,
    });
    await act(async () => {
      fireEvent.click(expandBtn);
    });
    expect(within(document.body).getAllByText('Mistborn 1').length).toBeGreaterThan(0);
    expect(within(document.body).getAllByText('Mistborn 2').length).toBeGreaterThan(0);

    // One-click Restore All opens confirmation modal for both items
    const restoreAllBtn = within(document.body).getByRole('button', {
      name: /Restore All \(2\)/i,
    });
    await act(async () => {
      fireEvent.click(restoreAllBtn);
    });
    const dialog = within(document.body).getByRole('dialog');
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Restore 2' }));
    });
    expect(startRestoreSpy).toHaveBeenCalledWith(['rec-1', 'rec-2']);
  });

  it('ServerBatchJobToastCard shows Undo button for completed recycle-bin delete jobs', async () => {
    const batchId = '33333333-3333-4333-8333-333333333333';
    const undoneBatches: string[] = [];
    const doneDeleteJob: BatchJob = {
      ...makeBatchJob('batch_delete', 'del-done-1'),
      status: 'completed',
      totalBooks: 3,
      completedBooks: 3,
      succeededCount: 3,
      percent: 100,
      finishedAt: '2026-12-12T00:01:00Z',
      recycleBatchId: batchId,
      recycleBatchLabel: 'Author: Brandon Sanderson',
    };

    render(
      <MemoryRouter>
        <ServerBatchJobToastCard
          job={doneDeleteJob}
          nowMs={Date.now()}
          isAdmin
          isExpanded={false}
          isCancelling={false}
          onToggleExpand={() => {}}
          onUndoRecycleBatch={(id) => undoneBatches.push(id)}
          onDismiss={() => {}}
        />
      </MemoryRouter>
    );

    const undoBtn = within(document.body).getByRole('button', { name: 'Undo' });
    await act(async () => {
      fireEvent.click(undoBtn);
    });
    expect(undoneBatches).toEqual([batchId]);
  });

  it('RecycleBinSection renders Read button for recycled ebook items and opens EbookPreviewModal', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: 'Mocked preview fetch' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      })) as unknown as typeof fetch;

    try {
      const ebookInboxItem = {
        id: 'rec-inbox-epub-1',
        source: 'inbox' as const,
        sourceKind: 'file' as const,
        mediaKind: 'ebook' as const,
        hasEbook: true,
        libraryId: null,
        libraryName: 'Inbox',
        title: 'Accidental Champion 7',
        author: 'Todd Herzman',
        series: null,
        seriesIndex: null,
        durationSec: 0,
        hasCover: false,
        coverHash: null,
        originalRelativePath: 'Accidental Champion 7.epub',
        trashedAt: '2026-12-12T00:00:00Z',
        trashedByUserId: 'u1',
        trashedByUsername: 'admin',
        trashedBatchId: null,
        trashedBatchLabel: null,
        filesMoved: true,
        sizeBytes: 2_600_000,
        expiresAt: '2027-01-11T00:00:00Z',
      };
      const audioOnlyItem = {
        ...ebookInboxItem,
        id: 'rec-audio-only-1',
        source: 'library' as const,
        sourceKind: null,
        mediaKind: 'audiobook' as const,
        hasEbook: false,
        libraryId: 'lib-1',
        libraryName: 'Sci-Fi',
        title: 'Fall of the Core',
        originalRelativePath: 'Ryk Brown/Fall of the Core',
      };

      const listSpy = spyOn(api, 'listRecycleBin').mockResolvedValue({
        total: 2,
        totalSizeBytes: 5_200_000,
        retentionDays: 30,
        items: [ebookInboxItem, audioOnlyItem],
      });

      try {
        render(
          <MemoryRouter>
            <PlayerProvider>
              <RecycleBinSection libraries={[]} batchJobs={[]} onLibraryChanged={() => {}} />
            </PlayerProvider>
          </MemoryRouter>
        );

        await waitFor(() => {
          expect(within(document.body).getByText('Accidental Champion 7')).toBeTruthy();
        });

        const readBtn = within(document.body).getByRole('button', {
          name: 'Read Accidental Champion 7',
        });
        expect(readBtn).toBeTruthy();
        expect(
          within(document.body).queryByRole('button', { name: 'Read Fall of the Core' })
        ).toBeNull();
        expect(
          within(document.body).getByRole('button', { name: 'Play Fall of the Core' })
        ).toBeTruthy();

        await act(async () => {
          fireEvent.click(readBtn);
        });

        await waitFor(() => {
          expect(
            within(document.body).getByRole('dialog', {
              name: 'Preview EPUB: Accidental Champion 7',
            })
          ).toBeTruthy();
        });
      } finally {
        listSpy.mockRestore();
      }
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
