import type {
  AuthorSummary,
  BookSummary,
  CollectionSummary,
  NarratorSummary,
  SeriesSummary,
  UserStatsResponse,
} from '../types/api';
import { isBookFinished, isBookInProgress, isBookUnread } from './progress';
import { clearCachedFullLibrarySnapshots } from './library-snapshot-idb';
import type { ReleaseWindowApiResponse } from './release-window';
import { getBookLastPlayedKey } from './sort';
import type { UpNextSeriesBook } from './up-next';

const HOME_SNAPSHOT_PREFIX = 'audiobook_home_snapshot_v1:';
const HOME_STATS_PREFIX = 'audiobook_home_stats_v1:';
const HOME_COLLECTIONS_KEY = 'audiobook_home_collections_v1';
const HOME_ALL_IN_PROGRESS_KEY = 'audiobook_home_all_in_progress_v1';
const HOME_ALL_UP_NEXT_KEY = 'audiobook_home_all_up_next_v1';
const HOME_ALL_RECENTLY_ADDED_KEY = 'audiobook_home_all_recently_added_v1';
const HOME_ALL_RELEASE_WINDOW_PREFIX = 'audiobook_home_all_release_window_v1:';
const BROWSE_LISTS_PREFIX = 'audiobook_browse_lists_v1:';
const MAX_CACHED_BROWSE_ITEMS = 500;
const FULL_LIBRARY_CACHE_LIMIT = 200;
const SHORT_LISTEN_MAX_SEC = 8 * 3600;
const MAX_CACHED_SERIES = 30;
const MAX_CACHED_BOOKS = 160;
const MAX_UP_NEXT_SERIES = 12;

// In-memory cache backing SPA navigations (e.g. browser Back to Home) so async
// Home shelves hydrate synchronously even when localStorage quota is full.
const memoryHomeStats = new Map<string, UserStatsResponse>();
let memoryHomeCollections: CollectionSummary[] | null = null;
let memoryHomeAllInProgress: BookSummary[] | undefined;
let memoryHomeAllUpNext: UpNextSeriesBook[] | undefined;
let memoryHomeAllRecentlyAdded: BookSummary[] | undefined;
const memoryHomeAllReleaseWindow = new Map<string, ReleaseWindowApiResponse>();

export interface CachedHomeSnapshot {
  libraryId: string;
  books: BookSummary[];
  seriesList: SeriesSummary[];
  isFullLibrary: boolean;
  savedAt: number;
}

function stripBookForHomeCache(book: BookSummary): BookSummary {
  return {
    ...book,
    description: null,
  };
}

function stripSeriesForHomeCache(series: SeriesSummary): SeriesSummary {
  return {
    ...series,
    description: null,
    fallbackDescription: null,
  };
}

export function readCachedHomeSnapshot(libraryId: string | null): CachedHomeSnapshot | null {
  if (!libraryId || typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(`${HOME_SNAPSHOT_PREFIX}${libraryId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedHomeSnapshot>;
    if (
      parsed?.libraryId !== libraryId ||
      !Array.isArray(parsed.books) ||
      !Array.isArray(parsed.seriesList)
    ) {
      return null;
    }
    return {
      libraryId,
      books: parsed.books,
      seriesList: parsed.seriesList,
      isFullLibrary: Boolean(parsed.isFullLibrary),
      savedAt: typeof parsed.savedAt === 'number' ? parsed.savedAt : 0,
    };
  } catch {
    return null;
  }
}

export function writeCachedHomeSnapshot(
  libraryId: string,
  books: BookSummary[],
  seriesList: SeriesSummary[]
): void {
  if (!libraryId || typeof localStorage === 'undefined') return;
  try {
    const isFullLibrary = books.length <= FULL_LIBRARY_CACHE_LIMIT;
    let cachedBooks: BookSummary[];
    let cachedSeries: SeriesSummary[];

    if (isFullLibrary) {
      cachedBooks = books.map(stripBookForHomeCache);
      cachedSeries = seriesList.map(stripSeriesForHomeCache);
    } else {
      const selected = new Map<string, BookSummary>();
      const addBook = (b: BookSummary | undefined) => {
        if (!b || selected.has(b.id) || selected.size >= MAX_CACHED_BOOKS) return;
        selected.set(b.id, stripBookForHomeCache(b));
      };

      const bookById = new Map<string, BookSummary>();
      for (const b of books) bookById.set(b.id, b);

      // 1. All in-progress books (most recent first)
      const inProgress = books
        .filter((b) => isBookInProgress(b))
        .sort((a, b) =>
          (b.progress?.serverUpdatedAt ?? '').localeCompare(a.progress?.serverUpdatedAt ?? '')
        );
      for (const b of inProgress) addBook(b);

      // 2. Top 24 recently added
      const recent = [...books].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 24);
      for (const b of recent) addBook(b);

      // 3. Up Next in Your Series (prioritize qualifying series & their required books so the shelf renders immediately on reload)
      const inProgressIds = new Set(inProgress.map((b) => b.id));
      const upNextCandidates: Array<{
        series: SeriesSummary;
        finishedBook: BookSummary;
        nextBook: BookSummary;
        sortKey: string;
      }> = [];
      const seenUpNextBookIds = new Set<string>();

      for (const s of seriesList) {
        let completedCount = 0;
        let fullBookCount = 0;
        let hasInProgress = false;
        let lastPlayedAt: string | null = null;
        let lastFinishedAt: string | null = null;
        let lastFinishedBook: BookSummary | null = null;
        let firstUnstartedBook: BookSummary | null = null;

        for (const preview of s.books) {
          const full = bookById.get(preview.id);
          if (!full) continue;
          fullBookCount++;

          const played = getBookLastPlayedKey(full);
          if (played && (!lastPlayedAt || played > lastPlayedAt)) {
            lastPlayedAt = played;
          }

          if (isBookFinished(full)) {
            completedCount++;
            const finTs = full.progress?.finishedAt ?? full.progress?.serverUpdatedAt ?? '';
            if (!lastFinishedBook || (finTs && (!lastFinishedAt || finTs > lastFinishedAt))) {
              lastFinishedAt = finTs || lastFinishedAt;
              lastFinishedBook = full;
            }
          } else if (isBookInProgress(full) || inProgressIds.has(full.id)) {
            hasInProgress = true;
          } else if (!firstUnstartedBook) {
            firstUnstartedBook = full;
          }
        }

        const bookCount = fullBookCount || s.bookCount;
        const isComplete = bookCount > 0 && completedCount >= bookCount;
        if (
          completedCount > 0 &&
          !hasInProgress &&
          !isComplete &&
          lastFinishedBook &&
          firstUnstartedBook &&
          !seenUpNextBookIds.has(firstUnstartedBook.id)
        ) {
          seenUpNextBookIds.add(firstUnstartedBook.id);
          upNextCandidates.push({
            series: s,
            finishedBook: lastFinishedBook,
            nextBook: firstUnstartedBook,
            sortKey: lastFinishedAt ?? lastPlayedAt ?? s.updatedAt,
          });
        }
      }

      upNextCandidates.sort((a, b) => b.sortKey.localeCompare(a.sortKey));
      const prioritizedUpNext = upNextCandidates.slice(0, MAX_UP_NEXT_SERIES);
      for (const item of prioritizedUpNext) {
        addBook(item.finishedBook);
        addBook(item.nextBook);
      }

      // 4. Top 12 recently finished
      const finished = books
        .filter((b) => isBookFinished(b))
        .sort((a, b) => {
          const keyA = a.progress?.finishedAt ?? a.progress?.serverUpdatedAt ?? '';
          const keyB = b.progress?.finishedAt ?? b.progress?.serverUpdatedAt ?? '';
          return keyB.localeCompare(keyA);
        })
        .slice(0, 12);
      for (const b of finished) addBook(b);

      // 5. Top 16 short unread listens
      const shortUnread = books
        .filter(
          (b) => isBookUnread(b) && b.durationSec > 0 && b.durationSec <= SHORT_LISTEN_MAX_SEC
        )
        .sort((a, b) => a.durationSec - b.durationSec)
        .slice(0, 16);
      for (const b of shortUnread) addBook(b);

      // 6. Series preview books for prioritized + remaining top series
      const prioritizedSeriesIds = new Set(prioritizedUpNext.map((item) => item.series.id));
      const orderedSeries: SeriesSummary[] = [
        ...prioritizedUpNext.map((item) => item.series),
        ...seriesList.filter((s) => !prioritizedSeriesIds.has(s.id)),
      ];
      cachedSeries = orderedSeries.slice(0, MAX_CACHED_SERIES).map(stripSeriesForHomeCache);
      for (const s of cachedSeries) {
        for (const p of s.books) {
          addBook(bookById.get(p.id));
        }
      }

      cachedBooks = Array.from(selected.values());
    }

    const payload: CachedHomeSnapshot = {
      libraryId,
      books: cachedBooks,
      seriesList: cachedSeries,
      isFullLibrary,
      savedAt: Date.now(),
    };
    localStorage.setItem(`${HOME_SNAPSHOT_PREFIX}${libraryId}`, JSON.stringify(payload));
  } catch {
    // Ignore storage quota or serialization errors
  }
}

export function readCachedHomeStats(libraryId: string | null): UserStatsResponse | null {
  if (!libraryId) return null;
  const mem = memoryHomeStats.get(libraryId);
  if (mem) return mem;
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(`${HOME_STATS_PREFIX}${libraryId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<UserStatsResponse>;
    if (!parsed || !Array.isArray(parsed.last7Days)) return null;
    const result = parsed as UserStatsResponse;
    memoryHomeStats.set(libraryId, result);
    return result;
  } catch {
    return null;
  }
}

export function writeCachedHomeStats(libraryId: string, stats: UserStatsResponse): void {
  if (!libraryId) return;
  memoryHomeStats.set(libraryId, stats);
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(`${HOME_STATS_PREFIX}${libraryId}`, JSON.stringify(stats));
  } catch {
    // Ignore storage errors
  }
}

export function readCachedHomeCollections(): CollectionSummary[] {
  if (memoryHomeCollections !== null) return memoryHomeCollections;
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(HOME_COLLECTIONS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    memoryHomeCollections = parsed as CollectionSummary[];
    return memoryHomeCollections;
  } catch {
    return [];
  }
}

export function writeCachedHomeCollections(collections: CollectionSummary[]): void {
  memoryHomeCollections = collections;
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(HOME_COLLECTIONS_KEY, JSON.stringify(collections));
  } catch {
    // Ignore storage errors
  }
}

export function readCachedHomeAllInProgress(): BookSummary[] | undefined {
  if (memoryHomeAllInProgress !== undefined) return memoryHomeAllInProgress;
  if (typeof localStorage === 'undefined') return undefined;
  try {
    const raw = localStorage.getItem(HOME_ALL_IN_PROGRESS_KEY);
    if (!raw) return undefined;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return undefined;
    memoryHomeAllInProgress = parsed as BookSummary[];
    return memoryHomeAllInProgress;
  } catch {
    return undefined;
  }
}

export function writeCachedHomeAllInProgress(books: BookSummary[]): void {
  const stripped = books.slice(0, 50).map(stripBookForHomeCache);
  memoryHomeAllInProgress = stripped;
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(HOME_ALL_IN_PROGRESS_KEY, JSON.stringify(stripped));
  } catch {
    // Ignore storage errors
  }
}

export function readCachedHomeAllUpNext(): UpNextSeriesBook[] | undefined {
  if (memoryHomeAllUpNext !== undefined) return memoryHomeAllUpNext;
  if (typeof localStorage === 'undefined') return undefined;
  try {
    const raw = localStorage.getItem(HOME_ALL_UP_NEXT_KEY);
    if (!raw) return undefined;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return undefined;
    memoryHomeAllUpNext = parsed as UpNextSeriesBook[];
    return memoryHomeAllUpNext;
  } catch {
    return undefined;
  }
}

export function writeCachedHomeAllUpNext(items: UpNextSeriesBook[]): void {
  const stripped = items.slice(0, 50).map((item) => ({
    ...item,
    book: stripBookForHomeCache(item.book),
  }));
  memoryHomeAllUpNext = stripped;
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(HOME_ALL_UP_NEXT_KEY, JSON.stringify(stripped));
  } catch {
    // Ignore storage errors
  }
}

export function readCachedHomeAllRecentlyAdded(): BookSummary[] | undefined {
  if (memoryHomeAllRecentlyAdded !== undefined) return memoryHomeAllRecentlyAdded;
  if (typeof localStorage === 'undefined') return undefined;
  try {
    const raw = localStorage.getItem(HOME_ALL_RECENTLY_ADDED_KEY);
    if (!raw) return undefined;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return undefined;
    memoryHomeAllRecentlyAdded = parsed as BookSummary[];
    return memoryHomeAllRecentlyAdded;
  } catch {
    return undefined;
  }
}

export function writeCachedHomeAllRecentlyAdded(books: BookSummary[]): void {
  const stripped = books.slice(0, 24).map(stripBookForHomeCache);
  memoryHomeAllRecentlyAdded = stripped;
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(HOME_ALL_RECENTLY_ADDED_KEY, JSON.stringify(stripped));
  } catch {
    // Ignore storage errors
  }
}

export function readCachedHomeAllReleaseWindow(
  pastDays: number,
  futureDays: number | 'all' = 30
): ReleaseWindowApiResponse | null {
  const key = `${pastDays}:${futureDays}`;
  const mem = memoryHomeAllReleaseWindow.get(key);
  if (mem) return mem;
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(`${HOME_ALL_RELEASE_WINDOW_PREFIX}${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ReleaseWindowApiResponse>;
    if (
      !parsed ||
      !Array.isArray(parsed.books) ||
      !Array.isArray(parsed.seriesMissing) ||
      !Array.isArray(parsed.authorMissing) ||
      !parsed.libraryNames ||
      typeof parsed.libraryNames !== 'object'
    ) {
      return null;
    }
    const result = parsed as ReleaseWindowApiResponse;
    memoryHomeAllReleaseWindow.set(key, result);
    return result;
  } catch {
    return null;
  }
}

export function writeCachedHomeAllReleaseWindow(
  pastDays: number,
  futureDays: number | 'all',
  data: ReleaseWindowApiResponse
): void {
  const key = `${pastDays}:${futureDays}`;
  const stripped: ReleaseWindowApiResponse = {
    ...data,
    books: data.books.slice(0, 100).map(stripBookForHomeCache),
  };
  memoryHomeAllReleaseWindow.set(key, stripped);
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(`${HOME_ALL_RELEASE_WINDOW_PREFIX}${key}`, JSON.stringify(stripped));
  } catch {
    // Ignore storage errors
  }
}

export interface CachedBrowseLists {
  libraryId: string;
  authors: AuthorSummary[];
  narrators: NarratorSummary[];
  savedAt: number;
}

function stripAuthorForBrowseCache(author: AuthorSummary): AuthorSummary {
  return {
    ...author,
    bio: null,
    audibleMissingBooks: null,
  };
}

export function readCachedBrowseLists(libraryId: string | null): CachedBrowseLists | null {
  if (!libraryId || typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(`${BROWSE_LISTS_PREFIX}${libraryId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedBrowseLists>;
    if (
      parsed?.libraryId !== libraryId ||
      !Array.isArray(parsed.authors) ||
      !Array.isArray(parsed.narrators)
    ) {
      return null;
    }
    return {
      libraryId,
      authors: parsed.authors,
      narrators: parsed.narrators,
      savedAt: typeof parsed.savedAt === 'number' ? parsed.savedAt : 0,
    };
  } catch {
    return null;
  }
}

export function writeCachedBrowseLists(
  libraryId: string,
  authors: AuthorSummary[],
  narrators: NarratorSummary[]
): void {
  if (!libraryId || typeof localStorage === 'undefined') return;
  try {
    const payload: CachedBrowseLists = {
      libraryId,
      authors: authors.slice(0, MAX_CACHED_BROWSE_ITEMS).map(stripAuthorForBrowseCache),
      narrators: narrators.slice(0, MAX_CACHED_BROWSE_ITEMS),
      savedAt: Date.now(),
    };
    localStorage.setItem(`${BROWSE_LISTS_PREFIX}${libraryId}`, JSON.stringify(payload));
  } catch {
    // Ignore storage quota or serialization errors
  }
}

export function clearHomeCaches(): void {
  memoryHomeStats.clear();
  memoryHomeCollections = null;
  memoryHomeAllInProgress = undefined;
  memoryHomeAllUpNext = undefined;
  memoryHomeAllRecentlyAdded = undefined;
  memoryHomeAllReleaseWindow.clear();
  void clearCachedFullLibrarySnapshots();
  if (typeof localStorage === 'undefined') return;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (
        key &&
        (key.startsWith(HOME_SNAPSHOT_PREFIX) ||
          key.startsWith(HOME_STATS_PREFIX) ||
          key === HOME_COLLECTIONS_KEY ||
          key === HOME_ALL_IN_PROGRESS_KEY ||
          key === HOME_ALL_UP_NEXT_KEY ||
          key === HOME_ALL_RECENTLY_ADDED_KEY ||
          key.startsWith(HOME_ALL_RELEASE_WINDOW_PREFIX) ||
          key.startsWith(BROWSE_LISTS_PREFIX))
      ) {
        keysToRemove.push(key);
      }
    }
    for (const key of keysToRemove) {
      localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage errors
  }
}
