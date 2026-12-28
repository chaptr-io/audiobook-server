import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  FolderX,
  Loader2,
  Trash2,
  X,
} from 'lucide-react';
import { memo, useCallback, useDeferredValue, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { getBookSeriesSequence, SeriesSequenceBadge } from '../components/library/BookCard';
import { BookCover } from '../components/library/BookCover';
import { Modal } from '../components/ui/Modal';
import { SortDropdown, type SortDropdownOption } from '../components/ui/SortDropdown';
import { PageHeader } from '../components/ui/PageHeader';
import { ApiError, api } from '../lib/api';
import { formatRelativeTime } from '../lib/format';
import type { SortDirection } from '../lib/sort';
import {
  computeGridColumnCount,
  useContainerWidth,
  useVariableWindowVirtualizer,
  useWindowVirtualizer,
} from '../lib/useWindowVirtualizer';
import type { BatchJob, BookWithMissingTracks, MissingBookSummary } from '../types/api';

type IssuesSortField = 'title' | 'author' | 'missing';

const ISSUES_SORT_OPTIONS: Array<SortDropdownOption<IssuesSortField>> = [
  { value: 'title', label: 'Title', defaultDirection: 'asc' },
  { value: 'author', label: 'Author', defaultDirection: 'asc' },
  { value: 'missing', label: 'Missing Date', defaultDirection: 'desc' },
];

interface IssuesPageProps {
  libraryId?: string;
  libraryName?: string;
  books: MissingBookSummary[];
  orphanedTracksCount: number;
  booksWithMissingTracks?: BookWithMissingTracks[];
  search: string;
  coverVersions: Record<string, number>;
  onLibraryChanged: () => void;
  onBatchJobStarted?: (job: BatchJob) => void;
}

type ConfirmTarget = { kind: 'all' } | { kind: 'single'; book: MissingBookSummary };

const MissingBookCard = memo(function MissingBookCard({
  book,
  coverVersion,
  purging,
  onRequestPurge,
}: {
  book: MissingBookSummary;
  coverVersion: number;
  purging: boolean;
  onRequestPurge: (book: MissingBookSummary) => void;
}) {
  return (
    <div className="group relative flex flex-col">
      <div className="relative aspect-square w-full overflow-hidden border border-rose-500/40 bg-stone-950 theme-card-elevation">
        <Link to={`/books/${book.id}`} className="block h-full w-full">
          <BookCover
            title={book.title}
            author={book.author}
            coverUrl={book.coverUrl}
            coverVersion={coverVersion}
            className="opacity-85"
          />
        </Link>

        <div className="pointer-events-none absolute inset-0 bg-black/40 opacity-0 transition-opacity duration-200 group-hover:opacity-100" />

        <SeriesSequenceBadge sequence={getBookSeriesSequence(book)} />

        {/* Bottom-left red missing badge (Audiobookshelf style) */}
        <div
          title={
            book.missingAt
              ? `Missing since ${new Date(book.missingAt).toLocaleString()}`
              : 'Missing from disk'
          }
          className="pointer-events-none absolute bottom-2.5 left-2.5 flex items-center gap-1 rounded-md bg-rose-600/95 px-2 py-0.5 text-[11px] font-bold text-white shadow-lg shadow-black/50"
        >
          <AlertCircle className="h-3.5 w-3.5" />
          <span>Missing</span>
        </div>

        {/* Bottom-right individual purge action */}
        <button
          type="button"
          disabled={purging}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onRequestPurge(book);
          }}
          title={`Permanently purge "${book.title}"`}
          aria-label={`Permanently purge ${book.title}`}
          className="absolute bottom-2.5 right-2.5 z-10 flex h-9 w-9 items-center justify-center rounded-full bg-stone-950/90 text-rose-400 ring-1 ring-rose-500/50 shadow-lg shadow-black/60 transition hover:scale-105 hover:bg-rose-600 hover:text-white disabled:opacity-50 sm:opacity-0 sm:group-hover:opacity-100"
        >
          <Trash2 className="h-4 w-4" />
        </button>
      </div>

      <div className="flex flex-1 flex-col pt-2">
        <Link
          to={`/books/${book.id}`}
          className="line-clamp-2 text-sm font-medium leading-snug text-stone-100 transition hover:text-rose-300"
        >
          {book.title}
        </Link>
        {book.author && <p className="mt-0.5 line-clamp-1 text-xs text-stone-400">{book.author}</p>}
        <p title={book.relativePath} className="mt-1 truncate font-mono text-[10px] text-stone-500">
          {book.relativePath}
        </p>
        {book.missingAt && (
          <p className="mt-0.5 text-[10px] text-rose-400/90">
            Missing {formatRelativeTime(book.missingAt)}
          </p>
        )}
      </div>
    </div>
  );
});

export function IssuesPage({
  libraryId,
  libraryName,
  books,
  orphanedTracksCount,
  booksWithMissingTracks = [],
  search,
  coverVersions,
  onLibraryChanged,
  onBatchJobStarted,
}: IssuesPageProps) {
  const [sortField, setSortField] = useState<IssuesSortField>('title');
  const [sortDir, setSortDir] = useState<SortDirection>('asc');
  const [confirmTarget, setConfirmTarget] = useState<ConfirmTarget | null>(null);
  const [purging, setPurging] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const deferredSearch = useDeferredValue(search);

  const filteredBooks = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    const list = books.filter((b) => {
      if (!q) return true;
      const haystack =
        `${b.title} ${b.subtitle ?? ''} ${b.author ?? ''} ${b.narrator ?? ''} ${b.series ?? ''} ${b.relativePath}`.toLowerCase();
      return haystack.includes(q);
    });

    list.sort((a, b) => {
      const mul = sortDir === 'asc' ? 1 : -1;
      if (sortField === 'author') {
        return (
          mul *
          ((a.author ?? 'zzz').localeCompare(b.author ?? 'zzz') || a.title.localeCompare(b.title))
        );
      }
      if (sortField === 'missing') {
        return mul * (a.missingAt ?? '').localeCompare(b.missingAt ?? '');
      }
      return mul * a.title.localeCompare(b.title);
    });

    return list;
  }, [books, deferredSearch, sortDir, sortField]);

  const handleRequestPurge = useCallback((book: MissingBookSummary) => {
    setConfirmTarget({ kind: 'single', book });
  }, []);

  const gridContainerRef = useRef<HTMLDivElement | null>(null);
  const { width: gridWidth, windowWidth } = useContainerWidth(gridContainerRef);
  const isDesktop = windowWidth >= 640;
  const columnCount = useMemo(
    () => computeGridColumnCount(gridWidth, 192, 16, 640, windowWidth),
    [gridWidth, windowWidth]
  );
  const colWidth = isDesktop && gridWidth > 0 ? 192 : gridWidth > 0 ? (gridWidth - 16) / 2 : 192;
  const rowHeight = Math.round(colWidth + 96 + 16);
  const rowCount = Math.ceil(filteredBooks.length / columnCount);

  const virtual = useWindowVirtualizer({
    count: filteredBooks.length > 0 ? rowCount : 0,
    rowHeight,
    containerRef: gridContainerRef,
    overscan: 4,
    resetKey: `${columnCount}:${filteredBooks.length}:${filteredBooks[0]?.id ?? ''}:${filteredBooks[filteredBooks.length - 1]?.id ?? ''}`,
  });

  const missingTracksContainerRef = useRef<HTMLDivElement | null>(null);
  const missingTracksVirtual = useVariableWindowVirtualizer({
    count: booksWithMissingTracks.length,
    estimateSize: (index) => 76 + (booksWithMissingTracks[index]?.missingTracks.length ?? 1) * 18,
    containerRef: missingTracksContainerRef,
    overscan: 6,
    getItemKey: (index) => booksWithMissingTracks[index]?.bookId ?? index,
  });

  const hasAnyMissing = books.length > 0 || orphanedTracksCount > 0;

  const handleConfirmPurge = async () => {
    if (!confirmTarget) return;
    setPurging(true);
    setError(null);
    try {
      if (confirmTarget.kind === 'all') {
        const job = await api.startPruneMissing(libraryId);
        onBatchJobStarted?.(job);
      } else {
        await api.pruneMissingBook(confirmTarget.book.id);
      }
      setConfirmTarget(null);
      onLibraryChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to purge missing items');
      setConfirmTarget(null);
    } finally {
      setPurging(false);
    }
  };

  return (
    <section className="space-y-5">
      <PageHeader
        innerClassName="mx-auto max-w-6xl"
        left={
          <>
            <div className="flex items-center gap-2">
              <AlertTriangle
                className={`h-4 w-4 ${hasAnyMissing ? 'text-rose-400' : 'text-stone-500'}`}
              />
              <h1 className="text-base font-bold text-stone-100">
                {search.trim()
                  ? `${filteredBooks.length} of ${books.length} ${books.length === 1 ? 'Book' : 'Books'}`
                  : `${books.length} ${books.length === 1 ? 'Book' : 'Books'}`}
              </h1>
            </div>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ring-1 ${
                hasAnyMissing
                  ? 'bg-rose-500/15 text-rose-300 ring-rose-500/30'
                  : 'theme-accent-2-pill'
              }`}
            >
              {hasAnyMissing ? 'Issues • Missing Files' : 'No Issues'}
              {libraryName ? ` • ${libraryName}` : ''}
            </span>
          </>
        }
        controls={
          <>
            {hasAnyMissing && (
              <button
                type="button"
                disabled={purging}
                onClick={() => setConfirmTarget({ kind: 'all' })}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 text-xs font-semibold text-white shadow-lg shadow-rose-950/50 transition hover:bg-rose-500 disabled:opacity-50"
              >
                {purging ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Trash2 className="h-3.5 w-3.5" />
                )}
                {books.length > 0
                  ? `Purge All ${books.length} ${books.length === 1 ? 'Book' : 'Books'}`
                  : `Purge ${orphanedTracksCount} Missing ${orphanedTracksCount === 1 ? 'Track' : 'Tracks'}`}
              </button>
            )}

            {books.length > 0 && (
              <SortDropdown
                options={ISSUES_SORT_OPTIONS}
                value={sortField}
                direction={sortDir}
                onChange={(field, dir) => {
                  setSortField(field);
                  setSortDir(dir);
                }}
              />
            )}
          </>
        }
      />

      <div className="mx-auto max-w-6xl space-y-5">
        {error && (
          <div className="flex items-center justify-between rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-300">
            <span>{error}</span>
            <button
              type="button"
              onClick={() => setError(null)}
              aria-label="Dismiss error"
              className="text-rose-300 hover:text-rose-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {hasAnyMissing && (
          <p className="text-xs text-stone-400">
            These audiobooks were soft-deleted because their audio files were not found during the
            last scan. Restore the files on disk and run a scan to recover them with listening
            progress intact, or purge them permanently from the database.
          </p>
        )}

        {orphanedTracksCount > 0 && (
          <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <p>
              There {orphanedTracksCount === 1 ? 'is' : 'are'}{' '}
              <span className="font-semibold">{orphanedTracksCount}</span> soft-deleted audio{' '}
              {orphanedTracksCount === 1 ? 'track' : 'tracks'} belonging to otherwise active
              audiobooks. Purging all missing items will clean up those missing track entries and
              recalculate book durations.
            </p>
          </div>
        )}

        {booksWithMissingTracks.length > 0 && (
          <section className="space-y-2.5">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-amber-300/90">
              Active Books with Missing Tracks ({booksWithMissingTracks.length})
            </h2>
            <div
              ref={missingTracksContainerRef}
              className="relative overflow-hidden rounded-2xl border border-stone-800/80 bg-stone-900/40"
              style={{ height: missingTracksVirtual.totalSize }}
            >
              {missingTracksVirtual.virtualItems.map((virtualRow) => {
                const item = booksWithMissingTracks[virtualRow.index];
                if (!item) return null;
                const bookHref = `/books/${item.bookId}`;
                return (
                  <div
                    key={virtualRow.key}
                    ref={missingTracksVirtual.measureElement}
                    data-index={virtualRow.index}
                    style={{
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      width: '100%',
                      transform: `translateY(${virtualRow.start - missingTracksVirtual.scrollMargin}px)`,
                    }}
                    className={`flex items-start gap-3 px-4 py-3 ${
                      virtualRow.index > 0 ? 'border-t border-stone-800/80' : ''
                    }`}
                  >
                    <Link
                      to={bookHref}
                      className="h-12 w-12 shrink-0 overflow-hidden rounded-lg border border-stone-800 bg-stone-900"
                    >
                      <BookCover
                        coverUrl={item.coverUrl}
                        title={item.title}
                        author={item.author}
                        coverVersion={coverVersions[item.bookId] ?? 0}
                        className="h-full w-full"
                      />
                    </Link>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <Link
                          to={bookHref}
                          className="truncate text-sm font-semibold text-stone-100 hover:underline"
                        >
                          {item.title}
                        </Link>
                        <span className="shrink-0 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-300">
                          {item.missingTracks.length}{' '}
                          {item.missingTracks.length === 1 ? 'missing track' : 'missing tracks'}
                        </span>
                      </div>
                      {item.author && (
                        <p className="truncate text-xs text-stone-400">{item.author}</p>
                      )}
                      <ul className="mt-1.5 space-y-0.5">
                        {item.missingTracks.map((t) => (
                          <li
                            key={t.id}
                            className="truncate font-mono text-[11px] text-stone-400"
                            title={t.relativePath}
                          >
                            {t.filename}
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Content */}
        {books.length === 0 ? (
          booksWithMissingTracks.length > 0 ? null : (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-stone-800 bg-stone-900/30 px-6 py-20 text-center">
              {orphanedTracksCount === 0 ? (
                <>
                  <CheckCircle2 className="mb-3 h-10 w-10 theme-accent-2-text opacity-80" />
                  <h3 className="text-base font-semibold text-stone-200">No library issues</h3>
                  <p className="mt-1 max-w-md text-sm text-stone-400">
                    All indexed audiobooks are present on disk. Deleted or unreachable books will
                    appear here after a library scan.
                  </p>
                </>
              ) : (
                <>
                  <FolderX className="mb-3 h-10 w-10 text-amber-400/80" />
                  <h3 className="text-base font-semibold text-stone-200">No missing audiobooks</h3>
                  <p className="mt-1 max-w-md text-sm text-stone-400">
                    Only individual missing tracks remain in active books. Use the purge button
                    above to clean them up.
                  </p>
                </>
              )}
            </div>
          )
        ) : filteredBooks.length === 0 ? (
          <div className="rounded-2xl border border-stone-800/80 bg-stone-900/30 py-14 text-center text-sm text-stone-400">
            No missing audiobooks match your search.
          </div>
        ) : (
          <div
            ref={gridContainerRef}
            style={{
              paddingTop: virtual.topPadding,
              paddingBottom: virtual.bottomPadding,
            }}
          >
            {Array.from(
              { length: Math.max(0, virtual.endIndex - virtual.startIndex + 1) },
              (_, offset) => {
                const rowIdx = virtual.startIndex + offset;
                const rowItems = filteredBooks.slice(
                  rowIdx * columnCount,
                  (rowIdx + 1) * columnCount
                );
                const rowKey = rowItems[0]?.id ?? `row-${rowIdx}`;
                return (
                  <div
                    key={rowKey}
                    style={{
                      gridTemplateColumns: isDesktop
                        ? `repeat(${columnCount}, 192px)`
                        : 'repeat(2, minmax(0, 1fr))',
                    }}
                    className={
                      rowIdx < rowCount - 1
                        ? 'mb-4 grid gap-4 overflow-visible'
                        : 'grid gap-4 overflow-visible'
                    }
                  >
                    {rowItems.map((book) => (
                      <MissingBookCard
                        key={book.id}
                        book={book}
                        coverVersion={coverVersions[book.id] ?? 0}
                        purging={purging}
                        onRequestPurge={handleRequestPurge}
                      />
                    ))}
                  </div>
                );
              }
            )}
          </div>
        )}

        {/* Confirmation modal */}
        {confirmTarget && (
          <Modal
            onClose={() => setConfirmTarget(null)}
            disableClose={purging}
            ariaLabel={
              confirmTarget.kind === 'all' ? 'Purge All Missing Items?' : 'Purge Missing Audiobook?'
            }
            panelClassName="max-w-md rounded-2xl border border-stone-800 bg-stone-950 shadow-2xl"
          >
            <div className="flex shrink-0 items-center justify-between border-b border-stone-800 px-5 py-4">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-rose-400" />
                <h3 className="text-sm font-semibold text-stone-100">
                  {confirmTarget.kind === 'all'
                    ? 'Purge All Missing Items?'
                    : 'Purge Missing Audiobook?'}
                </h3>
              </div>
              <button
                type="button"
                disabled={purging}
                onClick={() => setConfirmTarget(null)}
                aria-label="Close modal"
                className="rounded-lg p-1 text-stone-400 hover:bg-stone-800 hover:text-stone-100 disabled:opacity-50"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4 text-sm text-stone-300">
              {confirmTarget.kind === 'all' ? (
                <p>
                  This will permanently delete{' '}
                  <span className="font-semibold text-stone-100">
                    {books.length} missing {books.length === 1 ? 'audiobook' : 'audiobooks'}
                  </span>
                  {orphanedTracksCount > 0 && (
                    <>
                      {' '}
                      and{' '}
                      <span className="font-semibold text-stone-100">
                        {orphanedTracksCount} missing{' '}
                        {orphanedTracksCount === 1 ? 'track' : 'tracks'}
                      </span>
                    </>
                  )}{' '}
                  from the database, along with their cached covers and listening progress.
                </p>
              ) : (
                <>
                  <p>
                    This will permanently delete{' '}
                    <span className="font-semibold text-stone-100">
                      "{confirmTarget.book.title}"
                    </span>{' '}
                    from the database, along with its cached cover and any listening progress.
                  </p>
                  <p className="truncate rounded-lg border border-stone-800 bg-stone-900/70 px-3 py-2 font-mono text-xs text-stone-400">
                    {confirmTarget.book.relativePath}
                  </p>
                </>
              )}
              <p className="text-xs text-stone-500">
                This action cannot be undone. No files on disk are affected.
              </p>
            </div>

            <div className="flex shrink-0 items-center justify-end gap-2 border-t border-stone-800 px-5 py-3.5">
              <button
                type="button"
                disabled={purging}
                onClick={() => setConfirmTarget(null)}
                className="rounded-xl border border-stone-700 bg-stone-900 px-4 py-2 text-xs font-medium text-stone-300 transition hover:bg-stone-800 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={purging}
                onClick={() => void handleConfirmPurge()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-rose-500 disabled:opacity-50"
              >
                {purging ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Trash2 className="h-3.5 w-3.5" />
                )}
                {purging ? 'Purging…' : 'Purge Permanently'}
              </button>
            </div>
          </Modal>
        )}
      </div>
    </section>
  );
}
