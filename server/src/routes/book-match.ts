import { existsSync } from 'node:fs';
import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { bookEbooks, books, progress, tracks, userHardcoverBooks } from '../db/schema';
import {
  getAudioIdentifyResolvedConfig,
  getAutoMatchSettings,
  getGoogleBooksApiKey,
} from '../lib/app-settings';
import {
  createInteractiveMatchScorer,
  formatMetadataProviderLabel,
  runExternalProviderFallbackCascade,
} from '../lib/auto-match-fallback';
import {
  type AudibleBookMatch,
  cleanString,
  combineTitleWithSeriesSearchPhrase,
  fetchAudibleBookReviews,
  fetchAudibleCoverImage,
  type FetchLike,
  fetchRemoteImage,
  searchAudibleBooksWithMeta,
} from '../lib/audible';
import {
  buildSuggestedSearchQueries,
  extractLocalSequenceInfo,
  type QuickMatchBookInput,
} from '../lib/audible-match';
import { runAutoMatchForBook, searchAudibleAcrossRegions } from '../lib/auto-match';
import { type HardcoverClient, scoreBookMatch } from '../lib/hardcover';
import { getSharedHardcoverClient } from '../lib/hardcover-pool';
import { normalizeMatchSourceUrl } from '../lib/match-status';
import {
  getMatchKey,
  type ProviderSearchRequestTrace,
  resolveAutoMatchProvidersForMedia,
  searchExternalMetadataProvider,
} from '../lib/metadata-providers';
import {
  filterTranslatorAuthors,
  normalizeAuthorNames,
  normalizeStringList,
  parsePublishedDateString,
  parseStringListJson,
  serializeStringListJson,
} from '../lib/metadata-utils';
import { canAccessBook } from '../lib/permissions';
import { isRealPathInsideAnyRoot, resolvePathInsideRoot } from '../lib/path-safety';
import { serializeBookSummary } from '../lib/serializers';
import { resolveSidecarMetadataPath } from '../lib/sidecar';
import { safeClientError } from '../lib/error-response';
import { requireAdmin } from '../middleware/auth';
import { activateBookCoverFromBytes } from '../services/book-cover-service';
import { recordBookDiff } from '../services/book-history';
import { getNonPrimaryVersionIds } from '../services/book-versions';
import { getUserHardcoverToken } from '../services/hardcover-sync';
import {
  getBookRootDir,
  loadLibraryFolderRootMap,
  resolveTrackRootDirFromMap,
} from '../services/libraries';
import { evaluateBooksOrganizationStatus } from '../services/organizer';
import {
  cleanupOrphanedEntities,
  loadBookRelationsMap,
  reconcileBookSeriesAudibleMissing,
  type SeriesEntryInput,
  splitNames,
  syncBookRelations,
} from '../services/relations';
import type { AppDependencies, HonoEnv } from '../types';
import { syncBookSidecars } from '../services/sidecar-sync';
import {
  AudibleBookMatchSchema,
  AudibleMatchConfidenceSchema,
  AudibleRegionSchema,
  AudibleSearchInfoSchema,
  BatchJobSchema,
  BookSummarySchema,
  EmbedJobSchema,
  ErrorSchema,
  nullableRef,
  MetadataProviderSchema,
  QuickMatchProviderSchema,
  SuggestedAudibleQuerySchema,
  UpdateBookMetadataSchema,
} from './schemas';

export const ApplyAudibleMatchSchema = UpdateBookMetadataSchema.extend({
  coverUrl: z.string().url().max(2000).nullable().optional(),
  embedAudio: z.boolean().optional().default(false),
  excludeTranslators: z.boolean().optional(),
  source: MetadataProviderSchema.optional().default('audible'),
  sourceUrl: z.string().url().max(2000).nullable().optional(),
  rating: z.number().min(0).max(5).nullable().optional(),
  ratingCount: z.number().int().nonnegative().nullable().optional(),
}).openapi('ApplyAudibleMatchRequest');

const audibleSearchRoute = createRoute({
  method: 'get',
  path: '/audible/search',
  tags: ['Books'],
  summary: 'Search Audible & Audnexus for audiobook metadata matches (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    query: z.object({
      title: z.string().trim().optional(),
      author: z.string().trim().optional(),
      narrator: z.string().trim().optional(),
      publisher: z.string().trim().optional(),
      series: z.string().trim().optional(),
      seriesIndex: z.string().trim().optional(),
      asin: z.string().trim().optional(),
      region: AudibleRegionSchema.optional().default('us'),
    }),
  },
  responses: {
    200: {
      description: 'Audible match candidates',
      content: {
        'application/json': {
          schema: z.object({
            items: z.array(AudibleBookMatchSchema),
            searchInfo: AudibleSearchInfoSchema.optional(),
          }),
        },
      },
    },
    400: {
      description: 'Provide at least a title, author, or ASIN',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    502: {
      description: 'Upstream Audible search failed',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const bookAudibleSearchRoute = createRoute({
  method: 'get',
  path: '/{id}/audible/search',
  tags: ['Books'],
  summary:
    'Book-aware Audible & Audnexus search with filename/folder cues, fallbacks, and unified confidence scoring (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      id: z.string().uuid(),
    }),
    query: z.object({
      title: z.string().trim().optional(),
      author: z.string().trim().optional(),
      narrator: z.string().trim().optional(),
      publisher: z.string().trim().optional(),
      series: z.string().trim().optional(),
      seriesIndex: z.string().trim().optional(),
      asin: z.string().trim().optional(),
      isbn: z.string().trim().optional(),
      region: AudibleRegionSchema.optional().default('us'),
      provider: QuickMatchProviderSchema.optional().default('auto'),
      mediaType: z.enum(['audiobook', 'ebook']).optional(),
      mode: z.enum(['auto', 'manual']).optional().default('auto'),
    }),
  },
  responses: {
    200: {
      description: 'Scored Audible match candidates and suggested search queries',
      content: {
        'application/json': {
          schema: z.object({
            items: z.array(AudibleBookMatchSchema),
            confidences: z.record(z.string(), AudibleMatchConfidenceSchema),
            suggestedQueries: z.array(SuggestedAudibleQuerySchema),
            searchInfo: AudibleSearchInfoSchema,
          }),
        },
      },
    },
    400: {
      description: 'Provide at least a title, author, or ASIN for manual search',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Book not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    502: {
      description: 'Upstream metadata provider failed',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const applyAudibleMatchRoute = createRoute({
  method: 'post',
  path: '/{id}/audible/apply',
  tags: ['Books'],
  summary:
    'Apply selected Audible metadata fields (and optional cover/sidecar/embed) to a book (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      id: z.string().uuid(),
    }),
    body: {
      content: { 'application/json': { schema: ApplyAudibleMatchSchema } },
      required: true,
    },
  },
  responses: {
    200: {
      description: 'Applied Audible metadata',
      content: {
        'application/json': {
          schema: z.object({
            book: BookSummarySchema,
            sidecarWritten: z.boolean(),
            coverUpdated: z.boolean(),
            coverError: z.string().nullable(),
            embedJob: nullableRef(EmbedJobSchema),
          }),
        },
      },
    },
    400: {
      description: 'Invalid request',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Book not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'Conflict with active library scan or file job',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const BookReviewsResponseSchema = z
  .object({
    source: z.string().nullable(),
    availableProviders: z.array(z.enum(['audible', 'hardcover'])),
    region: AudibleRegionSchema,
    sourceUrl: z.string().nullable(),
    overallRating: z.number().nullable(),
    performanceRating: z.number().nullable(),
    storyRating: z.number().nullable(),
    ratingCount: z.number().int().nullable(),
    starCounts: z
      .object({
        1: z.number().int().nonnegative(),
        2: z.number().int().nonnegative(),
        3: z.number().int().nonnegative(),
        4: z.number().int().nonnegative(),
        5: z.number().int().nonnegative(),
      })
      .nullable(),
    page: z.number().int().min(1),
    hasMore: z.boolean(),
    reviews: z.array(
      z.object({
        id: z.string(),
        title: z.string().nullable(),
        body: z.string(),
        authorName: z.string(),
        submissionDate: z.string().nullable(),
        overallRating: z.number().nullable(),
        performanceRating: z.number().nullable(),
        storyRating: z.number().nullable(),
        helpfulCount: z.number().int().nullable(),
      })
    ),
  })
  .openapi('BookReviewsResponse');

const getBookReviewsRoute = createRoute({
  method: 'get',
  path: '/{id}/reviews',
  tags: ['Books'],
  summary: 'Fetch customer reviews and rating breakdown for a book from Audible',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({ id: z.string().uuid() }),
    query: z.object({
      region: AudibleRegionSchema.optional().default('us'),
      page: z.coerce.number().int().min(1).max(100).optional().default(1),
      sort: z.enum(['helpful', 'recent']).optional().default('helpful'),
      provider: z.enum(['audible', 'hardcover']).optional(),
      star: z.coerce.number().int().min(1).max(5).optional(),
    }),
  },
  responses: {
    200: {
      description: 'Customer reviews and rating breakdown',
      content: { 'application/json': { schema: BookReviewsResponseSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    404: {
      description: 'Book not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const REVIEWS_CACHE_TTL_MS = 15 * 60 * 1000;
const REVIEWS_CACHE_MAX_ENTRIES = 100;
const HARDCOVER_ID_CACHE_TTL_MS = 15 * 60 * 1000;
const HARDCOVER_ID_CACHE_MAX_ENTRIES = 200;
const HARDCOVER_REVIEW_MIN_MATCH_SCORE = 0.65;
const reviewsCache = new Map<
  string,
  { expiresAt: number; data: Omit<z.infer<typeof BookReviewsResponseSchema>, 'availableProviders'> }
>();
const hardcoverBookIdCache = new Map<
  string,
  { expiresAt: number; hardcoverBookId: number | null }
>();
function getSharedHardcoverReviewClient(token: string, fetchFn: FetchLike): HardcoverClient {
  return getSharedHardcoverClient(token, fetchFn);
}

const clearBookMatchRoute = createRoute({
  method: 'delete',
  path: '/{id}/match',
  tags: ['Books'],
  summary: 'Clear match tracking status for a book (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      id: z.string().uuid(),
    }),
    query: z.object({
      writeSidecar: z.enum(['true', 'false']).optional().default('true'),
    }),
  },
  responses: {
    200: {
      description: 'Cleared book match status',
      content: {
        'application/json': {
          schema: z.object({
            book: BookSummarySchema,
            sidecarWritten: z.boolean(),
          }),
        },
      },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Book not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const markBookManualMatchRoute = createRoute({
  method: 'post',
  path: '/{id}/match/manual',
  tags: ['Books'],
  summary: 'Mark a book as manually verified without an external metadata provider (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      id: z.string().uuid(),
    }),
    query: z.object({
      writeSidecar: z.enum(['true', 'false']).optional().default('true'),
    }),
  },
  responses: {
    200: {
      description: 'Marked book as manually verified',
      content: {
        'application/json': {
          schema: z.object({
            book: BookSummarySchema,
            sidecarWritten: z.boolean(),
          }),
        },
      },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Book not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

export function registerBookMatchRoutes(router: OpenAPIHono<HonoEnv>, deps: AppDependencies) {
  router.use('/audible/*', requireAdmin);

  router.openapi(audibleSearchRoute, async (c) => {
    const query = c.req.valid('query');
    if (
      !query.title &&
      !query.author &&
      !query.narrator &&
      !query.publisher &&
      !query.series &&
      !query.asin
    ) {
      return c.json(
        {
          error:
            'Provide at least a title, author, narrator, publisher, series, or ASIN to search Audible',
        },
        400
      );
    }

    let res: Awaited<ReturnType<typeof searchAudibleBooksWithMeta>>;
    try {
      res = await searchAudibleBooksWithMeta(
        {
          title: query.title,
          author: query.author,
          narrator: query.narrator,
          publisher: query.publisher,
          series: query.series,
          seriesIndex: query.seriesIndex,
          asin: query.asin,
          region: query.region,
        },
        deps.fetchFn ?? fetch,
        c.req.raw.signal
      );
    } catch (err) {
      return c.json(
        {
          error: safeClientError(err, 'Audible search failed', {
            logContext: 'audible-catalog-search',
            nodeEnv: deps.config.NODE_ENV,
          }),
        },
        502
      );
    }

    const items = res.items;

    return c.json(
      {
        items,
        searchInfo: {
          appliedTitle: res.info.appliedTitle,
          appliedAuthor: res.info.appliedAuthor,
          mode: res.info.mode,
          fallbackUsed: res.info.fallbackUsed,
          note: res.info.note,
          attempts: res.info.attempts,
          requests: res.info.requests ?? [],
        },
      },
      200
    );
  });

  router.use('/:id/match', requireAdmin);
  router.use('/:id/match/*', requireAdmin);

  router.openapi(clearBookMatchRoute, async (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');
    const { writeSidecar } = c.req.valid('query');

    const existing = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!existing) {
      return c.json({ error: 'Book not found' }, 404);
    }

    const nowIso = new Date().toISOString();
    deps.db
      .update(books)
      .set({
        matchedSource: null,
        matchedSourceUrl: null,
        matchedMethod: null,
        matchedAt: null,
        metadataUpdatedAt: nowIso,
        updatedAt: nowIso,
      })
      .where(eq(books.id, id))
      .run();

    const updatedBook = deps.db.select().from(books).where(eq(books.id, id)).get()!;
    recordBookDiff(deps.db, {
      before: existing,
      after: updatedBook,
      action: 'edit',
      source: 'manual',
      summary: 'Cleared metadata match',
      actor: { userId: auth.userId, username: auth.username },
    });
    const updatedRel = loadBookRelationsMap(deps.db, [id]).get(id);

    let sidecarWritten = false;
    if (writeSidecar === 'true') {
      const bookRootDir = getBookRootDir(deps.db, deps.config, existing);
      const sidecarPath = resolveSidecarMetadataPath(bookRootDir, existing.relativePath);
      if (sidecarPath && existsSync(sidecarPath)) {
        sidecarWritten = (await syncBookSidecars(deps, [id])) > 0;
      }
    }

    const userProgress = deps.db
      .select()
      .from(progress)
      .where(and(eq(progress.userId, auth.userId), eq(progress.bookId, id)))
      .get();

    deps.events.emitLibraryUpdated('book_updated', id);

    const orgStatusMap = evaluateBooksOrganizationStatus(
      deps.db,
      [updatedBook],
      updatedRel ? new Map([[updatedBook.id, updatedRel]]) : undefined
    );

    return c.json(
      {
        book: serializeBookSummary(
          updatedBook,
          userProgress,
          updatedRel,
          orgStatusMap.get(updatedBook.id) ?? null
        ),
        sidecarWritten,
      },
      200
    );
  });

  router.openapi(markBookManualMatchRoute, async (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');
    const { writeSidecar } = c.req.valid('query');

    const existing = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!existing) {
      return c.json({ error: 'Book not found' }, 404);
    }

    const nowIso = new Date().toISOString();
    deps.db
      .update(books)
      .set({
        matchedSource: 'manual',
        matchedSourceUrl: null,
        matchedMethod: 'manual',
        matchedAt: nowIso,
        metadataUpdatedAt: nowIso,
        updatedAt: nowIso,
      })
      .where(eq(books.id, id))
      .run();

    const updatedBook = deps.db.select().from(books).where(eq(books.id, id)).get()!;
    recordBookDiff(deps.db, {
      before: existing,
      after: updatedBook,
      action: 'edit',
      source: 'manual',
      summary: 'Marked book as manually verified',
      actor: { userId: auth.userId, username: auth.username },
    });
    const updatedRel = loadBookRelationsMap(deps.db, [id]).get(id);

    let sidecarWritten = false;
    if (writeSidecar === 'true') {
      sidecarWritten = (await syncBookSidecars(deps, [id])) > 0;
    }

    const userProgress = deps.db
      .select()
      .from(progress)
      .where(and(eq(progress.userId, auth.userId), eq(progress.bookId, id)))
      .get();

    deps.events.emitLibraryUpdated('book_updated', id);

    const orgStatusMap = evaluateBooksOrganizationStatus(
      deps.db,
      [updatedBook],
      updatedRel ? new Map([[updatedBook.id, updatedRel]]) : undefined
    );

    return c.json(
      {
        book: serializeBookSummary(
          updatedBook,
          userProgress,
          updatedRel,
          orgStatusMap.get(updatedBook.id) ?? null
        ),
        sidecarWritten,
      },
      200
    );
  });

  router.use('/:id/audible/*', requireAdmin);

  router.openapi(bookAudibleSearchRoute, async (c) => {
    const { id } = c.req.valid('param');
    const query = c.req.valid('query');

    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book) {
      return c.json({ error: 'Book not found' }, 404);
    }

    const existingRel = loadBookRelationsMap(deps.db, [id]).get(id);
    const existingAuthors =
      existingRel && existingRel.authors.length > 0
        ? existingRel.authors.map((a) => a.name)
        : splitNames(book.author);
    const existingNarrators =
      existingRel && existingRel.narrators.length > 0
        ? existingRel.narrators.map((n) => n.name)
        : splitNames(book.narrator);
    const existingSeries =
      existingRel && existingRel.seriesList.length > 0
        ? existingRel.seriesList.map((s) => ({ name: s.name, sequence: s.sequence }))
        : book.series
          ? [{ name: book.series, sequence: book.seriesIndex }]
          : [];

    const bookTracks = deps.db
      .select({ filename: tracks.filename })
      .from(tracks)
      .where(and(eq(tracks.bookId, id), isNull(tracks.missingAt)))
      .orderBy(asc(tracks.trackIndex))
      .all();
    const trackFilenames = bookTracks.map((t) => t.filename);
    const hasEbook =
      !query.mediaType && bookTracks.length === 0
        ? Boolean(
            deps.db
              .select({ bookId: bookEbooks.bookId })
              .from(bookEbooks)
              .where(eq(bookEbooks.bookId, id))
              .get()
          )
        : false;
    const isEbookOnly = query.mediaType
      ? query.mediaType === 'ebook'
      : bookTracks.length === 0 && hasEbook;

    const matchInput: QuickMatchBookInput = {
      title: book.title,
      subtitle: book.subtitle,
      author: book.author,
      authors: existingAuthors,
      narrator: isEbookOnly ? null : book.narrator,
      narrators: isEbookOnly ? [] : existingNarrators,
      language: book.language,
      series: book.series,
      seriesIndex: book.seriesIndex,
      seriesList: existingSeries,
      publishedYear: book.publishedYear,
      durationSec: isEbookOnly ? null : book.durationSec,
      dramatized: book.dramatized,
      asin: book.asin,
      relativePath: book.relativePath,
      primaryTrackFilename: trackFilenames[0] ?? null,
      trackFilenames,
    };

    const manualNarrators =
      query.mode === 'manual' && query.narrator
        ? query.narrator
            .split(/[,;]+/)
            .map((n) => n.trim())
            .filter(Boolean)
        : [];
    const scoreInput: QuickMatchBookInput =
      manualNarrators.length > 0
        ? {
            ...matchInput,
            narrator: manualNarrators.join(', '),
            narrators: manualNarrators,
            explicitNarrator: true,
          }
        : matchInput;

    const suggestedQueries = buildSuggestedSearchQueries(matchInput);
    const fetchFn = deps.fetchFn ?? fetch;

    const autoMatchSettings = getAutoMatchSettings(deps.db);

    const interactiveScorer = createInteractiveMatchScorer({
      scoreInput,
      sortMode: 'confidence_then_score',
      confidenceKey: (item) => getMatchKey(item),
    });
    const scoreAndSort = (candidates: AudibleBookMatch[]) =>
      interactiveScorer.rankAndFormat(candidates);

    const bookHasSequence = extractLocalSequenceInfo(matchInput) !== null;

    const confidentThreshold = autoMatchSettings.confidentMatchThreshold;

    const isConfidentTopMatch = (rankedRes: ReturnType<typeof scoreAndSort>): boolean => {
      const top = rankedRes.items[0];
      if (!top) return false;
      const scored = interactiveScorer.getScore(top);
      if (scored.disqualified || scored.sequenceStatus === 'conflict') return false;
      if (bookHasSequence) {
        return (
          scored.confidencePercent >= Math.max(40, confidentThreshold - 5) &&
          scored.sequenceStatus === 'match'
        );
      }
      return scored.confidencePercent >= confidentThreshold;
    };

    const runAutoFallbackProviders = async (
      fallbackTitle: string | undefined,
      fallbackAuthor: string | undefined,
      fallbackIsbn: string | undefined,
      baseAttempts: number,
      initialItems: AudibleBookMatch[] = [],
      initialRequests: ProviderSearchRequestTrace[] = [],
      asPrimaryEbook = false
    ) => {
      const hardcoverToken =
        getUserHardcoverToken(deps.db, deps.config, c.get('auth').userId) ?? undefined;
      const googleBooksApiKey = getGoogleBooksApiKey(deps.db, deps.config).apiKey ?? undefined;
      const autoSettings = getAutoMatchSettings(deps.db);
      const formatProviderLabel = (p: string | undefined): string | null =>
        formatMetadataProviderLabel(p, { itunesLabel: 'Apple Books' });

      const cascade = await runExternalProviderFallbackCascade({
        autoSettings,
        isEbookOnly,
        title: fallbackTitle,
        author: fallbackAuthor,
        durationSec: isEbookOnly ? null : book.durationSec,
        isbn: fallbackIsbn,
        asin: query.asin || (book.asin ?? undefined),
        region: query.region,
        limit: 12,
        fetchFn,
        signal: c.req.raw.signal,
        googleBooksApiKey,
        hardcoverToken,
        baseAttempts,
        initialItems,
        requests: initialRequests,
        isConfident: (extItems) => isConfidentTopMatch(scoreAndSort(extItems)),
      });
      if (!cascade) {
        return null;
      }

      const { pooled, attempts, winningProvider } = cascade;
      const winningProviderLabel = winningProvider
        ? (formatProviderLabel(winningProvider) ?? winningProvider)
        : null;
      const ranked = scoreAndSort(pooled);
      const topSource = ranked.items[0]?.source;
      const topSourceLabel = formatProviderLabel(topSource) ?? winningProviderLabel;

      return {
        items: ranked.items,
        confidences: ranked.confidences,
        suggestedQueries,
        searchInfo: {
          appliedTitle: fallbackTitle ?? '',
          appliedAuthor: fallbackAuthor ?? '',
          mode: 'title' as const,
          fallbackUsed: !asPrimaryEbook,
          note: asPrimaryEbook
            ? null
            : topSourceLabel
              ? `No confident Audible match; showing best matches including ${topSourceLabel}`
              : 'Searched fallback providers',
          attempts,
          requests: initialRequests,
        },
      };
    };

    const requestSignal = c.req.raw.signal;
    const combineTitleWithSeries = (baseTitle?: string): string | undefined =>
      combineTitleWithSeriesSearchPhrase(baseTitle, query.series, query.seriesIndex) || undefined;

    // Manual mode with an explicit non-Audible provider: honor exact user inputs directly
    if (query.mode === 'manual' && query.provider !== 'audible' && query.provider !== 'auto') {
      const effectiveTitle = combineTitleWithSeries(query.title);
      const effectiveAuthor = query.author;
      const effectiveIsbn = query.isbn;
      const effectiveAsin = query.asin;

      if (!effectiveTitle && !effectiveAuthor && !effectiveIsbn && !effectiveAsin) {
        return c.json({ error: 'Provide at least a title, author, ISBN, or ASIN to search' }, 400);
      }

      let rawItems: AudibleBookMatch[];
      const providerRequests: ProviderSearchRequestTrace[] = [];
      const googleBooksApiKey = getGoogleBooksApiKey(deps.db, deps.config).apiKey ?? undefined;
      const hardcoverToken =
        getUserHardcoverToken(deps.db, deps.config, c.get('auth').userId) ?? undefined;
      try {
        rawItems = await searchExternalMetadataProvider(query.provider, {
          title: effectiveTitle,
          author: effectiveAuthor,
          isbn: effectiveIsbn,
          asin: effectiveAsin,
          region: query.region,
          limit: 12,
          fetchFn,
          durationSec: isEbookOnly ? null : book.durationSec,
          signal: requestSignal,
          googleBooksApiKey,
          hardcoverToken,
          preferEbookEdition: isEbookOnly,
          onRequest: (trace) => providerRequests.push(trace),
        });
        if (rawItems.length === 0 && effectiveIsbn && effectiveTitle && !requestSignal.aborted) {
          rawItems = await searchExternalMetadataProvider(query.provider, {
            title: effectiveTitle,
            author: effectiveAuthor,
            durationSec: isEbookOnly ? null : book.durationSec,
            region: query.region,
            limit: 12,
            fetchFn,
            signal: requestSignal,
            googleBooksApiKey,
            hardcoverToken,
            preferEbookEdition: isEbookOnly,
            onRequest: (trace) => providerRequests.push(trace),
          });
        }
      } catch (err) {
        return c.json(
          {
            error: safeClientError(err, 'External metadata search failed', {
              logContext: 'book-metadata-search',
              nodeEnv: deps.config.NODE_ENV,
            }),
          },
          502
        );
      }
      const ranked = scoreAndSort(rawItems);
      return c.json(
        {
          items: ranked.items,
          confidences: ranked.confidences,
          suggestedQueries,
          searchInfo: {
            appliedTitle: effectiveTitle ?? '',
            appliedAuthor: effectiveAuthor ?? '',
            mode: 'title' as const,
            fallbackUsed: false,
            note: null,
            attempts: Math.max(1, providerRequests.length),
            requests: providerRequests,
          },
        },
        200
      );
    }

    // Manual mode: honor explicit user inputs with query hygiene & fallback cascade
    if (query.mode === 'manual') {
      const hasIsbnOnlyAuto =
        query.provider === 'auto' &&
        !query.title &&
        !query.author &&
        !query.narrator &&
        !query.publisher &&
        !query.series &&
        !query.asin &&
        Boolean(query.isbn);
      if (
        !query.title &&
        !query.author &&
        !query.narrator &&
        !query.publisher &&
        !query.series &&
        !query.asin &&
        !hasIsbnOnlyAuto
      ) {
        return c.json(
          {
            error:
              'Provide at least a title, author, narrator, publisher, series, or ASIN to search Audible',
          },
          400
        );
      }
      if (hasIsbnOnlyAuto) {
        const isbnRequests: ProviderSearchRequestTrace[] = [];
        const fallbackRes = await runAutoFallbackProviders(
          undefined,
          undefined,
          query.isbn,
          0,
          [],
          isbnRequests,
          isEbookOnly
        );
        if (fallbackRes) {
          return c.json(fallbackRes, 200);
        }
        return c.json(
          {
            items: [],
            confidences: {},
            suggestedQueries,
            searchInfo: {
              appliedTitle: query.isbn ?? '',
              appliedAuthor: '',
              mode: 'title' as const,
              fallbackUsed: !isEbookOnly,
              note: 'No ISBN matches found across fallback providers',
              attempts: Math.max(1, isbnRequests.length),
              requests: isbnRequests,
            },
          },
          200
        );
      }
      if (query.provider === 'auto') {
        const hardcoverToken =
          getUserHardcoverToken(deps.db, deps.config, c.get('auth').userId) ?? undefined;
        const configuredProviders = resolveAutoMatchProvidersForMedia(
          autoMatchSettings,
          Boolean(hardcoverToken),
          isEbookOnly ? 'ebook' : 'audiobook'
        );
        if (!configuredProviders.includes('audible')) {
          const extRequests: ProviderSearchRequestTrace[] = [];
          const manualTitle = combineTitleWithSeries(query.title);
          const extRes = await runAutoFallbackProviders(
            manualTitle,
            query.author,
            query.isbn || undefined,
            0,
            [],
            extRequests,
            isEbookOnly
          );
          if (extRes) {
            return c.json(extRes, 200);
          }
          return c.json(
            {
              items: [],
              confidences: {},
              suggestedQueries,
              searchInfo: {
                appliedTitle: manualTitle ?? query.isbn ?? '',
                appliedAuthor: query.author ?? '',
                mode: 'title' as const,
                fallbackUsed: false,
                note: null,
                attempts: Math.max(1, extRequests.length),
                requests: extRequests,
              },
            },
            200
          );
        }
      }
      let res: Awaited<ReturnType<typeof searchAudibleAcrossRegions>>;
      try {
        res = await searchAudibleAcrossRegions({
          title: query.title,
          author: query.author,
          narrator: query.narrator,
          publisher: query.publisher,
          series: query.series,
          seriesIndex: query.seriesIndex,
          asin: query.asin,
          primaryRegion: query.region,
          language: book.language,
          numResults: 10,
          scoreBookInput: scoreInput,
          confidentThreshold,
          allowRegionFallback: query.provider === 'auto',
          enrichWithAudnexus: autoMatchSettings.enrichAudibleWithAudnexus,
          fetchFn,
          signal: requestSignal,
        });
      } catch (err) {
        const safeMsg = safeClientError(err, 'Audible search failed', {
          logContext: 'book-audible-search',
          nodeEnv: deps.config.NODE_ENV,
        });
        if (query.provider === 'auto') {
          res = {
            items: [],
            info: {
              originalTitle: query.title ?? '',
              originalAuthor: query.author ?? '',
              appliedTitle: query.title ?? '',
              appliedAuthor: query.author ?? '',
              mode: 'title' as const,
              fallbackUsed: true,
              reason: 'raw_fallback' as const,
              note: safeMsg,
              attempts: 0,
              requests: [],
            },
          };
        } else {
          return c.json({ error: safeMsg }, 502);
        }
      }
      const ranked = scoreAndSort(res.items);
      const manualRequests: ProviderSearchRequestTrace[] = [...(res.info.requests ?? [])];
      const manualFallbackTitle = combineTitleWithSeries(query.title);
      if (
        query.provider === 'auto' &&
        !isConfidentTopMatch(ranked) &&
        (manualFallbackTitle || query.author || query.isbn || query.asin)
      ) {
        const fallbackRes = await runAutoFallbackProviders(
          manualFallbackTitle,
          query.author,
          query.isbn || undefined,
          res.info.attempts,
          res.items,
          manualRequests
        );
        if (fallbackRes) {
          return c.json(fallbackRes, 200);
        }
      }
      return c.json(
        {
          items: ranked.items,
          confidences: ranked.confidences,
          suggestedQueries,
          searchInfo: {
            appliedTitle: res.info.appliedTitle,
            appliedAuthor: res.info.appliedAuthor,
            mode: res.info.mode,
            fallbackUsed: res.info.fallbackUsed,
            note: res.info.note,
            attempts: res.info.attempts,
            requests: manualRequests,
          },
        },
        200
      );
    }

    // Auto mode: unified engine shared with Quick Match (exact DB metadata first -> path/filename cue fallback)
    const googleBooksApiKey = getGoogleBooksApiKey(deps.db, deps.config).apiKey ?? undefined;
    const hardcoverToken =
      getUserHardcoverToken(deps.db, deps.config, c.get('auth').userId) ?? undefined;
    const autoInput: QuickMatchBookInput =
      query.asin && query.asin.trim() ? { ...matchInput, asin: query.asin.trim() } : matchInput;

    let autoRes: Awaited<ReturnType<typeof runAutoMatchForBook>>;
    try {
      autoRes = await runAutoMatchForBook({
        input: autoInput,
        region: query.region,
        isbn: query.isbn || book.isbn || undefined,
        mediaType: isEbookOnly ? 'ebook' : 'audiobook',
        provider: query.provider,
        autoMatchSettings,
        googleBooksApiKey,
        hardcoverToken,
        fetchFn,
        signal: requestSignal,
        enrichTopN: 10,
        maxAutoPasses: 4,
        throwOnSingleProviderError: query.provider !== 'auto' && query.provider !== 'audible',
      });
    } catch (err) {
      return c.json(
        {
          error: safeClientError(err, 'External metadata search failed', {
            logContext: 'book-metadata-search',
            nodeEnv: deps.config.NODE_ENV,
          }),
        },
        502
      );
    }

    const ranked = scoreAndSort(autoRes.candidates);
    const appliedTitle = autoRes.appliedTitle;
    const appliedAuthor = autoRes.appliedAuthor;
    const appliedMode = autoRes.appliedMode;
    const winningPass = autoRes.winningPass;

    const rawDbTitleLower = book.title.trim().toLowerCase();
    const rawDbAuthorLower = (book.author ?? '').trim().toLowerCase();
    const queryDiffersFromDb =
      appliedTitle.trim().toLowerCase() !== rawDbTitleLower ||
      appliedAuthor.trim().toLowerCase() !== rawDbAuthorLower;

    let note: string | null = null;
    if (winningPass) {
      if (winningPass.query.asin) {
        note = `Matched via embedded path ASIN ${winningPass.query.asin}`;
      } else if (queryDiffersFromDb) {
        const matchedSuggestion = suggestedQueries.find(
          (sq) =>
            !sq.asin &&
            sq.title.trim().toLowerCase() === winningPass.query.title.trim().toLowerCase() &&
            (sq.author ?? '').trim().toLowerCase() ===
              (winningPass.query.author ?? '').trim().toLowerCase()
        );
        const queryLabel = [appliedTitle, appliedAuthor].filter(Boolean).join(' · ');
        if (matchedSuggestion?.source === 'filename') {
          note = `Auto-matched using filename cues: "${queryLabel}"`;
        } else if (matchedSuggestion?.source === 'folder') {
          note = `Auto-matched using folder cues: "${queryLabel}"`;
        } else if (matchedSuggestion?.source === 'series' || winningPass.query.preferKeywords) {
          note = `Auto-matched using series folder & book #: "${queryLabel}"`;
        } else if (winningPass.info.note) {
          note = winningPass.info.note;
        } else {
          note = `Auto-searched "${queryLabel}"`;
        }
      } else if (winningPass.info.note) {
        note = winningPass.info.note;
      }
    } else if (
      !isEbookOnly &&
      query.provider === 'auto' &&
      autoRes.winningProvider &&
      autoRes.winningProvider !== 'audible'
    ) {
      const topSourceLabel = formatMetadataProviderLabel(
        ranked.items[0]?.source ?? autoRes.winningProvider,
        { itunesLabel: 'Apple Books' }
      );
      note = topSourceLabel
        ? `No confident Audible match; showing best matches including ${topSourceLabel}`
        : 'Searched fallback providers';
    }

    return c.json(
      {
        items: ranked.items,
        confidences: ranked.confidences,
        suggestedQueries,
        searchInfo: {
          appliedTitle,
          appliedAuthor,
          mode: appliedMode,
          fallbackUsed: Boolean(note) || autoRes.fallbackUsed,
          note,
          attempts: autoRes.attempts,
          requests: autoRes.requests,
        },
      },
      200
    );
  });

  router.openapi(applyAudibleMatchRoute, async (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');

    const existing = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!existing) {
      return c.json({ error: 'Book not found' }, 404);
    }

    if (
      body.embedAudio &&
      (deps.scanner.isRunning() ||
        deps.batchJobs.hasScanConflictingJob(existing.libraryId ?? undefined))
    ) {
      return c.json(
        {
          error:
            'Cannot embed audio metadata while a library scan or conflicting file job is running',
        },
        409
      );
    }

    const existingRel = loadBookRelationsMap(deps.db, [id]).get(id);
    const nowIso = new Date().toISOString();

    const rawIncomingAuthors =
      body.authors !== undefined
        ? body.authors
        : body.author !== undefined
          ? splitNames(body.author)
          : null;
    const nextAuthors =
      rawIncomingAuthors !== null
        ? normalizeAuthorNames(
            body.excludeTranslators === true
              ? filterTranslatorAuthors(rawIncomingAuthors)
              : rawIncomingAuthors
          )
        : existingRel && existingRel.authors.length > 0
          ? existingRel.authors.map((a) => a.name)
          : splitNames(existing.author);

    const nextNarrators =
      body.narrators !== undefined
        ? body.narrators
        : body.narrator !== undefined
          ? splitNames(body.narrator)
          : existingRel && existingRel.narrators.length > 0
            ? existingRel.narrators.map((n) => n.name)
            : splitNames(existing.narrator);

    let nextSeries: SeriesEntryInput[];
    if (body.seriesList !== undefined) {
      nextSeries = body.seriesList.map((s) => ({
        name: s.name,
        sequence: s.sequence ?? null,
      }));
    } else if (body.series !== undefined || body.seriesIndex !== undefined) {
      const seriesName = body.series !== undefined ? body.series : existing.series;
      const seriesIdx = body.seriesIndex !== undefined ? body.seriesIndex : existing.seriesIndex;
      nextSeries = seriesName ? [{ name: seriesName, sequence: seriesIdx }] : [];
    } else if (existingRel && existingRel.seriesList.length > 0) {
      nextSeries = existingRel.seriesList.map((s) => ({
        name: s.name,
        sequence: s.sequence,
      }));
    } else {
      nextSeries = existing.series
        ? [{ name: existing.series, sequence: existing.seriesIndex }]
        : [];
    }

    let nextPublishedDate = existing.publishedDate;
    let nextPublishedYear = existing.publishedYear;
    if (body.publishedDate !== undefined) {
      const parsed = parsePublishedDateString(body.publishedDate);
      nextPublishedDate = parsed.publishedDate;
      if (body.publishedYear === undefined && parsed.publishedYear !== null) {
        nextPublishedYear = parsed.publishedYear;
      }
    }
    if (body.publishedYear !== undefined) {
      nextPublishedYear = body.publishedYear;
    }

    const nextGenres =
      body.genres !== undefined
        ? normalizeStringList(body.genres)
        : parseStringListJson(existing.genresJson);
    const nextTags =
      body.tags !== undefined
        ? normalizeStringList(body.tags)
        : parseStringListJson(existing.tagsJson);

    let siblingBookIds: string[] = [];
    const tx = deps.sqlite.transaction(() => {
      const summaries = syncBookRelations(
        deps.db,
        id,
        {
          authors: nextAuthors,
          narrators: nextNarrators,
          series: nextSeries,
        },
        nowIso,
        { updateEntityCasing: true }
      );
      siblingBookIds = summaries.siblingBookIds;

      deps.db
        .update(books)
        .set({
          title: body.title ?? existing.title,
          subtitle: body.subtitle !== undefined ? body.subtitle : existing.subtitle,
          author: summaries.authorSummary,
          narrator: summaries.narratorSummary,
          series: summaries.seriesSummary,
          seriesIndex: summaries.seriesIndexSummary,
          publisher: body.publisher !== undefined ? body.publisher : existing.publisher,
          description: body.description !== undefined ? body.description : existing.description,
          publishedYear: nextPublishedYear,
          publishedDate: nextPublishedDate,
          genresJson: serializeStringListJson(nextGenres),
          tagsJson: serializeStringListJson(nextTags),
          language: body.language !== undefined ? body.language : existing.language,
          asin: body.asin !== undefined ? body.asin : existing.asin,
          isbn: body.isbn !== undefined ? body.isbn : existing.isbn,
          explicit: body.explicit !== undefined ? body.explicit : existing.explicit,
          abridged: body.abridged !== undefined ? body.abridged : existing.abridged,
          dramatized: body.dramatized !== undefined ? body.dramatized : existing.dramatized,
          matchedSource: body.source ?? 'audible',
          matchedSourceUrl: normalizeMatchSourceUrl(body.sourceUrl),
          matchedMethod: 'manual',
          matchedAt: nowIso,
          metadataUpdatedAt: nowIso,
          ...(body.rating !== undefined && body.rating !== null && body.rating > 0
            ? {
                rating: Math.round(body.rating * 100) / 100,
                ratingCount:
                  body.ratingCount !== undefined &&
                  body.ratingCount !== null &&
                  body.ratingCount > 0
                    ? Math.round(body.ratingCount)
                    : null,
                ratingSource: body.source ?? 'audible',
                ratingCheckedAt: nowIso,
              }
            : {}),
          updatedAt: nowIso,
        })
        .where(eq(books.id, id))
        .run();

      if (
        body.title !== undefined ||
        body.asin !== undefined ||
        body.isbn !== undefined ||
        body.author !== undefined ||
        body.authors !== undefined ||
        body.series !== undefined ||
        body.seriesList !== undefined
      ) {
        reconcileBookSeriesAudibleMissing(deps.db, id);
      }

      cleanupOrphanedEntities(deps.db);
    });
    tx();

    if (siblingBookIds.length > 0) {
      await syncBookSidecars(deps, siblingBookIds);
    }

    // Optionally download & cache remote cover image
    let coverUpdated = false;
    let coverError: string | null = null;
    if (body.coverUrl) {
      try {
        const matchSource = body.source ?? 'audible';
        const { bytes, ext } =
          matchSource === 'audible'
            ? await fetchAudibleCoverImage(body.coverUrl, deps.fetchFn ?? fetch, c.req.raw.signal)
            : await fetchRemoteImage(body.coverUrl, deps.fetchFn ?? fetch, c.req.raw.signal);
        const activated = await activateBookCoverFromBytes({
          deps,
          book: existing,
          imageBytes: bytes,
          ext,
          tempPrefix: 'match-cover',
          writeSidecar: true,
          emitEvent: false,
        });
        if (!activated) {
          throw new Error('Failed to process downloaded cover image.');
        }
        coverUpdated = true;
      } catch (err) {
        coverError = err instanceof Error ? err.message : 'Failed to download Audible cover';
      }
    }

    const updatedBook = deps.db.select().from(books).where(eq(books.id, id)).get()!;
    recordBookDiff(deps.db, {
      before: existing,
      after: updatedBook,
      action: 'match',
      source: body.source ?? 'audible',
      actor: { userId: auth.userId, username: auth.username },
    });
    const updatedRel = loadBookRelationsMap(deps.db, [id]).get(id);

    let sidecarWritten = false;
    if (body.writeSidecar) {
      sidecarWritten = (await syncBookSidecars(deps, [id])) > 0;
    }

    let embedJob = null;
    if (body.embedAudio) {
      const embedResult = deps.embedder.startEmbed(id, { embedCover: true });
      if (embedResult.status === 'started' || embedResult.status === 'already_running') {
        embedJob = embedResult.job;
      }
    }

    const userProgress = deps.db
      .select()
      .from(progress)
      .where(and(eq(progress.userId, auth.userId), eq(progress.bookId, id)))
      .get();

    deps.events.emitLibraryUpdated(coverUpdated ? 'cover_updated' : 'book_updated', id);

    const orgStatusMap = evaluateBooksOrganizationStatus(
      deps.db,
      [updatedBook],
      updatedRel ? new Map([[updatedBook.id, updatedRel]]) : undefined
    );

    return c.json(
      {
        book: serializeBookSummary(
          updatedBook,
          userProgress,
          updatedRel,
          orgStatusMap.get(updatedBook.id) ?? null
        ),
        sidecarWritten,
        coverUpdated,
        coverError,
        embedJob,
      },
      200
    );
  });

  router.openapi(getBookReviewsRoute, async (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');
    const { region, page, sort, provider: requestedProvider, star } = c.req.valid('query');

    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book || !canAccessBook(auth, book) || (book.trashedAt !== null && auth.role !== 'admin')) {
      return c.json({ error: 'Book not found' }, 404);
    }

    const fetchFn = deps.fetchFn ?? fetch;
    const signal = c.req.raw.signal;
    const asin = cleanString(book.asin);
    const hardcoverToken = getUserHardcoverToken(deps.db, deps.config, auth.userId);
    const availableProviders: Array<'audible' | 'hardcover'> = [];
    if (asin) availableProviders.push('audible');
    if (hardcoverToken) availableProviders.push('hardcover');

    const activeProvider: 'audible' | 'hardcover' | null =
      requestedProvider && availableProviders.includes(requestedProvider)
        ? requestedProvider
        : (availableProviders[0] ?? null);

    if (!activeProvider) {
      return c.json(
        {
          source: book.ratingSource ?? null,
          availableProviders,
          region,
          sourceUrl: null,
          overallRating: book.rating ?? null,
          performanceRating: null,
          storyRating: null,
          ratingCount: book.ratingCount ?? null,
          starCounts: null,
          page,
          hasMore: false,
          reviews: [],
        },
        200
      );
    }

    const emptyHardcoverReviews = () => ({
      source: 'hardcover' as const,
      availableProviders,
      region,
      sourceUrl: null,
      overallRating: null,
      performanceRating: null,
      storyRating: null,
      ratingCount: null,
      starCounts: null,
      page,
      hasMore: false,
      reviews: [],
    });

    if (activeProvider === 'hardcover' && hardcoverToken) {
      const client = getSharedHardcoverReviewClient(hardcoverToken, fetchFn);
      try {
        const now = Date.now();
        let hardcoverBookId: number | null =
          deps.db
            .select({ hardcoverBookId: userHardcoverBooks.hardcoverBookId })
            .from(userHardcoverBooks)
            .where(
              and(eq(userHardcoverBooks.userId, auth.userId), eq(userHardcoverBooks.bookId, id))
            )
            .get()?.hardcoverBookId ?? null;

        const idCacheKey = `${id}:${asin ?? ''}:${cleanString(book.isbn) ?? ''}:${book.title}:${book.author ?? ''}`;
        let resolvedFromIdCache = false;
        if (!hardcoverBookId) {
          const cachedId = hardcoverBookIdCache.get(idCacheKey);
          if (cachedId && cachedId.expiresAt > now) {
            hardcoverBookId = cachedId.hardcoverBookId;
            resolvedFromIdCache = true;
          }
        }

        if (!hardcoverBookId && !resolvedFromIdCache) {
          const byIds = await client.findEditionsByIdentifiers(
            {
              asin: asin ?? undefined,
              isbn: cleanString(book.isbn) ?? undefined,
            },
            { signal }
          );
          hardcoverBookId = byIds[0]?.id ?? null;

          if (!hardcoverBookId) {
            const query = [book.title, book.author].filter(Boolean).join(' ');
            if (query) {
              const hits = await client.searchBooks(query, 5, {
                signal,
                includeEditions: false,
              });
              let bestScore = 0;
              let bestId: number | null = null;
              for (const hit of hits) {
                const score = scoreBookMatch(
                  { title: book.title, author: book.author },
                  { title: hit.title, authors: hit.authors }
                );
                if (score > bestScore) {
                  bestScore = score;
                  bestId = hit.id;
                }
              }
              if (bestId !== null && bestScore >= HARDCOVER_REVIEW_MIN_MATCH_SCORE) {
                hardcoverBookId = bestId;
              }
            }
          }

          if (hardcoverBookIdCache.size >= HARDCOVER_ID_CACHE_MAX_ENTRIES) {
            const oldestKey = hardcoverBookIdCache.keys().next().value;
            if (oldestKey) hardcoverBookIdCache.delete(oldestKey);
          }
          hardcoverBookIdCache.set(idCacheKey, {
            expiresAt: now + HARDCOVER_ID_CACHE_TTL_MS,
            hardcoverBookId,
          });
        }

        if (!hardcoverBookId) {
          return c.json(emptyHardcoverReviews(), 200);
        }

        const cacheKey = `hc:${hardcoverBookId}:${sort}:${star ?? 0}:${page}`;
        const cached = reviewsCache.get(cacheKey);
        if (cached && cached.expiresAt > now) {
          return c.json({ ...cached.data, availableProviders }, 200);
        }

        const hcRes = await client.getBookReviews(
          hardcoverBookId,
          { page, sort, star },
          { signal }
        );
        const payload = {
          source: 'hardcover',
          region,
          sourceUrl: hcRes.slug ? `https://hardcover.app/books/${hcRes.slug}` : null,
          overallRating: hcRes.rating,
          performanceRating: null,
          storyRating: null,
          ratingCount: hcRes.ratingsCount,
          starCounts: hcRes.starCounts,
          page: hcRes.page,
          hasMore: hcRes.hasMore,
          reviews: hcRes.reviews,
        };
        if (reviewsCache.size >= REVIEWS_CACHE_MAX_ENTRIES) {
          const oldestKey = reviewsCache.keys().next().value;
          if (oldestKey) reviewsCache.delete(oldestKey);
        }
        reviewsCache.set(cacheKey, { expiresAt: now + REVIEWS_CACHE_TTL_MS, data: payload });
        return c.json({ ...payload, availableProviders }, 200);
      } catch {
        if (requestedProvider !== 'hardcover' && asin) {
          // Fall through to Audible when provider wasn't explicitly pinned
        } else {
          return c.json(emptyHardcoverReviews(), 200);
        }
      }
    }

    const cacheKey = `audible:${asin}:${region}:${sort}:${star ?? 0}:${page}`;
    const now = Date.now();
    const cached = reviewsCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return c.json({ ...cached.data, availableProviders }, 200);
    }

    const result = await fetchAudibleBookReviews(asin!, region, fetchFn, signal, {
      page,
      sort,
      star,
    });
    if (reviewsCache.size >= REVIEWS_CACHE_MAX_ENTRIES) {
      const oldestKey = reviewsCache.keys().next().value;
      if (oldestKey) reviewsCache.delete(oldestKey);
    }
    reviewsCache.set(cacheKey, { expiresAt: now + REVIEWS_CACHE_TTL_MS, data: result });

    return c.json({ ...result, availableProviders }, 200);
  });

  const startIdentifyBookAudioRoute = createRoute({
    method: 'post',
    path: '/{id}/identify-audio/start',
    tags: ['Books'],
    summary:
      'Start a background job to identify book metadata from intro/outro audio clips with live progress (admin only)',
    security: [{ BearerAuth: [] }],
    middleware: [requireAdmin] as const,
    request: {
      params: z.object({ id: z.string().uuid() }),
    },
    responses: {
      202: {
        description: 'Audio identification job started',
        content: { 'application/json': { schema: BatchJobSchema } },
      },
      400: {
        description: 'Audio identification not enabled or invalid book audio',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      404: {
        description: 'Book not found',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  router.openapi(startIdentifyBookAudioRoute, async (c) => {
    const { id } = c.req.valid('param');
    const audioSettings = getAudioIdentifyResolvedConfig(deps.db, deps.config);
    if (!audioSettings.enabled || !audioSettings.configured) {
      return c.json(
        {
          error:
            'Audio intro identification is not enabled or configured. Configure it in Admin → Integrations.',
        },
        400
      );
    }

    const book = deps.db
      .select()
      .from(books)
      .where(and(eq(books.id, id), isNull(books.trashedAt)))
      .get();
    if (!book) {
      return c.json({ error: 'Book not found' }, 404);
    }

    const folderRootMap = loadLibraryFolderRootMap(deps.db);
    const bookFolderIdByBookId = new Map<string, string | null>([[book.id, book.folderId]]);
    const nonPrimaryVersionIds = getNonPrimaryVersionIds(deps.db);
    const bookTracks = deps.db
      .select()
      .from(tracks)
      .where(and(eq(tracks.bookId, book.id), isNull(tracks.missingAt)))
      .orderBy(asc(tracks.trackIndex), asc(tracks.discNumber), asc(tracks.trackNumber))
      .all()
      .filter((tr) => !tr.versionId || !nonPrimaryVersionIds.has(tr.versionId));

    const safePaths: string[] = [];
    for (const tr of bookTracks) {
      const trackRoot = resolveTrackRootDirFromMap(
        folderRootMap,
        bookFolderIdByBookId,
        deps.config,
        tr
      );
      const resolved = resolvePathInsideRoot(trackRoot, tr.relativePath);
      if (resolved && existsSync(resolved) && isRealPathInsideAnyRoot([trackRoot], resolved)) {
        safePaths.push(resolved);
      }
    }

    if (safePaths.length === 0) {
      return c.json({ error: 'No readable audio tracks found for this book' }, 400);
    }

    const job = deps.batchJobs.startIdentifyAudioJob({
      targetId: book.id,
      bookId: book.id,
      title: book.title,
      trackPaths: [safePaths[0]!, safePaths[safePaths.length - 1]!],
      totalDurationSec: book.durationSec > 0 ? book.durationSec : null,
      settings: audioSettings,
      onTranscriptSaved: async () => {
        await syncBookSidecars(deps, [book.id]);
      },
    });
    return c.json(job, 202);
  });
}
