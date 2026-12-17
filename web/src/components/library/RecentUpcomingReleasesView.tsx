import {
  BookDashed,
  CalendarCheck2,
  CalendarClock,
  ExternalLink,
  Eye,
  EyeOff,
  Headphones,
  Loader2,
  Search,
} from 'lucide-react';
import { useId, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { formatDuration, formatPublishedDate } from '../../lib/format';
import {
  type AuthorMissingReleaseInput,
  buildReleaseWindowEntries,
  groupReleaseEntriesBySeries,
  loadReleaseViewSettings,
  RELEASE_WINDOW_OPTIONS,
  type ReleaseDisplayItem,
  type ReleaseEntry,
  type ReleaseLibraryScope,
  type ReleaseSeriesGroup,
  type ReleaseSourceFilter,
  type ReleaseViewTab,
  type ReleaseWindowDays,
  type SeriesMissingReleaseInput,
  saveReleaseViewSettings,
  UPCOMING_WINDOW_OPTIONS,
  type UpcomingReleaseWindowDays,
} from '../../lib/release-window';
import { getMissingBookUnmonitorKey, type MissingSeriesBookItem } from '../../lib/series-missing';
import { usePopoverDismiss } from '../../lib/usePopoverDismiss';
import { usePopoverPosition } from '../../lib/usePopoverPosition';
import {
  computeGridColumnCount,
  useContainerWidth,
  useWindowVirtualizer,
} from '../../lib/useWindowVirtualizer';
import type { BookSummary } from '../../types/api';
import { BookCard } from './BookCard';
import { MissingSeriesBookCard } from './MissingSeriesBookCard';
import { SeriesBookCountBadge, SeriesCoverGrid } from './SeriesCard';

interface RecentUpcomingReleasesViewProps {
  books: readonly BookSummary[];
  seriesMissing: readonly SeriesMissingReleaseInput[];
  authorMissing: readonly AuthorMissingReleaseInput[];
  libraryNamesById?: Readonly<Record<string, string>>;
  pastDays: ReleaseWindowDays;
  onPastDaysChange: (days: ReleaseWindowDays) => void;
  futureDays: UpcomingReleaseWindowDays;
  onFutureDaysChange: (days: UpcomingReleaseWindowDays) => void;
  libraryScope: ReleaseLibraryScope;
  onLibraryScopeChange: (scope: ReleaseLibraryScope) => void;
  search: string;
  selectedAuthor: string;
  viewMode: 'grid' | 'list';
  cardSizePx: number;
  isCompactCard: boolean;
  coverVersions: Record<string, number>;
  isAdmin: boolean;
  unmonitoredKeys: ReadonlySet<string>;
  showUnmonitoredMissing: boolean;
  onToggleShowUnmonitored: () => void;
  togglingKey: string | null;
  onToggleUnmonitor: (
    item: MissingSeriesBookItem,
    meta: { seriesId: string | null; seriesName: string | null }
  ) => void;
}

const SOURCE_FILTER_OPTIONS: Array<{ value: ReleaseSourceFilter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'owned', label: 'In Library' },
  { value: 'missing', label: 'Missing' },
];

const LIBRARY_SCOPE_OPTIONS: Array<{ value: ReleaseLibraryScope; label: string }> = [
  { value: 'current', label: 'Current' },
  { value: 'all', label: 'All Libraries' },
];

const GROUP_MODE_OPTIONS: Array<{ value: boolean; label: string }> = [
  { value: false, label: 'Books' },
  { value: true, label: 'Series' },
];

interface GroupedReleaseSeriesCardProps {
  group: ReleaseSeriesGroup;
  coverVersions: Record<string, number>;
  libraryLabel?: string;
  togglingKey: string | null;
  onToggleUnmonitor?: (
    item: MissingSeriesBookItem,
    meta: { seriesId: string | null; seriesName: string | null }
  ) => void;
}

function GroupedReleaseSeriesCard({
  group,
  coverVersions,
  libraryLabel,
  togglingKey,
  onToggleUnmonitor,
}: GroupedReleaseSeriesCardProps) {
  const allMissing = group.missingCount > 0 && group.ownedCount === 0;
  const mixed = group.missingCount > 0 && group.ownedCount > 0;
  const hasMissing = group.missingCount > 0;
  const dateLabel = formatPublishedDate(group.publishedDate, null) ?? group.publishedDate;

  const missingEntries = group.entries.filter(
    (e): e is Extract<ReleaseEntry, { kind: 'missing' }> => e.kind === 'missing'
  );
  const firstMissing = missingEntries[0] ?? null;
  const allUnmonitored = missingEntries.length > 0 && missingEntries.every((e) => e.isUnmonitored);
  const firstUnmonitorKey = firstMissing
    ? getMissingBookUnmonitorKey(firstMissing.missing, firstMissing.seriesId)
    : null;
  const isTogglingUnmonitor = Boolean(firstUnmonitorKey && togglingKey === firstUnmonitorKey);

  const [menuOpen, setMenuOpen] = useState(false);
  const menuId = useId();
  const searchMenuContainerRef = useRef<HTMLDivElement>(null);
  const searchTriggerRef = useRef<HTMLButtonElement>(null);
  const searchPanelRef = useRef<HTMLDivElement>(null);

  const popoverStyle = usePopoverPosition({
    open: menuOpen,
    anchorRef: searchMenuContainerRef,
    panelRef: searchPanelRef,
    align: 'right',
    side: 'bottom',
    offset: 6,
    recomputeKey: firstMissing?.missing.customSearchLinks.length ?? 0,
    topLayer: true,
  });

  usePopoverDismiss({
    open: menuOpen,
    containerRef: searchMenuContainerRef,
    onClose: () => setMenuOpen(false),
    returnFocusRef: searchTriggerRef,
  });

  const coverGrid = <SeriesCoverGrid books={group.previewBooks} coverVersions={coverVersions} />;

  return (
    <div
      className={`@container group relative flex h-full flex-col rounded-2xl border bg-stone-900/40 transition hover:bg-stone-900/70 ${
        menuOpen ? 'z-30' : ''
      } ${
        hasMissing
          ? allUnmonitored
            ? 'border-dashed border-stone-700/70 opacity-65 hover:border-stone-500/70 hover:opacity-90'
            : 'border-dashed border-amber-500/35 hover:border-amber-400/65'
          : 'border-stone-800/80 hover:border-stone-700'
      }`}
    >
      <div className="relative aspect-square w-full">
        <div className="relative h-full w-full overflow-hidden rounded-t-2xl bg-stone-950/70 theme-card-elevation">
          {group.seriesHref ? (
            <Link to={group.seriesHref} className="block h-full w-full">
              {coverGrid}
            </Link>
          ) : (
            coverGrid
          )}

          <div className="pointer-events-none absolute inset-0 z-10 bg-gradient-to-t from-stone-950/90 via-stone-950/25 to-transparent" />

          {allMissing ? (
            <div className="pointer-events-none absolute left-1.5 top-1.5 z-20 rounded-full border border-amber-500/40 bg-stone-950/85 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-300 shadow @[160px]:left-2 @[160px]:top-2 @[160px]:px-2">
              {allUnmonitored ? 'Unmonitored' : 'Missing'}
            </div>
          ) : mixed ? (
            <div className="pointer-events-none absolute left-1.5 top-1.5 z-20 rounded-full border border-amber-500/40 bg-stone-950/85 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-300 shadow @[160px]:left-2 @[160px]:top-2 @[160px]:px-2">
              {group.missingCount} Missing
            </div>
          ) : null}

          <SeriesBookCountBadge
            count={group.entries.length}
            className="pointer-events-none absolute right-1.5 top-1.5 z-20 @[160px]:right-2 @[160px]:top-2"
          />

          {libraryLabel && (
            <div
              title={`Library: ${libraryLabel}`}
              className="pointer-events-none absolute bottom-2 left-1.5 z-20 max-w-[calc(100%-3rem)] truncate rounded-full border border-stone-700/70 bg-stone-950/85 px-2 py-0.5 text-[10px] font-medium text-stone-200 shadow backdrop-blur-sm @[160px]:left-2"
            >
              {libraryLabel}
            </div>
          )}
        </div>

        {firstMissing && (
          <div ref={searchMenuContainerRef} className="absolute bottom-2 right-2 z-20">
            <button
              ref={searchTriggerRef}
              type="button"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              aria-controls={menuOpen ? menuId : undefined}
              aria-label={`Search links for ${group.seriesName}`}
              title="Search links"
              onClick={() => setMenuOpen((prev) => !prev)}
              className={`inline-flex h-7 w-7 items-center justify-center rounded-lg border shadow backdrop-blur-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70 ${
                menuOpen
                  ? 'border-amber-500/60 bg-stone-950/95 text-amber-300'
                  : 'border-stone-600/70 bg-stone-950/85 text-stone-200 hover:border-amber-400/70 hover:bg-stone-900 hover:text-amber-200'
              }`}
            >
              <Search className="h-3.5 w-3.5" />
            </button>
            {menuOpen && (
              <div
                id={menuId}
                ref={searchPanelRef}
                popover="manual"
                role="menu"
                aria-label={`Search links for ${group.seriesName}`}
                style={popoverStyle}
                className="animate-popover-in absolute z-40 m-0 w-52 overflow-y-auto rounded-xl border border-stone-700/80 bg-stone-900/95 theme-popover-shadow backdrop-blur-xl"
              >
                <div className="py-1">
                  <a
                    role="menuitem"
                    href={firstMissing.missing.audibleUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setMenuOpen(false)}
                    className="group/item flex items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none"
                  >
                    <span
                      aria-hidden="true"
                      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/25"
                    >
                      <Headphones className="h-3.5 w-3.5" />
                    </span>
                    <span className="min-w-0 flex-1 truncate text-xs font-medium text-stone-100 transition group-hover/item:text-amber-200">
                      Audible
                    </span>
                    <ExternalLink
                      aria-hidden="true"
                      className="h-3.5 w-3.5 shrink-0 text-stone-500 transition group-hover/item:text-amber-300"
                    />
                  </a>
                  {firstMissing.missing.customSearchLinks.map((custom) => (
                    <a
                      key={custom.id}
                      role="menuitem"
                      href={custom.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => setMenuOpen(false)}
                      className="group/item flex items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none"
                    >
                      <span
                        aria-hidden="true"
                        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-stone-800 text-stone-300 ring-1 ring-stone-700/80"
                      >
                        <Search className="h-3.5 w-3.5" />
                      </span>
                      <span className="min-w-0 flex-1 truncate text-xs font-medium text-stone-100 transition group-hover/item:text-amber-200">
                        {custom.label}
                      </span>
                      <ExternalLink
                        aria-hidden="true"
                        className="h-3.5 w-3.5 shrink-0 text-stone-500 transition group-hover/item:text-amber-300"
                      />
                    </a>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="flex min-w-0 flex-1 flex-col justify-between gap-1 p-2 @[160px]:p-2.5">
        <div className="flex min-w-0 flex-col gap-0.5">
          {group.seriesHref ? (
            <Link
              to={group.seriesHref}
              className="line-clamp-2 text-xs font-semibold leading-snug text-stone-200 transition hover:text-amber-200 @[160px]:text-sm"
              title={group.seriesName}
            >
              {group.seriesName}
            </Link>
          ) : (
            <p
              className="line-clamp-2 text-xs font-semibold leading-snug text-stone-200 @[160px]:text-sm"
              title={group.seriesName}
            >
              {group.seriesName}
            </p>
          )}
          {group.authorLabel && (
            <p
              className="truncate text-[11px] font-medium text-amber-400/85"
              title={group.authorLabel}
            >
              {group.authorLabel}
            </p>
          )}
        </div>
        <div className="flex items-center justify-between gap-1.5">
          <p
            className="min-w-0 flex-1 truncate text-[11px] text-stone-400"
            title={`${dateLabel} · ${group.entries.length} releases`}
          >
            {dateLabel} · {group.entries.length} releases
          </p>
          {onToggleUnmonitor && firstMissing && (
            <button
              type="button"
              onClick={() =>
                onToggleUnmonitor(firstMissing.missing, {
                  seriesId: firstMissing.seriesId,
                  seriesName: firstMissing.seriesName,
                })
              }
              disabled={isTogglingUnmonitor}
              aria-label={
                allUnmonitored
                  ? `Re-monitor ${firstMissing.missing.title}`
                  : `Unmonitor ${firstMissing.missing.title}`
              }
              title={
                allUnmonitored ? 'Re-monitor missing release' : 'Unmonitor latest missing release'
              }
              className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70 disabled:cursor-not-allowed disabled:opacity-50 ${
                allUnmonitored
                  ? 'border-amber-500/40 bg-amber-500/10 text-amber-300 hover:border-amber-400/70 hover:bg-amber-500/20'
                  : 'border-stone-700/70 bg-stone-900/80 text-stone-400 hover:border-stone-500 hover:bg-stone-800 hover:text-stone-100'
              }`}
            >
              {isTogglingUnmonitor ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : allUnmonitored ? (
                <Eye className="h-3.5 w-3.5" />
              ) : (
                <EyeOff className="h-3.5 w-3.5" />
              )}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

interface ReleaseSectionContentProps {
  entries: ReleaseEntry[];
  emptyText: string;
  showLibrary: boolean;
  groupBySeries: boolean;
  viewMode: 'grid' | 'list';
  cardSizePx: number;
  isCompactCard: boolean;
  coverVersions: Record<string, number>;
  isAdmin: boolean;
  togglingKey: string | null;
  onToggleUnmonitor: (
    item: MissingSeriesBookItem,
    meta: { seriesId: string | null; seriesName: string | null }
  ) => void;
}

function ReleaseSectionContent({
  entries,
  emptyText,
  showLibrary,
  groupBySeries,
  viewMode,
  cardSizePx,
  isCompactCard,
  coverVersions,
  isAdmin,
  togglingKey,
  onToggleUnmonitor,
}: ReleaseSectionContentProps) {
  const displayItems: ReleaseDisplayItem[] = useMemo(
    () =>
      groupBySeries
        ? groupReleaseEntriesBySeries(entries)
        : entries.map((entry) => ({ kind: 'entry' as const, entry })),
    [entries, groupBySeries]
  );

  const gridContainerRef = useRef<HTMLDivElement>(null);
  const { width: gridWidth, windowWidth } = useContainerWidth(gridContainerRef);
  const columnCount = useMemo(
    () => computeGridColumnCount(gridWidth, cardSizePx, 16, 640, windowWidth),
    [gridWidth, cardSizePx, windowWidth]
  );
  const colWidth = gridWidth > 0 ? (gridWidth - (columnCount - 1) * 16) / columnCount : cardSizePx;
  const rowHeight = Math.round(colWidth + (isCompactCard ? 60 : 76) + 16);
  const gridItemCount = viewMode === 'grid' ? displayItems.length : 0;
  const rowCount = Math.ceil(gridItemCount / columnCount);
  const virtual = useWindowVirtualizer({
    count: gridItemCount > 0 ? rowCount : 0,
    rowHeight,
    containerRef: gridContainerRef,
    overscan: 4,
  });

  if (displayItems.length === 0) {
    return (
      <div className="rounded-2xl border border-stone-800/80 bg-stone-900/30 px-4 py-10 text-center text-sm text-stone-400">
        {emptyText}
      </div>
    );
  }

  if (viewMode === 'grid') {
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
            const rowItems = displayItems.slice(rowIdx * columnCount, (rowIdx + 1) * columnCount);
            const first = rowItems[0];
            const rowKey = first
              ? first.kind === 'series-group'
                ? first.group.key
                : first.entry.key
              : `row-${rowIdx}`;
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
                  if (item.kind === 'series-group') {
                    const { group } = item;
                    const libraryLabel =
                      showLibrary && group.libraryNames.length > 0
                        ? group.libraryNames.join(', ')
                        : undefined;
                    return (
                      <GroupedReleaseSeriesCard
                        key={group.key}
                        group={group}
                        coverVersions={coverVersions}
                        libraryLabel={libraryLabel}
                        togglingKey={togglingKey}
                        onToggleUnmonitor={isAdmin ? onToggleUnmonitor : undefined}
                      />
                    );
                  }

                  const { entry } = item;
                  const libraryLabel =
                    showLibrary && entry.libraryNames.length > 0
                      ? entry.libraryNames.join(', ')
                      : undefined;
                  if (entry.kind === 'owned') {
                    const b = entry.book;
                    return (
                      <BookCard
                        key={entry.key}
                        book={b}
                        coverVersion={coverVersions[b.id] ?? 0}
                        compact={isCompactCard}
                        metaLine={formatPublishedDate(b.publishedDate, b.publishedYear)}
                        libraryLabel={libraryLabel}
                      />
                    );
                  }
                  const unmonitorKey = getMissingBookUnmonitorKey(entry.missing, entry.seriesId);
                  return (
                    <MissingSeriesBookCard
                      key={entry.key}
                      item={entry.missing}
                      seriesId={entry.seriesId}
                      seriesName={entry.seriesName ?? undefined}
                      seriesHref={entry.seriesHref ?? undefined}
                      libraryLabel={libraryLabel}
                      isUnmonitored={entry.isUnmonitored}
                      togglingUnmonitor={togglingKey === unmonitorKey}
                      onToggleUnmonitor={isAdmin ? onToggleUnmonitor : undefined}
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

  return (
    <div className="max-w-full overflow-hidden rounded-2xl border border-stone-800/80 bg-stone-900/40">
      <div className="w-full overflow-x-auto">
        <table
          className={`w-full table-fixed text-left text-sm ${
            showLibrary ? 'min-w-[840px]' : 'min-w-[720px]'
          }`}
        >
          <thead>
            <tr className="border-b border-stone-800/80 bg-stone-900/70 text-[11px] font-semibold uppercase tracking-wider text-stone-400">
              <th className="w-[220px] py-2.5 pl-4 pr-3 sm:w-auto">Title</th>
              <th className="w-28 whitespace-nowrap px-3 py-2.5">Release Date</th>
              <th className="w-36 px-3 py-2.5">Status</th>
              <th className="w-36 px-3 py-2.5 sm:w-40">Author</th>
              <th className="w-36 px-3 py-2.5">Series</th>
              {showLibrary && <th className="w-28 px-3 py-2.5 lg:w-32">Library</th>}
              <th className="w-24 py-2.5 pl-3 pr-4">Length</th>
            </tr>
          </thead>
          <tbody>
            {displayItems.map((item) => {
              if (item.kind === 'series-group') {
                const { group } = item;
                const releaseLabel =
                  formatPublishedDate(group.publishedDate, null) ?? group.publishedDate;
                const statusText =
                  group.missingCount > 0 && group.ownedCount === 0
                    ? `${group.missingCount} Missing`
                    : group.missingCount > 0
                      ? `${group.ownedCount} In Library · ${group.missingCount} Missing`
                      : `${group.ownedCount} In Library`;
                return (
                  <tr
                    key={group.key}
                    className="border-b border-stone-800/70 transition last:border-b-0 hover:bg-stone-900/60"
                  >
                    <td className="py-2.5 pl-4 pr-3">
                      {group.seriesHref ? (
                        <Link
                          to={group.seriesHref}
                          className="group flex min-w-0 items-center gap-3"
                        >
                          <div className="relative h-11 w-11 shrink-0 overflow-hidden rounded-lg border border-stone-800 bg-stone-950/80">
                            <SeriesCoverGrid
                              books={group.previewBooks}
                              coverVersions={coverVersions}
                              compact
                            />
                          </div>
                          <span className="truncate font-medium text-stone-100 transition group-hover:text-amber-300">
                            {group.seriesName}
                          </span>
                        </Link>
                      ) : (
                        <div className="flex min-w-0 items-center gap-3">
                          <div className="relative h-11 w-11 shrink-0 overflow-hidden rounded-lg border border-stone-800 bg-stone-950/80">
                            <SeriesCoverGrid
                              books={group.previewBooks}
                              coverVersions={coverVersions}
                              compact
                            />
                          </div>
                          <span className="truncate font-medium text-stone-100">
                            {group.seriesName}
                          </span>
                        </div>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-xs text-stone-300">
                      {releaseLabel}
                    </td>
                    <td className="px-3 py-2.5">
                      <span className="inline-flex items-center rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-300 ring-1 ring-amber-500/30">
                        {statusText}
                      </span>
                    </td>
                    <td className="truncate px-3 py-2.5 text-stone-300">
                      {group.authorLabel ?? '—'}
                    </td>
                    <td className="truncate px-3 py-2.5 text-stone-400">
                      {group.entries.length} releases
                    </td>
                    {showLibrary && (
                      <td
                        className="truncate px-3 py-2.5 text-xs text-stone-300"
                        title={group.libraryNames.join(', ') || undefined}
                      >
                        {group.libraryNames.length > 0 ? group.libraryNames.join(', ') : '—'}
                      </td>
                    )}
                    <td className="whitespace-nowrap py-2.5 pl-3 pr-4 text-xs text-stone-400">—</td>
                  </tr>
                );
              }

              const { entry } = item;
              if (entry.kind === 'owned') {
                const b = entry.book;
                const releaseLabel = formatPublishedDate(b.publishedDate, b.publishedYear);
                return (
                  <tr
                    key={entry.key}
                    className="border-b border-stone-800/70 transition last:border-b-0 hover:bg-stone-900/60"
                  >
                    <td className="py-2.5 pl-4 pr-3">
                      <Link to={`/books/${b.id}`} className="group flex min-w-0 items-center gap-3">
                        <div className="relative h-11 w-11 shrink-0 overflow-hidden rounded-lg border border-stone-800 bg-stone-950/80">
                          {b.hasCover ? (
                            <img
                              src={`/api/books/${b.id}/cover${coverVersions[b.id] ? `?v=${coverVersions[b.id]}` : ''}`}
                              alt=""
                              loading="lazy"
                              decoding="async"
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center text-stone-500">
                              <BookDashed className="h-4 w-4" />
                            </div>
                          )}
                        </div>
                        <span className="truncate font-medium text-stone-100 transition group-hover:text-amber-300">
                          {b.title}
                        </span>
                      </Link>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-xs text-stone-300">
                      {releaseLabel ?? entry.publishedDate}
                    </td>
                    <td className="px-3 py-2.5">
                      <span className="inline-flex items-center rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-300 ring-1 ring-amber-500/30">
                        In Library
                      </span>
                    </td>
                    <td className="truncate px-3 py-2.5 text-stone-300">
                      {entry.authorLabel ?? '—'}
                    </td>
                    <td className="truncate px-3 py-2.5 text-stone-400">
                      {entry.seriesName ?? '—'}
                    </td>
                    {showLibrary && (
                      <td
                        className="truncate px-3 py-2.5 text-xs text-stone-300"
                        title={entry.libraryNames.join(', ') || undefined}
                      >
                        {entry.libraryNames.length > 0 ? entry.libraryNames.join(', ') : '—'}
                      </td>
                    )}
                    <td className="whitespace-nowrap py-2.5 pl-3 pr-4 text-xs text-stone-400">
                      {b.durationSec ? formatDuration(b.durationSec) : '—'}
                    </td>
                  </tr>
                );
              }

              const { missing } = entry;
              const releaseLabel = formatPublishedDate(
                missing.publishedDate,
                missing.publishedYear
              );
              const unmonitorKey = getMissingBookUnmonitorKey(missing, entry.seriesId);
              const isToggling = togglingKey === unmonitorKey;

              return (
                <tr
                  key={entry.key}
                  className="border-b border-stone-800/70 transition last:border-b-0 hover:bg-stone-900/60"
                >
                  <td className="py-2.5 pl-4 pr-3">
                    {entry.seriesHref ? (
                      <Link to={entry.seriesHref} className="group flex min-w-0 items-center gap-3">
                        <div className="relative h-11 w-11 shrink-0 overflow-hidden rounded-lg border border-dashed border-amber-500/40 bg-stone-950/80">
                          {missing.coverUrl ? (
                            <img
                              src={missing.coverUrl}
                              alt=""
                              loading="lazy"
                              decoding="async"
                              className="h-full w-full object-cover opacity-85"
                            />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center text-stone-500">
                              <BookDashed className="h-4 w-4" />
                            </div>
                          )}
                        </div>
                        <span className="truncate font-medium text-stone-200 transition group-hover:text-amber-300">
                          {missing.title}
                        </span>
                      </Link>
                    ) : (
                      <div className="flex min-w-0 items-center gap-3">
                        <div className="relative h-11 w-11 shrink-0 overflow-hidden rounded-lg border border-dashed border-amber-500/40 bg-stone-950/80">
                          {missing.coverUrl ? (
                            <img
                              src={missing.coverUrl}
                              alt=""
                              loading="lazy"
                              decoding="async"
                              className="h-full w-full object-cover opacity-85"
                            />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center text-stone-500">
                              <BookDashed className="h-4 w-4" />
                            </div>
                          )}
                        </div>
                        <span className="truncate font-medium text-stone-200">{missing.title}</span>
                      </div>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-xs text-stone-300">
                    {releaseLabel ?? entry.publishedDate}
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="inline-flex items-center gap-1.5">
                      <a
                        href={missing.audibleUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="View on Audible"
                        className="inline-flex items-center gap-1 rounded-lg border border-stone-700/80 bg-stone-900/80 px-2 py-1 text-[11px] font-medium text-stone-200 transition hover:border-amber-500/50 hover:text-amber-300"
                      >
                        <span>Audible</span>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                      {isAdmin && (
                        <button
                          type="button"
                          disabled={isToggling}
                          onClick={() =>
                            onToggleUnmonitor(missing, {
                              seriesId: entry.seriesId,
                              seriesName: entry.seriesName,
                            })
                          }
                          title={entry.isUnmonitored ? 'Monitor book' : 'Ignore / unmonitor book'}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-stone-700/80 bg-stone-900/80 text-stone-400 transition hover:border-stone-500 hover:text-stone-100 disabled:opacity-50"
                        >
                          {isToggling ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : entry.isUnmonitored ? (
                            <Eye className="h-3.5 w-3.5" />
                          ) : (
                            <EyeOff className="h-3.5 w-3.5" />
                          )}
                        </button>
                      )}
                    </div>
                  </td>
                  <td className="truncate px-3 py-2.5 text-stone-300">
                    {entry.authorLabel ?? '—'}
                  </td>
                  <td className="truncate px-3 py-2.5 text-stone-400">
                    {entry.seriesName && entry.seriesHref ? (
                      <Link
                        to={entry.seriesHref}
                        className="truncate text-stone-300 transition hover:text-amber-300"
                      >
                        {entry.seriesName}
                      </Link>
                    ) : (
                      (entry.seriesName ?? '—')
                    )}
                  </td>
                  {showLibrary && (
                    <td
                      className="truncate px-3 py-2.5 text-xs text-stone-300"
                      title={entry.libraryNames.join(', ') || undefined}
                    >
                      {entry.libraryNames.length > 0 ? entry.libraryNames.join(', ') : '—'}
                    </td>
                  )}
                  <td className="whitespace-nowrap py-2.5 pl-3 pr-4 text-xs text-stone-400">
                    {missing.durationSec ? formatDuration(missing.durationSec) : '—'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function RecentUpcomingReleasesView({
  books,
  seriesMissing,
  authorMissing,
  libraryNamesById,
  pastDays,
  onPastDaysChange,
  futureDays,
  onFutureDaysChange,
  libraryScope,
  onLibraryScopeChange,
  search,
  selectedAuthor,
  viewMode,
  cardSizePx,
  isCompactCard,
  coverVersions,
  isAdmin,
  unmonitoredKeys,
  showUnmonitoredMissing,
  onToggleShowUnmonitored,
  togglingKey,
  onToggleUnmonitor,
}: RecentUpcomingReleasesViewProps) {
  const [sourceFilter, setSourceFilter] = useState<ReleaseSourceFilter>(
    () => loadReleaseViewSettings().sourceFilter
  );
  const [activeTab, setActiveTab] = useState<ReleaseViewTab>(
    () => loadReleaseViewSettings().activeTab
  );
  const [groupBySeries, setGroupBySeries] = useState<boolean>(
    () => loadReleaseViewSettings().groupBySeries
  );

  const handleSourceFilterChange = (next: ReleaseSourceFilter) => {
    setSourceFilter(next);
    saveReleaseViewSettings({ sourceFilter: next });
  };

  const handleActiveTabChange = (next: ReleaseViewTab) => {
    setActiveTab(next);
    saveReleaseViewSettings({ activeTab: next });
  };

  const handleGroupBySeriesChange = (next: boolean) => {
    setGroupBySeries(next);
    saveReleaseViewSettings({ groupBySeries: next });
  };

  const { recent, upcoming, unmonitoredInWindowCount } = useMemo(
    () =>
      buildReleaseWindowEntries({
        books,
        seriesMissing,
        authorMissing,
        pastDays,
        futureDays,
        sourceFilter: activeTab === 'upcoming' ? 'all' : sourceFilter,
        includeUnmonitored: showUnmonitoredMissing,
        unmonitoredKeys,
        search,
        authorFilter: selectedAuthor,
        libraryNamesById,
      }),
    [
      books,
      seriesMissing,
      authorMissing,
      pastDays,
      futureDays,
      activeTab,
      sourceFilter,
      showUnmonitoredMissing,
      unmonitoredKeys,
      search,
      selectedAuthor,
      libraryNamesById,
    ]
  );

  return (
    <div className="space-y-4">
      {/* Tabs */}
      <div
        role="tablist"
        aria-label="Release sections"
        className="inline-flex rounded-xl border border-stone-800/80 bg-stone-900/60 p-1"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'recent'}
          onClick={() => handleActiveTabChange('recent')}
          className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-1.5 text-sm font-medium transition ${
            activeTab === 'recent'
              ? 'bg-amber-500/20 text-amber-300 shadow-sm'
              : 'text-stone-400 hover:text-stone-200'
          }`}
        >
          <CalendarCheck2 className="h-4 w-4" />
          <span>Recently Released</span>
          <span
            className={`rounded-full px-1.5 py-0.5 text-[11px] font-semibold leading-none ${
              activeTab === 'recent'
                ? 'bg-amber-500/25 text-amber-200'
                : 'bg-stone-800 text-stone-400'
            }`}
          >
            {recent.length}
          </span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'upcoming'}
          onClick={() => handleActiveTabChange('upcoming')}
          className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-1.5 text-sm font-medium transition ${
            activeTab === 'upcoming'
              ? 'theme-accent-2-pill shadow-sm'
              : 'text-stone-400 hover:text-stone-200'
          }`}
        >
          <CalendarClock className="h-4 w-4" />
          <span>Upcoming Releases</span>
          <span
            className={`rounded-full px-1.5 py-0.5 text-[11px] font-semibold leading-none ${
              activeTab === 'upcoming'
                ? 'bg-stone-950/30 text-current'
                : 'bg-stone-800 text-stone-400'
            }`}
          >
            {upcoming.length}
          </span>
        </button>
      </div>

      {/* Controls bar */}
      <div className="theme-card-elevation relative flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-stone-800/80 bg-stone-900/60 px-4 py-3">
        <div className="flex flex-wrap items-center gap-4">
          {/* Active tab date window toggle */}
          {activeTab === 'recent' ? (
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-medium text-stone-400">Window:</span>
              <div className="inline-flex rounded-lg border border-stone-800 bg-stone-950/60 p-0.5">
                {RELEASE_WINDOW_OPTIONS.map((days) => (
                  <button
                    key={days}
                    type="button"
                    onClick={() => onPastDaysChange(days)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                      pastDays === days
                        ? 'bg-amber-500/20 text-amber-300'
                        : 'text-stone-400 hover:text-stone-200'
                    }`}
                  >
                    {days}d
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-medium text-stone-400">Window:</span>
              <div className="inline-flex rounded-lg border border-stone-800 bg-stone-950/60 p-0.5">
                {UPCOMING_WINDOW_OPTIONS.map((days) => (
                  <button
                    key={days}
                    type="button"
                    onClick={() => onFutureDaysChange(days)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                      futureDays === days
                        ? 'theme-accent-2-pill'
                        : 'text-stone-400 hover:text-stone-200'
                    }`}
                  >
                    {days === 'all' ? 'All' : `${days}d`}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Source filter (only relevant for Recently Released) */}
          {activeTab === 'recent' && (
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-medium text-stone-400">Show:</span>
              <div className="inline-flex rounded-lg border border-stone-800 bg-stone-950/60 p-0.5">
                {SOURCE_FILTER_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => handleSourceFilterChange(opt.value)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                      sourceFilter === opt.value
                        ? 'bg-stone-800 text-stone-100'
                        : 'text-stone-400 hover:text-stone-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Library scope toggle */}
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-medium text-stone-400">Libraries:</span>
            <div className="inline-flex rounded-lg border border-stone-800 bg-stone-950/60 p-0.5">
              {LIBRARY_SCOPE_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => onLibraryScopeChange(opt.value)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                    libraryScope === opt.value
                      ? 'bg-stone-800 text-stone-100'
                      : 'text-stone-400 hover:text-stone-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Group by series toggle */}
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-medium text-stone-400">Group:</span>
            <div className="inline-flex rounded-lg border border-stone-800 bg-stone-950/60 p-0.5">
              {GROUP_MODE_OPTIONS.map((opt) => (
                <button
                  key={opt.label}
                  type="button"
                  onClick={() => handleGroupBySeriesChange(opt.value)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                    groupBySeries === opt.value
                      ? 'bg-amber-500/20 text-amber-300'
                      : 'text-stone-400 hover:text-stone-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {unmonitoredInWindowCount > 0 && (
          <div className="flex items-center gap-2">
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
                {showUnmonitoredMissing ? 'Hide' : 'Show'} unmonitored ({unmonitoredInWindowCount})
              </span>
            </button>
          </div>
        )}
      </div>

      {/* Active Tab Content */}
      <div role="tabpanel">
        {activeTab === 'recent' ? (
          <ReleaseSectionContent
            key="recent"
            entries={recent}
            emptyText={`No recently released books found in the last ${pastDays} days.`}
            showLibrary={libraryScope === 'all'}
            groupBySeries={groupBySeries}
            viewMode={viewMode}
            cardSizePx={cardSizePx}
            isCompactCard={isCompactCard}
            coverVersions={coverVersions}
            isAdmin={isAdmin}
            togglingKey={togglingKey}
            onToggleUnmonitor={onToggleUnmonitor}
          />
        ) : (
          <ReleaseSectionContent
            key="upcoming"
            entries={upcoming}
            emptyText={`${
              futureDays === 'all'
                ? 'No upcoming releases found.'
                : `No upcoming releases found in the next ${futureDays} days.`
            }${isAdmin ? ' Use Manage → Check Audible to scan series for upcoming releases.' : ''}`}
            showLibrary={libraryScope === 'all'}
            groupBySeries={groupBySeries}
            viewMode={viewMode}
            cardSizePx={cardSizePx}
            isCompactCard={isCompactCard}
            coverVersions={coverVersions}
            isAdmin={isAdmin}
            togglingKey={togglingKey}
            onToggleUnmonitor={onToggleUnmonitor}
          />
        )}
      </div>
    </div>
  );
}
