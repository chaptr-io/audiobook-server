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
import { useCallback, useEffect, useMemo, useState } from 'react';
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
import { StickyToolbar } from '../components/ui/StickyToolbar';
import { usePlayerState } from '../context/PlayerContext';
import { api } from '../lib/api';
import type {
  ActivityCategory,
  ActivityLogEntry,
  ActivityStatus,
  AdminHistoryResponse,
} from '../lib/api/activity';
import { useAppRefresh } from '../lib/app-refresh';
import { ACTIVITY_LOGGED_EVENT } from '../lib/events';
import { getHistoryEntryTargetHref } from '../lib/history-links';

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

function formatRelativeTime(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return iso;
  const diffSec = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d ago`;
  return new Date(ts).toLocaleDateString();
}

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
  const player = usePlayerState();
  const [searchParams, setSearchParams] = useSearchParams();

  const category = (searchParams.get('category') as ActivityCategory | null) ?? '';
  const status = (searchParams.get('status') as ActivityStatus | null) ?? '';
  const userId = searchParams.get('userId') ?? '';
  const qParam = searchParams.get('q') ?? '';

  const [searchInput, setSearchInput] = useState(qParam);
  const [data, setData] = useState<AdminHistoryResponse | null>(null);
  const [entries, setEntries] = useState<ActivityLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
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

  const fetchPage = useCallback(
    async (offset: number, append: boolean, silent = false) => {
      if (append) setLoadingMore(true);
      else if (!silent) setLoading(true);
      if (!silent) setError(null);
      try {
        const res = await api.getAdminHistory({
          category: (category || undefined) as ActivityCategory | undefined,
          status: (status || undefined) as ActivityStatus | undefined,
          userId: userId || undefined,
          q: qParam || undefined,
          limit: PAGE_SIZE,
          offset,
          includeMeta: !append,
        });
        setData((prev) =>
          append && prev
            ? {
                ...res,
                categoryCounts: prev.categoryCounts,
                actors: prev.actors,
              }
            : res
        );
        setEntries((prev) => (append ? [...prev, ...res.entries] : res.entries));
      } catch (err) {
        if (!silent) setError(err instanceof Error ? err.message : 'Failed to load history');
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [category, status, userId, qParam]
  );

  useEffect(() => {
    void fetchPage(0, false);
  }, [fetchPage]);

  useAppRefresh(() => fetchPage(0, false, true));

  useEffect(() => {
    let timer: number | null = null;
    const onActivity = () => {
      if (document.visibilityState !== 'visible') return;
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = null;
        void fetchPage(0, false, true);
      }, 300);
    };
    window.addEventListener(ACTIVITY_LOGGED_EVENT, onActivity);
    return () => {
      window.removeEventListener(ACTIVITY_LOGGED_EVENT, onActivity);
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [fetchPage]);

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

  const handlePrune = async () => {
    setIsPruning(true);
    try {
      await api.pruneAdminHistory(pruneDays === 'all' ? undefined : pruneDays);
      setShowPruneModal(false);
      await fetchPage(0, false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to prune history');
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
      <StickyToolbar
        singleRow
        left={<h1 className="truncate text-lg font-bold text-stone-100">History</h1>}
        controls={
          activeView === 'activity' ? (
            <>
              <button
                type="button"
                onClick={() => void fetchPage(0, false)}
                disabled={loading}
                className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700/80 bg-stone-900/70 px-3 py-1.5 text-xs font-medium text-stone-200 hover:bg-stone-800 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                Refresh
              </button>
              <button
                type="button"
                onClick={() => setShowPruneModal(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700/80 bg-stone-900/70 px-3 py-1.5 text-xs font-medium text-stone-300 hover:bg-stone-800 hover:text-red-300"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Prune
              </button>
            </>
          ) : undefined
        }
      />

      <div className="mx-auto max-w-5xl space-y-4">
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
                  <select
                    id="history-status-filter"
                    name="history-status-filter"
                    value={status}
                    onChange={(e) => updateParam('status', e.target.value || null)}
                    aria-label="Filter by status"
                    className="rounded-lg border border-stone-800 bg-stone-950/70 px-2.5 py-1.5 text-xs text-stone-200 focus:border-amber-500/50 focus:outline-none"
                  >
                    <option value="">All statuses</option>
                    <option value="completed">Completed</option>
                    <option value="info">Info</option>
                    <option value="failed">Failed</option>
                    <option value="cancelled">Cancelled</option>
                  </select>

                  <select
                    id="history-user-filter"
                    name="history-user-filter"
                    value={userId}
                    onChange={(e) => updateParam('userId', e.target.value || null)}
                    aria-label="Filter by user"
                    className="rounded-lg border border-stone-800 bg-stone-950/70 px-2.5 py-1.5 text-xs text-stone-200 focus:border-amber-500/50 focus:outline-none"
                  >
                    <option value="">All users</option>
                    {(data?.actors ?? []).map((actor) => (
                      <option key={actor.id} value={actor.id}>
                        {actor.username}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Category chips */}
              <div className="flex flex-wrap gap-1.5">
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
              <div className="space-y-2">
                {entries.map((entry, idx) => {
                  const expanded = expandedIds.has(entry.id);
                  const meta = CATEGORY_MAP.get(entry.category);
                  const Icon = meta?.icon ?? Activity;
                  return (
                    <div
                      key={entry.id}
                      className={`overflow-hidden rounded-xl border border-stone-800/80 bg-stone-900/50 transition hover:border-stone-700/80${idx >= 12 ? ' cv-auto-76' : ''}`}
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
                                    void player.playBook(entry.targetId!, {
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
                              {formatRelativeTime(entry.createdAt)}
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

                {data?.hasMore && (
                  <div className="pt-2 text-center">
                    <button
                      type="button"
                      onClick={() => void fetchPage(entries.length, true)}
                      disabled={loadingMore}
                      className="rounded-lg border border-stone-700/80 bg-stone-900/70 px-4 py-2 text-xs font-medium text-stone-200 hover:bg-stone-800 disabled:opacity-50"
                    >
                      {loadingMore
                        ? 'Loading...'
                        : `Load more (${entries.length} of ${data.total})`}
                    </button>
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
                panelClassName="max-w-sm rounded-2xl border border-stone-800 bg-stone-900 shadow-xl"
              >
                <div className="space-y-4 overflow-y-auto p-5">
                  <div className="flex items-center justify-between">
                    <h2 className="text-base font-semibold text-stone-100">Prune History</h2>
                    <button
                      type="button"
                      disabled={isPruning}
                      onClick={() => setShowPruneModal(false)}
                      className="rounded-lg p-1 text-stone-400 hover:bg-stone-800 hover:text-stone-200"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  <div className="space-y-2 text-xs text-stone-300">
                    <p>Choose which history entries to remove from the activity log:</p>
                    <select
                      id="history-prune-days"
                      name="history-prune-days"
                      value={String(pruneDays)}
                      onChange={(e) =>
                        setPruneDays(e.target.value === 'all' ? 'all' : Number(e.target.value))
                      }
                      className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-xs text-stone-100"
                    >
                      <option value="7">Older than 7 days</option>
                      <option value="30">Older than 30 days</option>
                      <option value="90">Older than 90 days</option>
                      <option value="all">Clear all entries</option>
                    </select>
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
