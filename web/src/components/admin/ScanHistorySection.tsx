import { ChevronDown, ChevronRight, History, Loader2, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, api } from '../../lib/api';
import { formatHistoryChangeDisplay, getHistoryFieldLabel } from '../../lib/book-history-format';
import type { ScanChangedBook, ScanHistoryEntry } from '../../types/api';
import { ConfirmModal } from '../ui/ConfirmModal';

interface ScanHistorySectionProps {
  libraries: Array<{ id: string; name: string }>;
  refreshKey?: string | null;
}

const STATUS_BADGES: Record<string, string> = {
  completed: 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/25',
  running: 'bg-amber-500/15 text-amber-300 ring-amber-500/25',
  failed: 'bg-red-500/15 text-red-300 ring-red-500/25',
  aborted: 'bg-red-500/15 text-red-300 ring-red-500/25',
  cancelled: 'bg-stone-700/60 text-stone-300 ring-stone-600/40',
};

const ACTION_BADGES: Record<string, string> = {
  added: 'bg-emerald-500/15 text-emerald-300',
  updated: 'bg-sky-500/15 text-sky-300',
  missing: 'bg-amber-500/15 text-amber-300',
};

function formatDuration(startedAt: string, finishedAt: string | null): string {
  if (!finishedAt) return 'In progress';
  const ms = new Date(finishedAt).getTime() - new Date(startedAt).getTime();
  if (!Number.isFinite(ms) || ms < 0) return '—';
  const sec = Math.round(ms / 1000);
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${min}m ${rem}s`;
}

function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function ScanHistorySection({ libraries, refreshKey }: ScanHistorySectionProps) {
  const [expanded, setExpanded] = useState(false);
  const [runs, setRuns] = useState<ScanHistoryEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [libraryFilter, setLibraryFilter] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('');

  const [openRunIds, setOpenRunIds] = useState<Record<string, boolean>>({});
  const [itemsByRunId, setItemsByRunId] = useState<Record<string, ScanChangedBook[]>>({});
  const [loadingRunIds, setLoadingRunIds] = useState<Record<string, boolean>>({});

  const loadRuns = useCallback(
    async (offset = 0, append = false) => {
      if (append) setLoadingMore(true);
      else setLoading(true);
      setError(null);
      try {
        const res = await api.getScanHistory({
          ...(libraryFilter ? { libraryId: libraryFilter } : {}),
          ...(statusFilter ? { status: statusFilter } : {}),
          limit: 15,
          offset,
        });
        setTotal(res.total);
        setRuns((prev) => (append ? [...prev, ...res.runs] : res.runs));
      } catch (err) {
        setError(err instanceof ApiError ? err.message : 'Failed to load scan history');
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [libraryFilter, statusFilter]
  );

  useEffect(() => {
    if (!expanded) return;
    void loadRuns(0, false);
  }, [expanded, loadRuns, refreshKey]);

  const toggleRun = async (runId: string) => {
    const nextOpen = !openRunIds[runId];
    setOpenRunIds((prev) => ({ ...prev, [runId]: nextOpen }));
    if (nextOpen && !itemsByRunId[runId] && !loadingRunIds[runId]) {
      setLoadingRunIds((prev) => ({ ...prev, [runId]: true }));
      try {
        const res = await api.getScanRunItems(runId);
        setItemsByRunId((prev) => ({ ...prev, [runId]: res.items }));
      } catch {
        setItemsByRunId((prev) => ({ ...prev, [runId]: [] }));
      } finally {
        setLoadingRunIds((prev) => ({ ...prev, [runId]: false }));
      }
    }
  };

  const [confirmClearOpen, setConfirmClearOpen] = useState(false);

  const handleClear = () => {
    setConfirmClearOpen(true);
  };

  const confirmClear = async () => {
    setClearing(true);
    setError(null);
    try {
      await api.clearScanHistory();
      setOpenRunIds({});
      setItemsByRunId({});
      await loadRuns(0, false);
      setConfirmClearOpen(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to clear scan history');
      setConfirmClearOpen(false);
    } finally {
      setClearing(false);
    }
  };

  return (
    <section className="rounded-2xl border border-stone-800/80 bg-stone-900/50">
      <div className="flex items-stretch justify-between">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className={`flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 py-3.5 pl-4 text-left sm:pl-5 ${
            expanded && total > 0 ? 'pr-3' : 'pr-4 sm:pr-5'
          }`}
        >
          {expanded ? (
            <ChevronDown className="h-4 w-4 shrink-0 text-stone-400" />
          ) : (
            <ChevronRight className="h-4 w-4 shrink-0 text-stone-400" />
          )}
          <History className="h-4 w-4 shrink-0 text-amber-400" />
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-stone-100">Scan History</h2>
            <p className="text-xs text-stone-400">
              Browse past library scans, changed books, and field diffs
            </p>
          </div>
        </button>

        {expanded && total > 0 && (
          <div className="flex shrink-0 items-center py-3.5 pr-4 sm:pr-5">
            <button
              type="button"
              disabled={clearing}
              onClick={() => void handleClear()}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-stone-700 px-2.5 py-1 text-xs font-medium text-stone-300 transition hover:border-red-500/50 hover:bg-red-500/10 hover:text-red-300 disabled:opacity-50"
            >
              {clearing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Trash2 className="h-3.5 w-3.5" />
              )}
              Clear history
            </button>
          </div>
        )}
      </div>

      {expanded && (
        <div className="space-y-3 border-t border-stone-800/80 px-4 py-3.5 sm:px-5">
          <div className="flex flex-wrap items-center gap-2">
            {libraries.length > 1 && (
              <select
                id="scan-history-library-filter"
                name="scanHistoryLibraryFilter"
                value={libraryFilter}
                onChange={(e) => setLibraryFilter(e.target.value)}
                aria-label="Filter scan history by library"
                className="rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-xs text-stone-200 focus:border-amber-500 focus:outline-none"
              >
                <option value="">All libraries</option>
                {libraries.map((lib) => (
                  <option key={lib.id} value={lib.id}>
                    {lib.name}
                  </option>
                ))}
              </select>
            )}

            <select
              id="scan-history-status-filter"
              name="scanHistoryStatusFilter"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              aria-label="Filter scan history by status"
              className="rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-xs text-stone-200 focus:border-amber-500 focus:outline-none"
            >
              <option value="">All statuses</option>
              <option value="completed">Completed</option>
              <option value="failed">Failed</option>
              <option value="aborted">Aborted</option>
              <option value="cancelled">Cancelled</option>
              <option value="running">Running</option>
            </select>
          </div>

          {error && (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200">
              {error}
            </div>
          )}

          {loading ? (
            <div className="flex items-center justify-center py-8 text-stone-400">
              <Loader2 className="h-5 w-5 animate-spin" />
            </div>
          ) : runs.length === 0 ? (
            <p className="py-6 text-center text-xs text-stone-500">No scan runs found.</p>
          ) : (
            <div className="space-y-2">
              {runs.map((run) => {
                const isOpen = Boolean(openRunIds[run.id]);
                const items = itemsByRunId[run.id];
                const loadingItems = Boolean(loadingRunIds[run.id]);
                const badgeClass =
                  STATUS_BADGES[run.status] ?? 'bg-stone-800 text-stone-300 ring-stone-700';

                return (
                  <div
                    key={run.id}
                    className="overflow-hidden rounded-xl border border-stone-800/90 bg-stone-950/50"
                  >
                    <button
                      type="button"
                      onClick={() => void toggleRun(run.id)}
                      className="flex w-full flex-col gap-1.5 px-3.5 py-2.5 text-left transition hover:bg-stone-900/60 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        {isOpen ? (
                          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-stone-400" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-stone-400" />
                        )}
                        <span
                          className={`inline-flex shrink-0 items-center rounded-md px-2 py-0.5 text-[11px] font-medium capitalize ring-1 ${badgeClass}`}
                        >
                          {run.status}
                        </span>
                        <span className="truncate text-xs font-medium text-stone-200">
                          {run.libraryName ?? 'All Libraries'}
                        </span>
                        <span className="shrink-0 text-[11px] text-stone-400">
                          {formatDateTime(run.startedAt)}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pl-5 text-[11px] text-stone-400 sm:pl-0">
                        <span className="text-emerald-400">+{run.booksAdded}</span>
                        <span className="text-sky-400">~{run.booksUpdated}</span>
                        <span className="text-amber-400">!{run.booksMissing}</span>
                        <span>• {formatDuration(run.startedAt, run.finishedAt)}</span>
                        {run.triggeredByUsername && <span>• {run.triggeredByUsername}</span>}
                      </div>
                    </button>

                    {isOpen && (
                      <div className="border-t border-stone-800/80 bg-stone-900/40 px-3.5 py-2.5">
                        {run.error && (
                          <div className="mb-2 rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-1.5 text-[11px] text-red-200">
                            {run.error}
                          </div>
                        )}
                        {loadingItems ? (
                          <div className="flex items-center gap-2 py-3 text-xs text-stone-400">
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            Loading changed books…
                          </div>
                        ) : !items || items.length === 0 ? (
                          <p className="py-2 text-xs text-stone-500">
                            No books were added, updated, or marked missing in this scan.
                          </p>
                        ) : (
                          <div className="divide-y divide-stone-800/70">
                            {items.map((item, idx) => (
                              <div key={`${run.id}-${item.bookId ?? idx}`} className="py-2">
                                <div className="flex flex-wrap items-center gap-2 text-xs">
                                  <span
                                    className={`rounded px-1.5 py-0.5 text-[10px] font-medium capitalize ${
                                      ACTION_BADGES[item.action] ?? 'bg-stone-800 text-stone-300'
                                    }`}
                                  >
                                    {item.action}
                                  </span>
                                  {item.bookId ? (
                                    <Link
                                      to={`/books/${item.bookId}`}
                                      className="font-medium text-stone-200 transition hover:text-amber-300"
                                    >
                                      {item.title}
                                    </Link>
                                  ) : (
                                    <span className="font-medium text-stone-200">{item.title}</span>
                                  )}
                                  {item.author && (
                                    <span className="text-[11px] text-stone-400">
                                      by {item.author}
                                    </span>
                                  )}
                                </div>

                                {item.changes && item.changes.length > 0 && (
                                  <div className="mt-1.5 space-y-0.5 pl-2 text-[11px]">
                                    {item.changes.map((ch, cIdx) => {
                                      const display = formatHistoryChangeDisplay(ch);
                                      return (
                                        <div
                                          key={`${ch.field}-${cIdx}`}
                                          className="flex flex-wrap gap-1"
                                        >
                                          <span className="font-medium text-stone-400">
                                            {getHistoryFieldLabel(ch.field)}:
                                          </span>
                                          {display.kind === 'detail' ? (
                                            <span
                                              className={
                                                display.tone === 'removed'
                                                  ? 'text-red-300/80'
                                                  : display.tone === 'added'
                                                    ? 'text-emerald-300/90'
                                                    : 'text-stone-300'
                                              }
                                            >
                                              {display.value}
                                            </span>
                                          ) : (
                                            <>
                                              <span className="text-red-300/80 line-through">
                                                {display.before}
                                              </span>
                                              <span className="text-stone-500">→</span>
                                              <span className="text-emerald-300/90">
                                                {display.after}
                                              </span>
                                            </>
                                          )}
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}

              {runs.length < total && (
                <div className="pt-1 text-center">
                  <button
                    type="button"
                    disabled={loadingMore}
                    onClick={() => void loadRuns(runs.length, true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 bg-stone-900 px-3 py-1.5 text-xs font-medium text-stone-200 transition hover:bg-stone-800 disabled:opacity-50"
                  >
                    {loadingMore && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Load more ({runs.length} of {total})
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
      {confirmClearOpen && (
        <ConfirmModal
          title="Clear Scan History?"
          message="Clear all past scan history? Any currently running scan is preserved."
          confirmLabel="Clear History"
          confirmingLabel="Clearing…"
          tone="danger"
          busy={clearing}
          onConfirm={confirmClear}
          onClose={() => setConfirmClearOpen(false)}
        />
      )}
    </section>
  );
}
