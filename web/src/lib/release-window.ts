import type { BookSummary } from '../types/api';
import {
  type AuthorMissingBookEntry,
  getMissingBookUnmonitorKey,
  type MissingSeriesBookItem,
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
}

const RELEASE_VIEW_SETTINGS_STORAGE_KEY = 'audiobook_recent_upcoming_settings';

const DEFAULT_RELEASE_VIEW_SETTINGS: ReleaseViewSettings = {
  pastDays: 30,
  futureDays: 90,
  sourceFilter: 'all',
  libraryScope: 'current',
  activeTab: 'recent',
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
