import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { PlayerProvider } from '../src/context/PlayerContext';
import { getModalHistoryManager } from '../src/lib/modal-history';
import { InboxPage } from '../src/pages/InboxPage';
import type {
  BatchJob,
  InboxConfigResponse,
  InboxStagedItem,
  LibrarySummary,
} from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

function makeLibrarySummary(
  id: string,
  name: string,
  folderId: string,
  fullPath: string,
  displayOrder: number
): LibrarySummary {
  return {
    id,
    name,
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
    displayOrder,
    bookCount: 0,
    isScanning: false,
    folders: [
      {
        id: folderId,
        fullPath,
        clientPath: null,
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

const LIBRARIES: LibrarySummary[] = [
  makeLibrarySummary('lib-1', 'Fantasy', 'folder-1', '/audiobooks/fantasy', 0),
  makeLibrarySummary('lib-2', 'Sci-Fi', 'folder-2', '/audiobooks/scifi', 1),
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

function makeStagedItem(
  id: string,
  title: string,
  overrides: Partial<InboxStagedItem> = {}
): InboxStagedItem {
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
    narrators: ['Michael Kramer'],
    series: null,
    seriesIndex: null,
    subtitle: null,
    description: null,
    publisher: null,
    publishedYear: null,
    language: null,
    isbn: null,
    asin: null,
    genres: [],
    tags: [],
    coverUrl: null,
    hasLocalCover: false,
    matchStatus: 'matched',
    matchConfidence: 95,
    matchedSource: 'audible:us',
    targetLibraryId: 'lib-1',
    targetFolderId: 'folder-1',
    targetRelativePath: `Brandon Sanderson/${title}`,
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
    ...overrides,
  } as InboxStagedItem;
}

function makeBatchJob(
  kind: 'import' | 'inbox_delete' | 'inbox_scan',
  jobId: string,
  status: BatchJob['status'],
  overrides: Partial<BatchJob> = {}
): BatchJob {
  return {
    jobId,
    kind,
    status,
    totalBooks: 2,
    completedBooks: status === 'completed' ? 2 : 1,
    succeededCount: status === 'completed' ? 2 : 1,
    skippedCount: 0,
    failedCount: 0,
    percent: status === 'completed' ? 100 : 50,
    currentBookId: status === 'running' ? 'item-1' : null,
    currentBookTitle: status === 'running' ? 'The Way of Kings' : null,
    stage: null,
    error: null,
    startedAt: '2026-01-01T00:00:00.000Z',
    finishedAt: status === 'running' ? null : '2026-01-01T00:00:10.000Z',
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

describe('InboxPage import, delete, & scan lockdown', () => {
  let dom: DomTestEnvironment;
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    dom = setupDomEnvironment();
  });

  afterEach(async () => {
    globalThis.fetch = origFetch;
    await act(async () => {
      cleanup();
    });
    dom.cleanup();
  });

  it('locks all mutating inbox controls during an active import job and unlocks when finished', async () => {
    const seriesBook1 = makeStagedItem('item-1', 'The Way of Kings', {
      series: 'Stormlight Archive',
      seriesIndex: '1',
    });
    const seriesBook2 = makeStagedItem('item-2', 'Words of Radiance', {
      series: 'Stormlight Archive',
      seriesIndex: '2',
    });
    const standaloneBook = makeStagedItem('item-3', 'Warbreaker');

    let previewCalls = 0;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.includes('/api/inbox/config')) return jsonResponse(INBOX_CONFIG);
      if (url.includes('/api/inbox/history')) return jsonResponse({ items: [] });
      if (url.includes('/api/inbox/scan/result')) {
        return jsonResponse({
          scannedAt: '2026-01-01T00:00:00.000Z',
          inboxPath: '/inbox',
          items: [seriesBook1, seriesBook2, standaloneBook],
        });
      }
      if (url.includes('/api/inbox/preview') && method === 'POST') {
        previewCalls += 1;
        return jsonResponse({ items: [seriesBook1, seriesBook2, standaloneBook] });
      }
      return jsonResponse({});
    }) as unknown as typeof fetch;

    const noopUpload = () => {};

    const {
      findByText,
      getByRole,
      getAllByRole,
      getByLabelText,
      queryByText,
      container,
      rerender,
    } = render(
      <MemoryRouter>
        <PlayerProvider>
          <InboxPage libraries={LIBRARIES} batchJobs={[]} onStartUpload={noopUpload} />
        </PlayerProvider>
      </MemoryRouter>
    );

    await findByText('The Way of Kings');
    await findByText('Warbreaker');

    // Open Configure panel and Warbreaker drawers before import starts — all should auto-close once import begins
    fireEvent.click(getByRole('button', { name: /Configure inbox/i }));
    await findByText('Inbox Configuration');
    const preLockCardEl = container.querySelector('#inbox-item-item-3') as HTMLElement;
    const preLockEditBtn = preLockCardEl.querySelector(
      'button[aria-controls^="inbox-metadata-panel"]'
    ) as HTMLButtonElement;
    const preLockFilesBtn = preLockCardEl.querySelector(
      'button[aria-controls^="inbox-files-panel"]'
    ) as HTMLButtonElement;
    const preLockLinksBtn = preLockCardEl.querySelector(
      'button[aria-label="External links"]'
    ) as HTMLButtonElement;
    fireEvent.click(preLockEditBtn);
    fireEvent.click(preLockFilesBtn);
    fireEvent.click(preLockLinksBtn);
    expect(preLockEditBtn.getAttribute('aria-expanded')).toBe('true');
    expect(preLockFilesBtn.getAttribute('aria-expanded')).toBe('true');
    expect(preLockLinksBtn.getAttribute('aria-expanded')).toBe('true');

    // Start an active import job
    const runningImport = makeBatchJob('import', 'import-lock-1', 'running');
    rerender(
      <MemoryRouter>
        <PlayerProvider>
          <InboxPage libraries={LIBRARIES} batchJobs={[runningImport]} onStartUpload={noopUpload} />
        </PlayerProvider>
      </MemoryRouter>
    );

    // Banner is shown with progress and lock notice
    await findByText(/Importing books…/i);
    expect(queryByText(/Controls are locked until this finishes\./i)).toBeTruthy();

    // Configure panel closed automatically
    expect(queryByText('Inbox Configuration')).toBeNull();

    // Header buttons are all disabled
    expect((getByRole('button', { name: /Configure inbox/i }) as HTMLButtonElement).disabled).toBe(
      true
    );
    expect((getByRole('button', { name: /Upload books/i }) as HTMLButtonElement).disabled).toBe(
      true
    );
    expect((getByRole('button', { name: /Scan inbox/i }) as HTMLButtonElement).disabled).toBe(true);
    expect((getByRole('button', { name: /Import Selected/i }) as HTMLButtonElement).disabled).toBe(
      true
    );

    // Bulk toolbar controls are disabled
    expect((getByRole('button', { name: /Deselect All/i }) as HTMLButtonElement).disabled).toBe(
      true
    );
    expect(
      (getByRole('combobox', { name: /Set library for selected items/i }) as HTMLButtonElement)
        .disabled
    ).toBe(true);
    for (const delBtn of getAllByRole('button', { name: /Delete Selected/i })) {
      expect((delBtn as HTMLButtonElement).disabled).toBe(true);
    }

    // Series group controls are disabled
    expect(
      (getByLabelText(/Select all books in series Stormlight Archive/i) as HTMLInputElement)
        .disabled
    ).toBe(true);
    expect((getByRole('button', { name: /Edit series/i }) as HTMLButtonElement).disabled).toBe(
      true
    );
    expect(
      (
        getByRole('combobox', {
          name: /Target library for series Stormlight Archive/i,
        }) as HTMLButtonElement
      ).disabled
    ).toBe(true);

    // Card controls are disabled
    const cardCheckbox = getByLabelText('Select Warbreaker') as HTMLInputElement;
    expect(cardCheckbox.disabled).toBe(true);
    expect(
      (getByRole('button', { name: /Play preview of Warbreaker/i }) as HTMLButtonElement).disabled
    ).toBe(true);
    expect(
      (getByRole('button', { name: /Delete Warbreaker from inbox/i }) as HTMLButtonElement).disabled
    ).toBe(true);
    for (const matchBtn of getAllByRole('button', { name: /Match/i })) {
      expect((matchBtn as HTMLButtonElement).disabled).toBe(true);
    }

    // Clicking a card while locked does not toggle selection or call preview
    const cardEl = container.querySelector('#inbox-item-item-3') as HTMLElement;
    fireEvent.click(cardEl);
    expect(cardCheckbox.checked).toBe(true);
    expect(previewCalls).toBe(0);

    // Dropdowns (Links, Edit metadata, Files & paths) auto-closed and are disabled while locked
    const warbreakerLinksBtn = cardEl.querySelector(
      'button[aria-label="External links"]'
    ) as HTMLButtonElement;
    expect(warbreakerLinksBtn).toBeTruthy();
    expect(warbreakerLinksBtn.disabled).toBe(true);
    expect(warbreakerLinksBtn.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(warbreakerLinksBtn);
    expect(warbreakerLinksBtn.getAttribute('aria-expanded')).toBe('false');

    const warbreakerEditBtn = cardEl.querySelector(
      'button[aria-controls^="inbox-metadata-panel"]'
    ) as HTMLButtonElement;
    expect(warbreakerEditBtn).toBeTruthy();
    expect(warbreakerEditBtn.disabled).toBe(true);
    expect(warbreakerEditBtn.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(warbreakerEditBtn);
    expect(container.querySelector('#inbox-title-item-3')).toBeNull();

    const warbreakerFilesBtn = cardEl.querySelector(
      'button[aria-controls^="inbox-files-panel"]'
    ) as HTMLButtonElement;
    expect(warbreakerFilesBtn).toBeTruthy();
    expect(warbreakerFilesBtn.disabled).toBe(true);
    expect(warbreakerFilesBtn.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(warbreakerFilesBtn);
    expect(warbreakerFilesBtn.getAttribute('aria-expanded')).toBe('false');

    // Finish the import job (importing item-1 only so item-2 and item-3 remain)
    const completedImport = makeBatchJob('import', 'import-lock-1', 'completed', {
      totalBooks: 1,
      completedBooks: 1,
      succeededCount: 1,
      results: [{ bookId: 'item-1', title: 'The Way of Kings', status: 'succeeded' }],
    });
    rerender(
      <MemoryRouter>
        <PlayerProvider>
          <InboxPage
            libraries={LIBRARIES}
            batchJobs={[completedImport]}
            onStartUpload={noopUpload}
          />
        </PlayerProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(queryByText(/Importing books…/i)).toBeNull();
    });

    // Controls unlock for remaining items
    expect((getByRole('button', { name: /Configure inbox/i }) as HTMLButtonElement).disabled).toBe(
      false
    );
    expect((getByRole('button', { name: /Upload books/i }) as HTMLButtonElement).disabled).toBe(
      false
    );
    expect((getByLabelText('Select Warbreaker') as HTMLInputElement).disabled).toBe(false);
    expect(warbreakerLinksBtn.disabled).toBe(false);
    expect(warbreakerEditBtn.disabled).toBe(false);
    expect(warbreakerFilesBtn.disabled).toBe(false);
    fireEvent.click(warbreakerEditBtn);
    expect((container.querySelector('#inbox-title-item-3') as HTMLInputElement).disabled).toBe(
      false
    );
  });

  it('locks controls with a deleting status banner during an active inbox_delete job', async () => {
    const book = makeStagedItem('item-del-1', 'Mistborn');

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/inbox/config')) return jsonResponse(INBOX_CONFIG);
      if (url.includes('/api/inbox/history')) return jsonResponse({ items: [] });
      if (url.includes('/api/inbox/scan/result')) {
        return jsonResponse({
          scannedAt: '2026-01-01T00:00:00.000Z',
          inboxPath: '/inbox',
          items: [book],
        });
      }
      return jsonResponse({});
    }) as unknown as typeof fetch;

    const runningDelete = makeBatchJob('inbox_delete', 'delete-lock-1', 'running', {
      totalBooks: 1,
      completedBooks: 0,
      succeededCount: 0,
      currentBookTitle: 'Mistborn',
    });

    const { findByText, getByRole, getByLabelText, queryByText, rerender } = render(
      <MemoryRouter>
        <PlayerProvider>
          <InboxPage libraries={LIBRARIES} batchJobs={[]} onStartUpload={() => {}} />
        </PlayerProvider>
      </MemoryRouter>
    );

    await findByText('Mistborn');

    rerender(
      <MemoryRouter>
        <PlayerProvider>
          <InboxPage libraries={LIBRARIES} batchJobs={[runningDelete]} onStartUpload={() => {}} />
        </PlayerProvider>
      </MemoryRouter>
    );

    await findByText(/Deleting from inbox…/i);
    expect(queryByText(/Controls are locked until this finishes\./i)).toBeTruthy();
    expect((getByRole('button', { name: /Configure inbox/i }) as HTMLButtonElement).disabled).toBe(
      true
    );
    expect((getByRole('button', { name: /Upload books/i }) as HTMLButtonElement).disabled).toBe(
      true
    );
    expect((getByRole('button', { name: /Scan inbox/i }) as HTMLButtonElement).disabled).toBe(true);
    expect((getByLabelText('Select Mistborn') as HTMLInputElement).disabled).toBe(true);

    // Complete delete with 0 succeeded so Mistborn stays visible and unlocks
    const completedDelete = makeBatchJob('inbox_delete', 'delete-lock-1', 'completed', {
      totalBooks: 1,
      completedBooks: 1,
      succeededCount: 0,
      results: [],
    });
    rerender(
      <MemoryRouter>
        <PlayerProvider>
          <InboxPage libraries={LIBRARIES} batchJobs={[completedDelete]} onStartUpload={() => {}} />
        </PlayerProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(queryByText(/Deleting from inbox…/i)).toBeNull();
    });
    expect((getByRole('button', { name: /Configure inbox/i }) as HTMLButtonElement).disabled).toBe(
      false
    );
    expect((getByLabelText('Select Mistborn') as HTMLInputElement).disabled).toBe(false);
  });

  it('locks all mutating inbox controls during an active inbox_scan job (including streamed items) and unlocks when finished', async () => {
    const streamedBook = makeStagedItem('item-scan-1', 'Elantris');
    let previewCalls = 0;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.includes('/api/inbox/config')) return jsonResponse(INBOX_CONFIG);
      if (url.includes('/api/inbox/history')) return jsonResponse({ items: [] });
      if (url.includes('/api/inbox/scan/result')) {
        return jsonResponse({
          scannedAt: '2026-01-01T00:00:00.000Z',
          inboxPath: '/inbox',
          items: [streamedBook],
        });
      }
      if (url.includes('/api/inbox/preview') && method === 'POST') {
        previewCalls += 1;
        return jsonResponse({ items: [streamedBook] });
      }
      return jsonResponse({});
    }) as unknown as typeof fetch;

    const noopUpload = () => {};

    const { findByText, getByRole, getByLabelText, queryByText, container, rerender } = render(
      <MemoryRouter>
        <PlayerProvider>
          <InboxPage libraries={LIBRARIES} batchJobs={[]} onStartUpload={noopUpload} />
        </PlayerProvider>
      </MemoryRouter>
    );

    await findByText('Elantris');

    // Open Configure panel before scan starts — it should auto-close once scan begins
    fireEvent.click(getByRole('button', { name: /Configure inbox/i }));
    await findByText('Inbox Configuration');

    // Start an active scan job that streams partial results
    const runningScan = makeBatchJob('inbox_scan', 'scan-lock-1', 'running', {
      totalBooks: 2,
      completedBooks: 1,
      succeededCount: 1,
      stage: 'Matching on Audible',
      currentBookTitle: 'Elantris',
    });
    rerender(
      <MemoryRouter>
        <PlayerProvider>
          <InboxPage libraries={LIBRARIES} batchJobs={[runningScan]} onStartUpload={noopUpload} />
        </PlayerProvider>
      </MemoryRouter>
    );

    // Streamed item appears with unified lock banner showing scan stage & lock notice
    await findByText('Elantris');
    await findByText(/Scanning inbox…/i);
    expect(queryByText(/Matching on Audible/i)).toBeTruthy();
    expect(queryByText(/Controls are locked until this finishes\./i)).toBeTruthy();

    // Configure panel closed automatically
    expect(queryByText('Inbox Configuration')).toBeNull();

    // Header buttons are all disabled
    expect((getByRole('button', { name: /Configure inbox/i }) as HTMLButtonElement).disabled).toBe(
      true
    );
    expect((getByRole('button', { name: /Upload books/i }) as HTMLButtonElement).disabled).toBe(
      true
    );
    expect((getByRole('button', { name: /Scanning inbox/i }) as HTMLButtonElement).disabled).toBe(
      true
    );
    expect((getByRole('button', { name: /Import Selected/i }) as HTMLButtonElement).disabled).toBe(
      true
    );

    // Bulk toolbar and streamed card controls (including audio preview) are disabled
    expect((getByRole('button', { name: /Deselect All/i }) as HTMLButtonElement).disabled).toBe(
      true
    );
    const cardCheckbox = getByLabelText('Select Elantris') as HTMLInputElement;
    expect(cardCheckbox.disabled).toBe(true);
    expect(
      (getByRole('button', { name: /Play preview of Elantris/i }) as HTMLButtonElement).disabled
    ).toBe(true);
    expect(
      (getByRole('button', { name: /Delete Elantris from inbox/i }) as HTMLButtonElement).disabled
    ).toBe(true);

    // Clicking the streamed card while scanning does not toggle selection or trigger preview
    const cardEl = container.querySelector('#inbox-item-item-scan-1') as HTMLElement;
    fireEvent.click(cardEl);
    expect(cardCheckbox.checked).toBe(true);
    expect(previewCalls).toBe(0);

    // Card dropdowns (Links, Edit metadata, Files & paths) are disabled during scan
    const scanLinksBtn = cardEl.querySelector(
      'button[aria-label="External links"]'
    ) as HTMLButtonElement;
    const scanEditBtn = cardEl.querySelector(
      'button[aria-controls^="inbox-metadata-panel"]'
    ) as HTMLButtonElement;
    const scanFilesBtn = cardEl.querySelector(
      'button[aria-controls^="inbox-files-panel"]'
    ) as HTMLButtonElement;
    expect(scanLinksBtn.disabled).toBe(true);
    expect(scanEditBtn.disabled).toBe(true);
    expect(scanFilesBtn.disabled).toBe(true);

    // Finish the scan job
    const completedScan = makeBatchJob('inbox_scan', 'scan-lock-1', 'completed', {
      totalBooks: 1,
      completedBooks: 1,
      succeededCount: 1,
    });
    rerender(
      <MemoryRouter>
        <PlayerProvider>
          <InboxPage libraries={LIBRARIES} batchJobs={[completedScan]} onStartUpload={noopUpload} />
        </PlayerProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(queryByText(/Scanning inbox…/i)).toBeNull();
    });

    // Controls unlock once scan completes
    expect((getByRole('button', { name: /Configure inbox/i }) as HTMLButtonElement).disabled).toBe(
      false
    );
    expect((getByRole('button', { name: /Upload books/i }) as HTMLButtonElement).disabled).toBe(
      false
    );
    expect((getByRole('button', { name: /Scan inbox/i }) as HTMLButtonElement).disabled).toBe(
      false
    );
    expect((getByLabelText('Select Elantris') as HTMLInputElement).disabled).toBe(false);
    expect(
      (getByRole('button', { name: /Play preview of Elantris/i }) as HTMLButtonElement).disabled
    ).toBe(false);
    expect(scanLinksBtn.disabled).toBe(false);
    expect(scanEditBtn.disabled).toBe(false);
    expect(scanFilesBtn.disabled).toBe(false);
  });

  it('registers only one modal history entry and ignores stale out-of-order manual match searches', async () => {
    const book = makeStagedItem('item-race-1', 'Mistborn');
    let resolveFirst!: (res: Response) => void;
    let resolveSecond!: (res: Response) => void;
    let searchCount = 0;

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/inbox/config')) return jsonResponse(INBOX_CONFIG);
      if (url.includes('/api/inbox/scan/result')) {
        return jsonResponse({
          inboxPath: '/inbox',
          scannedAt: '2026-01-01T00:00:00.000Z',
          items: [book],
        });
      }
      if (url.includes('/api/admin/auto-match-settings')) {
        return jsonResponse({ providers: ['audible', 'google_books'] });
      }
      if (url.includes('/api/inbox/audible-search')) {
        searchCount += 1;
        if (searchCount === 1) {
          return new Promise<Response>((resolve) => {
            resolveFirst = resolve;
          });
        }
        return new Promise<Response>((resolve) => {
          resolveSecond = resolve;
        });
      }
      if (url.includes('/api/inbox/history')) return jsonResponse({ items: [] });
      return jsonResponse({});
    }) as typeof fetch;

    const modalHistory = getModalHistoryManager()!;
    const registerSpy = spyOn(modalHistory, 'register');

    try {
      const { getByLabelText, getByText, queryByText } = render(
        <MemoryRouter>
          <PlayerProvider>
            <InboxPage libraries={LIBRARIES} batchJobs={[]} />
          </PlayerProvider>
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(getByText('Mistborn')).toBeTruthy();
      });

      const beforeOpenRegs = registerSpy.mock.calls.length;
      fireEvent.click(getByText('Match Audible'));

      await waitFor(() => {
        expect(getByText('Match Book Metadata')).toBeTruthy();
      });

      // Opening the modal should NOT auto-search; it waits for the user to click search
      expect(searchCount).toBe(0);
      expect(
        getByText('Adjust the search fields above and click the search button to find matches.')
      ).toBeTruthy();

      // Only 1 modal history entry should be pushed (from <Modal>, not duplicated by InboxPage)
      expect(registerSpy.mock.calls.length - beforeOpenRegs).toBe(1);

      // Trigger first search via the search button
      fireEvent.submit(getByLabelText('Search title').closest('form')!);
      await waitFor(() => {
        expect(searchCount).toBe(1);
      });

      // Trigger a second search before the first resolves (re-expand Search Fields first since searching collapses them)
      fireEvent.click(getByText('Search Fields'));
      fireEvent.change(getByLabelText('Search title'), { target: { value: 'The Final Empire' } });
      fireEvent.submit(getByLabelText('Search title').closest('form')!);

      await waitFor(() => {
        expect(searchCount).toBe(2);
      });

      // Second search resolves first with the fresher candidate
      await act(async () => {
        resolveSecond(
          jsonResponse({
            items: [
              {
                asin: 'B002NEW',
                region: 'us',
                source: 'audible',
                title: 'Fresh Candidate Result',
                subtitle: null,
                authors: ['Brandon Sanderson'],
                narrators: ['Michael Kramer'],
                seriesList: [],
                description: null,
                publisher: null,
                publishedYear: 2008,
                language: 'English',
                isbn: null,
                durationSec: 3600,
                coverUrl: null,
                genres: [],
                tags: [],
                abridged: false,
                explicit: false,
              },
            ],
            confidences: {},
          })
        );
      });

      await waitFor(() => {
        expect(getByText('Fresh Candidate Result')).toBeTruthy();
      });

      // Stale first search resolves later and must NOT overwrite the fresher results
      await act(async () => {
        resolveFirst(
          jsonResponse({
            items: [
              {
                asin: 'B001STALE',
                region: 'us',
                source: 'audible',
                title: 'Stale Candidate Result',
                subtitle: null,
                authors: ['Brandon Sanderson'],
                narrators: ['Michael Kramer'],
                seriesList: [],
                description: null,
                publisher: null,
                publishedYear: 2006,
                language: 'English',
                isbn: null,
                durationSec: 3600,
                coverUrl: null,
                genres: [],
                tags: [],
                abridged: false,
                explicit: false,
              },
            ],
            confidences: {},
          })
        );
      });

      expect(getByText('Fresh Candidate Result')).toBeTruthy();
      expect(queryByText('Stale Candidate Result')).toBeNull();
    } finally {
      registerSpy.mockRestore();
    }
  });

  it('shows the bulk delete button in the page header only when items are selected', async () => {
    const book1 = makeStagedItem('item-1', 'The Way of Kings', {
      series: 'Stormlight Archive',
      seriesIndex: '1',
    });
    const book2 = makeStagedItem('item-2', 'Words of Radiance', {
      series: 'Stormlight Archive',
      seriesIndex: '2',
    });
    const book3 = makeStagedItem('item-3', 'Warbreaker');

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.includes('/api/inbox/config')) return jsonResponse(INBOX_CONFIG);
      if (url.includes('/api/inbox/history')) return jsonResponse({ items: [] });
      if (url.includes('/api/inbox/scan/result')) {
        return jsonResponse({
          scannedAt: '2026-01-01T00:00:00.000Z',
          inboxPath: '/inbox',
          items: [book1, book2, book3],
        });
      }
      if (url.includes('/api/inbox/preview') && method === 'POST') {
        return jsonResponse({ items: [book1, book2, book3] });
      }
      return jsonResponse({});
    }) as unknown as typeof fetch;

    const { findByText, getByRole, getAllByRole, queryByRole, getByLabelText, container } = render(
      <MemoryRouter>
        <PlayerProvider>
          <InboxPage libraries={LIBRARIES} batchJobs={[]} />
        </PlayerProvider>
      </MemoryRouter>
    );

    await findByText('The Way of Kings');
    await findByText('Warbreaker');

    const headerControls = container.querySelector('[data-sticky-header-controls="true"]');
    expect(headerControls).toBeTruthy();

    // Initially all 3 items are selected: single Delete Selected button lives in PageHeader controls
    const deleteButtons = getAllByRole('button', { name: /Delete Selected \(3\)/i });
    expect(deleteButtons).toHaveLength(1);
    expect(headerControls!.contains(deleteButtons[0]!)).toBe(true);

    // Deselect all: Delete Selected button disappears from PageHeader
    fireEvent.click(getByRole('button', { name: /Deselect All/i }));
    expect(queryByRole('button', { name: /Delete Selected/i })).toBeNull();

    // Bulk library select remains mounted (disabled) so toolbar height does not shift on selection changes
    const bulkLibrarySelect = getByRole('combobox', {
      name: /Set library for selected items/i,
    }) as HTMLButtonElement;
    expect(bulkLibrarySelect.disabled).toBe(true);

    // Select a single item: Delete Selected (1) appears in PageHeader controls and bulk library select enables
    fireEvent.click(getByLabelText('Select Warbreaker'));
    const singleDeleteBtn = getByRole('button', { name: /Delete Selected \(1\)/i });
    expect(headerControls!.contains(singleDeleteBtn)).toBe(true);
    expect(bulkLibrarySelect.disabled).toBe(false);
  });

  it('opens a confirmation modal before starting inbox import', async () => {
    const book1 = makeStagedItem('item-1', 'The Way of Kings', {
      series: 'Stormlight Archive',
      seriesIndex: '1',
    });
    const book2 = makeStagedItem('item-2', 'Warbreaker');

    let importCalls = 0;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.includes('/api/inbox/config')) return jsonResponse(INBOX_CONFIG);
      if (url.includes('/api/inbox/history')) return jsonResponse({ items: [] });
      if (url.includes('/api/inbox/scan/result')) {
        return jsonResponse({
          scannedAt: '2026-01-01T00:00:00.000Z',
          inboxPath: '/inbox',
          items: [book1, book2],
        });
      }
      if (url.includes('/api/inbox/preview') && method === 'POST') {
        return jsonResponse({ items: [book1, book2] });
      }
      if (url.includes('/api/inbox/import') && method === 'POST') {
        importCalls += 1;
        return jsonResponse({
          job: makeBatchJob('import', 'import-confirmed-1', 'running'),
        });
      }
      return jsonResponse({});
    }) as unknown as typeof fetch;

    const { findByText, getByRole, queryByText } = render(
      <MemoryRouter>
        <PlayerProvider>
          <InboxPage libraries={LIBRARIES} batchJobs={[]} />
        </PlayerProvider>
      </MemoryRouter>
    );

    await findByText('The Way of Kings');

    // Clicking Import Selected opens the confirmation modal without calling POST /api/inbox/import
    fireEvent.click(getByRole('button', { name: /Import Selected \(2\)/i }));
    await findByText('Import 2 Books?');
    expect(importCalls).toBe(0);

    // Cancelling closes the modal without starting import
    fireEvent.click(getByRole('button', { name: /^Cancel$/i }));
    expect(queryByText('Import 2 Books?')).toBeNull();
    expect(importCalls).toBe(0);

    // Re-opening and confirming triggers POST /api/inbox/import and closes the modal
    fireEvent.click(getByRole('button', { name: /Import Selected \(2\)/i }));
    await findByText('Import 2 Books?');
    fireEvent.click(getByRole('button', { name: /^Import 2 Books$/i }));

    await waitFor(() => {
      expect(importCalls).toBe(1);
    });
    expect(queryByText('Import 2 Books?')).toBeNull();
  });
});
