import { ChevronDown, ChevronRight, History, Loader2, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, api } from '../../lib/api';
import type { InboxHistoryEntry } from '../../types/api';
import { ConfirmModal } from '../ui/ConfirmModal';

const ACTION_BADGES: Record<string, string> = {
  imported: 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/25',
  uploaded: 'bg-sky-500/15 text-sky-300 ring-sky-500/25',
  failed: 'bg-red-500/15 text-red-300 ring-red-500/25',
};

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

export function InboxHistorySection() {
  const [expanded, setExpanded] = useState(false);
  const [entries, setEntries] = useState<InboxHistoryEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionFilter, setActionFilter] = useState<'' | 'imported' | 'failed' | 'uploaded'>('');

  const loadHistory = useCallback(
    async (offset = 0, append = false) => {
      if (append) setLoadingMore(true);
      else setLoading(true);
      setError(null);
      try {
        const res = await api.getInboxHistory({
          ...(actionFilter ? { action: actionFilter } : {}),
          limit: 20,
          offset,
        });
        setTotal(res.total);
        setEntries((prev) => (append ? [...prev, ...res.entries] : res.entries));
      } catch (err) {
        setError(err instanceof ApiError ? err.message : 'Failed to load inbox history');
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [actionFilter]
  );

  useEffect(() => {
    if (!expanded) return;
    void loadHistory(0, false);
  }, [expanded, loadHistory]);

  const [confirmClearOpen, setConfirmClearOpen] = useState(false);

  const handleClear = () => {
    setConfirmClearOpen(true);
  };

  const confirmClear = async () => {
    setClearing(true);
    setError(null);
    try {
      await api.clearInboxHistory();
      setEntries([]);
      setTotal(0);
      setConfirmClearOpen(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to clear inbox history');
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
            <h2 className="text-sm font-semibold text-stone-100">Import History</h2>
            <p className="text-xs text-stone-400">
              Recent inbox uploads, imported books, and failures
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
            <select
              id="inbox-history-action-filter"
              name="inboxHistoryActionFilter"
              value={actionFilter}
              onChange={(e) =>
                setActionFilter(e.target.value as '' | 'imported' | 'failed' | 'uploaded')
              }
              aria-label="Filter inbox history by action"
              className="rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-xs text-stone-200 focus:border-amber-500 focus:outline-none"
            >
              <option value="">All events</option>
              <option value="imported">Imported</option>
              <option value="uploaded">Uploaded</option>
              <option value="failed">Failed</option>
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
          ) : entries.length === 0 ? (
            <p className="py-6 text-center text-xs text-stone-500">
              No inbox history recorded yet.
            </p>
          ) : (
            <div className="divide-y divide-stone-800/80 rounded-xl border border-stone-800/90 bg-stone-950/50">
              {entries.map((entry) => {
                const badgeClass =
                  ACTION_BADGES[entry.action] ?? 'bg-stone-800 text-stone-300 ring-stone-700';
                return (
                  <div key={entry.id} className="space-y-1 px-3.5 py-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs">
                        <span
                          className={`inline-flex shrink-0 items-center rounded-md px-2 py-0.5 text-[10px] font-medium capitalize ring-1 ${badgeClass}`}
                        >
                          {entry.action}
                        </span>
                        {entry.bookId ? (
                          <Link
                            to={`/books/${entry.bookId}`}
                            className="truncate font-medium text-stone-200 transition hover:text-amber-300"
                          >
                            {entry.title}
                          </Link>
                        ) : (
                          <span className="truncate font-medium text-stone-200">{entry.title}</span>
                        )}
                        {entry.author && (
                          <span className="text-[11px] text-stone-400">by {entry.author}</span>
                        )}
                        {entry.audibleMatched && (
                          <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
                            Audible Matched
                          </span>
                        )}
                      </div>
                      <span className="shrink-0 text-[11px] text-stone-400">
                        {formatDateTime(entry.createdAt)}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-stone-500">
                      <span className="truncate">{entry.sourcePath}</span>
                      {entry.libraryName && (
                        <span className="font-medium text-stone-400">→ {entry.libraryName}</span>
                      )}
                      {entry.actorUsername && <span>• by {entry.actorUsername}</span>}
                    </div>

                    {entry.error && (
                      <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-1 text-[11px] text-red-200">
                        {entry.error}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {entries.length < total && (
            <div className="pt-1 text-center">
              <button
                type="button"
                disabled={loadingMore}
                onClick={() => void loadHistory(entries.length, true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 bg-stone-900 px-3 py-1.5 text-xs font-medium text-stone-200 transition hover:bg-stone-800 disabled:opacity-50"
              >
                {loadingMore && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Load more ({entries.length} of {total})
              </button>
            </div>
          )}
        </div>
      )}
      {confirmClearOpen && (
        <ConfirmModal
          title="Clear Inbox History?"
          message="Clear all recorded inbox history? This cannot be undone."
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
