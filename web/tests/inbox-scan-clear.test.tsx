import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { PlayerProvider } from '../src/context/PlayerContext';
import { clearInboxViewCache, InboxPage } from '../src/pages/InboxPage';
import type {
  BatchJob,
  InboxConfigResponse,
  InboxStagedItem,
  LibrarySummary,
} from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

const LIBRARIES: LibrarySummary[] = [
  {
    id: 'lib-1',
    name: 'Fantasy',
    icon: 'library',
    usePathFallback: false,
    organization: {
      seriesFolderTemplate: '{Author}/{Series}/{Sequence} - {Title}',
      standaloneFolderTemplate: '{Author}/{Title}',
      renameAudioFiles: false,
      singleFileTemplate: '{Title}',
      multiFileTemplate: '{TrackNumber} - {Title}',
      bookNumberPadding: 'auto',
      groupMultiAuthorSeries: false,
      cleanEmptyFolders: false,
    },
    displayOrder: 0,
    bookCount: 0,
    isScanning: false,
    folders: [
      {
        id: 'folder-1',
        fullPath: '/audiobooks/fantasy',
        clientPath: null,
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
];

const INBOX_CONFIG: InboxConfigResponse = {
  inboxPath: '/inbox',
  exists: true,
  valid: true,
  error: null,
  defaultLibraryId: 'lib-1',
  audibleRegion: 'us',
  autoQuickMatch: true,
  excludeTranslators: true,
  analyzeLoudness: true,
  routingRules: [],
};

function makeStagedItem(id: string, title: string): InboxStagedItem {
  return {
    id,
    selected: true,
    status: 'ready',
    conflictReason: null,
    duplicate: null,
    warnings: [],
    sourceKind: 'file',
    sourceRelativePath: `${title}.m4b`,
    title,
    authors: ['Brandon Sanderson'],
    narrators: [],
    series: null,
    seriesIndex: null,
    subtitle: null,
    description: null,
    publisher: null,
    publishedYear: null,
    publishedDate: null,
    language: null,
    isbn: null,
    asin: null,
    explicit: false,
    abridged: false,
    genres: [],
    tags: [],
    coverUrl: null,
    hasLocalCover: false,
    matchStatus: 'matched',
    matchConfidence: 95,
    matchBreakdown: null,
    matchedSource: 'audible:us',
    matchedMethod: 'quick',
    matchedAt: null,
    suggestedLibraryId: 'lib-1',
    suggestedFolderId: 'folder-1',
    targetLibraryId: 'lib-1',
    targetFolderId: 'folder-1',
    targetRelativePath: `Brandon Sanderson/${title}`,
    schemaTargetRelativePath: `Brandon Sanderson/${title}`,
    manualTargetRelativePath: null,
    suggestionMatchType: 'default',
    suggestionReason: 'Default library',
    trackCount: 1,
    durationSec: 3600,
    sizeBytes: 1024 * 1024,
    tracks: [
      {
        filename: `${title}.m4b`,
        sourceRelativePath: `${title}.m4b`,
        targetFilename: `${title}.m4b`,
        title,
        discNumber: null,
        trackNumber: 1,
        durationSec: 3600,
        sizeBytes: 1024 * 1024,
      },
    ],
  };
}

function makeScanJob(
  jobId: string,
  status: BatchJob['status'],
  overrides: Partial<BatchJob> = {}
): BatchJob {
  return {
    jobId,
    kind: 'inbox_scan',
    status,
    totalBooks: 1,
    completedBooks: status === 'completed' ? 1 : 0,
    succeededCount: status === 'completed' ? 1 : 0,
    skippedCount: 0,
    failedCount: status === 'failed' ? 1 : 0,
    percent: status === 'completed' ? 100 : 10,
    currentBookId: null,
    currentBookTitle: null,
    stage: status === 'running' ? 'Probing audio files' : null,
    error: status === 'failed' ? 'Disk read error' : null,
    startedAt: '2026-01-01T00:00:00.000Z',
    finishedAt: status === 'running' ? null : '2026-01-01T00:00:05.000Z',
    results: [],
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('InboxPage scan result clearing', () => {
  let dom: DomTestEnvironment;
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    dom = setupDomEnvironment();
  });

  afterEach(async () => {
    await act(async () => {
      cleanup();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    globalThis.fetch = origFetch;
    dom.cleanup();
  });

  it('clears results immediately when Scan Inbox is confirmed and restores them if the scan is cancelled', async () => {
    const oldItem = makeStagedItem('item-old', 'Old Staged Book');
    let resolveScanStart!: (res: Response) => void;
    const scanStartPromise = new Promise<Response>((resolve) => {
      resolveScanStart = resolve;
    });
    let scanRequestBody: Record<string, unknown> | null = null;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.includes('/api/inbox/config')) return jsonResponse(INBOX_CONFIG);
      if (url.includes('/api/inbox/history')) return jsonResponse({ items: [] });
      if (url.includes('/api/inbox/scan/result')) {
        if (url.includes('jobId=scan-cancel-1')) {
          return jsonResponse({ error: 'Not found' }, 404);
        }
        return jsonResponse({
          scannedAt: '2026-01-01T00:00:00.000Z',
          inboxPath: '/inbox',
          items: [oldItem],
        });
      }
      if (url.includes('/api/inbox/scan') && method === 'POST') {
        scanRequestBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        return scanStartPromise;
      }
      return jsonResponse({});
    }) as unknown as typeof fetch;

    const { queryByText, findByText, getByRole, getByText, rerender } = render(
      <MemoryRouter>
        <PlayerProvider>
          <InboxPage libraries={LIBRARIES} batchJobs={[]} />
        </PlayerProvider>
      </MemoryRouter>
    );

    // Wait for initial cached item to render
    await findByText('Old Staged Book');

    // Click Scan Inbox — opens confirmation modal with skipMatched enabled by default
    const scanButton = getByRole('button', { name: /Scan Inbox/i });
    fireEvent.click(scanButton);

    await findByText('Rescan Inbox?');
    fireEvent.click(getByRole('button', { name: /Start Rescan/i }));

    await waitFor(() => {
      expect(queryByText('Old Staged Book')).toBeNull();
      expect(getByText('Scanning inbox…')).toBeTruthy();
    });
    expect(scanRequestBody).toMatchObject({ force: true, skipMatched: true });

    // Server returns running scan job
    const runningJob = makeScanJob('scan-cancel-1', 'running');
    resolveScanStart(jsonResponse(runningJob));

    rerender(
      <MemoryRouter>
        <PlayerProvider>
          <InboxPage libraries={LIBRARIES} batchJobs={[runningJob]} />
        </PlayerProvider>
      </MemoryRouter>
    );

    expect(queryByText('Old Staged Book')).toBeNull();

    // Scan job is cancelled -> previous results are restored
    const cancelledJob = makeScanJob('scan-cancel-1', 'cancelled');
    rerender(
      <MemoryRouter>
        <PlayerProvider>
          <InboxPage libraries={LIBRARIES} batchJobs={[cancelledJob]} />
        </PlayerProvider>
      </MemoryRouter>
    );

    await findByText('Old Staged Book');
  });

  it('restores previous results and displays error when scan fails', async () => {
    const oldItem = makeStagedItem('item-prev', 'Previous Book');

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.includes('/api/inbox/config')) return jsonResponse(INBOX_CONFIG);
      if (url.includes('/api/inbox/history')) return jsonResponse({ items: [] });
      if (url.includes('/api/inbox/scan/result')) {
        return jsonResponse({
          scannedAt: '2026-01-01T00:00:00.000Z',
          inboxPath: '/inbox',
          items: [oldItem],
        });
      }
      if (url.includes('/api/inbox/scan') && method === 'POST') {
        return jsonResponse({ error: 'Inbox folder unreadable' }, 500);
      }
      return jsonResponse({});
    }) as unknown as typeof fetch;

    const { findByText, getByRole } = render(
      <MemoryRouter>
        <PlayerProvider>
          <InboxPage libraries={LIBRARIES} batchJobs={[]} />
        </PlayerProvider>
      </MemoryRouter>
    );

    await findByText('Previous Book');

    fireEvent.click(getByRole('button', { name: /Scan Inbox/i }));
    await findByText('Rescan Inbox?');
    fireEvent.click(getByRole('button', { name: /Start Rescan/i }));

    await findByText('Inbox folder unreadable');
    await findByText('Previous Book');
  });

  it('replaces cleared results with new scan items when scan completes', async () => {
    const oldItem = makeStagedItem('item-1', 'Stale Book');
    const newItem = makeStagedItem('item-2', 'Freshly Scanned Book');

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.includes('/api/inbox/config')) return jsonResponse(INBOX_CONFIG);
      if (url.includes('/api/inbox/history')) return jsonResponse({ items: [] });
      if (url.includes('/api/inbox/scan/result')) {
        if (url.includes('jobId=scan-ok-1')) {
          return jsonResponse({
            scannedAt: '2026-01-02T00:00:00.000Z',
            inboxPath: '/inbox',
            items: [newItem],
          });
        }
        return jsonResponse({
          scannedAt: '2026-01-01T00:00:00.000Z',
          inboxPath: '/inbox',
          items: [oldItem],
        });
      }
      if (url.includes('/api/inbox/scan') && method === 'POST') {
        return jsonResponse(makeScanJob('scan-ok-1', 'running'));
      }
      return jsonResponse({});
    }) as unknown as typeof fetch;

    const { findByText, queryByText, getByRole, rerender } = render(
      <MemoryRouter>
        <PlayerProvider>
          <InboxPage libraries={LIBRARIES} batchJobs={[]} />
        </PlayerProvider>
      </MemoryRouter>
    );

    await findByText('Stale Book');

    fireEvent.click(getByRole('button', { name: /Scan Inbox/i }));
    await findByText('Rescan Inbox?');
    fireEvent.click(getByRole('button', { name: /Start Rescan/i }));

    await waitFor(() => {
      expect(queryByText('Stale Book')).toBeNull();
    });

    const completedJob = makeScanJob('scan-ok-1', 'completed');
    rerender(
      <MemoryRouter>
        <PlayerProvider>
          <InboxPage libraries={LIBRARIES} batchJobs={[completedJob]} />
        </PlayerProvider>
      </MemoryRouter>
    );

    await findByText('Freshly Scanned Book');
    expect(queryByText('Stale Book')).toBeNull();
  });

  it('lists ready, low-confidence, and conflict items together without status filter tabs', async () => {
    const readyItem = makeStagedItem('item-ready', 'Ready Book');
    const lowConfItem: InboxStagedItem = {
      ...makeStagedItem('item-low', 'Low Confidence Book'),
      matchStatus: 'low_confidence',
      matchConfidence: 52,
    };
    const conflictItem: InboxStagedItem = {
      ...makeStagedItem('item-conflict', 'Conflict Book'),
      status: 'conflict',
      conflictReason: 'Destination already exists',
    };

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/inbox/config')) return jsonResponse(INBOX_CONFIG);
      if (url.includes('/api/inbox/history')) return jsonResponse({ items: [] });
      if (url.includes('/api/inbox/scan/result')) {
        return jsonResponse({
          scannedAt: '2026-01-01T00:00:00.000Z',
          inboxPath: '/inbox',
          items: [readyItem, lowConfItem, conflictItem],
        });
      }
      return jsonResponse({});
    }) as unknown as typeof fetch;

    const { findByRole, queryByRole } = render(
      <MemoryRouter>
        <PlayerProvider>
          <InboxPage libraries={LIBRARIES} batchJobs={[]} />
        </PlayerProvider>
      </MemoryRouter>
    );

    await findByRole('heading', { name: 'Ready Book' });
    await findByRole('heading', { name: 'Low Confidence Book' });
    await findByRole('heading', { name: 'Conflict Book' });
    expect(queryByRole('tablist', { name: /Inbox status filter/i })).toBeNull();
  });

  it('debounces rapid checkbox toggles into a single preview request', async () => {
    const bookA = makeStagedItem('item-a', 'Book Alpha');
    const bookB = makeStagedItem('item-b', 'Book Beta');
    const previewPayloads: InboxStagedItem[][] = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/inbox/config')) return jsonResponse(INBOX_CONFIG);
      if (url.includes('/api/inbox/history')) return jsonResponse({ items: [] });
      if (url.includes('/api/inbox/scan/result')) {
        return jsonResponse({
          scannedAt: '2026-01-01T00:00:00.000Z',
          inboxPath: '/inbox',
          items: [bookA, bookB],
        });
      }
      if (url.includes('/api/inbox/preview')) {
        const parsed = JSON.parse(String(init?.body ?? '{}')) as { items: InboxStagedItem[] };
        previewPayloads.push(parsed.items);
        return jsonResponse({ items: parsed.items });
      }
      return jsonResponse({});
    }) as unknown as typeof fetch;

    const { findByRole } = render(
      <MemoryRouter>
        <PlayerProvider>
          <InboxPage libraries={LIBRARIES} batchJobs={[]} />
        </PlayerProvider>
      </MemoryRouter>
    );

    const checkboxA = (await findByRole('checkbox', {
      name: 'Select Book Alpha',
    })) as HTMLInputElement;
    const checkboxB = (await findByRole('checkbox', {
      name: 'Select Book Beta',
    })) as HTMLInputElement;

    // Click both checkboxes rapidly — UI updates immediately, preview is debounced
    fireEvent.click(checkboxA);
    fireEvent.click(checkboxB);

    expect(checkboxA.checked).toBe(false);
    expect(checkboxB.checked).toBe(false);
    expect(previewPayloads.length).toBe(0);

    await waitFor(
      () => {
        expect(previewPayloads.length).toBe(1);
      },
      { timeout: 1500 }
    );

    expect(previewPayloads[0]?.map((it) => [it.id, it.selected])).toEqual([
      ['item-a', false],
      ['item-b', false],
    ]);
  });

  it('aborts an in-flight preview when another checkbox is toggled so stale responses cannot revert selection', async () => {
    const bookA = makeStagedItem('item-a', 'Book Alpha');
    const bookB = makeStagedItem('item-b', 'Book Beta');

    let firstPreviewSignal: AbortSignal | null | undefined;
    const deferred: { resolveFirstPreview: ((res: Response) => void) | null } = {
      resolveFirstPreview: null,
    };
    let previewCallCount = 0;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/inbox/config')) return jsonResponse(INBOX_CONFIG);
      if (url.includes('/api/inbox/history')) return jsonResponse({ items: [] });
      if (url.includes('/api/inbox/scan/result')) {
        return jsonResponse({
          scannedAt: '2026-01-01T00:00:00.000Z',
          inboxPath: '/inbox',
          items: [bookA, bookB],
        });
      }
      if (url.includes('/api/inbox/preview')) {
        previewCallCount += 1;
        const parsed = JSON.parse(String(init?.body ?? '{}')) as { items: InboxStagedItem[] };
        if (previewCallCount === 1) {
          firstPreviewSignal = init?.signal;
          return await new Promise<Response>((resolve) => {
            deferred.resolveFirstPreview = resolve;
          });
        }
        return jsonResponse({ items: parsed.items });
      }
      return jsonResponse({});
    }) as unknown as typeof fetch;

    const { findByRole } = render(
      <MemoryRouter>
        <PlayerProvider>
          <InboxPage libraries={LIBRARIES} batchJobs={[]} />
        </PlayerProvider>
      </MemoryRouter>
    );

    const checkboxA = (await findByRole('checkbox', {
      name: 'Select Book Alpha',
    })) as HTMLInputElement;
    const checkboxB = (await findByRole('checkbox', {
      name: 'Select Book Beta',
    })) as HTMLInputElement;

    // Toggle A and wait for the first preview request to be in flight
    fireEvent.click(checkboxA);
    await waitFor(
      () => {
        expect(previewCallCount).toBe(1);
      },
      { timeout: 1500 }
    );

    // Toggle B while the first preview is still in flight — first request should be aborted
    fireEvent.click(checkboxB);
    expect(firstPreviewSignal?.aborted).toBe(true);
    expect(checkboxA.checked).toBe(false);
    expect(checkboxB.checked).toBe(false);

    // Even if the stale first response resolves later with B=true, it must not overwrite B=false
    deferred.resolveFirstPreview?.(
      jsonResponse({
        items: [
          { ...bookA, selected: false },
          { ...bookB, selected: true },
        ],
      })
    );

    await waitFor(
      () => {
        expect(previewCallCount).toBe(2);
      },
      { timeout: 1500 }
    );

    expect(checkboxA.checked).toBe(false);
    expect(checkboxB.checked).toBe(false);
  });

  it('omits the removed writeSidecar checkbox from Inbox settings', async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/inbox/config')) return jsonResponse(INBOX_CONFIG);
      if (url.includes('/api/inbox/count'))
        return jsonResponse({ count: 0, configured: true, valid: true });
      if (url.includes('/api/inbox/history')) return jsonResponse({ items: [] });
      if (url.includes('/api/inbox/scan/result')) return new Response(null, { status: 204 });
      return jsonResponse({});
    }) as unknown as typeof fetch;

    const { container, findByRole } = render(
      <MemoryRouter>
        <PlayerProvider>
          <InboxPage libraries={LIBRARIES} batchJobs={[]} />
        </PlayerProvider>
      </MemoryRouter>
    );

    const settingsBtn = await findByRole('button', { name: /configure/i });
    fireEvent.click(settingsBtn);

    await waitFor(() => {
      expect(container.querySelector('#inbox-path-input')).not.toBeNull();
    });
    expect(container.querySelector('input[name="writeSidecar"]')).toBeNull();
    expect(container.querySelector('#inbox-analyze-loudness')).not.toBeNull();
  });

  it('holds initial render behind loading placeholder until config, scan result, and libraries are ready', async () => {
    clearInboxViewCache();

    let resolveScanResult!: (res: Response) => void;
    const scanResultPromise = new Promise<Response>((resolve) => {
      resolveScanResult = resolve;
    });
    const stagedBook = makeStagedItem('item-1', 'The Final Empire');

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/inbox/config')) return jsonResponse(INBOX_CONFIG);
      if (url.includes('/api/inbox/scan/result')) return scanResultPromise;
      if (url.includes('/api/inbox/history')) return jsonResponse({ items: [] });
      return jsonResponse({});
    }) as unknown as typeof fetch;

    const { container, queryByText, findByText, rerender } = render(
      <MemoryRouter>
        <PlayerProvider>
          <InboxPage libraries={[]} librariesLoaded={false} batchJobs={[]} />
        </PlayerProvider>
      </MemoryRouter>
    );

    // Let /api/inbox/config resolve while /api/inbox/scan/result is still pending
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    // Must not prematurely flash Import History or empty state while scan result is pending
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(queryByText('Import History')).toBeNull();
    expect(queryByText('Ready to scan your inbox')).toBeNull();

    // Resolve scan result while librariesLoaded is still false
    resolveScanResult(
      jsonResponse({
        scannedAt: '2026-01-01T00:00:00.000Z',
        inboxPath: '/inbox',
        items: [stagedBook],
      })
    );

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    // Still held until libraries finish loading on cold refresh
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(queryByText('Import History')).toBeNull();

    // Once libraries finish loading, full page paints together
    rerender(
      <MemoryRouter>
        <PlayerProvider>
          <InboxPage libraries={LIBRARIES} librariesLoaded={true} batchJobs={[]} />
        </PlayerProvider>
      </MemoryRouter>
    );

    expect(await findByText('The Final Empire')).toBeDefined();
    expect(queryByText('Import History')).not.toBeNull();
    expect(container.querySelector('[aria-busy="true"]')).toBeNull();
  });
});
