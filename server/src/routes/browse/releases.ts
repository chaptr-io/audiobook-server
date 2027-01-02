import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { and, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { bookSeries, books, libraries, progress, series, trackedBooks } from '../../db/schema';
import { normalizeSeriesMatchKey } from '../../lib/audible';
import { computeWeakEtag, isNotModified } from '../../lib/etag';
import { queryInChunks } from '../../lib/sql-chunks';
import {
  buildAccessibleBooksConditions,
  canAccessTrackedSeries,
  getAccessScopeEtagKey,
} from '../../lib/permissions';
import { loadBookRelationsMap } from '../../services/relations';
import type { AppDependencies, HonoEnv } from '../../types';
import { serializeBookSummary } from '../../lib/serializers';
import {
  AudibleAuthorMissingBookSchema,
  AudibleSeriesMissingBookSchema,
  BookSummarySchema,
  TrackedBookSummarySchema,
} from '../schemas';
import {
  getUserProgressMap,
  loadUnmonitoredMissingKeySet,
  type NormalizedCachedAudibleMissingBook,
  parseCachedAudibleMissingBooks,
} from './shared';
import { serializeTrackedBook } from './tracked-books';

const MS_PER_DAY = 86_400_000;

function normalizeReleaseIsoDate(publishedDate: string | null | undefined): string | null {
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

function normalizeDedupText(value: string | null | undefined): string {
  return (value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const releaseWindowQuery = z.object({
  pastDays: z.enum(['30', '90', '180']).optional().default('30'),
  futureDays: z.enum(['30', '90', '180', 'all']).optional().default('90'),
  libraryId: z.string().uuid().optional(),
});

const ReleaseWindowSeriesItemSchema = z.object({
  seriesId: z.string(),
  seriesName: z.string(),
  libraryIds: z.array(z.string()),
  items: z.array(AudibleSeriesMissingBookSchema),
});

const ReleaseWindowAuthorItemSchema = z.object({
  authorId: z.string(),
  authorName: z.string(),
  libraryIds: z.array(z.string()),
  items: z.array(AudibleAuthorMissingBookSchema),
});

const ReleaseWindowResponseSchema = z.object({
  books: z.array(BookSummarySchema),
  seriesMissing: z.array(ReleaseWindowSeriesItemSchema),
  authorMissing: z.array(ReleaseWindowAuthorItemSchema),
  trackedBooks: z.array(TrackedBookSummarySchema).optional(),
  libraryNames: z.record(z.string(), z.string()),
});

const getReleaseWindowRoute = createRoute({
  method: 'get',
  path: '/releases/window',
  tags: ['Browse'],
  summary: 'Get owned, series-missing, and tracked-book releases within a date window',
  request: { query: releaseWindowQuery },
  responses: {
    200: {
      description: 'Windowed release entries',
      content: { 'application/json': { schema: ReleaseWindowResponseSchema } },
    },
    304: { description: 'Not Modified' },
  },
});

function parseAudibleMissingJson(raw: string | null): NormalizedCachedAudibleMissingBook[] {
  return parseCachedAudibleMissingBooks(raw) ?? [];
}

export function registerReleaseBrowseRoutes(router: OpenAPIHono<HonoEnv>, deps: AppDependencies) {
  router.openapi(getReleaseWindowRoute, (c) => {
    const auth = c.get('auth');
    const { pastDays: pastDaysRaw, futureDays: futureDaysRaw, libraryId } = c.req.valid('query');
    const pastDays = Number.parseInt(pastDaysRaw, 10);
    const futureDays = futureDaysRaw === 'all' ? 'all' : Number.parseInt(futureDaysRaw, 10);

    const scope = buildAccessibleBooksConditions(auth, libraryId);
    if (scope.impossible) {
      return c.json(
        { books: [], seriesMissing: [], authorMissing: [], trackedBooks: [], libraryNames: {} },
        200
      );
    }

    const todayIso = new Date().toISOString().slice(0, 10);
    const etagStamps = deps.db
      .select({
        booksCount: sql<number>`(select count(*) from ${books} where ${books.missingAt} is null)`,
        booksMaxUpdated: sql<string>`(select coalesce(max(${books.updatedAt}), '') from ${books})`,
        seriesCount: sql<number>`(select count(*) from ${series})`,
        seriesMaxUpdated: sql<string>`(select coalesce(max(${series.updatedAt}), '') from ${series})`,
        trackedCount: sql<number>`(select count(*) from ${trackedBooks})`,
        trackedMaxUpdated: sql<string>`(select coalesce(max(${trackedBooks.updatedAt}), '') from ${trackedBooks})`,
        progressCount: sql<number>`(select count(*) from ${progress} where ${progress.userId} = ${auth.userId})`,
        progressMaxUpdated: sql<string>`(select coalesce(max(${progress.serverUpdatedAt}), '') from ${progress} where ${progress.userId} = ${auth.userId})`,
        librariesCount: sql<number>`(select count(*) from ${libraries})`,
        librariesMaxUpdated: sql<string>`(select coalesce(max(${libraries.updatedAt}), '') from ${libraries})`,
        unmonitoredCount: sql<number>`(select count(*) from unmonitored_missing_books)`,
        unmonitoredMaxCreated: sql<string>`(select coalesce(max(created_at), '') from unmonitored_missing_books)`,
      })
      .from(sql`(select 1)`)
      .get();

    const etag = computeWeakEtag([
      'releases-window-v4',
      auth.userId,
      getAccessScopeEtagKey(auth),
      todayIso,
      libraryId ?? '',
      pastDays,
      futureDays,
      etagStamps?.booksCount ?? 0,
      etagStamps?.booksMaxUpdated ?? '',
      etagStamps?.seriesCount ?? 0,
      etagStamps?.seriesMaxUpdated ?? '',
      etagStamps?.trackedCount ?? 0,
      etagStamps?.trackedMaxUpdated ?? '',
      etagStamps?.progressCount ?? 0,
      etagStamps?.progressMaxUpdated ?? '',
      etagStamps?.librariesCount ?? 0,
      etagStamps?.librariesMaxUpdated ?? '',
      etagStamps?.unmonitoredCount ?? 0,
      etagStamps?.unmonitoredMaxCreated ?? '',
    ]);
    c.header('ETag', etag);
    c.header('Cache-Control', 'private, no-cache');
    if (isNotModified(c.req.header('if-none-match'), etag)) {
      return c.body(null, 304);
    }

    const todayMs = isoDateToUtcMs(todayIso);
    const isInWindow = (publishedDate: string | null | undefined): boolean => {
      const iso = normalizeReleaseIsoDate(publishedDate);
      if (!iso) return false;
      const daysFromToday = Math.round((isoDateToUtcMs(iso) - todayMs) / MS_PER_DAY);
      if (daysFromToday <= 0) {
        return daysFromToday >= -pastDays;
      }
      return futureDays === 'all' || daysFromToday <= futureDays;
    };

    // 1. Lightweight scan of accessible books for deduplication + identifying in-window owned books
    const bookRows = deps.db
      .select({
        id: books.id,
        asin: books.asin,
        title: books.title,
        author: books.author,
        publishedDate: books.publishedDate,
      })
      .from(books)
      .where(and(isNull(books.missingAt), ...scope.conditions))
      .all();

    const seenAsins = new Set<string>();
    const seenTitleAuthor = new Map<string, Set<string>>();
    const inWindowBookIds: string[] = [];

    for (const row of bookRows) {
      const normalizedAsin = row.asin?.trim().toUpperCase() || null;
      if (normalizedAsin) seenAsins.add(normalizedAsin);
      const titleAuthorKey = `${normalizeDedupText(row.title)}|${normalizeDedupText(row.author)}`;
      if (titleAuthorKey !== '|') {
        const set = seenTitleAuthor.get(titleAuthorKey);
        if (set) set.add(normalizedAsin ?? '');
        else seenTitleAuthor.set(titleAuthorKey, new Set([normalizedAsin ?? '']));
      }
      if (isInWindow(row.publishedDate)) {
        inWindowBookIds.push(row.id);
      }
    }

    const matchesOwnedByTitleAuthor = (
      titleAuthorKey: string,
      normalizedAsin: string | null
    ): boolean => {
      if (titleAuthorKey === '|') return false;
      const ownedAsinSet = seenTitleAuthor.get(titleAuthorKey);
      if (!ownedAsinSet) return false;
      if (!normalizedAsin) return true;
      // Only suppress by title+author when an owned book lacks a conflicting ASIN
      return ownedAsinSet.has('') || ownedAsinSet.has(normalizedAsin);
    };

    // Load full summaries only for in-window owned books
    let serializedBooks: ReturnType<typeof serializeBookSummary>[] = [];
    if (inWindowBookIds.length > 0) {
      const fullBooks = queryInChunks(inWindowBookIds, (chunk) =>
        deps.db.select().from(books).where(inArray(books.id, chunk)).all()
      );
      const relMap = loadBookRelationsMap(deps.db, inWindowBookIds);
      const progressMap = getUserProgressMap(deps, auth.userId, inWindowBookIds);
      serializedBooks = fullBooks.map((b) =>
        serializeBookSummary(b, progressMap.get(b.id), relMap.get(b.id), null, undefined, {
          omitDescription: true,
        })
      );
    }

    // 2. Series missing books in window
    const candidateSeries = deps.db
      .select({
        id: series.id,
        name: series.name,
        audibleMissingJson: series.audibleMissingJson,
        tracked: series.tracked,
        trackedLibraryId: series.trackedLibraryId,
      })
      .from(series)
      .where(and(isNotNull(series.audibleMissingJson), eq(series.ignoreMissingReleased, false)))
      .all();

    const seriesMissing: Array<{
      seriesId: string;
      seriesName: string;
      libraryIds: string[];
      items: NormalizedCachedAudibleMissingBook[];
    }> = [];

    if (candidateSeries.length > 0) {
      const candidateSeriesIds = candidateSeries.map((s) => s.id);
      const accessibleSeriesRows = queryInChunks(candidateSeriesIds, (chunk) =>
        deps.db
          .selectDistinct({ seriesId: bookSeries.seriesId, libraryId: books.libraryId })
          .from(bookSeries)
          .innerJoin(
            books,
            and(eq(bookSeries.bookId, books.id), isNull(books.missingAt), ...scope.conditions)
          )
          .where(inArray(bookSeries.seriesId, chunk))
          .all()
      );
      const seriesLibraryIdsMap = new Map<string, string[]>();
      for (const r of accessibleSeriesRows) {
        const list = seriesLibraryIdsMap.get(r.seriesId);
        if (list) {
          if (r.libraryId && !list.includes(r.libraryId)) list.push(r.libraryId);
        } else {
          seriesLibraryIdsMap.set(r.seriesId, r.libraryId ? [r.libraryId] : []);
        }
      }

      const unmonitoredKeys = loadUnmonitoredMissingKeySet(deps.db);
      for (const s of candidateSeries) {
        let libIds = seriesLibraryIdsMap.get(s.id);
        if (!libIds) {
          if (!s.tracked || !canAccessTrackedSeries(auth, s.trackedLibraryId, libraryId)) {
            continue;
          }
          libIds = s.trackedLibraryId ? [s.trackedLibraryId] : [];
        }
        const parsed = parseAudibleMissingJson(s.audibleMissingJson);
        if (parsed.length === 0) continue;

        const matching: NormalizedCachedAudibleMissingBook[] = [];
        for (const item of parsed) {
          if (!isInWindow(item.publishedDate)) continue;
          const normalizedAsin = item.asin?.trim().toUpperCase() || null;
          if (normalizedAsin && seenAsins.has(normalizedAsin)) continue;
          if (
            normalizedAsin &&
            (unmonitoredKeys.has(`asin:${normalizedAsin}`) ||
              unmonitoredKeys.has(`asin:${item.asin}`))
          ) {
            continue;
          }
          const authorLabel = item.authors?.join(', ') ?? null;
          const titleAuthorKey = `${normalizeDedupText(item.title)}|${normalizeDedupText(authorLabel)}`;
          if (matchesOwnedByTitleAuthor(titleAuthorKey, normalizedAsin)) continue;
          matching.push(item);
        }

        if (matching.length > 0) {
          seriesMissing.push({
            seriesId: s.id,
            seriesName: s.name,
            libraryIds: libIds,
            items: matching,
          });
        }
      }
    }

    // 3. Tracked standalone & single series books in window
    const allTrackedRows = deps.db.select().from(trackedBooks).all();
    const inWindowTrackedBooks: Array<ReturnType<typeof serializeTrackedBook>> = [];
    if (allTrackedRows.length > 0) {
      const seriesRows = deps.db
        .select({ id: series.id, nameLower: series.nameLower })
        .from(series)
        .all();
      const seriesIdByLower = new Map<string, string>();
      for (const s of seriesRows) {
        seriesIdByLower.set(s.nameLower, s.id);
      }
      for (const s of seriesRows) {
        const matchKey = normalizeSeriesMatchKey(s.nameLower);
        if (matchKey && !seriesIdByLower.has(matchKey)) {
          seriesIdByLower.set(matchKey, s.id);
        }
      }
      for (const row of allTrackedRows) {
        if (!canAccessTrackedSeries(auth, row.libraryId, libraryId)) continue;
        if (!isInWindow(row.publishedDate)) continue;
        const normalizedAsin = row.asin?.trim().toUpperCase() || null;
        if (normalizedAsin && seenAsins.has(normalizedAsin)) continue;
        const serialized = serializeTrackedBook(row, seriesIdByLower, todayIso);
        const authorLabel = serialized.authors.join(', ') || null;
        const titleAuthorKey = `${normalizeDedupText(serialized.title)}|${normalizeDedupText(authorLabel)}`;
        if (matchesOwnedByTitleAuthor(titleAuthorKey, normalizedAsin)) continue;
        inWindowTrackedBooks.push(serialized);
      }
    }

    const referencedLibraryIds = new Set<string>();
    for (const b of serializedBooks) {
      if (b.libraryId) referencedLibraryIds.add(b.libraryId);
    }
    for (const s of seriesMissing) {
      for (const id of s.libraryIds) referencedLibraryIds.add(id);
    }
    for (const t of inWindowTrackedBooks) {
      if (t.libraryId) referencedLibraryIds.add(t.libraryId);
    }

    const libraryNames: Record<string, string> = {};
    if (referencedLibraryIds.size > 0) {
      const libRows = deps.db
        .select({ id: libraries.id, name: libraries.name })
        .from(libraries)
        .where(inArray(libraries.id, [...referencedLibraryIds]))
        .all();
      for (const row of libRows) {
        libraryNames[row.id] = row.name;
      }
    }

    return c.json(
      {
        books: serializedBooks,
        seriesMissing,
        authorMissing: [],
        trackedBooks: inWindowTrackedBooks,
        libraryNames,
      },
      200
    );
  });
}
