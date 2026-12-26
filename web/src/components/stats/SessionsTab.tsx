import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clock,
  Headphones,
  Loader2,
  Search,
  Timer,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../lib/api';
import { formatClock, formatDurationLong, formatRelativeTime } from '../../lib/format';
import type { ListeningSessionItem, StatsRange } from '../../types/api';
import { BookCover } from '../library/BookCover';
import { ClearableInput } from '../ui/ClearableInput';
import { ConfirmModal } from '../ui/ConfirmModal';
import { DateInput } from '../ui/DateInput';

interface SessionsTabProps {
  libraryId?: string;
  range: StatsRange;
  dateFilter: string | null;
  timeZone: string;
  refreshToken?: number;
  onDateFilterChange: (date: string | null) => void;
  onSessionDeleted: () => void;
}

const PAGE_SIZE = 20;

function formatDateChip(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  if (!y || !m || !d) return dateKey;
  return new Date(Date.UTC(y, m - 1, d, 12, 0, 0)).toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export function SessionsTab({
  libraryId,
  range,
  dateFilter,
  timeZone,
  refreshToken = 0,
  onDateFilterChange,
  onSessionDeleted,
}: SessionsTabProps) {
  const [items, setItems] = useState<ListeningSessionItem[]>([]);
  const [total, setTotal] = useState(0);
  const [totalDurationSec, setTotalDurationSec] = useState(0);
  const [avgDurationSec, setAvgDurationSec] = useState(0);
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [sessionToDelete, setSessionToDelete] = useState<ListeningSessionItem | null>(null);
  const loadSeqRef = useRef(0);

  useEffect(() => {
    return () => {
      loadSeqRef.current += 1;
    };
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
      setPage(0);
    }, 220);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    setPage(0);
  }, [libraryId, range, dateFilter]);

  const loadPage = useCallback(
    async (pageIdx: number) => {
      const seq = ++loadSeqRef.current;
      setLoading(true);
      setError(null);
      try {
        const res = await api.listListeningSessions({
          libraryId,
          date: dateFilter ?? undefined,
          range: dateFilter ? undefined : range,
          tz: timeZone,
          q: debouncedQuery || undefined,
          limit: PAGE_SIZE,
          offset: pageIdx * PAGE_SIZE,
          minDurationSec: 1,
        });
        if (loadSeqRef.current !== seq) return;
        setItems(res.items);
        setTotal(res.total);
        setTotalDurationSec(res.totalDurationSec ?? 0);
        setAvgDurationSec(res.avgDurationSec ?? 0);
      } catch (err) {
        if (loadSeqRef.current !== seq) return;
        setError(err instanceof Error ? err.message : 'Failed to load listening sessions');
      } finally {
        if (loadSeqRef.current === seq) {
          setLoading(false);
        }
      }
    },
    [dateFilter, debouncedQuery, libraryId, range, timeZone]
  );

  useEffect(() => {
    void loadPage(page);
  }, [loadPage, page, refreshToken]);

  const handleConfirmDelete = async () => {
    if (!sessionToDelete) return;
    await api.deleteListeningSession(sessionToDelete.id);
    setSessionToDelete(null);
    onSessionDeleted();
    if (items.length <= 1 && page > 0) {
      setPage(page - 1);
    } else {
      await loadPage(page);
    }
  };

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="space-y-4">
      {/* Summary Strip */}
      <div className="grid grid-cols-3 gap-3">
        <div className="rounded-2xl border border-stone-800/80 bg-stone-900/50 p-3.5">
          <div className="inline-flex items-center gap-1.5 text-xs font-medium text-stone-400">
            <Headphones className="h-3.5 w-3.5 text-amber-400" />
            <span>Sessions</span>
          </div>
          <p className="mt-1 text-xl font-extrabold text-stone-50">{total.toLocaleString()}</p>
        </div>
        <div className="rounded-2xl border border-stone-800/80 bg-stone-900/50 p-3.5">
          <div className="inline-flex items-center gap-1.5 text-xs font-medium text-stone-400">
            <Clock className="h-3.5 w-3.5 theme-accent-2-text" />
            <span>Total Time</span>
          </div>
          <p className="mt-1 text-xl font-extrabold text-stone-50">
            {formatDurationLong(totalDurationSec)}
          </p>
        </div>
        <div className="rounded-2xl border border-stone-800/80 bg-stone-900/50 p-3.5">
          <div className="inline-flex items-center gap-1.5 text-xs font-medium text-stone-400">
            <Timer className="h-3.5 w-3.5 text-sky-400" />
            <span>Avg Length</span>
          </div>
          <p className="mt-1 text-xl font-extrabold text-stone-50">
            {avgDurationSec > 0 ? formatDurationLong(avgDurationSec) : '—'}
          </p>
        </div>
      </div>

      {/* Filter Bar */}
      <section className="space-y-4 rounded-2xl border border-stone-800/80 bg-stone-900/50 p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 z-10 h-3.5 w-3.5 -translate-y-1/2 text-stone-500" />
            <ClearableInput
              id="stats-sessions-search"
              name="q"
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              onClear={() => setSearchInput('')}
              placeholder="Search by book title or author..."
              aria-label="Search listening sessions"
              className="w-full rounded-xl border border-stone-800 bg-stone-950 py-2 pl-9 pr-8 text-xs text-stone-100 placeholder:text-stone-500 focus:border-amber-500 focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-2">
            <label htmlFor="stats-sessions-date" className="sr-only">
              Filter sessions by date
            </label>
            <DateInput
              id="stats-sessions-date"
              name="date"
              iconSize="sm"
              value={dateFilter ?? ''}
              onChange={(e) => onDateFilterChange(e.target.value || null)}
              className="min-h-[30px] rounded-xl border border-stone-800 bg-stone-950 py-1.5 pl-3 text-xs font-medium text-stone-200 focus:border-amber-500 focus:outline-none"
            />
            {dateFilter && (
              <button
                type="button"
                onClick={() => onDateFilterChange(null)}
                className="inline-flex items-center gap-1 rounded-xl border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-xs font-semibold text-amber-300 transition hover:bg-amber-500/20"
              >
                <Calendar className="h-3 w-3" />
                <span>{formatDateChip(dateFilter)}</span>
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>

        {error && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-950/40 px-3.5 py-2.5 text-xs text-rose-200">
            {error}
          </div>
        )}

        {loading && items.length === 0 ? (
          <div className="flex items-center justify-center py-12 text-stone-400">
            <Loader2 className="h-5 w-5 animate-spin" />
          </div>
        ) : items.length === 0 ? (
          <div className="rounded-xl border border-dashed border-stone-800 bg-stone-950/40 px-4 py-12 text-center text-sm text-stone-500">
            No listening sessions match your current filters.
          </div>
        ) : (
          <ol className="divide-y divide-stone-800/70">
            {items.map((session) => (
              <li
                key={session.id}
                className="flex items-center justify-between gap-3 py-3 first:pt-1 last:pb-1"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <div className="h-11 w-11 shrink-0 overflow-hidden rounded-lg border border-stone-800 bg-stone-900">
                    <BookCover
                      title={session.bookTitle}
                      author={session.bookAuthor}
                      coverUrl={session.coverUrl}
                    />
                  </div>
                  <div className="min-w-0">
                    {session.bookId ? (
                      <Link
                        to={`/books/${session.bookId}`}
                        className="block truncate text-sm font-semibold text-stone-100 transition hover:text-amber-300"
                      >
                        {session.bookTitle}
                      </Link>
                    ) : (
                      <p className="truncate text-sm font-semibold text-stone-200">
                        {session.bookTitle}
                      </p>
                    )}
                    <p className="truncate text-xs text-stone-400">
                      {session.bookAuthor ? `${session.bookAuthor} • ` : ''}
                      <span title={new Date(session.startedAt).toLocaleString()}>
                        {new Date(session.startedAt).toLocaleDateString(undefined, {
                          month: 'short',
                          day: 'numeric',
                          year: 'numeric',
                        })}{' '}
                        ({formatRelativeTime(session.endedAt)})
                      </span>
                    </p>
                    <p className="mt-0.5 text-[11px] text-stone-500">
                      {formatClock(session.startPositionSec)} →{' '}
                      {formatClock(session.endPositionSec)}
                      {session.playbackRate !== 1
                        ? ` • ${session.playbackRate.toFixed(2).replace(/\.?0+$/, '')}x`
                        : ''}
                    </p>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-2.5">
                  <span className="text-sm font-bold text-stone-100">
                    {formatDurationLong(session.timeListeningSec)}
                  </span>
                  <button
                    type="button"
                    onClick={() => setSessionToDelete(session)}
                    aria-label={`Delete listening session for ${session.bookTitle}`}
                    title="Delete session"
                    className="rounded-lg p-1.5 text-stone-500 transition hover:bg-rose-500/15 hover:text-rose-300"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </li>
            ))}
          </ol>
        )}

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="flex items-center justify-between border-t border-stone-800/70 pt-3 text-xs text-stone-400">
            <span>
              Page {page + 1} of {totalPages}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={page === 0 || loading}
                onClick={() => setPage((p) => Math.max(0, p - 1))}
                className="inline-flex items-center gap-1 rounded-lg border border-stone-800 bg-stone-950 px-2.5 py-1 font-medium text-stone-200 transition hover:bg-stone-800 disabled:opacity-40"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                Prev
              </button>
              <button
                type="button"
                disabled={page + 1 >= totalPages || loading}
                onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                className="inline-flex items-center gap-1 rounded-lg border border-stone-800 bg-stone-950 px-2.5 py-1 font-medium text-stone-200 transition hover:bg-stone-800 disabled:opacity-40"
              >
                Next
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
      </section>

      {sessionToDelete && (
        <ConfirmModal
          title="Delete Listening Session"
          message={
            <>
              Remove the{' '}
              <span className="font-semibold text-stone-100">
                {formatDurationLong(sessionToDelete.timeListeningSec)}
              </span>{' '}
              session for{' '}
              <span className="font-semibold text-stone-100">{sessionToDelete.bookTitle}</span>?
              This will update your listening stats immediately.
            </>
          }
          confirmLabel="Delete Session"
          confirmingLabel="Deleting..."
          tone="danger"
          onConfirm={handleConfirmDelete}
          onClose={() => setSessionToDelete(null)}
        />
      )}
    </div>
  );
}
