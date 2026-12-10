import { ArrowDown, ArrowUp, UserRound } from 'lucide-react';
import { type CSSProperties, type MouseEvent, memo, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { COMPACT_CARD_SIZE_THRESHOLD, DEFAULT_CARD_SIZE } from '../../lib/card-size';
import { formatDuration } from '../../lib/format';
import { libraryPaths } from '../../lib/library-routes';
import { loadAuthorDetailPage } from '../../lib/route-preload';
import type { AuthorSortField, SortDirection } from '../../lib/sort';
import {
  computeGridColumnCount,
  useContainerWidth,
  useWindowVirtualizer,
} from '../../lib/useWindowVirtualizer';
import { runRouteViewTransition } from '../../lib/view-transitions';
import type { AuthorSummary, PreviewBook } from '../../types/api';
import { BookCover } from './BookCover';

function buildAuthorImageSrc(
  imageUrl: string | null,
  updatedAt: string,
  size: 'full' | 'thumb' | 'small' = 'full'
): string | null {
  if (!imageUrl) return null;
  const sep = imageUrl.includes('?') ? '&' : '?';
  const sizeParam = size === 'full' ? '' : `&size=${size}`;
  return `${imageUrl}${sep}v=${encodeURIComponent(updatedAt)}${sizeParam}`;
}

function AuthorPortraitPlaceholder({ className = '' }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={`relative flex h-full w-full items-center justify-center overflow-hidden bg-stone-900 ${className}`}
    >
      <svg
        viewBox="0 0 160 200"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="h-full w-full"
      >
        <rect width="160" height="200" fill="var(--color-stone-900, #1c1917)" />
        <circle cx="80" cy="64" r="38" fill="var(--color-stone-600, #57534e)" />
        <path
          d="M16 196 C16 144 44 122 80 122 C116 122 144 144 144 196 L144 200 L16 200 Z"
          fill="var(--color-stone-600, #57534e)"
        />
        <path
          d="M80 122 L116 158 L104 170 L80 146 L56 170 L44 158 Z"
          fill="var(--color-stone-900, #1c1917)"
          opacity="0.85"
        />
      </svg>
    </div>
  );
}

export function AuthorPortrait({
  name,
  imageUrl,
  updatedAt,
  priority = false,
}: {
  name: string;
  imageUrl: string | null;
  updatedAt: string;
  priority?: boolean;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const src = buildAuthorImageSrc(imageUrl, updatedAt, 'thumb');

  if (!src || failedSrc === src) {
    return <AuthorPortraitPlaceholder />;
  }

  return (
    <img
      src={src}
      alt={name}
      loading={priority ? 'eager' : 'lazy'}
      decoding={priority ? 'sync' : 'async'}
      fetchPriority={priority ? 'high' : 'auto'}
      onError={() => setFailedSrc(src)}
      className="h-full w-full object-cover object-top"
    />
  );
}

type AuthorTile =
  | { kind: 'portrait'; src: string; alt: string }
  | { kind: 'book'; book: PreviewBook };

function AuthorPanelMosaic({
  authorName,
  portraitSrc,
  onPortraitError,
  books,
  coverVersions,
  priority = false,
}: {
  authorName: string;
  portraitSrc: string | null;
  onPortraitError: () => void;
  books: PreviewBook[];
  coverVersions: Record<string, number>;
  priority?: boolean;
}) {
  const tiles: AuthorTile[] = [];
  if (portraitSrc) {
    tiles.push({ kind: 'portrait', src: portraitSrc, alt: authorName });
    for (const book of books.slice(0, 3)) {
      tiles.push({ kind: 'book', book });
    }
  } else {
    for (const book of books.slice(0, 4)) {
      tiles.push({ kind: 'book', book });
    }
  }

  if (tiles.length === 0) {
    return <AuthorPortraitPlaceholder />;
  }

  const coverSize = tiles.length > 1 ? 'small' : 'thumb';
  const renderTile = (tile: AuthorTile) => {
    if (tile.kind === 'portrait') {
      return (
        <img
          src={tile.src}
          alt={tile.alt}
          loading={priority ? 'eager' : 'lazy'}
          decoding={priority ? 'sync' : 'async'}
          fetchPriority={priority ? 'high' : 'auto'}
          onError={onPortraitError}
          className="h-full w-full object-cover object-top"
        />
      );
    }
    return (
      <BookCover
        title={tile.book.title}
        coverUrl={tile.book.coverUrl}
        coverVersion={coverVersions[tile.book.id] ?? 0}
        size={coverSize}
        priority={priority}
      />
    );
  };

  if (tiles.length === 1) {
    return (
      <div className="h-full w-full overflow-hidden bg-stone-900">{renderTile(tiles[0]!)}</div>
    );
  }

  if (tiles.length === 2) {
    return (
      <div className="grid h-full w-full grid-cols-2 grid-rows-1 gap-0.5 bg-stone-950">
        {tiles.map((tile, idx) => (
          <div
            key={tile.kind === 'portrait' ? 'portrait' : `${tile.book.id}-${idx}`}
            className="overflow-hidden bg-stone-900"
          >
            {renderTile(tile)}
          </div>
        ))}
      </div>
    );
  }

  if (tiles.length === 3) {
    return (
      <div className="grid h-full w-full grid-cols-2 grid-rows-2 gap-0.5 bg-stone-950">
        <div className="row-span-2 overflow-hidden bg-stone-900">{renderTile(tiles[0]!)}</div>
        <div className="overflow-hidden bg-stone-900">{renderTile(tiles[1]!)}</div>
        <div className="overflow-hidden bg-stone-900">{renderTile(tiles[2]!)}</div>
      </div>
    );
  }

  return (
    <div className="grid h-full w-full grid-cols-2 grid-rows-2 gap-0.5 bg-stone-950">
      {tiles.map((tile, idx) => (
        <div
          key={tile.kind === 'portrait' ? 'portrait' : `${tile.book.id}-${idx}`}
          className="overflow-hidden bg-stone-900"
        >
          {renderTile(tile)}
        </div>
      ))}
    </div>
  );
}

const AuthorGridCard = memo(function AuthorGridCard({
  author,
  libraryId,
  coverVersions,
  compact,
  priority = false,
}: {
  author: AuthorSummary;
  libraryId?: string | null;
  coverVersions: Record<string, number>;
  compact?: boolean;
  priority?: boolean;
}) {
  const paths = libraryPaths(libraryId);
  const navigate = useNavigate();
  const coverRef = useRef<HTMLDivElement | null>(null);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const portraitSize = author.previewBooks.length > 0 ? 'small' : 'thumb';
  const portraitSrc = buildAuthorImageSrc(author.imageUrl, author.updatedAt, portraitSize);
  const activePortraitSrc = portraitSrc && failedSrc !== portraitSrc ? portraitSrc : null;
  const pct =
    author.bookCount > 0
      ? Math.min(100, Math.round((author.completedCount / author.bookCount) * 100))
      : 0;
  const detailPath = paths.authorDetail(author.id);

  const handleClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.button !== 0) return;
    const started = runRouteViewTransition({
      sourceEl: coverRef.current,
      transitionName: 'author-portrait-hero',
      targetSelector: '[data-view-transition-hero="author-portrait"]',
      preload: loadAuthorDetailPage,
      navigate: () => navigate(detailPath),
    });
    if (started) {
      e.preventDefault();
    }
  };

  return (
    <Link
      to={detailPath}
      onClick={handleClick}
      title={`${author.name} — ${author.bookCount} ${author.bookCount === 1 ? 'book' : 'books'}${
        author.completedCount > 0 ? ` (${author.completedCount}/${author.bookCount} finished)` : ''
      }`}
      className="@container group flex flex-col text-left focus-visible:outline-none"
    >
      <div
        ref={coverRef}
        className="relative aspect-square w-full overflow-hidden bg-stone-950 theme-card-elevation transition duration-200 group-focus-visible:ring-2 group-focus-visible:ring-amber-400"
      >
        <div className="h-full w-full transition-transform duration-300 group-hover:scale-[1.03]">
          <AuthorPanelMosaic
            authorName={author.name}
            portraitSrc={activePortraitSrc}
            onPortraitError={() => setFailedSrc(portraitSrc)}
            books={author.previewBooks}
            coverVersions={coverVersions}
            priority={priority}
          />
        </div>

        {/* Subtle hover dim */}
        <div className="pointer-events-none absolute inset-0 bg-black/20 opacity-0 transition-opacity duration-200 group-hover:opacity-100" />

        {/* Subtle listening progress bar */}
        {author.completedCount > 0 && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 h-1 bg-stone-950/80 @[180px]:h-1.5">
            <div
              className={`h-full transition-all ${pct === 100 ? 'bg-emerald-500' : 'bg-amber-400'}`}
              style={{ width: `${pct}%` }}
            />
          </div>
        )}
      </div>

      <div className="pt-2">
        <h3
          className={`line-clamp-1 font-medium text-stone-100 transition group-hover:text-amber-300 ${
            compact ? 'text-xs' : 'text-xs @[160px]:text-sm'
          }`}
        >
          {author.name}
        </h3>
        <p
          className={`mt-0.5 text-stone-400 ${
            compact ? 'text-[11px]' : 'text-[11px] @[160px]:text-xs'
          }`}
        >
          {author.bookCount} {author.bookCount === 1 ? 'book' : 'books'}
        </p>
      </div>
    </Link>
  );
});

export function AuthorsGridView({
  items,
  libraryId,
  coverVersions,
  cardSizePx = DEFAULT_CARD_SIZE,
  emptyMessage = 'No authors found.',
}: {
  items: AuthorSummary[];
  libraryId?: string | null;
  coverVersions: Record<string, number>;
  cardSizePx?: number;
  emptyMessage?: string;
}) {
  const gridContainerRef = useRef<HTMLDivElement | null>(null);
  const { width: gridWidth, windowWidth } = useContainerWidth(gridContainerRef);
  const gapPx = windowWidth < 640 ? 12 : 14;
  const columnCount = useMemo(
    () => computeGridColumnCount(gridWidth, cardSizePx, gapPx, 640, windowWidth),
    [cardSizePx, gapPx, gridWidth, windowWidth]
  );
  const colWidth =
    gridWidth > 0 ? (gridWidth - (columnCount - 1) * gapPx) / columnCount : cardSizePx;
  const compact = cardSizePx <= COMPACT_CARD_SIZE_THRESHOLD;
  const textBlockHeight = compact ? 42 : 46;
  const rowHeight = Math.round(colWidth + textBlockHeight + gapPx);
  const rowCount = Math.ceil(items.length / columnCount);

  const virtual = useWindowVirtualizer({
    count: items.length > 0 ? rowCount : 0,
    rowHeight,
    containerRef: gridContainerRef,
    overscan: 4,
  });

  if (items.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-stone-800 bg-stone-900/30 px-6 py-16 text-center">
        <UserRound className="mb-3 h-9 w-9 text-stone-600" />
        <p className="text-sm text-stone-400">{emptyMessage}</p>
      </div>
    );
  }

  const gridStyle = { '--author-card-size': `${cardSizePx}px` } as CSSProperties;

  return (
    <div
      ref={gridContainerRef}
      style={{
        ...gridStyle,
        paddingTop: virtual.topPadding,
        paddingBottom: virtual.bottomPadding,
      }}
    >
      {Array.from(
        { length: Math.max(0, virtual.endIndex - virtual.startIndex + 1) },
        (_, offset) => {
          const rowIdx = virtual.startIndex + offset;
          const rowItems = items.slice(rowIdx * columnCount, (rowIdx + 1) * columnCount);
          const rowKey = rowItems[0]?.id ?? `row-${rowIdx}`;
          return (
            <div
              key={rowKey}
              style={{ gridTemplateColumns: `repeat(${columnCount}, minmax(0, 1fr))` }}
              className={
                rowIdx < rowCount - 1
                  ? 'mb-3 grid gap-3 overflow-visible sm:mb-3.5 sm:gap-3.5'
                  : 'grid gap-3 overflow-visible sm:gap-3.5'
              }
            >
              {rowItems.map((a) => (
                <AuthorGridCard
                  key={a.id}
                  author={a}
                  libraryId={libraryId}
                  coverVersions={coverVersions}
                  compact={compact}
                  priority={rowIdx < 5}
                />
              ))}
            </div>
          );
        }
      )}
    </div>
  );
}

// ─── Authors Table / List View ───────────────────────────────────────────────

export function AuthorsTableView({
  items,
  libraryId,
  sortField,
  sortDir,
  onColumnSort,
  emptyMessage = 'No authors found.',
}: {
  items: AuthorSummary[];
  libraryId?: string | null;
  sortField: AuthorSortField;
  sortDir: SortDirection;
  onColumnSort: (field: AuthorSortField) => void;
  emptyMessage?: string;
}) {
  const navigate = useNavigate();
  const paths = libraryPaths(libraryId);
  const listContainerRef = useRef<HTMLTableSectionElement | null>(null);

  const virtual = useWindowVirtualizer({
    count: items.length,
    rowHeight: 60,
    containerRef: listContainerRef,
    overscan: 8,
  });

  if (items.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-stone-800 bg-stone-900/30 px-6 py-16 text-center">
        <UserRound className="mb-3 h-9 w-9 text-stone-600" />
        <p className="text-sm text-stone-400">{emptyMessage}</p>
      </div>
    );
  }

  const renderSortIcon = (field: AuthorSortField) => {
    const isNameGroup = field === 'name' && (sortField === 'name' || sortField === 'last_first');
    if (sortField !== field && !isNameGroup) return null;
    return sortDir === 'asc' ? (
      <ArrowUp className="h-3 w-3 text-amber-400" />
    ) : (
      <ArrowDown className="h-3 w-3 text-amber-400" />
    );
  };

  return (
    <div className="overflow-hidden rounded-2xl border border-stone-800/80 bg-stone-900/30">
      <table className="w-full table-fixed border-collapse text-left">
        <thead>
          <tr className="border-b border-stone-800 bg-stone-900/80 text-[11px] font-semibold uppercase tracking-wider text-stone-400">
            <th className="py-2.5 pl-4 pr-3">
              <button
                type="button"
                onClick={() => onColumnSort('name')}
                className="inline-flex items-center gap-1 hover:text-stone-100"
              >
                <span>Author</span>
                {renderSortIcon('name')}
              </button>
            </th>
            <th className="hidden w-20 px-3 py-2.5 text-right sm:table-cell">
              <button
                type="button"
                onClick={() => onColumnSort('books')}
                className="inline-flex items-center gap-1 hover:text-stone-100"
              >
                <span>Books</span>
                {renderSortIcon('books')}
              </button>
            </th>
            <th className="hidden w-28 px-3 py-2.5 text-right md:table-cell">
              <button
                type="button"
                onClick={() => onColumnSort('duration')}
                className="inline-flex items-center gap-1 hover:text-stone-100"
              >
                <span>Duration</span>
                {renderSortIcon('duration')}
              </button>
            </th>
            <th className="hidden w-40 py-2.5 pl-3 pr-4 lg:table-cell">Progress</th>
          </tr>
        </thead>
        <tbody ref={listContainerRef}>
          {virtual.topPadding > 0 && (
            <tr aria-hidden="true">
              <td className="p-0" style={{ height: virtual.topPadding }} />
            </tr>
          )}
          {items.slice(virtual.startIndex, virtual.endIndex + 1).map((author) => {
            const pct =
              author.bookCount > 0
                ? Math.min(100, Math.round((author.completedCount / author.bookCount) * 100))
                : 0;
            return (
              <tr
                key={author.id}
                onClick={() => navigate(paths.authorDetail(author.id))}
                className="cursor-pointer border-b border-stone-800/70 transition last:border-b-0 hover:bg-stone-900/70"
              >
                <td className="py-2 pl-4 pr-3">
                  <Link
                    to={paths.authorDetail(author.id)}
                    onClick={(e) => e.stopPropagation()}
                    className="group flex items-center gap-3"
                  >
                    <div className="h-10 w-10 shrink-0 overflow-hidden rounded-lg bg-stone-950 ring-1 ring-stone-800/80">
                      <AuthorPortrait
                        name={author.name}
                        imageUrl={author.imageUrl}
                        updatedAt={author.updatedAt}
                      />
                    </div>
                    <div className="min-w-0">
                      <span className="block truncate text-sm font-medium text-stone-100 transition group-hover:text-amber-300">
                        {author.name}
                      </span>
                      <span className="block truncate text-xs text-stone-400 sm:hidden">
                        {author.bookCount} {author.bookCount === 1 ? 'book' : 'books'}
                        {author.totalDurationSec > 0
                          ? ` · ${formatDuration(author.totalDurationSec)}`
                          : ''}
                      </span>
                    </div>
                  </Link>
                </td>
                <td className="hidden whitespace-nowrap px-3 py-2 text-right text-xs tabular-nums text-stone-300 sm:table-cell">
                  {author.bookCount}
                </td>
                <td className="hidden whitespace-nowrap px-3 py-2 text-right text-xs tabular-nums text-stone-400 md:table-cell">
                  {author.totalDurationSec > 0 ? formatDuration(author.totalDurationSec) : '—'}
                </td>
                <td className="hidden whitespace-nowrap py-2 pl-3 pr-4 lg:table-cell">
                  {author.completedCount > 0 ? (
                    <div className="flex items-center gap-2">
                      <div className="h-1.5 w-20 overflow-hidden rounded-full bg-stone-800">
                        <div
                          className={`h-full transition-all ${
                            pct === 100 ? 'bg-emerald-500' : 'bg-amber-400'
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <span className="text-xs tabular-nums text-stone-400">
                        {author.completedCount}/{author.bookCount}
                      </span>
                    </div>
                  ) : (
                    <span className="text-xs text-stone-600">—</span>
                  )}
                </td>
              </tr>
            );
          })}
          {virtual.bottomPadding > 0 && (
            <tr aria-hidden="true">
              <td className="p-0" style={{ height: virtual.bottomPadding }} />
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
