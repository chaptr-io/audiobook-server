import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { StrictMode, useRef } from 'react';
import { MemoryRouter, type NavigateFunction } from 'react-router-dom';
import { AuthScreen } from '../src/components/auth/AuthScreen';
import {
  AuthProvider,
  clearCrossUserOfflineCaches,
  OFFLINE_OWNER_USER_ID_KEY,
  useAuth,
} from '../src/context/AuthContext';
import { PlayerProvider, type usePlayerState } from '../src/context/PlayerContext';
import {
  useLibraryWorkspaceData,
  type WorkspaceExternalBridge,
} from '../src/hooks/useLibraryWorkspaceData';
import { booksApi } from '../src/lib/api/books';
import { browseApi } from '../src/lib/api/browse';
import { ApiError } from '../src/lib/api/client';
import { librariesApi } from '../src/lib/api/libraries';
import { playerApi } from '../src/lib/api/player';
import * as eventsModule from '../src/lib/events';
import {
  readCachedFullLibrarySnapshot,
  writeCachedFullLibrarySnapshot,
} from '../src/lib/library-snapshot-idb';
import {
  getTrackAudioBlob,
  listOfflineBooks,
  listPendingBookmarkOps,
  listPendingProgress,
  listPendingSessions,
  putOfflineBook,
  savePendingBookmarkOp,
  savePendingProgress,
  savePendingSession,
  saveTrackAudio,
} from '../src/lib/offline-db';
import { clearAppQueryCache } from '../src/lib/query-client';
import { listSavedWebAccounts, upsertSavedWebAccount } from '../src/lib/web-accounts';
import { clearInboxViewCache, InboxPage } from '../src/pages/InboxPage';
import { OrganizeFilesPage } from '../src/pages/OrganizeFilesPage';
import type {
  BatchJob,
  BookDetail,
  BookSummary,
  InboxConfigResponse,
  InboxStagedItem,
  LibrarySummary,
  OrganizeBookPlanItem,
  OrganizePlan,
  PlayerPreferences,
  Progress,
  User,
} from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

const CACHED_AUTH_KEY = 'audiobook_cached_auth_v1';
const OFFLINE_DB_NAME = 'audiobook_offline_v1';
const LIBRARY_CACHE_DB_NAME = 'audiobook_library_cache_v1';

async function deleteIdb(name: string): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  await new Promise<void>((resolve) => {
    try {
      const req = indexedDB.deleteDatabase(name);
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
      req.onblocked = () => resolve();
    } catch {
      resolve();
    }
  });
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const DEFAULT_PERMISSIONS = {
  canAccessAllLibraries: true,
  canDownload: true,
  canAccessExplicit: true,
  allowedLibraryIds: [] as string[],
};

const USER_A: User = {
  id: 'user-a',
  username: 'alice',
  role: 'user',
  permissions: DEFAULT_PERMISSIONS,
  isActive: true,
  createdAt: '2026-01-01T00:00:00Z',
};

const USER_B: User = {
  id: 'user-b',
  username: 'bob',
  role: 'admin',
  permissions: DEFAULT_PERMISSIONS,
  isActive: true,
  createdAt: '2026-01-02T00:00:00Z',
};

function makeLibrary(
  id: string,
  name: string,
  folderId: string,
  fullPath: string,
  displayOrder = 0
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
    bookCount: 2,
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

function makeBookSummary(
  id: string,
  title: string,
  overrides: Partial<BookSummary> = {}
): BookSummary {
  return {
    id,
    libraryId: 'lib-1',
    title,
    subtitle: null,
    author: 'Brandon Sanderson',
    narrator: 'Michael Kramer',
    series: 'Mistborn',
    seriesIndex: '1',
    authors: [{ id: 'a1', name: 'Brandon Sanderson' }],
    narrators: [{ id: 'n1', name: 'Michael Kramer' }],
    seriesList: [{ id: 's1', name: 'Mistborn', sequence: '1' }],
    publisher: null,
    description: null,
    publishedYear: 2006,
    publishedDate: null,
    genres: ['Fantasy'],
    tags: [],
    language: 'English',
    asin: null,
    isbn: null,
    explicit: false,
    abridged: false,
    durationSec: 3600,
    sizeBytes: 100_000,
    chapterCount: 0,
    isSingleFile: true,
    isOrganized: true,
    organizedAt: null,
    fileMetadataSynced: true,
    fileMetadataDiffCount: 0,
    hasCover: true,
    coverUrl: `/api/books/${id}/cover`,
    loudness: null,
    rating: null,
    ratingCount: null,
    ratingSource: null,
    isMatched: true,
    matchedSource: 'audible:us',
    matchedMethod: 'quick',
    matchedAt: '2026-01-01T00:00:00.000Z',
    missingAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    progress: null,
    ...overrides,
  };
}

function makeBookDetail(id: string, title: string): BookDetail {
  return {
    ...makeBookSummary(id, title),
    folderId: 'folder-1',
    folderFullPath: '/books',
    relativePath: title,
    fullPath: `/books/${title}`,
    pathKind: 'file',
    tracks: [
      {
        id: 't1',
        bookId: id,
        filename: 'book.m4b',
        relativePath: `${title}/book.m4b`,
        fullPath: `/books/${title}/book.m4b`,
        title: 'Track 1',
        trackIndex: 0,
        discNumber: null,
        trackNumber: 1,
        durationSec: 3600,
        sizeBytes: 100_000,
        mimeType: 'audio/mp4',
        codec: 'aac',
        bitrate: 128000,
        sampleRate: 44100,
        channels: 2,
        fingerprint: 'fp-t1',
        streamUrl: `/api/books/${id}/stream/t1`,
        downloadUrl: `/api/books/${id}/download/t1`,
      },
    ],
    chapters: [],
    bookmarks: [],
    ebooks: [],
  };
}

function makeOrganizeItem(
  bookId: string,
  title: string,
  overrides: Partial<OrganizeBookPlanItem> = {}
): OrganizeBookPlanItem {
  return {
    bookId,
    libraryId: 'lib-1',
    folderId: 'folder-1',
    folderFullPath: '/books',
    targetLibraryId: 'lib-1',
    targetFolderId: 'folder-1',
    targetFolderFullPath: '/books',
    libraryChanged: false,
    title,
    author: 'Brandon Sanderson',
    series: 'Mistborn',
    seriesIndex: '1',
    status: 'move',
    reason: null,
    conflictBook: null,
    warnings: [],
    currentRelativePath: `unsorted/${title}`,
    targetRelativePath: `Brandon Sanderson/Mistborn/01 - ${title}`,
    schemaTargetRelativePath: `Brandon Sanderson/Mistborn/01 - ${title}`,
    currentPathKind: 'folder',
    folderChanged: true,
    trackRenameCount: 0,
    isMatched: true,
    hasManualOverride: false,
    tracks: [
      {
        trackId: `${bookId}-t1`,
        currentRelativePath: `unsorted/${title}/part1.m4b`,
        targetRelativePath: `Brandon Sanderson/Mistborn/01 - ${title}/part1.m4b`,
        currentFilename: 'part1.m4b',
        targetFilename: 'part1.m4b',
        schemaTargetFilename: 'part1.m4b',
        hasManualOverride: false,
        changed: false,
      },
    ],
    ...overrides,
  };
}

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
    sourceRelativePath: `Fantasy/Mistborn/${title}.m4b`,
    title,
    subtitle: null,
    authors: ['Brandon Sanderson'],
    narrators: ['Michael Kramer'],
    series: 'Mistborn',
    seriesIndex: '1',
    description: null,
    publisher: null,
    publishedYear: 2006,
    publishedDate: null,
    language: 'English',
    isbn: null,
    asin: null,
    genres: ['Fantasy'],
    tags: [],
    coverUrl: null,
    hasLocalCover: false,
    matchStatus: 'matched',
    matchConfidence: 95,
    matchBreakdown: null,
    matchedSource: 'audible:us',
    matchedMethod: 'quick',
    matchedAt: '2026-01-01T00:00:00.000Z',
    suggestedLibraryId: 'lib-1',
    suggestedFolderId: 'folder-1',
    suggestionReason: 'Matched series',
    suggestionMatchType: 'series',
    targetLibraryId: 'lib-1',
    targetFolderId: 'folder-1',
    targetRelativePath: `Brandon Sanderson/Mistborn/01 - ${title}`,
    schemaTargetRelativePath: `Brandon Sanderson/Mistborn/01 - ${title}`,
    manualTargetRelativePath: null,
    explicit: false,
    abridged: false,
    trackCount: 1,
    durationSec: 3600,
    sizeBytes: 1024 * 1024,
    tracks: [
      {
        filename: `${title}.m4b`,
        sourceRelativePath: `Fantasy/Mistborn/${title}.m4b`,
        targetFilename: `${title}.m4b`,
        title,
        discNumber: null,
        trackNumber: 1,
        durationSec: 3600,
        sizeBytes: 1024 * 1024,
      },
    ],
    ...overrides,
  };
}

function makeBatchJob(kind: BatchJob['kind'], jobId: string): BatchJob {
  return {
    jobId,
    kind,
    status: 'running',
    totalBooks: 2,
    completedBooks: 0,
    succeededCount: 0,
    skippedCount: 0,
    failedCount: 0,
    currentBookId: null,
    currentBookTitle: null,
    percent: 0,
    startedAt: '2026-01-01T00:00:00.000Z',
    finishedAt: null,
    results: [],
    error: null,
  };
}

describe('useLibraryWorkspaceData SSE integration', () => {
  let dom: DomTestEnvironment;
  const origEvent = (globalThis as { Event?: unknown }).Event;
  const origCustomEvent = (globalThis as { CustomEvent?: unknown }).CustomEvent;
  const spies: Array<{ mockRestore: () => void }> = [];

  beforeEach(() => {
    dom = setupDomEnvironment();
    (globalThis as { Event?: unknown }).Event = dom.window.Event;
    (globalThis as { CustomEvent?: unknown }).CustomEvent = dom.window.CustomEvent;
    localStorage.clear();
  });

  afterEach(async () => {
    for (const spy of spies.splice(0)) {
      spy.mockRestore();
    }
    if (origEvent === undefined) {
      delete (globalThis as { Event?: unknown }).Event;
    } else {
      (globalThis as { Event?: unknown }).Event = origEvent;
    }
    if (origCustomEvent === undefined) {
      delete (globalThis as { CustomEvent?: unknown }).CustomEvent;
    } else {
      (globalThis as { CustomEvent?: unknown }).CustomEvent = origCustomEvent;
    }
    await act(async () => {
      cleanup();
    });
    dom.cleanup();
  });

  function setupWorkspaceTest(sessionId: string) {
    let capturedHandlers: eventsModule.ServerEventHandlers | null = null;
    spies.push(
      spyOn(eventsModule, 'subscribeServerEvents').mockImplementation((handlers) => {
        capturedHandlers = handlers;
        return () => {};
      })
    );

    const listLibrariesSpy = spyOn(librariesApi, 'listLibraries').mockResolvedValue({
      items: [makeLibrary('lib-1', 'Fantasy', 'folder-1', '/books')],
    });
    const listAllBooksSpy = spyOn(booksApi, 'listAllBooks').mockResolvedValue({
      total: 1,
      items: [makeBookSummary('b1', 'The Final Empire')],
    });
    const listSeriesSpy = spyOn(browseApi, 'listSeries').mockResolvedValue({ items: [] });
    const listAuthorsSpy = spyOn(browseApi, 'listAuthors').mockResolvedValue({ items: [] });
    const listNarratorsSpy = spyOn(browseApi, 'listNarrators').mockResolvedValue({ items: [] });
    const listTrackedSpy = spyOn(browseApi, 'listTrackedBooks').mockResolvedValue({ items: [] });
    spies.push(
      listLibrariesSpy,
      listAllBooksSpy,
      listSeriesSpy,
      listAuthorsSpy,
      listNarratorsSpy,
      listTrackedSpy
    );

    const remoteProgressCalls: Progress[] = [];
    const remoteBookmarkCalls: string[] = [];
    const remotePreferenceCalls: PlayerPreferences[] = [];
    const refreshedMetaCalls: Array<{ bookId: string | null; cover: boolean }> = [];
    let logoutCalls = 0;
    let refreshUserCalls = 0;

    const bridgeCalls = {
      embed: 0,
      batch: 0,
      scans: 0,
      apk: 0,
      webVer: 0,
      inbox: 0,
    };

    const bridge: WorkspaceExternalBridge = {
      hasScanningLibraries: () => true,
      upsertEmbedJob: () => {},
      refreshRunningEmbedJobs: () => {
        bridgeCalls.embed += 1;
      },
      syncServerBatchJobs: () => {
        bridgeCalls.batch += 1;
      },
      refreshRunningScans: () => {
        bridgeCalls.scans += 1;
      },
      handleScanProgressEvent: () => {},
      handleBatchProgressEvent: () => {},
      handleBatchJobsDismissedEvent: () => {},
      refreshAndroidApk: () => {
        bridgeCalls.apk += 1;
      },
      applyAndroidApkUpdate: () => {},
      refreshWebVersion: () => {
        bridgeCalls.webVer += 1;
      },
      refreshInboxCount: () => {
        bridgeCalls.inbox += 1;
      },
    };

    const player = {
      book: null,
      updateActiveBookMetadata: () => {},
      refreshActiveBookMetadata: async (bookId: string | null, cover: boolean) => {
        refreshedMetaCalls.push({ bookId, cover });
      },
      subscribeProgress: () => () => {},
      applyRemoteProgress: (p: Progress) => {
        remoteProgressCalls.push(p);
      },
      applyRemotePreferences: (prefs: PlayerPreferences) => {
        remotePreferenceCalls.push(prefs);
      },
      handleRemoteBookmarksUpdated: async (bookId: string) => {
        remoteBookmarkCalls.push(bookId);
      },
    } as unknown as ReturnType<typeof usePlayerState>;

    function Probe() {
      const bridgeRef = useRef<WorkspaceExternalBridge>(bridge);
      const data = useLibraryWorkspaceData({
        isAdmin: false,
        sessionId,
        pathname: '/library/lib-1/books',
        locationState: null,
        navigate: (() => {}) as unknown as NavigateFunction,
        player,
        logout: async () => {
          logoutCalls += 1;
        },
        refreshUser: async () => {
          refreshUserCalls += 1;
        },
        bridgeRef,
      });

      return (
        <div>
          <span data-testid="ready">{String(data.startupReady)}</span>
          <span data-testid="pos">{String(data.books[0]?.progress?.positionSec ?? -1)}</span>
          <span data-testid="refresh-key">{String(data.refreshKey)}</span>
          <span data-testid="cover-ver">{String(data.coverVersions['b1'] ?? 0)}</span>
        </div>
      );
    }

    const rendered = render(<Probe />);
    return {
      rendered,
      getHandlers: () => capturedHandlers,
      listLibrariesSpy,
      listAllBooksSpy,
      remoteProgressCalls,
      remoteBookmarkCalls,
      remotePreferenceCalls,
      refreshedMetaCalls,
      bridgeCalls,
      getLogoutCalls: () => logoutCalls,
      getRefreshUserCalls: () => refreshUserCalls,
    };
  }

  it('suppresses self-echo SSE events for matching originSessionId and applies remote session updates', async () => {
    const ctx = setupWorkspaceTest('sess-self');
    await waitFor(() => {
      expect(ctx.rendered.getByTestId('ready').textContent).toBe('true');
      expect(ctx.getHandlers()).not.toBeNull();
    });

    const handlers = ctx.getHandlers()!;
    const selfProgress: Progress = {
      bookId: 'b1',
      trackId: 't1',
      positionSec: 120,
      isFinished: false,
      finishedAt: null,
      clientUpdatedAt: '2026-01-01T00:01:00.000Z',
      serverUpdatedAt: '2026-01-01T00:01:01.000Z',
    };
    const remoteProgress: Progress = {
      ...selfProgress,
      positionSec: 450,
      clientUpdatedAt: '2026-01-01T00:02:00.000Z',
      serverUpdatedAt: '2026-01-01T00:02:01.000Z',
    };
    const prefs = { rewindSec: 15, forwardSec: 30 } as PlayerPreferences;

    await act(async () => {
      handlers.onProgress?.({ originSessionId: 'sess-self', progress: selfProgress });
      handlers.onBookmarksUpdated?.({ originSessionId: 'sess-self', bookId: 'b1' });
      handlers.onPreferencesUpdated?.({ originSessionId: 'sess-self', preferences: prefs });
    });

    expect(ctx.remoteProgressCalls).toHaveLength(0);
    expect(ctx.remoteBookmarkCalls).toHaveLength(0);
    expect(ctx.remotePreferenceCalls).toHaveLength(0);
    expect(ctx.rendered.getByTestId('pos').textContent).toBe('-1');

    // Events from another session are applied
    await act(async () => {
      handlers.onProgress?.({ originSessionId: 'sess-other', progress: remoteProgress });
      handlers.onBookmarksUpdated?.({ originSessionId: 'sess-other', bookId: 'b1' });
      handlers.onPreferencesUpdated?.({ originSessionId: 'sess-other', preferences: prefs });
    });

    expect(ctx.remoteProgressCalls).toEqual([remoteProgress]);
    expect(ctx.remoteBookmarkCalls).toEqual(['b1']);
    expect(ctx.remotePreferenceCalls).toEqual([prefs]);
    expect(ctx.rendered.getByTestId('pos').textContent).toBe('450');
  });

  it('coalesces rapid library_updated SSE bursts into a single reload and updates coverVersions', async () => {
    const ctx = setupWorkspaceTest('sess-1');
    await waitFor(() => {
      expect(ctx.rendered.getByTestId('ready').textContent).toBe('true');
      expect(ctx.getHandlers()).not.toBeNull();
    });

    const initialLibCalls = ctx.listLibrariesSpy.mock.calls.length;
    const initialBooksCalls = ctx.listAllBooksSpy.mock.calls.length;
    const handlers = ctx.getHandlers()!;

    await act(async () => {
      handlers.onLibraryUpdated?.({
        reason: 'book_updated',
        bookId: 'b1',
        libraryId: 'lib-1',
        timestamp: '2026-01-01T00:00:01Z',
      });
      handlers.onLibraryUpdated?.({
        reason: 'cover_updated',
        bookId: 'b1',
        libraryId: 'lib-1',
        timestamp: '2026-01-01T00:00:02Z',
      });
      handlers.onLibraryUpdated?.({
        reason: 'scan',
        bookId: null,
        libraryId: 'lib-1',
        timestamp: '2026-01-01T00:00:03Z',
      });
    });

    expect(ctx.rendered.getByTestId('cover-ver').textContent).toBe('1');
    // Immediately after burst, debounce (350ms) has not fired yet
    expect(ctx.listAllBooksSpy.mock.calls.length).toBe(initialBooksCalls);

    await waitFor(
      () => {
        expect(ctx.listAllBooksSpy.mock.calls.length).toBe(initialBooksCalls + 1);
        expect(ctx.listLibrariesSpy.mock.calls.length).toBe(initialLibCalls + 1);
      },
      { timeout: 1500 }
    );
    expect(ctx.rendered.getByTestId('refresh-key').textContent).toBe('1');

    // Event targeting another library only refreshes libraries, not active library's books
    await act(async () => {
      handlers.onLibraryUpdated?.({
        reason: 'book_updated',
        bookId: 'b99',
        libraryId: 'lib-other',
        timestamp: '2026-01-01T00:00:05Z',
      });
    });

    await waitFor(
      () => {
        expect(ctx.listLibrariesSpy.mock.calls.length).toBe(initialLibCalls + 2);
      },
      { timeout: 1500 }
    );
    expect(ctx.listAllBooksSpy.mock.calls.length).toBe(initialBooksCalls + 1);
  });

  it('performs full catch-up on SSE onReconnect and handles user_updated isActive:false forced logout', async () => {
    const deltaProgress: Progress = {
      bookId: 'b1',
      trackId: 't1',
      positionSec: 777,
      isFinished: false,
      finishedAt: null,
      clientUpdatedAt: '2026-01-01T05:00:00.000Z',
      serverUpdatedAt: '2026-01-01T05:00:01.000Z',
    };
    const deltaSpy = spyOn(playerApi, 'getProgressDelta').mockResolvedValue({
      serverTime: '2026-01-01T05:00:05.000Z',
      items: [deltaProgress],
    });
    spies.push(deltaSpy);

    const ctx = setupWorkspaceTest('sess-1');
    await waitFor(() => {
      expect(ctx.rendered.getByTestId('ready').textContent).toBe('true');
      expect(ctx.getHandlers()).not.toBeNull();
    });

    const initialBooksCalls = ctx.listAllBooksSpy.mock.calls.length;
    let scheduledEventCount = 0;
    window.addEventListener(eventsModule.SCHEDULED_TASK_UPDATED_EVENT, () => {
      scheduledEventCount += 1;
    });

    const handlers = ctx.getHandlers()!;
    await act(async () => {
      handlers.onReconnect?.();
    });

    await waitFor(() => {
      expect(deltaSpy).toHaveBeenCalledTimes(1);
      expect(ctx.rendered.getByTestId('pos').textContent).toBe('777');
    });
    expect(ctx.remoteProgressCalls).toEqual([deltaProgress]);
    expect(ctx.listAllBooksSpy.mock.calls.length).toBeGreaterThan(initialBooksCalls);
    expect(ctx.bridgeCalls.embed).toBe(1);
    expect(ctx.bridgeCalls.batch).toBe(1);
    expect(ctx.bridgeCalls.scans).toBe(1);
    expect(ctx.bridgeCalls.apk).toBe(1);
    expect(ctx.bridgeCalls.webVer).toBe(1);
    expect(ctx.bridgeCalls.inbox).toBe(1);
    expect(scheduledEventCount).toBe(1);

    // user_updated with isActive: true refreshes user without logging out
    await act(async () => {
      handlers.onUserUpdated?.({ isActive: true });
    });
    expect(ctx.getRefreshUserCalls()).toBe(1);
    expect(ctx.getLogoutCalls()).toBe(0);

    // user_updated with isActive: false forces immediate logout
    await act(async () => {
      handlers.onUserUpdated?.({ isActive: false });
    });
    expect(ctx.getLogoutCalls()).toBe(1);
    expect(ctx.getRefreshUserCalls()).toBe(1);
  });
});

describe('AuthContext uncovered flows & real fake-indexeddb cross-user cache clearing', () => {
  let dom: DomTestEnvironment;
  const origFetch = globalThis.fetch;
  const origEvent = (globalThis as { Event?: unknown }).Event;
  const origCustomEvent = (globalThis as { CustomEvent?: unknown }).CustomEvent;
  const origIndexedDB = (globalThis as { indexedDB?: unknown }).indexedDB;
  const origIDBKeyRange = (globalThis as { IDBKeyRange?: unknown }).IDBKeyRange;

  beforeEach(async () => {
    dom = setupDomEnvironment();
    (globalThis as { Event?: unknown }).Event = dom.window.Event;
    (globalThis as { CustomEvent?: unknown }).CustomEvent = dom.window.CustomEvent;
    localStorage.clear();
    await deleteIdb(OFFLINE_DB_NAME);
    await deleteIdb(LIBRARY_CACHE_DB_NAME);
  });

  afterEach(async () => {
    globalThis.fetch = origFetch;
    await deleteIdb(OFFLINE_DB_NAME);
    await deleteIdb(LIBRARY_CACHE_DB_NAME);
    if (origEvent === undefined) {
      delete (globalThis as { Event?: unknown }).Event;
    } else {
      (globalThis as { Event?: unknown }).Event = origEvent;
    }
    if (origCustomEvent === undefined) {
      delete (globalThis as { CustomEvent?: unknown }).CustomEvent;
    } else {
      (globalThis as { CustomEvent?: unknown }).CustomEvent = origCustomEvent;
    }
    if (origIndexedDB === undefined) {
      delete (globalThis as { indexedDB?: unknown }).indexedDB;
    } else {
      (globalThis as { indexedDB?: unknown }).indexedDB = origIndexedDB;
    }
    if (origIDBKeyRange === undefined) {
      delete (globalThis as { IDBKeyRange?: unknown }).IDBKeyRange;
    } else {
      (globalThis as { IDBKeyRange?: unknown }).IDBKeyRange = origIDBKeyRange;
    }
    await act(async () => {
      cleanup();
    });
    dom.cleanup();
  });

  function AuthProbe({ onReady }: { onReady?: (auth: ReturnType<typeof useAuth>) => void }) {
    const auth = useAuth();
    onReady?.(auth);
    return (
      <div>
        <span data-testid="loading">{String(auth.loading)}</span>
        <span data-testid="user">{auth.user ? auth.user.username : 'none'}</span>
        <span data-testid="offline">{String(auth.isOfflineAuth)}</span>
        <span data-testid="saved-count">{String(auth.savedAccounts.length)}</span>
      </div>
    );
  }

  function stubLocationReload() {
    let reloadCount = 0;
    Object.defineProperty(window.location, 'reload', {
      configurable: true,
      writable: true,
      value: () => {
        reloadCount += 1;
      },
    });
    return () => reloadCount;
  }

  it('switchAccount switches to a saved account, wipes cross-user caches, and reloads (and removes account on 401)', async () => {
    const getReloadCount = stubLocationReload();
    upsertSavedWebAccount({ user: USER_A, sessionId: 'sess-a' });
    upsertSavedWebAccount({ user: USER_B, sessionId: 'sess-b' });
    localStorage.setItem(CACHED_AUTH_KEY, JSON.stringify({ user: USER_A, sessionId: 'sess-a' }));
    localStorage.setItem(OFFLINE_OWNER_USER_ID_KEY, USER_A.id);

    let switchStatus = 200;
    const refreshBodies: unknown[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/auth/me')) {
        return jsonResponse({ user: USER_A, sessionId: 'sess-a' });
      }
      if (url.endsWith('/api/auth/refresh') && init?.method === 'POST') {
        refreshBodies.push(JSON.parse(String(init.body ?? '{}')));
        if (switchStatus !== 200) {
          return jsonResponse({ error: 'Expired saved account' }, switchStatus);
        }
        return jsonResponse({
          user: USER_B,
          sessionId: 'sess-b-2',
          expiresIn: 900,
        });
      }
      return jsonResponse({ error: 'Not found' }, 404);
    }) as unknown as typeof fetch;

    let latestAuth: ReturnType<typeof useAuth> | null = null;
    const { getByTestId } = render(
      <AuthProvider>
        <AuthProbe onReady={(a) => (latestAuth = a)} />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(getByTestId('user').textContent).toBe('alice');
      expect(getByTestId('saved-count').textContent).toBe('2');
    });

    // Offline guard prevents switchAccount
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
    await expect(latestAuth!.switchAccount(USER_B.id)).rejects.toThrow(
      'Switching accounts requires an online connection.'
    );
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });

    // Happy path switchAccount -> invokes onBeforeReload & window.location.reload()
    let beforeReloadCalls = 0;
    await act(async () => {
      await latestAuth!.switchAccount(USER_B.id, {
        onBeforeReload: () => {
          beforeReloadCalls += 1;
        },
      });
    });

    expect(refreshBodies).toContainEqual({ userId: USER_B.id, setCookies: true });
    expect(beforeReloadCalls).toBe(1);
    expect(getReloadCount()).toBe(1);
    expect(localStorage.getItem(OFFLINE_OWNER_USER_ID_KEY)).toBe(USER_B.id);
    const cachedAfter = JSON.parse(localStorage.getItem(CACHED_AUTH_KEY) ?? '{}') as {
      user?: User;
      sessionId?: string;
    };
    expect(cachedAfter.user?.id).toBe(USER_B.id);
    expect(cachedAfter.sessionId).toBe('sess-b-2');

    // 401 failure on switchAccount removes the expired saved account without reloading
    switchStatus = 401;
    let err: unknown = null;
    await act(async () => {
      try {
        await latestAuth!.switchAccount(USER_B.id);
      } catch (e) {
        err = e;
      }
    });
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(401);
    expect(listSavedWebAccounts().some((a) => a.user.id === USER_B.id)).toBe(false);
    expect(getReloadCount()).toBe(1);
  });

  it('addAccount happy path logs in, saves account, invokes onBeforeReload, and reloads; removeSavedAccount deletes locally and calls server', async () => {
    const getReloadCount = stubLocationReload();
    upsertSavedWebAccount({ user: USER_A, sessionId: 'sess-a' });
    localStorage.setItem(CACHED_AUTH_KEY, JSON.stringify({ user: USER_A, sessionId: 'sess-a' }));

    const deletedUrls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/auth/me')) {
        return jsonResponse({ user: USER_A, sessionId: 'sess-a' });
      }
      if (url.endsWith('/api/auth/login') && init?.method === 'POST') {
        return jsonResponse({ user: USER_B, sessionId: 'sess-b', expiresIn: 900 });
      }
      if (url.includes('/api/auth/saved-accounts/') && init?.method === 'DELETE') {
        deletedUrls.push(url);
        return jsonResponse({ ok: true });
      }
      return jsonResponse({ ok: true });
    }) as unknown as typeof fetch;

    let latestAuth: ReturnType<typeof useAuth> | null = null;
    const { getByTestId } = render(
      <AuthProvider>
        <AuthProbe onReady={(a) => (latestAuth = a)} />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(getByTestId('user').textContent).toBe('alice');
    });

    let beforeReloadCalls = 0;
    await act(async () => {
      await latestAuth!.addAccount('bob', 'secret-pass', 'Firefox on Linux', {
        onBeforeReload: () => {
          beforeReloadCalls += 1;
        },
      });
    });

    expect(beforeReloadCalls).toBe(1);
    expect(getReloadCount()).toBe(1);
    expect(localStorage.getItem(OFFLINE_OWNER_USER_ID_KEY)).toBe(USER_B.id);
    expect(listSavedWebAccounts().map((a) => a.user.id)).toEqual([USER_A.id, USER_B.id]);

    // removeSavedAccount updates local state & issues DELETE /api/auth/saved-accounts/:userId
    await act(async () => {
      latestAuth!.removeSavedAccount(USER_B.id);
    });

    await waitFor(() => {
      expect(getByTestId('saved-count').textContent).toBe('1');
      expect(deletedUrls).toEqual(['/api/auth/saved-accounts/user-b']);
    });
    expect(listSavedWebAccounts().map((a) => a.user.id)).toEqual([USER_A.id]);
  });

  it('hydrates cached auth as isOfflineAuth on transient network failure and re-verifies on reconnect', async () => {
    localStorage.setItem(CACHED_AUTH_KEY, JSON.stringify({ user: USER_A, sessionId: 'sess-a' }));
    localStorage.setItem(OFFLINE_OWNER_USER_ID_KEY, USER_A.id);
    let meMode: 'offline' | 'ok' | 'unauthorized' = 'offline';

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/auth/me')) {
        if (meMode === 'offline') throw new DOMException('Request timed out', 'TimeoutError');
        if (meMode === 'unauthorized') return jsonResponse({ error: 'Unauthorized' }, 401);
        return jsonResponse({ user: USER_A, sessionId: 'sess-a-verified' });
      }
      if (url.endsWith('/api/auth/refresh')) {
        return jsonResponse({ error: 'Unauthorized' }, 401);
      }
      return jsonResponse({});
    }) as unknown as typeof fetch;

    const first = render(
      <AuthProvider>
        <AuthProbe />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(first.getByTestId('user').textContent).toBe('alice');
      expect(first.getByTestId('offline').textContent).toBe('true');
    });

    // 1. Server becomes reachable and `online` event triggers re-verification -> exits offline auth
    meMode = 'ok';
    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });

    await waitFor(() => {
      expect(first.getByTestId('offline').textContent).toBe('false');
      expect(first.getByTestId('user').textContent).toBe('alice');
    });
    first.unmount();

    // 2. Re-mount offline, then reconnect with revoked session (401) -> clears user while preserving offline owner
    meMode = 'offline';
    const second = render(
      <AuthProvider>
        <AuthProbe />
      </AuthProvider>
    );
    await waitFor(() => {
      expect(second.getByTestId('offline').textContent).toBe('true');
    });

    meMode = 'unauthorized';
    await act(async () => {
      window.dispatchEvent(new CustomEvent(eventsModule.SERVER_RECONNECTED_EVENT));
    });

    await waitFor(() => {
      expect(second.getByTestId('user').textContent).toBe('none');
      expect(second.getByTestId('offline').textContent).toBe('false');
    });
    expect(localStorage.getItem(OFFLINE_OWNER_USER_ID_KEY)).toBe(USER_A.id);
  });

  it('clearCrossUserOfflineCaches wipes all real fake-indexeddb offline stores and library snapshots', async () => {
    const factory = new IDBFactory();
    (globalThis as { indexedDB?: unknown }).indexedDB = factory;
    (globalThis as { IDBKeyRange?: unknown }).IDBKeyRange = IDBKeyRange;
    Object.defineProperty(window, 'caches', {
      configurable: true,
      writable: true,
      value: undefined,
    });

    // Seed all 5 offline-db stores + library snapshot IDB store
    await putOfflineBook({
      bookId: 'book-a',
      detail: makeBookDetail('book-a', 'User A Book'),
      downloadedAt: '2026-01-01T00:00:00.000Z',
      totalBytes: 4,
      trackIds: ['t1'],
      storageBackend: 'idb',
    });
    const backend = await saveTrackAudio(
      'book-a',
      't1',
      new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'audio/mp4' }),
      'audio/mp4'
    );
    expect(backend).toBe('idb');
    await savePendingProgress({
      bookId: 'book-a',
      trackId: 't1',
      positionSec: 99,
      isFinished: false,
      updatedAt: '2026-01-01T01:00:00.000Z',
    });
    await savePendingSession({
      id: 'sess-1',
      bookId: 'book-a',
      startedAt: '2026-01-01T00:00:00.000Z',
      endedAt: '2026-01-01T00:10:00.000Z',
      timeListeningSec: 600,
      startPositionSec: 0,
      endPositionSec: 600,
      playbackRate: 1,
    });
    await savePendingBookmarkOp({
      id: 'bm-op-1',
      bookId: 'book-a',
      op: 'create',
      bookmarkId: 'local-bm-1',
      timeSec: 50,
      title: 'Note',
      createdAt: '2026-01-01T00:05:00.000Z',
    });
    await writeCachedFullLibrarySnapshot('lib-1', [makeBookSummary('book-a', 'User A Book')], []);

    expect(await listOfflineBooks()).toHaveLength(1);
    expect(await getTrackAudioBlob('book-a', 't1')).not.toBeNull();
    expect(await listPendingProgress()).toHaveLength(1);
    expect(await listPendingSessions()).toHaveLength(1);
    expect(await listPendingBookmarkOps()).toHaveLength(1);
    expect(await readCachedFullLibrarySnapshot('lib-1')).not.toBeNull();

    // Act
    await clearCrossUserOfflineCaches();

    // Assert every real IDB store is wiped
    expect(await listOfflineBooks()).toEqual([]);
    expect(await getTrackAudioBlob('book-a', 't1')).toBeNull();
    expect(await listPendingProgress()).toEqual([]);
    expect(await listPendingSessions()).toEqual([]);
    expect(await listPendingBookmarkOps()).toEqual([]);
    expect(await readCachedFullLibrarySnapshot('lib-1')).toBeNull();
  });
});

describe('AuthScreen SSO, ?sso_error decoding/cleanup, and local login break-glass', () => {
  let dom: DomTestEnvironment;
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    dom = setupDomEnvironment();
    localStorage.clear();
    clearAppQueryCache();
  });

  afterEach(async () => {
    globalThis.fetch = origFetch;
    await act(async () => {
      cleanup();
    });
    clearAppQueryCache();
    dom.cleanup();
  });

  it('renders SSO provider buttons, decodes ?sso_error, cleans up URL, and redirects on SSO click', async () => {
    window.history.replaceState(null, '', '/?sso_error=group_not_allowed&keep=1');
    const assignedUrls: string[] = [];
    Object.defineProperty(window.location, 'assign', {
      configurable: true,
      writable: true,
      value: (url: string) => {
        assignedUrls.push(url);
      },
    });

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/auth/me')) return jsonResponse({ error: 'Unauthorized' }, 401);
      if (url.endsWith('/api/auth/refresh')) return jsonResponse({ error: 'Unauthorized' }, 401);
      if (url.endsWith('/api/auth/status')) {
        return jsonResponse({
          registrationOpen: false,
          isInitialSetup: false,
          localLoginEnabled: true,
          ssoProviders: [
            { id: 'p1', slug: 'google', displayName: 'Google', preset: 'google' },
            { id: 'p2', slug: 'pocket', displayName: 'Pocket ID', preset: 'pocket_id' },
          ],
        });
      }
      return jsonResponse({});
    }) as unknown as typeof fetch;

    const { findByRole, getByText } = render(
      <AuthProvider>
        <AuthScreen />
      </AuthProvider>
    );

    // Decoded ?sso_error message displayed and query param cleaned while preserving ?keep=1
    expect(getByText('Your account is not in an authorized group for this server.')).toBeTruthy();
    await waitFor(() => {
      expect(window.location.search).toBe('?keep=1');
    });

    const googleBtn = await findByRole('button', { name: /Continue with Google/i });
    const pocketBtn = await findByRole('button', { name: /Continue with Pocket ID/i });
    expect(googleBtn).toBeTruthy();
    expect(pocketBtn).toBeTruthy();
    expect(getByText('or continue with password')).toBeTruthy();

    fireEvent.click(googleBtn);
    expect(assignedUrls).toHaveLength(1);
    expect(assignedUrls[0]).toContain('/api/auth/sso/google/start?client=web');
  });

  it('hides local login form when localLoginEnabled=false until Admin local sign-in is clicked, and reveals immediately with ?local=1', async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/auth/me')) return jsonResponse({ error: 'Unauthorized' }, 401);
      if (url.endsWith('/api/auth/refresh')) return jsonResponse({ error: 'Unauthorized' }, 401);
      if (url.endsWith('/api/auth/status')) {
        return jsonResponse({
          registrationOpen: false,
          isInitialSetup: false,
          localLoginEnabled: false,
          ssoProviders: [
            { id: 'p3', slug: 'authentik', displayName: 'Authentik', preset: 'authentik' },
          ],
        });
      }
      return jsonResponse({});
    }) as unknown as typeof fetch;

    // 1. Without ?local=1: password form hidden, Admin local sign-in toggle reveals it
    const first = render(
      <AuthProvider>
        <AuthScreen />
      </AuthProvider>
    );

    await first.findByRole('button', { name: /Continue with Authentik/i });
    expect(first.queryByLabelText('Username')).toBeNull();
    const breakGlassBtn = first.getByRole('button', { name: 'Admin local sign-in' });
    fireEvent.click(breakGlassBtn);
    expect(first.getByLabelText('Username')).toBeTruthy();
    expect(first.getByLabelText('Password')).toBeTruthy();
    first.unmount();

    // 2. With ?local=1: password form is immediately rendered even when localLoginEnabled=false
    window.history.replaceState(null, '', '/?local=1');
    const second = render(
      <AuthProvider>
        <AuthScreen />
      </AuthProvider>
    );

    await second.findByRole('button', { name: /Continue with Authentik/i });
    expect(second.getByLabelText('Username')).toBeTruthy();
    expect(second.getByLabelText('Password')).toBeTruthy();
  });
});

describe('OrganizeFilesPage integration', () => {
  let dom: DomTestEnvironment;
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    dom = setupDomEnvironment();
    localStorage.clear();
    clearAppQueryCache();
  });

  afterEach(async () => {
    globalThis.fetch = origFetch;
    await act(async () => {
      cleanup();
    });
    clearAppQueryCache();
    dom.cleanup();
  });

  it('fetches organize plan and triggers POST /api/organize/execute for selected books', async () => {
    const libraries = [makeLibrary('lib-org-1', 'Fantasy', 'folder-1', '/books')];
    const plan: OrganizePlan = {
      totalBooks: 3,
      willMoveCount: 2,
      unchangedCount: 1,
      conflictCount: 0,
      skippedCount: 0,
      totalTrackRenames: 0,
      items: [
        makeOrganizeItem('org-b1', 'The Final Empire', {
          libraryId: 'lib-org-1',
          targetLibraryId: 'lib-org-1',
        }),
        makeOrganizeItem('org-b2', 'The Well of Ascension', {
          libraryId: 'lib-org-1',
          targetLibraryId: 'lib-org-1',
          seriesIndex: '2',
        }),
        makeOrganizeItem('org-b3', 'Already Organized', {
          libraryId: 'lib-org-1',
          targetLibraryId: 'lib-org-1',
          status: 'unchanged',
          folderChanged: false,
        }),
      ],
    };
    const startedJob = makeBatchJob('organize', 'org-job-1');
    const previewPayloads: unknown[] = [];
    const executePayloads: unknown[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/organize/preview' && init?.method === 'POST') {
        previewPayloads.push(JSON.parse(String(init.body ?? '{}')));
        return jsonResponse(plan);
      }
      if (url === '/api/organize/execute' && init?.method === 'POST') {
        executePayloads.push(JSON.parse(String(init.body ?? '{}')));
        return jsonResponse(startedJob);
      }
      return jsonResponse({});
    }) as unknown as typeof fetch;

    const onStartedCalls: Array<{ job: BatchJob; wasSelection: boolean }> = [];

    const { findByText, getByLabelText, getByRole } = render(
      <MemoryRouter initialEntries={['/organize?scope=library&libraryId=lib-org-1']}>
        <PlayerProvider>
          <OrganizeFilesPage
            libraries={libraries}
            activeLibraryId="lib-org-1"
            onStarted={(job, wasSelection) => onStartedCalls.push({ job, wasSelection })}
          />
        </PlayerProvider>
      </MemoryRouter>
    );

    await findByText('The Final Empire');
    await findByText('The Well of Ascension');
    expect(previewPayloads).toHaveLength(1);
    expect((previewPayloads[0] as { scope: string; libraryId: string }).scope).toBe('library');
    expect((previewPayloads[0] as { scope: string; libraryId: string }).libraryId).toBe(
      'lib-org-1'
    );

    // Uncheck the second book so execute sends selectedBookIds: ['org-b1']
    fireEvent.click(getByLabelText('Select The Well of Ascension'));
    const executeBtn = getByRole('button', { name: /Organize 1/i });
    fireEvent.click(executeBtn);

    await waitFor(() => {
      expect(executePayloads).toHaveLength(1);
    });
    expect(executePayloads[0]).toMatchObject({
      scope: 'library',
      libraryId: 'lib-org-1',
      selectedBookIds: ['org-b1'],
    });
    expect(onStartedCalls).toEqual([{ job: startedJob, wasSelection: false }]);
  });

  it('renders conflict state with shared blocker banner and disables execute when nothing is movable', async () => {
    const libraries = [makeLibrary('lib-org-conflict', 'Sci-Fi', 'folder-2', '/scifi')];
    const blocker = {
      id: 'blocker-1',
      title: 'Root Omnibus',
      relativePath: 'Brandon Sanderson',
      relation: 'ancestor' as const,
    };
    const conflictPlan: OrganizePlan = {
      totalBooks: 2,
      willMoveCount: 0,
      unchangedCount: 0,
      conflictCount: 2,
      skippedCount: 0,
      totalTrackRenames: 0,
      items: [
        makeOrganizeItem('c1', 'Book Alpha', {
          libraryId: 'lib-org-conflict',
          targetLibraryId: 'lib-org-conflict',
          status: 'conflict',
          reason: 'Target path overlaps existing folder',
          conflictBook: blocker,
        }),
        makeOrganizeItem('c2', 'Book Beta', {
          libraryId: 'lib-org-conflict',
          targetLibraryId: 'lib-org-conflict',
          status: 'conflict',
          reason: 'Target path overlaps existing folder',
          conflictBook: blocker,
        }),
      ],
    };

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/organize/preview') return jsonResponse(conflictPlan);
      return jsonResponse({});
    }) as unknown as typeof fetch;

    const { findByText, getByRole } = render(
      <MemoryRouter initialEntries={['/organize?scope=library&libraryId=lib-org-conflict']}>
        <PlayerProvider>
          <OrganizeFilesPage
            libraries={libraries}
            activeLibraryId="lib-org-conflict"
            onStarted={() => {}}
          />
        </PlayerProvider>
      </MemoryRouter>
    );

    await findByText(/2 books are blocked by/i);
    await findByText('Book Alpha');
    await findByText('Book Beta');
    const conflictsTab = getByRole('tab', { name: /Conflicts/i });
    expect(conflictsTab.getAttribute('aria-selected')).toBe('true');

    const disabledExecuteBtn = getByRole('button', {
      name: /Nothing to Organize/i,
    }) as HTMLButtonElement;
    expect(disabledExecuteBtn.disabled).toBe(true);
  });

  it('loads series organize preview under React StrictMode without abort-poisoning the shared query', async () => {
    const libraries = [makeLibrary('lib-fantasy', 'fantasy', 'folder-f1', '/audiobooks/fantasy')];
    const seriesPlan: OrganizePlan = {
      totalBooks: 3,
      willMoveCount: 3,
      unchangedCount: 0,
      conflictCount: 0,
      skippedCount: 0,
      totalTrackRenames: 0,
      items: [
        makeOrganizeItem('cos-1', 'Talon of the Silver Hawk', {
          libraryId: 'lib-fantasy',
          targetLibraryId: 'lib-fantasy',
          author: 'Raymond E. Feist',
          series: 'Conclave of Shadows',
          seriesIndex: '1',
        }),
        makeOrganizeItem('cos-2', 'King of Foxes', {
          libraryId: 'lib-fantasy',
          targetLibraryId: 'lib-fantasy',
          author: 'Raymond E. Feist',
          series: 'Conclave of Shadows',
          seriesIndex: '2',
        }),
        makeOrganizeItem('cos-3', "Exile's Return", {
          libraryId: 'lib-fantasy',
          targetLibraryId: 'lib-fantasy',
          author: 'Raymond E. Feist',
          series: 'Conclave of Shadows',
          seriesIndex: '3',
        }),
      ],
    };

    let previewCalls = 0;
    let resolvePreview!: (res: Response) => void;

    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/organize/preview' && init?.method === 'POST') {
        previewCalls += 1;
        return new Promise<Response>((resolve, reject) => {
          const onAbort = () => {
            reject(new DOMException('The operation was aborted.', 'AbortError'));
          };
          if (init?.signal?.aborted) {
            onAbort();
            return;
          }
          init?.signal?.addEventListener('abort', onAbort, { once: true });
          resolvePreview = (response) => {
            init?.signal?.removeEventListener('abort', onAbort);
            resolve(response);
          };
        });
      }
      return Promise.resolve(jsonResponse({}));
    }) as unknown as typeof fetch;

    const { findByText, getByRole } = render(
      <StrictMode>
        <MemoryRouter
          initialEntries={['/organize?scope=series&seriesId=series-conclave&libraryId=lib-fantasy']}
        >
          <PlayerProvider>
            <OrganizeFilesPage
              libraries={libraries}
              activeLibraryId="lib-fantasy"
              onStarted={() => {}}
            />
          </PlayerProvider>
        </MemoryRouter>
      </StrictMode>
    );

    await waitFor(() => {
      expect(previewCalls).toBe(1);
    });

    await act(async () => {
      resolvePreview(jsonResponse(seriesPlan));
    });

    await findByText('Series: Conclave of Shadows');
    await findByText('Talon of the Silver Hawk');
    await findByText('King of Foxes');
    await findByText("Exile's Return");

    const organizeBtn = getByRole('button', { name: /Organize 3/i }) as HTMLButtonElement;
    expect(organizeBtn.disabled).toBe(false);
    expect(previewCalls).toBe(1);
  });
});

describe('InboxPage grouping switch, split action, and import/delete submission', () => {
  let dom: DomTestEnvironment;
  const origFetch = globalThis.fetch;

  const LIBRARIES: LibrarySummary[] = [
    makeLibrary('lib-1', 'Fantasy', 'folder-1', '/audiobooks/fantasy', 0),
    makeLibrary('lib-2', 'Sci-Fi', 'folder-2', '/audiobooks/scifi', 1),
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

  beforeEach(() => {
    dom = setupDomEnvironment();
    localStorage.clear();
    clearInboxViewCache();
  });

  afterEach(async () => {
    globalThis.fetch = origFetch;
    clearInboxViewCache();
    await act(async () => {
      cleanup();
    });
    dom.cleanup();
  });

  it('switches between series and folder grouping modes and submits import and delete jobs', async () => {
    const book1 = makeStagedItem('item-1', 'The Final Empire', {
      series: 'Mistborn',
      seriesIndex: '1',
      sourceRelativePath: 'Fantasy/Mistborn/01 - The Final Empire.m4b',
    });
    const book2 = makeStagedItem('item-2', 'The Well of Ascension', {
      series: 'Mistborn',
      seriesIndex: '2',
      sourceRelativePath: 'Fantasy/Mistborn/02 - The Well of Ascension.m4b',
    });

    const importPayloads: unknown[] = [];
    const deletePayloads: unknown[] = [];
    const importJob = makeBatchJob('import', 'import-job-1');
    const deleteJob = makeBatchJob('inbox_delete', 'delete-job-1');
    const startedJobs: BatchJob[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.includes('/api/inbox/config')) return jsonResponse(INBOX_CONFIG);
      if (url.includes('/api/inbox/history'))
        return jsonResponse({ entries: [], total: 0, limit: 20, offset: 0 });
      if (url.includes('/api/inbox/scan/result')) {
        return jsonResponse({
          scannedAt: '2026-01-01T00:00:00.000Z',
          inboxPath: '/inbox',
          items: [book1, book2],
        });
      }
      if (url.includes('/api/inbox/import') && method === 'POST') {
        importPayloads.push(JSON.parse(String(init?.body ?? '{}')));
        return jsonResponse(importJob);
      }
      if (url.includes('/api/inbox/delete/start') && method === 'POST') {
        deletePayloads.push(JSON.parse(String(init?.body ?? '{}')));
        return jsonResponse(deleteJob);
      }
      return jsonResponse({});
    }) as unknown as typeof fetch;

    const { findByText, getByLabelText, getByRole, getAllByRole } = render(
      <MemoryRouter>
        <PlayerProvider>
          <InboxPage
            libraries={LIBRARIES}
            batchJobs={[]}
            onBatchJobStarted={(job) => startedJobs.push(job)}
          />
        </PlayerProvider>
      </MemoryRouter>
    );

    // Default grouping (author_series) renders the Mistborn series group header
    await findByText('The Final Empire');
    expect(getByLabelText('Select all books in series Mistborn')).toBeTruthy();

    // Switch to Folder grouping
    fireEvent.click(getByLabelText(/^Inbox grouping mode/));
    fireEvent.click(getByRole('option', { name: 'Group: Folder' }));
    await findByText('Fantasy/Mistborn');
    expect(localStorage.getItem('audiobook_inbox_group_mode')).toBe('folder');

    // Submit Import Selected (2) via confirmation modal
    fireEvent.click(getByRole('button', { name: /Import Selected \(2\)/i }));
    await findByText('Import 2 Books?');
    fireEvent.click(getByRole('button', { name: /^Import 2 Books$/i }));
    await waitFor(() => {
      expect(importPayloads).toHaveLength(1);
    });
    expect(importPayloads[0]).toMatchObject({
      analyzeLoudness: true,
    });
    expect((importPayloads[0] as Record<string, unknown>).writeSidecar).toBeUndefined();
    expect((importPayloads[0] as { items: InboxStagedItem[] }).items.map((i) => i.id)).toEqual([
      'item-1',
      'item-2',
    ]);
    expect(startedJobs).toContainEqual(importJob);

    // Open Delete Selected modal, pick permanent delete, and submit
    const deleteBtns = getAllByRole('button', { name: /Delete Selected/i });
    fireEvent.click(deleteBtns[0]!);
    await findByText('Delete 2 Books from Inbox?');
    fireEvent.click(getByRole('radio', { name: /Delete Permanently/i }));
    fireEvent.click(getByRole('button', { name: /Delete 2 Permanently/i }));

    await waitFor(() => {
      expect(deletePayloads).toHaveLength(1);
    });
    expect(deletePayloads[0]).toMatchObject({
      mode: 'permanent',
    });
    expect(
      (deletePayloads[0] as { items: Array<{ sourceRelativePath: string }> }).items.map(
        (i) => i.sourceRelativePath
      )
    ).toEqual([
      'Fantasy/Mistborn/01 - The Final Empire.m4b',
      'Fantasy/Mistborn/02 - The Well of Ascension.m4b',
    ]);
    expect(startedJobs).toContainEqual(deleteJob);
  });

  it('calls POST /api/inbox/split when splitting a multi-book folder anomaly and updates staged items', async () => {
    const combinedItem = makeStagedItem('combined-1', 'Two Books Folder', {
      sourceKind: 'folder',
      sourceRelativePath: 'Mixed/Two Books',
      series: null,
      seriesIndex: null,
      trackCount: 2,
      folderAnomaly: {
        kind: 'multiple_books',
        message: 'This folder appears to contain 2 separate audiobooks.',
        trackCount: 2,
      },
      tracks: [
        {
          filename: 'Book One.m4b',
          sourceRelativePath: 'Mixed/Two Books/Book One.m4b',
          targetFilename: 'Book One.m4b',
          title: 'Book One',
          discNumber: null,
          trackNumber: 1,
          durationSec: 3600,
          sizeBytes: 1024,
        },
        {
          filename: 'Book Two.m4b',
          sourceRelativePath: 'Mixed/Two Books/Book Two.m4b',
          targetFilename: 'Book Two.m4b',
          title: 'Book Two',
          discNumber: null,
          trackNumber: 2,
          durationSec: 3600,
          sizeBytes: 1024,
        },
      ],
    });
    const splitItems = [
      makeStagedItem('split-1', 'Split Book One', {
        sourceRelativePath: 'Mixed/Two Books/Book One.m4b',
        series: null,
      }),
      makeStagedItem('split-2', 'Split Book Two', {
        sourceRelativePath: 'Mixed/Two Books/Book Two.m4b',
        series: null,
      }),
    ];

    const splitPayloads: unknown[] = [];
    const startedJobs: BatchJob[] = [];
    let scanResultItems = [combinedItem];
    const splitJobRunning: BatchJob = {
      jobId: 'split-job-1',
      kind: 'inbox_split',
      status: 'running',
      totalBooks: 2,
      completedBooks: 0,
      succeededCount: 0,
      skippedCount: 0,
      failedCount: 0,
      currentBookId: null,
      currentBookTitle: null,
      percent: 0,
      startedAt: '2026-01-01T00:00:01.000Z',
      finishedAt: null,
      results: [],
      error: null,
    };

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.includes('/api/inbox/config')) return jsonResponse(INBOX_CONFIG);
      if (url.includes('/api/inbox/history'))
        return jsonResponse({ entries: [], total: 0, limit: 20, offset: 0 });
      if (url.includes('/api/inbox/scan/result')) {
        return jsonResponse({
          scannedAt: '2026-01-01T00:00:00.000Z',
          inboxPath: '/inbox',
          items: scanResultItems,
        });
      }
      if (url === '/api/inbox/split/start' && method === 'POST') {
        splitPayloads.push(JSON.parse(String(init?.body ?? '{}')));
        scanResultItems = splitItems;
        return jsonResponse(splitJobRunning, 202);
      }
      return jsonResponse({});
    }) as unknown as typeof fetch;

    const { findByText, getByRole, queryByText, rerender } = render(
      <MemoryRouter>
        <PlayerProvider>
          <InboxPage
            libraries={LIBRARIES}
            batchJobs={[]}
            onBatchJobStarted={(job) => startedJobs.push(job)}
          />
        </PlayerProvider>
      </MemoryRouter>
    );

    await findByText('Two Books Folder');
    fireEvent.click(getByRole('button', { name: /Split into 2 books/i }));

    await waitFor(() => {
      expect(startedJobs).toHaveLength(1);
    });
    expect(splitPayloads).toEqual([
      {
        sourceRelativePath: 'Mixed/Two Books',
        trackRelativePaths: ['Mixed/Two Books/Book One.m4b', 'Mixed/Two Books/Book Two.m4b'],
        region: 'us',
        autoQuickMatch: true,
      },
    ]);

    rerender(
      <MemoryRouter>
        <PlayerProvider>
          <InboxPage
            libraries={LIBRARIES}
            batchJobs={[
              {
                ...splitJobRunning,
                status: 'completed',
                completedBooks: 2,
                succeededCount: 2,
                percent: 100,
                finishedAt: '2026-01-01T00:00:05.000Z',
              },
            ]}
            onBatchJobStarted={(job) => startedJobs.push(job)}
          />
        </PlayerProvider>
      </MemoryRouter>
    );

    await findByText('Split Book One');
    await findByText('Split Book Two');
    expect(queryByText('Two Books Folder')).toBeNull();
  });
});
