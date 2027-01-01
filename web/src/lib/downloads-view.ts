import type { DownloadEntry } from '../stores/downloads-store';
import type { StorageUnavailableReason } from './offline-db';
import { getBookProgressPct, isBookFinished, isBookInProgress } from './progress';
import {
  compareProgressRatios,
  compareSeriesSequence,
  naturalCompare,
  type SortDirection,
  type SortDropdownOption,
} from './sort';

export type DownloadsSortField = 'recent' | 'title' | 'author' | 'size' | 'duration' | 'progress';

export const DOWNLOADS_SORT_DEFAULTS: Record<DownloadsSortField, SortDirection> = {
  recent: 'desc',
  title: 'asc',
  author: 'asc',
  size: 'desc',
  duration: 'desc',
  progress: 'desc',
};

export const DOWNLOADS_SORT_OPTIONS: Array<SortDropdownOption<DownloadsSortField>> = [
  { value: 'recent', label: 'Recently Downloaded', defaultDirection: 'desc' },
  { value: 'title', label: 'Title / Name', defaultDirection: 'asc' },
  { value: 'author', label: 'Author', defaultDirection: 'asc' },
  { value: 'size', label: 'Size on Device', defaultDirection: 'desc' },
  { value: 'duration', label: 'Duration', defaultDirection: 'desc' },
  { value: 'progress', label: 'Listening Progress', defaultDirection: 'desc' },
];

export type DownloadsProgressFilter = 'all' | 'unstarted' | 'in_progress' | 'finished';
export type DownloadsSyncFilter = 'all' | 'update_available' | 'removed';

export interface DownloadsFilterState {
  query: string;
  progress: DownloadsProgressFilter;
  sync: DownloadsSyncFilter;
  author: string;
}

export const DEFAULT_DOWNLOADS_FILTER_STATE: DownloadsFilterState = {
  query: '',
  progress: 'all',
  sync: 'all',
  author: '',
};

export interface DownloadsViewPrefs {
  groupBySeries: boolean;
  sort: DownloadsSortField;
  direction: SortDirection;
}

export const DEFAULT_DOWNLOADS_VIEW_PREFS: DownloadsViewPrefs = {
  groupBySeries: true,
  sort: 'recent',
  direction: 'desc',
};

const DOWNLOADS_VIEW_PREFS_STORAGE_KEY = 'audiobook_downloads_view_prefs';

function isValidDownloadsSortField(value: unknown): value is DownloadsSortField {
  return (
    value === 'recent' ||
    value === 'title' ||
    value === 'author' ||
    value === 'size' ||
    value === 'duration' ||
    value === 'progress'
  );
}

function isValidSortDirection(value: unknown): value is SortDirection {
  return value === 'asc' || value === 'desc';
}

function resolveStorage(explicit?: Storage | null): Storage | null {
  if (explicit !== undefined) return explicit;
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/**
 * Loads persisted view/sort preferences for the Downloads page from localStorage,
 * falling back cleanly to defaults if missing or invalid.
 */
export function loadDownloadsViewPrefs(storage?: Storage | null): DownloadsViewPrefs {
  const store = resolveStorage(storage);
  if (!store) return { ...DEFAULT_DOWNLOADS_VIEW_PREFS };
  try {
    const raw = store.getItem(DOWNLOADS_VIEW_PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_DOWNLOADS_VIEW_PREFS };
    const parsed = JSON.parse(raw) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ...DEFAULT_DOWNLOADS_VIEW_PREFS };
    }
    const sort = isValidDownloadsSortField(parsed.sort)
      ? parsed.sort
      : DEFAULT_DOWNLOADS_VIEW_PREFS.sort;
    const direction = isValidSortDirection(parsed.direction)
      ? parsed.direction
      : DOWNLOADS_SORT_DEFAULTS[sort];
    const groupBySeries =
      typeof parsed.groupBySeries === 'boolean'
        ? parsed.groupBySeries
        : DEFAULT_DOWNLOADS_VIEW_PREFS.groupBySeries;
    return { groupBySeries, sort, direction };
  } catch {
    return { ...DEFAULT_DOWNLOADS_VIEW_PREFS };
  }
}

/**
 * Persists view/sort preferences for the Downloads page to localStorage.
 */
export function saveDownloadsViewPrefs(prefs: DownloadsViewPrefs, storage?: Storage | null): void {
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    store.setItem(DOWNLOADS_VIEW_PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

/**
 * Strips leading English articles ("The ", "A ", "An ") for alphabetical sorting.
 */
export function stripLeadingArticle(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '';
  const stripped = trimmed.replace(/^(?:the|an|a)\s+/i, '').trim();
  return stripped || trimmed;
}

function toProgressMetricsInput(entry: DownloadEntry) {
  return {
    progress: entry.progress,
    isSingleFile: entry.tracks ? entry.tracks.length === 1 : undefined,
    durationSec: entry.durationSec,
  };
}

/**
 * Classifies a downloaded entry's listening state using the canonical progress helpers.
 */
export function getEntryListeningStatus(
  entry: DownloadEntry
): Exclude<DownloadsProgressFilter, 'all'> {
  const input = toProgressMetricsInput(entry);
  if (isBookFinished(input)) return 'finished';
  if (isBookInProgress(input)) return 'in_progress';
  return 'unstarted';
}

/**
 * Returns a 0..100 integer listening progress percentage for a downloaded entry.
 */
export function getEntryProgressPct(entry: DownloadEntry): number {
  return getBookProgressPct(toProgressMetricsInput(entry));
}

/**
 * Returns the overall listened position in seconds across multi-track books,
 * preferring `progress.overallPositionSec` and falling back to summing preceding
 * track durations + track-local `positionSec`.
 */
export function getEntryOverallPositionSec(entry: DownloadEntry): number {
  const prog = entry.progress;
  if (!prog) return 0;
  if (typeof prog.overallPositionSec === 'number' && Number.isFinite(prog.overallPositionSec)) {
    return Math.max(0, prog.overallPositionSec);
  }
  const localPos = Math.max(0, prog.positionSec ?? 0);
  if (prog.trackId && entry.tracks && entry.tracks.length > 1) {
    let offset = 0;
    for (const track of entry.tracks) {
      if (track.id === prog.trackId) {
        return offset + localPos;
      }
      offset += Math.max(0, track.durationSec || 0);
    }
  }
  return localPos;
}

/**
 * Returns a 0..1 continuous progress ratio for sorting by listening progress.
 */
export function getEntryProgressRatio(entry: DownloadEntry): number {
  const status = getEntryListeningStatus(entry);
  if (status === 'finished') return 1;
  if (status === 'unstarted') return 0;
  const durationSec = Math.max(0, entry.durationSec || 0);
  const posSec = getEntryOverallPositionSec(entry);
  if (durationSec <= 0 || posSec <= 0) return 0.001;
  return Math.min(0.999, Math.max(0.001, posSec / durationSec));
}

/**
 * Returns the most recent played timestamp if the book has been started or finished.
 */
export function getEntryLastPlayedAt(entry: DownloadEntry): string | null {
  const status = getEntryListeningStatus(entry);
  if (status === 'unstarted') return null;
  const p = entry.progress;
  if (!p) return null;
  return p.serverUpdatedAt || p.clientUpdatedAt || null;
}

/**
 * Extracts unique trimmed author names from downloaded entries, sorted naturally.
 */
export function extractDownloadAuthors(entries: readonly DownloadEntry[]): string[] {
  const seen = new Map<string, string>();
  for (const entry of entries) {
    const trimmed = entry.author?.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.set(key, trimmed);
    }
  }
  return Array.from(seen.values()).sort(naturalCompare);
}

/**
 * Returns true if any search query or filter is currently narrowing the downloads list.
 */
export function hasActiveDownloadsFilters(filters: DownloadsFilterState): boolean {
  return (
    filters.query.trim().length > 0 ||
    filters.progress !== 'all' ||
    filters.sync !== 'all' ||
    filters.author.trim().length > 0
  );
}

/**
 * Filters downloaded entries by search query, listening status, sync status, and author.
 */
export function filterDownloadEntries(
  entries: readonly DownloadEntry[],
  filters: DownloadsFilterState
): DownloadEntry[] {
  const query = filters.query.trim().toLowerCase();
  const authorFilter = filters.author.trim().toLowerCase();

  return entries.filter((entry) => {
    if (query) {
      const matchesTitle = entry.title.toLowerCase().includes(query);
      const matchesAuthor = (entry.author ?? '').toLowerCase().includes(query);
      const matchesSeries = (entry.series ?? '').toLowerCase().includes(query);
      if (!matchesTitle && !matchesAuthor && !matchesSeries) {
        return false;
      }
    }

    if (filters.progress !== 'all' && getEntryListeningStatus(entry) !== filters.progress) {
      return false;
    }

    if (filters.sync !== 'all' && entry.syncStatus !== filters.sync) {
      return false;
    }

    if (authorFilter && (entry.author ?? '').trim().toLowerCase() !== authorFilter) {
      return false;
    }

    return true;
  });
}

interface SortableDownloadRow {
  displayTitle: string;
  titleSortKey: string;
  author: string | null;
  totalBytes: number;
  durationSec: number;
  progressRatio: number;
  lastPlayedAt: string | null;
  recentAscKey: string | null;
  recentDescKey: string | null;
}

function compareSortableRows(
  a: SortableDownloadRow,
  b: SortableDownloadRow,
  sort: DownloadsSortField,
  direction: SortDirection
): number {
  const mult = direction === 'asc' ? 1 : -1;
  const tieBreakByTitle = () => {
    const keyCmp = naturalCompare(a.titleSortKey, b.titleSortKey);
    if (keyCmp !== 0) return keyCmp;
    return naturalCompare(a.displayTitle, b.displayTitle);
  };

  if (sort === 'title') {
    const keyCmp = naturalCompare(a.titleSortKey, b.titleSortKey);
    if (keyCmp !== 0) return keyCmp * mult;
    return naturalCompare(a.displayTitle, b.displayTitle) * mult;
  }

  if (sort === 'author') {
    const authA = a.author?.trim() || null;
    const authB = b.author?.trim() || null;
    if (!authA && !authB) return tieBreakByTitle();
    if (!authA) return 1;
    if (!authB) return -1;
    const cmp = naturalCompare(authA, authB);
    if (cmp !== 0) return cmp * mult;
    return tieBreakByTitle();
  }

  if (sort === 'size') {
    const cmp = a.totalBytes - b.totalBytes;
    if (cmp !== 0) return cmp * mult;
    return tieBreakByTitle();
  }

  if (sort === 'duration') {
    const cmp = a.durationSec - b.durationSec;
    if (cmp !== 0) return cmp * mult;
    return tieBreakByTitle();
  }

  if (sort === 'progress') {
    const cmp = compareProgressRatios(a.progressRatio, b.progressRatio, direction);
    if (cmp !== 0) return cmp;
    if (a.lastPlayedAt && b.lastPlayedAt) {
      const playedCmp = a.lastPlayedAt.localeCompare(b.lastPlayedAt);
      if (playedCmp !== 0) return playedCmp * mult;
    } else if (a.lastPlayedAt || b.lastPlayedAt) {
      return a.lastPlayedAt ? -1 : 1;
    }
    return tieBreakByTitle();
  }

  // 'recent'
  const keyA = direction === 'asc' ? a.recentAscKey : a.recentDescKey;
  const keyB = direction === 'asc' ? b.recentAscKey : b.recentDescKey;
  if (!keyA && !keyB) return tieBreakByTitle();
  if (!keyA) return 1;
  if (!keyB) return -1;
  const cmp = keyA.localeCompare(keyB);
  if (cmp !== 0) return cmp * mult;
  return tieBreakByTitle();
}

function entryToSortableRow(entry: DownloadEntry): SortableDownloadRow {
  const downloadedAt = entry.downloadedAt?.trim() || null;
  return {
    displayTitle: entry.title,
    titleSortKey: stripLeadingArticle(entry.title),
    author: entry.author,
    totalBytes: entry.totalBytes || 0,
    durationSec: entry.durationSec || 0,
    progressRatio: getEntryProgressRatio(entry),
    lastPlayedAt: getEntryLastPlayedAt(entry),
    recentAscKey: downloadedAt,
    recentDescKey: downloadedAt,
  };
}

/**
 * Compares two individual downloaded book entries using the selected sort field and direction.
 */
export function compareDownloadEntries(
  a: DownloadEntry,
  b: DownloadEntry,
  sort: DownloadsSortField,
  direction: SortDirection = DOWNLOADS_SORT_DEFAULTS[sort]
): number {
  return compareSortableRows(entryToSortableRow(a), entryToSortableRow(b), sort, direction);
}

export interface DownloadsSeriesGroup {
  kind: 'series';
  key: string;
  seriesName: string;
  seriesId: string | null;
  libraryId: string | null;
  books: DownloadEntry[];
  totalInSeriesDownloaded: number;
  primaryAuthor: string | null;
  totalBytes: number;
  totalDurationSec: number;
  finishedCount: number;
  inProgressCount: number;
  progressRatio: number;
  latestDownloadedAt: string | null;
  earliestDownloadedAt: string | null;
  lastPlayedAt: string | null;
  hasUpdateAvailable: boolean;
  hasRemoved: boolean;
  coverEntries: DownloadEntry[];
}

export interface DownloadsStandaloneBookRow {
  kind: 'book';
  key: string;
  entry: DownloadEntry;
}

export type DownloadsListRow = DownloadsSeriesGroup | DownloadsStandaloneBookRow;

function normalizeSeriesKey(seriesName: string): string {
  return `series:${seriesName.trim().toLowerCase()}`;
}

function resolvePrimaryAuthor(books: readonly DownloadEntry[]): string | null {
  const counts = new Map<string, { label: string; count: number }>();
  for (const book of books) {
    const trimmed = book.author?.trim();
    if (!trimmed) continue;
    const lower = trimmed.toLowerCase();
    const existing = counts.get(lower);
    if (existing) {
      existing.count += 1;
    } else {
      counts.set(lower, { label: trimmed, count: 1 });
    }
  }
  let best: { label: string; count: number } | null = null;
  for (const candidate of counts.values()) {
    if (!best || candidate.count > best.count) {
      best = candidate;
    }
  }
  return best?.label ?? null;
}

function seriesGroupToSortableRow(group: DownloadsSeriesGroup): SortableDownloadRow {
  return {
    displayTitle: group.seriesName,
    titleSortKey: stripLeadingArticle(group.seriesName),
    author: group.primaryAuthor,
    totalBytes: group.totalBytes,
    durationSec: group.totalDurationSec,
    progressRatio: group.progressRatio,
    lastPlayedAt: group.lastPlayedAt,
    recentAscKey: group.earliestDownloadedAt,
    recentDescKey: group.latestDownloadedAt,
  };
}

/**
 * Builds the sorted list of rows for the Downloads page.
 *
 * - In flat mode (`groupBySeries: false`), returns every filtered book sorted by `sort`/`direction`.
 * - In grouped mode (`groupBySeries: true`), groups books with a series name into collapsible
 *   series rows (books inside ordered by series sequence `#1, #2, ...`, then title) and interleaves
 *   standalone books in the same top-level sorted list.
 */
export function buildDownloadsRows(
  filteredEntries: readonly DownloadEntry[],
  allDownloadedEntries: readonly DownloadEntry[],
  opts: {
    groupBySeries: boolean;
    sort: DownloadsSortField;
    direction: SortDirection;
  }
): DownloadsListRow[] {
  if (!opts.groupBySeries) {
    return [...filteredEntries]
      .sort((a, b) => compareDownloadEntries(a, b, opts.sort, opts.direction))
      .map((entry) => ({
        kind: 'book',
        key: entry.bookId,
        entry,
      }));
  }

  const totalCountsBySeriesKey = new Map<string, number>();
  for (const entry of allDownloadedEntries) {
    const name = entry.series?.trim();
    if (!name) continue;
    const key = normalizeSeriesKey(name);
    totalCountsBySeriesKey.set(key, (totalCountsBySeriesKey.get(key) ?? 0) + 1);
  }

  const seriesBuckets = new Map<string, { seriesName: string; books: DownloadEntry[] }>();
  const standaloneRows: DownloadsStandaloneBookRow[] = [];

  for (const entry of filteredEntries) {
    const seriesName = entry.series?.trim();
    if (!seriesName) {
      standaloneRows.push({
        kind: 'book',
        key: entry.bookId,
        entry,
      });
      continue;
    }
    const key = normalizeSeriesKey(seriesName);
    let bucket = seriesBuckets.get(key);
    if (!bucket) {
      bucket = { seriesName, books: [] };
      seriesBuckets.set(key, bucket);
    }
    bucket.books.push(entry);
  }

  const seriesRows: DownloadsSeriesGroup[] = [];
  for (const [key, bucket] of seriesBuckets.entries()) {
    const sortedBooks = [...bucket.books].sort((a, b) =>
      compareSeriesSequence(a.seriesIndex ?? null, b.seriesIndex ?? null, a.title, b.title)
    );

    let seriesId: string | null = null;
    let libraryId: string | null = null;
    let totalBytes = 0;
    let totalDurationSec = 0;
    let finishedCount = 0;
    let inProgressCount = 0;
    let listenedDurationSec = 0;
    let ratioSum = 0;
    let latestDownloadedAt: string | null = null;
    let earliestDownloadedAt: string | null = null;
    let lastPlayedAt: string | null = null;
    let hasUpdateAvailable = false;
    let hasRemoved = false;

    for (const book of sortedBooks) {
      if (!seriesId && book.seriesId?.trim()) {
        seriesId = book.seriesId.trim();
      }
      if (!libraryId && book.libraryId?.trim()) {
        libraryId = book.libraryId.trim();
      }
      totalBytes += book.totalBytes || 0;
      const dur = Math.max(0, book.durationSec || 0);
      totalDurationSec += dur;

      const status = getEntryListeningStatus(book);
      if (status === 'finished') {
        finishedCount += 1;
        listenedDurationSec += dur;
      } else if (status === 'in_progress') {
        inProgressCount += 1;
        listenedDurationSec += Math.min(dur, getEntryOverallPositionSec(book));
      }
      ratioSum += getEntryProgressRatio(book);

      const dlAt = book.downloadedAt?.trim() || null;
      if (dlAt) {
        if (!latestDownloadedAt || dlAt.localeCompare(latestDownloadedAt) > 0) {
          latestDownloadedAt = dlAt;
        }
        if (!earliestDownloadedAt || dlAt.localeCompare(earliestDownloadedAt) < 0) {
          earliestDownloadedAt = dlAt;
        }
      }

      const playedAt = getEntryLastPlayedAt(book);
      if (playedAt && (!lastPlayedAt || playedAt.localeCompare(lastPlayedAt) > 0)) {
        lastPlayedAt = playedAt;
      }

      if (book.syncStatus === 'update_available') hasUpdateAvailable = true;
      if (book.syncStatus === 'removed') hasRemoved = true;
    }

    const progressRatio =
      totalDurationSec > 0
        ? Math.min(1, Math.max(0, listenedDurationSec / totalDurationSec))
        : sortedBooks.length > 0
          ? ratioSum / sortedBooks.length
          : 0;

    seriesRows.push({
      kind: 'series',
      key,
      seriesName: bucket.seriesName,
      seriesId,
      libraryId,
      books: sortedBooks,
      totalInSeriesDownloaded: totalCountsBySeriesKey.get(key) ?? sortedBooks.length,
      primaryAuthor: resolvePrimaryAuthor(sortedBooks),
      totalBytes,
      totalDurationSec,
      finishedCount,
      inProgressCount,
      progressRatio,
      latestDownloadedAt,
      earliestDownloadedAt,
      lastPlayedAt,
      hasUpdateAvailable,
      hasRemoved,
      coverEntries: sortedBooks.slice(0, 3),
    });
  }

  const combined: DownloadsListRow[] = [...seriesRows, ...standaloneRows];
  combined.sort((a, b) => {
    const rowA = a.kind === 'series' ? seriesGroupToSortableRow(a) : entryToSortableRow(a.entry);
    const rowB = b.kind === 'series' ? seriesGroupToSortableRow(b) : entryToSortableRow(b.entry);
    return compareSortableRows(rowA, rowB, opts.sort, opts.direction);
  });

  return combined;
}

export interface StorageSpaceCardInfo {
  label: string;
  helperText: string | null;
  tooltip: string | null;
}

/**
 * Returns the label, helper text, and tooltip for the Downloads storage-free card,
 * distinguishing native Android disk space from web browser per-origin quotas.
 */
export function getStorageSpaceCardInfo(opts: {
  isNativeAndroid: boolean;
  availableBytes: number | null;
  unavailableReason: StorageUnavailableReason | null;
}): StorageSpaceCardInfo {
  if (opts.isNativeAndroid) {
    return {
      label: 'Device Space Free',
      helperText: null,
      tooltip: null,
    };
  }

  if (opts.availableBytes !== null) {
    return {
      label: 'Browser Storage Free',
      helperText: 'Estimated browser quota for this site',
      tooltip: 'Estimated browser storage quota remaining for this site, not total OS disk space.',
    };
  }

  if (opts.unavailableReason === 'insecure_context') {
    return {
      label: 'Browser Storage Free',
      helperText: 'Requires HTTPS or localhost',
      tooltip: 'Browsers only expose storage quota estimates on HTTPS or localhost origins.',
    };
  }

  return {
    label: 'Browser Storage Free',
    helperText: 'Unavailable in this browser',
    tooltip: 'Estimated browser storage quota remaining for this site, not total OS disk space.',
  };
}
