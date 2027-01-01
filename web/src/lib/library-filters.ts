import {
  isValidLibraryFileMetadataFilter,
  type LibraryFileMetadataFilter,
} from './file-metadata-status';
import { isValidLibraryMatchFilter, type LibraryMatchFilter } from './match-sources';
import {
  isValidLibraryOrganizationFilter,
  type LibraryOrganizationFilter,
} from './organization-status';

export type LibraryStatusFilter = 'all' | 'in_progress' | 'up_next' | 'finished' | 'unread';

export type LibraryTypeFilter = 'all' | 'series' | 'standalone';

export type LibraryFormatFilter =
  | 'all'
  | 'audio'
  | 'ebook'
  | 'audio_only'
  | 'ebook_only'
  | 'hybrid';

export const LIBRARY_FORMAT_LABELS: Record<Exclude<LibraryFormatFilter, 'all'>, string> = {
  audio: 'Audiobooks',
  ebook: 'Ebooks',
  hybrid: 'Audio + Ebook',
  ebook_only: 'Ebook Only',
  audio_only: 'Audio Only',
};

export function isValidLibraryFormatFilter(
  val: string | null | undefined
): val is Exclude<LibraryFormatFilter, 'all'> {
  return (
    val === 'audio' ||
    val === 'ebook' ||
    val === 'audio_only' ||
    val === 'ebook_only' ||
    val === 'hybrid'
  );
}

export function matchesBookFormatFilter(
  book: { hasAudio?: boolean; hasEbook?: boolean; durationSec?: number },
  filter: LibraryFormatFilter
): boolean {
  if (filter === 'all') return true;
  const hasAudio = book.hasAudio ?? (book.durationSec ?? 0) > 0;
  const hasEbook = Boolean(book.hasEbook);
  if (filter === 'audio') return hasAudio;
  if (filter === 'ebook') return hasEbook;
  if (filter === 'audio_only') return hasAudio && !hasEbook;
  if (filter === 'ebook_only') return !hasAudio && hasEbook;
  if (filter === 'hybrid') return hasAudio && hasEbook;
  return true;
}

export type LibraryRatingFilter =
  | ''
  | '4.5_plus'
  | '4_plus'
  | '3.5_plus'
  | '3_plus'
  | 'below_3'
  | 'unrated';

export const LIBRARY_RATING_ORDER: ReadonlyArray<Exclude<LibraryRatingFilter, ''>> = [
  '4.5_plus',
  '4_plus',
  '3.5_plus',
  '3_plus',
  'below_3',
  'unrated',
];

export const LIBRARY_RATING_LABELS: Record<Exclude<LibraryRatingFilter, ''>, string> = {
  '4.5_plus': '4.5+ ★',
  '4_plus': '4.0+ ★',
  '3.5_plus': '3.5+ ★',
  '3_plus': '3.0+ ★',
  below_3: 'Under 3.0 ★',
  unrated: 'Unrated',
};

export function isValidLibraryRatingFilter(
  val: string | null | undefined
): val is Exclude<LibraryRatingFilter, ''> {
  return (
    val === '4.5_plus' ||
    val === '4_plus' ||
    val === '3.5_plus' ||
    val === '3_plus' ||
    val === 'below_3' ||
    val === 'unrated'
  );
}

export function matchesBookRatingFilter(
  book: { rating?: number | null },
  filter: LibraryRatingFilter
): boolean {
  if (!filter) return true;
  const rating =
    typeof book.rating === 'number' && Number.isFinite(book.rating) && book.rating > 0
      ? book.rating
      : null;
  if (filter === 'unrated') return rating === null;
  if (rating === null) return false;
  if (filter === '4.5_plus') return rating >= 4.5;
  if (filter === '4_plus') return rating >= 4.0;
  if (filter === '3.5_plus') return rating >= 3.5;
  if (filter === '3_plus') return rating >= 3.0;
  if (filter === 'below_3') return rating < 3.0;
  return true;
}

export type LibraryMyRatingFilter =
  | ''
  | 'rated'
  | 'unrated'
  | 'has_review'
  | '5'
  | '4_plus'
  | '3_plus'
  | '2_plus'
  | '1_plus';

export const LIBRARY_MY_RATING_ORDER: ReadonlyArray<Exclude<LibraryMyRatingFilter, ''>> = [
  'rated',
  'unrated',
  'has_review',
  '5',
  '4_plus',
  '3_plus',
  '2_plus',
  '1_plus',
];

export const LIBRARY_MY_RATING_LABELS: Record<Exclude<LibraryMyRatingFilter, ''>, string> = {
  rated: 'Rated',
  unrated: 'Unrated',
  has_review: 'Has Review',
  '5': '5 ★',
  '4_plus': '4+ ★',
  '3_plus': '3+ ★',
  '2_plus': '2+ ★',
  '1_plus': '1+ ★',
};

export function isValidLibraryMyRatingFilter(
  val: string | null | undefined
): val is Exclude<LibraryMyRatingFilter, ''> {
  return (
    val === 'rated' ||
    val === 'unrated' ||
    val === 'has_review' ||
    val === '5' ||
    val === '4_plus' ||
    val === '3_plus' ||
    val === '2_plus' ||
    val === '1_plus'
  );
}

export function matchesBookMyRatingFilter(
  book: { userRating?: number | null; userReview?: string | null },
  filter: LibraryMyRatingFilter
): boolean {
  if (!filter) return true;
  const rating =
    typeof book.userRating === 'number' && Number.isFinite(book.userRating) && book.userRating > 0
      ? book.userRating
      : null;
  if (filter === 'rated') return rating !== null;
  if (filter === 'unrated') return rating === null;
  if (filter === 'has_review') return Boolean(book.userReview?.trim());
  if (rating === null) return false;
  if (filter === '5') return rating >= 5;
  if (filter === '4_plus') return rating >= 4;
  if (filter === '3_plus') return rating >= 3;
  if (filter === '2_plus') return rating >= 2;
  if (filter === '1_plus') return rating >= 1;
  return true;
}

export const LIBRARY_TYPE_LABELS: Record<Exclude<LibraryTypeFilter, 'all'>, string> = {
  series: 'Series',
  standalone: 'Standalones',
};

export function isValidLibraryTypeFilter(
  val: string | null | undefined
): val is Exclude<LibraryTypeFilter, 'all'> {
  return val === 'series' || val === 'standalone';
}

export type LibraryIssueFilter =
  | ''
  | 'missing_released'
  | 'recent_upcoming'
  | 'split_folders'
  | 'sequence_gaps'
  | 'missing_sequence'
  | 'missing_cover'
  | 'no_asin'
  | 'no_series'
  | 'no_narrator'
  | 'no_genres'
  | 'no_chapters';

export const LIBRARY_ISSUE_LABELS: Record<Exclude<LibraryIssueFilter, ''>, string> = {
  missing_released: 'Missing Released Books',
  recent_upcoming: 'Recent & Upcoming Releases',
  split_folders: 'Split Folders',
  sequence_gaps: 'Sequence Gaps',
  missing_sequence: 'Missing Sequence #',
  missing_cover: 'Missing Cover',
  no_asin: 'No ASIN',
  no_series: 'No Series',
  no_narrator: 'No Narrator',
  no_genres: 'No Genres',
  no_chapters: 'No Chapters',
};

export function isValidLibraryIssueFilter(
  val: string | null | undefined
): val is Exclude<LibraryIssueFilter, ''> {
  return (
    val === 'missing_released' ||
    val === 'recent_upcoming' ||
    val === 'split_folders' ||
    val === 'sequence_gaps' ||
    val === 'missing_sequence' ||
    val === 'missing_cover' ||
    val === 'no_asin' ||
    val === 'no_series' ||
    val === 'no_narrator' ||
    val === 'no_genres' ||
    val === 'no_chapters'
  );
}

export function isValidLibraryStatusFilter(
  val: string | null | undefined
): val is Exclude<LibraryStatusFilter, 'all'> {
  return val === 'in_progress' || val === 'up_next' || val === 'finished' || val === 'unread';
}

export function normalizeLibraryCodecKey(codec: string | null | undefined): string {
  const normalized = codec?.trim().toLowerCase() ?? '';
  return normalized || 'unknown';
}

export function parseLibraryCodecFilterParam(
  raw: string | readonly string[] | null | undefined
): string[] {
  if (!raw) return [];
  const rawList = typeof raw === 'string' ? raw.split(',') : raw;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of rawList) {
    if (typeof entry !== 'string') continue;
    const cleaned = entry.trim().toLowerCase();
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
  }
  return out;
}

export function formatLibraryCodecFilterParam(
  codecs: readonly string[] | null | undefined
): string | null {
  const normalized = parseLibraryCodecFilterParam(codecs);
  return normalized.length > 0 ? normalized.join(',') : null;
}

export function matchesBookCodecFilter(
  book: { audioCodec?: string | null },
  selectedCodecs: readonly string[]
): boolean {
  if (selectedCodecs.length === 0) return true;
  const key = normalizeLibraryCodecKey(book.audioCodec);
  return selectedCodecs.includes(key);
}

export const LIBRARY_FILTER_QUERY_KEYS = [
  'type',
  'format',
  'rating',
  'myRating',
  'author',
  'genre',
  'tag',
  'narrator',
  'matched',
  'organized',
  'file_meta',
  'codec',
  'issue',
  'filter',
] as const;

export type LibraryFilterQueryKey = (typeof LIBRARY_FILTER_QUERY_KEYS)[number];

const LIBRARY_FILTER_KEY_SET = new Set<string>(LIBRARY_FILTER_QUERY_KEYS);
const LIBRARY_FILTERS_STORAGE_PREFIX = 'audiobook_library_filters:';
export const SHARED_LIBRARY_FILTERS_STORAGE_KEY = 'audiobook_library_filters:shared';

export function clearSharedLibraryFilters(): void {
  try {
    localStorage.removeItem(SHARED_LIBRARY_FILTERS_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

function getLegacyLibraryFiltersStorageKey(libraryId: string | null | undefined): string | null {
  const trimmed = libraryId?.trim();
  return trimmed ? `${LIBRARY_FILTERS_STORAGE_PREFIX}${trimmed}` : null;
}

export interface PersistedLibraryFilters {
  type?: Exclude<LibraryTypeFilter, 'all'>;
  format?: Exclude<LibraryFormatFilter, 'all'>;
  rating?: Exclude<LibraryRatingFilter, ''>;
  myRating?: Exclude<LibraryMyRatingFilter, ''>;
  author?: string;
  genre?: string;
  tag?: string;
  narrator?: string;
  matched?: Exclude<LibraryMatchFilter, ''>;
  organized?: Exclude<LibraryOrganizationFilter, ''>;
  file_meta?: Exclude<LibraryFileMetadataFilter, ''>;
  codec?: string[];
  issue?: Exclude<LibraryIssueFilter, ''>;
  filter?: Exclude<LibraryStatusFilter, 'all'>;
}

export function isLibraryFilterQueryKey(key: string): key is LibraryFilterQueryKey {
  return LIBRARY_FILTER_KEY_SET.has(key);
}

export function getLibraryFiltersStorageKey(_libraryId?: string | null): string {
  return SHARED_LIBRARY_FILTERS_STORAGE_KEY;
}

export function hasExplicitLibraryFilterParams(searchParams: URLSearchParams): boolean {
  return LIBRARY_FILTER_QUERY_KEYS.some((key) => searchParams.has(key));
}

export function hasAnyPersistedLibraryFilters(filters: PersistedLibraryFilters): boolean {
  return Object.keys(sanitizePersistedLibraryFilters(filters, true)).length > 0;
}

export function sanitizePersistedLibraryFilters(
  raw: unknown,
  isAdmin: boolean
): PersistedLibraryFilters {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const obj = raw as Record<string, unknown>;
  const out: PersistedLibraryFilters = {};

  if (typeof obj.type === 'string' && isValidLibraryTypeFilter(obj.type)) {
    out.type = obj.type;
  }
  if (typeof obj.format === 'string' && isValidLibraryFormatFilter(obj.format)) {
    out.format = obj.format;
  }
  if (typeof obj.rating === 'string' && isValidLibraryRatingFilter(obj.rating)) {
    out.rating = obj.rating;
  }
  if (typeof obj.myRating === 'string' && isValidLibraryMyRatingFilter(obj.myRating)) {
    out.myRating = obj.myRating;
  }
  if (typeof obj.author === 'string' && obj.author.trim()) {
    out.author = obj.author.trim();
  }
  if (typeof obj.genre === 'string' && obj.genre.trim()) {
    out.genre = obj.genre.trim();
  }
  if (typeof obj.tag === 'string' && obj.tag.trim()) {
    out.tag = obj.tag.trim();
  }
  if (typeof obj.narrator === 'string' && obj.narrator.trim()) {
    out.narrator = obj.narrator.trim();
  }
  if (isAdmin && typeof obj.matched === 'string' && isValidLibraryMatchFilter(obj.matched)) {
    out.matched = obj.matched;
  }
  if (
    isAdmin &&
    typeof obj.organized === 'string' &&
    isValidLibraryOrganizationFilter(obj.organized)
  ) {
    out.organized = obj.organized;
  }
  if (
    isAdmin &&
    typeof obj.file_meta === 'string' &&
    isValidLibraryFileMetadataFilter(obj.file_meta)
  ) {
    out.file_meta = obj.file_meta;
  }
  if (isAdmin && (typeof obj.codec === 'string' || Array.isArray(obj.codec))) {
    const parsedCodecs = parseLibraryCodecFilterParam(
      typeof obj.codec === 'string'
        ? obj.codec
        : obj.codec.filter((item): item is string => typeof item === 'string')
    );
    if (parsedCodecs.length > 0) {
      out.codec = parsedCodecs;
    }
  }
  if (isAdmin && typeof obj.issue === 'string' && isValidLibraryIssueFilter(obj.issue)) {
    out.issue = obj.issue;
  }
  if (typeof obj.filter === 'string' && isValidLibraryStatusFilter(obj.filter)) {
    out.filter = obj.filter;
  }

  return out;
}

export function extractLibraryFiltersFromSearchParams(
  searchParams: URLSearchParams,
  isAdmin: boolean
): PersistedLibraryFilters {
  return sanitizePersistedLibraryFilters(
    {
      type: searchParams.get('type') ?? undefined,
      format: searchParams.get('format') ?? undefined,
      rating: searchParams.get('rating') ?? undefined,
      myRating: searchParams.get('myRating') ?? undefined,
      author: searchParams.get('author') ?? undefined,
      genre: searchParams.get('genre') ?? undefined,
      tag: searchParams.get('tag') ?? undefined,
      narrator: searchParams.get('narrator') ?? undefined,
      matched: searchParams.get('matched') ?? undefined,
      organized: searchParams.get('organized') ?? undefined,
      file_meta: searchParams.get('file_meta') ?? undefined,
      codec: searchParams.get('codec') ?? undefined,
      issue: searchParams.get('issue') ?? undefined,
      filter: searchParams.get('filter') ?? undefined,
    },
    isAdmin
  );
}

export function applyLibraryFiltersToSearchParams(
  searchParams: URLSearchParams,
  filters: PersistedLibraryFilters,
  isAdmin: boolean
): URLSearchParams {
  const next = new URLSearchParams(searchParams);
  const clean = sanitizePersistedLibraryFilters(filters, isAdmin);
  for (const key of LIBRARY_FILTER_QUERY_KEYS) {
    const val = clean[key];
    if (Array.isArray(val)) {
      const formatted = formatLibraryCodecFilterParam(val);
      if (formatted) {
        next.set(key, formatted);
      } else {
        next.delete(key);
      }
    } else if (val) {
      next.set(key, val);
    } else {
      next.delete(key);
    }
  }
  return next;
}

export function loadPersistedLibraryFilters(
  libraryId: string | null | undefined,
  isAdmin: boolean,
  storage: Pick<Storage, 'getItem'> | null = typeof localStorage !== 'undefined'
    ? localStorage
    : null
): PersistedLibraryFilters {
  if (!storage) return {};
  try {
    const sharedRaw = storage.getItem(SHARED_LIBRARY_FILTERS_STORAGE_KEY);
    if (sharedRaw !== null) {
      return sanitizePersistedLibraryFilters(JSON.parse(sharedRaw), isAdmin);
    }
    const legacyKey = getLegacyLibraryFiltersStorageKey(libraryId);
    const legacyRaw = legacyKey ? storage.getItem(legacyKey) : null;
    if (!legacyRaw) return {};
    return sanitizePersistedLibraryFilters(JSON.parse(legacyRaw), isAdmin);
  } catch {
    return {};
  }
}

export function savePersistedLibraryFilters(
  libraryId: string | null | undefined,
  filters: PersistedLibraryFilters,
  storage:
    | (Pick<Storage, 'setItem' | 'removeItem'> & Partial<Pick<Storage, 'length' | 'key'>>)
    | null = typeof localStorage !== 'undefined' ? localStorage : null
): void {
  if (!storage) return;
  const key = SHARED_LIBRARY_FILTERS_STORAGE_KEY;
  const legacyKey = getLegacyLibraryFiltersStorageKey(libraryId);
  const sanitized = sanitizePersistedLibraryFilters(filters, true);
  try {
    if (Object.keys(sanitized).length > 0) {
      storage.setItem(key, JSON.stringify(sanitized));
    } else {
      storage.removeItem(key);
    }
    if (legacyKey && legacyKey !== key) {
      storage.removeItem(legacyKey);
    }
    if (typeof storage.length === 'number' && typeof storage.key === 'function') {
      const legacyKeysToRemove: string[] = [];
      for (let i = 0; i < storage.length; i++) {
        const k = storage.key(i);
        if (k && k !== key && k.startsWith(LIBRARY_FILTERS_STORAGE_PREFIX)) {
          legacyKeysToRemove.push(k);
        }
      }
      for (const k of legacyKeysToRemove) {
        storage.removeItem(k);
      }
    }
  } catch {
    // ignore storage errors
  }
}
