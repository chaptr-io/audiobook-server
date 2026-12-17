import type {
  AudibleAuthorMissingBook,
  AudibleMissingBook,
  AudibleRegion,
  AuthorSummary,
  BookSummary,
  CustomSearchLink,
  SeriesSummary,
} from '../types/api';
import { libraryPaths } from './library-routes';
import {
  type AuthorMissingBookEntry,
  buildAuthorMissingBookItems,
  getMissingBookUnmonitorKey,
  type MissingSeriesBookItem,
  mergeSeriesBooksWithMissing,
} from './series-missing';
import { getBookPrimarySeries } from './sort';

export type ReleaseWindowDays = 30 | 90 | 180;
export type UpcomingReleaseWindowDays = ReleaseWindowDays | 'all';

export const RELEASE_WINDOW_OPTIONS: readonly ReleaseWindowDays[] = [30, 90, 180];
export const UPCOMING_WINDOW_OPTIONS: readonly UpcomingReleaseWindowDays[] = [30, 90, 180, 'all'];

export type ReleaseSourceFilter = 'all' | 'owned' | 'missing';

export type ReleaseLibraryScope = 'current' | 'all';

export type ReleaseViewTab = 'recent' | 'upcoming';

export interface ReleaseViewSettings {
  pastDays: ReleaseWindowDays;
  futureDays: UpcomingReleaseWindowDays;
  sourceFilter: ReleaseSourceFilter;
  libraryScope: ReleaseLibraryScope;
  activeTab: ReleaseViewTab;
  groupBySeries: boolean;
}

const RELEASE_VIEW_SETTINGS_STORAGE_KEY = 'audiobook_recent_upcoming_settings';

const DEFAULT_RELEASE_VIEW_SETTINGS: ReleaseViewSettings = {
  pastDays: 30,
  futureDays: 90,
  sourceFilter: 'all',
  libraryScope: 'current',
  activeTab: 'recent',
  groupBySeries: false,
};

function isValidReleaseWindowDays(val: unknown): val is ReleaseWindowDays {
  return val === 30 || val === 90 || val === 180;
}

function isValidUpcomingWindowDays(val: unknown): val is UpcomingReleaseWindowDays {
  return isValidReleaseWindowDays(val) || val === 'all';
}

function isValidReleaseSourceFilter(val: unknown): val is ReleaseSourceFilter {
  return val === 'all' || val === 'owned' || val === 'missing';
}

function isValidReleaseLibraryScope(val: unknown): val is ReleaseLibraryScope {
  return val === 'current' || val === 'all';
}

function isValidReleaseViewTab(val: unknown): val is ReleaseViewTab {
  return val === 'recent' || val === 'upcoming';
}

export function loadReleaseViewSettings(): ReleaseViewSettings {
  try {
    const raw = localStorage.getItem(RELEASE_VIEW_SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_RELEASE_VIEW_SETTINGS;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return {
      pastDays: isValidReleaseWindowDays(parsed.pastDays)
        ? parsed.pastDays
        : DEFAULT_RELEASE_VIEW_SETTINGS.pastDays,
      futureDays: isValidUpcomingWindowDays(parsed.futureDays)
        ? parsed.futureDays
        : DEFAULT_RELEASE_VIEW_SETTINGS.futureDays,
      sourceFilter: isValidReleaseSourceFilter(parsed.sourceFilter)
        ? parsed.sourceFilter
        : DEFAULT_RELEASE_VIEW_SETTINGS.sourceFilter,
      libraryScope: isValidReleaseLibraryScope(parsed.libraryScope)
        ? parsed.libraryScope
        : DEFAULT_RELEASE_VIEW_SETTINGS.libraryScope,
      activeTab: isValidReleaseViewTab(parsed.activeTab)
        ? parsed.activeTab
        : DEFAULT_RELEASE_VIEW_SETTINGS.activeTab,
      groupBySeries:
        typeof parsed.groupBySeries === 'boolean'
          ? parsed.groupBySeries
          : DEFAULT_RELEASE_VIEW_SETTINGS.groupBySeries,
    };
  } catch {
    return DEFAULT_RELEASE_VIEW_SETTINGS;
  }
}

export function saveReleaseViewSettings(patch: Partial<ReleaseViewSettings>): void {
  try {
    const next: ReleaseViewSettings = { ...loadReleaseViewSettings(), ...patch };
    localStorage.setItem(RELEASE_VIEW_SETTINGS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
}

export interface SeriesMissingReleaseInput {
  key: string;
  seriesId: string;
  seriesName: string;
  seriesHref: string;
  libraryNames?: string[];
  missing: MissingSeriesBookItem;
}

export interface AuthorMissingReleaseInput {
  authorId: string;
  authorName: string;
  authorHref: string;
  libraryNames?: string[];
  entry: AuthorMissingBookEntry;
}

export interface ReleaseWindowApiResponse {
  books: BookSummary[];
  seriesMissing: Array<{
    seriesId: string;
    seriesName: string;
    libraryIds: string[];
    items: AudibleMissingBook[];
  }>;
  authorMissing: Array<{
    authorId: string;
    authorName: string;
    libraryIds: string[];
    items: AudibleAuthorMissingBook[];
  }>;
  libraryNames: Record<string, string>;
}

export function buildSeriesReleaseInputsFromSeriesList(
  seriesList: readonly SeriesSummary[],
  options: {
    libraryId: string | null;
    audibleRegion: AudibleRegion;
    customSearchLinks: CustomSearchLink[];
  }
): SeriesMissingReleaseInput[] {
  const { libraryId, audibleRegion, customSearchLinks } = options;
  const paths = libraryPaths(libraryId);
  const results: SeriesMissingReleaseInput[] = [];
  for (const s of seriesList) {
    if (s.ignoreMissingReleased) continue;
    const missingBooks = s.audibleMissingBooks;
    if (!missingBooks || missingBooks.length === 0) continue;
    const merged = mergeSeriesBooksWithMissing(
      [],
      [],
      missingBooks,
      { name: s.name, author: null },
      audibleRegion,
      customSearchLinks,
      {
        seriesId: s.id,
        includeUnmonitored: true,
      }
    );
    const seriesHref = paths.seriesDetail(s.id);
    for (const item of merged.items) {
      if (item.kind !== 'missing') continue;
      results.push({
        key: `${s.id}:${item.missing.key}`,
        seriesId: s.id,
        seriesName: s.name,
        seriesHref,
        missing: item.missing,
      });
    }
  }
  return results;
}

export function buildAuthorReleaseInputsFromAuthors(
  authors: readonly AuthorSummary[],
  options: {
    libraryId: string | null;
    customSearchLinks: CustomSearchLink[];
  }
): AuthorMissingReleaseInput[] {
  const { libraryId, customSearchLinks } = options;
  const paths = libraryPaths(libraryId);
  const results: AuthorMissingReleaseInput[] = [];
  for (const author of authors) {
    if (!author.audibleMissingBooks || author.audibleMissingBooks.length === 0) continue;
    const items = buildAuthorMissingBookItems(author.audibleMissingBooks, customSearchLinks, {
      includeUnmonitored: true,
    });
    const authorHref = paths.authorDetail(author.id);
    for (const entry of items) {
      results.push({
        authorId: author.id,
        authorName: author.name,
        authorHref,
        entry,
      });
    }
  }
  return results;
}

export function buildAllLibrariesReleaseInputs(
  releaseWindow: ReleaseWindowApiResponse,
  options: {
    libraryId: string | null;
    audibleRegion: AudibleRegion;
    customSearchLinks: CustomSearchLink[];
  }
): {
  seriesMissing: SeriesMissingReleaseInput[];
  authorMissing: AuthorMissingReleaseInput[];
} {
  const { libraryId, audibleRegion, customSearchLinks } = options;
  const seriesMissing: SeriesMissingReleaseInput[] = [];
  for (const s of releaseWindow.seriesMissing) {
    const merged = mergeSeriesBooksWithMissing(
      [],
      [],
      s.items,
      { name: s.seriesName, author: null },
      audibleRegion,
      customSearchLinks,
      {
        seriesId: s.seriesId,
        includeUnmonitored: true,
      }
    );
    const targetLibraryId =
      libraryId && s.libraryIds.includes(libraryId) ? libraryId : (s.libraryIds[0] ?? libraryId);
    const seriesHref = libraryPaths(targetLibraryId).seriesDetail(s.seriesId);
    const seriesLibNames = s.libraryIds
      .map((id) => releaseWindow.libraryNames[id])
      .filter((name): name is string => Boolean(name));
    for (const item of merged.items) {
      if (item.kind !== 'missing') continue;
      seriesMissing.push({
        key: `${s.seriesId}:${item.missing.key}`,
        seriesId: s.seriesId,
        seriesName: s.seriesName,
        seriesHref,
        libraryNames: seriesLibNames,
        missing: item.missing,
      });
    }
  }

  const authorMissing: AuthorMissingReleaseInput[] = [];
  for (const author of releaseWindow.authorMissing) {
    if (author.items.length === 0) continue;
    const items = buildAuthorMissingBookItems(author.items, customSearchLinks, {
      includeUnmonitored: true,
    });
    const targetLibraryId =
      libraryId && author.libraryIds.includes(libraryId)
        ? libraryId
        : (author.libraryIds[0] ?? libraryId);
    const authorHref = libraryPaths(targetLibraryId).authorDetail(author.authorId);
    const authorLibNames = author.libraryIds
      .map((id) => releaseWindow.libraryNames[id])
      .filter((name): name is string => Boolean(name));
    for (const entry of items) {
      authorMissing.push({
        authorId: author.authorId,
        authorName: author.authorName,
        authorHref,
        libraryNames: authorLibNames,
        entry,
      });
    }
  }

  return { seriesMissing, authorMissing };
}

export type ReleaseEntry =
  | {
      kind: 'owned';
      key: string;
      publishedDate: string;
      daysFromToday: number;
      title: string;
      authorLabel: string | null;
      seriesName: string | null;
      asin: string | null;
      libraryNames: string[];
      book: BookSummary;
    }
  | {
      kind: 'missing';
      key: string;
      publishedDate: string;
      daysFromToday: number;
      title: string;
      authorLabel: string | null;
      seriesId: string | null;
      seriesName: string | null;
      seriesHref: string | null;
      asin: string | null;
      libraryNames: string[];
      isUnmonitored: boolean;
      missing: MissingSeriesBookItem;
    };

export interface ReleaseWindowResult {
  recent: ReleaseEntry[];
  upcoming: ReleaseEntry[];
  unmonitoredInWindowCount: number;
}

/**
 * Normalize a `publishedDate` string to `YYYY-MM-DD` when it has at least year & month.
 * Year-only strings (e.g. `"2026"`) are excluded because they cannot be placed accurately
 * in a 30/90/180-day window.
 */
export function normalizeReleaseIsoDate(publishedDate: string | null | undefined): string | null {
  if (!publishedDate) return null;
  const trimmed = publishedDate.trim();
  const match = trimmed.match(/^(\d{4})-(\d{2})(?:-(\d{2}))?/);
  if (!match) return null;
  const year = Number.parseInt(match[1]!, 10);
  const month = Number.parseInt(match[2]!, 10);
  const day = match[3] ? Number.parseInt(match[3], 10) : 1;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function isoDateToUtcMs(iso: string): number {
  const [y, m, d] = iso.split('-').map((n) => Number.parseInt(n, 10));
  return Date.UTC(y!, m! - 1, d!);
}

const MS_PER_DAY = 86_400_000;

/**
 * Compute whole-day difference `dateIso - todayIso`.
 * Negative = in the past, 0 = today, positive = in the future.
 */
export function diffDaysFromToday(dateIso: string, todayIso: string): number {
  return Math.round((isoDateToUtcMs(dateIso) - isoDateToUtcMs(todayIso)) / MS_PER_DAY);
}

function normalizeDedupText(value: string | null | undefined): string {
  return (value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export interface BuildReleaseWindowOptions {
  books: readonly BookSummary[];
  seriesMissing: readonly SeriesMissingReleaseInput[];
  authorMissing: readonly AuthorMissingReleaseInput[];
  pastDays: ReleaseWindowDays;
  futureDays: UpcomingReleaseWindowDays;
  sourceFilter?: ReleaseSourceFilter;
  includeUnmonitored?: boolean;
  unmonitoredKeys?: ReadonlySet<string>;
  search?: string;
  authorFilter?: string;
  todayIso?: string;
  libraryNamesById?: Readonly<Record<string, string>>;
}

export function buildReleaseWindowEntries({
  books,
  seriesMissing,
  authorMissing,
  pastDays,
  futureDays,
  sourceFilter = 'all',
  includeUnmonitored = true,
  unmonitoredKeys,
  search = '',
  authorFilter = '',
  todayIso = new Date().toISOString().slice(0, 10),
  libraryNamesById,
}: BuildReleaseWindowOptions): ReleaseWindowResult {
  const recent: ReleaseEntry[] = [];
  const upcoming: ReleaseEntry[] = [];
  let unmonitoredInWindowCount = 0;

  const todayMs = isoDateToUtcMs(todayIso);
  const diffDaysFast = (iso: string): number =>
    Math.round((isoDateToUtcMs(iso) - todayMs) / MS_PER_DAY);

  const seenAsins = new Set<string>();
  const seenTitleAuthor = new Set<string>();
  const needDedup = sourceFilter !== 'owned';

  const q = search.trim().toLowerCase();
  const authorLower = authorFilter.trim().toLowerCase();

  const matchesFilters = (
    title: string,
    authorLabel: string | null,
    seriesName: string | null
  ): boolean => {
    if (authorLower) {
      const a = (authorLabel ?? '').toLowerCase();
      if (!a.includes(authorLower)) return false;
    }
    if (q) {
      const haystack = `${title} ${authorLabel ?? ''} ${seriesName ?? ''}`.toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  };

  const isInWindow = (daysFromToday: number): boolean => {
    if (daysFromToday <= 0) {
      return daysFromToday >= -pastDays;
    }
    return futureDays === 'all' || daysFromToday <= futureDays;
  };

  const pushIfInWindow = (entry: ReleaseEntry) => {
    if (entry.daysFromToday >= -pastDays && entry.daysFromToday <= 0) {
      recent.push(entry);
    } else if (
      entry.daysFromToday > 0 &&
      (futureDays === 'all' || entry.daysFromToday <= futureDays)
    ) {
      upcoming.push(entry);
    }
  };

  // 1. Owned library books (highest priority for deduplication)
  for (const book of books) {
    const normalizedAsin = book.asin?.trim().toUpperCase() || null;
    let authorLabel: string | null = null;
    if (needDedup) {
      if (normalizedAsin) seenAsins.add(normalizedAsin);
      authorLabel = book.authors.map((a) => a.name).join(', ') || book.author?.trim() || null;
      const titleAuthorKey = `${normalizeDedupText(book.title)}|${normalizeDedupText(authorLabel)}`;
      if (titleAuthorKey !== '|') seenTitleAuthor.add(titleAuthorKey);
    }

    if (sourceFilter === 'missing') continue;

    const iso = normalizeReleaseIsoDate(book.publishedDate);
    if (!iso) continue;
    const daysFromToday = diffDaysFast(iso);
    if (!isInWindow(daysFromToday)) continue;

    if (!needDedup) {
      authorLabel = book.authors.map((a) => a.name).join(', ') || book.author?.trim() || null;
    }
    const primarySeries = getBookPrimarySeries(book);
    if (!matchesFilters(book.title, authorLabel, primarySeries.name)) continue;

    const bookLibraryName = book.libraryId ? libraryNamesById?.[book.libraryId] : undefined;
    pushIfInWindow({
      kind: 'owned',
      key: `owned:${book.id}`,
      publishedDate: iso,
      daysFromToday,
      title: book.title,
      authorLabel,
      seriesName: primarySeries.name,
      asin: normalizedAsin,
      libraryNames: bookLibraryName ? [bookLibraryName] : [],
      book,
    });
  }

  // 2. Series missing / upcoming books (second priority — preserves series context)
  if (sourceFilter !== 'owned') {
    for (const item of seriesMissing) {
      const normalizedAsin = item.missing.asin?.trim().toUpperCase() || null;
      const titleAuthorKey = `${normalizeDedupText(item.missing.title)}|${normalizeDedupText(item.missing.authorLabel)}`;
      if (normalizedAsin && seenAsins.has(normalizedAsin)) continue;
      if (titleAuthorKey !== '|' && seenTitleAuthor.has(titleAuthorKey)) continue;

      if (normalizedAsin) seenAsins.add(normalizedAsin);
      if (titleAuthorKey !== '|') seenTitleAuthor.add(titleAuthorKey);

      const iso = normalizeReleaseIsoDate(item.missing.publishedDate);
      if (!iso) continue;
      const daysFromToday = diffDaysFast(iso);
      if (!isInWindow(daysFromToday)) continue;

      if (!matchesFilters(item.missing.title, item.missing.authorLabel, item.seriesName)) continue;

      const isUnmonitored = unmonitoredKeys
        ? unmonitoredKeys.has(getMissingBookUnmonitorKey(item.missing, item.seriesId))
        : Boolean(item.missing.isUnmonitored);

      if (isUnmonitored) {
        unmonitoredInWindowCount++;
        if (!includeUnmonitored) continue;
      }

      pushIfInWindow({
        kind: 'missing',
        key: `series:${item.key}`,
        publishedDate: iso,
        daysFromToday,
        title: item.missing.title,
        authorLabel: item.missing.authorLabel,
        seriesId: item.seriesId,
        seriesName: item.seriesName,
        seriesHref: item.seriesHref,
        asin: normalizedAsin,
        libraryNames: item.libraryNames ?? [],
        isUnmonitored,
        missing: item.missing,
      });
    }

    // 3. Author missing / upcoming books
    for (const item of authorMissing) {
      const { missing } = item.entry;
      const normalizedAsin = missing.asin?.trim().toUpperCase() || null;
      const authorLabel = missing.authorLabel ?? item.authorName;
      const titleAuthorKey = `${normalizeDedupText(missing.title)}|${normalizeDedupText(authorLabel)}`;
      if (normalizedAsin && seenAsins.has(normalizedAsin)) continue;
      if (titleAuthorKey !== '|' && seenTitleAuthor.has(titleAuthorKey)) continue;

      if (normalizedAsin) seenAsins.add(normalizedAsin);
      if (titleAuthorKey !== '|') seenTitleAuthor.add(titleAuthorKey);

      const iso = normalizeReleaseIsoDate(missing.publishedDate);
      if (!iso) continue;
      const daysFromToday = diffDaysFast(iso);
      if (!isInWindow(daysFromToday)) continue;

      if (!matchesFilters(missing.title, authorLabel, item.entry.seriesName)) continue;

      const isUnmonitored = unmonitoredKeys
        ? unmonitoredKeys.has(getMissingBookUnmonitorKey(missing, null))
        : Boolean(missing.isUnmonitored);

      if (isUnmonitored) {
        unmonitoredInWindowCount++;
        if (!includeUnmonitored) continue;
      }

      pushIfInWindow({
        kind: 'missing',
        key: `author:${item.authorId}:${item.entry.key}`,
        publishedDate: iso,
        daysFromToday,
        title: missing.title,
        authorLabel,
        seriesId: null,
        seriesName: item.entry.seriesName,
        seriesHref: item.authorHref,
        asin: normalizedAsin,
        libraryNames: item.libraryNames ?? [],
        isUnmonitored,
        missing:
          missing.authorLabel === authorLabel
            ? missing
            : {
                ...missing,
                authorLabel,
              },
      });
    }
  }

  // Recently Released: newest first (largest publishedDate first)
  recent.sort((a, b) => {
    if (a.publishedDate !== b.publishedDate) return b.publishedDate.localeCompare(a.publishedDate);
    return a.title.localeCompare(b.title);
  });

  // Upcoming: soonest first (smallest publishedDate first)
  upcoming.sort((a, b) => {
    if (a.publishedDate !== b.publishedDate) return a.publishedDate.localeCompare(b.publishedDate);
    return a.title.localeCompare(b.title);
  });

  return { recent, upcoming, unmonitoredInWindowCount };
}

export interface ReleaseSeriesPreviewBook {
  id: string;
  title: string;
  coverUrl: string | null;
  author: string | null;
  isMissing?: boolean;
}

export interface ReleaseSeriesGroup {
  key: string;
  seriesId: string | null;
  seriesName: string;
  seriesHref: string | null;
  authorLabel: string | null;
  publishedDate: string;
  entries: ReleaseEntry[];
  previewBooks: ReleaseSeriesPreviewBook[];
  ownedCount: number;
  missingCount: number;
  libraryNames: string[];
}

export type ReleaseDisplayItem =
  | { kind: 'entry'; entry: ReleaseEntry }
  | { kind: 'series-group'; group: ReleaseSeriesGroup };

function getEntrySeriesInfo(entry: ReleaseEntry): {
  groupKey: string | null;
  seriesId: string | null;
  seriesName: string | null;
  seriesHref: string | null;
} {
  if (entry.kind === 'owned') {
    const primary = getBookPrimarySeries(entry.book);
    const seriesName = (primary?.name ?? entry.seriesName)?.trim() || null;
    if (!seriesName) {
      return { groupKey: null, seriesId: null, seriesName: null, seriesHref: null };
    }
    const seriesId = primary?.id ?? null;
    const seriesHref = seriesId
      ? libraryPaths(entry.book.libraryId ?? null).seriesDetail(seriesId)
      : null;
    return {
      groupKey: seriesName.toLowerCase(),
      seriesId,
      seriesName,
      seriesHref,
    };
  }

  const seriesName = entry.seriesName?.trim() || null;
  if (!seriesName) {
    return { groupKey: null, seriesId: null, seriesName: null, seriesHref: null };
  }
  return {
    groupKey: seriesName.toLowerCase(),
    seriesId: entry.seriesId,
    seriesName,
    seriesHref: entry.seriesHref,
  };
}

function toPreviewBook(entry: ReleaseEntry): ReleaseSeriesPreviewBook {
  if (entry.kind === 'owned') {
    return {
      id: entry.book.id,
      title: entry.book.title,
      coverUrl: entry.book.hasCover ? `/api/books/${entry.book.id}/cover` : null,
      author: entry.authorLabel,
    };
  }
  return {
    id: entry.key,
    title: entry.missing.title,
    coverUrl: entry.missing.coverUrl ?? null,
    author: entry.authorLabel,
    isMissing: true,
  };
}

/**
 * Group chronologically sorted release entries by series.
 * Series with 2+ entries collapse into a single `series-group` item placed at the
 * position of its first (most recent / soonest) entry; single-entry series and
 * standalone books remain individual `entry` items.
 */
export function groupReleaseEntriesBySeries(
  entries: readonly ReleaseEntry[]
): ReleaseDisplayItem[] {
  const buckets = new Map<
    string,
    {
      seriesId: string | null;
      seriesName: string;
      seriesHref: string | null;
      entries: ReleaseEntry[];
    }
  >();

  for (const entry of entries) {
    const info = getEntrySeriesInfo(entry);
    if (!info.groupKey || !info.seriesName) continue;
    const existing = buckets.get(info.groupKey);
    if (existing) {
      existing.entries.push(entry);
      if (!existing.seriesId && info.seriesId) existing.seriesId = info.seriesId;
      if (info.seriesHref && (!existing.seriesHref || info.seriesId)) {
        existing.seriesHref = info.seriesHref;
      }
    } else {
      buckets.set(info.groupKey, {
        seriesId: info.seriesId,
        seriesName: info.seriesName,
        seriesHref: info.seriesHref,
        entries: [entry],
      });
    }
  }

  const emitted = new Set<string>();
  const result: ReleaseDisplayItem[] = [];

  for (const entry of entries) {
    const info = getEntrySeriesInfo(entry);
    if (!info.groupKey) {
      result.push({ kind: 'entry', entry });
      continue;
    }

    const bucket = buckets.get(info.groupKey);
    if (!bucket || bucket.entries.length < 2) {
      result.push({ kind: 'entry', entry });
      continue;
    }

    if (emitted.has(info.groupKey)) continue;
    emitted.add(info.groupKey);

    let ownedCount = 0;
    let missingCount = 0;
    let authorLabel: string | null = null;
    const libraryNameSet = new Set<string>();

    for (const item of bucket.entries) {
      if (item.kind === 'owned') ownedCount++;
      else missingCount++;
      if (!authorLabel && item.authorLabel) authorLabel = item.authorLabel;
      for (const lib of item.libraryNames) libraryNameSet.add(lib);
    }

    result.push({
      kind: 'series-group',
      group: {
        key: `series-group:${info.groupKey}`,
        seriesId: bucket.seriesId,
        seriesName: bucket.seriesName,
        seriesHref: bucket.seriesHref,
        authorLabel,
        publishedDate: bucket.entries[0]!.publishedDate,
        entries: bucket.entries,
        previewBooks: bucket.entries.slice(0, 4).map(toPreviewBook),
        ownedCount,
        missingCount,
        libraryNames: Array.from(libraryNameSet),
      },
    });
  }

  return result;
}
