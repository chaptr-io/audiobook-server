import { Clock, Disc3, FolderOpen, Layers, Loader2, Search, Sparkles, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../lib/api';
import type { ActivityLogEntry } from '../../lib/api/activity';
import { formatHistoryChangeDisplay, getHistoryFieldLabel } from '../../lib/book-history-format';
import { formatDurationMs, formatThroughputRate } from '../../lib/format';
import { useScrollVirtualizer } from '../../lib/useWindowVirtualizer';
import type { ScanBookAction, ScanChangedBook } from '../../types/api';
import { ClearableInput } from '../ui/ClearableInput';

interface ScanLibrarySummaryDetail {
  libraryId: string;
  libraryName: string;
  folderPaths?: string[];
  totalBooks: number;
  processedBooks: number;
  booksAdded: number;
  booksUpdated: number;
  booksUnchanged: number;
  booksMissing: number;
  booksRestored?: number;
  tracksScanned: number;
  tracksSkipped: number;
  tracksMoved: number;
  tracksMissing?: number;
  coversRefreshed?: number;
  chaptersUpdated?: number;
  sidecarsRead?: number;
  discoveredDirs?: number;
  discoveredFiles?: number;
  discoveryMs?: number;
  scanningMs?: number;
  durationMs: number;
}

const ACTION_BADGE_CLASSES: Record<string, string> = {
  added: 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30',
  updated: 'bg-sky-500/15 text-sky-300 border border-sky-500/30',
  missing: 'bg-amber-500/15 text-amber-300 border border-amber-500/30',
};

function readNum(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function readStr(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

function formatScanDurationMs(ms: number | null): string | null {
  if (ms === null || ms < 0) return null;
  return formatDurationMs(ms, { style: 'minutes_full' });
}

function parseInlineChangedBooks(raw: unknown): ScanChangedBook[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => ({
      bookId: typeof item.bookId === 'string' ? item.bookId : null,
      libraryId: typeof item.libraryId === 'string' ? item.libraryId : null,
      title: typeof item.title === 'string' && item.title ? item.title : 'Book',
      author: typeof item.author === 'string' ? item.author : null,
      action:
        item.action === 'added' || item.action === 'updated' || item.action === 'missing'
          ? item.action
          : 'updated',
      reasons: Array.isArray(item.reasons)
        ? item.reasons.filter((r): r is string => typeof r === 'string' && r.length > 0)
        : [],
    }));
}

function parseReasonCounts(raw: unknown): Record<string, number> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const result: Record<string, number> = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
      result[key] = val;
    }
  }
  return Object.keys(result).length > 0 ? result : null;
}

function parseLibrariesScanned(raw: unknown): ScanLibrarySummaryDetail[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((item): item is ScanLibrarySummaryDetail =>
    Boolean(
      item &&
      typeof item === 'object' &&
      typeof (item as { libraryName?: unknown }).libraryName === 'string'
    )
  );
}

export interface ScanChangedBooksListProps {
  items: ScanChangedBook[];
  loading?: boolean;
  truncatedNote?: string | null;
  activeReasonFilter?: string | null;
  onClearReasonFilter?: () => void;
  idPrefix: string;
  emptyMessage?: string;
}

export function ScanChangedBooksList({
  items,
  loading = false,
  truncatedNote = null,
  activeReasonFilter = null,
  onClearReasonFilter,
  idPrefix,
  emptyMessage = 'No books were added, updated, or marked missing in this scan.',
}: ScanChangedBooksListProps) {
  const [actionFilter, setActionFilter] = useState<'all' | ScanBookAction>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  const actionCounts = useMemo(() => {
    const counts = { added: 0, updated: 0, missing: 0 };
    for (const item of items) {
      if (item.action === 'added') counts.added++;
      else if (item.action === 'updated') counts.updated++;
      else if (item.action === 'missing') counts.missing++;
    }
    return counts;
  }, [items]);

  const distinctActions = useMemo(() => {
    return (['added', 'updated', 'missing'] as const).filter((a) => actionCounts[a] > 0);
  }, [actionCounts]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (actionFilter !== 'all' && item.action !== actionFilter) return false;
      if (activeReasonFilter && !item.reasons.includes(activeReasonFilter)) return false;
      if (!q) return true;
      if (item.title.toLowerCase().includes(q)) return true;
      if (item.author?.toLowerCase().includes(q)) return true;
      if (item.reasons.some((r) => r.toLowerCase().includes(q))) return true;
      if (
        item.changes?.some((ch) => {
          const label = getHistoryFieldLabel(ch.field).toLowerCase();
          if (label.includes(q)) return true;
          const display = formatHistoryChangeDisplay(ch);
          if (display.kind === 'detail') return display.value.toLowerCase().includes(q);
          return (
            display.before.toLowerCase().includes(q) || display.after.toLowerCase().includes(q)
          );
        })
      ) {
        return true;
      }
      return false;
    });
  }, [items, actionFilter, activeReasonFilter, searchQuery]);

  const { virtualItems, totalSize, measureElement } = useScrollVirtualizer({
    count: filteredItems.length,
    estimateSize: (index) => {
      const item = filteredItems[index];
      const changeCount = item?.changes?.length ?? 0;
      return changeCount > 0 ? 64 + Math.min(changeCount, 4) * 18 : 56;
    },
    scrollElementRef: scrollContainerRef,
    overscan: 8,
    getItemKey: (index) => {
      const item = filteredItems[index];
      return item ? `${item.bookId ?? item.title}-${index}` : index;
    },
    fallbackViewportHeight: 384,
  });

  useEffect(() => {
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }
  }, [actionFilter, activeReasonFilter, searchQuery]);

  if (loading) {
    return (
      <div className="flex items-center gap-2 rounded-lg bg-stone-950/60 px-3 py-3 text-xs text-stone-400">
        <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" />
        Loading detailed scan changes…
      </div>
    );
  }

  if (items.length === 0) {
    return <p className="text-xs text-stone-500">{emptyMessage}</p>;
  }

  const showControls =
    distinctActions.length > 1 || items.length >= 4 || Boolean(activeReasonFilter);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-[11px] font-medium uppercase tracking-wider text-stone-400">
          Scan Changes ({filteredItems.length}
          {filteredItems.length !== items.length ? ` of ${items.length}` : ''})
        </div>
        {truncatedNote && <span className="text-[11px] text-stone-500">{truncatedNote}</span>}
      </div>

      {showControls && (
        <div className="flex flex-wrap items-center gap-2">
          {distinctActions.length > 1 && (
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                onClick={() => setActionFilter('all')}
                className={`rounded-full px-2 py-0.5 text-[11px] font-medium border transition ${
                  actionFilter === 'all'
                    ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                    : 'border-stone-800 bg-stone-950/50 text-stone-400 hover:text-stone-200'
                }`}
              >
                All ({items.length})
              </button>
              {distinctActions.map((act) => (
                <button
                  key={act}
                  type="button"
                  onClick={() => setActionFilter(actionFilter === act ? 'all' : act)}
                  className={`rounded-full px-2 py-0.5 text-[11px] font-medium capitalize border transition ${
                    actionFilter === act
                      ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                      : 'border-stone-800 bg-stone-950/50 text-stone-400 hover:text-stone-200'
                  }`}
                >
                  {act} ({actionCounts[act]})
                </button>
              ))}
            </div>
          )}

          {activeReasonFilter && (
            <span className="inline-flex items-center gap-1 rounded-full border border-sky-500/40 bg-sky-500/15 px-2 py-0.5 text-[11px] text-sky-200">
              Reason: {activeReasonFilter}
              {onClearReasonFilter && (
                <button
                  type="button"
                  onClick={onClearReasonFilter}
                  aria-label="Clear reason filter"
                  className="rounded-full p-0.5 hover:bg-sky-500/20"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </span>
          )}

          {items.length >= 4 && (
            <div className="relative min-w-[180px] flex-1 sm:max-w-xs">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-stone-500" />
              <ClearableInput
                id={`${idPrefix}-scan-changes-search`}
                name={`${idPrefix}ScanChangesSearch`}
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onClear={() => setSearchQuery('')}
                placeholder="Filter books, reasons, fields..."
                className="w-full rounded-lg border border-stone-800 bg-stone-950/70 py-1 pl-8 pr-7 text-xs text-stone-200 placeholder:text-stone-500 focus:border-amber-500/60 focus:outline-none"
              />
            </div>
          )}
        </div>
      )}

      {filteredItems.length === 0 ? (
        <div className="rounded-lg bg-stone-950/60 px-3 py-4 text-center text-xs text-stone-500">
          No changed books match the current filter.
        </div>
      ) : (
        <div
          ref={scrollContainerRef}
          className="max-h-96 overflow-y-auto rounded-lg border border-stone-800/60 bg-stone-950/60 px-2.5 py-1"
        >
          <div className="relative" style={{ height: totalSize }}>
            {virtualItems.map((virtualRow) => {
              const item = filteredItems[virtualRow.index];
              if (!item) return null;
              const visibleChanges = (item.changes ?? []).filter(
                (ch) => !(ch.field === 'scanReasons' && item.reasons.length > 0)
              );
              return (
                <div
                  key={virtualRow.key}
                  ref={measureElement}
                  data-index={virtualRow.index}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    transform: `translateY(${virtualRow.start}px)`,
                  }}
                  className={`py-2 ${virtualRow.index > 0 ? 'border-t border-stone-800/60' : ''}`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      {item.bookId ? (
                        <Link
                          to={`/books/${encodeURIComponent(item.bookId)}`}
                          className="font-medium text-amber-300 transition hover:text-amber-200 break-words"
                        >
                          {item.title}
                        </Link>
                      ) : (
                        <span className="font-medium text-stone-200 break-words">{item.title}</span>
                      )}
                      {item.author && (
                        <span className="text-[11px] text-stone-400">by {item.author}</span>
                      )}
                    </div>
                    <span
                      className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium uppercase ${
                        ACTION_BADGE_CLASSES[item.action] ??
                        'bg-stone-800 text-stone-300 border border-stone-700'
                      }`}
                    >
                      {item.action}
                    </span>
                  </div>

                  {item.reasons.length > 0 && (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {item.reasons.map((reason, rIdx) => (
                        <span
                          key={`${reason}-${rIdx}`}
                          className="rounded bg-stone-800/90 px-1.5 py-0.5 text-[10px] text-stone-300"
                        >
                          {reason}
                        </span>
                      ))}
                    </div>
                  )}

                  {visibleChanges.length > 0 && (
                    <div className="mt-1.5 space-y-0.5 border-l-2 border-stone-800 pl-2.5 text-[11px]">
                      {visibleChanges.map((ch, cIdx) => {
                        const display = formatHistoryChangeDisplay(ch);
                        return (
                          <div
                            key={`${ch.field}-${cIdx}`}
                            className="flex flex-wrap items-baseline gap-1"
                          >
                            <span className="font-medium text-stone-400">
                              {getHistoryFieldLabel(ch.field)}:
                            </span>
                            {display.kind === 'detail' ? (
                              <span
                                className={
                                  display.tone === 'removed'
                                    ? 'text-red-300/80 break-words'
                                    : display.tone === 'added'
                                      ? 'text-emerald-300/90 break-words'
                                      : 'text-stone-300 break-words'
                                }
                              >
                                {display.value}
                              </span>
                            ) : (
                              <>
                                <span className="text-red-300/80 line-through break-words">
                                  {display.before}
                                </span>
                                <span className="text-stone-500">→</span>
                                <span className="text-emerald-300/90 break-words">
                                  {display.after}
                                </span>
                              </>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

export function ScanActivityDetails({ entry }: { entry: ActivityLogEntry }) {
  const details = entry.details ?? {};
  const runId = readStr(details.runId);
  const libraryName = readStr(details.libraryName) ?? entry.targetLabel ?? null;
  const triggerSource = readStr(details.triggerSource);
  const force = typeof details.force === 'boolean' ? details.force : null;
  const concurrency = readNum(details.concurrency);
  const startedAt = readStr(details.startedAt);
  const finishedAt = readStr(details.finishedAt);
  const durationMs = readNum(details.durationMs);
  const discoveryMs = readNum(details.discoveryMs);
  const scanningMs = readNum(details.scanningMs);
  const errorText = readStr(details.error);

  const totalBooks = readNum(details.totalBooks);
  const processedBooks = readNum(details.processedBooks);
  const booksAdded = readNum(details.booksAdded);
  const booksUpdated = readNum(details.booksUpdated);
  const booksMissing = readNum(details.booksMissing);
  const booksRestored = readNum(details.booksRestored);
  const booksUnchanged =
    readNum(details.booksUnchanged) ??
    (processedBooks !== null && booksAdded !== null && booksUpdated !== null
      ? Math.max(0, processedBooks - booksAdded - booksUpdated)
      : null);

  const totalTracks = readNum(details.totalTracks);
  const tracksScanned = readNum(details.tracksScanned);
  const tracksSkipped = readNum(details.tracksSkipped);
  const tracksMoved = readNum(details.tracksMoved);
  const tracksMissing = readNum(details.tracksMissing);

  const discoveredDirs = readNum(details.discoveredDirs);
  const discoveredFiles = readNum(details.discoveredFiles);
  const coversRefreshed = readNum(details.coversRefreshed);
  const chaptersUpdated = readNum(details.chaptersUpdated);
  const sidecarsRead = readNum(details.sidecarsRead);

  const totalChangedBooks = readNum(details.totalChangedBooks);
  const changedBooksTruncated = details.changedBooksTruncated === true;
  const inlineChangedBooks = useMemo(
    () => parseInlineChangedBooks(details.changedBooks),
    [details.changedBooks]
  );
  const librariesScanned = useMemo(
    () => parseLibrariesScanned(details.librariesScanned),
    [details.librariesScanned]
  );
  const persistedReasonCounts = useMemo(
    () => parseReasonCounts(details.reasonCounts),
    [details.reasonCounts]
  );

  const [loadedItems, setLoadedItems] = useState<ScanChangedBook[] | null>(null);
  const [loadingItems, setLoadingItems] = useState<boolean>(Boolean(runId));
  const [itemsFallback, setItemsFallback] = useState(false);
  const [activeReasonFilter, setActiveReasonFilter] = useState<string | null>(null);

  useEffect(() => {
    if (!runId) {
      setLoadingItems(false);
      return;
    }
    let cancelled = false;
    setLoadingItems(true);
    setItemsFallback(false);
    api
      .getScanRunItems(runId)
      .then((res) => {
        if (!cancelled) {
          setLoadedItems(res.items);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setItemsFallback(true);
          setLoadedItems(null);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingItems(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [runId]);

  const effectiveItems = loadedItems ?? inlineChangedBooks;

  const reasonCounts = useMemo(() => {
    if (loadedItems && loadedItems.length > 0) {
      const derived: Record<string, number> = {};
      for (const item of loadedItems) {
        for (const r of item.reasons) {
          derived[r] = (derived[r] ?? 0) + 1;
        }
      }
      if (Object.keys(derived).length > 0) return derived;
    }
    if (persistedReasonCounts) return persistedReasonCounts;
    const fallbackCounts: Record<string, number> = {};
    for (const item of inlineChangedBooks) {
      for (const r of item.reasons) {
        fallbackCounts[r] = (fallbackCounts[r] ?? 0) + 1;
      }
    }
    return Object.keys(fallbackCounts).length > 0 ? fallbackCounts : null;
  }, [loadedItems, persistedReasonCounts, inlineChangedBooks]);

  const sortedReasons = useMemo(() => {
    if (!reasonCounts) return [];
    return Object.entries(reasonCounts).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [reasonCounts]);

  const finalizingMs =
    durationMs !== null && discoveryMs !== null && scanningMs !== null
      ? Math.max(0, durationMs - discoveryMs - scanningMs)
      : null;

  const booksRate =
    processedBooks !== null && durationMs !== null
      ? formatThroughputRate(processedBooks, durationMs, 'books')
      : null;
  const totalProcessedTracks =
    (tracksScanned ?? 0) + (tracksSkipped ?? 0) > 0
      ? (tracksScanned ?? 0) + (tracksSkipped ?? 0)
      : totalTracks;
  const tracksRate =
    totalProcessedTracks !== null && durationMs !== null
      ? formatThroughputRate(totalProcessedTracks, durationMs, 'tracks')
      : null;

  const hasBookStats =
    totalBooks !== null ||
    processedBooks !== null ||
    booksAdded !== null ||
    booksUpdated !== null ||
    booksMissing !== null;
  const hasTrackStats =
    tracksScanned !== null ||
    tracksSkipped !== null ||
    tracksMoved !== null ||
    tracksMissing !== null ||
    totalTracks !== null;
  const hasFilesystemStats = discoveredDirs !== null || discoveredFiles !== null;
  const hasExtraStats =
    (coversRefreshed !== null && coversRefreshed > 0) ||
    (chaptersUpdated !== null && chaptersUpdated > 0) ||
    (sidecarsRead !== null && sidecarsRead > 0);

  const singleLibraryFolders =
    librariesScanned.length === 1 && librariesScanned[0]?.folderPaths?.length
      ? librariesScanned[0].folderPaths
      : null;

  const truncatedNote =
    itemsFallback && changedBooksTruncated && totalChangedBooks !== null
      ? `Showing ${inlineChangedBooks.length} of ${totalChangedBooks} changed books (detailed run log pruned)`
      : itemsFallback && inlineChangedBooks.length > 0
        ? 'Showing cached summary (detailed run log pruned)'
        : null;

  return (
    <div className="mt-3 space-y-3 border-t border-stone-800/80 pt-3 text-xs text-stone-300">
      {/* Metadata & Config Strip */}
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-stone-400">
        <span>
          Action: <code className="text-stone-200">{entry.action}</code>
        </span>
        {libraryName && (
          <span>
            Library: <span className="text-stone-200">{libraryName}</span>
          </span>
        )}
        {triggerSource && (
          <span>
            Trigger:{' '}
            <span className="capitalize text-stone-200">
              {triggerSource}
              {entry.actorUsername ? ` (${entry.actorUsername})` : ''}
            </span>
          </span>
        )}
        {force !== null && (
          <span>
            Mode:{' '}
            <span className={force ? 'text-amber-300' : 'text-stone-200'}>
              {force ? 'Forced full rescan' : 'Incremental'}
            </span>
          </span>
        )}
        {concurrency !== null && concurrency > 0 && (
          <span>
            Workers: <span className="text-stone-200">{concurrency}</span>
          </span>
        )}
        <span>
          {startedAt ? 'Started' : 'Time'}:{' '}
          <span className="text-stone-200">
            {new Date(startedAt ?? entry.createdAt).toLocaleString()}
          </span>
        </span>
        {finishedAt && (
          <span>
            Finished:{' '}
            <span className="text-stone-200">{new Date(finishedAt).toLocaleString()}</span>
          </span>
        )}
        {runId && (
          <span>
            Run:{' '}
            <code className="text-stone-300" title={runId}>
              {runId.slice(0, 8)}
            </code>
          </span>
        )}
      </div>

      {singleLibraryFolders && (
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-stone-400">
          <FolderOpen className="h-3.5 w-3.5 shrink-0 text-stone-500" />
          <span className="truncate font-mono text-stone-300">
            {singleLibraryFolders.join(', ')}
          </span>
        </div>
      )}

      {/* Timing & Throughput Strip */}
      {(durationMs !== null || discoveryMs !== null || scanningMs !== null) && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg bg-stone-950/50 px-3 py-2 text-[11px] text-stone-400">
          <span className="inline-flex items-center gap-1.5 font-medium text-stone-200">
            <Clock className="h-3.5 w-3.5 text-amber-400" />
            Total: {formatScanDurationMs(durationMs) ?? '—'}
          </span>
          {discoveryMs !== null && (
            <span>
              Discovery: <span className="text-stone-200">{formatScanDurationMs(discoveryMs)}</span>
            </span>
          )}
          {scanningMs !== null && (
            <span>
              Scanning: <span className="text-stone-200">{formatScanDurationMs(scanningMs)}</span>
            </span>
          )}
          {finalizingMs !== null && finalizingMs >= 50 && (
            <span>
              Finalizing:{' '}
              <span className="text-stone-200">{formatScanDurationMs(finalizingMs)}</span>
            </span>
          )}
          {booksRate && (
            <span>
              Rate: <span className="text-stone-200">{booksRate}</span>
              {tracksRate ? <span className="text-stone-400"> ({tracksRate})</span> : null}
            </span>
          )}
        </div>
      )}

      {/* Error */}
      {errorText && (
        <div className="rounded-lg border border-red-500/30 bg-red-950/30 px-3 py-2 text-red-200">
          {errorText}
        </div>
      )}

      {/* Metrics Summary Grid */}
      {(hasBookStats || hasTrackStats || hasFilesystemStats || hasExtraStats) && (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {hasBookStats && (
            <div className="rounded-lg border border-stone-800/70 bg-stone-950/50 p-2.5">
              <div className="mb-1 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-stone-400">
                <Layers className="h-3 w-3 text-amber-400" />
                Books
              </div>
              <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px]">
                {processedBooks !== null && (
                  <span>
                    Scanned:{' '}
                    <span className="font-medium text-stone-100">
                      {processedBooks.toLocaleString()}
                      {totalBooks !== null && totalBooks !== processedBooks
                        ? ` / ${totalBooks.toLocaleString()}`
                        : ''}
                    </span>
                  </span>
                )}
                {booksAdded !== null && (
                  <span>
                    Added:{' '}
                    <span
                      className={booksAdded > 0 ? 'font-medium text-emerald-300' : 'text-stone-400'}
                    >
                      +{booksAdded.toLocaleString()}
                    </span>
                  </span>
                )}
                {booksUpdated !== null && (
                  <span>
                    Updated:{' '}
                    <span
                      className={booksUpdated > 0 ? 'font-medium text-sky-300' : 'text-stone-400'}
                    >
                      {booksUpdated.toLocaleString()}
                    </span>
                  </span>
                )}
                {booksUnchanged !== null && (
                  <span>
                    Unchanged:{' '}
                    <span className="text-stone-300">{booksUnchanged.toLocaleString()}</span>
                  </span>
                )}
                {booksRestored !== null && booksRestored > 0 && (
                  <span>
                    Restored:{' '}
                    <span className="font-medium text-teal-300">
                      {booksRestored.toLocaleString()}
                    </span>
                  </span>
                )}
                {booksMissing !== null && (
                  <span>
                    Missing:{' '}
                    <span
                      className={booksMissing > 0 ? 'font-medium text-amber-300' : 'text-stone-400'}
                    >
                      {booksMissing.toLocaleString()}
                    </span>
                  </span>
                )}
              </div>
            </div>
          )}

          {hasTrackStats && (
            <div className="rounded-lg border border-stone-800/70 bg-stone-950/50 p-2.5">
              <div className="mb-1 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-stone-400">
                <Disc3 className="h-3 w-3 text-sky-400" />
                Audio Tracks
              </div>
              <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px]">
                {tracksScanned !== null && (
                  <span>
                    Probed:{' '}
                    <span className="font-medium text-stone-100">
                      {tracksScanned.toLocaleString()}
                    </span>
                  </span>
                )}
                {tracksSkipped !== null && (
                  <span>
                    Skipped:{' '}
                    <span className="text-stone-300">{tracksSkipped.toLocaleString()}</span>
                  </span>
                )}
                {tracksMoved !== null && (
                  <span>
                    Moved:{' '}
                    <span
                      className={tracksMoved > 0 ? 'font-medium text-sky-300' : 'text-stone-400'}
                    >
                      {tracksMoved.toLocaleString()}
                    </span>
                  </span>
                )}
                {tracksMissing !== null && tracksMissing > 0 && (
                  <span>
                    Missing:{' '}
                    <span className="font-medium text-amber-300">
                      {tracksMissing.toLocaleString()}
                    </span>
                  </span>
                )}
              </div>
            </div>
          )}

          {hasFilesystemStats && (
            <div className="rounded-lg border border-stone-800/70 bg-stone-950/50 p-2.5">
              <div className="mb-1 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-stone-400">
                <FolderOpen className="h-3 w-3 text-stone-400" />
                Filesystem
              </div>
              <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px]">
                {discoveredDirs !== null && (
                  <span>
                    Folders:{' '}
                    <span className="font-medium text-stone-100">
                      {discoveredDirs.toLocaleString()}
                    </span>
                  </span>
                )}
                {discoveredFiles !== null && (
                  <span>
                    Audio files:{' '}
                    <span className="font-medium text-stone-100">
                      {discoveredFiles.toLocaleString()}
                    </span>
                  </span>
                )}
              </div>
            </div>
          )}

          {hasExtraStats && (
            <div className="rounded-lg border border-stone-800/70 bg-stone-950/50 p-2.5">
              <div className="mb-1 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-stone-400">
                <Sparkles className="h-3 w-3 text-emerald-400" />
                Metadata & Art
              </div>
              <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px]">
                {coversRefreshed !== null && coversRefreshed > 0 && (
                  <span>
                    Covers:{' '}
                    <span className="font-medium text-emerald-300">
                      {coversRefreshed.toLocaleString()}
                    </span>
                  </span>
                )}
                {chaptersUpdated !== null && chaptersUpdated > 0 && (
                  <span>
                    Chapters:{' '}
                    <span className="font-medium text-sky-300">
                      {chaptersUpdated.toLocaleString()}
                    </span>
                  </span>
                )}
                {sidecarsRead !== null && sidecarsRead > 0 && (
                  <span>
                    Sidecars:{' '}
                    <span className="text-stone-200">{sidecarsRead.toLocaleString()}</span>
                  </span>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Per-Library Breakdown (Multi-library scans) */}
      {librariesScanned.length > 1 && (
        <div className="space-y-1">
          <div className="text-[11px] font-medium uppercase tracking-wider text-stone-400">
            Libraries Scanned ({librariesScanned.length})
          </div>
          <div className="overflow-hidden rounded-lg border border-stone-800/60 bg-stone-950/60">
            <table className="w-full table-fixed text-left text-[11px]">
              <thead>
                <tr className="border-b border-stone-800/70 text-[10px] uppercase tracking-wider text-stone-500">
                  <th className="px-2.5 py-1.5 font-medium">Library</th>
                  <th className="w-28 px-2 py-1.5 font-medium">Books</th>
                  <th className="hidden w-32 px-2 py-1.5 font-medium sm:table-cell">Tracks</th>
                  <th className="w-16 px-2.5 py-1.5 text-right font-medium">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-800/50">
                {librariesScanned.map((lib) => (
                  <tr key={lib.libraryId}>
                    <td className="truncate px-2.5 py-1.5 font-medium text-stone-200">
                      {lib.libraryName}
                    </td>
                    <td className="px-2 py-1.5 text-stone-400">
                      <span className="text-emerald-300">+{lib.booksAdded}</span>{' '}
                      <span className="text-sky-300">~{lib.booksUpdated}</span>{' '}
                      <span className="text-amber-300">!{lib.booksMissing}</span>
                      <span className="text-stone-500"> / {lib.totalBooks}</span>
                    </td>
                    <td className="hidden px-2 py-1.5 text-stone-400 sm:table-cell">
                      {lib.tracksScanned} probed, {lib.tracksSkipped} skipped
                    </td>
                    <td className="px-2.5 py-1.5 text-right text-stone-300">
                      {formatScanDurationMs(lib.durationMs) ?? '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Change Reasons Breakdown */}
      {sortedReasons.length > 0 && (
        <div className="space-y-1">
          <div className="text-[11px] font-medium uppercase tracking-wider text-stone-400">
            Update Reasons
          </div>
          <div className="flex flex-wrap gap-1.5">
            {sortedReasons.map(([reason, count]) => {
              const isSelected = activeReasonFilter === reason;
              return (
                <button
                  key={reason}
                  type="button"
                  onClick={() => setActiveReasonFilter(isSelected ? null : reason)}
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] transition ${
                    isSelected
                      ? 'border-sky-500/50 bg-sky-500/20 text-sky-200'
                      : 'border-stone-800 bg-stone-950/60 text-stone-300 hover:border-stone-700 hover:text-stone-100'
                  }`}
                >
                  <span>{reason}</span>
                  <span className="text-[10px] opacity-70">({count})</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Changed Books */}
      {(loadingItems || effectiveItems.length > 0) && (
        <ScanChangedBooksList
          items={effectiveItems}
          loading={loadingItems}
          truncatedNote={truncatedNote}
          activeReasonFilter={activeReasonFilter}
          onClearReasonFilter={() => setActiveReasonFilter(null)}
          idPrefix={entry.id}
        />
      )}
    </div>
  );
}
