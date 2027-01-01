import {
  ArrowDown,
  ArrowUp,
  BookDashed,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Layers,
  Loader2,
  Minus,
  Trash2,
} from 'lucide-react';
import { memo, type RefObject, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { prefetchBookDetail } from '../../lib/book-prefetch';
import { formatBytes, formatDuration } from '../../lib/format';
import {
  type CollapsedSeriesGroup,
  getSeriesProgressSummary,
  type MissingBookEntry,
} from '../../lib/library-display';
import { libraryPaths } from '../../lib/library-routes';
import { getBookProgressPct, isBookFinished, isBookInProgress } from '../../lib/progress';
import {
  buildMissingBookDetailHref,
  buildMissingBookDetailPreview,
} from '../../lib/series-missing';
import { getBookPrimarySeries, type LibrarySort, type SortDirection } from '../../lib/sort';
import { useLongPress } from '../../lib/useLongPress';
import type { BookSummary } from '../../types/api';
import { getBookSeriesSequence } from './BookCard';
import { BookCover } from './BookCover';
import { SeriesBookCountBadge, SeriesCoverGrid } from './SeriesCard';

export type LibraryListRow =
  | { kind: 'book'; key: string; book: BookSummary; indented: boolean }
  | { kind: 'missing'; key: string; entry: MissingBookEntry; indented: boolean }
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
  libraryId?: string | null;
  resolveSeriesLibraryId?: (seriesId: string) => string | null;
  onToggleSelect: (book: BookSummary, orderedBooks: BookSummary[], shiftKey: boolean) => void;
  onToggleSelectBooks: (books: BookSummary[]) => void;
  onToggleSeriesExpanded: (seriesKey: string) => void;
  isAdmin?: boolean;
  removingTrackedBookId?: string | null;
  libraryNameMap?: ReadonlyMap<string, string>;
  onRemoveTrackedBook?: (id: string) => void;
}

const LibraryListBookRow = memo(function LibraryListBookRow({
  book,
  filteredBooks,
  sort,
  isSelected,
  selectionMode,
  checkboxCellClass,
  coverVersion,
  paths,
  libraryLabel,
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
  libraryLabel?: string;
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

  const navigate = useNavigate();
  const longPressHandlers = useLongPress({
    enabled: !selectionMode,
    onLongPress: () => onToggleSelect(book, filteredBooks, false),
  });

  return (
    <tr
      id={anchorId}
      {...longPressHandlers}
      onClick={(e) => {
        if (selectionMode || e.shiftKey) {
          onToggleSelect(book, filteredBooks, e.shiftKey);
          return;
        }
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        const target = e.target as HTMLElement | null;
        if (target?.closest('a, button, input, select, textarea, [role="menu"]')) return;
        void navigate(`/books/${book.id}`, { state: { bookSummary: book } });
      }}
      className={`group scroll-mt-24 cursor-pointer select-none border-b border-stone-800/70 transition [-webkit-touch-callout:none] last:border-b-0 ${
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
              {libraryLabel && (
                <span
                  title={`Library: ${libraryLabel}`}
                  className="shrink-0 rounded-full border border-stone-700/80 bg-stone-900/90 px-1.5 py-0.5 text-[10px] font-medium text-stone-300"
                >
                  {libraryLabel}
                </span>
              )}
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
});

const LibraryListMissingBookRow = memo(function LibraryListMissingBookRow({
  entry,
  sort,
  checkboxCellClass,
  indented,
  isAdmin,
  libraryId,
  removingTrackedBookId,
  onRemoveTrackedBook,
}: {
  entry: MissingBookEntry;
  sort: LibrarySort;
  checkboxCellClass: string;
  indented: boolean;
  isAdmin?: boolean;
  libraryId?: string | null;
  removingTrackedBookId?: string | null;
  onRemoveTrackedBook?: (id: string) => void;
}) {
  const { missing } = entry;
  const isUpcoming = missing.isUpcoming;
  const trackedBookId = entry.trackedBookId ?? missing.trackedBookId ?? null;
  const statusLabel = isUpcoming ? 'Upcoming' : trackedBookId ? 'Tracked' : 'Missing';
  const isRemoving = Boolean(trackedBookId) && removingTrackedBookId === trackedBookId;
  const detailHref = buildMissingBookDetailHref({
    trackedBookId,
    asin: missing.asin,
    seriesId: entry.seriesId,
    sequence: missing.sequence,
    libraryId,
  });
  const internalHref = detailHref ?? entry.seriesHref;
  const hasSafeExternalUrl = /^https?:\/\//i.test(missing.audibleUrl);
  const linkState =
    detailHref && !trackedBookId
      ? {
          missingPreview: buildMissingBookDetailPreview(missing, {
            seriesId: entry.seriesId,
            seriesName: entry.seriesName,
          }),
        }
      : undefined;

  const navigate = useNavigate();
  const [thumbFailed, setThumbFailed] = useState(false);

  const thumbnailContent =
    missing.coverUrl && !thumbFailed ? (
      <img
        src={missing.coverUrl}
        alt={missing.title}
        loading="lazy"
        decoding="async"
        onError={() => setThumbFailed(true)}
        className="h-full w-full object-cover opacity-65"
      />
    ) : (
      <div
        className={`flex h-full w-full items-center justify-center ${
          isUpcoming ? 'theme-accent-2-text' : 'text-amber-400/75'
        }`}
      >
        {isUpcoming ? <CalendarClock className="h-4 w-4" /> : <BookDashed className="h-4 w-4" />}
      </div>
    );

  return (
    <tr
      onClick={(e) => {
        if (!internalHref || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
        const target = e.target as HTMLElement | null;
        if (target?.closest('a, button, input, select, textarea, [role="menu"]')) return;
        void navigate(internalHref, linkState ? { state: linkState } : undefined);
      }}
      className={`scroll-mt-24 border-b border-stone-800/70 transition last:border-b-0 ${
        internalHref ? 'cursor-pointer ' : ''
      }${
        indented ? 'bg-stone-950/50 hover:bg-stone-900/70' : 'bg-stone-950/25 hover:bg-stone-900/60'
      }`}
    >
      {/* Checkbox slot */}
      <td className={checkboxCellClass} />

      {/* Cover + Title */}
      <td className={`py-2.5 pr-3 ${indented ? 'pl-6' : 'pl-3.5 sm:pl-2'}`}>
        <div className="flex min-w-0 items-center gap-3">
          {internalHref ? (
            <Link
              to={internalHref}
              state={linkState}
              aria-label={`Open ${missing.title}`}
              className="relative block h-11 w-11 shrink-0 overflow-hidden rounded border border-dashed border-amber-500/40 bg-stone-950/80 shadow"
            >
              {thumbnailContent}
            </Link>
          ) : hasSafeExternalUrl ? (
            <a
              href={missing.audibleUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`View ${missing.title} on Audible`}
              className="relative block h-11 w-11 shrink-0 overflow-hidden rounded border border-dashed border-amber-500/40 bg-stone-950/80 shadow"
            >
              {thumbnailContent}
            </a>
          ) : (
            <div className="relative block h-11 w-11 shrink-0 overflow-hidden rounded border border-dashed border-amber-500/40 bg-stone-950/80 shadow">
              {thumbnailContent}
            </div>
          )}
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-center gap-1.5">
              {missing.sequence && (
                <span
                  className={`shrink-0 rounded-full bg-stone-800 px-1.5 py-0.5 font-mono text-[10px] font-medium text-amber-300/90 ${
                    indented ? '' : 'lg:hidden'
                  }`}
                >
                  #{missing.sequence}
                </span>
              )}
              {internalHref ? (
                <Link
                  to={internalHref}
                  state={linkState}
                  className="block min-w-0 truncate text-sm font-medium text-stone-200 hover:text-amber-300"
                >
                  {missing.title}
                </Link>
              ) : hasSafeExternalUrl ? (
                <a
                  href={missing.audibleUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block min-w-0 truncate text-sm font-medium text-stone-200 hover:text-amber-300"
                >
                  {missing.title}
                </a>
              ) : (
                <span className="block min-w-0 truncate text-sm font-medium text-stone-200">
                  {missing.title}
                </span>
              )}
            </div>
            <div className="mt-0.5 flex min-w-0 items-center gap-x-1.5 text-[11px] text-stone-400">
              {missing.authorLabel && (
                <span className="truncate sm:hidden">{missing.authorLabel}</span>
              )}
              <span
                className={
                  isUpcoming ? 'theme-accent-2-text md:hidden' : 'text-amber-300/90 md:hidden'
                }
              >
                {statusLabel}
              </span>
            </div>
          </div>
        </div>
      </td>

      {/* Author */}
      <td className="hidden max-w-[180px] px-3 py-2.5 text-xs text-stone-300 sm:table-cell">
        {missing.authorLabel ? (
          <span className="line-clamp-1">{missing.authorLabel}</span>
        ) : (
          <span className="text-stone-600">—</span>
        )}
      </td>

      {/* Series */}
      <td className="hidden max-w-[190px] px-3 py-2.5 text-xs text-stone-400 lg:table-cell">
        {entry.seriesName ? (
          <div className="flex items-center gap-1.5">
            {entry.seriesHref ? (
              <Link
                to={entry.seriesHref}
                className="line-clamp-1 text-amber-400/90 hover:text-amber-300"
              >
                {entry.seriesName}
              </Link>
            ) : (
              <span className="line-clamp-1 text-amber-400/90">{entry.seriesName}</span>
            )}
            {missing.sequence && (
              <span className="shrink-0 rounded-full bg-stone-800 px-1.5 py-0.5 text-[10px] font-medium text-stone-300">
                #{missing.sequence}
              </span>
            )}
          </div>
        ) : (
          <span className="text-stone-600">—</span>
        )}
      </td>

      {/* Published Year */}
      <td className="hidden whitespace-nowrap px-3 py-2.5 text-xs tabular-nums text-stone-400 xl:table-cell">
        {missing.publishedYear ?? <span className="text-stone-600">—</span>}
      </td>

      {/* Size */}
      <td
        className={`whitespace-nowrap py-2.5 pl-2 pr-3 text-right text-xs tabular-nums text-stone-600 ${
          sort === 'size' ? 'table-cell' : 'hidden xl:table-cell'
        }`}
      >
        —
      </td>

      {/* Length */}
      <td className="whitespace-nowrap py-2.5 pl-2 pr-3 text-right text-xs tabular-nums text-stone-400">
        {missing.durationSec && missing.durationSec > 0 ? formatDuration(missing.durationSec) : '—'}
      </td>

      {/* Status / Actions */}
      <td className="hidden w-32 py-2.5 pl-3 pr-4 md:table-cell">
        <div className="flex items-center justify-between gap-1">
          <span
            className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${
              isUpcoming
                ? 'theme-accent-2-pill'
                : 'border border-amber-500/40 bg-amber-500/10 text-amber-300'
            }`}
          >
            {statusLabel}
          </span>
          {isAdmin && trackedBookId && onRemoveTrackedBook ? (
            <button
              type="button"
              disabled={isRemoving}
              onClick={(e) => {
                e.stopPropagation();
                onRemoveTrackedBook(trackedBookId);
              }}
              aria-label={`Remove tracked book ${missing.title}`}
              title="Remove tracked book"
              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-stone-700/70 bg-stone-900/80 text-stone-400 transition hover:border-red-500/50 hover:bg-red-500/10 hover:text-red-300 disabled:opacity-50"
            >
              {isRemoving ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Trash2 className="h-3 w-3" />
              )}
            </button>
          ) : null}
        </div>
      </td>
    </tr>
  );
});

const LibraryListSeriesRow = memo(function LibraryListSeriesRow({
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
  const isEmptySeries = entry.books.length === 0;
  const isTrackedEmpty = Boolean(entry.tracked && isEmptySeries);
  const missingItemsCount = entry.missingItems?.length ?? 0;
  const canExpand = entry.books.length + missingItemsCount > 0;

  const missingSubtitleParts: string[] = [];
  if (entry.missingCount && entry.missingCount > 0) {
    missingSubtitleParts.push(`${entry.missingCount} missing`);
  }
  if (entry.upcomingCount && entry.upcomingCount > 0) {
    missingSubtitleParts.push(`${entry.upcomingCount} upcoming`);
  }
  const subtitleText = isTrackedEmpty
    ? ['Tracked · 0 in library', ...missingSubtitleParts].join(' · ')
    : isEmptySeries
      ? ['Series', ...(missingSubtitleParts.length > 0 ? missingSubtitleParts : ['0 books'])].join(
          ' · '
        )
      : [
          `Series · ${entry.books.length === 1 ? '1 book' : `${entry.books.length} books`}`,
          ...missingSubtitleParts,
        ].join(' · ');

  const longPressHandlers = useLongPress({
    enabled: !selectionMode && !isEmptySeries,
    onLongPress: () => onToggleSelectBooks(entry.books),
  });

  return (
    <tr
      {...longPressHandlers}
      onClick={() => {
        if (!isEmptySeries && selectionMode) {
          onToggleSelectBooks(entry.books);
        } else if (canExpand) {
          onToggleSeriesExpanded(entry.key);
        }
      }}
      className={`${canExpand || (!isEmptySeries && selectionMode) ? 'cursor-pointer ' : ''}scroll-mt-24 select-none border-b border-stone-800/70 transition [-webkit-touch-callout:none] last:border-b-0 ${
        allSelected ? 'bg-amber-500/10' : 'bg-stone-900/40 hover:bg-stone-900/80'
      }`}
    >
      <td className={checkboxCellClass}>
        {isEmptySeries ? (
          <span className="inline-block h-5 w-5" aria-hidden="true" />
        ) : (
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
            aria-pressed={allSelected ? true : someSelected ? 'mixed' : false}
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
        )}
      </td>
      <td className={`py-2.5 pr-3 ${selectionMode ? 'pl-2' : 'pl-2.5 sm:pl-2'}`}>
        <div className="flex min-w-0 items-center gap-2.5">
          {canExpand ? (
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
          ) : (
            <span className="h-6 w-6 shrink-0" aria-hidden="true" />
          )}
          <Link
            to={targetUrl}
            aria-label={`Open ${entry.name} series`}
            onClick={(e) => {
              e.stopPropagation();
              if (!isEmptySeries && (selectionMode || e.shiftKey)) {
                e.preventDefault();
                onToggleSelectBooks(entry.books);
              }
            }}
            className="relative block h-11 w-11 shrink-0 overflow-hidden bg-stone-950 shadow ring-1 ring-amber-500/30 transition hover:ring-amber-400"
          >
            <SeriesCoverGrid
              books={entry.coverBooks ?? entry.books}
              coverVersions={coverVersions}
              compact
              priority={priority}
            />
            {isTrackedEmpty ? (
              <span className="pointer-events-none absolute bottom-0.5 right-0.5 rounded-full border border-amber-500/40 bg-stone-950/90 px-1 py-0.2 text-[8px] font-semibold uppercase tracking-wide text-amber-300">
                T
              </span>
            ) : isEmptySeries ? (
              <span className="pointer-events-none absolute bottom-0.5 right-0.5 rounded-full border border-amber-500/40 bg-stone-950/90 px-1 py-0.2 text-[8px] font-semibold uppercase tracking-wide text-amber-300">
                M
              </span>
            ) : (
              <SeriesBookCountBadge
                count={entry.books.length}
                size="xs"
                className="pointer-events-none absolute bottom-0.5 right-0.5"
              />
            )}
          </Link>
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-center gap-1.5">
              <Link
                to={targetUrl}
                onClick={(e) => {
                  e.stopPropagation();
                  if (!isEmptySeries && (selectionMode || e.shiftKey)) {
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
            <p className="mt-0.5 truncate text-[11px] text-stone-400">{subtitleText}</p>
          </div>
        </div>
      </td>
      <td className="hidden max-w-[180px] px-3 py-2.5 text-xs text-stone-300 sm:table-cell">
        <span className="line-clamp-1">{entry.author ?? '—'}</span>
      </td>
      <td className="hidden px-3 py-2.5 lg:table-cell">
        {isTrackedEmpty ? (
          <span className="inline-flex items-center rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-300">
            Tracked
          </span>
        ) : isEmptySeries ? (
          <span className="inline-flex items-center rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-300">
            Missing
          </span>
        ) : (
          <SeriesBookCountBadge count={entry.books.length} surface="inline" />
        )}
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
        {isTrackedEmpty ? (
          <span className="inline-flex items-center rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-300">
            Tracked
          </span>
        ) : isEmptySeries ? (
          <span className="inline-flex items-center rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-300">
            Missing
          </span>
        ) : progress.isComplete ? (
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
});

export function LibraryListTable({
  listContainerRef,
  listVirtual,
  listRows,
  filteredBooks: _filteredBooks,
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
  libraryId,
  resolveSeriesLibraryId,
  onToggleSelect,
  onToggleSelectBooks,
  onToggleSeriesExpanded,
  isAdmin = false,
  removingTrackedBookId = null,
  libraryNameMap,
  onRemoveTrackedBook,
}: LibraryListTableProps) {
  const checkboxCellClass = selectionMode
    ? 'w-10 py-2.5 pl-3 pr-1'
    : 'hidden w-10 py-2.5 pl-3 pr-1 sm:table-cell';

  const orderedListBooks = useMemo(() => {
    const out: BookSummary[] = [];
    for (const row of listRows) {
      if (row.kind === 'book') out.push(row.book);
    }
    return out;
  }, [listRows]);

  const libraryPathsCache = useMemo(() => new Map<string, ReturnType<typeof libraryPaths>>(), []);
  const getCachedPaths = (targetLibId: string | null | undefined) => {
    if (!targetLibId || targetLibId === libraryId) return paths;
    let cached = libraryPathsCache.get(targetLibId);
    if (!cached) {
      cached = libraryPaths(targetLibId);
      libraryPathsCache.set(targetLibId, cached);
    }
    return cached;
  };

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
              const libraryLabel = row.book.libraryId
                ? libraryNameMap?.get(row.book.libraryId)
                : undefined;
              const bookPaths = getCachedPaths(row.book.libraryId);
              return (
                <LibraryListBookRow
                  key={row.key}
                  book={row.book}
                  filteredBooks={orderedListBooks}
                  sort={sort}
                  isSelected={selectedIds.has(row.book.id)}
                  selectionMode={selectionMode}
                  checkboxCellClass={checkboxCellClass}
                  coverVersion={coverVersions[row.book.id] ?? 0}
                  paths={bookPaths}
                  libraryLabel={libraryLabel}
                  onToggleSelect={onToggleSelect}
                  indented={row.indented}
                  priority={rowIdx < 12}
                />
              );
            }

            if (row.kind === 'missing') {
              const missingLibId = row.entry.seriesId
                ? (resolveSeriesLibraryId?.(row.entry.seriesId) ?? libraryId)
                : libraryId;
              return (
                <LibraryListMissingBookRow
                  key={row.key}
                  entry={row.entry}
                  sort={sort}
                  checkboxCellClass={checkboxCellClass}
                  indented={row.indented}
                  isAdmin={isAdmin}
                  libraryId={missingLibId}
                  removingTrackedBookId={removingTrackedBookId}
                  onRemoveTrackedBook={onRemoveTrackedBook}
                />
              );
            }

            const entry = row.group;
            const allSelected =
              entry.books.length > 0 && entry.books.every((b) => selectedIds.has(b.id));
            const someSelected = !allSelected && entry.books.some((b) => selectedIds.has(b.id));
            const isActiveSeries = Boolean(
              activeBookId && entry.books.some((b) => b.id === activeBookId)
            );
            const seriesPaths = entry.seriesId
              ? getCachedPaths(resolveSeriesLibraryId?.(entry.seriesId) ?? libraryId)
              : paths;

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
                isPlaying={isActiveSeries && isPlaying}
                coverVersions={coverVersions}
                paths={seriesPaths}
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
