import { ChevronDown, ChevronUp, History, Loader2, RotateCcw, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, api } from '../../lib/api';
import {
  ACTION_LABELS,
  formatHistoryChangeDisplay,
  getHistoryFieldLabel,
  getHistorySourceBadge,
} from '../../lib/book-history-format';
import { useAppInfiniteQuery, useAppQueryClient } from '../../lib/query-client';
import { queryKeys } from '../../lib/query-keys';
import type { BookHistoryChange, BookHistoryEntry } from '../../types/api';
import { ConfirmModal } from '../ui/ConfirmModal';
import { LoadMoreSentinel } from '../ui/LoadMoreSentinel';
import { Modal } from '../ui/Modal';

interface BookHistoryAccordionProps {
  bookId: string;
  bookTitle: string;
  refreshKey?: string | null;
  defaultOpen?: boolean;
  onReverted: () => void;
}

function formatTimestamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function useBookHistory({
  bookId,
  active,
  refreshKey,
  onReverted,
}: {
  bookId: string;
  active: boolean;
  refreshKey?: string | null;
  onReverted: () => void;
}) {
  const queryClient = useAppQueryClient();
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const prevRefreshKeyRef = useRef(refreshKey);

  const isBusy = Boolean(busyKey) || clearing;

  const historyQuery = useAppInfiniteQuery({
    queryKey: queryKeys.books.history(bookId),
    enabled: active,
    initialPageParam: 0,
    queryFn: ({ pageParam }) => api.getBookHistory(bookId, { limit: 30, offset: pageParam }),
    getNextPageParam: (lastPage, allPages) => {
      const loaded = allPages.reduce((sum, page) => sum + page.entries.length, 0);
      return loaded < lastPage.total ? loaded : undefined;
    },
  });

  useEffect(() => {
    setActionError(null);
    setNotice(null);
    setPendingRevert(null);
  }, [bookId]);

  useEffect(() => {
    if (!active) {
      prevRefreshKeyRef.current = refreshKey;
      return;
    }
    setNotice(null);
    if (prevRefreshKeyRef.current !== refreshKey) {
      prevRefreshKeyRef.current = refreshKey;
      void historyQuery.refetch();
    }
  }, [active, refreshKey, historyQuery.refetch]);

  const entries = useMemo(
    () => (historyQuery.data?.pages ?? []).flatMap((page) => page.entries),
    [historyQuery.data]
  );
  const firstPage = historyQuery.data?.pages[0];
  const total = firstPage ? firstPage.total : null;
  const enabled = firstPage ? firstPage.enabled : true;
  const loading = historyQuery.isPending;
  const loadingMore = historyQuery.isFetchingNextPage;
  const queryError = historyQuery.isError
    ? historyQuery.error instanceof ApiError
      ? historyQuery.error.message
      : 'Failed to load book history'
    : null;
  const error = actionError ?? queryError;

  const [pendingRevert, setPendingRevert] = useState<{
    entry: BookHistoryEntry;
    field?: string;
    label: string;
  } | null>(null);

  const handleRevert = (entry: BookHistoryEntry, field?: string) => {
    const label = field ? getHistoryFieldLabel(field) : 'all metadata fields from this change';
    setPendingRevert({ entry, field, label });
  };

  const confirmRevert = async () => {
    if (!pendingRevert) return;
    const { entry, field } = pendingRevert;
    const key = field ? `${entry.id}:${field}` : entry.id;
    setBusyKey(key);
    setActionError(null);
    setNotice(null);
    try {
      const res = await api.revertBookHistory(bookId, entry.id, {
        ...(field ? { fields: [field] } : {}),
        writeSidecar: true,
      });
      setNotice(`Reverted ${res.revertedFields.map((f) => getHistoryFieldLabel(f)).join(', ')}.`);
      setPendingRevert(null);
      onReverted();
      await queryClient.invalidateQueries({ queryKey: queryKeys.books.history(bookId) });
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Failed to revert change');
      setPendingRevert(null);
    } finally {
      setBusyKey(null);
    }
  };

  const handleClearBookHistory = async () => {
    setClearing(true);
    setActionError(null);
    setNotice(null);
    try {
      await api.clearBookHistory(bookId);
      await queryClient.invalidateQueries({ queryKey: queryKeys.books.history(bookId) });
      setNotice('Book history cleared.');
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Failed to clear book history');
    } finally {
      setClearing(false);
    }
  };

  return {
    entries,
    total,
    enabled,
    loading,
    loadingMore,
    busyKey,
    clearing,
    error,
    notice,
    isBusy,
    loadMore: async () => {
      await historyQuery.fetchNextPage();
    },
    handleRevert,
    pendingRevert,
    cancelRevert: () => setPendingRevert(null),
    confirmRevert,
    handleClearBookHistory,
  };
}

function HistoryCoverThumb({
  bookId,
  hash,
  fallbackLabel,
  strike,
}: {
  bookId: string;
  hash: unknown;
  fallbackLabel: string;
  strike?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const hashStr = typeof hash === 'string' && hash.trim().length > 0 ? hash.trim() : null;

  if (!hashStr || failed) {
    return (
      <span
        className={`text-[11px] ${strike ? 'text-red-300/85 line-through' : 'text-emerald-300/90'}`}
      >
        {fallbackLabel}
      </span>
    );
  }

  return (
    <img
      src={`/api/books/${encodeURIComponent(bookId)}/history/covers/${encodeURIComponent(hashStr)}`}
      alt={fallbackLabel}
      loading="lazy"
      onError={() => setFailed(true)}
      className="h-14 w-14 rounded-md border border-stone-700/80 object-cover bg-stone-900"
    />
  );
}

function BookHistoryBody({
  bookId,
  entries,
  total,
  enabled,
  loading,
  loadingMore,
  busyKey,
  error,
  notice,
  isBusy,
  onRevert,
  onLoadMore,
}: {
  bookId: string;
  entries: BookHistoryEntry[];
  total: number;
  enabled: boolean;
  loading: boolean;
  loadingMore: boolean;
  busyKey: string | null;
  error: string | null;
  notice: string | null;
  isBusy: boolean;
  onRevert: (entry: BookHistoryEntry, field?: string) => Promise<void> | void;
  onLoadMore: () => Promise<void>;
}) {
  return (
    <div className="space-y-3">
      {!enabled && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
          Book change history recording is currently turned off in Admin settings. Existing entries
          are shown below, but new changes are not being recorded.
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-200">
          {error}
        </div>
      )}

      {notice && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-200">
          {notice}
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center py-10 text-stone-400">
          <Loader2 className="h-5 w-5 animate-spin" />
        </div>
      ) : entries.length === 0 ? (
        <div className="rounded-xl border border-stone-800/80 bg-stone-950/40 px-4 py-8 text-center">
          <p className="text-sm font-medium text-stone-300">No changes recorded yet</p>
          <p className="mt-1 text-xs text-stone-500">
            {enabled
              ? 'Future metadata, cover, file, and scan changes to this book will appear here.'
              : 'Enable Book Change History in Admin settings to start recording changes.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {entries.map((entry) => {
            const revertibleChanges = entry.changes.filter((c) => c.revertible);
            const revertingAll = busyKey === entry.id;
            const sourceBadge = getHistorySourceBadge(entry);
            return (
              <div
                key={entry.id}
                className="rounded-xl border border-stone-800/90 bg-stone-950/50 p-3.5"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center rounded-md bg-stone-800 px-2 py-0.5 text-[11px] font-medium text-amber-300">
                        {ACTION_LABELS[entry.action] ?? entry.action}
                      </span>
                      {sourceBadge && (
                        <span className="inline-flex items-center rounded-md theme-accent-2-pill px-1.5 py-0.5 text-[10px] font-medium">
                          {sourceBadge}
                        </span>
                      )}
                      <span className="text-xs text-stone-400">
                        {formatTimestamp(entry.createdAt)}
                      </span>
                      {entry.actorUsername && (
                        <span className="text-xs text-stone-500">by {entry.actorUsername}</span>
                      )}
                    </div>
                    <p className="mt-1.5 text-xs font-medium text-stone-200">{entry.summary}</p>
                  </div>

                  {revertibleChanges.length > 0 && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void onRevert(entry)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1 text-[11px] font-medium text-stone-200 transition hover:border-amber-500/50 hover:text-amber-300 disabled:opacity-50"
                    >
                      {revertingAll ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <RotateCcw className="h-3 w-3" />
                      )}
                      Revert all
                    </button>
                  )}
                </div>

                {entry.changes.length > 0 && (
                  <div className="mt-2.5 divide-y divide-stone-800/70 rounded-lg border border-stone-800/80 bg-stone-900/60">
                    {entry.changes.map((ch: BookHistoryChange, idx: number) => {
                      const fieldBusy = busyKey === `${entry.id}:${ch.field}`;
                      const display = formatHistoryChangeDisplay(ch);
                      return (
                        <div
                          key={`${entry.id}-${ch.field}-${idx}`}
                          className="flex flex-col gap-1.5 px-3 py-2 text-xs sm:flex-row sm:items-start sm:justify-between"
                        >
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="font-medium text-stone-300">
                              {getHistoryFieldLabel(ch.field)}
                            </div>
                            {ch.field === 'coverHash' && display.kind === 'diff' ? (
                              <div className="mt-1 flex items-center gap-2">
                                <HistoryCoverThumb
                                  bookId={bookId}
                                  hash={ch.before}
                                  fallbackLabel={display.before}
                                  strike
                                />
                                <span className="text-stone-500">→</span>
                                <HistoryCoverThumb
                                  bookId={bookId}
                                  hash={ch.after}
                                  fallbackLabel={display.after}
                                />
                              </div>
                            ) : display.kind === 'detail' ? (
                              <div
                                className={`break-words text-[11px] ${
                                  display.tone === 'removed'
                                    ? 'text-red-300/85'
                                    : display.tone === 'added'
                                      ? 'text-emerald-300/90'
                                      : 'text-stone-300'
                                }`}
                              >
                                {display.value}
                              </div>
                            ) : (
                              <div className="flex flex-col gap-0.5 text-[11px] sm:flex-row sm:flex-wrap sm:items-baseline sm:gap-1.5">
                                <span className="break-words text-red-300/85 line-through">
                                  {display.before}
                                </span>
                                <span className="hidden text-stone-500 sm:inline">→</span>
                                <span className="break-words text-emerald-300/90">
                                  {display.after}
                                </span>
                              </div>
                            )}
                          </div>

                          {ch.revertible && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void onRevert(entry, ch.field)}
                              className="inline-flex shrink-0 items-center gap-1 self-start rounded-md border border-stone-700/80 px-2 py-1 text-[11px] text-stone-300 transition hover:border-amber-500/50 hover:text-amber-300 disabled:opacity-50"
                            >
                              {fieldBusy ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <RotateCcw className="h-3 w-3" />
                              )}
                              Revert
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}

          <LoadMoreSentinel
            hasMore={entries.length < total}
            loading={loadingMore}
            onLoadMore={() => void onLoadMore()}
            label={`Load more (${entries.length} of ${total})`}
          />
        </div>
      )}
    </div>
  );
}

interface ClearBookHistoryConfirmModalProps {
  bookTitle: string;
  entryCount: number | null;
  clearing: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}

function ClearBookHistoryConfirmModal({
  bookTitle,
  entryCount,
  clearing,
  onClose,
  onConfirm,
}: ClearBookHistoryConfirmModalProps) {
  const handleConfirm = async () => {
    await onConfirm();
    onClose();
  };

  const countLabel =
    entryCount !== null && entryCount > 0
      ? `all ${entryCount} recorded change history ${entryCount === 1 ? 'entry' : 'entries'}`
      : 'all recorded change history';

  return (
    <Modal
      onClose={onClose}
      disableClose={clearing}
      ariaLabelledBy="clear-book-history-dialog-title"
      panelClassName="max-w-sm rounded-2xl border border-stone-800 bg-stone-900 shadow-2xl"
    >
      <div className="flex shrink-0 items-center justify-between border-b border-stone-800 px-5 py-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-rose-500/15 text-rose-400">
            <Trash2 className="h-4 w-4" />
          </div>
          <h2
            id="clear-book-history-dialog-title"
            className="text-base font-semibold text-stone-100"
          >
            Clear Change History?
          </h2>
        </div>
        <button
          type="button"
          disabled={clearing}
          onClick={onClose}
          aria-label="Close clear history confirmation"
          className="rounded-lg p-1.5 text-stone-400 transition hover:bg-stone-800 hover:text-stone-100 disabled:opacity-50"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-5 py-4 text-xs leading-relaxed text-stone-300">
        <p>
          Permanently remove {countLabel} for{' '}
          <span className="font-semibold text-stone-100">{bookTitle}</span>?
        </p>
        <p className="text-stone-400">
          This cannot be undone, but it will not alter the book&apos;s current metadata or files.
        </p>
      </div>

      <div className="flex shrink-0 items-center justify-end gap-2 border-t border-stone-800 bg-stone-950/60 px-5 py-3.5">
        <button
          type="button"
          disabled={clearing}
          onClick={onClose}
          className="rounded-xl border border-stone-700 bg-stone-900 px-4 py-2 text-xs font-medium text-stone-300 transition hover:bg-stone-800 disabled:opacity-50"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={clearing}
          onClick={() => void handleConfirm()}
          className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-rose-500 disabled:opacity-50"
        >
          {clearing ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Trash2 className="h-3.5 w-3.5" />
          )}
          {clearing ? 'Clearing…' : 'Clear History'}
        </button>
      </div>
    </Modal>
  );
}

export function BookHistoryAccordion({
  bookId,
  bookTitle,
  refreshKey,
  defaultOpen = false,
  onReverted,
}: BookHistoryAccordionProps) {
  const [open, setOpen] = useState(defaultOpen);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const {
    entries,
    total,
    enabled,
    loading,
    loadingMore,
    busyKey,
    clearing,
    error,
    notice,
    isBusy,
    loadMore,
    handleRevert,
    pendingRevert,
    cancelRevert,
    confirmRevert,
    handleClearBookHistory,
  } = useBookHistory({
    bookId,
    active: open,
    refreshKey,
    onReverted,
  });

  return (
    <div className="rounded-xl border border-stone-800/90 bg-stone-900/70">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition hover:bg-stone-800/40 ${
          open ? 'rounded-t-xl' : 'rounded-xl'
        }`}
      >
        <div className="flex items-center gap-2.5">
          <History className="h-4 w-4 shrink-0 text-amber-400" />
          <span className="text-sm font-semibold text-stone-100">Change History</span>
          {total !== null && (
            <span className="rounded-full bg-stone-800 px-2.5 py-0.5 text-xs font-medium text-stone-300">
              {total}
            </span>
          )}
        </div>
        {open ? (
          <ChevronUp className="h-4 w-4 text-stone-400" />
        ) : (
          <ChevronDown className="h-4 w-4 text-stone-400" />
        )}
      </button>

      {open && (
        <div className="border-t border-stone-800/80 p-4">
          {total !== null && total > 0 && (
            <div className="mb-3 flex justify-end">
              <button
                type="button"
                disabled={isBusy}
                onClick={() => setConfirmClearOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 px-2.5 py-1.5 text-xs font-medium text-stone-300 transition hover:border-red-500/50 hover:bg-red-500/10 hover:text-red-300 disabled:opacity-50"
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
          <BookHistoryBody
            bookId={bookId}
            entries={entries}
            total={total ?? 0}
            enabled={enabled}
            loading={loading}
            loadingMore={loadingMore}
            busyKey={busyKey}
            error={error}
            notice={notice}
            isBusy={isBusy}
            onRevert={handleRevert}
            onLoadMore={loadMore}
          />
        </div>
      )}

      {confirmClearOpen && (
        <ClearBookHistoryConfirmModal
          bookTitle={bookTitle}
          entryCount={total}
          clearing={clearing}
          onClose={() => setConfirmClearOpen(false)}
          onConfirm={handleClearBookHistory}
        />
      )}

      {pendingRevert && (
        <ConfirmModal
          title="Revert Metadata Change?"
          message={
            <>
              Revert <span className="font-semibold text-stone-100">{pendingRevert.label}</span> to
              its previous value?
            </>
          }
          confirmLabel="Revert"
          confirmingLabel="Reverting…"
          tone="warning"
          icon={<RotateCcw className="h-4 w-4" />}
          busy={busyKey !== null}
          onConfirm={confirmRevert}
          onClose={cancelRevert}
        />
      )}
    </div>
  );
}
