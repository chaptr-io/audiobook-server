import { AlertTriangle, ChevronDown, ChevronUp } from 'lucide-react';
import { type MouseEvent, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { formatDuration, formatPublishedDate } from '../../lib/format';
import { formatSeriesBookRef } from '../../lib/series-metadata';
import {
  buildMissingBookDetailHref,
  buildMissingBookDetailPreview,
  getMissingBookUnmonitorKey,
  type MissingSeriesBookItem,
  type SeriesGridItem,
} from '../../lib/series-missing';
import {
  computeGridColumnCount,
  useContainerWidth,
  useWindowVirtualizer,
} from '../../lib/useWindowVirtualizer';
import type { BookSummary } from '../../types/api';
import { RatingBadge } from '../shared/RatingBadge';
import { BookCard } from './BookCard';
import { BookCover } from './BookCover';
import { MissingSeriesBookCard } from './MissingSeriesBookCard';
import type { BookSelectionProps } from './selection-types';

export function CollapsibleStatusBookList({
  label,
  books,
}: {
  label: string;
  books: Array<{ id: string; title: string; sequence?: string | null }>;
}) {
  const [expanded, setExpanded] = useState(false);

  return (
    <div>
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="group inline-flex items-center gap-1.5 rounded-md text-left text-amber-300 transition hover:text-amber-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60"
      >
        <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
        <span>{label}</span>
        {expanded ? (
          <ChevronUp className="h-3.5 w-3.5 shrink-0 text-amber-400/80" />
        ) : (
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-amber-400/80" />
        )}
      </button>
      {expanded && (
        <div className="mt-1 text-xs leading-relaxed text-stone-300">
          {books.map((book, idx) => (
            <span key={book.id}>
              <Link
                to={`/books/${book.id}`}
                className="text-amber-300/90 transition hover:text-amber-200"
              >
                {formatSeriesBookRef(book)}
              </Link>
              {idx < books.length - 1 && <span className="text-stone-500">, </span>}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export interface SeriesBooksSectionProps {
  seriesId: string;
  seriesName: string;
  items: SeriesGridItem[];
  viewMode: 'grid' | 'list';
  cardSizePx: number;
  coverVersions: Record<string, number>;
  selection?: BookSelectionProps;
  onBookToggleSelect: (e: MouseEvent, book: BookSummary) => void;
  isAdmin: boolean;
  isOnline: boolean;
  togglingKey: string | null;
  onToggleUnmonitor: (
    item: MissingSeriesBookItem,
    context?: { seriesId?: string | null; seriesName?: string | null }
  ) => Promise<void> | void;
  onRemoveTrackedBook?: (trackedBookId: string) => Promise<void> | void;
}

export function SeriesBooksSection({
  seriesId,
  seriesName,
  items,
  viewMode,
  cardSizePx,
  coverVersions,
  selection,
  onBookToggleSelect,
  isAdmin,
  isOnline,
  togglingKey,
  onToggleUnmonitor,
  onRemoveTrackedBook,
}: SeriesBooksSectionProps) {
  const navigate = useNavigate();

  const gridContainerRef = useRef<HTMLDivElement | null>(null);
  const { width: gridWidth, windowWidth } = useContainerWidth(gridContainerRef);
  const columnCount = useMemo(
    () => computeGridColumnCount(gridWidth, cardSizePx, 16, 640, windowWidth),
    [gridWidth, cardSizePx, windowWidth]
  );
  const colWidth = gridWidth > 0 ? (gridWidth - (columnCount - 1) * 16) / columnCount : cardSizePx;
  const rowHeight = Math.round(colWidth + 72 + 16);
  const gridItemCount = viewMode === 'grid' ? items.length : 0;
  const rowCount = Math.ceil(gridItemCount / columnCount);
  const virtual = useWindowVirtualizer({
    count: gridItemCount > 0 ? rowCount : 0,
    rowHeight,
    containerRef: gridContainerRef,
    overscan: 4,
    resetKey: `${cardSizePx}:${columnCount}:${items.length}:${items[0]?.key ?? ''}:${items[items.length - 1]?.key ?? ''}`,
  });

  return (
    <div>
      {viewMode === 'grid' ? (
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
              const rowItems = items.slice(rowIdx * columnCount, (rowIdx + 1) * columnCount);
              const rowKey = rowItems[0]?.key ?? `row-${rowIdx}`;
              return (
                <div
                  key={rowKey}
                  style={{ gridTemplateColumns: `repeat(${columnCount}, minmax(0, 1fr))` }}
                  className={
                    rowIdx < rowCount - 1
                      ? 'mb-4 grid gap-4 overflow-visible'
                      : 'grid gap-4 overflow-visible'
                  }
                >
                  {rowItems.map((item) => {
                    if (item.kind === 'missing') {
                      const unmonitorKey = getMissingBookUnmonitorKey(item.missing, seriesId);
                      const trackedBookId = item.missing.trackedBookId ?? null;
                      return (
                        <MissingSeriesBookCard
                          key={item.key}
                          item={item.missing}
                          seriesId={seriesId}
                          seriesName={seriesName}
                          bookHref={trackedBookId ? `/tracked-books/${trackedBookId}` : undefined}
                          trackedBookId={trackedBookId}
                          onRemoveTrackedBook={
                            isAdmin && isOnline && trackedBookId && onRemoveTrackedBook
                              ? () => void onRemoveTrackedBook(trackedBookId)
                              : undefined
                          }
                          isUnmonitored={Boolean(item.missing.isUnmonitored)}
                          togglingUnmonitor={togglingKey === unmonitorKey}
                          onToggleUnmonitor={
                            isAdmin && isOnline && !trackedBookId
                              ? () =>
                                  void onToggleUnmonitor(item.missing, {
                                    seriesId,
                                    seriesName,
                                  })
                              : undefined
                          }
                        />
                      );
                    }
                    const book = item.book;
                    return (
                      <BookCard
                        key={book.id}
                        book={book}
                        coverVersion={coverVersions[book.id] ?? 0}
                        sequenceBadge={book.sequence}
                        selectionMode={selection?.selectionMode}
                        isSelected={selection?.selectedIds.has(book.id)}
                        onToggleSelect={selection ? onBookToggleSelect : undefined}
                        showRating
                      />
                    );
                  })}
                </div>
              );
            }
          )}
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-stone-800/80 bg-stone-900/40">
          <table className="w-full table-fixed text-left text-sm">
            <thead>
              <tr className="border-b border-stone-800/80 bg-stone-900/70 text-[11px] font-semibold uppercase tracking-wider text-stone-400">
                <th className="w-16 py-2.5 pl-4 pr-2">#</th>
                <th className="py-2.5 px-3">Title</th>
                <th className="hidden w-40 px-3 py-2.5 sm:table-cell">Author</th>
                <th className="hidden w-24 px-3 py-2.5 text-right lg:table-cell">Rating</th>
                <th className="hidden w-24 py-2.5 pl-3 pr-4 text-right md:table-cell">Length</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => {
                if (item.kind === 'missing') {
                  const releaseDate = formatPublishedDate(
                    item.missing.publishedDate,
                    item.missing.publishedYear
                  );
                  const trackedBookId = item.missing.trackedBookId ?? null;
                  const detailHref = buildMissingBookDetailHref({
                    trackedBookId,
                    asin: item.missing.asin,
                    seriesId,
                    sequence: item.missing.sequence,
                  });
                  const linkState =
                    detailHref && !trackedBookId
                      ? {
                          missingPreview: buildMissingBookDetailPreview(item.missing, {
                            seriesId,
                            seriesName,
                          }),
                        }
                      : undefined;
                  return (
                    <tr
                      key={item.key}
                      onClick={
                        detailHref
                          ? () => navigate(detailHref, linkState ? { state: linkState } : undefined)
                          : undefined
                      }
                      className={`border-b border-stone-800/60 bg-stone-950/30 last:border-b-0 ${
                        detailHref ? 'cursor-pointer transition hover:bg-stone-900/70' : ''
                      }`}
                    >
                      <td className="py-2.5 pl-4 pr-2 font-mono text-xs text-amber-300/80">
                        {item.missing.sequence ? `#${item.missing.sequence}` : '—'}
                      </td>
                      <td className="min-w-0 px-3 py-2.5">
                        {detailHref ? (
                          <Link
                            to={detailHref}
                            state={linkState}
                            onClick={(e) => e.stopPropagation()}
                            className="block min-w-0 truncate text-sm font-medium text-stone-200 hover:text-amber-300"
                          >
                            {item.missing.title}
                          </Link>
                        ) : (
                          <div className="min-w-0 truncate text-sm font-medium text-stone-300">
                            {item.missing.title}
                          </div>
                        )}
                        <div className="truncate text-[11px] text-amber-300/80">
                          {item.missing.isUpcoming
                            ? 'Upcoming'
                            : trackedBookId
                              ? 'Tracked'
                              : 'Missing'}
                          {releaseDate ? ` · ${releaseDate}` : ''}
                        </div>
                      </td>
                      <td className="hidden truncate px-3 py-2.5 text-xs text-stone-400 sm:table-cell">
                        {item.missing.authorLabel ?? '—'}
                      </td>
                      <td className="hidden whitespace-nowrap px-3 py-2.5 text-right text-xs text-stone-500 lg:table-cell">
                        —
                      </td>
                      <td className="hidden whitespace-nowrap py-2.5 pl-3 pr-4 text-right text-xs tabular-nums text-stone-500 md:table-cell">
                        {item.missing.durationSec ? formatDuration(item.missing.durationSec) : '—'}
                      </td>
                    </tr>
                  );
                }
                const book = item.book;
                return (
                  <tr
                    key={book.id}
                    onClick={() => navigate(`/books/${book.id}`, { state: { bookSummary: book } })}
                    className="cursor-pointer border-b border-stone-800/70 transition last:border-b-0 hover:bg-stone-900/70"
                  >
                    <td className="py-2.5 pl-4 pr-2 font-mono text-xs text-stone-400">
                      {book.sequence ? `#${book.sequence}` : '—'}
                    </td>
                    <td className="min-w-0 px-3 py-2.5">
                      <div className="flex min-w-0 items-center gap-3">
                        <div className="h-10 w-10 shrink-0 overflow-hidden rounded bg-stone-950 ring-1 ring-stone-800">
                          <BookCover
                            title={book.title}
                            author={book.author}
                            coverUrl={book.coverUrl}
                            coverVersion={coverVersions[book.id] ?? 0}
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <Link
                            to={`/books/${book.id}`}
                            state={{ bookSummary: book }}
                            onClick={(e) => e.stopPropagation()}
                            className="block truncate text-sm font-medium text-stone-100 hover:text-amber-300"
                          >
                            {book.title}
                          </Link>
                          <div className="truncate text-xs text-stone-400 sm:hidden">
                            {book.author ?? 'Unknown Author'}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="hidden truncate px-3 py-2.5 text-xs text-stone-400 sm:table-cell">
                      {book.author ?? '—'}
                    </td>
                    <td className="hidden whitespace-nowrap px-3 py-2.5 text-right text-xs lg:table-cell">
                      {book.rating != null && book.rating > 0 ? (
                        <RatingBadge
                          rating={book.rating}
                          ratingCount={book.ratingCount}
                          ratingSource={book.ratingSource}
                          compact
                        />
                      ) : (
                        <span className="text-stone-500">—</span>
                      )}
                    </td>
                    <td className="hidden whitespace-nowrap py-2.5 pl-3 pr-4 text-right text-xs tabular-nums text-stone-400 md:table-cell">
                      {book.durationSec > 0 ? formatDuration(book.durationSec) : '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
