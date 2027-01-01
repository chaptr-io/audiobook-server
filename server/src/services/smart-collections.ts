import { z } from '@hono/zod-openapi';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import {
  authors,
  bookAuthors,
  bookmarks,
  bookNarrators,
  bookSeries,
  books,
  libraries,
  narrators,
  progress,
  series,
  userBookRatings,
} from '../db/schema';
import {
  compareBayesianRatings,
  computeBayesianRating,
  computeRatingSortPrior,
  type RatingSortPrior,
} from '../lib/bayesian-rating';
import { canAccessBook, canAccessLibrary } from '../lib/permissions';
import type { AppDependencies, AuthContext } from '../types';

export const SMART_COLLECTION_FIELDS = [
  'status',
  'genre',
  'tag',
  'author',
  'narrator',
  'series',
  'seriesIndex',
  'publisher',
  'language',
  'title',
  'durationHours',
  'addedAt',
  'finishedAt',
  'publishedYear',
  'rating',
  'myRating',
  'abridged',
  'explicit',
  'dramatized',
  'hasBookmarks',
  'hasReview',
] as const;

export type SmartCollectionField = (typeof SMART_COLLECTION_FIELDS)[number];

export const SMART_COLLECTION_OPERATORS = [
  'is',
  'is_not',
  'any_of',
  'none_of',
  'contains',
  'not_contains',
  'is_empty',
  'is_not_empty',
  'eq',
  'lt',
  'lte',
  'gt',
  'gte',
  'between',
  'within_last_days',
  'older_than_days',
] as const;

export type SmartCollectionOperator = (typeof SMART_COLLECTION_OPERATORS)[number];

export const SMART_COLLECTION_SORTS = [
  'recently_added',
  'title',
  'author',
  'duration_asc',
  'duration_desc',
  'published_desc',
  'published_asc',
  'rating_desc',
  'my_rating_desc',
  'recently_played',
  'random',
] as const;

export type SmartCollectionSort = (typeof SMART_COLLECTION_SORTS)[number];

export const SMART_STATUS_VALUES = ['unread', 'in_progress', 'finished', 'unfinished'] as const;
export type SmartStatusValue = (typeof SMART_STATUS_VALUES)[number];

export const SMART_COLLECTION_SERIES_MODES = ['all', 'next_in_series'] as const;

const ALLOWED_OPERATORS_BY_FIELD: Record<SmartCollectionField, readonly SmartCollectionOperator[]> =
  {
    status: ['is', 'is_not'],
    genre: ['any_of', 'none_of', 'contains', 'not_contains', 'is_empty', 'is_not_empty'],
    tag: ['any_of', 'none_of', 'contains', 'not_contains', 'is_empty', 'is_not_empty'],
    author: ['any_of', 'none_of', 'contains', 'not_contains'],
    narrator: ['any_of', 'none_of', 'contains', 'not_contains', 'is_empty', 'is_not_empty'],
    series: ['any_of', 'none_of', 'contains', 'not_contains', 'is_empty', 'is_not_empty'],
    seriesIndex: ['eq', 'lte', 'gte'],
    publisher: ['any_of', 'none_of', 'contains', 'not_contains', 'is_empty', 'is_not_empty'],
    language: ['any_of', 'none_of', 'is_empty', 'is_not_empty'],
    title: ['contains', 'not_contains'],
    durationHours: ['lt', 'lte', 'gt', 'gte', 'between'],
    addedAt: ['within_last_days', 'older_than_days'],
    finishedAt: ['within_last_days', 'older_than_days'],
    publishedYear: ['eq', 'gte', 'lte', 'between'],
    rating: ['gte', 'lte', 'is_empty', 'is_not_empty'],
    myRating: ['gte', 'lte', 'is_empty', 'is_not_empty'],
    abridged: ['is'],
    explicit: ['is'],
    dramatized: ['is'],
    hasBookmarks: ['is'],
    hasReview: ['is'],
  };

export const SmartCollectionConditionSchema = z
  .object({
    field: z.enum(SMART_COLLECTION_FIELDS),
    operator: z.enum(SMART_COLLECTION_OPERATORS),
    value: z.string().trim().max(200).optional(),
    values: z.array(z.string().trim().min(1).max(200)).max(50).optional(),
    numberValue: z.number().finite().optional(),
    numberValueMax: z.number().finite().optional(),
    boolValue: z.boolean().optional(),
  })
  .superRefine((cond, ctx) => {
    const allowed = ALLOWED_OPERATORS_BY_FIELD[cond.field];
    if (!allowed.includes(cond.operator)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Operator "${cond.operator}" is not supported for field "${cond.field}"`,
        path: ['operator'],
      });
      return;
    }

    if (cond.operator === 'is_empty' || cond.operator === 'is_not_empty') {
      return;
    }

    if (cond.field === 'status') {
      if (!cond.value || !(SMART_STATUS_VALUES as readonly string[]).includes(cond.value)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Status condition requires a valid status value',
          path: ['value'],
        });
      }
      return;
    }

    if (
      cond.field === 'abridged' ||
      cond.field === 'explicit' ||
      cond.field === 'dramatized' ||
      cond.field === 'hasBookmarks' ||
      cond.field === 'hasReview'
    ) {
      if (typeof cond.boolValue !== 'boolean') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Boolean condition "${cond.field}" requires boolValue`,
          path: ['boolValue'],
        });
      }
      return;
    }

    if (cond.operator === 'any_of' || cond.operator === 'none_of') {
      if (!cond.values || cond.values.length === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Condition requires at least one selected value',
          path: ['values'],
        });
      }
      return;
    }

    if (cond.operator === 'contains' || cond.operator === 'not_contains') {
      if (!cond.value || cond.value.trim().length === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Condition requires a non-empty text value',
          path: ['value'],
        });
      }
      return;
    }

    if (cond.operator === 'between') {
      if (
        typeof cond.numberValue !== 'number' ||
        typeof cond.numberValueMax !== 'number' ||
        cond.numberValue > cond.numberValueMax
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Range condition requires valid min and max numbers',
          path: ['numberValue'],
        });
      }
      return;
    }

    if (typeof cond.numberValue !== 'number') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Numeric condition requires numberValue',
        path: ['numberValue'],
      });
    } else if (
      (cond.operator === 'within_last_days' || cond.operator === 'older_than_days') &&
      cond.numberValue <= 0
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Days must be greater than 0',
        path: ['numberValue'],
      });
    }
  })
  .openapi('SmartCollectionCondition');

export type SmartCollectionCondition = z.infer<typeof SmartCollectionConditionSchema>;

export const SmartCollectionRulesSchema = z
  .object({
    match: z.enum(['all', 'any']).default('all'),
    conditions: z.array(SmartCollectionConditionSchema).min(1).max(25),
    sortBy: z.enum(SMART_COLLECTION_SORTS).default('recently_added'),
    limit: z.number().int().min(1).max(500).nullable().optional(),
    libraryId: z.string().trim().min(1).max(120).nullable().optional(),
    libraryIds: z.array(z.string().trim().min(1).max(120)).max(50).nullable().optional(),
    seriesMode: z.enum(SMART_COLLECTION_SERIES_MODES).optional(),
  })
  .openapi('SmartCollectionRules');

export type SmartCollectionRules = z.infer<typeof SmartCollectionRulesSchema>;

export const SmartCollectionOptionsSchema = z
  .object({
    genres: z.array(z.string()),
    tags: z.array(z.string()),
    authors: z.array(z.string()),
    narrators: z.array(z.string()),
    series: z.array(z.string()),
    publishers: z.array(z.string()),
    languages: z.array(z.string()),
    libraries: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
      })
    ),
  })
  .openapi('SmartCollectionOptions');

export type SmartCollectionOptions = z.infer<typeof SmartCollectionOptionsSchema>;

export function parseSmartRulesJson(raw: string | null | undefined): SmartCollectionRules | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    const result = SmartCollectionRulesSchema.safeParse(parsed);
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

function parseJsonStringArray(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is string => typeof item === 'string')
      .map((s) => s.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

function parseSeriesIndexNumber(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const direct = Number(trimmed);
  if (Number.isFinite(direct)) return direct;
  const match = trimmed.match(/(\d+(?:\.\d+)?)/);
  if (!match) return null;
  const num = Number(match[1]);
  return Number.isFinite(num) ? num : null;
}

function parseTimestampMs(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : null;
}

export interface SmartEvalBook {
  id: string;
  libraryId: string | null;
  title: string;
  titleLower: string;
  author: string | null;
  authorLower: string;
  authorNamesLower: string[];
  narratorNamesLower: string[];
  seriesNamesLower: string[];
  seriesIndexNumbers: number[];
  primarySeriesLower: string | null;
  primarySeriesIndex: number | null;
  genresLower: string[];
  tagsLower: string[];
  publisherLower: string | null;
  languageLower: string | null;
  durationSec: number;
  durationHours: number;
  publishedYear: number | null;
  createdAt: string;
  createdAtMs: number | null;
  rating: number | null;
  ratingCount: number | null;
  abridged: boolean;
  explicit: boolean;
  dramatized: boolean;
  hasCover: boolean;
  // Viewer-specific fields:
  status: 'unread' | 'in_progress' | 'finished';
  finishedAtMs: number | null;
  lastPlayedAtMs: number | null;
  myRating: number | null;
  hasReview: boolean;
  hasBookmarks: boolean;
}

type SmartEvalCatalogBook = Omit<
  SmartEvalBook,
  'status' | 'finishedAtMs' | 'lastPlayedAtMs' | 'myRating' | 'hasReview' | 'hasBookmarks'
>;

const smartEvalCatalogCache = new WeakMap<
  AppDependencies['db'],
  { revision: number; books: SmartEvalCatalogBook[] }
>();

function loadCachedSmartEvalCatalog(deps: AppDependencies): SmartEvalCatalogBook[] {
  const revision = deps.events.getLibraryRevision();
  const cached = smartEvalCatalogCache.get(deps.db);
  if (cached && cached.revision === revision) {
    return cached.books;
  }

  const bookRows = deps.db
    .select({
      id: books.id,
      libraryId: books.libraryId,
      title: books.title,
      author: books.author,
      narrator: books.narrator,
      series: books.series,
      seriesIndex: books.seriesIndex,
      publisher: books.publisher,
      language: books.language,
      genresJson: books.genresJson,
      tagsJson: books.tagsJson,
      durationSec: books.durationSec,
      publishedYear: books.publishedYear,
      createdAt: books.createdAt,
      rating: books.rating,
      ratingCount: books.ratingCount,
      abridged: books.abridged,
      explicit: books.explicit,
      dramatized: books.dramatized,
      coverPath: books.coverPath,
    })
    .from(books)
    .where(and(isNull(books.trashedAt), isNull(books.missingAt)))
    .all();

  if (bookRows.length === 0) {
    smartEvalCatalogCache.set(deps.db, { revision, books: [] });
    return [];
  }

  const [authorRows, narratorRows, seriesRows] = [
    deps.db
      .select({ bookId: bookAuthors.bookId, nameLower: authors.nameLower })
      .from(bookAuthors)
      .innerJoin(authors, eq(bookAuthors.authorId, authors.id))
      .all(),
    deps.db
      .select({ bookId: bookNarrators.bookId, nameLower: narrators.nameLower })
      .from(bookNarrators)
      .innerJoin(narrators, eq(bookNarrators.narratorId, narrators.id))
      .all(),
    deps.db
      .select({
        bookId: bookSeries.bookId,
        nameLower: series.nameLower,
        sequence: bookSeries.sequence,
      })
      .from(bookSeries)
      .innerJoin(series, eq(bookSeries.seriesId, series.id))
      .all(),
  ];

  const authorsByBook = new Map<string, Set<string>>();
  for (const row of authorRows) {
    let set = authorsByBook.get(row.bookId);
    if (!set) {
      set = new Set();
      authorsByBook.set(row.bookId, set);
    }
    set.add(row.nameLower);
  }

  const narratorsByBook = new Map<string, Set<string>>();
  for (const row of narratorRows) {
    let set = narratorsByBook.get(row.bookId);
    if (!set) {
      set = new Set();
      narratorsByBook.set(row.bookId, set);
    }
    set.add(row.nameLower);
  }

  const seriesByBook = new Map<string, Set<string>>();
  const seriesIndexesByBook = new Map<string, Set<number>>();
  const seriesSeqByBookAndName = new Map<string, Map<string, number | null>>();
  const firstSeriesByBook = new Map<string, { nameLower: string; index: number | null }>();
  for (const row of seriesRows) {
    let sSet = seriesByBook.get(row.bookId);
    if (!sSet) {
      sSet = new Set();
      seriesByBook.set(row.bookId, sSet);
    }
    sSet.add(row.nameLower);

    const parsedSeq = parseSeriesIndexNumber(row.sequence);
    if (!firstSeriesByBook.has(row.bookId)) {
      firstSeriesByBook.set(row.bookId, { nameLower: row.nameLower, index: parsedSeq });
    }
    let nameMap = seriesSeqByBookAndName.get(row.bookId);
    if (!nameMap) {
      nameMap = new Map();
      seriesSeqByBookAndName.set(row.bookId, nameMap);
    }
    if (
      !nameMap.has(row.nameLower) ||
      (nameMap.get(row.nameLower) === null && parsedSeq !== null)
    ) {
      nameMap.set(row.nameLower, parsedSeq);
    }

    if (parsedSeq !== null) {
      let idxSet = seriesIndexesByBook.get(row.bookId);
      if (!idxSet) {
        idxSet = new Set();
        seriesIndexesByBook.set(row.bookId, idxSet);
      }
      idxSet.add(parsedSeq);
    }
  }

  const catalogBooks: SmartEvalCatalogBook[] = bookRows.map((b) => {
    const authorSet = authorsByBook.get(b.id) ?? new Set<string>();
    if (b.author?.trim()) {
      for (const part of b.author.split(',')) {
        const clean = part.trim().toLowerCase();
        if (clean) authorSet.add(clean);
      }
    }

    const narratorSet = narratorsByBook.get(b.id) ?? new Set<string>();
    if (b.narrator?.trim()) {
      for (const part of b.narrator.split(',')) {
        const clean = part.trim().toLowerCase();
        if (clean) narratorSet.add(clean);
      }
    }

    const seriesSet = seriesByBook.get(b.id) ?? new Set<string>();
    if (b.series?.trim()) {
      seriesSet.add(b.series.trim().toLowerCase());
    }

    const seriesIndexSet = seriesIndexesByBook.get(b.id) ?? new Set<number>();
    const parsedPrimarySeq = parseSeriesIndexNumber(b.seriesIndex);
    if (parsedPrimarySeq !== null) {
      seriesIndexSet.add(parsedPrimarySeq);
    }

    const trimmedPrimarySeries = b.series?.trim().toLowerCase() || null;
    let primarySeriesLower: string | null = trimmedPrimarySeries;
    let primarySeriesIndex: number | null = parsedPrimarySeq;
    if (primarySeriesLower) {
      if (primarySeriesIndex === null) {
        primarySeriesIndex = seriesSeqByBookAndName.get(b.id)?.get(primarySeriesLower) ?? null;
      }
    } else {
      const firstRel = firstSeriesByBook.get(b.id);
      if (firstRel) {
        primarySeriesLower = firstRel.nameLower;
        primarySeriesIndex = firstRel.index;
      }
    }

    const genresLower = parseJsonStringArray(b.genresJson).map((g) => g.toLowerCase());
    const tagsLower = parseJsonStringArray(b.tagsJson).map((t) => t.toLowerCase());

    return {
      id: b.id,
      libraryId: b.libraryId,
      title: b.title,
      titleLower: b.title.toLowerCase(),
      author: b.author,
      authorLower: (b.author ?? '').toLowerCase(),
      authorNamesLower: Array.from(authorSet),
      narratorNamesLower: Array.from(narratorSet),
      seriesNamesLower: Array.from(seriesSet),
      seriesIndexNumbers: Array.from(seriesIndexSet),
      primarySeriesLower,
      primarySeriesIndex,
      genresLower,
      tagsLower,
      publisherLower: b.publisher?.trim() ? b.publisher.trim().toLowerCase() : null,
      languageLower: b.language?.trim() ? b.language.trim().toLowerCase() : null,
      durationSec: b.durationSec,
      durationHours: b.durationSec / 3600,
      publishedYear: b.publishedYear ?? null,
      createdAt: b.createdAt,
      createdAtMs: parseTimestampMs(b.createdAt),
      rating: b.rating ?? null,
      ratingCount: b.ratingCount ?? null,
      abridged: Boolean(b.abridged),
      explicit: Boolean(b.explicit),
      dramatized: Boolean(b.dramatized),
      hasCover: Boolean(b.coverPath),
    };
  });

  smartEvalCatalogCache.set(deps.db, { revision, books: catalogBooks });
  return catalogBooks;
}

export function loadSmartEvalDataset(deps: AppDependencies, auth: AuthContext): SmartEvalBook[] {
  const catalogBooks = loadCachedSmartEvalCatalog(deps);
  const accessibleBooks = catalogBooks.filter((b) =>
    canAccessBook(auth, { libraryId: b.libraryId, explicit: b.explicit, missingAt: null })
  );
  if (accessibleBooks.length === 0) return [];

  // Load fresh per-viewer progress, ratings, and bookmarks (never cached across users/progress updates)
  const [progRows, ratingRows, bookmarkRows] = [
    deps.db
      .select({
        bookId: progress.bookId,
        positionSec: progress.positionSec,
        isFinished: progress.isFinished,
        finishedAt: progress.finishedAt,
        serverUpdatedAt: progress.serverUpdatedAt,
      })
      .from(progress)
      .where(eq(progress.userId, auth.userId))
      .all(),
    deps.db
      .select({
        bookId: userBookRatings.bookId,
        rating: userBookRatings.rating,
        review: userBookRatings.review,
      })
      .from(userBookRatings)
      .where(eq(userBookRatings.userId, auth.userId))
      .all(),
    deps.db
      .select({ bookId: bookmarks.bookId })
      .from(bookmarks)
      .where(eq(bookmarks.userId, auth.userId))
      .all(),
  ];

  const progMap = new Map(progRows.map((p) => [p.bookId, p]));
  const ratingMap = new Map(ratingRows.map((r) => [r.bookId, r]));
  const bookmarkSet = new Set(bookmarkRows.map((b) => b.bookId));

  return accessibleBooks.map((b) => {
    const p = progMap.get(b.id);
    const ur = ratingMap.get(b.id);

    const status: 'unread' | 'in_progress' | 'finished' = p?.isFinished
      ? 'finished'
      : p && p.positionSec > 0
        ? 'in_progress'
        : 'unread';

    return {
      ...b,
      status,
      finishedAtMs: p?.isFinished ? parseTimestampMs(p.finishedAt) : null,
      lastPlayedAtMs:
        p && (p.positionSec > 0 || p.isFinished) ? parseTimestampMs(p.serverUpdatedAt) : null,
      myRating: ur?.rating ?? null,
      hasReview: Boolean(ur?.review && ur.review.trim().length > 0),
      hasBookmarks: bookmarkSet.has(b.id),
    };
  });
}

function matchStringList(
  items: string[],
  operator: SmartCollectionOperator,
  cond: SmartCollectionCondition
): boolean {
  if (operator === 'is_empty') return items.length === 0;
  if (operator === 'is_not_empty') return items.length > 0;
  if (operator === 'any_of') {
    const targets = (cond.values ?? []).map((v) => v.toLowerCase());
    return targets.some((t) => items.includes(t));
  }
  if (operator === 'none_of') {
    const targets = (cond.values ?? []).map((v) => v.toLowerCase());
    return !targets.some((t) => items.includes(t));
  }
  if (operator === 'contains') {
    const needle = (cond.value ?? '').toLowerCase();
    return needle.length > 0 && items.some((item) => item.includes(needle));
  }
  if (operator === 'not_contains') {
    const needle = (cond.value ?? '').toLowerCase();
    return needle.length === 0 || !items.some((item) => item.includes(needle));
  }
  return false;
}

function matchNumber(
  val: number | null,
  operator: SmartCollectionOperator,
  cond: SmartCollectionCondition
): boolean {
  if (operator === 'is_empty') return val === null;
  if (operator === 'is_not_empty') return val !== null;
  if (val === null) return false;
  const target = cond.numberValue ?? 0;
  switch (operator) {
    case 'eq':
      return Math.abs(val - target) < 1e-6;
    case 'lt':
      return val < target;
    case 'lte':
      return val <= target;
    case 'gt':
      return val > target;
    case 'gte':
      return val >= target;
    case 'between':
      return val >= target && val <= (cond.numberValueMax ?? target);
    default:
      return false;
  }
}

function matchRelativeDate(
  tsMs: number | null,
  operator: SmartCollectionOperator,
  days: number | undefined,
  nowMs: number
): boolean {
  if (tsMs === null || typeof days !== 'number' || days <= 0) return false;
  const cutoffMs = nowMs - days * 86_400_000;
  if (operator === 'within_last_days') {
    return tsMs >= cutoffMs;
  }
  if (operator === 'older_than_days') {
    return tsMs < cutoffMs;
  }
  return false;
}

function evaluateCondition(
  book: SmartEvalBook,
  cond: SmartCollectionCondition,
  nowMs: number,
  ratingPrior: RatingSortPrior
): boolean {
  switch (cond.field) {
    case 'status': {
      const target = cond.value as SmartStatusValue;
      const matches = target === 'unfinished' ? book.status !== 'finished' : book.status === target;
      return cond.operator === 'is' ? matches : !matches;
    }
    case 'genre':
      return matchStringList(book.genresLower, cond.operator, cond);
    case 'tag':
      return matchStringList(book.tagsLower, cond.operator, cond);
    case 'author':
      return matchStringList(book.authorNamesLower, cond.operator, cond);
    case 'narrator':
      return matchStringList(book.narratorNamesLower, cond.operator, cond);
    case 'series':
      return matchStringList(book.seriesNamesLower, cond.operator, cond);
    case 'seriesIndex': {
      if (book.seriesIndexNumbers.length === 0) return false;
      return book.seriesIndexNumbers.some((n) => matchNumber(n, cond.operator, cond));
    }
    case 'publisher':
      return matchStringList(book.publisherLower ? [book.publisherLower] : [], cond.operator, cond);
    case 'language':
      return matchStringList(book.languageLower ? [book.languageLower] : [], cond.operator, cond);
    case 'title': {
      const needle = (cond.value ?? '').toLowerCase();
      if (cond.operator === 'contains') return book.titleLower.includes(needle);
      if (cond.operator === 'not_contains') return !book.titleLower.includes(needle);
      return false;
    }
    case 'durationHours':
      return matchNumber(book.durationHours, cond.operator, cond);
    case 'addedAt':
      return matchRelativeDate(book.createdAtMs, cond.operator, cond.numberValue, nowMs);
    case 'finishedAt':
      return matchRelativeDate(book.finishedAtMs, cond.operator, cond.numberValue, nowMs);
    case 'publishedYear':
      return matchNumber(book.publishedYear, cond.operator, cond);
    case 'rating':
      return matchNumber(
        computeBayesianRating(book.rating, book.ratingCount, ratingPrior),
        cond.operator,
        cond
      );
    case 'myRating':
      return matchNumber(book.myRating, cond.operator, cond);
    case 'abridged':
      return book.abridged === Boolean(cond.boolValue);
    case 'explicit':
      return book.explicit === Boolean(cond.boolValue);
    case 'dramatized':
      return book.dramatized === Boolean(cond.boolValue);
    case 'hasBookmarks':
      return book.hasBookmarks === Boolean(cond.boolValue);
    case 'hasReview':
      return book.hasReview === Boolean(cond.boolValue);
    default:
      return false;
  }
}

function compareNullableDesc(a: number | null, b: number | null): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return b - a;
}

function compareNullableAsc(a: number | null, b: number | null): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a - b;
}

function sortMatchedBooks(
  matched: SmartEvalBook[],
  sortBy: SmartCollectionSort,
  ratingPrior: RatingSortPrior
): SmartEvalBook[] {
  const sorted = [...matched];
  if (sortBy === 'random') {
    for (let i = sorted.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = sorted[i]!;
      sorted[i] = sorted[j]!;
      sorted[j] = tmp;
    }
    return sorted;
  }
  sorted.sort((a, b) => {
    switch (sortBy) {
      case 'recently_added':
        return (
          compareNullableDesc(a.createdAtMs, b.createdAtMs) ||
          a.titleLower.localeCompare(b.titleLower)
        );
      case 'title':
        return a.titleLower.localeCompare(b.titleLower);
      case 'author': {
        if (!a.authorLower && !b.authorLower) return a.titleLower.localeCompare(b.titleLower);
        if (!a.authorLower) return 1;
        if (!b.authorLower) return -1;
        return (
          a.authorLower.localeCompare(b.authorLower) || a.titleLower.localeCompare(b.titleLower)
        );
      }
      case 'duration_asc':
        return a.durationSec - b.durationSec || a.titleLower.localeCompare(b.titleLower);
      case 'duration_desc':
        return b.durationSec - a.durationSec || a.titleLower.localeCompare(b.titleLower);
      case 'published_desc':
        return (
          compareNullableDesc(a.publishedYear, b.publishedYear) ||
          a.titleLower.localeCompare(b.titleLower)
        );
      case 'published_asc':
        return (
          compareNullableAsc(a.publishedYear, b.publishedYear) ||
          a.titleLower.localeCompare(b.titleLower)
        );
      case 'rating_desc':
        return (
          compareBayesianRatings(
            a.rating,
            a.ratingCount,
            b.rating,
            b.ratingCount,
            'desc',
            ratingPrior
          ) || a.titleLower.localeCompare(b.titleLower)
        );
      case 'my_rating_desc':
        return (
          compareNullableDesc(a.myRating, b.myRating) || a.titleLower.localeCompare(b.titleLower)
        );
      case 'recently_played':
        return (
          compareNullableDesc(a.lastPlayedAtMs, b.lastPlayedAtMs) ||
          compareNullableDesc(a.createdAtMs, b.createdAtMs) ||
          a.titleLower.localeCompare(b.titleLower)
        );
      default:
        return 0;
    }
  });
  return sorted;
}

function resolveScopedLibraryIds(rules: SmartCollectionRules): Set<string> | null {
  if (rules.libraryIds && rules.libraryIds.length > 0) {
    return new Set(rules.libraryIds);
  }
  if (rules.libraryId) {
    return new Set([rules.libraryId]);
  }
  return null;
}

function compareSeriesCandidates(
  a: SmartEvalBook,
  b: SmartEvalBook,
  ratingPrior: RatingSortPrior
): number {
  return (
    compareNullableAsc(a.primarySeriesIndex, b.primarySeriesIndex) ||
    compareBayesianRatings(a.rating, a.ratingCount, b.rating, b.ratingCount, 'desc', ratingPrior) ||
    a.titleLower.localeCompare(b.titleLower)
  );
}

/**
 * Restricts series books to at most one eligible "next up" book per primary series:
 * - Standalone books (no primary series) pass through unchanged.
 * - Mainline integer books (k >= 1) are eligible iff unfinished AND every integer 1..(k-1)
 *   exists in the scoped dataset and is finished (blocking Book 2+ when Book 1 is missing,
 *   unread, or in progress).
 * - Decimal/prequel entries (e.g. 0.5, 1.5) are eligible iff unfinished AND every integer
 *   1..floor(idx) is finished, and are only selected if no mainline integer book is eligible.
 * - Unnumbered series entries are excluded since prerequisites cannot be verified.
 */
function filterNextInSeries(
  scoped: SmartEvalBook[],
  ratingPrior: RatingSortPrior
): SmartEvalBook[] {
  const result: SmartEvalBook[] = [];
  const bySeries = new Map<string, SmartEvalBook[]>();

  for (const book of scoped) {
    if (!book.primarySeriesLower) {
      result.push(book);
      continue;
    }
    let group = bySeries.get(book.primarySeriesLower);
    if (!group) {
      group = [];
      bySeries.set(book.primarySeriesLower, group);
    }
    group.push(book);
  }

  for (const group of bySeries.values()) {
    const finishedIntegers = new Set<number>();
    for (const book of group) {
      const idx = book.primarySeriesIndex;
      if (book.status === 'finished' && idx !== null && Number.isInteger(idx) && idx >= 1) {
        finishedIntegers.add(idx);
      }
    }

    const arePriorIntegersFinished = (upToExclusive: number): boolean => {
      for (let i = 1; i < upToExclusive; i += 1) {
        if (!finishedIntegers.has(i)) return false;
      }
      return true;
    };

    const mainlineCandidates: SmartEvalBook[] = [];
    const sideCandidates: SmartEvalBook[] = [];

    for (const book of group) {
      if (book.status === 'finished') continue;
      const idx = book.primarySeriesIndex;
      if (idx === null || idx < 0) continue;

      if (Number.isInteger(idx) && idx >= 1) {
        if (arePriorIntegersFinished(idx)) {
          mainlineCandidates.push(book);
        }
      } else if (arePriorIntegersFinished(Math.floor(idx) + 1)) {
        sideCandidates.push(book);
      }
    }

    if (mainlineCandidates.length > 0) {
      mainlineCandidates.sort((a, b) => compareSeriesCandidates(a, b, ratingPrior));
      result.push(mainlineCandidates[0]!);
    } else if (sideCandidates.length > 0) {
      sideCandidates.sort((a, b) => compareSeriesCandidates(a, b, ratingPrior));
      result.push(sideCandidates[0]!);
    }
  }

  return result;
}

export function evaluateSmartRulesOnDataset(
  dataset: SmartEvalBook[],
  rules: SmartCollectionRules,
  nowMs = Date.now()
): SmartEvalBook[] {
  const scopedLibraryIds = resolveScopedLibraryIds(rules);
  const scoped = scopedLibraryIds
    ? dataset.filter((b) => b.libraryId !== null && scopedLibraryIds.has(b.libraryId))
    : dataset;

  const ratingPrior = computeRatingSortPrior(scoped);
  const candidates =
    rules.seriesMode === 'next_in_series' ? filterNextInSeries(scoped, ratingPrior) : scoped;

  const matched = candidates.filter((book) => {
    if (rules.match === 'any') {
      return rules.conditions.some((cond) => evaluateCondition(book, cond, nowMs, ratingPrior));
    }
    return rules.conditions.every((cond) => evaluateCondition(book, cond, nowMs, ratingPrior));
  });

  const sorted = sortMatchedBooks(matched, rules.sortBy, ratingPrior);
  if (typeof rules.limit === 'number' && rules.limit > 0) {
    return sorted.slice(0, rules.limit);
  }
  return sorted;
}

export function evaluateSmartCollection(
  deps: AppDependencies,
  auth: AuthContext,
  rules: SmartCollectionRules,
  nowMs = Date.now()
): SmartEvalBook[] {
  const dataset = loadSmartEvalDataset(deps, auth);
  return evaluateSmartRulesOnDataset(dataset, rules, nowMs);
}

export function evaluateSmartCollectionsBatch(
  deps: AppDependencies,
  auth: AuthContext,
  items: Array<{ id: string; rules: SmartCollectionRules }>,
  nowMs = Date.now()
): Map<string, SmartEvalBook[]> {
  const result = new Map<string, SmartEvalBook[]>();
  if (items.length === 0) return result;
  const dataset = loadSmartEvalDataset(deps, auth);
  for (const item of items) {
    result.set(item.id, evaluateSmartRulesOnDataset(dataset, item.rules, nowMs));
  }
  return result;
}

export function getSmartCollectionFilterOptions(
  deps: AppDependencies,
  auth: AuthContext
): SmartCollectionOptions {
  const bookRows = deps.db
    .select({
      id: books.id,
      libraryId: books.libraryId,
      author: books.author,
      narrator: books.narrator,
      series: books.series,
      publisher: books.publisher,
      language: books.language,
      genresJson: books.genresJson,
      tagsJson: books.tagsJson,
      explicit: books.explicit,
      missingAt: books.missingAt,
    })
    .from(books)
    .where(and(isNull(books.trashedAt), isNull(books.missingAt)))
    .all();

  const accessibleBooks = bookRows.filter((b) => canAccessBook(auth, b));
  const accessibleIds = accessibleBooks.map((b) => b.id);

  const genreMap = new Map<string, string>();
  const tagMap = new Map<string, string>();
  const authorMap = new Map<string, string>();
  const narratorMap = new Map<string, string>();
  const seriesMap = new Map<string, string>();
  const publisherMap = new Map<string, string>();
  const languageMap = new Map<string, string>();

  const addValue = (map: Map<string, string>, raw: string | null | undefined) => {
    if (!raw) return;
    const trimmed = raw.trim();
    if (!trimmed) return;
    const key = trimmed.toLowerCase();
    if (!map.has(key)) map.set(key, trimmed);
  };

  for (const b of accessibleBooks) {
    for (const g of parseJsonStringArray(b.genresJson)) addValue(genreMap, g);
    for (const t of parseJsonStringArray(b.tagsJson)) addValue(tagMap, t);
    if (b.author) {
      for (const a of b.author.split(',')) addValue(authorMap, a);
    }
    if (b.narrator) {
      for (const n of b.narrator.split(',')) addValue(narratorMap, n);
    }
    addValue(seriesMap, b.series);
    addValue(publisherMap, b.publisher);
    addValue(languageMap, b.language);
  }

  if (accessibleIds.length > 0) {
    const aRows = deps.db
      .select({ name: authors.name })
      .from(bookAuthors)
      .innerJoin(authors, eq(bookAuthors.authorId, authors.id))
      .where(inArray(bookAuthors.bookId, accessibleIds))
      .all();
    for (const r of aRows) addValue(authorMap, r.name);

    const nRows = deps.db
      .select({ name: narrators.name })
      .from(bookNarrators)
      .innerJoin(narrators, eq(bookNarrators.narratorId, narrators.id))
      .where(inArray(bookNarrators.bookId, accessibleIds))
      .all();
    for (const r of nRows) addValue(narratorMap, r.name);

    const sRows = deps.db
      .select({ name: series.name })
      .from(bookSeries)
      .innerJoin(series, eq(bookSeries.seriesId, series.id))
      .where(inArray(bookSeries.bookId, accessibleIds))
      .all();
    for (const r of sRows) addValue(seriesMap, r.name);
  }

  const libRows = deps.db
    .select({ id: libraries.id, name: libraries.name })
    .from(libraries)
    .orderBy(asc(libraries.name))
    .all()
    .filter((lib) => canAccessLibrary(auth, lib.id));

  const sortedValues = (map: Map<string, string>) =>
    Array.from(map.values()).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));

  return {
    genres: sortedValues(genreMap),
    tags: sortedValues(tagMap),
    authors: sortedValues(authorMap),
    narrators: sortedValues(narratorMap),
    series: sortedValues(seriesMap),
    publishers: sortedValues(publisherMap),
    languages: sortedValues(languageMap),
    libraries: libRows,
  };
}
