import {
  Activity,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Download,
  FolderInput,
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
import { ClearableInput } from '../components/ui/ClearableInput';
import { SegmentedTabs } from '../components/ui/SegmentedTabs';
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
import { formatByteProgress, formatTransferRate } from '../lib/format';
import {
  getHistoryEntryTargetHref,
  getHistoryJobResultHref,
  type HistoryJobResultItem,
} from '../lib/history-links';
import { useModalBackHandler } from '../lib/useModalBackHandler';

const PAGE_SIZE = 50;

const CATEGORY_META: Array<{
  key: ActivityCategory;
  label: string;
  icon: typeof Activity;
}> = [
  { key: 'scan', label: 'Scans', icon: RefreshCw },
  { key: 'job', label: 'Jobs', icon: Layers },
  { key: 'transfer', label: 'Transfers', icon: Download },
  { key: 'book', label: 'Books', icon: BookOpen },
  { key: 'inbox', label: 'Inbox', icon: FolderInput },
  { key: 'admin', label: 'Admin', icon: Shield },
  { key: 'auth', label: 'Auth', icon: KeyRound },
  { key: 'user', label: 'User', icon: UserIcon },
  { key: 'playback', label: 'Milestones', icon: PlayCircle },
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

function formatDurationMs(ms: unknown): string | null {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return null;
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const sec = ms / 1000;
  if (sec < 60) return `${sec.toFixed(1)}s`;
  const min = Math.floor(sec / 60);
  const rem = Math.round(sec % 60);
  return `${min}m ${rem}s`;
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
    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300 border border-emerald-500/30">
      <CheckCircle2 className="h-3 w-3" />
      {status === 'info' ? 'Info' : 'Done'}
    </span>
  );
}

function formatPositionSec(sec: unknown): string | null {
  if (typeof sec !== 'number' || !Number.isFinite(sec) || sec < 0) return null;
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function ActivityDetailsPanel({ entry }: { entry: ActivityLogEntry }) {
  const details = entry.details ?? {};
  const transferredBytes =
    typeof details.transferredBytes === 'number' ? details.transferredBytes : null;
  const totalBytes = typeof details.totalBytes === 'number' ? details.totalBytes : null;
  const bytesPerSec = typeof details.bytesPerSec === 'number' ? details.bytesPerSec : null;
  const durationLabel = formatDurationMs(details.durationMs);
  const errorText = typeof details.error === 'string' && details.error ? details.error : null;

  const changes = Array.isArray(details.changes)
    ? (details.changes as Array<{ field?: string; before?: unknown; after?: unknown }>)
    : null;
  const results = Array.isArray(details.results)
    ? (details.results as HistoryJobResultItem[])
    : null;
  const changedBooks = Array.isArray(details.changedBooks)
    ? (details.changedBooks as Array<{
        bookId?: string | null;
        title?: string;
        action?: string;
      }>)
    : null;

  const byteSummary =
    transferredBytes !== null || totalBytes !== null
      ? formatByteProgress(transferredBytes ?? 0, totalBytes ?? transferredBytes ?? 0)
      : null;
  const speedSummary =
    bytesPerSec !== null && bytesPerSec > 0 ? formatTransferRate(bytesPerSec) : null;

  return (
    <div className="mt-3 space-y-2.5 border-t border-stone-800/80 pt-3 text-xs text-stone-300">
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-stone-400">
        <span>
          Action: <code className="text-stone-200">{entry.action}</code>
        </span>
        <span>
          Time: <span className="text-stone-200">{new Date(entry.createdAt).toLocaleString()}</span>
        </span>
        {durationLabel && (
          <span>
            Duration: <span className="text-stone-200">{durationLabel}</span>
          </span>
        )}
        {byteSummary && (
          <span>
            Size: <span className="text-stone-200">{byteSummary}</span>
          </span>
        )}
        {speedSummary && (
          <span>
            Speed: <span className="text-stone-200">{speedSummary}</span>
          </span>
        )}
        {typeof details.chapterTitle === 'string' && details.chapterTitle && (
          <span>
            Chapter: <span className="text-stone-200">{details.chapterTitle}</span>
          </span>
        )}
        {formatPositionSec(details.overallPositionSec ?? details.positionSec) && (
          <span>
            Position:{' '}
            <span className="text-stone-200">
              {formatPositionSec(details.overallPositionSec ?? details.positionSec)}
            </span>
          </span>
        )}
        {typeof details.device === 'string' && (
          <span>
            Device: <span className="capitalize text-stone-200">{details.device}</span>
          </span>
        )}
        {typeof details.method === 'string' && typeof details.path === 'string' && (
          <span>
            Endpoint:{' '}
            <code className="text-stone-200">
              {details.method} {details.path}
            </code>
          </span>
        )}
      </div>

      {errorText && (
        <div className="rounded-lg border border-red-500/30 bg-red-950/30 px-3 py-2 text-red-200">
          {errorText}
        </div>
      )}

      {changes && changes.length > 0 && (
        <div className="space-y-1">
          <div className="text-[11px] font-medium uppercase tracking-wider text-stone-400">
            Field Changes ({changes.length})
          </div>
          <div className="max-h-48 space-y-1 overflow-y-auto rounded-lg bg-stone-950/60 p-2">
            {changes.map((ch, idx) => (
              <div
                key={idx}
                className="flex flex-wrap items-baseline gap-1.5 font-mono text-[11px]"
              >
                <span className="font-semibold text-amber-300">{ch.field ?? 'field'}:</span>
                <span className="text-red-300/80 line-through">
                  {JSON.stringify(ch.before ?? null)}
                </span>
                <span className="text-stone-500">→</span>
                <span className="text-emerald-300">{JSON.stringify(ch.after ?? null)}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {results && results.length > 0 && (
        <div className="space-y-1">
          <div className="text-[11px] font-medium uppercase tracking-wider text-stone-400">
            Job Items ({results.length})
          </div>
          <div className="max-h-56 space-y-1 overflow-y-auto rounded-lg bg-stone-950/60 p-2">
            {results.map((r, idx) => {
              const itemHref = getHistoryJobResultHref(entry, r);
              const itemLabel = r.title ?? r.bookId ?? 'Item';
              return (
                <div
                  key={idx}
                  className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-800/50 pb-1 last:border-b-0 last:pb-0"
                >
                  {itemHref ? (
                    <Link
                      to={itemHref}
                      className="truncate text-amber-300 transition hover:text-amber-200"
                    >
                      {itemLabel}
                    </Link>
                  ) : (
                    <span className="truncate text-stone-200">{itemLabel}</span>
                  )}
                  <span
                    className={
                      r.status === 'failed'
                        ? 'text-red-300'
                        : r.status === 'skipped'
                          ? 'text-stone-400'
                          : 'text-emerald-300'
                    }
                  >
                    {r.status}
                    {r.message ? ` — ${r.message}` : ''}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {changedBooks && changedBooks.length > 0 && (
        <div className="space-y-1">
          <div className="text-[11px] font-medium uppercase tracking-wider text-stone-400">
            Scan Changes ({changedBooks.length})
          </div>
          <div className="max-h-56 space-y-1 overflow-y-auto rounded-lg bg-stone-950/60 p-2">
            {changedBooks.map((b, idx) => (
              <div
                key={idx}
                className="flex items-center justify-between gap-2 border-b border-stone-800/50 pb-1 last:border-b-0 last:pb-0"
              >
                {b.bookId ? (
                  <Link
                    to={`/books/${encodeURIComponent(b.bookId)}`}
                    className="truncate text-amber-300 transition hover:text-amber-200"
                  >
                    {b.title ?? b.bookId}
                  </Link>
                ) : (
                  <span className="truncate text-stone-200">{b.title ?? 'Book'}</span>
                )}
                <span className="shrink-0 uppercase text-[10px] text-stone-400">{b.action}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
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

  useModalBackHandler(() => setShowPruneModal(false), {
    enabled: showPruneModal,
    canClose: () => !isPruning,
  });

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
        });
        setData(res);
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
    <div className="mx-auto max-w-5xl px-3 py-4 sm:px-6 sm:py-6 space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-stone-100 flex items-center gap-2">
            <Activity className="h-5 w-5 text-amber-400" />
            History
          </h1>
          <p className="text-xs sm:text-sm text-stone-400 mt-0.5">
            Tracked changes, background jobs, scans, transfers, and admin actions across the app.
          </p>
        </div>

        {activeView === 'activity' && (
          <div className="flex items-center gap-2">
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
          </div>
        )}
      </div>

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
                    updateParam('search', null);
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
              {entries.map((entry) => {
                const expanded = expandedIds.has(entry.id);
                const meta = CATEGORY_MAP.get(entry.category);
                const Icon = meta?.icon ?? Activity;
                return (
                  <div
                    key={entry.id}
                    className="rounded-xl border border-stone-800/80 bg-stone-900/50 px-3.5 py-3 transition hover:border-stone-700/80"
                  >
                    <div className="flex items-start gap-2.5">
                      <button
                        type="button"
                        onClick={() => toggleExpanded(entry.id)}
                        aria-label={expanded ? 'Collapse details' : 'Expand details'}
                        className="mt-0.5 rounded p-0.5 text-stone-400 hover:bg-stone-800 hover:text-stone-200"
                      >
                        {expanded ? (
                          <ChevronDown className="h-4 w-4" />
                        ) : (
                          <ChevronRight className="h-4 w-4" />
                        )}
                      </button>

                      <div className="mt-0.5 rounded-lg bg-stone-800/80 p-1.5 text-amber-400 shrink-0">
                        <Icon className="h-3.5 w-3.5" />
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => toggleExpanded(entry.id)}
                            className="text-left text-sm font-medium text-stone-100 hover:text-amber-300 break-words"
                          >
                            {entry.summary}
                          </button>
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
                                onClick={() => {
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
                                {formatPositionSec(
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

                        {expanded && <ActivityDetailsPanel entry={entry} />}
                      </div>
                    </div>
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
                    {loadingMore ? 'Loading...' : `Load more (${entries.length} of ${data.total})`}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Prune modal */}
          {showPruneModal && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
              <div className="w-full max-w-sm rounded-2xl border border-stone-800 bg-stone-900 p-5 shadow-xl space-y-4">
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
            </div>
          )}
        </>
      )}
    </div>
  );
}
