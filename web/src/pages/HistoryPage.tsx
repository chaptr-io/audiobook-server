import {
  Activity,
  ArrowLeftRight,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Download,
  FolderInput,
  GitMerge,
  KeyRound,
  Layers,
  PlayCircle,
  RefreshCw,
  Search,
  Shield,
  SlidersHorizontal,
  Terminal,
  Trash2,
  User as UserIcon,
  X,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import { ServerLogViewer } from '../components/admin/ServerLogViewer';
import { SystemMemoryCard } from '../components/admin/SystemMemoryCard';
import {
  ActivityDetailsPanel,
  formatActivityPositionSec,
} from '../components/history/ActivityDetailsPanel';
import { ClearableInput } from '../components/ui/ClearableInput';
import { Modal } from '../components/ui/Modal';
import { SegmentedTabs } from '../components/ui/SegmentedTabs';
import { Select } from '../components/ui/Select';
import { PageHeader } from '../components/ui/PageHeader';
import { usePlayerStore } from '../context/PlayerContext';
import {
  activityApi,
  type ActivityCategory,
  type ActivityLogEntry,
  type ActivityStatus,
  type AdminHistoryResponse,
} from '../lib/api/activity';
import { formatRelativeTime } from '../lib/format';
import { useAppRefresh } from '../lib/app-refresh';
import { ACTIVITY_LOGGED_EVENT } from '../lib/events';
import { getHistoryEntryTargetHref } from '../lib/history-links';
import { useAppInfiniteQuery, useAppQueryClient } from '../lib/query-client';
import { queryKeys } from '../lib/query-keys';
import {
  useInfiniteScrollTrigger,
  useVariableWindowVirtualizer,
} from '../lib/useWindowVirtualizer';

const PAGE_SIZE = 50;

const CATEGORY_META: Array<{
  key: ActivityCategory;
  label: string;
  icon: typeof Activity;
}> = [
  { key: 'scan', label: 'Scans', icon: RefreshCw },
  { key: 'job', label: 'Jobs', icon: Layers },
  { key: 'convert', label: 'Converts & Merges', icon: GitMerge },
  { key: 'transfer', label: 'Transfers', icon: Download },
  { key: 'book', label: 'Books', icon: BookOpen },
  { key: 'inbox', label: 'Inbox', icon: FolderInput },
  { key: 'admin', label: 'Admin', icon: Shield },
  { key: 'auth', label: 'Auth', icon: KeyRound },
  { key: 'user', label: 'User', icon: UserIcon },
  { key: 'sync', label: 'Sync', icon: ArrowLeftRight },
  { key: 'playback', label: 'Listening', icon: PlayCircle },
];

const CATEGORY_MAP = new Map(CATEGORY_META.map((c) => [c.key, c]));

function StatusBadge({ status }: { status: ActivityStatus }) {
  if (status === 'failed') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-red-500/15 px-2 py-0.5 text-[11px] font-medium text-red-300 border border-red-500/30">
        <XCircle className="h-3 w-3" />
        Failed
      </span>
    );
  }
  if (status === 'cancelled') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-300 border border-amber-500/30">
        <X className="h-3 w-3" />
        Cancelled
      </span>
    );
  }
  return (
    <span className="theme-accent-2-pill inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium">
      <CheckCircle2 className="h-3 w-3" />
      {status === 'info' ? 'Info' : 'Done'}
    </span>
  );
}

export function HistoryPage() {
  const { t } = useTranslation(['admin', 'common']);
  const queryClient = useAppQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

  const category = (searchParams.get('category') as ActivityCategory | null) ?? '';
  const status = (searchParams.get('status') as ActivityStatus | null) ?? '';
  const userId = searchParams.get('userId') ?? '';
  const qParam = searchParams.get('q') ?? '';

  const [searchInput, setSearchInput] = useState(qParam);
  const [actionError, setActionError] = useState<string | null>(null);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [showPruneModal, setShowPruneModal] = useState(false);
  const [pruneDays, setPruneDays] = useState<number | 'all'>(30);
  const [isPruning, setIsPruning] = useState(false);

  useEffect(() => {
    setSearchInput(qParam);
  }, [qParam]);

  useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === qParam) return;
    const timer = window.setTimeout(() => {
      const next = new URLSearchParams(searchParams);
      if (!trimmed) next.delete('q');
      else next.set('q', trimmed);
      setSearchParams(next, { replace: true });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput, qParam, searchParams, setSearchParams]);

  const updateParam = useCallback(
    (key: string, value: string | null) => {
      const next = new URLSearchParams(searchParams);
      if (!value) {
        next.delete(key);
      } else {
        next.set(key, value);
      }
      setSearchParams(next);
    },
    [searchParams, setSearchParams]
  );

  const activeView: 'activity' | 'logs' = searchParams.get('view') === 'logs' ? 'logs' : 'activity';
  const setActiveView = useCallback(
    (nextView: 'activity' | 'logs') => {
      if (nextView === activeView) return;
      updateParam('view', nextView === 'logs' ? 'logs' : null);
    },
    [activeView, updateParam]
  );

  const listContainerRef = useRef<HTMLDivElement | null>(null);

  const historyQuery = useAppInfiniteQuery<
    AdminHistoryResponse,
    Error,
    { pages: AdminHistoryResponse[]; pageParams: number[] },
    ReturnType<typeof queryKeys.history.admin>,
    number
  >({
    queryKey: queryKeys.history.admin({
      search: qParam,
      category,
      userId,
      libraryId: status,
    }),
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      activityApi.getAdminHistory({
        category: (category || undefined) as ActivityCategory | undefined,
        status: (status || undefined) as ActivityStatus | undefined,
        userId: userId || undefined,
        q: qParam || undefined,
        limit: PAGE_SIZE,
        offset: pageParam,
        includeMeta: pageParam === 0,
      }),
    getNextPageParam: (lastPage, allPages) =>
      lastPage.hasMore ? allPages.reduce((sum, page) => sum + page.entries.length, 0) : undefined,
    staleTime: 0,
  });

  const pages = historyQuery.data?.pages ?? [];
  const entries: ActivityLogEntry[] = useMemo(() => pages.flatMap((page) => page.entries), [pages]);
  const data: AdminHistoryResponse | null = useMemo(() => {
    const first = pages[0];
    const last = pages[pages.length - 1];
    if (!first || !last) return null;
    return {
      ...last,
      categoryCounts: first.categoryCounts,
      actors: first.actors,
    };
  }, [pages]);

  const loading = historyQuery.isLoading && entries.length === 0;
  const refreshing = historyQuery.isFetching && !historyQuery.isFetchingNextPage;
  const loadingMore = historyQuery.isFetchingNextPage;
  const error =
    actionError ??
    (historyQuery.isError
      ? historyQuery.error instanceof Error
        ? historyQuery.error.message
        : 'Failed to load history'
      : null);

  const { refetch: refetchHistory } = historyQuery;
  const loadingMoreRef = useRef(loadingMore);
  loadingMoreRef.current = loadingMore;
  const entriesLengthRef = useRef(entries.length);
  entriesLengthRef.current = entries.length;

  useAppRefresh(async () => {
    setActionError(null);
    await refetchHistory();
  });

  useEffect(() => {
    let timer: number | null = null;
    const onActivity = () => {
      if (document.visibilityState !== 'visible') return;
      if (loadingMoreRef.current || entriesLengthRef.current > PAGE_SIZE) return;
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = null;
        if (loadingMoreRef.current || entriesLengthRef.current > PAGE_SIZE) return;
        void refetchHistory();
      }, 300);
    };
    window.addEventListener(ACTIVITY_LOGGED_EVENT, onActivity);
    return () => {
      window.removeEventListener(ACTIVITY_LOGGED_EVENT, onActivity);
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [refetchHistory]);

  const toggleExpanded = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    updateParam('q', searchInput.trim() || null);
  };

  const handleLoadMore = useCallback(() => {
    if (!historyQuery.hasNextPage || loadingMoreRef.current) return;
    void historyQuery.fetchNextPage();
  }, [historyQuery]);

  const { virtualItems, totalSize, scrollMargin, measureElement } = useVariableWindowVirtualizer({
    count: activeView === 'activity' ? entries.length : 0,
    estimateSize: (index) => {
      const entry = entries[index];
      return entry && expandedIds.has(entry.id) ? 260 : 80;
    },
    containerRef: listContainerRef,
    overscan: 6,
    gap: 8,
    getItemKey: (index) => entries[index]?.id ?? index,
    resetKey: `${category}:${status}:${userId}:${qParam}`,
  });

  useInfiniteScrollTrigger({
    virtualItems,
    totalCount: entries.length,
    hasMore: activeView === 'activity' && Boolean(historyQuery.hasNextPage),
    isLoading: loading || loadingMore,
    onLoadMore: handleLoadMore,
    threshold: 8,
  });

  const handlePrune = async () => {
    setIsPruning(true);
    setActionError(null);
    try {
      await activityApi.pruneAdminHistory(pruneDays === 'all' ? undefined : pruneDays);
      setShowPruneModal(false);
      await queryClient.invalidateQueries({ queryKey: queryKeys.history.all });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to prune history');
    } finally {
      setIsPruning(false);
    }
  };

  const totalAll = useMemo(() => {
    if (!data) return 0;
    return Object.values(data.categoryCounts).reduce((sum, n) => sum + n, 0);
  }, [data]);

  return (
    <div className="space-y-4">
      <PageHeader
        singleRow
        innerClassName="mx-auto max-w-6xl"
        left={
          <h1 className="truncate text-lg font-bold text-stone-100">{t('admin:history.title')}</h1>
        }
        controls={
          activeView === 'activity' ? (
            <>
              <button
                type="button"
                onClick={() => void refetchHistory()}
                disabled={refreshing}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-stone-700/80 bg-stone-900/70 px-3 text-xs font-medium text-stone-200 hover:bg-stone-800 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                {t('common:actions.refresh')}
              </button>
              <button
                type="button"
                onClick={() => setShowPruneModal(true)}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-stone-700/80 bg-stone-900/70 px-3 text-xs font-medium text-stone-300 hover:bg-stone-800 hover:text-red-300"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Prune
              </button>
            </>
          ) : undefined
        }
      />

      <div className="mx-auto max-w-6xl space-y-4">
        <SegmentedTabs
          ariaLabel="History sections"
          activeTab={activeView}
          onChange={setActiveView}
          listClassName="grid-cols-2 max-w-sm"
          tabs={[
            {
              id: 'activity',
              label: 'Activity',
              icon: <Activity className="h-3.5 w-3.5 shrink-0 text-amber-400" />,
            },
            {
              id: 'logs',
              label: 'Server Logs',
              icon: <Terminal className="h-3.5 w-3.5 shrink-0 text-amber-400" />,
            },
          ]}
        />

        {activeView === 'logs' ? (
          <div className="space-y-4">
            <SystemMemoryCard />
            <ServerLogViewer />
          </div>
        ) : (
          <>
            {/* Search + Dropdowns */}
            <div className="rounded-xl border border-stone-800/80 bg-stone-900/50 p-3 space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <form onSubmit={handleSearchSubmit} className="flex-1 min-w-[180px]">
                  <ClearableInput
                    id="history-search"
                    name="history-search"
                    type="search"
                    clearSize="sm"
                    leftAdornment={
                      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-stone-500" />
                    }
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    onClear={() => {
                      setSearchInput('');
                      updateParam('q', null);
                    }}
                    clearLabel="Clear search"
                    placeholder="Search summary, book, user, action..."
                    className="w-full rounded-lg border border-stone-800 bg-stone-950/70 py-1.5 pl-8 pr-3 text-xs text-stone-100 placeholder:text-stone-500 focus:border-amber-500/50 focus:outline-none"
                  />
                </form>

                <div className="flex items-center gap-2">
                  <SlidersHorizontal className="h-3.5 w-3.5 text-stone-500 hidden sm:block" />
                  <Select
                    id="history-status-filter"
                    value={status}
                    onChange={(v) => updateParam('status', v || null)}
                    ariaLabel="Filter by status"
                    triggerClassName="border-stone-800 bg-stone-950/70"
                    options={[
                      { value: '', label: 'All statuses' },
                      { value: 'completed', label: 'Completed' },
                      { value: 'info', label: 'Info' },
                      { value: 'failed', label: 'Failed' },
                      { value: 'cancelled', label: 'Cancelled' },
                    ]}
                  />

                  <Select
                    id="history-user-filter"
                    value={userId}
                    onChange={(v) => updateParam('userId', v || null)}
                    ariaLabel="Filter by user"
                    align="right"
                    triggerClassName="border-stone-800 bg-stone-950/70"
                    options={[
                      { value: '', label: 'All users' },
                      ...(data?.actors ?? []).map((actor) => ({
                        value: actor.id,
                        label: actor.username,
                      })),
                    ]}
                  />
                </div>
              </div>

              {/* Category chips */}
              <div className="flex min-h-[60px] flex-wrap content-start gap-1.5">
                <button
                  type="button"
                  onClick={() => updateParam('category', null)}
                  className={`rounded-full px-2.5 py-1 text-xs font-medium border transition ${
                    !category
                      ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                      : 'border-stone-800 bg-stone-950/40 text-stone-400 hover:text-stone-200'
                  }`}
                >
                  All{totalAll > 0 ? ` (${totalAll})` : ''}
                </button>
                {CATEGORY_META.map(({ key, label, icon: Icon }) => {
                  const active = category === key;
                  const count = data?.categoryCounts[key] ?? 0;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => updateParam('category', active ? null : key)}
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium border transition ${
                        active
                          ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                          : 'border-stone-800 bg-stone-950/40 text-stone-400 hover:text-stone-200'
                      }`}
                    >
                      <Icon className="h-3 w-3" />
                      {label}
                      {count > 0 && <span className="text-[10px] opacity-75">({count})</span>}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Error */}
            {error && (
              <div className="rounded-xl border border-red-500/30 bg-red-950/30 px-4 py-3 text-sm text-red-200">
                {error}
              </div>
            )}

            {/* Timeline list */}
            {loading && entries.length === 0 ? (
              <div className="rounded-xl border border-stone-800/80 bg-stone-900/50 p-8 text-center text-sm text-stone-400">
                Loading history...
              </div>
            ) : entries.length === 0 ? (
              <div className="rounded-xl border border-stone-800/80 bg-stone-900/50 p-8 text-center text-sm text-stone-400">
                No matching history entries yet.
              </div>
            ) : (
              <div>
                <div ref={listContainerRef} className="relative" style={{ height: totalSize }}>
                  {virtualItems.map((virtualRow) => {
                    const entry = entries[virtualRow.index];
                    if (!entry) return null;
                    const expanded = expandedIds.has(entry.id);
                    const meta = CATEGORY_MAP.get(entry.category);
                    const Icon = meta?.icon ?? Activity;
                    return (
                      <div
                        key={virtualRow.key}
                        ref={measureElement}
                        data-index={virtualRow.index}
                        style={{
                          position: 'absolute',
                          top: 0,
                          left: 0,
                          width: '100%',
                          transform: `translateY(${virtualRow.start - scrollMargin}px)`,
                        }}
                        className="overflow-hidden rounded-xl border border-stone-800/80 bg-stone-900/50 transition-colors hover:border-stone-700/80"
                      >
                        <div
                          role="button"
                          tabIndex={0}
                          aria-expanded={expanded}
                          onClick={() => toggleExpanded(entry.id)}
                          onKeyDown={(e) => {
                            if (e.target !== e.currentTarget) return;
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              toggleExpanded(entry.id);
                            }
                          }}
                          className="flex cursor-pointer items-start gap-2.5 px-3.5 py-3 transition hover:bg-stone-800/30"
                        >
                          <span aria-hidden="true" className="mt-0.5 rounded p-0.5 text-stone-400">
                            {expanded ? (
                              <ChevronDown className="h-4 w-4" />
                            ) : (
                              <ChevronRight className="h-4 w-4" />
                            )}
                          </span>

                          <div className="mt-0.5 rounded-lg bg-stone-800/80 p-1.5 text-amber-400 shrink-0">
                            <Icon className="h-3.5 w-3.5" />
                          </div>

                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-left text-sm font-medium text-stone-100 break-words">
                                {entry.summary}
                              </span>
                              <StatusBadge status={entry.status} />
                            </div>

                            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-stone-400">
                              <span className="capitalize">{meta?.label ?? entry.category}</span>
                              {entry.actorUsername && (
                                <span className="inline-flex items-center gap-1">
                                  <UserIcon className="h-3 w-3" />
                                  {entry.actorUsername}
                                </span>
                              )}
                              {(() => {
                                const targetHref = getHistoryEntryTargetHref(entry);
                                if (!targetHref) return null;
                                return (
                                  <Link
                                    to={targetHref}
                                    onClick={(e) => e.stopPropagation()}
                                    className="max-w-[220px] truncate text-amber-400 transition hover:text-amber-300"
                                  >
                                    {entry.targetLabel ??
                                      (entry.targetType === 'series' ? 'View series' : 'View book')}
                                  </Link>
                                );
                              })()}
                              {entry.category === 'playback' &&
                                entry.targetType === 'book' &&
                                entry.targetId &&
                                typeof entry.details.positionSec === 'number' && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      const trackId =
                                        typeof entry.details.trackId === 'string'
                                          ? entry.details.trackId
                                          : undefined;
                                      void usePlayerStore.getState().playBook(entry.targetId!, {
                                        trackId,
                                        positionSec: entry.details.positionSec as number,
                                        autoplay: true,
                                      });
                                    }}
                                    className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-300 hover:bg-amber-500/20"
                                  >
                                    <PlayCircle className="h-3 w-3" />
                                    Jump to{' '}
                                    {formatActivityPositionSec(
                                      entry.details.overallPositionSec ?? entry.details.positionSec
                                    )}
                                  </button>
                                )}
                              <span
                                className="inline-flex items-center gap-1"
                                title={new Date(entry.createdAt).toLocaleString()}
                              >
                                <Clock className="h-3 w-3" />
                                {formatRelativeTime(entry.createdAt, {
                                  secondsPrecision: true,
                                  fallbackRaw: true,
                                })}
                              </span>
                            </div>
                          </div>
                        </div>

                        {expanded && (
                          <div className="px-3.5 pb-3">
                            <ActivityDetailsPanel entry={entry} />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {loadingMore && (
                  <div className="flex items-center justify-center gap-2 py-4 text-xs text-stone-400">
                    <RefreshCw className="h-3.5 w-3.5 animate-spin text-amber-400" />
                    <span>
                      Loading more history ({entries.length} of {data?.total ?? entries.length})…
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* Prune modal */}
            {showPruneModal && (
              <Modal
                onClose={() => setShowPruneModal(false)}
                disableClose={isPruning}
                ariaLabel="Prune History"
                panelClassName="max-w-sm rounded-2xl border border-stone-800 bg-stone-900 theme-modal-shadow"
              >
                <div className="space-y-4 overflow-y-auto p-5">
                  <div className="flex items-center justify-between">
                    <h2 className="text-base font-semibold text-stone-100">Prune History</h2>
                    <button
                      type="button"
                      disabled={isPruning}
                      onClick={() => setShowPruneModal(false)}
                      aria-label="Close modal"
                      className="rounded-lg p-1 text-stone-400 hover:bg-stone-800 hover:text-stone-200"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  <div className="space-y-2 text-xs text-stone-300">
                    <p>Choose which history entries to remove from the activity log:</p>
                    <Select
                      id="history-prune-days"
                      value={String(pruneDays)}
                      onChange={(v) => setPruneDays(v === 'all' ? 'all' : Number(v))}
                      className="w-full"
                      triggerClassName="px-3 py-2"
                      options={[
                        { value: '7', label: 'Older than 7 days' },
                        { value: '30', label: 'Older than 30 days' },
                        { value: '90', label: 'Older than 90 days' },
                        { value: 'all', label: 'Clear all entries' },
                      ]}
                    />
                  </div>

                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      disabled={isPruning}
                      onClick={() => setShowPruneModal(false)}
                      className="rounded-lg border border-stone-700 px-3 py-1.5 text-xs font-medium text-stone-300 hover:bg-stone-800"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={isPruning}
                      onClick={() => void handlePrune()}
                      className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-500 disabled:opacity-50"
                    >
                      {isPruning ? 'Pruning...' : 'Prune'}
                    </button>
                  </div>
                </div>
              </Modal>
            )}
          </>
        )}
      </div>
    </div>
  );
}
