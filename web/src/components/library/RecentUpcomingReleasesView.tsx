import {
  BookDashed,
  CalendarCheck2,
  CalendarClock,
  ExternalLink,
  Eye,
  EyeOff,
  Loader2,
} from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { formatDuration, formatPublishedDate } from '../../lib/format';
import {
  type AuthorMissingReleaseInput,
  buildReleaseWindowEntries,
  loadReleaseViewSettings,
  RELEASE_WINDOW_OPTIONS,
  type ReleaseEntry,
  type ReleaseLibraryScope,
  type ReleaseSourceFilter,
  type ReleaseViewTab,
  type ReleaseWindowDays,
  type SeriesMissingReleaseInput,
  saveReleaseViewSettings,
  UPCOMING_WINDOW_OPTIONS,
  type UpcomingReleaseWindowDays,
} from '../../lib/release-window';
import { getMissingBookUnmonitorKey, type MissingSeriesBookItem } from '../../lib/series-missing';
import {
  computeGridColumnCount,
  useContainerWidth,
  useWindowVirtualizer,
} from '../../lib/useWindowVirtualizer';
import type { BookSummary } from '../../types/api';
import { BookCard } from './BookCard';
import { MissingSeriesBookCard } from './MissingSeriesBookCard';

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

interface ReleaseSectionContentProps {
  entries: ReleaseEntry[];
  emptyText: string;
  showLibrary: boolean;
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
  viewMode,
  cardSizePx,
  isCompactCard,
  coverVersions,
  isAdmin,
  togglingKey,
  onToggleUnmonitor,
}: ReleaseSectionContentProps) {
  const gridContainerRef = useRef<HTMLDivElement>(null);
  const { width: gridWidth, windowWidth } = useContainerWidth(gridContainerRef);
  const columnCount = useMemo(
    () => computeGridColumnCount(gridWidth, cardSizePx, 16, 640, windowWidth),
    [gridWidth, cardSizePx, windowWidth]
  );
  const colWidth = gridWidth > 0 ? (gridWidth - (columnCount - 1) * 16) / columnCount : cardSizePx;
  const rowHeight = Math.round(colWidth + (isCompactCard ? 60 : 76) + 16);
  const gridItemCount = viewMode === 'grid' ? entries.length : 0;
  const rowCount = Math.ceil(gridItemCount / columnCount);
  const virtual = useWindowVirtualizer({
    count: gridItemCount > 0 ? rowCount : 0,
    rowHeight,
    containerRef: gridContainerRef,
    overscan: 4,
  });

  if (entries.length === 0) {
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
            const rowItems = entries.slice(rowIdx * columnCount, (rowIdx + 1) * columnCount);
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
                {rowItems.map((entry) => {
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
            {entries.map((entry) => {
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

  const handleSourceFilterChange = (next: ReleaseSourceFilter) => {
    setSourceFilter(next);
    saveReleaseViewSettings({ sourceFilter: next });
  };

  const handleActiveTabChange = (next: ReleaseViewTab) => {
    setActiveTab(next);
    saveReleaseViewSettings({ activeTab: next });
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
