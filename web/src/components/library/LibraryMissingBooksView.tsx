import { BookDashed, EyeOff } from 'lucide-react';
import { type CSSProperties, useMemo, useRef } from 'react';
import { Link } from 'react-router-dom';
import { formatDuration, formatPublishedDate } from '../../lib/format';
import { getMissingSeriesMetaLine, type MissingSeriesGroupItem } from '../../lib/library-display';
import {
  buildMissingBookDetailHref,
  buildMissingBookDetailPreview,
} from '../../lib/series-missing';
import type { LibrarySort, SortDirection } from '../../lib/sort';
import {
  computeGridColumnCount,
  useContainerWidth,
  useWindowVirtualizer,
} from '../../lib/useWindowVirtualizer';
import type { BookSummary } from '../../types/api';
import { CollapsedSeriesGridCard } from './CollapsedSeriesGridCard';
import { MissingBookInlineLinks } from './MissingBookSearchLinksMenu';
import { MissingSeriesBookCard } from './MissingSeriesBookCard';
import type { MissingBookPoolEntry } from './useLibraryFiltering';

const MISSING_GROUPED_ROW_HEIGHT = 45;
const MISSING_BOOK_ROW_HEIGHT = 65;

type MissingGridItem =
  | { kind: 'series'; key: string; item: MissingSeriesGroupItem }
  | { kind: 'book'; key: string; entry: MissingBookPoolEntry };

export interface LibraryMissingBooksViewProps {
  libraryId: string | null;
  resolveSeriesLibraryId?: (seriesId: string) => string | null;
  isAdmin: boolean;
  viewMode: 'grid' | 'list';
  groupSeries: boolean;
  cardSizePx: number;
  compactCards: boolean;
  gridStyle: CSSProperties;
  sort: LibrarySort;
  sortDir: SortDirection;
  activeMissingPoolCount: number;
  filteredMissingBooks: MissingBookPoolEntry[];
  groupedMissingSeries: MissingSeriesGroupItem[];
  ungroupedMissingBooks: MissingBookPoolEntry[];
  totalUnmonitoredMissingCount: number;
  showUnmonitoredMissing: boolean;
  onToggleShowUnmonitored: () => void;
  coverVersions: Record<string, number>;
  selectedIds: Set<string>;
  selectionMode: boolean;
  onToggleSelectBooks: (books: BookSummary[]) => void;
  getSeriesSelectionState: (
    books: readonly BookSummary[],
    selectedIds: ReadonlySet<string>
  ) => 'none' | 'some' | 'all';
  activeBookId: string | null;
  isPlaying: boolean;
}

export function LibraryMissingBooksView({
  libraryId,
  resolveSeriesLibraryId,
  isAdmin,
  viewMode,
  groupSeries,
  cardSizePx,
  compactCards,
  gridStyle,
  sort,
  sortDir,
  activeMissingPoolCount,
  filteredMissingBooks,
  groupedMissingSeries,
  ungroupedMissingBooks,
  totalUnmonitoredMissingCount,
  showUnmonitoredMissing,
  onToggleShowUnmonitored,
  coverVersions,
  selectedIds,
  selectionMode,
  onToggleSelectBooks,
  getSeriesSelectionState,
  activeBookId,
  isPlaying,
}: LibraryMissingBooksViewProps) {
  const gridContainerRef = useRef<HTMLDivElement | null>(null);
  const groupedListContainerRef = useRef<HTMLTableSectionElement | null>(null);
  const flatListContainerRef = useRef<HTMLTableSectionElement | null>(null);

  const { width: gridWidth, windowWidth } = useContainerWidth(gridContainerRef);
  const columnCount = useMemo(
    () => computeGridColumnCount(gridWidth, cardSizePx, 16, 640, windowWidth),
    [gridWidth, cardSizePx, windowWidth]
  );
  const colWidth = gridWidth > 0 ? (gridWidth - (columnCount - 1) * 16) / columnCount : cardSizePx;
  const gridRowHeight = Math.round(colWidth + (compactCards ? 76 : 88) + 16);

  const gridItems = useMemo<MissingGridItem[]>(() => {
    if (viewMode !== 'grid') return [];
    if (groupSeries) {
      return [
        ...groupedMissingSeries.map((item) => ({
          kind: 'series' as const,
          key: item.seriesGroup.key,
          item,
        })),
        ...ungroupedMissingBooks.map((entry) => ({
          kind: 'book' as const,
          key: entry.key,
          entry,
        })),
      ];
    }
    return filteredMissingBooks.map((entry) => ({
      kind: 'book' as const,
      key: entry.key,
      entry,
    }));
  }, [filteredMissingBooks, groupSeries, groupedMissingSeries, ungroupedMissingBooks, viewMode]);

  const gridRowCount = Math.ceil(gridItems.length / columnCount);

  const gridVirtual = useWindowVirtualizer({
    count: viewMode === 'grid' && gridItems.length > 0 ? gridRowCount : 0,
    rowHeight: gridRowHeight,
    containerRef: gridContainerRef,
    overscan: 4,
    resetKey: `missing-grid:${sort}:${sortDir}:${groupSeries ? 1 : 0}:${columnCount}:${gridItems.length}:${gridItems[0]?.key ?? ''}`,
    rowGapPx: 16,
  });

  const groupedListVirtual = useWindowVirtualizer({
    count: viewMode === 'list' && groupSeries ? groupedMissingSeries.length : 0,
    rowHeight: MISSING_GROUPED_ROW_HEIGHT,
    containerRef: groupedListContainerRef,
    overscan: 8,
    resetKey: `missing-series-list:${sort}:${sortDir}:${groupedMissingSeries.length}:${groupedMissingSeries[0]?.seriesGroup.key ?? ''}`,
    rowGapPx: 0,
  });

  const flatListVirtual = useWindowVirtualizer({
    count:
      viewMode === 'list' && (!groupSeries || groupedMissingSeries.length === 0)
        ? filteredMissingBooks.length
        : 0,
    rowHeight: MISSING_BOOK_ROW_HEIGHT,
    containerRef: flatListContainerRef,
    overscan: 8,
    resetKey: `missing-flat-list:${sort}:${sortDir}:${filteredMissingBooks.length}:${filteredMissingBooks[0]?.key ?? ''}`,
    rowGapPx: 0,
  });

  const renderUnmonitoredToggle = () =>
    totalUnmonitoredMissingCount > 0 ? (
      <div className="flex justify-end">
        <button
          type="button"
          onClick={onToggleShowUnmonitored}
          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition ${
            showUnmonitoredMissing
              ? 'border-stone-500 bg-stone-800 text-stone-100'
              : 'border-stone-700/80 bg-stone-900/80 text-stone-400 hover:border-stone-600 hover:text-stone-200'
          }`}
        >
          <EyeOff className="h-3.5 w-3.5 shrink-0" />
          <span>
            {showUnmonitoredMissing ? 'Hide' : 'Show'} unmonitored ({totalUnmonitoredMissingCount})
          </span>
        </button>
      </div>
    ) : null;

  if (filteredMissingBooks.length === 0) {
    const hasOnlyHiddenUnmonitored =
      activeMissingPoolCount === 0 && totalUnmonitoredMissingCount > 0 && !showUnmonitoredMissing;
    return (
      <div className="space-y-3">
        {renderUnmonitoredToggle()}
        <div className="rounded-2xl border border-stone-800/80 bg-stone-900/30 px-4 py-14 text-center text-sm text-stone-400">
          {hasOnlyHiddenUnmonitored ? (
            <div className="space-y-2">
              <p>
                All {totalUnmonitoredMissingCount} missing released{' '}
                {totalUnmonitoredMissingCount === 1 ? 'book is' : 'books are'} currently
                unmonitored.
              </p>
              <p className="text-xs text-stone-500">
                Use <strong className="text-stone-300">Show unmonitored</strong> above to view or
                re-monitor them.
              </p>
            </div>
          ) : activeMissingPoolCount === 0 ? (
            <div className="space-y-2">
              <p>No missing released books found across your series.</p>
              {isAdmin && (
                <p className="text-xs text-stone-500">
                  Use <strong className="text-stone-300">Manage → Check Providers</strong> to scan
                  all series for missing released books.
                </p>
              )}
            </div>
          ) : (
            'No missing released books match your current search or author filter.'
          )}
        </div>
      </div>
    );
  }

  if (viewMode === 'grid') {
    return (
      <div className="space-y-3">
        {renderUnmonitoredToggle()}
        <div
          ref={gridContainerRef}
          style={{
            ...gridStyle,
            paddingTop: gridVirtual.topPadding,
            paddingBottom: gridVirtual.bottomPadding,
          }}
        >
          {Array.from(
            {
              length: Math.max(0, gridVirtual.endIndex - gridVirtual.startIndex + 1),
            },
            (_, offset) => {
              const rowIdx = gridVirtual.startIndex + offset;
              const rowEntries = gridItems.slice(rowIdx * columnCount, (rowIdx + 1) * columnCount);
              const rowKey = rowEntries[0]?.key ?? `missing-row-${rowIdx}`;
              return (
                <div
                  key={rowKey}
                  style={{ gridTemplateColumns: `repeat(${columnCount}, minmax(0, 1fr))` }}
                  className={
                    rowIdx < gridRowCount - 1
                      ? 'mb-4 grid gap-4 overflow-visible'
                      : 'grid gap-4 overflow-visible'
                  }
                >
                  {rowEntries.map((gridItem, colIdx) => {
                    if (gridItem.kind === 'series') {
                      const item = gridItem.item;
                      const seriesLibId = item.seriesId
                        ? (resolveSeriesLibraryId?.(item.seriesId) ?? libraryId)
                        : libraryId;
                      return (
                        <CollapsedSeriesGridCard
                          key={item.seriesGroup.key}
                          group={item.seriesGroup}
                          libraryId={seriesLibId}
                          coverVersions={coverVersions}
                          compact={compactCards}
                          metaLine={getMissingSeriesMetaLine(item, sort, sortDir, false)}
                          selectionMode={selectionMode}
                          selectionState={getSeriesSelectionState(
                            item.seriesGroup.books,
                            selectedIds
                          )}
                          onToggleSelectBooks={onToggleSelectBooks}
                          isActiveSeries={Boolean(
                            activeBookId &&
                            item.seriesGroup.books.some((b) => b.id === activeBookId)
                          )}
                          isPlaying={Boolean(
                            isPlaying &&
                            activeBookId &&
                            item.seriesGroup.books.some((b) => b.id === activeBookId)
                          )}
                          priority={rowIdx * columnCount + colIdx < 10}
                        />
                      );
                    }

                    const entry = gridItem.entry;
                    const entryLibId = entry.seriesId
                      ? (resolveSeriesLibraryId?.(entry.seriesId) ?? libraryId)
                      : libraryId;
                    const detailHref = buildMissingBookDetailHref({
                      trackedBookId: entry.trackedBookId,
                      asin: entry.missing.asin,
                      seriesId: entry.seriesId,
                      sequence: entry.missing.sequence,
                      libraryId: entryLibId,
                    });
                    return (
                      <MissingSeriesBookCard
                        key={entry.key}
                        item={entry.missing}
                        bookHref={detailHref ?? undefined}
                        seriesId={entry.seriesId}
                        seriesName={entry.seriesName ?? undefined}
                        seriesHref={entry.seriesHref ?? undefined}
                        libraryId={entryLibId}
                        trackedBookId={entry.trackedBookId ?? null}
                        isUnmonitored={Boolean(entry.missing.isUnmonitored)}
                      />
                    );
                  })}
                </div>
              );
            }
          )}
        </div>
      </div>
    );
  }

  if (groupSeries && groupedMissingSeries.length > 0) {
    return (
      <div className="space-y-3">
        {renderUnmonitoredToggle()}
        <div className="overflow-hidden rounded-2xl border border-stone-800/80 bg-stone-900/40">
          <table className="w-full table-fixed text-left text-sm">
            <thead>
              <tr className="border-b border-stone-800/80 bg-stone-900/70 text-[11px] font-semibold uppercase tracking-wider text-stone-400">
                <th className="py-2.5 pl-4 pr-3">Series</th>
                <th className="hidden w-48 px-3 py-2.5 sm:table-cell">Author</th>
                <th className="w-28 whitespace-nowrap px-3 py-2.5">Missing</th>
                <th className="hidden w-32 whitespace-nowrap px-3 py-2.5 md:table-cell">
                  Release Date
                </th>
              </tr>
            </thead>
            <tbody ref={groupedListContainerRef}>
              {groupedListVirtual.topPadding > 0 && (
                <tr aria-hidden="true">
                  <td className="p-0" style={{ height: groupedListVirtual.topPadding }} />
                </tr>
              )}
              {groupedMissingSeries
                .slice(groupedListVirtual.startIndex, groupedListVirtual.endIndex + 1)
                .map((item) => {
                  const date =
                    sortDir === 'asc' ? item.earliestReleaseDate : item.latestReleaseDate;
                  const year = sortDir === 'asc' ? item.earliestYear : item.latestYear;
                  const releaseDateLabel = formatPublishedDate(date, year);
                  return (
                    <tr
                      key={item.seriesGroup.key}
                      className="border-b border-stone-800/70 transition last:border-b-0 hover:bg-stone-900/60"
                    >
                      <td className="py-2.5 pl-4 pr-3">
                        <Link
                          to={item.seriesHref}
                          className="block truncate font-medium text-stone-100 hover:text-amber-300"
                        >
                          {item.seriesName}
                        </Link>
                      </td>
                      <td className="hidden truncate px-3 py-2.5 text-stone-400 sm:table-cell">
                        {item.author ?? '—'}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 font-medium text-amber-300">
                        {item.missingCount} missing
                      </td>
                      <td className="hidden whitespace-nowrap px-3 py-2.5 text-stone-400 md:table-cell">
                        {releaseDateLabel ?? '—'}
                      </td>
                    </tr>
                  );
                })}
              {groupedListVirtual.bottomPadding > 0 && (
                <tr aria-hidden="true">
                  <td className="p-0" style={{ height: groupedListVirtual.bottomPadding }} />
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {ungroupedMissingBooks.length > 0 && (
          <div className="space-y-1.5">
            <h3 className="px-1 text-xs font-semibold uppercase tracking-wider text-stone-400">
              Standalone Tracked Books ({ungroupedMissingBooks.length})
            </h3>
            <div className="overflow-hidden rounded-2xl border border-stone-800/80 bg-stone-900/40">
              <table className="w-full table-fixed text-left text-sm">
                <tbody>
                  {ungroupedMissingBooks.map((entry) => {
                    const releaseDateLabel = formatPublishedDate(
                      entry.missing.publishedDate,
                      entry.missing.publishedYear
                    );
                    const entryLibId = entry.seriesId
                      ? (resolveSeriesLibraryId?.(entry.seriesId) ?? libraryId)
                      : libraryId;
                    const href = buildMissingBookDetailHref({
                      trackedBookId: entry.trackedBookId,
                      asin: entry.missing.asin,
                      seriesId: entry.seriesId,
                      sequence: entry.missing.sequence,
                      libraryId: entryLibId,
                    });
                    return (
                      <tr
                        key={entry.key}
                        className="border-b border-stone-800/70 transition last:border-b-0 hover:bg-stone-900/60"
                      >
                        <td className="py-2.5 pl-4 pr-3">
                          {href ? (
                            <Link
                              to={href}
                              className="block truncate font-medium text-stone-100 hover:text-amber-300"
                            >
                              {entry.missing.title}
                            </Link>
                          ) : (
                            <span className="block truncate font-medium text-stone-100">
                              {entry.missing.title}
                            </span>
                          )}
                        </td>
                        <td className="hidden w-48 truncate px-3 py-2.5 text-stone-400 sm:table-cell">
                          {entry.missing.authorLabel ?? '—'}
                        </td>
                        <td className="w-28 whitespace-nowrap px-3 py-2.5 text-xs text-stone-400">
                          Tracked
                        </td>
                        <td className="hidden w-32 whitespace-nowrap px-3 py-2.5 text-stone-400 md:table-cell">
                          {releaseDateLabel ?? '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {renderUnmonitoredToggle()}
      <div className="overflow-hidden rounded-2xl border border-stone-800/80 bg-stone-900/40">
        <table className="w-full table-fixed text-left text-sm">
          <thead>
            <tr className="border-b border-stone-800/80 bg-stone-900/70 text-[11px] font-semibold uppercase tracking-wider text-stone-400">
              <th className="py-2.5 pl-4 pr-3">Title</th>
              <th className="hidden w-40 px-3 py-2.5 sm:table-cell">Author</th>
              <th className="hidden w-36 px-3 py-2.5 lg:table-cell">Series</th>
              <th className="hidden w-24 px-3 py-2.5 md:table-cell">Year</th>
              <th className="hidden w-24 px-3 py-2.5 lg:table-cell">Length</th>
              <th className="w-20 py-2.5 pl-3 pr-4 text-right">Find</th>
            </tr>
          </thead>
          <tbody ref={flatListContainerRef}>
            {flatListVirtual.topPadding > 0 && (
              <tr aria-hidden="true">
                <td className="p-0" style={{ height: flatListVirtual.topPadding }} />
              </tr>
            )}
            {filteredMissingBooks
              .slice(flatListVirtual.startIndex, flatListVirtual.endIndex + 1)
              .map((entry) => {
                const { missing } = entry;
                const entryLibId = entry.seriesId
                  ? (resolveSeriesLibraryId?.(entry.seriesId) ?? libraryId)
                  : libraryId;
                const detailHref = buildMissingBookDetailHref({
                  trackedBookId: entry.trackedBookId,
                  asin: missing.asin,
                  seriesId: entry.seriesId,
                  sequence: missing.sequence,
                  libraryId: entryLibId,
                });
                const detailState =
                  detailHref && !entry.trackedBookId
                    ? {
                        missingPreview: buildMissingBookDetailPreview(missing, {
                          seriesId: entry.seriesId,
                          seriesName: entry.seriesName,
                        }),
                      }
                    : undefined;
                return (
                  <tr
                    key={entry.key}
                    className="border-b border-stone-800/70 transition last:border-b-0 hover:bg-stone-900/60"
                  >
                    <td className="py-2.5 pl-4 pr-3">
                      <div className="flex min-w-0 items-center gap-3">
                        {detailHref ? (
                          <Link
                            to={detailHref}
                            state={detailState}
                            aria-label={`Open ${missing.title}`}
                            className="relative block h-11 w-11 shrink-0 overflow-hidden rounded-lg border border-dashed border-amber-500/40 bg-stone-950/80"
                          >
                            {missing.coverUrl ? (
                              <img
                                src={missing.coverUrl}
                                alt={missing.title}
                                loading="lazy"
                                decoding="async"
                                className="h-full w-full object-cover opacity-70 saturate-50"
                              />
                            ) : (
                              <div className="flex h-full w-full items-center justify-center text-amber-400/75">
                                <BookDashed className="h-4 w-4" />
                              </div>
                            )}
                          </Link>
                        ) : (
                          <div className="relative h-11 w-11 shrink-0 overflow-hidden rounded-lg border border-dashed border-amber-500/40 bg-stone-950/80">
                            {missing.coverUrl ? (
                              <img
                                src={missing.coverUrl}
                                alt={missing.title}
                                loading="lazy"
                                decoding="async"
                                className="h-full w-full object-cover opacity-70 saturate-50"
                              />
                            ) : (
                              <div className="flex h-full w-full items-center justify-center text-amber-400/75">
                                <BookDashed className="h-4 w-4" />
                              </div>
                            )}
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          {detailHref ? (
                            <Link
                              to={detailHref}
                              state={detailState}
                              className="line-clamp-1 text-sm font-medium text-stone-100 hover:text-amber-300"
                            >
                              {missing.title}
                            </Link>
                          ) : /^https?:\/\//i.test(missing.audibleUrl) ? (
                            <a
                              href={missing.audibleUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="line-clamp-1 text-sm font-medium text-stone-100 hover:text-amber-300"
                            >
                              {missing.title}
                            </a>
                          ) : (
                            <span className="line-clamp-1 text-sm font-medium text-stone-100">
                              {missing.title}
                            </span>
                          )}
                          {(missing.authorLabel || entry.seriesName) && (
                            <p className="truncate text-xs text-stone-400 lg:hidden">
                              {missing.authorLabel && (
                                <span className="sm:hidden">{missing.authorLabel}</span>
                              )}
                              {missing.authorLabel && entry.seriesName && (
                                <span className="sm:hidden"> · </span>
                              )}
                              {entry.seriesName && (
                                <span className="text-amber-400/90">
                                  {entry.seriesName}
                                  {missing.sequence ? ` #${missing.sequence}` : ''}
                                </span>
                              )}
                            </p>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="hidden max-w-[180px] px-3 py-2.5 text-xs text-stone-300 sm:table-cell">
                      <span className="line-clamp-1">{missing.authorLabel ?? '—'}</span>
                    </td>
                    <td className="hidden max-w-[200px] px-3 py-2.5 text-xs text-stone-300 lg:table-cell">
                      <div className="flex items-center gap-1.5">
                        {entry.seriesName && entry.seriesHref ? (
                          <Link
                            to={entry.seriesHref}
                            className="line-clamp-1 text-amber-400/90 hover:text-amber-300"
                          >
                            {entry.seriesName}
                          </Link>
                        ) : entry.seriesName ? (
                          <span className="line-clamp-1 text-amber-400/90">{entry.seriesName}</span>
                        ) : (
                          <span className="text-stone-500">Standalone</span>
                        )}
                        {missing.sequence && (
                          <span className="shrink-0 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300 ring-1 ring-amber-500/30">
                            #{missing.sequence}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="hidden whitespace-nowrap px-3 py-2.5 text-xs text-stone-400 md:table-cell">
                      {missing.publishedYear ?? '—'}
                    </td>
                    <td className="hidden whitespace-nowrap px-3 py-2.5 text-xs text-stone-400 lg:table-cell">
                      {missing.durationSec && missing.durationSec > 0
                        ? formatDuration(missing.durationSec)
                        : '—'}
                    </td>
                    <td className="py-2.5 pl-3 pr-4 text-right">
                      <div className="flex flex-nowrap items-center justify-end gap-1.5">
                        <MissingBookInlineLinks
                          item={missing}
                          seriesName={entry.seriesName}
                          align="end"
                        />
                      </div>
                    </td>
                  </tr>
                );
              })}
            {flatListVirtual.bottomPadding > 0 && (
              <tr aria-hidden="true">
                <td className="p-0" style={{ height: flatListVirtual.bottomPadding }} />
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
