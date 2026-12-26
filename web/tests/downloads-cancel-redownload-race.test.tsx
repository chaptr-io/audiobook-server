import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { DownloadsProvider, useDownloads } from '../src/context/DownloadsContext';
import * as offlineDbModule from '../src/lib/offline-db';
import * as webDownloadsModule from '../src/lib/web-downloads';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

function DownloadsProbe({ onReady }: { onReady: (ctx: ReturnType<typeof useDownloads>) => void }) {
  const ctx = useDownloads();
  onReady(ctx);
  return <div data-testid="status">{ctx.getDownload('book-1')?.status ?? 'none'}</div>;
}

describe('DownloadsContext rapid cancel -> re-download race', () => {
  let dom: DomTestEnvironment;
  const spies: Array<{ mockRestore: () => void }> = [];

  beforeEach(() => {
    dom = setupDomEnvironment();
    spies.push(spyOn(offlineDbModule, 'listOfflineBooks').mockResolvedValue([]));
    spies.push(spyOn(offlineDbModule, 'countPendingSyncItems').mockResolvedValue(0));
    spies.push(
      spyOn(offlineDbModule, 'getStorageEstimate').mockResolvedValue({
        usageBytes: 0,
        quotaBytes: 100_000_000,
        availableBytes: 100_000_000,
        unavailableReason: null,
      })
    );
  });

  afterEach(() => {
    while (spies.length > 0) {
      spies.pop()?.mockRestore();
    }
    cleanup();
    dom.cleanup();
  });

  it('does not let a stale aborted download wipe a newly started re-download for the same book', async () => {
    const rejectFirstRef: { reject?: (err: Error) => void } = {};
    const resolveSecondRef: { resolve?: () => void } = {};
    let callCount = 0;

    spies.push(
      spyOn(webDownloadsModule, 'downloadBookToWeb').mockImplementation(
        mock(
          (_bookId: string, opts?: { signal?: AbortSignal }) =>
            new Promise<void>((resolve, reject) => {
              callCount += 1;
              if (callCount === 1) {
                rejectFirstRef.reject = reject;
                // Deliberately wait for manual AbortError rejection after re-download starts
                opts?.signal?.addEventListener('abort', () => {
                  // Simulate async rejection arriving after second download has already started
                });
              } else {
                resolveSecondRef.resolve = resolve;
              }
            })
        ) as never
      )
    );

    let ctx: ReturnType<typeof useDownloads> | null = null;
    const { getByTestId } = render(
      <DownloadsProvider>
        <DownloadsProbe
          onReady={(value) => {
            ctx = value;
          }}
        />
      </DownloadsProvider>
    );

    await waitFor(() => {
      expect(ctx).not.toBeNull();
    });

    // 1. Start first download
    let firstPromise!: Promise<void>;
    await act(async () => {
      firstPromise = ctx!.downloadBook('book-1');
    });
    expect(getByTestId('status').textContent).toBe('downloading');

    // 2. Cancel first download
    await act(async () => {
      await ctx!.cancelDownload('book-1');
    });
    expect(getByTestId('status').textContent).toBe('none');

    // 3. Immediately start second download before first AbortError settles
    let secondPromise!: Promise<void>;
    await act(async () => {
      secondPromise = ctx!.downloadBook('book-1');
    });
    expect(callCount).toBe(2);
    expect(getByTestId('status').textContent).toBe('downloading');

    // 4. First download now rejects with AbortError -> must NOT clear the active second download
    await act(async () => {
      const abortErr = new Error('Aborted');
      abortErr.name = 'AbortError';
      rejectFirstRef.reject?.(abortErr);
      await firstPromise;
    });

    expect(getByTestId('status').textContent).toBe('downloading');

    // Clean up second download
    await act(async () => {
      resolveSecondRef.resolve?.();
      await secondPromise;
    });
  });

  it('transitions from saving to downloaded immediately when downloadBookToWeb resolves', async () => {
    const savedBooks: offlineDbModule.OfflineBookRecord[] = [];
    spies.push(
      spyOn(offlineDbModule, 'listOfflineBooks').mockImplementation(async () => [...savedBooks])
    );
    spies.push(
      spyOn(webDownloadsModule, 'downloadBookToWeb').mockImplementation(
        mock(
          async (
            bookId: string,
            opts?: {
              onProgress?: (prog: webDownloadsModule.WebDownloadProgress) => void;
            }
          ) => {
            opts?.onProgress?.({
              bookId,
              title: 'Smoke Test Audiobook',
              author: 'Brandon Tester',
              coverUrl: null,
              bytesDownloaded: 25_000,
              totalBytes: 25_000,
              phase: 'saving',
            });
            savedBooks.push({
              bookId,
              detail: {
                id: bookId,
                title: 'Smoke Test Audiobook',
                author: 'Brandon Tester',
                coverUrl: null,
                durationSec: 3,
                tracks: [],
                seriesList: [],
                progress: null,
              } as unknown as offlineDbModule.OfflineBookRecord['detail'],
              downloadedAt: new Date().toISOString(),
              totalBytes: 25_000,
              trackIds: ['track-1'],
              storageBackend: 'cache',
            });
          }
        ) as never
      )
    );

    let ctx: ReturnType<typeof useDownloads> | null = null;
    const { getByTestId } = render(
      <DownloadsProvider>
        <DownloadsProbe
          onReady={(value) => {
            ctx = value;
          }}
        />
      </DownloadsProvider>
    );

    await waitFor(() => {
      expect(ctx).not.toBeNull();
    });

    await act(async () => {
      await ctx!.downloadBook('book-1');
    });

    expect(getByTestId('status').textContent).toBe('downloaded');
  });
});
