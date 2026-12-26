import { BookDashed, ChevronDown, ChevronRight, EyeOff } from 'lucide-react';
import { type CSSProperties, Fragment, useCallback, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { formatDuration, formatPublishedDate } from '../../lib/format';
import type { libraryPaths } from '../../lib/library-routes';
import {
  type AuthorMissingBookEntry,
  buildMissingBookDetailHref,
  buildMissingBookDetailPreview,
  getMissingBookUnmonitorKey,
  type MissingSeriesBookItem,
} from '../../lib/series-missing';
import { MissingBookInlineLinks } from './MissingBookSearchLinksMenu';
import { MissingSeriesBookCard } from './MissingSeriesBookCard';

interface AuthorMissingBooksSectionProps {
  authorMissingBooks: AuthorMissingBookEntry[];
  search: string;
  groupSeries: boolean;
  seriesIdByName: Map<string, string>;
  viewMode: 'grid' | 'list';
  gridStyle: CSSProperties;
  paths: ReturnType<typeof libraryPaths>;
  isAdmin: boolean;
  showUnmonitoredMissing: boolean;
  onToggleShowUnmonitored: () => void;
  togglingKey: string | null;
  onToggleUnmonitor: (
    item: MissingSeriesBookItem,
    context?: { seriesId?: string | null; seriesName?: string | null }
  ) => Promise<void>;
}

function MissingBookFindLinks({
  item,
  seriesName,
  align = 'start',
}: {
  item: MissingSeriesBookItem;
  seriesName?: string | null;
  align?: 'start' | 'end';
}) {
  return <MissingBookInlineLinks item={item} seriesName={seriesName} align={align} />;
}

export function AuthorMissingBooksSection({
  authorMissingBooks,
  search,
  groupSeries,
  seriesIdByName,
  viewMode,
  gridStyle,
  paths,
  isAdmin,
  showUnmonitoredMissing,
  onToggleShowUnmonitored,
  togglingKey,
  onToggleUnmonitor,
}: AuthorMissingBooksSectionProps) {
  const [expandedMissingSeriesKeys, setExpandedMissingSeriesKeys] = useState<Set<string>>(
    () => new Set()
  );

  const toggleMissingSeriesExpanded = useCallback((key: string) => {
    setExpandedMissingSeriesKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const authorUnmonitoredCount = useMemo(
    () => authorMissingBooks.filter((entry) => entry.missing.isUnmonitored).length,
    [authorMissingBooks]
  );

  const filteredAuthorMissingBooks = useMemo(() => {
    if (authorMissingBooks.length === 0) return [];
    const visible = showUnmonitoredMissing
      ? authorMissingBooks
      : authorMissingBooks.filter((entry) => !entry.missing.isUnmonitored);
    const q = search.trim().toLowerCase();
    if (!q) return visible;
    return visible.filter(
      (entry) =>
        entry.missing.title.toLowerCase().includes(q) ||
        (entry.seriesName?.toLowerCase().includes(q) ?? false) ||
        (entry.missing.authorLabel?.toLowerCase().includes(q) ?? false)
    );
  }, [authorMissingBooks, search, showUnmonitoredMissing]);

  const authorMissingCollapsed = useMemo(() => {
    if (filteredAuthorMissingBooks.length === 0) {
      return {
        groups: [] as Array<{
          key: string;
          seriesName: string;
          seriesId: string | null;
          items: AuthorMissingBookEntry[];
        }>,
        standalones: [] as AuthorMissingBookEntry[],
      };
    }
    if (!groupSeries) {
      return { groups: [], standalones: filteredAuthorMissingBooks };
    }
    const bySeries = new Map<
      string,
      {
        key: string;
        seriesName: string;
        seriesId: string | null;
        items: AuthorMissingBookEntry[];
      }
    >();
    const standalones: AuthorMissingBookEntry[] = [];
    for (const entry of filteredAuthorMissingBooks) {
      if (!entry.seriesName) {
        standalones.push(entry);
        continue;
      }
      const lower = entry.seriesName.toLowerCase();
      const seriesId = seriesIdByName.get(lower) ?? null;
      const key = seriesId ? `id:${seriesId}` : `name:${lower}`;
      const existing = bySeries.get(key);
      if (existing) {
        existing.items.push(entry);
      } else {
        bySeries.set(key, {
          key,
          seriesName: entry.seriesName,
          seriesId,
          items: [entry],
        });
      }
    }
    const groups = Array.from(bySeries.values()).sort((a, b) =>
      a.seriesName.localeCompare(b.seriesName)
    );
    return { groups, standalones };
  }, [filteredAuthorMissingBooks, groupSeries, seriesIdByName]);

  const visibleUpcomingCount = useMemo(
    () => filteredAuthorMissingBooks.filter((entry) => entry.missing.isUpcoming).length,
    [filteredAuthorMissingBooks]
  );
  const visibleReleasedMissingCount = filteredAuthorMissingBooks.length - visibleUpcomingCount;

  if (filteredAuthorMissingBooks.length === 0 && authorUnmonitoredCount === 0) {
    return null;
  }

  const sectionHeadingLabel =
    visibleReleasedMissingCount > 0 && visibleUpcomingCount > 0
      ? `Missing & Upcoming (${filteredAuthorMissingBooks.length})`
      : visibleUpcomingCount > 0
        ? `Upcoming Releases (${visibleUpcomingCount})`
        : `Missing from Library (${filteredAuthorMissingBooks.length})`;

  return (
    <div className="space-y-4 border-t border-stone-800/70 pt-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-amber-300">
          <BookDashed className="h-4 w-4" />
          <span>{sectionHeadingLabel}</span>
        </h3>
        <div className="flex flex-wrap items-center gap-2">
          {authorUnmonitoredCount > 0 && (
            <button
              type="button"
              onClick={onToggleShowUnmonitored}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium transition ${
                showUnmonitoredMissing
                  ? 'border-stone-500 bg-stone-800 text-stone-100'
                  : 'border-stone-700/80 bg-stone-900/80 text-stone-400 hover:border-stone-600 hover:text-stone-200'
              }`}
            >
              <EyeOff className="h-3 w-3 shrink-0" />
              <span>
                {showUnmonitoredMissing ? 'Hide' : 'Show'} unmonitored ({authorUnmonitoredCount})
              </span>
            </button>
          )}
          {authorMissingCollapsed.groups.length > 0 && (
            <span className="text-xs text-stone-400">
              {authorMissingCollapsed.groups.length}{' '}
              {authorMissingCollapsed.groups.length === 1 ? 'series' : 'series'} collapsed
              {authorMissingCollapsed.standalones.length > 0 &&
                ` • ${authorMissingCollapsed.standalones.length} standalone`}
            </span>
          )}
        </div>
      </div>

      {viewMode === 'grid' ? (
        <div className="space-y-4">
          {authorMissingCollapsed.groups.length > 0 && (
            <div className="space-y-4">
              <div
                style={gridStyle}
                className="grid grid-cols-2 gap-4 sm:grid-cols-[repeat(auto-fill,minmax(var(--book-card-size),1fr))]"
              >
                {authorMissingCollapsed.groups.map((group) => {
                  const isExpanded = expandedMissingSeriesKeys.has(group.key);
                  const groupUpcomingCount = group.items.filter((e) => e.missing.isUpcoming).length;
                  const groupMissingCount = group.items.length - groupUpcomingCount;
                  const groupBadgeLabel =
                    groupMissingCount > 0 && groupUpcomingCount > 0
                      ? `${groupMissingCount} Missing · ${groupUpcomingCount} Upcoming`
                      : groupUpcomingCount > 0
                        ? `${groupUpcomingCount} Upcoming`
                        : `${groupMissingCount} Missing`;
                  const groupExpandedLabel =
                    groupMissingCount > 0 && groupUpcomingCount > 0
                      ? `(${groupMissingCount} missing, ${groupUpcomingCount} upcoming)`
                      : groupUpcomingCount > 0
                        ? `(${groupUpcomingCount} upcoming)`
                        : `(${groupMissingCount} missing)`;
                  const covers = group.items
                    .map((e) => e.missing.coverUrl)
                    .filter((u): u is string => Boolean(u))
                    .slice(0, 4);
                  return (
                    <Fragment key={group.key}>
                      <button
                        type="button"
                        onClick={() => toggleMissingSeriesExpanded(group.key)}
                        aria-expanded={isExpanded}
                        className={`group flex flex-col overflow-hidden rounded-2xl border border-dashed text-left transition ${
                          isExpanded
                            ? 'border-amber-400 bg-amber-500/10'
                            : 'border-amber-500/40 bg-stone-900/40 hover:border-amber-400/70 hover:bg-stone-900/70'
                        }`}
                      >
                        <div className="relative aspect-square w-full overflow-hidden bg-stone-950/70">
                          {covers.length > 0 ? (
                            <div
                              className={`grid h-full w-full ${
                                covers.length === 1 ? 'grid-cols-1' : 'grid-cols-2 grid-rows-2'
                              }`}
                            >
                              {covers.map((src, idx) => (
                                <img
                                  key={`${group.key}-cov-${idx}`}
                                  src={src}
                                  alt=""
                                  loading="lazy"
                                  className="h-full w-full object-cover opacity-65 transition-opacity group-hover:opacity-85"
                                />
                              ))}
                            </div>
                          ) : (
                            <div className="flex h-full w-full items-center justify-center">
                              <BookDashed className="h-8 w-8 text-amber-400/60" />
                            </div>
                          )}
                          <div className="pointer-events-none absolute left-2 top-2 rounded-full border border-amber-500/40 bg-stone-950/85 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-300 shadow">
                            {groupBadgeLabel}
                          </div>
                          <div className="pointer-events-none absolute bottom-2 right-2 flex h-6 w-6 items-center justify-center rounded-full bg-stone-950/85 text-amber-300 shadow">
                            {isExpanded ? (
                              <ChevronDown className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5" />
                            )}
                          </div>
                        </div>
                        <div className="flex flex-1 flex-col gap-0.5 p-2.5">
                          <p className="line-clamp-2 text-xs font-semibold text-stone-100 group-hover:text-amber-200">
                            {group.seriesName}
                          </p>
                          <p className="text-[11px] text-stone-400">
                            {group.seriesId ? 'Partially owned series' : 'Series not in library'}
                          </p>
                        </div>
                      </button>

                      {isExpanded && (
                        <div className="col-span-full space-y-3 rounded-2xl border border-dashed border-amber-500/35 bg-stone-900/40 p-4">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <h4 className="text-sm font-semibold text-amber-200">
                                {group.seriesName}
                              </h4>
                              <span className="text-xs text-stone-400">{groupExpandedLabel}</span>
                              {group.seriesId ? (
                                <Link
                                  to={paths.seriesDetail(group.seriesId)}
                                  className="text-xs font-medium text-amber-400 transition hover:text-amber-300"
                                >
                                  Open Series →
                                </Link>
                              ) : (
                                <Link
                                  to={paths.missingSeriesDetail(group.seriesName, {
                                    author: group.items[0]?.missing.authorLabel ?? null,
                                  })}
                                  state={{
                                    missingSeriesPreview: {
                                      name: group.seriesName,
                                      primaryAuthor: group.items[0]?.missing.authorLabel ?? null,
                                      coverUrls: group.items
                                        .map((i) => i.missing.coverUrl)
                                        .filter((u): u is string => Boolean(u))
                                        .slice(0, 4),
                                      bookCount: group.items.length,
                                    },
                                  }}
                                  className="text-xs font-medium text-amber-400 transition hover:text-amber-300"
                                >
                                  Open Series →
                                </Link>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={() => toggleMissingSeriesExpanded(group.key)}
                              className="rounded-lg px-2 py-1 text-xs text-stone-400 hover:bg-stone-800 hover:text-stone-200"
                            >
                              Collapse
                            </button>
                          </div>
                          <div
                            style={gridStyle}
                            className="grid grid-cols-2 gap-4 sm:grid-cols-[repeat(auto-fill,minmax(var(--book-card-size),1fr))]"
                          >
                            {group.items.map((entry) => {
                              const unmonitorKey = getMissingBookUnmonitorKey(
                                entry.missing,
                                group.seriesId
                              );
                              return (
                                <MissingSeriesBookCard
                                  key={entry.key}
                                  item={entry.missing}
                                  seriesId={group.seriesId}
                                  seriesName={entry.seriesName ?? undefined}
                                  seriesHref={
                                    group.seriesId
                                      ? paths.seriesDetail(group.seriesId)
                                      : paths.missingSeriesDetail(group.seriesName, {
                                          author: entry.missing.authorLabel ?? null,
                                        })
                                  }
                                  isUnmonitored={Boolean(entry.missing.isUnmonitored)}
                                  togglingUnmonitor={togglingKey === unmonitorKey}
                                  onToggleUnmonitor={
                                    isAdmin
                                      ? () =>
                                          void onToggleUnmonitor(entry.missing, {
                                            seriesId: group.seriesId,
                                            seriesName: entry.seriesName,
                                          })
                                      : undefined
                                  }
                                />
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </Fragment>
                  );
                })}
              </div>
            </div>
          )}

          {authorMissingCollapsed.standalones.length > 0 && (
            <div
              style={gridStyle}
              className="grid grid-cols-2 gap-4 sm:grid-cols-[repeat(auto-fill,minmax(var(--book-card-size),1fr))]"
            >
              {authorMissingCollapsed.standalones.map((entry) => {
                const matchedSeriesId = entry.seriesName
                  ? (seriesIdByName.get(entry.seriesName.toLowerCase()) ?? null)
                  : null;
                const unmonitorKey = getMissingBookUnmonitorKey(entry.missing, matchedSeriesId);
                return (
                  <MissingSeriesBookCard
                    key={entry.key}
                    item={entry.missing}
                    seriesId={matchedSeriesId}
                    seriesName={entry.seriesName ?? undefined}
                    seriesHref={matchedSeriesId ? paths.seriesDetail(matchedSeriesId) : undefined}
                    isUnmonitored={Boolean(entry.missing.isUnmonitored)}
                    togglingUnmonitor={togglingKey === unmonitorKey}
                    onToggleUnmonitor={
                      isAdmin
                        ? () =>
                            void onToggleUnmonitor(entry.missing, {
                              seriesId: matchedSeriesId,
                              seriesName: entry.seriesName,
                            })
                        : undefined
                    }
                  />
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-dashed border-amber-500/30 bg-stone-900/30">
          {/* Mobile stacked list view */}
          <div className="divide-y divide-stone-800/70 sm:hidden">
            {authorMissingCollapsed.groups.map((group) => {
              const isExpanded = expandedMissingSeriesKeys.has(group.key);
              return (
                <div key={`mobile-group-${group.key}`}>
                  <div
                    role="button"
                    tabIndex={0}
                    aria-expanded={isExpanded}
                    onClick={() => toggleMissingSeriesExpanded(group.key)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        toggleMissingSeriesExpanded(group.key);
                      }
                    }}
                    className="flex cursor-pointer items-center justify-between gap-2 bg-stone-900/50 px-3.5 py-2.5 transition hover:bg-stone-800/60"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                      {isExpanded ? (
                        <ChevronDown className="h-4 w-4 shrink-0 text-amber-400" />
                      ) : (
                        <ChevronRight className="h-4 w-4 shrink-0 text-amber-400" />
                      )}
                      <span className="truncate text-sm font-semibold text-amber-200">
                        {group.seriesName}
                      </span>
                      <span className="shrink-0 whitespace-nowrap rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-300">
                        {group.items.length} missing
                      </span>
                    </div>
                    <div className="shrink-0 whitespace-nowrap text-xs text-stone-400">
                      {group.seriesId ? (
                        <Link
                          to={paths.seriesDetail(group.seriesId)}
                          onClick={(e) => e.stopPropagation()}
                          className="font-medium text-amber-400 transition hover:text-amber-300"
                        >
                          Series →
                        </Link>
                      ) : (
                        <span className="text-stone-500">Not in library</span>
                      )}
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="divide-y divide-stone-800/50 border-t border-stone-800/50 bg-stone-950/30">
                      {group.items.map((entry) => {
                        const releaseDateLabel = formatPublishedDate(
                          entry.missing.publishedDate,
                          entry.missing.publishedYear
                        );
                        const durationLabel = entry.missing.durationSec
                          ? formatDuration(entry.missing.durationSec)
                          : null;
                        const detailHref = buildMissingBookDetailHref({
                          trackedBookId: entry.missing.trackedBookId,
                          asin: entry.missing.asin,
                          seriesId: group.seriesId,
                          sequence: entry.missing.sequence,
                        });
                        const detailState = detailHref
                          ? {
                              missingPreview: buildMissingBookDetailPreview(entry.missing, {
                                seriesId: group.seriesId,
                                seriesName: entry.seriesName,
                              }),
                            }
                          : undefined;
                        return (
                          <div
                            key={`mobile-group-item-${entry.key}`}
                            className="py-2.5 pl-9 pr-3.5"
                          >
                            <div className="text-sm font-medium leading-snug text-stone-100">
                              {detailHref ? (
                                <Link
                                  to={detailHref}
                                  state={detailState}
                                  className="hover:text-amber-300"
                                >
                                  {entry.missing.title}
                                </Link>
                              ) : (
                                entry.missing.title
                              )}
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-stone-400">
                              {entry.missing.sequence && (
                                <span className="font-mono text-stone-400">
                                  #{entry.missing.sequence}
                                </span>
                              )}
                              {releaseDateLabel && (
                                <span
                                  className={`tabular-nums ${
                                    entry.missing.isUpcoming
                                      ? 'theme-accent-2-text'
                                      : 'text-stone-400'
                                  }`}
                                >
                                  {entry.missing.sequence ? '· ' : ''}
                                  {releaseDateLabel}
                                </span>
                              )}
                              {durationLabel && (
                                <span className="tabular-nums text-stone-500">
                                  {entry.missing.sequence || releaseDateLabel ? '· ' : ''}
                                  {durationLabel}
                                </span>
                              )}
                            </div>
                            <div className="mt-2">
                              <MissingBookFindLinks
                                item={entry.missing}
                                seriesName={entry.seriesName}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}

            {authorMissingCollapsed.standalones.map((entry) => {
              const releaseDateLabel = formatPublishedDate(
                entry.missing.publishedDate,
                entry.missing.publishedYear
              );
              const durationLabel = entry.missing.durationSec
                ? formatDuration(entry.missing.durationSec)
                : null;
              const seriesLabel = entry.seriesName
                ? `${entry.seriesName}${entry.missing.sequence ? ` #${entry.missing.sequence}` : ''}`
                : 'Standalone';
              const detailHref = buildMissingBookDetailHref({
                trackedBookId: entry.missing.trackedBookId,
                asin: entry.missing.asin,
                sequence: entry.missing.sequence,
              });
              const detailState = detailHref
                ? {
                    missingPreview: buildMissingBookDetailPreview(entry.missing, {
                      seriesName: entry.seriesName,
                    }),
                  }
                : undefined;
              return (
                <div key={`mobile-standalone-${entry.key}`} className="px-3.5 py-2.5">
                  <div className="text-sm font-medium leading-snug text-stone-100">
                    {detailHref ? (
                      <Link to={detailHref} state={detailState} className="hover:text-amber-300">
                        {entry.missing.title}
                      </Link>
                    ) : (
                      entry.missing.title
                    )}
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-stone-400">
                    <span>{seriesLabel}</span>
                    {releaseDateLabel && (
                      <span
                        className={`tabular-nums ${
                          entry.missing.isUpcoming ? 'theme-accent-2-text' : 'text-stone-400'
                        }`}
                      >
                        · {releaseDateLabel}
                      </span>
                    )}
                    {durationLabel && (
                      <span className="tabular-nums text-stone-500">· {durationLabel}</span>
                    )}
                  </div>
                  <div className="mt-2">
                    <MissingBookFindLinks item={entry.missing} seriesName={entry.seriesName} />
                  </div>
                </div>
              );
            })}
          </div>

          {/* Desktop / tablet table view */}
          <table className="hidden w-full table-fixed text-left text-sm sm:table">
            <thead>
              <tr className="border-b border-stone-800/80 bg-stone-900/70 text-[11px] font-semibold uppercase tracking-wider text-stone-400">
                <th className="py-2.5 pl-4 pr-3">Title</th>
                <th className="w-28 px-3 py-2.5">Series</th>
                <th className="w-28 whitespace-nowrap px-3 py-2.5">Release Date</th>
                <th className="hidden w-24 px-3 py-2.5 lg:table-cell">Length</th>
                <th className="w-56 py-2.5 pl-3 pr-4 text-right">Find</th>
              </tr>
            </thead>
            <tbody>
              {authorMissingCollapsed.groups.map((group) => {
                const isExpanded = expandedMissingSeriesKeys.has(group.key);
                return [
                  <tr
                    key={`group-row-${group.key}`}
                    role="button"
                    tabIndex={0}
                    aria-expanded={isExpanded}
                    onClick={() => toggleMissingSeriesExpanded(group.key)}
                    onKeyDown={(e) => {
                      if (e.target !== e.currentTarget) return;
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        toggleMissingSeriesExpanded(group.key);
                      }
                    }}
                    className="cursor-pointer border-b border-stone-800/70 bg-stone-900/50 transition hover:bg-stone-800/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-amber-400/70"
                  >
                    <td colSpan={3} className="py-2.5 pl-4 pr-3 font-semibold text-amber-200">
                      <span className="inline-flex max-w-full items-center gap-2">
                        {isExpanded ? (
                          <ChevronDown className="h-4 w-4 shrink-0 text-amber-400" />
                        ) : (
                          <ChevronRight className="h-4 w-4 shrink-0 text-amber-400" />
                        )}
                        <span className="truncate">{group.seriesName}</span>
                        <span className="shrink-0 whitespace-nowrap rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-300">
                          {group.items.length} missing
                        </span>
                      </span>
                    </td>
                    <td className="hidden lg:table-cell" />
                    <td className="whitespace-nowrap py-2.5 pl-3 pr-4 text-right text-xs text-stone-400">
                      {group.seriesId ? (
                        <Link
                          to={paths.seriesDetail(group.seriesId)}
                          onClick={(e) => e.stopPropagation()}
                          className="text-amber-400 transition hover:text-amber-300"
                        >
                          Series →
                        </Link>
                      ) : (
                        'Not in library'
                      )}
                    </td>
                  </tr>,
                  ...(isExpanded
                    ? group.items.map((entry) => {
                        const releaseDateLabel = formatPublishedDate(
                          entry.missing.publishedDate,
                          entry.missing.publishedYear
                        );
                        const detailHref = buildMissingBookDetailHref({
                          trackedBookId: entry.missing.trackedBookId,
                          asin: entry.missing.asin,
                          seriesId: group.seriesId,
                          sequence: entry.missing.sequence,
                        });
                        const detailState = detailHref
                          ? {
                              missingPreview: buildMissingBookDetailPreview(entry.missing, {
                                seriesId: group.seriesId,
                                seriesName: entry.seriesName,
                              }),
                            }
                          : undefined;
                        return (
                          <tr
                            key={`group-item-${entry.key}`}
                            className="border-b border-stone-800/50 bg-stone-950/30 transition hover:bg-stone-900/50"
                          >
                            <td className="min-w-0 py-2 pl-10 pr-3 text-stone-200">
                              {detailHref ? (
                                <Link
                                  to={detailHref}
                                  state={detailState}
                                  className="block min-w-0 truncate hover:text-amber-300"
                                >
                                  {entry.missing.title}
                                </Link>
                              ) : (
                                <div className="min-w-0 truncate">{entry.missing.title}</div>
                              )}
                            </td>
                            <td className="px-3 py-2 text-xs text-stone-400">
                              {entry.missing.sequence ? `#${entry.missing.sequence}` : '—'}
                            </td>
                            <td
                              className={`whitespace-nowrap px-3 py-2 text-xs tabular-nums ${
                                entry.missing.isUpcoming && releaseDateLabel
                                  ? 'theme-accent-2-text'
                                  : 'text-stone-400'
                              }`}
                            >
                              {releaseDateLabel ?? '—'}
                            </td>
                            <td className="hidden px-3 py-2 text-xs tabular-nums text-stone-400 lg:table-cell">
                              {entry.missing.durationSec
                                ? formatDuration(entry.missing.durationSec)
                                : '—'}
                            </td>
                            <td className="py-2 pl-3 pr-4 text-right">
                              <MissingBookFindLinks
                                item={entry.missing}
                                seriesName={entry.seriesName}
                                align="end"
                              />
                            </td>
                          </tr>
                        );
                      })
                    : []),
                ];
              })}

              {authorMissingCollapsed.standalones.map((entry) => {
                const releaseDateLabel = formatPublishedDate(
                  entry.missing.publishedDate,
                  entry.missing.publishedYear
                );
                const seriesLabel = entry.seriesName
                  ? `${entry.seriesName}${entry.missing.sequence ? ` #${entry.missing.sequence}` : ''}`
                  : 'Standalone';
                const detailHref = buildMissingBookDetailHref({
                  trackedBookId: entry.missing.trackedBookId,
                  asin: entry.missing.asin,
                  sequence: entry.missing.sequence,
                });
                const detailState = detailHref
                  ? {
                      missingPreview: buildMissingBookDetailPreview(entry.missing, {
                        seriesName: entry.seriesName,
                      }),
                    }
                  : undefined;
                return (
                  <tr
                    key={`missing-row-${entry.key}`}
                    className="border-b border-stone-800/70 transition last:border-b-0 hover:bg-stone-900/60"
                  >
                    <td className="min-w-0 py-2.5 pl-4 pr-3 font-medium text-stone-200">
                      {detailHref ? (
                        <Link
                          to={detailHref}
                          state={detailState}
                          className="block truncate hover:text-amber-300"
                        >
                          {entry.missing.title}
                        </Link>
                      ) : (
                        <div className="truncate">{entry.missing.title}</div>
                      )}
                    </td>
                    <td className="truncate px-3 py-2.5 text-xs text-stone-400">{seriesLabel}</td>
                    <td
                      className={`whitespace-nowrap px-3 py-2.5 text-xs tabular-nums ${
                        entry.missing.isUpcoming && releaseDateLabel
                          ? 'theme-accent-2-text'
                          : 'text-stone-400'
                      }`}
                    >
                      {releaseDateLabel ?? '—'}
                    </td>
                    <td className="hidden px-3 py-2.5 text-xs tabular-nums text-stone-400 lg:table-cell">
                      {entry.missing.durationSec ? formatDuration(entry.missing.durationSec) : '—'}
                    </td>
                    <td className="py-2.5 pl-3 pr-4 text-right">
                      <MissingBookFindLinks
                        item={entry.missing}
                        seriesName={entry.seriesName}
                        align="end"
                      />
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
