import {
  ArrowDown,
  ArrowUp,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Layers,
  Minus,
} from 'lucide-react';
import type { RefObject } from 'react';
import { Link } from 'react-router-dom';
import { prefetchBookDetail } from '../../lib/book-prefetch';
import { formatBytes, formatDuration } from '../../lib/format';
import { type CollapsedSeriesGroup, getSeriesProgressSummary } from '../../lib/library-display';
import type { libraryPaths } from '../../lib/library-routes';
import { getBookProgressPct, isBookFinished, isBookInProgress } from '../../lib/progress';
import { getBookPrimarySeries, type LibrarySort, type SortDirection } from '../../lib/sort';
import { useLongPress } from '../../lib/useLongPress';
import type { BookSummary } from '../../types/api';
import { getBookSeriesSequence } from './BookCard';
import { BookCover } from './BookCover';
import { SeriesBookCountBadge, SeriesCoverGrid } from './SeriesCard';

export type LibraryListRow =
  | { kind: 'book'; key: string; book: BookSummary; indented: boolean }
  | { kind: 'series'; key: string; group: CollapsedSeriesGroup; isExpanded: boolean };

interface LibraryListTableProps {
  listContainerRef: RefObject<HTMLTableSectionElement | null>;
  listVirtual: {
    startIndex: number;
    endIndex: number;
    topPadding: number;
    bottomPadding: number;
  };
  listRows: LibraryListRow[];
  filteredBooks: BookSummary[];
  sort: LibrarySort;
  sortDir: SortDirection;
  hideAuthorFilter: boolean;
  onColumnSort: (field: LibrarySort) => void;
  activeBookId: string | null;
  isPlaying: boolean;
  selectedIds: Set<string>;
  selectionMode: boolean;
  coverVersions: Record<string, number>;
  paths: ReturnType<typeof libraryPaths>;
  onToggleSelect: (book: BookSummary, orderedBooks: BookSummary[], shiftKey: boolean) => void;
  onToggleSelectBooks: (books: BookSummary[]) => void;
  onToggleSeriesExpanded: (seriesKey: string) => void;
}

function LibraryListBookRow({
  book,
  filteredBooks,
  sort,
  isSelected,
  selectionMode,
  checkboxCellClass,
  coverVersion,
  paths,
  onToggleSelect,
  anchorId,
  indented,
  priority,
}: {
  book: BookSummary;
  filteredBooks: BookSummary[];
  sort: LibrarySort;
  isSelected: boolean;
  selectionMode: boolean;
  checkboxCellClass: string;
  coverVersion: number;
  paths: ReturnType<typeof libraryPaths>;
  onToggleSelect: (book: BookSummary, orderedBooks: BookSummary[], shiftKey: boolean) => void;
  anchorId?: string;
  indented?: boolean;
  priority?: boolean;
}) {
  const isFinished = isBookFinished(book);
  const isInProgress = isBookInProgress(book);
  const pct = getBookProgressPct(book);
  const primarySeries = getBookPrimarySeries(book);
  const seq = getBookSeriesSequence(book);
  const primaryAuthorId = book.authors[0]?.id ?? null;

  const longPressHandlers = useLongPress({
    enabled: !selectionMode,
    onLongPress: () => onToggleSelect(book, filteredBooks, false),
  });

  return (
    <tr
      id={anchorId}
      {...longPressHandlers}
      onClick={(e) => {
        if (selectionMode) {
          onToggleSelect(book, filteredBooks, e.shiftKey);
        }
      }}
      className={`group scroll-mt-24 select-none border-b border-stone-800/70 transition [-webkit-touch-callout:none] last:border-b-0 ${
        selectionMode ? 'cursor-pointer ' : ''
      }${
        isSelected
          ? 'bg-amber-500/10'
          : indented
            ? 'bg-stone-950/40 hover:bg-stone-900/70'
            : 'hover:bg-stone-900/60'
      }`}
    >
      {/* Checkbox */}
      <td className={checkboxCellClass}>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggleSelect(book, filteredBooks, e.shiftKey);
          }}
          aria-label={isSelected ? `Deselect ${book.title}` : `Select ${book.title}`}
          aria-pressed={isSelected}
          className={`flex h-5 w-5 items-center justify-center rounded-md border transition ${
            isSelected
              ? 'border-amber-400 bg-amber-400 text-stone-950'
              : 'border-stone-700 bg-stone-900 text-transparent hover:border-amber-400'
          }`}
        >
          <Check className="h-3 w-3 stroke-[3]" />
        </button>
      </td>

      {/* Cover + Title */}
      <td
        className={`py-2.5 pr-3 ${indented ? 'pl-6' : selectionMode ? 'pl-2' : 'pl-3.5 sm:pl-2'}`}
      >
        <div className="flex min-w-0 items-center gap-3">
          <Link
            to={`/books/${book.id}`}
            state={{ bookSummary: book }}
            aria-label={`Open ${book.title}`}
            onPointerDown={() => {
              if (!selectionMode) prefetchBookDetail(book.id);
            }}
            onFocus={() => {
              if (!selectionMode) prefetchBookDetail(book.id);
            }}
            onClick={(e) => {
              e.stopPropagation();
              if (selectionMode || e.shiftKey) {
                e.preventDefault();
                onToggleSelect(book, filteredBooks, e.shiftKey);
              }
            }}
            className="relative block h-11 w-11 shrink-0 overflow-hidden bg-stone-950 shadow ring-1 ring-stone-800 transition hover:ring-amber-400/70"
          >
            <BookCover
              title={book.title}
              author={book.author}
              coverUrl={book.coverUrl}
              coverVersion={coverVersion}
              priority={priority}
            />
          </Link>
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-center gap-1.5">
              {seq && (
                <span
                  className={`shrink-0 rounded-full bg-stone-800 px-1.5 py-0.5 font-mono text-[10px] font-medium text-amber-300/90 ${
                    indented ? '' : 'lg:hidden'
                  }`}
                >
                  #{seq}
                </span>
              )}
              <Link
                to={`/books/${book.id}`}
                state={{ bookSummary: book }}
                onPointerDown={() => {
                  if (!selectionMode) prefetchBookDetail(book.id);
                }}
                onFocus={() => {
                  if (!selectionMode) prefetchBookDetail(book.id);
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  if (selectionMode || e.shiftKey) {
                    e.preventDefault();
                    onToggleSelect(book, filteredBooks, e.shiftKey);
                  }
                }}
                className="block min-w-0 truncate text-sm font-medium text-stone-100 hover:text-amber-300"
              >
                {book.title}
              </Link>
            </div>
            <div className="mt-0.5 flex min-w-0 items-center gap-x-2 text-xs text-stone-400">
              {book.author && <span className="truncate sm:hidden">{book.author}</span>}
              {book.subtitle && (
                <span className="hidden truncate text-[11px] text-stone-500 sm:inline">
                  {book.subtitle}
                </span>
              )}
            </div>
          </div>
        </div>
      </td>

      {/* Author */}
      <td className="hidden max-w-[180px] px-3 py-2.5 text-xs text-stone-300 sm:table-cell">
        {book.author ? (
          primaryAuthorId ? (
            <Link
              to={paths.authorDetail(primaryAuthorId)}
              onClick={(e) => e.stopPropagation()}
              className="line-clamp-1 hover:text-amber-300"
            >
              {book.author}
            </Link>
          ) : (
            <span className="line-clamp-1">{book.author}</span>
          )
        ) : (
          <span className="text-stone-600">—</span>
        )}
      </td>

      {/* Series */}
      <td className="hidden max-w-[190px] px-3 py-2.5 text-xs text-stone-400 lg:table-cell">
        {primarySeries.name ? (
          <div className="flex items-center gap-1.5">
            {primarySeries.id ? (
              <Link
                to={paths.seriesDetail(primarySeries.id)}
                onClick={(e) => e.stopPropagation()}
                className="line-clamp-1 hover:text-amber-300"
              >
                {primarySeries.name}
              </Link>
            ) : (
              <span className="line-clamp-1">{primarySeries.name}</span>
            )}
            {seq && (
              <span className="shrink-0 rounded-full bg-stone-800 px-1.5 py-0.5 text-[10px] font-medium text-stone-300">
                #{seq}
              </span>
            )}
          </div>
        ) : (
          <span className="text-stone-600">—</span>
        )}
      </td>

      {/* Published Year */}
      <td className="hidden whitespace-nowrap px-3 py-2.5 text-xs tabular-nums text-stone-400 xl:table-cell">
        {book.publishedYear ?? <span className="text-stone-600">—</span>}
      </td>

      {/* Size */}
      <td
        className={`whitespace-nowrap py-2.5 pl-2 pr-3 text-right text-xs tabular-nums text-stone-400 ${
          sort === 'size' ? 'table-cell' : 'hidden xl:table-cell'
        }`}
      >
        {book.sizeBytes > 0 ? (
          formatBytes(book.sizeBytes)
        ) : (
          <span className="text-stone-600">—</span>
        )}
      </td>

      {/* Length */}
      <td className="whitespace-nowrap py-2.5 pl-2 pr-3 text-right text-xs tabular-nums text-stone-300">
        {book.durationSec > 0 ? formatDuration(book.durationSec) : '—'}
      </td>

      {/* Progress */}
      <td className="hidden w-32 py-2.5 pl-3 pr-4 md:table-cell">
        {isFinished ? (
          <span className="theme-accent-2-pill inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium">
            <CheckCircle2 className="h-3 w-3" />
            Finished
          </span>
        ) : isInProgress ? (
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] text-amber-300">
              <span>In progress</span>
              {pct > 0 && <span className="tabular-nums">{pct}%</span>}
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-stone-800">
              <div
                className="h-full rounded-full bg-amber-400"
                style={{ width: `${Math.max(2, pct)}%` }}
              />
            </div>
          </div>
        ) : (
          <span className="text-[11px] text-stone-500">Unread</span>
        )}
      </td>
    </tr>
  );
}

function LibraryListSeriesRow({
  entry,
  isExpanded,
  sort,
  allSelected,
  someSelected,
  selectionMode,
  checkboxCellClass,
  isActiveSeries,
  isPlaying,
  coverVersions,
  paths,
  priority,
  onToggleSelectBooks,
  onToggleSeriesExpanded,
}: {
  entry: CollapsedSeriesGroup;
  isExpanded: boolean;
  sort: LibrarySort;
  allSelected: boolean;
  someSelected: boolean;
  selectionMode: boolean;
  checkboxCellClass: string;
  isActiveSeries: boolean;
  isPlaying: boolean;
  coverVersions: Record<string, number>;
  paths: ReturnType<typeof libraryPaths>;
  priority: boolean;
  onToggleSelectBooks: (books: BookSummary[]) => void;
  onToggleSeriesExpanded: (seriesKey: string) => void;
}) {
  const progress = getSeriesProgressSummary(entry.books);
  const targetUrl = entry.seriesId ? paths.seriesDetail(entry.seriesId) : paths.series;

  const longPressHandlers = useLongPress({
    enabled: !selectionMode,
    onLongPress: () => onToggleSelectBooks(entry.books),
  });

  return (
    <tr
      {...longPressHandlers}
      onClick={() => {
        if (selectionMode) {
          onToggleSelectBooks(entry.books);
        } else {
          onToggleSeriesExpanded(entry.key);
        }
      }}
      className={`cursor-pointer scroll-mt-24 select-none border-b border-stone-800/70 transition [-webkit-touch-callout:none] last:border-b-0 ${
        allSelected ? 'bg-amber-500/10' : 'bg-stone-900/40 hover:bg-stone-900/80'
      }`}
    >
      <td className={checkboxCellClass}>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggleSelectBooks(entry.books);
          }}
          aria-label={
            allSelected
              ? `Deselect all books in ${entry.name}`
              : `Select all books in ${entry.name}`
          }
          className={`flex h-5 w-5 items-center justify-center rounded-md border transition ${
            allSelected
              ? 'border-amber-400 bg-amber-400 text-stone-950'
              : someSelected
                ? 'border-amber-400 bg-stone-900 text-amber-400'
                : 'border-stone-700 bg-stone-900 text-transparent hover:border-amber-400'
          }`}
        >
          {someSelected ? (
            <Minus className="h-3 w-3 stroke-[3]" />
          ) : (
            <Check className="h-3 w-3 stroke-[3]" />
          )}
        </button>
      </td>
      <td className={`py-2.5 pr-3 ${selectionMode ? 'pl-2' : 'pl-2.5 sm:pl-2'}`}>
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleSeriesExpanded(entry.key);
            }}
            aria-expanded={isExpanded}
            aria-label={isExpanded ? 'Collapse series' : 'Expand series'}
            className="shrink-0 rounded-md p-1 text-stone-400 hover:bg-stone-800 hover:text-stone-100"
          >
            {isExpanded ? (
              <ChevronDown className="h-4 w-4" />
            ) : (
              <ChevronRight className="h-4 w-4" />
            )}
          </button>
          <Link
            to={targetUrl}
            aria-label={`Open ${entry.name} series`}
            onClick={(e) => {
              e.stopPropagation();
              if (selectionMode || e.shiftKey) {
                e.preventDefault();
                onToggleSelectBooks(entry.books);
              }
            }}
            className="relative block h-11 w-11 shrink-0 overflow-hidden bg-stone-950 shadow ring-1 ring-amber-500/30 transition hover:ring-amber-400"
          >
            <SeriesCoverGrid
              books={entry.books}
              coverVersions={coverVersions}
              compact
              priority={priority}
            />
            <SeriesBookCountBadge
              count={entry.books.length}
              size="xs"
              className="pointer-events-none absolute bottom-0.5 right-0.5"
            />
          </Link>
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-center gap-1.5">
              <Link
                to={targetUrl}
                onClick={(e) => {
                  e.stopPropagation();
                  if (selectionMode || e.shiftKey) {
                    e.preventDefault();
                    onToggleSelectBooks(entry.books);
                  }
                }}
                className="inline-flex min-w-0 max-w-full items-center gap-1.5 text-sm font-semibold text-stone-100 hover:text-amber-300"
              >
                <Layers className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                <span className="truncate">{entry.name}</span>
              </Link>
              {isActiveSeries && (
                <span className="inline-flex shrink-0 items-center rounded-full bg-amber-400/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                  {isPlaying ? 'Playing' : 'Paused'}
                </span>
              )}
            </div>
            <p className="mt-0.5 truncate text-[11px] text-stone-400">
              Series · {entry.books.length === 1 ? '1 book' : `${entry.books.length} books`}
            </p>
          </div>
        </div>
      </td>
      <td className="hidden max-w-[180px] px-3 py-2.5 text-xs text-stone-300 sm:table-cell">
        <span className="line-clamp-1">{entry.author ?? '—'}</span>
      </td>
      <td className="hidden px-3 py-2.5 lg:table-cell">
        <SeriesBookCountBadge count={entry.books.length} surface="inline" />
      </td>
      <td className="hidden whitespace-nowrap px-3 py-2.5 text-xs tabular-nums text-stone-400 xl:table-cell">
        {entry.minPublishedKey && entry.maxPublishedKey
          ? entry.minPublishedKey.slice(0, 4) === entry.maxPublishedKey.slice(0, 4)
            ? entry.minPublishedKey.slice(0, 4)
            : `${entry.minPublishedKey.slice(0, 4)}–${entry.maxPublishedKey.slice(0, 4)}`
          : '—'}
      </td>
      <td
        className={`whitespace-nowrap py-2.5 pl-2 pr-3 text-right text-xs tabular-nums text-stone-400 ${
          sort === 'size' ? 'table-cell' : 'hidden xl:table-cell'
        }`}
      >
        {entry.totalSizeBytes > 0 ? formatBytes(entry.totalSizeBytes) : '—'}
      </td>
      <td className="whitespace-nowrap py-2.5 pl-2 pr-3 text-right text-xs tabular-nums text-stone-300">
        {entry.totalDurationSec > 0 ? formatDuration(entry.totalDurationSec) : '—'}
      </td>
      <td className="hidden w-32 py-2.5 pl-3 pr-4 md:table-cell">
        {progress.isComplete ? (
          <span className="theme-accent-2-pill inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium">
            <CheckCircle2 className="h-3 w-3" />
            Complete
          </span>
        ) : progress.hasProgress ? (
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] text-amber-300">
              <span>
                {progress.completedCount}/{entry.books.length}
              </span>
              <span className="tabular-nums">{progress.percent}%</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-stone-800">
              <div
                className="h-full rounded-full bg-amber-400"
                style={{ width: `${progress.percent}%` }}
              />
            </div>
          </div>
        ) : (
          <span className="text-[11px] text-stone-500">0/{entry.books.length}</span>
        )}
      </td>
    </tr>
  );
}

export function LibraryListTable({
  listContainerRef,
  listVirtual,
  listRows,
  filteredBooks,
  sort,
  sortDir,
  hideAuthorFilter,
  onColumnSort,
  activeBookId,
  isPlaying,
  selectedIds,
  selectionMode,
  coverVersions,
  paths,
  onToggleSelect,
  onToggleSelectBooks,
  onToggleSeriesExpanded,
}: LibraryListTableProps) {
  const checkboxCellClass = selectionMode
    ? 'w-10 py-2.5 pl-3 pr-1'
    : 'hidden w-10 py-2.5 pl-3 pr-1 sm:table-cell';

  const renderSortIcon = (field: LibrarySort) => {
    const matches = sort === field || (field === 'author' && sort === 'author_last_first');
    if (!matches) return null;
    return sortDir === 'asc' ? (
      <ArrowUp className="h-3 w-3 shrink-0 text-amber-400" />
    ) : (
      <ArrowDown className="h-3 w-3 shrink-0 text-amber-400" />
    );
  };

  return (
    <div className="overflow-hidden rounded-2xl border border-stone-800/80 bg-stone-900/30">
      <table className="w-full table-fixed border-collapse text-left">
        <thead>
          <tr className="border-b border-stone-800 bg-stone-900/80 text-[11px] font-semibold uppercase tracking-wider text-stone-400">
            <th className={checkboxCellClass}>
              <span className="sr-only">Select</span>
            </th>
            <th className={`py-2.5 pr-3 ${selectionMode ? 'pl-2' : 'pl-3.5 sm:pl-2'}`}>
              <button
                type="button"
                onClick={() => onColumnSort('title')}
                className="inline-flex items-center gap-1 hover:text-stone-100"
              >
                <span>Title</span>
                {renderSortIcon('title')}
              </button>
            </th>
            <th className="hidden w-40 px-3 py-2.5 sm:table-cell lg:w-44">
              {hideAuthorFilter ? (
                <span>Author</span>
              ) : (
                <button
                  type="button"
                  onClick={() => onColumnSort('author')}
                  className="inline-flex items-center gap-1 hover:text-stone-100"
                >
                  <span>Author</span>
                  {renderSortIcon('author')}
                </button>
              )}
            </th>
            <th className="hidden w-44 px-3 py-2.5 lg:table-cell xl:w-48">
              <span>Series</span>
            </th>
            <th className="hidden w-20 px-3 py-2.5 xl:table-cell">
              <button
                type="button"
                onClick={() => onColumnSort('published')}
                className="inline-flex items-center gap-1 hover:text-stone-100"
              >
                <span>Year</span>
                {renderSortIcon('published')}
              </button>
            </th>
            <th
              className={`w-20 py-2.5 pl-2 pr-3 text-right sm:w-24 ${
                sort === 'size' ? 'table-cell' : 'hidden xl:table-cell'
              }`}
            >
              <button
                type="button"
                onClick={() => onColumnSort('size')}
                className="inline-flex items-center gap-1 hover:text-stone-100"
              >
                <span>Size</span>
                {renderSortIcon('size')}
              </button>
            </th>
            <th className="w-[5.5rem] py-2.5 pl-2 pr-3 text-right sm:w-24">
              <button
                type="button"
                onClick={() => onColumnSort('duration')}
                className="inline-flex items-center gap-1 hover:text-stone-100"
              >
                <span>Length</span>
                {renderSortIcon('duration')}
              </button>
            </th>
            <th className="hidden w-32 py-2.5 pl-3 pr-4 md:table-cell">Progress</th>
          </tr>
        </thead>
        <tbody ref={listContainerRef}>
          {listVirtual.topPadding > 0 && (
            <tr aria-hidden="true">
              <td className="p-0" style={{ height: listVirtual.topPadding }} />
            </tr>
          )}
          {listRows.slice(listVirtual.startIndex, listVirtual.endIndex + 1).map((row, offset) => {
            const rowIdx = listVirtual.startIndex + offset;
            if (row.kind === 'book') {
              return (
                <LibraryListBookRow
                  key={row.book.id}
                  book={row.book}
                  filteredBooks={filteredBooks}
                  sort={sort}
                  isSelected={selectedIds.has(row.book.id)}
                  selectionMode={selectionMode}
                  checkboxCellClass={checkboxCellClass}
                  coverVersion={coverVersions[row.book.id] ?? 0}
                  paths={paths}
                  onToggleSelect={onToggleSelect}
                  indented={row.indented}
                  priority={rowIdx < 12}
                />
              );
            }

            const entry = row.group;
            const allSelected = entry.books.every((b) => selectedIds.has(b.id));
            const someSelected = !allSelected && entry.books.some((b) => selectedIds.has(b.id));
            const isActiveSeries = Boolean(
              activeBookId && entry.books.some((b) => b.id === activeBookId)
            );

            return (
              <LibraryListSeriesRow
                key={row.key}
                entry={entry}
                isExpanded={row.isExpanded}
                sort={sort}
                allSelected={allSelected}
                someSelected={someSelected}
                selectionMode={selectionMode}
                checkboxCellClass={checkboxCellClass}
                isActiveSeries={isActiveSeries}
                isPlaying={isPlaying}
                coverVersions={coverVersions}
                paths={paths}
                priority={rowIdx < 12}
                onToggleSelectBooks={onToggleSelectBooks}
                onToggleSeriesExpanded={onToggleSeriesExpanded}
              />
            );
          })}
          {listVirtual.bottomPadding > 0 && (
            <tr aria-hidden="true">
              <td className="p-0" style={{ height: listVirtual.bottomPadding }} />
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
