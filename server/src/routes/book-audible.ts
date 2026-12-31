import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { bookEbooks, books, progress, tracks, userHardcoverBooks } from '../db/schema';
import {
  getAudioIdentifyResolvedConfig,
  getAutoMatchSettings,
  getBookHistoryEnabled,
  getGoogleBooksApiKey,
  getWriteSidecarCover,
} from '../lib/app-settings';
import {
  AudioIdentifyError,
  identifyAudiobookFromAudio,
  MAX_AUDIO_TRANSCRIPT_CHARS,
} from '../lib/audio-identify';
import { loadAudioIdentifyLibraryHints } from '../lib/audio-identify-hints';
import { combineAbortSignals } from '../lib/spawn-utils';
import {
  type AudibleBookMatch,
  type AudibleSearchAttemptInfo,
  cleanString,
  enrichAudibleCandidate,
  fetchAudibleBookReviews,
  fetchAudibleCoverImage,
  type FetchLike,
  fetchRemoteImage,
  combineTitleWithSeriesSearchPhrase,
  searchAudibleBooksWithMeta,
  searchAudibleCatalog,
} from '../lib/audible';
import {
  type AudibleMatchConfidenceDTO,
  type AudibleSearchQuery,
  buildQuickMatchSearchQueries,
  buildSuggestedSearchQueries,
  type QuickMatchBookInput,
  scoreAudibleCandidate,
  toConfidenceDTO,
} from '../lib/audible-match';
import { resolveAudibleRegionSearchOrder, searchAudibleAcrossRegions } from '../lib/auto-match';
import { archiveBookCover } from '../lib/cover-history';
import { extractCoverPaletteJsonFromFile } from '../lib/cover-palette';
import { invalidateCoverThumbnail } from '../lib/cover-thumbs';
import { extractAndResizeCover } from '../lib/ffprobe';
import { HardcoverClient, scoreBookMatch } from '../lib/hardcover';
import { inspectImageFile } from '../lib/image-info';
import { normalizeMatchSourceUrl } from '../lib/match-status';
import {
  type ExternalMetadataProvider,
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
import { serializeBookSummary, toCoverHashToken } from '../lib/serializers';
import { resolveSidecarMetadataPath, writeSidecarCover } from '../lib/sidecar';
import { safeClientError } from '../lib/error-response';
import { requireAdmin } from '../middleware/auth';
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
import { syncBookSidecars } from './browse/shared';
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
const sharedHardcoverReviewClients = new Map<
  string,
  { client: HardcoverClient; fetchFn: FetchLike }
>();

function getSharedHardcoverReviewClient(token: string, fetchFn: FetchLike): HardcoverClient {
  const existing = sharedHardcoverReviewClients.get(token);
  if (existing && existing.fetchFn === fetchFn) {
    return existing.client;
  }
  if (sharedHardcoverReviewClients.size >= 32) {
    const oldest = sharedHardcoverReviewClients.keys().next().value;
    if (oldest) sharedHardcoverReviewClients.delete(oldest);
  }
  const client = new HardcoverClient({ token, fetchFn });
  sharedHardcoverReviewClients.set(token, { client, fetchFn });
  return client;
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

export function registerBookAudibleRoutes(router: OpenAPIHono<HonoEnv>, deps: AppDependencies) {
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

    const res = await searchAudibleBooksWithMeta(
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

  router.openapi(clearBookMatchRoute, (c) => {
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
        sidecarWritten = syncBookSidecars(deps, [id]) > 0;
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

  router.openapi(markBookManualMatchRoute, (c) => {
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
      sidecarWritten = syncBookSidecars(deps, [id]) > 0;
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

    const scoreAndSort = (candidates: AudibleBookMatch[]) => {
      const scored = candidates.map((item) => ({
        item,
        scored: scoreAudibleCandidate(scoreInput, item),
      }));
      scored.sort((a, b) => {
        if (b.scored.confidencePercent !== a.scored.confidencePercent) {
          return b.scored.confidencePercent - a.scored.confidencePercent;
        }
        return b.scored.score - a.scored.score;
      });
      const items: AudibleBookMatch[] = [];
      const confidences: Record<string, AudibleMatchConfidenceDTO> = {};
      for (const entry of scored) {
        items.push(entry.item);
        confidences[getMatchKey(entry.item)] = toConfidenceDTO(entry.scored);
      }
      return {
        items,
        confidences,
      };
    };

    const bookHasSequence = Boolean(
      book.seriesIndex?.trim() ||
      existingSeries.some((s) => s.sequence?.trim()) ||
      /\b\d+\b/.test(book.title)
    );

    const confidentThreshold = autoMatchSettings.confidentMatchThreshold;

    const isConfidentTopMatch = (rankedRes: ReturnType<typeof scoreAndSort>): boolean => {
      const top = rankedRes.items[0];
      if (!top) return false;
      const conf = rankedRes.confidences[getMatchKey(top)];
      if (!conf || conf.sequenceStatus === 'conflict') return false;
      if (bookHasSequence) {
        return (
          conf.score >= Math.max(40, confidentThreshold - 5) && conf.sequenceStatus === 'match'
        );
      }
      return conf.score >= confidentThreshold;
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
      const fallbackOrder = resolveAutoMatchProvidersForMedia(
        autoSettings,
        Boolean(hardcoverToken),
        isEbookOnly ? 'ebook' : 'audiobook'
      ).filter((p): p is ExternalMetadataProvider => p !== 'audible');
      let attempts = baseAttempts;
      const pooled: AudibleBookMatch[] = [...initialItems];
      let winningProviderLabel: string | null = null;

      const formatProviderLabel = (p: string | undefined): string | null => {
        switch (p) {
          case 'itunes':
            return 'Apple Books';
          case 'google_books':
            return 'Google Books';
          case 'hardcover':
            return 'Hardcover';
          case 'open_library':
            return 'Open Library';
          case 'librivox':
            return 'LibriVox';
          case 'internet_archive':
            return 'Internet Archive';
          default:
            return null;
        }
      };

      for (const extProvider of fallbackOrder) {
        attempts += 1;
        try {
          const extItems = await searchExternalMetadataProvider(extProvider, {
            title: fallbackTitle,
            author: fallbackAuthor,
            isbn: fallbackIsbn,
            asin: query.asin || (book.asin ?? undefined),
            region: query.region,
            limit: 12,
            fetchFn,
            signal: c.req.raw.signal,
            googleBooksApiKey,
            hardcoverToken,
            preferEbookEdition: isEbookOnly,
            onRequest: (trace) => initialRequests.push(trace),
          });
          if (extItems.length > 0) {
            pooled.push(...extItems);
            const extRanked = scoreAndSort(extItems);
            const providerLabel = formatProviderLabel(extProvider) ?? extProvider;
            if (isConfidentTopMatch(extRanked)) {
              winningProviderLabel = providerLabel;
              break;
            }
            if (!winningProviderLabel) {
              winningProviderLabel = providerLabel;
            }
          }
        } catch {
          // Continue to next fallback provider
        }
      }

      if (pooled.length === initialItems.length) {
        return null;
      }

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
    if (query.provider !== 'audible' && query.provider !== 'auto') {
      const effectiveTitle =
        combineTitleWithSeries(query.title) ||
        (query.mode === 'auto'
          ? suggestedQueries.find((q) => q.title.trim())?.title || book.title
          : undefined);
      const effectiveAuthor =
        query.author ||
        (query.mode === 'auto'
          ? (suggestedQueries[0]?.author ?? existingAuthors[0] ?? book.author ?? undefined)
          : undefined);
      const effectiveIsbn =
        query.isbn || (query.mode === 'auto' ? (book.isbn ?? undefined) : undefined);
      const effectiveAsin =
        query.asin || (query.mode === 'auto' ? (book.asin ?? undefined) : undefined);

      if (!effectiveTitle && !effectiveAuthor && !effectiveIsbn && !effectiveAsin) {
        return c.json({ error: 'Provide at least a title, author, ISBN, or ASIN to search' }, 400);
      }

      let rawItems: AudibleBookMatch[];
      const providerRequests: ProviderSearchRequestTrace[] = [];
      try {
        rawItems = await searchExternalMetadataProvider(query.provider, {
          title: effectiveTitle,
          author: effectiveAuthor,
          isbn: effectiveIsbn,
          asin: effectiveAsin,
          region: query.region,
          limit: 12,
          fetchFn,
          signal: requestSignal,
          googleBooksApiKey: getGoogleBooksApiKey(deps.db, deps.config).apiKey ?? undefined,
          hardcoverToken:
            getUserHardcoverToken(deps.db, deps.config, c.get('auth').userId) ?? undefined,
          preferEbookEdition: isEbookOnly,
          onRequest: (trace) => providerRequests.push(trace),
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
      if (query.provider === 'auto' && isEbookOnly) {
        const hardcoverToken =
          getUserHardcoverToken(deps.db, deps.config, c.get('auth').userId) ?? undefined;
        const ebookProviders = resolveAutoMatchProvidersForMedia(
          autoMatchSettings,
          Boolean(hardcoverToken),
          'ebook'
        );
        if (!ebookProviders.includes('audible')) {
          const ebookRequests: ProviderSearchRequestTrace[] = [];
          const manualEbookTitle = combineTitleWithSeries(query.title);
          const ebookRes = await runAutoFallbackProviders(
            manualEbookTitle,
            query.author,
            query.isbn || undefined,
            0,
            [],
            ebookRequests,
            true
          );
          if (ebookRes) {
            return c.json(ebookRes, 200);
          }
          return c.json(
            {
              items: [],
              confidences: {},
              suggestedQueries,
              searchInfo: {
                appliedTitle: manualEbookTitle ?? query.isbn ?? '',
                appliedAuthor: query.author ?? '',
                mode: 'title' as const,
                fallbackUsed: false,
                note: null,
                attempts: Math.max(1, ebookRequests.length),
                requests: ebookRequests,
              },
            },
            200
          );
        }
      }
      const res = await searchAudibleAcrossRegions({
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
        fetchFn,
        signal: requestSignal,
      });
      const ranked = scoreAndSort(res.items);
      const manualRequests: ProviderSearchRequestTrace[] = [...(res.info.requests ?? [])];
      const manualFallbackTitle = combineTitleWithSeries(query.title);
      if (
        query.provider === 'auto' &&
        !isConfidentTopMatch(ranked) &&
        (manualFallbackTitle || query.author || query.isbn)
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

    // Auto mode: smart book-aware search using DB metadata + filename/folder cues
    if (query.provider === 'auto' && isEbookOnly) {
      const hardcoverToken =
        getUserHardcoverToken(deps.db, deps.config, c.get('auth').userId) ?? undefined;
      const ebookProviders = resolveAutoMatchProvidersForMedia(
        autoMatchSettings,
        Boolean(hardcoverToken),
        'ebook'
      );
      if (!ebookProviders.includes('audible')) {
        const effectiveTitle =
          combineTitleWithSeries(query.title) ||
          suggestedQueries.find((q) => q.title.trim())?.title ||
          book.title;
        const effectiveAuthor =
          query.author ||
          suggestedQueries[0]?.author ||
          existingAuthors[0] ||
          book.author ||
          undefined;
        const effectiveIsbn = query.isbn || book.isbn || undefined;
        const ebookRequests: ProviderSearchRequestTrace[] = [];
        const ebookRes = await runAutoFallbackProviders(
          effectiveTitle,
          effectiveAuthor,
          effectiveIsbn,
          0,
          [],
          ebookRequests,
          true
        );
        if (ebookRes) {
          return c.json(ebookRes, 200);
        }
        return c.json(
          {
            items: [],
            confidences: {},
            suggestedQueries,
            searchInfo: {
              appliedTitle: effectiveTitle ?? effectiveIsbn ?? '',
              appliedAuthor: effectiveAuthor ?? '',
              mode: 'title' as const,
              fallbackUsed: false,
              note: null,
              attempts: Math.max(1, ebookRequests.length),
              requests: ebookRequests,
            },
          },
          200
        );
      }
    }

    const audibleRegions = resolveAudibleRegionSearchOrder(query.region, book.language);
    const primaryLocalNarrator =
      existingNarrators.map((n) => n.trim()).find(Boolean) ??
      book.narrator
        ?.split(/[,;]+/)
        .map((n) => n.trim())
        .find(Boolean);

    const directAsin = (query.asin?.trim() || book.asin?.trim() || '').toUpperCase();
    const autoRequests: ProviderSearchRequestTrace[] = [];
    if (directAsin && /^[A-Z0-9]{10}$/.test(directAsin)) {
      let asinAttempts = 0;
      for (const targetRegion of audibleRegions) {
        const asinRes = await searchAudibleBooksWithMeta(
          { asin: directAsin, region: targetRegion },
          fetchFn,
          requestSignal
        );
        asinAttempts += asinRes.info.attempts;
        if (asinRes.info.requests?.length) {
          autoRequests.push(...asinRes.info.requests);
        }
        if (asinRes.items.length > 0) {
          const ranked = scoreAndSort(asinRes.items);
          return c.json(
            {
              items: ranked.items,
              confidences: ranked.confidences,
              suggestedQueries,
              searchInfo: {
                appliedTitle: directAsin,
                appliedAuthor: '',
                mode: 'asin' as const,
                fallbackUsed: targetRegion !== query.region,
                note:
                  targetRegion !== query.region
                    ? `Matched ASIN ${directAsin} on Audible (${targetRegion.toUpperCase()})`
                    : null,
                attempts: asinAttempts,
                requests: autoRequests,
              },
            },
            200
          );
        }
      }
    }

    const searchQueries = buildQuickMatchSearchQueries(matchInput);
    const MAX_AUTO_PASSES = 4;
    const plannedQueries = searchQueries.slice(0, MAX_AUTO_PASSES);
    const pooledByKey = new Map<string, AudibleBookMatch>();
    const passByKey = new Map<
      string,
      { query: AudibleSearchQuery; info: AudibleSearchAttemptInfo }
    >();
    let totalAttempts = 0;
    let lastInfo: AudibleSearchAttemptInfo | null = null;

    const evaluatePooledBest = () => {
      let bestConfidence = 0;
      let bestConfirmsSeriesOrSeq = false;
      let bestClean = false;
      for (const cand of pooledByKey.values()) {
        const scored = scoreAudibleCandidate(matchInput, cand);
        if (!scored.disqualified && scored.confidencePercent > bestConfidence) {
          bestConfidence = scored.confidencePercent;
          bestConfirmsSeriesOrSeq =
            scored.sequenceStatus === 'match' ||
            (scored.seriesScore !== null && scored.seriesScore >= 0.7);
          const hasNarratorMismatch = scored.narratorScore !== null && scored.narratorScore < 0.5;
          const hasDurationMismatch = scored.durationScore !== null && scored.durationScore < 0.65;
          bestClean =
            scored.confidencePercent >= 80 && !hasNarratorMismatch && !hasDurationMismatch;
        }
      }
      return { bestConfidence, bestConfirmsSeriesOrSeq, bestClean };
    };

    for (let regionIdx = 0; regionIdx < audibleRegions.length; regionIdx++) {
      const targetRegion = audibleRegions[regionIdx]!;
      const regionQueries = regionIdx === 0 ? plannedQueries : plannedQueries.slice(0, 2);
      const fallbackNarrator = regionIdx > 0 ? primaryLocalNarrator : undefined;
      let rateLimited = false;

      for (let passIdx = 0; passIdx < regionQueries.length; passIdx++) {
        const q = regionQueries[passIdx]!;
        const batchRes = await searchAudibleCatalog(
          {
            title: q.title,
            author: q.author,
            narrator: passIdx === 0 ? fallbackNarrator : undefined,
            asin: q.asin,
            region: targetRegion,
            numResults: 10,
            preferKeywords: q.preferKeywords,
          },
          fetchFn,
          requestSignal
        );
        totalAttempts += batchRes.info.attempts;
        lastInfo = batchRes.info;
        if (batchRes.info.requests?.length) {
          autoRequests.push(...batchRes.info.requests);
        }
        if (batchRes.info.rateLimited) {
          rateLimited = true;
          break;
        }

        for (const item of batchRes.items) {
          const key = `${item.region}:${item.asin.toUpperCase()}`;
          if (!pooledByKey.has(key)) {
            pooledByKey.set(key, item);
            passByKey.set(key, { query: q, info: batchRes.info });
          }
        }

        // Stop early once we have a high-confidence match (unless a series+number query
        // is still queued and the current top hit hasn't confirmed series/sequence yet)
        const { bestConfidence, bestConfirmsSeriesOrSeq, bestClean } = evaluatePooledBest();
        const hasSeriesQueryRemaining = regionQueries
          .slice(passIdx + 1)
          .some((nq) => nq.preferKeywords);
        const satisfied =
          regionIdx === 0
            ? bestConfidence >= 80 && (bestConfirmsSeriesOrSeq || !hasSeriesQueryRemaining)
            : bestClean;
        if (satisfied) {
          break;
        }
      }

      const { bestClean } = evaluatePooledBest();
      if (bestClean || rateLimited) {
        break;
      }
    }

    const rawPooled = Array.from(pooledByKey.values());
    if (rawPooled.length === 0) {
      if (query.provider === 'auto') {
        const fallbackTitle = query.title || suggestedQueries[0]?.title || book.title;
        const fallbackAuthor =
          query.author ||
          suggestedQueries[0]?.author ||
          existingAuthors[0] ||
          book.author ||
          undefined;
        const fallbackIsbn = query.isbn || book.isbn || undefined;
        const fallbackRes = await runAutoFallbackProviders(
          fallbackTitle,
          fallbackAuthor,
          fallbackIsbn,
          totalAttempts,
          [],
          autoRequests
        );
        if (fallbackRes) {
          return c.json(fallbackRes, 200);
        }
      }
      return c.json(
        {
          items: [],
          confidences: {},
          suggestedQueries,
          searchInfo: {
            appliedTitle: lastInfo?.appliedTitle ?? book.title,
            appliedAuthor: lastInfo?.appliedAuthor ?? book.author ?? '',
            mode: lastInfo?.mode ?? ('title' as const),
            fallbackUsed: totalAttempts > 1 || Boolean(lastInfo?.fallbackUsed),
            note: null,
            attempts: totalAttempts,
            requests: autoRequests,
          },
        },
        200
      );
    }

    // Pre-rank raw catalog results, enrich top 10 once via Audnexus, then re-score enriched results
    const preRanked = rawPooled
      .map((item) => ({ item, scored: scoreAudibleCandidate(matchInput, item) }))
      .sort((a, b) => b.scored.score - a.scored.score)
      .slice(0, 10)
      .map((x) => x.item);

    const enriched = await Promise.all(
      preRanked.map((cand) => enrichAudibleCandidate(cand, cand.region, fetchFn, requestSignal))
    );
    const ranked = scoreAndSort(enriched);

    if (query.provider === 'auto' && !isConfidentTopMatch(ranked)) {
      const fallbackTitle = query.title || suggestedQueries[0]?.title || book.title;
      const fallbackAuthor =
        query.author ||
        suggestedQueries[0]?.author ||
        existingAuthors[0] ||
        book.author ||
        undefined;
      const fallbackIsbn = query.isbn || book.isbn || undefined;
      const fallbackRes = await runAutoFallbackProviders(
        fallbackTitle,
        fallbackAuthor,
        fallbackIsbn,
        totalAttempts,
        enriched,
        autoRequests
      );
      if (fallbackRes) {
        return c.json(fallbackRes, 200);
      }
    }

    const topItem = ranked.items[0];
    const winningPass = topItem
      ? passByKey.get(`${topItem.region}:${topItem.asin.toUpperCase()}`)
      : undefined;
    const appliedTitle = winningPass?.info.appliedTitle ?? lastInfo?.appliedTitle ?? book.title;
    const appliedAuthor =
      winningPass?.info.appliedAuthor ?? lastInfo?.appliedAuthor ?? book.author ?? '';
    const appliedMode: 'asin' | 'title' | 'keywords' =
      winningPass?.info.mode ?? lastInfo?.mode ?? 'title';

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
          fallbackUsed:
            Boolean(note) || totalAttempts > 1 || Boolean(winningPass?.info.fallbackUsed),
          note,
          attempts: totalAttempts,
          requests: autoRequests,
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
      syncBookSidecars(deps, siblingBookIds);
    }

    // Optionally download & cache remote cover image
    let coverUpdated = false;
    let coverError: string | null = null;
    if (body.coverUrl) {
      let tempPath: string | null = null;
      try {
        const matchSource = body.source ?? 'audible';
        const { bytes, ext } =
          matchSource === 'audible'
            ? await fetchAudibleCoverImage(body.coverUrl, deps.fetchFn ?? fetch, c.req.raw.signal)
            : await fetchRemoteImage(body.coverUrl, deps.fetchFn ?? fetch, c.req.raw.signal);
        tempPath = join(tmpdir(), `match-cover-${id}-${Date.now()}${ext}`);
        writeFileSync(tempPath, bytes);

        const historyEnabled = getBookHistoryEnabled(deps.db);
        if (historyEnabled) {
          archiveBookCover(deps.config.coversDir, id, existing.coverPath, existing.coverHash);
        }

        const coverFilename = `${id}.jpg`;
        const cachedCoverPath = join(deps.config.coversDir, coverFilename);
        const ok = await extractAndResizeCover(tempPath, cachedCoverPath);
        if (!ok) {
          throw new Error('Failed to process downloaded cover image.');
        }

        if (getWriteSidecarCover(deps.db)) {
          const bookRootDir = getBookRootDir(deps.db, deps.config, existing);
          writeSidecarCover(bookRootDir, existing.relativePath, ext, bytes, cachedCoverPath);
        }

        const cachedMeta = inspectImageFile(cachedCoverPath);
        const coverHash = toCoverHashToken(cachedMeta?.sha256);
        const coverPaletteJson = await extractCoverPaletteJsonFromFile(cachedCoverPath);
        if (historyEnabled) {
          archiveBookCover(deps.config.coversDir, id, coverFilename, coverHash);
        }
        invalidateCoverThumbnail(deps.config.coversDir, id);
        const coverUpdatedAt = new Date().toISOString();
        deps.db
          .update(books)
          .set({
            coverPath: coverFilename,
            coverMime: cachedMeta?.mimeType ?? 'image/jpeg',
            coverHash,
            coverPaletteJson,
            coverUpdatedAt,
            updatedAt: coverUpdatedAt,
          })
          .where(eq(books.id, id))
          .run();

        coverUpdated = true;
      } catch (err) {
        coverError = err instanceof Error ? err.message : 'Failed to download Audible cover';
      } finally {
        if (tempPath) rmSync(tempPath, { force: true });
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
      sidecarWritten = syncBookSidecars(deps, [id]) > 0;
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

  const AudioIdentifyResultSchema = z
    .object({
      provider: z.enum(['gemini', 'openai_compatible']),
      model: z.string(),
      title: z.string().nullable(),
      subtitle: z.string().nullable(),
      authors: z.array(z.string()),
      narrators: z.array(z.string()),
      series: z.string().nullable(),
      seriesIndex: z.string().nullable(),
      publisher: z.string().nullable(),
      publishedYear: z.number().int().nullable(),
      abridged: z.boolean().nullable(),
      dramatized: z.boolean().nullable(),
      transcript: z.string(),
      elapsedMs: z.number().int().nonnegative(),
    })
    .openapi('BookAudioIdentifyResult');

  const identifyBookAudioRoute = createRoute({
    method: 'post',
    path: '/{id}/identify-audio',
    tags: ['Books'],
    summary: 'Identify book metadata by analyzing intro/outro audio clips (admin only)',
    security: [{ BearerAuth: [] }],
    middleware: [requireAdmin] as const,
    request: {
      params: z.object({ id: z.string().uuid() }),
    },
    responses: {
      200: {
        description: 'Extracted bibliographic metadata and transcript from audio intro/outro',
        content: { 'application/json': { schema: AudioIdentifyResultSchema } },
      },
      400: {
        description: 'Audio identification not enabled or invalid book audio',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      404: {
        description: 'Book not found',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      502: {
        description: 'Audio identification provider failed',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  router.openapi(identifyBookAudioRoute, async (c) => {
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

    const identifyAbort = combineAbortSignals(c.req.raw.signal, deps.shutdownSignal);
    try {
      const hints = loadAudioIdentifyLibraryHints(deps.db, { title: book.title });
      const result = await identifyAudiobookFromAudio({
        trackPaths: [safePaths[0]!, safePaths[safePaths.length - 1]!],
        totalDurationSec: book.durationSec > 0 ? book.durationSec : null,
        settings: audioSettings,
        hints,
        fetchFn: deps.fetchFn,
        signal: identifyAbort.signal,
      });
      if (result.transcript.trim().length > 0) {
        const nowIso = new Date().toISOString();
        deps.db
          .update(books)
          .set({
            audioTranscript: result.transcript.trim().slice(0, MAX_AUDIO_TRANSCRIPT_CHARS),
            metadataUpdatedAt: nowIso,
            updatedAt: nowIso,
          })
          .where(eq(books.id, book.id))
          .run();
        syncBookSidecars(deps, [book.id]);
      }
      return c.json(result, 200);
    } catch (err) {
      const msg =
        err instanceof AudioIdentifyError
          ? err.message
          : safeClientError(err, 'Audio intro identification failed');
      return c.json({ error: msg }, 502);
    } finally {
      identifyAbort.cleanup();
    }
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
      onTranscriptSaved: () => {
        syncBookSidecars(deps, [book.id]);
      },
    });
    return c.json(job, 202);
  });
}
