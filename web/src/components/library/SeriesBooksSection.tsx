import { AlertTriangle, ChevronDown, ChevronUp } from 'lucide-react';
import { type MouseEvent, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { formatSeriesBookRef } from '../../lib/series-metadata';
import {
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
import { BookCard } from './BookCard';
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
        <span className="underline decoration-amber-400/40 underline-offset-4 group-hover:decoration-amber-300">
          {label}
        </span>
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
                className="text-amber-300/90 underline decoration-amber-400/40 underline-offset-4 transition hover:text-amber-200 hover:decoration-amber-300"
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
}

export function SeriesBooksSection({
  seriesId,
  seriesName,
  items,
  coverVersions,
  selection,
  onBookToggleSelect,
  isAdmin,
  isOnline,
  togglingKey,
  onToggleUnmonitor,
}: SeriesBooksSectionProps) {
  const gridContainerRef = useRef<HTMLDivElement | null>(null);
  const { width: gridWidth, windowWidth } = useContainerWidth(gridContainerRef);
  const columnCount = useMemo(
    () => computeGridColumnCount(gridWidth, 192, 16, 640, windowWidth),
    [gridWidth, windowWidth]
  );
  const colWidth = gridWidth > 0 ? (gridWidth - (columnCount - 1) * 16) / columnCount : 192;
  const rowHeight = Math.round(colWidth + 72 + 16);
  const gridItemCount = items.length;
  const rowCount = Math.ceil(gridItemCount / columnCount);
  const virtual = useWindowVirtualizer({
    count: gridItemCount > 0 ? rowCount : 0,
    rowHeight,
    containerRef: gridContainerRef,
    overscan: 4,
  });

  return (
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
                  return (
                    <MissingSeriesBookCard
                      key={item.key}
                      item={item.missing}
                      isUnmonitored={Boolean(item.missing.isUnmonitored)}
                      togglingUnmonitor={togglingKey === unmonitorKey}
                      onToggleUnmonitor={
                        isAdmin && isOnline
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
                  />
                );
              })}
            </div>
          );
        }
      )}
    </div>
  );
}
