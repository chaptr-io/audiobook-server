import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { Dialog } from '@base-ui/react/dialog';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { StrictMode, useRef, useState } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { toast } from 'sonner';
import { AppErrorBoundary } from '../src/components/AppErrorBoundary';
import { RecycleBinSection } from '../src/components/admin/RecycleBinSection';
import { CustomizeHomeModal } from '../src/components/home/CustomizeHomeModal';
import { HeaderTasksButton } from '../src/components/layout/HeaderTasksButton';
import { MissingBookSearchLinksMenu } from '../src/components/library/MissingBookSearchLinksMenu';
import { NarratorDetailView } from '../src/components/library/NarratorsViews';
import { AppearanceSyncPanel } from '../src/components/settings/AppearanceSyncPanel';
import { AppToaster } from '../src/components/ui/AppToaster';
import { Modal } from '../src/components/ui/Modal';
import { AuthProvider, useAuth } from '../src/context/AuthContext';
import { DownloadsProvider, useDownloads, useIsOnline } from '../src/context/DownloadsContext';
import { PlayerProvider, usePlayerActions, usePlayerShallow } from '../src/context/PlayerContext';
import { DEFAULT_PREFS, writeStoredPreferences } from '../src/context/player/preferences';
import { useTaskSonnerNotifications } from '../src/hooks/useTaskSonnerNotifications';
import { ApiError, api } from '../src/lib/api';
import { authApi } from '../src/lib/api/auth';
import { booksApi } from '../src/lib/api/books';
import { reconcileNativeSyncStatuses } from '../src/lib/download-sync';
import { clearAppQueryCache, createAppQueryClient } from '../src/lib/query-client';
import { queryKeys } from '../src/lib/query-keys';
import { DEFAULT_THEME_STYLE } from '../src/lib/theme-style';
import type { ToastTraySummary } from '../src/lib/toast-stack';
import {
  useContainerWidth,
  useScrollVirtualizer,
  useWindowVirtualizer,
} from '../src/lib/useWindowVirtualizer';
import { LibrariesPage } from '../src/pages/LibrariesPage';
import { OrganizeFilesPage } from '../src/pages/OrganizeFilesPage';
import { StatsPage } from '../src/pages/StatsPage';
import {
  type DownloadEntry,
  resetDownloadsStore,
  updateDownloadsItemsMap,
  updateDownloadsSyncStatusMap,
  useDownloadsStore,
} from '../src/stores/downloads-store';
import { resetPlayerStores, usePlayerStore } from '../src/stores/player-store';
import type {
  BatchJob,
  BookDetail,
  LibrarySummary,
  NarratorDetail,
  OrganizePlan,
  User,
} from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

const USER_A: User = {
  id: 'user-a',
  username: 'alice',
  role: 'admin',
  isActive: true,
  createdAt: '2026-01-01T00:00:00Z',
  permissions: {
    allowedLibraryIds: [],
    canAccessAllLibraries: true,
    canAccessExplicit: true,
    canDownload: true,
  },
};

const USER_B: User = {
  id: 'user-b',
  username: 'bob',
  role: 'user',
  isActive: true,
  createdAt: '2026-01-01T00:00:00Z',
  permissions: {
    allowedLibraryIds: ['lib-2'],
    canAccessAllLibraries: false,
    canAccessExplicit: true,
    canDownload: true,
  },
};

function makeDownloadEntry(id: string, overrides: Partial<DownloadEntry> = {}): DownloadEntry {
  return {
    bookId: id,
    title: `Book ${id}`,
    author: 'Author One',
    coverUrl: null,
    durationSec: 3600,
    status: 'downloaded',
    bytesDownloaded: 1000,
    totalBytes: 1000,
    error: null,
    downloadedAt: '2026-01-01T00:00:00Z',
    progress: null,
    ...overrides,
  };
}

describe('Recent React library migration regressions', () => {
  let dom: DomTestEnvironment;
  const spies: Array<{ mockRestore: () => void }> = [];
  let originalFetch: typeof globalThis.fetch;

  beforeEach(() => {
    dom = setupDomEnvironment();
    originalFetch = globalThis.fetch;
    localStorage.clear();
    clearAppQueryCache();
    resetDownloadsStore();
    resetPlayerStores();
  });

  afterEach(async () => {
    for (const spy of spies.splice(0)) {
      spy.mockRestore();
    }
    globalThis.fetch = originalFetch;
    await act(async () => {
      cleanup();
    });
    clearAppQueryCache();
    resetDownloadsStore();
    resetPlayerStores();
    dom.cleanup();
  });

  // -------------------------------------------------------------------------
  // Phase 1: Zustand & Auth
  // -------------------------------------------------------------------------

  it('RecycleBinSection renders without infinite update loop when a book is loaded in PlayerStore', async () => {
    spies.push(
      spyOn(api, 'listRecycleBin').mockResolvedValue({
        items: [],
        total: 0,
        totalSizeBytes: 0,
        retentionDays: 30,
      })
    );

    usePlayerStore.setState({
      mounted: true,
      book: { id: 'book-active-1', title: 'Loaded Book' } as unknown as BookDetail,
      isPlaying: false,
    });

    const { findByText } = render(
      <MemoryRouter>
        <RecycleBinSection libraries={[]} onLibraryChanged={() => {}} />
      </MemoryRouter>
    );

    await findByText(/Recycle Bin is empty/i);
  });

  it('logout() and cross-user hydrate() do not crash mounted DownloadsProvider/PlayerProvider to AppErrorBoundary', async () => {
    localStorage.setItem(
      'audiobook_cached_auth_v1',
      JSON.stringify({ user: USER_A, sessionId: 'sess-a' })
    );
    localStorage.setItem('audiobook_offline_owner_v1', USER_A.id);

    let meUser: User = USER_A;
    spies.push(
      spyOn(authApi, 'me').mockImplementation(async () => ({
        user: meUser,
        sessionId: `sess-${meUser.id}`,
      })),
      spyOn(authApi, 'logout').mockResolvedValue({ ok: true })
    );

    let latestLogout: (() => Promise<void>) | null = null;
    function AuthedConsumer() {
      const { user, logout } = useAuth();
      latestLogout = logout;
      if (!user) return <div data-testid="screen">signed-out</div>;
      return (
        <DownloadsProvider>
          <PlayerProvider>
            <AuthedInner username={user.username} />
          </PlayerProvider>
        </DownloadsProvider>
      );
    }

    function AuthedInner({ username }: { username: string }) {
      const actions = usePlayerActions();
      const downloads = useDownloads();
      return (
        <div data-testid="screen">
          {username}:{typeof actions.playBook}:{downloads.downloadedCount}
        </div>
      );
    }

    const { getByTestId, queryByText } = render(
      <AppErrorBoundary>
        <AuthProvider>
          <AuthedConsumer />
        </AuthProvider>
      </AppErrorBoundary>
    );

    await waitFor(() => {
      expect(getByTestId('screen').textContent).toBe('alice:function:0');
    });

    // Logout must transition cleanly to signed-out without tripping AppErrorBoundary
    await act(async () => {
      await latestLogout?.();
    });
    expect(getByTestId('screen').textContent).toBe('signed-out');
    expect(queryByText(/Something went wrong/i)).toBeNull();

    // Cross-user hydrate: cached User A mounted while /api/auth/me resolves as User B
    await act(async () => {
      cleanup();
    });
    localStorage.setItem(
      'audiobook_cached_auth_v1',
      JSON.stringify({ user: USER_A, sessionId: 'sess-a' })
    );
    localStorage.setItem('audiobook_offline_owner_v1', USER_A.id);
    meUser = USER_B;

    const second = render(
      <AppErrorBoundary>
        <AuthProvider>
          <AuthedConsumer />
        </AuthProvider>
      </AppErrorBoundary>
    );

    await waitFor(() => {
      expect(second.getByTestId('screen').textContent).toBe('bob:function:0');
    });
    expect(second.queryByText(/Something went wrong/i)).toBeNull();
  });

  it('buildDerivedDownloadsState preserves refreshed metadata fields when syncStatus is set', () => {
    updateDownloadsItemsMap({
      'b-1': makeDownloadEntry('b-1', { title: 'Old Title', author: 'Old Author' }),
    });
    updateDownloadsSyncStatusMap({ 'b-1': 'current' });
    expect(useDownloadsStore.getState().mergedItemsMap['b-1']?.title).toBe('Old Title');

    updateDownloadsItemsMap({
      'b-1': makeDownloadEntry('b-1', {
        title: 'New Corrected Title',
        author: 'New Author',
        coverUrl: '/covers/new.jpg',
        durationSec: 7200,
        series: 'Updated Series',
        seriesIndex: '2',
      }),
    });

    const merged = useDownloadsStore.getState().mergedItemsMap['b-1'];
    expect(merged?.title).toBe('New Corrected Title');
    expect(merged?.author).toBe('New Author');
    expect(merged?.coverUrl).toBe('/covers/new.jpg');
    expect(merged?.durationSec).toBe(7200);
    expect(merged?.series).toBe('Updated Series');
    expect(merged?.seriesIndex).toBe('2');
    expect(merged?.syncStatus).toBe('current');
  });

  it('DownloadsProvider preserves navigator.onLine=false under StrictMode and ignores unmounted checkDownloadUpdates', async () => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });

    let latestOnline = true;
    function OnlineProbe() {
      latestOnline = useIsOnline();
      return <div>{String(latestOnline)}</div>;
    }

    const { unmount } = render(
      <StrictMode>
        <DownloadsProvider>
          <OnlineProbe />
        </DownloadsProvider>
      </StrictMode>
    );

    await waitFor(() => {
      expect(latestOnline).toBe(false);
      expect(useDownloadsStore.getState().isOnline).toBe(false);
    });

    // Unmount and verify late checkDownloadUpdates resolution does not pollute reset store
    let resolveCheck!: (val: { items: Record<string, { status: 'missing' }> }) => void;
    spies.push(
      spyOn(booksApi, 'checkDownloads').mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveCheck = resolve as unknown as typeof resolveCheck;
          })
      )
    );
    updateDownloadsItemsMap({ 'user-a-book': makeDownloadEntry('user-a-book') });
    const checkPromise = useDownloadsStore.getState().checkDownloadUpdates({ force: true });
    unmount();

    resolveCheck({ items: { 'user-a-book': { status: 'missing' } } });
    await checkPromise;
    expect(useDownloadsStore.getState().syncStatusMap).toEqual({});
  });

  // -------------------------------------------------------------------------
  // Phase 2: Base UI, Modals & Sonner
  // -------------------------------------------------------------------------

  it('Modal routes viewportClassName to Dialog.Viewport and backdropClassName to Dialog.Backdrop', () => {
    render(
      <Modal
        onClose={() => {}}
        ariaLabel="Test modal"
        backdropClassName="custom-backdrop-cls"
        viewportClassName="custom-viewport-cls"
      >
        <div>Body</div>
      </Modal>
    );

    const viewport = document.querySelector('.ui-modal-dialog');
    expect(viewport?.className).toContain('custom-viewport-cls');
    expect(viewport?.className).not.toContain('custom-backdrop-cls');
    const backdrop = document.querySelector('.custom-backdrop-cls');
    expect(backdrop).not.toBeNull();
    expect(backdrop).not.toBe(viewport);
  });

  it('HeaderTasksButton attaches swipe-up dismiss listeners after Popover.Portal mounts', async () => {
    let dismissed = false;
    const summary: ToastTraySummary = {
      totalCount: 1,
      activeCount: 0,
      runningCount: 0,
      queuedCount: 0,
      pausedCount: 0,
      finishedCount: 1,
      unreadFinishedCount: 1,
      badgeCount: 1,
      errorCount: 0,
      aggregatePercent: null,
      hasAny: true,
    };
    const { rerender } = render(
      <HeaderTasksButton
        summary={summary}
        open={false}
        onToggle={() => {}}
        onClose={() => {
          dismissed = true;
        }}
      >
        <div>Task Body</div>
      </HeaderTasksButton>
    );

    rerender(
      <HeaderTasksButton
        summary={summary}
        open={true}
        onToggle={() => {}}
        onClose={() => {
          dismissed = true;
        }}
      >
        <div>Task Body</div>
      </HeaderTasksButton>
    );

    const popup = await waitFor(() => {
      const el = document.querySelector<HTMLElement>(
        '[role="region"][aria-label="Background tasks"]'
      );
      expect(el).not.toBeNull();
      return el!;
    });
    const handle = popup.querySelector<HTMLElement>('[data-swipe-dismiss-handle]')!;

    const makeTouchEvent = (type: string, clientY: number) => {
      const ev = new window.Event(type, {
        bubbles: true,
        cancelable: true,
      }) as unknown as TouchEvent;
      Object.defineProperty(ev, 'touches', {
        value: type === 'touchend' ? [] : [{ clientX: 100, clientY }],
      });
      return ev;
    };

    fireEvent(handle, makeTouchEvent('touchstart', 300));
    fireEvent(handle, makeTouchEvent('touchmove', 280));
    fireEvent(handle, makeTouchEvent('touchmove', 160));
    fireEvent(handle, makeTouchEvent('touchend', 160));

    await waitFor(
      () => {
        expect(dismissed).toBe(true);
      },
      { timeout: 600 }
    );
  });

  it('AppearanceSyncPanel allows clicking the active mode card to clear pendingMode and syncs aria-checked', async () => {
    const { getByRole, queryByText } = render(
      <AppearanceSyncPanel
        mode="local"
        theme="warm-stone"
        themeStyle={DEFAULT_THEME_STYLE}
        customThemes={[]}
        remotePreferencesSnapshot={
          {
            theme: 'oled-black',
            themeStyle: DEFAULT_THEME_STYLE,
            androidTheme: null,
            androidThemeStyle: null,
          } as unknown as Parameters<typeof AppearanceSyncPanel>[0]['remotePreferencesSnapshot']
        }
        onSetMode={() => {}}
      />
    );

    fireEvent.click(getByRole('button', { name: /Appearance Sync/i }));
    const allRadio = getByRole('radio', { name: /All devices/i });
    const localRadio = getByRole('radio', { name: /This device only/i });

    fireEvent.click(allRadio);
    expect(queryByText(/Which would you like to keep/i)).not.toBeNull();
    expect(allRadio.getAttribute('aria-checked')).toBe('true');
    expect(localRadio.getAttribute('aria-checked')).toBe('false');

    // Clicking the currently saved mode must dismiss the conflict prompt
    fireEvent.click(localRadio);
    expect(queryByText(/Which would you like to keep/i)).toBeNull();
    expect(localRadio.getAttribute('aria-checked')).toBe('true');
  });

  it('MissingBookSearchLinksMenu ArrowDown focuses the first item instead of skipping it', async () => {
    const { getByRole } = render(
      <MemoryRouter>
        <MissingBookSearchLinksMenu
          item={{
            key: 'missing-1',
            sequence: '1',
            sequenceSort: 1,
            title: 'Test Book',
            authorLabel: 'Test Author',
            coverUrl: null,
            publishedDate: null,
            publishedYear: null,
            durationSec: null,
            audibleUrl: 'https://www.audible.com/pd/B001234567',
            audibleTld: 'com',
            asin: 'B001234567',
            source: 'audible',
            isUpcoming: false,
            customSearchLinks: [],
          }}
          ariaTargetLabel="Test Book"
        />
      </MemoryRouter>
    );

    const trigger = getByRole('button', { name: /Search links for Test Book/i });
    fireEvent.click(trigger);

    const items = await waitFor(() => {
      const list = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]'));
      expect(list.length).toBeGreaterThanOrEqual(2);
      return list;
    });

    const popup = document.querySelector<HTMLElement>('[role="menu"]')!;
    popup.focus();
    fireEvent.keyDown(popup, { key: 'ArrowDown' });

    await waitFor(() => {
      const firstHighlighted =
        items[0] === document.activeElement || items[0]?.hasAttribute('data-highlighted');
      expect(firstHighlighted).toBe(true);
    });
  });

  it('AppToaster portals to document.body and useTaskSonnerNotifications suppresses initial hydration and dismisses on tray open', async () => {
    const customSpy = spyOn(toast, 'custom').mockImplementation(() => 'toast-1');
    const dismissSpy = spyOn(toast, 'dismiss').mockImplementation(() => '');
    spies.push(customSpy, dismissSpy);

    const activeJob: BatchJob = {
      jobId: 'job-running-1',
      kind: 'quick_match',
      status: 'running',
      totalBooks: 2,
      processedBooks: 0,
      succeededCount: 0,
      failedCount: 0,
      skippedCount: 0,
      startedAt: '2026-12-26T00:00:00Z',
    } as unknown as BatchJob;

    function SonnerHarness({
      jobs,
      hydrated,
      tasksTrayOpen,
      userId,
    }: {
      jobs: BatchJob[];
      hydrated: boolean;
      tasksTrayOpen: boolean;
      userId: string;
    }) {
      useTaskSonnerNotifications({
        userId,
        jobs,
        scans: [],
        embeds: [],
        downloadSummary: null,
        uploadSummary: null,
        tasksTrayOpen,
        hydrated,
        onOpenTask: () => {},
      });
      return (
        <div id="fake-root" style={{ isolation: 'isolate' }}>
          <AppToaster />
        </div>
      );
    }

    const { rerender } = render(
      <SonnerHarness jobs={[]} hydrated={false} tasksTrayOpen={false} userId="user-a" />
    );

    // AppToaster must be portaled directly under document.body, NOT inside #fake-root
    const fakeRoot = document.getElementById('fake-root')!;
    expect(fakeRoot.querySelector('section[aria-label*="Notifications"]')).toBeNull();
    expect(document.body.querySelector('section[aria-label*="Notifications"]')).not.toBeNull();

    // Hydrating an already-running job before hydrated=true completes must NOT emit a "started" toast
    rerender(
      <SonnerHarness jobs={[activeJob]} hydrated={true} tasksTrayOpen={false} userId="user-a" />
    );
    expect(customSpy).toHaveBeenCalledTimes(0);

    // A genuinely new job starting AFTER hydration DOES emit a toast
    const newJob = { ...activeJob, jobId: 'job-running-2' };
    rerender(
      <SonnerHarness
        jobs={[activeJob, newJob]}
        hydrated={true}
        tasksTrayOpen={false}
        userId="user-a"
      />
    );
    expect(customSpy).toHaveBeenCalledTimes(1);

    // Opening the Tasks tray dismisses active Sonner toasts
    rerender(
      <SonnerHarness
        jobs={[activeJob, newJob]}
        hydrated={true}
        tasksTrayOpen={true}
        userId="user-a"
      />
    );
    expect(dismissSpy).toHaveBeenCalled();
  });

  // -------------------------------------------------------------------------
  // Phase 3: TanStack Query
  // -------------------------------------------------------------------------

  it('NarratorDetailView preserves inline rename input across background refetches', async () => {
    const queryClient = createAppQueryClient();
    const initialDetail: NarratorDetail = {
      id: 'narr-1',
      name: 'Original Narrator',
      bookCount: 1,
      books: [],
    } as unknown as NarratorDetail;

    spies.push(
      spyOn(authApi, 'me').mockResolvedValue({ user: USER_A, sessionId: 'sess-a' }),
      spyOn(api, 'getNarrator').mockResolvedValue(initialDetail),
      spyOn(api, 'getUnmonitoredMissingBooks').mockResolvedValue({ items: [], keys: [] })
    );

    const { findByRole, getByDisplayValue } = render(
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <DownloadsProvider>
            <PlayerProvider>
              <MemoryRouter initialEntries={['/library/lib-1/narrators/narr-1']}>
                <Routes>
                  <Route
                    path="/library/:libraryId/narrators/:id"
                    element={
                      <NarratorDetailView
                        libraryId="lib-1"
                        coverVersions={{}}
                        refreshKey={0}
                        activeBookId={null}
                        isPlaying={false}
                        onQuickPlay={() => {}}
                        onEntityUpdated={() => {}}
                      />
                    }
                  />
                </Routes>
              </MemoryRouter>
            </PlayerProvider>
          </DownloadsProvider>
        </AuthProvider>
      </QueryClientProvider>
    );

    fireEvent.click(await findByRole('button', { name: /Manage/i }));
    fireEvent.click(await findByRole('menuitem', { name: /Rename Narrator/i }));
    const input = getByDisplayValue('Original Narrator');
    fireEvent.change(input, { target: { value: 'Unsaved Edit Name' } });

    // Simulate a background refetch updating cached narrator detail
    act(() => {
      queryClient.setQueryData(queryKeys.narrators.detail('narr-1', 'lib-1'), {
        ...initialDetail,
        bookCount: 2,
      });
    });

    expect((getByDisplayValue('Unsaved Edit Name') as HTMLInputElement).value).toBe(
      'Unsaved Edit Name'
    );
    queryClient.clear();
  });

  it('StatsPage refresh does not issue duplicate overlapping overview requests', async () => {
    const queryClient = createAppQueryClient();
    const overviewSpy = spyOn(api, 'getMyStats').mockResolvedValue({
      availableYears: [2026],
      avgPlaybackRate: 1,
      bestDayAllTimeSec: 0,
      bestDaySec: 0,
      booksFinishedThisYear: 0,
      dailyAverageSec: 0,
      daysInARow: 0,
      daysListened: 0,
      daysListenedLastYear: 0,
      effectiveBookListeningSec: 0,
      finishedCreditSec: 0,
      heatmapDays: [],
      heatmapEndDate: '2026-12-26',
      heatmapStartDate: '2026-01-01',
      itemsFinished: 0,
      last7Days: [],
      libraryId: null,
      longestStreakDays: 0,
      range: '30d',
      rangeBestDaySec: 0,
      rangeBooksFinished: 0,
      rangeCreditedSec: 0,
      rangeDailyAverageSec: 0,
      rangeDaysListened: 0,
      rangeListeningSec: 0,
      rangeTrackedSec: 0,
      recentSessions: [],
      timeOfDayBreakdown: [],
      timeZone: 'UTC',
      todayListeningSec: 0,
      totalListeningSec: 0,
      trackedListeningSec: 0,
      trendGranularity: 'daily',
      trendPoints: [],
      weekdayBreakdown: [],
      weekListeningSec: 0,
    });
    spies.push(
      spyOn(authApi, 'me').mockResolvedValue({ user: USER_A, sessionId: 'sess-a' }),
      overviewSpy,
      spyOn(api, 'getPreferences').mockResolvedValue({
        dailyGoalMinutes: 30,
        annualBooksGoal: 24,
      } as unknown as Awaited<ReturnType<typeof api.getPreferences>>)
    );

    const { findByRole } = render(
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <MemoryRouter initialEntries={['/stats']}>
            <StatsPage libraries={[]} />
          </MemoryRouter>
        </AuthProvider>
      </QueryClientProvider>
    );

    await waitFor(() => {
      expect(overviewSpy).toHaveBeenCalledTimes(1);
    });

    const refreshBtn = await findByRole('button', { name: /Refresh/i });
    fireEvent.click(refreshBtn);

    await waitFor(() => {
      expect(overviewSpy).toHaveBeenCalledTimes(2);
    });
    // Must not fire a 3rd duplicate request
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(overviewSpy).toHaveBeenCalledTimes(2);
    queryClient.clear();
  });

  it('OrganizeFilesPage forced reload cancels an in-flight preview instead of joining a stale promise', async () => {
    const queryClient = createAppQueryClient();
    const resolvers: Array<{
      resolve: (val: OrganizePlan) => void;
      signal?: AbortSignal;
    }> = [];
    const makePlan = (label: string): OrganizePlan =>
      ({
        totalBooks: 1,
        willMoveCount: 1,
        unchangedCount: 0,
        conflictCount: 0,
        skippedCount: 0,
        totalTrackRenames: 0,
        items: [
          {
            bookId: 'book-1',
            title: label,
            author: 'Author',
            series: null,
            seriesIndex: null,
            libraryId: 'lib-1',
            targetLibraryId: 'lib-1',
            currentFolder: '/old',
            targetFolder: '/new',
            folderChanged: true,
            libraryChanged: false,
            trackRenameCount: 0,
            tracks: [],
            status: 'move',
            matched: true,
            reason: null,
            conflictBook: null,
            warnings: [],
            currentRelativePath: 'unsorted/book',
            targetRelativePath: 'Author/book',
            schemaTargetRelativePath: 'Author/book',
            currentPathKind: 'folder',
            targetPathKind: 'folder',
          },
        ],
      }) as unknown as OrganizePlan;

    spies.push(
      spyOn(api, 'previewOrganize').mockImplementation((_payload, opts) => {
        return new Promise<OrganizePlan>((resolve, reject) => {
          const entry = { resolve, signal: opts?.signal };
          resolvers.push(entry);
          opts?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        });
      })
    );

    const makeLibs = (template: string) =>
      [
        {
          id: 'lib-1',
          name: 'Main',
          organization: {
            folderTemplate: template,
            renameAudioFiles: false,
            cleanEmptyFolders: true,
          },
          folders: [{ id: 'f-1', fullPath: '/books', isDefault: true }],
        },
      ] as unknown as LibrarySummary[];

    const { rerender, findByText } = render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/organize?scope=library&libraryId=lib-1']}>
          <OrganizeFilesPage
            libraries={makeLibs('{author}/{title}')}
            activeLibraryId="lib-1"
            onStarted={() => {}}
          />
        </MemoryRouter>
      </QueryClientProvider>
    );

    await waitFor(() => {
      expect(resolvers.length).toBe(1);
    });

    // Update library template while preview #1 is in flight -> must cancel #1 and start #2
    rerender(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/organize?scope=library&libraryId=lib-1']}>
          <OrganizeFilesPage
            libraries={makeLibs('{author}/{series}/{title}')}
            activeLibraryId="lib-1"
            onStarted={() => {}}
          />
        </MemoryRouter>
      </QueryClientProvider>
    );

    await waitFor(() => {
      expect(resolvers.length).toBe(2);
      expect(resolvers[0]?.signal?.aborted).toBe(true);
    });

    await act(async () => {
      resolvers[1]!.resolve(makePlan('Fresh Post-Mutation Book'));
    });

    await findByText('Fresh Post-Mutation Book');
    queryClient.clear();
  });

  // -------------------------------------------------------------------------
  // Phase 4: TanStack Virtual & dnd-kit
  // -------------------------------------------------------------------------

  it('useContainerWidth measures width when the container mounts lazily after initial render', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });

    let latestWidth = -1;
    function LazyGrid({ show }: { show: boolean }) {
      const ref = useRef<HTMLDivElement | null>(null);
      const { width } = useContainerWidth(ref);
      latestWidth = width;
      return show ? (
        <div
          ref={(node) => {
            if (node) {
              Object.defineProperty(node, 'clientWidth', { configurable: true, value: 1200 });
            }
            ref.current = node;
          }}
        />
      ) : (
        <div>List view</div>
      );
    }

    const { rerender } = render(<LazyGrid show={false} />);
    rerender(<LazyGrid show={true} />);

    await waitFor(() => {
      expect(latestWidth).toBe(1200);
    });
  });

  it('useScrollVirtualizer attaches scrollElement when mounted lazily inside Base UI Dialog.Portal', async () => {
    let latestVirtualizer: { scrollElement: HTMLElement | null } | null = null;

    function PortalVirtualList() {
      const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
      const { virtualizer, virtualItems } = useScrollVirtualizer({
        count: 50,
        estimateSize: () => 40,
        scrollElement: scrollEl,
      });
      latestVirtualizer = virtualizer;
      return (
        <Dialog.Root open>
          <Dialog.Portal>
            <Dialog.Popup>
              <div ref={setScrollEl} data-testid="portal-scroll">
                {virtualItems.map((row) => (
                  <div key={row.key}>{row.index}</div>
                ))}
              </div>
            </Dialog.Popup>
          </Dialog.Portal>
        </Dialog.Root>
      );
    }

    render(<PortalVirtualList />);

    await waitFor(() => {
      const scrollNode = document.querySelector('[data-testid="portal-scroll"]');
      expect(scrollNode).not.toBeNull();
      expect(latestVirtualizer?.scrollElement).toBe(scrollNode as HTMLElement);
    });
  });

  it('useWindowVirtualizer re-assigns data-index on rows when resetKey changes with same item count', () => {
    function VirtualList({ items, resetKey }: { items: string[]; resetKey: string }) {
      const ref = useRef<HTMLDivElement | null>(null);
      const range = useWindowVirtualizer({
        count: items.length,
        rowHeight: 50,
        containerRef: ref,
        resetKey,
      });
      const visible = items.slice(range.startIndex, range.endIndex + 1);
      return (
        <div ref={ref} data-testid="vlist">
          {visible.map((item) => (
            <div key={item} data-item={item}>
              {item}
            </div>
          ))}
        </div>
      );
    }

    const { rerender, getByTestId } = render(<VirtualList items={['a', 'b', 'c']} resetKey="k1" />);
    const getIndices = () =>
      Array.from(getByTestId('vlist').children).map((el) => ({
        item: el.getAttribute('data-item'),
        idx: el.getAttribute('data-index'),
      }));

    expect(getIndices()).toEqual([
      { item: 'a', idx: '0' },
      { item: 'b', idx: '1' },
      { item: 'c', idx: '2' },
    ]);

    rerender(<VirtualList items={['c', 'b', 'a']} resetKey="k2" />);
    expect(getIndices()).toEqual([
      { item: 'c', idx: '0' },
      { item: 'b', idx: '1' },
      { item: 'a', idx: '2' },
    ]);
  });

  it('CustomizeHomeModal Escape during active drag cancels drag without closing the modal', async () => {
    let closed = false;
    const { getAllByRole } = render(
      <CustomizeHomeModal
        isOpen
        savedLayout={null}
        collections={[]}
        onSaveLayout={() => {}}
        onClose={() => {
          closed = true;
        }}
      />
    );

    const dragHandles = getAllByRole('button', { name: /Drag to reorder/i });
    expect(dragHandles.length).toBeGreaterThan(0);

    // Start keyboard drag with Space
    dragHandles[0]!.focus();
    fireEvent.keyDown(dragHandles[0]!, { key: ' ', code: 'Space' });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });

    // Pressing Escape while dragging cancels drag and keeps the modal open
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape', code: 'Escape' });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
    expect(closed).toBe(false);
  });

  it('LibrariesPage rolls back optimistic library order when api.reorderLibraries fails', async () => {
    const libs: LibrarySummary[] = [
      {
        id: 'lib-1',
        name: 'Fantasy',
        folders: [{ id: 'f-1', fullPath: '/f', isDefault: true }],
        bookCount: 5,
      } as unknown as LibrarySummary,
      {
        id: 'lib-2',
        name: 'Sci-Fi',
        folders: [{ id: 'f-2', fullPath: '/s', isDefault: true }],
        bookCount: 3,
      } as unknown as LibrarySummary,
    ];
    spies.push(
      spyOn(api, 'reorderLibraries').mockRejectedValue(new ApiError(500, 'Reorder failed'))
    );

    const calls: string[][] = [];
    const { getAllByRole, findByRole, findByText } = render(
      <MemoryRouter>
        <LibrariesPage
          libraries={libs}
          activeLibraryId="lib-1"
          scanningLibraryIds={new Set()}
          cancellingLibraryIds={new Set()}
          onSelectLibrary={() => {}}
          onAddLibrary={() => {}}
          onEditLibrary={() => {}}
          onScanLibrary={() => {}}
          onImportLibraryFileMetadata={() => {}}
          onCheckLibraryFileMetadata={() => {}}
          onOrganizeLibrary={() => {}}
          onLibrariesReordered={(next) => {
            calls.push(next.map((l) => l.id));
          }}
          onLibraryDeleted={() => {}}
        />
      </MemoryRouter>
    );

    const menuButtons = getAllByRole('button', { name: /actions/i });
    fireEvent.click(menuButtons[0]!);
    fireEvent.click(await findByRole('menuitem', { name: /Move Down/i }));

    await findByText('Reorder failed');
    // First call was optimistic swap, second call rolled back to original order
    expect(calls).toEqual([
      ['lib-2', 'lib-1'],
      ['lib-1', 'lib-2'],
    ]);
  });

  // -------------------------------------------------------------------------
  // Phase 5: Post-audit Zustand, Hooks, Render #1 & Native Sync Regressions
  // -------------------------------------------------------------------------

  it('keyed remount of DownloadsProvider and PlayerProvider preserves live actions and mounted flags', async () => {
    const getBookSpy = spyOn(api, 'getBook').mockRejectedValue(new Error('network_stopped'));
    spies.push(getBookSpy);

    function Shell({ userKey }: { userKey: string }) {
      return (
        <DownloadsProvider key={`dl-${userKey}`}>
          <PlayerProvider key={`pl-${userKey}`}>
            <div data-testid="shell-user">{userKey}</div>
          </PlayerProvider>
        </DownloadsProvider>
      );
    }

    const { rerender, getByTestId } = render(<Shell userKey="user-a" />);
    await waitFor(() => {
      expect(useDownloadsStore.getState().mounted).toBe(true);
      expect(usePlayerStore.getState().mounted).toBe(true);
    });

    const initialSkip = usePlayerStore.getState().skip;

    // Keyed swap in a single commit (mirrors <AuthenticatedAppShell key={user.id} />)
    rerender(<Shell userKey="user-b" />);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 25));
    });

    expect(getByTestId('shell-user').textContent).toBe('user-b');
    expect(useDownloadsStore.getState().mounted).toBe(true);
    expect(usePlayerStore.getState().mounted).toBe(true);
    // Live downloadBook must invoke api.getBook (not noopAsync)
    await act(async () => {
      await useDownloadsStore.getState().downloadBook('book-after-remount');
    });
    expect(getBookSpy).toHaveBeenCalledWith('book-after-remount');
    // Live skip callback must still be bound (not wiped to initial noop)
    expect(usePlayerStore.getState().skip).not.toBe(initialSkip);
  });

  it('resetPlayerStores({ preserveMounted: true }) preserves all live callbacks and clears outgoing preferences without leaking internal keys', async () => {
    writeStoredPreferences({
      ...DEFAULT_PREFS,
      theme: 'nord',
      customThemes: [
        {
          id: 'user-a-theme',
          name: 'User A Theme',
          mode: 'dark',
          bg: '#111111',
          surface: '#222222',
          border: '#333333',
          text: '#ffffff',
          muted: '#aaaaaa',
          accent: '#ffaa00',
        },
      ],
      homeLayout: [{ id: 'recent', visible: true }],
    });

    render(
      <PlayerProvider>
        <div />
      </PlayerProvider>
    );

    await waitFor(() => {
      expect(usePlayerStore.getState().mounted).toBe(true);
      expect(usePlayerStore.getState().theme).toBe('nord');
    });

    const beforeReset = usePlayerStore.getState();
    const liveSkip = beforeReset.skip;
    const liveCreateBookmark = beforeReset.createBookmark;
    const liveSetSleepMinutes = beforeReset.setSleepMinutes;

    resetPlayerStores({ preserveMounted: true });

    const afterReset = usePlayerStore.getState();
    expect(afterReset.mounted).toBe(true);
    // All live callbacks (not just the 10 in _actions) must remain bound
    expect(afterReset.skip).toBe(liveSkip);
    expect(afterReset.createBookmark).toBe(liveCreateBookmark);
    expect(afterReset.setSleepMinutes).toBe(liveSetSleepMinutes);
    // Outgoing user's preferences must be cleared to defaults
    expect(afterReset.theme).not.toBe('nord');
    expect(afterReset.customThemes).toEqual([]);
    expect(afterReset.homeLayout).toBeNull();
    expect(afterReset._preferences?.theme).not.toBe('nord');
    expect(afterReset._preferences?.customThemes).toEqual([]);
    // Internal store keys must never leak onto _snapshot
    expect(afterReset._snapshot).not.toBeNull();
    expect('mounted' in (afterReset._snapshot as unknown as Record<string, unknown>)).toBe(false);
    expect('_snapshot' in (afterReset._snapshot as unknown as Record<string, unknown>)).toBe(false);
  });

  it('usePlayerShallow reads persisted pageTransitionMs on Render #1 without tearing', () => {
    writeStoredPreferences({ ...DEFAULT_PREFS, pageTransitionMs: 220 });
    const observedValues: number[] = [];

    function Probe() {
      const { pageTransitionMs } = usePlayerShallow((s) => ({
        pageTransitionMs: s.pageTransitionMs,
      }));
      observedValues.push(pageTransitionMs);
      return <div>{pageTransitionMs}</div>;
    }

    render(
      <PlayerProvider>
        <Probe />
      </PlayerProvider>
    );

    expect(observedValues.length).toBeGreaterThan(0);
    expect(observedValues[0]).toBe(220);
    expect(observedValues.every((v) => v === 220)).toBe(true);
  });

  it('CustomizeHomeModal toggles isOpen false -> true -> false without violating Rules of Hooks', () => {
    const { rerender, queryByText } = render(
      <CustomizeHomeModal
        isOpen={false}
        savedLayout={null}
        collections={[]}
        onSaveLayout={() => {}}
        onClose={() => {}}
      />
    );
    expect(queryByText('Customize Home')).toBeNull();

    rerender(
      <CustomizeHomeModal
        isOpen={true}
        savedLayout={null}
        collections={[]}
        onSaveLayout={() => {}}
        onClose={() => {}}
      />
    );
    expect(queryByText('Customize Home')).not.toBeNull();

    rerender(
      <CustomizeHomeModal
        isOpen={false}
        savedLayout={null}
        collections={[]}
        onSaveLayout={() => {}}
        onClose={() => {}}
      />
    );
    expect(queryByText('Customize Home')).toBeNull();
  });

  it('reconcileNativeSyncStatuses preserves reference equality when unchanged', () => {
    const prevSync = { 'book-1': 'current' as const };
    const prevAt = { 'book-1': '2026-12-26T00:00:00Z' };
    const { nextSyncStatusMap } = reconcileNativeSyncStatuses(prevSync, prevAt, [
      { bookId: 'book-1', status: 'downloaded', downloadedAt: '2026-12-26T00:00:00Z' },
    ]);
    expect(nextSyncStatusMap).toBe(prevSync);

    const emptyPrev = {};
    const { nextSyncStatusMap: nextEmpty } = reconcileNativeSyncStatuses(emptyPrev, {}, []);
    expect(nextEmpty).toBe(emptyPrev);
  });

  it('deleteDownload clears stale progressMap entries for an actively downloading book', async () => {
    let rejectDownload!: (err: Error) => void;
    spies.push(
      spyOn(api, 'getBook').mockImplementation(
        () =>
          new Promise<BookDetail>((_resolve, reject) => {
            rejectDownload = reject;
          })
      ),
      spyOn(window, 'dispatchEvent').mockImplementation(() => true)
    );

    render(
      <DownloadsProvider>
        <div />
      </DownloadsProvider>
    );
    await waitFor(() => {
      expect(useDownloadsStore.getState().mounted).toBe(true);
    });

    let dlPromise!: Promise<void>;
    await act(async () => {
      dlPromise = useDownloadsStore.getState().downloadBook('book-in-flight');
    });
    expect(useDownloadsStore.getState().progressMap['book-in-flight']).toBeDefined();

    await act(async () => {
      await useDownloadsStore.getState().deleteDownload('book-in-flight');
      rejectDownload(new DOMException('Aborted', 'AbortError'));
      await dlPromise;
    });

    expect(useDownloadsStore.getState().progressMap['book-in-flight']).toBeUndefined();
  });
});
