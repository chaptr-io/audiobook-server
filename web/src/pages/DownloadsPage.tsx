import {
  BookOpen,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  CloudOff,
  Download,
  FileAudio,
  HardDrive,
  HardDriveDownload,
  Layers,
  Pause,
  Play,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useVariableWindowVirtualizer } from '../lib/useWindowVirtualizer';
import { DownloadUpdateModal } from '../components/downloads/DownloadUpdateModal';
import { BookCover } from '../components/library/BookCover';
import { ClearableInput } from '../components/ui/ClearableInput';
import { ConfirmModal } from '../components/ui/ConfirmModal';
import { Select } from '../components/ui/Select';
import { SortDropdown } from '../components/ui/SortDropdown';
import { PageHeader } from '../components/ui/PageHeader';
import {
  type DownloadEntry,
  useDownloadProgressMap,
  useDownloads,
} from '../context/DownloadsContext';
import { usePlayerShallow } from '../context/PlayerContext';
import type { TrackDigest } from '../lib/download-sync';
import {
  buildDownloadsRows,
  DEFAULT_DOWNLOADS_FILTER_STATE,
  DOWNLOADS_SORT_OPTIONS,
  type DownloadsFilterState,
  type DownloadsProgressFilter,
  type DownloadsSeriesGroup,
  type DownloadsSortField,
  type DownloadsSyncFilter,
  type DownloadsViewPrefs,
  extractDownloadAuthors,
  filterDownloadEntries,
  getEntryProgressPct,
  getStorageSpaceCardInfo,
  hasActiveDownloadsFilters,
  loadDownloadsViewPrefs,
  saveDownloadsViewPrefs,
} from '../lib/downloads-view';
import { formatBytes, formatDuration, formatTransferRate } from '../lib/format';
import { libraryPaths } from '../lib/library-routes';
import { isNativeAndroid } from '../lib/native-bridge';
import type { SortDirection } from '../lib/sort';

function getTrackFormatLabel(track: TrackDigest): string | null {
  if (track.filename) {
    const match = track.filename.match(/\.([a-z0-9]{2,5})$/i);
    if (match?.[1]) {
      return match[1].toUpperCase();
    }
  }
  const codec = track.codec?.trim();
  return codec ? codec.toUpperCase() : null;
}

const PROGRESS_FILTER_OPTIONS: Array<{ value: DownloadsProgressFilter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'unstarted', label: 'Unstarted' },
  { value: 'in_progress', label: 'In Progress' },
  { value: 'finished', label: 'Finished' },
];

function SeriesCoverStack({
  entries,
  coverVersion,
}: {
  entries: DownloadEntry[];
  coverVersion: number;
}) {
  const visible = entries.slice(0, 3);
  if (visible.length <= 1) {
    const first = visible[0];
    if (!first) return null;
    return (
      <div className="h-14 w-14 shrink-0 overflow-hidden rounded-xl bg-stone-950 ring-1 ring-stone-800">
        <BookCover
          title={first.title}
          author={first.author}
          coverUrl={first.localCoverObjectUrl || first.coverUrl}
          coverVersion={coverVersion}
        />
      </div>
    );
  }

  return (
    <div className="relative h-14 w-16 shrink-0">
      {visible.map((entry, idx) => {
        const offsetPx = idx * 6;
        const zIndex = visible.length - idx;
        return (
          <div
            key={entry.bookId}
            style={{ left: `${offsetPx}px`, zIndex }}
            className="absolute top-0 h-14 w-11 overflow-hidden rounded-lg bg-stone-950 shadow-md shadow-black/60 ring-1 ring-stone-700/80"
          >
            <BookCover
              title={entry.title}
              author={entry.author}
              coverUrl={entry.localCoverObjectUrl || entry.coverUrl}
              coverVersion={coverVersion}
              decorative={idx > 0}
            />
          </div>
        );
      })}
    </div>
  );
}

export function DownloadedBookIdentity({
  entry,
  coverVersion,
  showSeriesLine = false,
  showSequenceBadge = false,
}: {
  entry: DownloadEntry;
  coverVersion: number;
  showSeriesLine?: boolean;
  showSequenceBadge?: boolean;
}) {
  const pct = getEntryProgressPct(entry);
  const seriesLabel = entry.series?.trim() || null;

  return (
    <div className="flex min-w-0 flex-1 items-center gap-3.5">
      <Link
        to={`/books/${entry.bookId}`}
        aria-label={`Open ${entry.title} details`}
        className="h-16 w-16 shrink-0 overflow-hidden rounded-xl bg-stone-950 ring-1 ring-stone-800 transition hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/60"
      >
        <BookCover
          title={entry.title}
          author={entry.author}
          coverUrl={entry.localCoverObjectUrl || entry.coverUrl}
          coverVersion={coverVersion}
        />
      </Link>

      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          {showSequenceBadge && entry.seriesIndex && (
            <span className="shrink-0 rounded-md border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
              #{entry.seriesIndex}
            </span>
          )}
          <span className="block truncate text-sm font-semibold text-stone-100">{entry.title}</span>
        </div>
        {entry.author && <div className="truncate text-xs text-stone-400">{entry.author}</div>}
        {showSeriesLine && seriesLabel && (
          <div className="mt-0.5 truncate text-[11px] text-stone-500">
            <span>{seriesLabel}</span>
            {entry.seriesIndex ? ` · #${entry.seriesIndex}` : ''}
          </div>
        )}
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-stone-500">
          <span className="inline-flex items-center gap-1 theme-accent-2-text">
            <Download className="h-3 w-3" />
            Downloaded
          </span>
          {entry.syncStatus === 'update_available' && (
            <span
              title="Audio tracks on the server have changed since this copy was downloaded"
              className="inline-flex items-center rounded-md border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-300"
            >
              Update available
            </span>
          )}
          {entry.syncStatus === 'removed' && (
            <span
              title="This audiobook was removed or replaced on the server. Your local copy still plays offline."
              className="inline-flex items-center rounded-md border border-rose-500/30 bg-rose-500/10 px-1.5 py-0.5 text-[10px] font-medium text-rose-300"
            >
              Removed from server
            </span>
          )}
          <span>{formatBytes(entry.totalBytes)}</span>
          {entry.durationSec > 0 && <span>{formatDuration(entry.durationSec)}</span>}
          {pct > 0 && <span>{pct}% listened</span>}
        </div>
      </div>
    </div>
  );
}

export function DownloadedSeriesIdentity({
  row,
  isOnline,
  coverVersion,
  countLabel,
  progressPct,
}: {
  row: DownloadsSeriesGroup;
  isOnline: boolean;
  coverVersion: number;
  countLabel: string;
  progressPct: number;
}) {
  return (
    <>
      {isOnline && row.seriesId ? (
        <Link
          to={libraryPaths(row.libraryId).seriesDetail(row.seriesId)}
          onClick={(e) => e.stopPropagation()}
          aria-label={`Open ${row.seriesName} series details`}
          className="shrink-0 rounded-xl transition hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/60"
        >
          <SeriesCoverStack entries={row.coverEntries} coverVersion={coverVersion} />
        </Link>
      ) : (
        <SeriesCoverStack entries={row.coverEntries} coverVersion={coverVersion} />
      )}

      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="truncate text-sm font-semibold text-stone-100">{row.seriesName}</span>
          <span className="shrink-0 rounded-md border border-stone-700/80 bg-stone-800/70 px-1.5 py-0.5 text-[10px] font-medium text-stone-300">
            {countLabel}
          </span>
        </div>

        {row.primaryAuthor && (
          <div className="truncate text-xs text-stone-400">{row.primaryAuthor}</div>
        )}

        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-stone-500">
          <span>{formatBytes(row.totalBytes)}</span>
          {row.totalDurationSec > 0 && <span>{formatDuration(row.totalDurationSec)}</span>}
          {row.finishedCount > 0 ? (
            <span className="theme-accent-2-text">
              {row.finishedCount}/{row.books.length} finished
            </span>
          ) : progressPct > 0 ? (
            <span>{progressPct}% listened</span>
          ) : null}
          {row.hasUpdateAvailable && (
            <span className="inline-flex items-center rounded-md border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
              Update available
            </span>
          )}
          {row.hasRemoved && (
            <span className="inline-flex items-center rounded-md border border-rose-500/30 bg-rose-500/10 px-1.5 py-0.5 text-[10px] font-medium text-rose-300">
              Removed from server
            </span>
          )}
        </div>
      </div>
    </>
  );
}

export type PendingDownloadDeleteTarget =
  | { kind: 'book'; entry: DownloadEntry }
  | { kind: 'series'; group: DownloadsSeriesGroup };

export function getDeleteDownloadModalCopy(target: PendingDownloadDeleteTarget): {
  title: string;
  confirmLabel: string;
  description: string;
  warning: string | null;
} {
  if (target.kind === 'book') {
    const sizeText = formatBytes(target.entry.totalBytes);
    const isRemoved = target.entry.syncStatus === 'removed';
    return {
      title: 'Delete Download',
      confirmLabel: 'Delete',
      description: `Remove the downloaded copy of "${target.entry.title}" (${sizeText}) from this device? ${
        isRemoved
          ? 'Your listening progress is preserved.'
          : 'You can still stream it from the server or download it again later.'
      }`,
      warning: isRemoved
        ? 'This audiobook was removed from the server, so you will not be able to re-download it.'
        : null,
    };
  }

  const count = target.group.books.length;
  const sizeText = formatBytes(target.group.totalBytes);
  const noun = count === 1 ? 'downloaded book' : `${count} downloaded books`;
  return {
    title: count === 1 ? 'Delete Download' : 'Delete Series Downloads',
    confirmLabel: count === 1 ? 'Delete' : `Delete ${count} Downloads`,
    description: `Remove ${noun} from "${target.group.seriesName}" (${sizeText}) on this device? ${
      target.group.hasRemoved
        ? 'Your listening progress is preserved.'
        : 'You can still stream them from the server or download them again later.'
    }`,
    warning: target.group.hasRemoved
      ? 'At least one book in this series was removed from the server and cannot be re-downloaded.'
      : null,
  };
}

export function DownloadsPage() {
  const { t } = useTranslation('library');
  const {
    items,
    downloadedCount,
    totalBytes,
    availableBytes,
    storageUnavailableReason,
    isOnline,
    pendingSyncCount,
    syncing,
    cancelDownload,
    deleteDownload,
    deleteDownloads,
    retryDownload,
    redownloadBook,
    checkDownloadUpdates,
    syncNow,
  } = useDownloads();
  const downloadProgressMap = useDownloadProgressMap();
  const freeSpaceCard = getStorageSpaceCardInfo({
    isNativeAndroid: isNativeAndroid(),
    availableBytes,
    unavailableReason: storageUnavailableReason,
  });
  const player = usePlayerShallow((s) => ({
    bookId: s.book?.id ?? null,
    coverVersion: s.coverVersion,
    isPlaying: s.isPlaying,
    togglePlay: s.togglePlay,
    playBook: s.playBook,
  }));
  const [pendingDelete, setPendingDelete] = useState<PendingDownloadDeleteTarget | null>(null);
  const [pendingUpdateEntry, setPendingUpdateEntry] = useState<DownloadEntry | null>(null);

  const [prefs, setPrefs] = useState<DownloadsViewPrefs>(() => loadDownloadsViewPrefs());
  const [filters, setFilters] = useState<DownloadsFilterState>(DEFAULT_DOWNLOADS_FILTER_STATE);
  const [expandedSeriesKeys, setExpandedSeriesKeys] = useState<Set<string>>(() => new Set());
  const [expandedFileBookIds, setExpandedFileBookIds] = useState<Set<string>>(() => new Set());

  const handleToggleBookFiles = (bookId: string) => {
    setExpandedFileBookIds((prev) => {
      const next = new Set(prev);
      if (next.has(bookId)) {
        next.delete(bookId);
      } else {
        next.add(bookId);
      }
      return next;
    });
  };

  useEffect(() => {
    if (isOnline) {
      void checkDownloadUpdates({ force: true });
    }
  }, [checkDownloadUpdates, isOnline]);

  const updatePrefs = (updater: (prev: DownloadsViewPrefs) => DownloadsViewPrefs) => {
    setPrefs((prev) => {
      const next = updater(prev);
      saveDownloadsViewPrefs(next);
      return next;
    });
  };

  const activeItems = items.filter(
    (i) =>
      i.status === 'downloading' ||
      i.status === 'queued' ||
      i.status === 'saving' ||
      i.status === 'failed'
  );
  const downloadedItems = useMemo(() => items.filter((i) => i.status === 'downloaded'), [items]);

  const availableAuthors = useMemo(
    () => extractDownloadAuthors(downloadedItems),
    [downloadedItems]
  );

  const hasSyncIssues = useMemo(
    () =>
      downloadedItems.some(
        (item) => item.syncStatus === 'update_available' || item.syncStatus === 'removed'
      ),
    [downloadedItems]
  );

  const filteredDownloaded = useMemo(
    () => filterDownloadEntries(downloadedItems, filters),
    [downloadedItems, filters]
  );

  const rows = useMemo(
    () =>
      buildDownloadsRows(filteredDownloaded, downloadedItems, {
        groupBySeries: prefs.groupBySeries,
        sort: prefs.sort,
        direction: prefs.direction,
      }),
    [downloadedItems, filteredDownloaded, prefs.direction, prefs.groupBySeries, prefs.sort]
  );

  const seriesRows = useMemo(
    () => rows.filter((r): r is DownloadsSeriesGroup => r.kind === 'series'),
    [rows]
  );

  const isSearchActive = filters.query.trim().length > 0;
  const hasFiltersActive = hasActiveDownloadsFilters(filters);

  const downloadsListRef = useRef<HTMLDivElement | null>(null);
  const downloadsVirtual = useVariableWindowVirtualizer({
    count: rows.length,
    estimateSize: (index) => {
      const row = rows[index];
      if (!row) return 92;
      if (row.kind === 'series') {
        const expanded = isSearchActive || expandedSeriesKeys.has(row.key);
        return expanded ? 92 + row.books.length * 92 : 92;
      }
      return expandedFileBookIds.has(row.entry.bookId) ? 200 : 92;
    },
    containerRef: downloadsListRef,
    overscan: 6,
    gap: 10,
    getItemKey: (index) => rows[index]?.key ?? index,
    resetKey: `${prefs.groupBySeries}:${prefs.sort}:${prefs.direction}:${filters.query}:${filters.author}:${filters.sync}:${filters.progress}`,
  });

  const allSeriesExpanded =
    seriesRows.length > 0 && seriesRows.every((group) => expandedSeriesKeys.has(group.key));

  const handleToggleSeries = (key: string) => {
    setExpandedSeriesKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };

  const handleToggleAllSeries = () => {
    if (allSeriesExpanded) {
      setExpandedSeriesKeys(new Set());
    } else {
      setExpandedSeriesKeys(new Set(seriesRows.map((g) => g.key)));
    }
  };

  const handleSortChange = (sort: DownloadsSortField, direction: SortDirection) => {
    updatePrefs((prev) => ({ ...prev, sort, direction }));
  };

  const handleConfirmPendingDelete = async () => {
    if (!pendingDelete) return;
    if (pendingDelete.kind === 'book') {
      await deleteDownload(pendingDelete.entry.bookId);
    } else {
      await deleteDownloads(pendingDelete.group.books.map((b) => b.bookId));
    }
    setPendingDelete(null);
  };

  const renderBookRow = (
    entry: DownloadEntry,
    options: { showSeriesLine?: boolean; showSequenceBadge?: boolean; nested?: boolean } = {}
  ) => {
    const isCurrent = player.bookId === entry.bookId;
    const isPlaying = isCurrent && player.isPlaying;
    const tracks = entry.tracks ?? [];
    const fileCount = tracks.length;
    const isFilesExpanded = fileCount > 0 && expandedFileBookIds.has(entry.bookId);

    return (
      <div
        key={entry.bookId}
        className={`flex flex-col gap-3 rounded-2xl border p-3.5 ${
          options.nested
            ? 'border-stone-800/70 bg-stone-900/70'
            : 'border-stone-800/90 bg-stone-900/60'
        }`}
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <DownloadedBookIdentity
            entry={entry}
            coverVersion={player.coverVersion}
            showSeriesLine={options.showSeriesLine}
            showSequenceBadge={options.showSequenceBadge}
          />

          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
            {fileCount > 0 && (
              <button
                type="button"
                aria-expanded={isFilesExpanded}
                aria-label={`${isFilesExpanded ? 'Hide' : 'Show'} ${fileCount} downloaded ${fileCount === 1 ? 'file' : 'files'} for ${entry.title}`}
                onClick={() => handleToggleBookFiles(entry.bookId)}
                title={isFilesExpanded ? 'Hide downloaded files' : 'View downloaded files'}
                className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-medium transition ${
                  isFilesExpanded
                    ? 'border-amber-500/40 bg-amber-500/15 text-amber-200'
                    : 'border-stone-800 bg-stone-950/70 text-stone-300 hover:border-stone-700 hover:bg-stone-900 hover:text-stone-100'
                }`}
              >
                <FileAudio className="h-3.5 w-3.5 shrink-0" />
                <span className="tabular-nums">
                  {fileCount} {fileCount === 1 ? 'file' : 'files'}
                </span>
                {isFilesExpanded ? (
                  <ChevronUp className="h-3.5 w-3.5 shrink-0" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                )}
              </button>
            )}
            {entry.syncStatus === 'update_available' && (
              <button
                type="button"
                disabled={!isOnline}
                onClick={() => setPendingUpdateEntry(entry)}
                title={
                  isOnline
                    ? 'Server audio files changed — click to see what changed and update'
                    : 'Connect to the server to update'
                }
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/25 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Update</span>
              </button>
            )}
            {entry.hasAudio === false && entry.hasEbook ? (
              <Link
                to={`/books/${entry.bookId}/read`}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 text-xs font-semibold text-stone-950 transition hover:bg-amber-400"
              >
                <BookOpen className="h-3.5 w-3.5" />
                <span>Read</span>
              </Link>
            ) : (
              <>
                {entry.hasEbook && (
                  <Link
                    to={`/books/${entry.bookId}/read`}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-stone-700/80 bg-stone-950/70 px-3 text-xs font-medium text-stone-200 transition hover:border-amber-500/40 hover:text-amber-300"
                  >
                    <BookOpen className="h-3.5 w-3.5" />
                    <span>Read</span>
                  </Link>
                )}
                <button
                  type="button"
                  onClick={() => {
                    if (isCurrent) {
                      void player.togglePlay();
                    } else {
                      void player.playBook(entry.bookId);
                    }
                  }}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 text-xs font-semibold text-stone-950 transition hover:bg-amber-400"
                >
                  {isPlaying ? (
                    <>
                      <Pause className="h-3.5 w-3.5 fill-current" />
                      <span>Pause</span>
                    </>
                  ) : (
                    <>
                      <Play className="h-3.5 w-3.5 fill-current" />
                      <span>Play</span>
                    </>
                  )}
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => setPendingDelete({ kind: 'book', entry })}
              title="Delete download (switches back to streaming)"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-stone-800 bg-stone-950/70 px-3 text-xs font-medium text-stone-300 transition hover:border-rose-500/40 hover:bg-rose-950/40 hover:text-rose-200"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Delete</span>
            </button>
          </div>
        </div>

        {isFilesExpanded && (
          <div className="border-t border-stone-800/80 pt-3">
            <div className="mb-2 flex items-center justify-between gap-2 text-[11px] font-medium text-stone-400">
              <span>Downloaded files ({fileCount})</span>
              <span className="tabular-nums">{formatBytes(entry.totalBytes)}</span>
            </div>
            <ul className="max-h-60 space-y-1.5 overflow-y-auto pr-1">
              {tracks.map((track, idx) => {
                const label = track.filename || track.title || `Track ${idx + 1}`;
                const formatLabel = getTrackFormatLabel(track);
                return (
                  <li
                    key={track.id}
                    className="flex items-start gap-2 rounded-xl border border-stone-800/60 bg-stone-950/60 px-2.5 py-2 text-xs"
                  >
                    <span className="mt-0.5 w-5 shrink-0 text-right font-mono text-[11px] tabular-nums text-stone-500">
                      {idx + 1}.
                    </span>
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="break-words [overflow-wrap:anywhere] text-stone-200">
                        {label}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] tabular-nums text-stone-400">
                        {formatLabel && (
                          <span className="rounded bg-stone-800/90 px-1.5 py-0.5 text-[10px] font-medium uppercase text-stone-300">
                            {formatLabel}
                          </span>
                        )}
                        <span>{formatBytes(track.sizeBytes)}</span>
                        {track.durationSec > 0 && <span>{formatDuration(track.durationSec)}</span>}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      <PageHeader
        singleRow
        innerClassName="mx-auto max-w-6xl"
        left={<h1 className="truncate text-lg font-bold text-stone-100">{t('downloads.title')}</h1>}
        controls={
          (!isOnline || pendingSyncCount > 0) && (
            <>
              {!isOnline && (
                <span className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 text-xs font-medium text-amber-300">
                  <CloudOff className="h-3.5 w-3.5" />
                  Offline Mode
                </span>
              )}
              {pendingSyncCount > 0 && (
                <button
                  type="button"
                  disabled={!isOnline || syncing}
                  onClick={() => void syncNow()}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-amber-500/30 bg-amber-500/15 px-3 text-xs font-medium text-amber-200 transition hover:bg-amber-500/25 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
                  <span>
                    {syncing
                      ? 'Syncing...'
                      : `${pendingSyncCount} pending ${pendingSyncCount === 1 ? 'sync' : 'syncs'}`}
                  </span>
                </button>
              )}
            </>
          )
        }
      />

      <div className="mx-auto max-w-6xl space-y-4">
        {/* Compact Storage Summary */}
        <div className="overflow-hidden rounded-2xl border border-stone-800/80 bg-stone-900/50">
          <div className="grid grid-cols-3 divide-x divide-stone-800/70">
            <div className="px-3 py-2.5 sm:px-4 sm:py-3">
              <div className="truncate text-[10px] font-medium uppercase tracking-wider text-stone-500 sm:text-xs">
                Books
              </div>
              <div className="mt-0.5 truncate text-base font-bold tabular-nums text-stone-100 sm:text-xl">
                {downloadedCount}
              </div>
            </div>
            <div className="px-3 py-2.5 sm:px-4 sm:py-3">
              <div className="flex items-center gap-1 truncate text-[10px] font-medium uppercase tracking-wider text-stone-500 sm:text-xs">
                <HardDrive className="h-3 w-3 shrink-0" />
                <span className="truncate">Used</span>
              </div>
              <div className="mt-0.5 truncate text-base font-bold tabular-nums text-stone-100 sm:text-xl">
                {formatBytes(totalBytes)}
              </div>
            </div>
            <div
              className="px-3 py-2.5 sm:px-4 sm:py-3"
              title={freeSpaceCard.tooltip ?? freeSpaceCard.label}
            >
              <div className="truncate text-[10px] font-medium uppercase tracking-wider text-stone-500 sm:text-xs">
                <span className="sm:hidden">Free</span>
                <span className="hidden sm:inline">{freeSpaceCard.label}</span>
              </div>
              <div className="mt-0.5 truncate text-base font-bold tabular-nums text-stone-100 sm:text-xl">
                {availableBytes !== null ? formatBytes(availableBytes) : '—'}
              </div>
            </div>
          </div>
          {freeSpaceCard.helperText && (
            <div className="border-t border-stone-800/60 bg-stone-950/30 px-3 py-1.5 text-[11px] text-stone-500 sm:px-4">
              {freeSpaceCard.helperText}
            </div>
          )}
        </div>

        {/* Active / Failed Downloads */}
        {activeItems.length > 0 && (
          <section className="space-y-3">
            <h2 className="text-sm font-semibold uppercase tracking-wider text-stone-400">
              Active Queue
            </h2>
            <div className="space-y-2.5">
              {activeItems.map((entry) => {
                const liveProg = downloadProgressMap[entry.bookId];
                const bytesDownloaded = liveProg?.bytesDownloaded ?? entry.bytesDownloaded;
                const totalBytes = liveProg?.totalBytes ?? entry.totalBytes;
                const bytesPerSec = liveProg ? liveProg.bytesPerSec : entry.bytesPerSec;
                const pct =
                  totalBytes > 0
                    ? Math.min(100, Math.round((bytesDownloaded / totalBytes) * 100))
                    : 0;
                const speedText =
                  entry.status === 'downloading' ? formatTransferRate(bytesPerSec) : null;
                return (
                  <div
                    key={entry.bookId}
                    className="flex items-center gap-4 rounded-2xl border border-stone-800 bg-stone-900/70 p-3.5"
                  >
                    <div className="h-14 w-14 shrink-0 overflow-hidden rounded-xl bg-stone-950">
                      <BookCover
                        title={entry.title}
                        author={entry.author}
                        coverUrl={entry.localCoverObjectUrl || entry.coverUrl}
                        coverVersion={player.coverVersion}
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-semibold text-stone-100">
                        {entry.title}
                      </div>
                      {entry.author && (
                        <div className="truncate text-xs text-stone-400">{entry.author}</div>
                      )}
                      {entry.status === 'failed' ? (
                        <div className="mt-1 text-xs text-rose-400">
                          {entry.error || 'Download failed'}
                        </div>
                      ) : (
                        <div className="mt-2 space-y-1">
                          <div className="flex items-center justify-between text-[11px] text-stone-400">
                            <span className="tabular-nums">
                              {entry.status === 'queued'
                                ? 'Queued'
                                : entry.status === 'saving'
                                  ? 'Saving to device...'
                                  : `Downloading ${pct}%${speedText ? ` · ${speedText}` : ''}`}
                            </span>
                            <span className="tabular-nums">
                              {formatBytes(bytesDownloaded)}
                              {totalBytes > 0 ? ` / ${formatBytes(totalBytes)}` : ''}
                            </span>
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-stone-800">
                            <div
                              className={`h-full rounded-full bg-amber-500 transition-all ${
                                entry.status === 'saving' ? 'animate-pulse' : ''
                              }`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {entry.status === 'failed' && (
                        <button
                          type="button"
                          disabled={!isOnline}
                          onClick={() => void retryDownload(entry.bookId)}
                          title={isOnline ? 'Retry download' : 'Connect to the server to retry'}
                          className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/25 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                          <span>Retry</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void cancelDownload(entry.bookId)}
                        aria-label={`Cancel download for ${entry.title}`}
                        title="Cancel download"
                        className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-stone-700 bg-stone-800/80 text-stone-300 transition hover:bg-stone-700 hover:text-stone-100"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Downloaded Books */}
        <section className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-stone-400 sm:text-sm">
                On This Device
              </h2>
              {hasFiltersActive && downloadedItems.length > 0 && (
                <span className="text-xs text-stone-500">
                  {filteredDownloaded.length}/{downloadedItems.length}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              {downloadedItems.length > 0 && (
                <SortDropdown
                  options={DOWNLOADS_SORT_OPTIONS}
                  value={prefs.sort}
                  direction={prefs.direction}
                  onChange={handleSortChange}
                  ariaLabel="Sort downloaded books"
                  className="shrink-0"
                  buttonClassName="h-8 text-xs sm:min-w-[165px]"
                />
              )}
              {prefs.groupBySeries && seriesRows.length > 0 && !isSearchActive && (
                <button
                  type="button"
                  onClick={handleToggleAllSeries}
                  className="h-8 shrink-0 rounded-xl border border-stone-800 bg-stone-900/80 px-2.5 text-xs font-medium text-stone-300 transition hover:border-stone-700 hover:text-stone-100"
                >
                  {allSeriesExpanded ? 'Collapse' : 'Expand'}
                  <span className="hidden sm:inline"> all</span>
                </button>
              )}
            </div>
          </div>

          {downloadedItems.length > 0 &&
            (() => {
              const showAuthorFilter = availableAuthors.length > 1 || Boolean(filters.author);
              const showSyncFilter = hasSyncIssues || filters.sync !== 'all';
              const showSecondaryRow = showAuthorFilter || showSyncFilter || hasFiltersActive;

              return (
                <div className="space-y-2 rounded-2xl border border-stone-800/80 bg-stone-900/40 p-2.5">
                  {/* Search & Group toggle */}
                  <div className="flex items-center gap-2">
                    <ClearableInput
                      id="downloads-search"
                      name="downloadsSearch"
                      type="search"
                      value={filters.query}
                      onChange={(e) => setFilters((prev) => ({ ...prev, query: e.target.value }))}
                      onClear={() => setFilters((prev) => ({ ...prev, query: '' }))}
                      placeholder="Search title, author, or series..."
                      aria-label="Search downloaded books"
                      clearLabel="Clear search"
                      clearSize="sm"
                      wrapperClassName="min-w-0 flex-1"
                      leftAdornment={
                        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-stone-500" />
                      }
                      className="min-h-9 w-full rounded-xl border border-stone-800 bg-stone-950/70 py-2 pl-8 text-xs leading-4 text-stone-100 placeholder:text-stone-500 focus:border-amber-500/60 focus:outline-none focus:ring-2 focus:ring-amber-500/15"
                    />

                    <button
                      type="button"
                      aria-pressed={prefs.groupBySeries}
                      aria-label="Group by series"
                      title="Group by series"
                      onClick={() =>
                        updatePrefs((prev) => ({
                          ...prev,
                          groupBySeries: !prev.groupBySeries,
                        }))
                      }
                      className={`inline-flex h-9 w-9 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border text-xs font-medium transition sm:w-auto sm:px-3 ${
                        prefs.groupBySeries
                          ? 'border-amber-500/40 bg-amber-500/15 text-amber-200'
                          : 'border-stone-800 bg-stone-900 text-stone-300 hover:border-stone-700 hover:text-stone-100'
                      }`}
                    >
                      <Layers className="h-3.5 w-3.5 shrink-0" />
                      <span className="hidden sm:inline">{t('downloads.groupBySeries')}</span>
                    </button>
                  </div>

                  {/* Filter pills & dropdowns */}
                  <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
                    <div
                      role="group"
                      aria-label={t('downloads.filterStatusLabel')}
                      className="grid w-full grid-cols-4 gap-1 rounded-xl border border-stone-800/90 bg-stone-950/60 p-0.5 sm:inline-flex sm:w-auto sm:items-center"
                    >
                      {PROGRESS_FILTER_OPTIONS.map((opt) => {
                        const active = filters.progress === opt.value;
                        const label =
                          opt.value === 'all'
                            ? t('downloads.filterAll')
                            : opt.value === 'unstarted'
                              ? t('downloads.filterUnstarted')
                              : opt.value === 'in_progress'
                                ? t('downloads.filterInProgress')
                                : t('downloads.filterFinished');
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            aria-pressed={active}
                            onClick={() => setFilters((prev) => ({ ...prev, progress: opt.value }))}
                            className={`whitespace-nowrap rounded-lg px-1.5 py-1 text-center text-[11px] font-medium transition sm:px-2.5 sm:text-xs ${
                              active
                                ? 'bg-amber-500/20 text-amber-200'
                                : 'text-stone-400 hover:text-stone-200'
                            }`}
                          >
                            {label}
                          </button>
                        );
                      })}
                    </div>

                    {showSecondaryRow && (
                      <div className="flex flex-wrap items-center gap-2 sm:flex-1">
                        {showAuthorFilter && (
                          <Select
                            id="downloads-author-filter"
                            ariaLabel={t('downloads.filterAuthorLabel')}
                            value={filters.author}
                            onChange={(v) => setFilters((prev) => ({ ...prev, author: v }))}
                            className="min-w-0 flex-1 sm:flex-none sm:min-w-[140px]"
                            triggerClassName="h-9 rounded-xl border-stone-800 bg-stone-950/70 px-3 font-medium"
                            options={[
                              { value: '', label: t('downloads.allAuthors') },
                              ...availableAuthors.map((author) => ({
                                value: author,
                                label: author,
                              })),
                            ]}
                          />
                        )}

                        {showSyncFilter && (
                          <Select
                            id="downloads-sync-filter"
                            ariaLabel={t('downloads.filterSyncLabel')}
                            value={filters.sync}
                            onChange={(v) =>
                              setFilters((prev) => ({
                                ...prev,
                                sync: v as DownloadsSyncFilter,
                              }))
                            }
                            className="min-w-0 flex-1 sm:flex-none sm:min-w-[140px]"
                            triggerClassName="h-9 rounded-xl border-stone-800 bg-stone-950/70 px-3 font-medium"
                            options={[
                              { value: 'all', label: t('downloads.allSyncStatuses') },
                              {
                                value: 'update_available',
                                label: t('downloads.updateAvailable'),
                              },
                              { value: 'removed', label: t('downloads.removedFromServer') },
                            ]}
                          />
                        )}

                        {hasFiltersActive && (
                          <button
                            type="button"
                            onClick={() => setFilters(DEFAULT_DOWNLOADS_FILTER_STATE)}
                            className="h-9 shrink-0 rounded-xl border border-stone-800 bg-stone-900 px-3 text-xs font-medium text-amber-300 transition hover:border-amber-500/40 hover:bg-amber-500/10 sm:ml-auto"
                          >
                            {t('downloads.clearFilters')}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })()}

          {downloadedItems.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-stone-800 bg-stone-900/30 px-6 py-12 text-center">
              <HardDriveDownload className="mx-auto h-9 w-9 text-stone-600" />
              <p className="mt-3 text-sm font-medium text-stone-300">
                No audiobooks downloaded yet
              </p>
              <p className="mt-1 text-xs text-stone-500">
                Open any book and tap Download to save it for offline listening.
              </p>
            </div>
          ) : rows.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-stone-800 bg-stone-900/30 px-6 py-10 text-center">
              <Search className="mx-auto h-8 w-8 text-stone-600" />
              <p className="mt-3 text-sm font-medium text-stone-300">
                No downloaded books match your filters
              </p>
              <p className="mt-1 text-xs text-stone-500">
                Try adjusting your search query or clearing active filters.
              </p>
              <button
                type="button"
                onClick={() => setFilters(DEFAULT_DOWNLOADS_FILTER_STATE)}
                className="mt-4 inline-flex items-center rounded-xl border border-amber-500/40 bg-amber-500/15 px-3.5 py-1.5 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/25"
              >
                Clear filters
              </button>
            </div>
          ) : (
            <div
              ref={downloadsListRef}
              className="relative"
              style={{ height: downloadsVirtual.totalSize }}
            >
              {downloadsVirtual.virtualItems.map((virtualRow) => {
                const row = rows[virtualRow.index];
                if (!row) return null;
                const rowStyle: React.CSSProperties = {
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  width: '100%',
                  transform: `translateY(${virtualRow.start - downloadsVirtual.scrollMargin}px)`,
                };
                if (row.kind === 'book') {
                  return (
                    <div
                      key={virtualRow.key}
                      ref={downloadsVirtual.measureElement}
                      data-index={virtualRow.index}
                      style={rowStyle}
                    >
                      {renderBookRow(row.entry, {
                        showSeriesLine: !prefs.groupBySeries,
                      })}
                    </div>
                  );
                }

                const isExpanded = isSearchActive || expandedSeriesKeys.has(row.key);
                const progressPct = Math.round(row.progressRatio * 100);
                const countLabel =
                  row.books.length < row.totalInSeriesDownloaded
                    ? `${row.books.length} of ${row.totalInSeriesDownloaded} books`
                    : `${row.books.length} ${row.books.length === 1 ? 'book' : 'books'}`;

                return (
                  <div
                    key={virtualRow.key}
                    ref={downloadsVirtual.measureElement}
                    data-index={virtualRow.index}
                    style={rowStyle}
                    className="overflow-hidden rounded-2xl border border-stone-800/90 bg-stone-900/60"
                  >
                    <div
                      onClick={isSearchActive ? undefined : () => handleToggleSeries(row.key)}
                      className={`flex flex-col gap-3 p-3.5 transition sm:flex-row sm:items-center ${
                        isSearchActive ? '' : 'cursor-pointer hover:bg-stone-900/90'
                      }`}
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-3">
                        {!isSearchActive && (
                          <button
                            type="button"
                            aria-expanded={isExpanded}
                            aria-label={`${isExpanded ? 'Collapse' : 'Expand'} ${row.seriesName}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleToggleSeries(row.key);
                            }}
                            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-stone-400 transition hover:bg-stone-800 hover:text-stone-100"
                          >
                            {isExpanded ? (
                              <ChevronDown className="h-4 w-4" />
                            ) : (
                              <ChevronRight className="h-4 w-4" />
                            )}
                          </button>
                        )}

                        <DownloadedSeriesIdentity
                          row={row}
                          isOnline={isOnline}
                          coverVersion={player.coverVersion}
                          countLabel={countLabel}
                          progressPct={progressPct}
                        />
                      </div>

                      <div className="flex shrink-0 items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setPendingDelete({ kind: 'series', group: row });
                          }}
                          title={`Delete ${row.books.length === 1 ? 'download' : `all ${row.books.length} downloads`} in this series`}
                          className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-stone-800 bg-stone-950/70 px-3 text-xs font-medium text-stone-300 transition hover:border-rose-500/40 hover:bg-rose-950/40 hover:text-rose-200"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>Delete all</span>
                        </button>
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="space-y-2 border-t border-stone-800/80 bg-stone-950/35 p-3 pl-4 sm:pl-6">
                        {row.books.map((book) =>
                          renderBookRow(book, {
                            showSequenceBadge: true,
                            nested: true,
                          })
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {pendingUpdateEntry && (
          <DownloadUpdateModal
            entry={pendingUpdateEntry}
            onConfirm={() => redownloadBook(pendingUpdateEntry.bookId)}
            onClose={() => setPendingUpdateEntry(null)}
          />
        )}

        {pendingDelete &&
          (() => {
            const modalCopy = getDeleteDownloadModalCopy(pendingDelete);
            return (
              <ConfirmModal
                title={modalCopy.title}
                message={
                  <div className="space-y-2">
                    <p>{modalCopy.description}</p>
                    {modalCopy.warning && (
                      <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-2 text-rose-200">
                        {modalCopy.warning}
                      </p>
                    )}
                  </div>
                }
                confirmLabel={modalCopy.confirmLabel}
                confirmingLabel="Deleting…"
                tone="danger"
                onConfirm={handleConfirmPendingDelete}
                onClose={() => setPendingDelete(null)}
              />
            );
          })()}
      </div>
    </div>
  );
}
