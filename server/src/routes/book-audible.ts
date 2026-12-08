import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { books, progress, tracks } from '../db/schema';
import {
  type AudibleBookMatch,
  type AudibleSearchAttemptInfo,
  enrichAudibleCandidates,
  fetchAudibleCoverImage,
  fetchRemoteImage,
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
import { invalidateCoverThumbnail } from '../lib/cover-thumbs';
import { extractAndResizeCover } from '../lib/ffprobe';
import { inspectImageFile } from '../lib/image-info';
import { getMatchKey, searchExternalMetadataProvider } from '../lib/metadata-providers';
import {
  filterTranslatorAuthors,
  normalizeAuthorNames,
  normalizeStringList,
  parsePublishedDateString,
  parseStringListJson,
  serializeStringListJson,
} from '../lib/metadata-utils';
import { serializeBookSummary, toCoverHashToken } from '../lib/serializers';
import {
  resolveSidecarMetadataPath,
  writeSidecarCover,
  writeSidecarMetadata,
} from '../lib/sidecar';
import { requireAdmin } from '../middleware/auth';
import { recordBookDiff } from '../services/book-history';
import { getBookRootDir } from '../services/libraries';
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
  BookSummarySchema,
  EmbedJobSchema,
  ErrorSchema,
  MetadataProviderSchema,
  SuggestedAudibleQuerySchema,
  UpdateBookMetadataSchema,
} from './schemas';

export const ApplyAudibleMatchSchema = UpdateBookMetadataSchema.extend({
  coverUrl: z.string().url().max(2000).nullable().optional(),
  embedAudio: z.boolean().optional().default(false),
  excludeTranslators: z.boolean().optional(),
  source: MetadataProviderSchema.optional().default('audible'),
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
      asin: z.string().trim().optional(),
      isbn: z.string().trim().optional(),
      region: AudibleRegionSchema.optional().default('us'),
      provider: MetadataProviderSchema.optional().default('audible'),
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
            embedJob: EmbedJobSchema.nullable(),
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
  },
});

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

export function registerBookAudibleRoutes(router: OpenAPIHono<HonoEnv>, deps: AppDependencies) {
  router.use('/audible/*', requireAdmin);

  router.openapi(audibleSearchRoute, async (c) => {
    const query = c.req.valid('query');
    if (!query.title && !query.author && !query.asin) {
      return c.json({ error: 'Provide at least a title, author, or ASIN to search Audible' }, 400);
    }

    const res = await searchAudibleBooksWithMeta(
      {
        title: query.title,
        author: query.author,
        asin: query.asin,
        region: query.region,
      },
      deps.fetchFn ?? fetch
    );

    return c.json(
      {
        items: res.items,
        searchInfo: {
          appliedTitle: res.info.appliedTitle,
          appliedAuthor: res.info.appliedAuthor,
          mode: res.info.mode,
          fallbackUsed: res.info.fallbackUsed,
          note: res.info.note,
          attempts: res.info.attempts,
        },
      },
      200
    );
  });

  router.use('/:id/match', requireAdmin);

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
        matchedMethod: null,
        matchedAt: null,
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
        sidecarWritten = writeSidecarMetadata(sidecarPath, {
          title: updatedBook.title,
          subtitle: updatedBook.subtitle,
          author: updatedBook.author,
          narrator: updatedBook.narrator,
          series: updatedBook.series,
          seriesIndex: updatedBook.seriesIndex,
          seriesList: (updatedRel?.seriesList ?? []).map((s) => ({
            name: s.name,
            sequence: s.sequence,
          })),
          publisher: updatedBook.publisher,
          description: updatedBook.description,
          publishedYear: updatedBook.publishedYear,
          publishedDate: updatedBook.publishedDate,
          genres: parseStringListJson(updatedBook.genresJson),
          tags: parseStringListJson(updatedBook.tagsJson),
          language: updatedBook.language,
          asin: updatedBook.asin,
          isbn: updatedBook.isbn,
          explicit: updatedBook.explicit,
          abridged: updatedBook.abridged,
          matchedSource: null,
          matchedMethod: null,
          matchedAt: null,
        });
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

    const matchInput: QuickMatchBookInput = {
      title: book.title,
      subtitle: book.subtitle,
      author: book.author,
      authors: existingAuthors,
      narrator: book.narrator,
      narrators: existingNarrators,
      series: book.series,
      seriesIndex: book.seriesIndex,
      seriesList: existingSeries,
      publishedYear: book.publishedYear,
      durationSec: book.durationSec,
      asin: book.asin,
      relativePath: book.relativePath,
      primaryTrackFilename: trackFilenames[0] ?? null,
      trackFilenames,
    };

    const suggestedQueries = buildSuggestedSearchQueries(matchInput);
    const fetchFn = deps.fetchFn ?? fetch;

    const scoreAndSort = (candidates: AudibleBookMatch[]) => {
      const scored = candidates.map((item) => ({
        item,
        scored: scoreAudibleCandidate(matchInput, item),
      }));
      scored.sort((a, b) => {
        if (b.scored.confidencePercent !== a.scored.confidencePercent) {
          return b.scored.confidencePercent - a.scored.confidencePercent;
        }
        return b.scored.score - a.scored.score;
      });
      const confidences: Record<string, AudibleMatchConfidenceDTO> = {};
      for (const entry of scored) {
        confidences[getMatchKey(entry.item)] = toConfidenceDTO(entry.scored);
      }
      return {
        items: scored.map((s) => s.item),
        confidences,
      };
    };

    if (query.provider !== 'audible') {
      const effectiveTitle =
        query.title ||
        (query.mode === 'auto' ? (suggestedQueries[0]?.title ?? book.title) : undefined);
      const effectiveAuthor =
        query.author ||
        (query.mode === 'auto'
          ? (suggestedQueries[0]?.author ?? existingAuthors[0] ?? book.author ?? undefined)
          : undefined);
      const effectiveIsbn =
        query.isbn || (query.mode === 'auto' ? (book.isbn ?? undefined) : undefined);

      if (!effectiveTitle && !effectiveAuthor && !effectiveIsbn) {
        return c.json({ error: 'Provide at least a title, author, or ISBN to search' }, 400);
      }

      let rawItems: AudibleBookMatch[];
      try {
        rawItems = await searchExternalMetadataProvider(query.provider, {
          title: effectiveTitle,
          author: effectiveAuthor,
          isbn: effectiveIsbn,
          region: query.region,
          limit: 12,
          fetchFn,
          googleBooksApiKey: deps.config.GOOGLE_BOOKS_API_KEY,
        });
      } catch (err) {
        return c.json(
          { error: err instanceof Error ? err.message : 'External metadata search failed' },
          400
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
            attempts: 1,
          },
        },
        200
      );
    }

    // Manual mode: honor explicit user inputs with query hygiene & fallback cascade
    if (query.mode === 'manual') {
      if (!query.title && !query.author && !query.asin) {
        return c.json(
          { error: 'Provide at least a title, author, or ASIN to search Audible' },
          400
        );
      }
      const res = await searchAudibleBooksWithMeta(
        {
          title: query.title,
          author: query.author,
          asin: query.asin,
          region: query.region,
          numResults: 10,
        },
        fetchFn
      );
      const ranked = scoreAndSort(res.items);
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
          },
        },
        200
      );
    }

    // Auto mode: smart book-aware search using DB metadata + filename/folder cues
    const directAsin = (query.asin?.trim() || book.asin?.trim() || '').toUpperCase();
    if (directAsin && /^[A-Z0-9]{10}$/.test(directAsin)) {
      const asinRes = await searchAudibleBooksWithMeta(
        { asin: directAsin, region: query.region },
        fetchFn
      );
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
              fallbackUsed: false,
              note: null,
              attempts: asinRes.info.attempts,
            },
          },
          200
        );
      }
    }

    const searchQueries = buildQuickMatchSearchQueries(matchInput);
    const MAX_AUTO_PASSES = 4;
    const plannedQueries = searchQueries.slice(0, MAX_AUTO_PASSES);
    const pooledByAsin = new Map<string, AudibleBookMatch>();
    const passByAsin = new Map<
      string,
      { query: AudibleSearchQuery; info: AudibleSearchAttemptInfo }
    >();
    let totalAttempts = 0;
    let lastInfo: AudibleSearchAttemptInfo | null = null;

    for (let passIdx = 0; passIdx < plannedQueries.length; passIdx++) {
      const q = plannedQueries[passIdx]!;
      const batchRes = await searchAudibleCatalog(
        {
          title: q.title,
          author: q.author,
          asin: q.asin,
          region: query.region,
          numResults: 10,
          preferKeywords: q.preferKeywords,
        },
        fetchFn
      );
      totalAttempts += batchRes.info.attempts;
      lastInfo = batchRes.info;

      for (const item of batchRes.items) {
        const key = item.asin.toUpperCase();
        if (!pooledByAsin.has(key)) {
          pooledByAsin.set(key, item);
          passByAsin.set(key, { query: q, info: batchRes.info });
        }
      }

      // Stop early once we have a high-confidence match (unless a series+number query
      // is still queued and the current top hit hasn't confirmed series/sequence yet)
      let bestConfidence = 0;
      let bestConfirmsSeriesOrSeq = false;
      for (const cand of pooledByAsin.values()) {
        const scored = scoreAudibleCandidate(matchInput, cand);
        if (!scored.disqualified && scored.confidencePercent > bestConfidence) {
          bestConfidence = scored.confidencePercent;
          bestConfirmsSeriesOrSeq =
            scored.sequenceStatus === 'match' ||
            (scored.seriesScore !== null && scored.seriesScore >= 0.7);
        }
      }
      const hasSeriesQueryRemaining = plannedQueries
        .slice(passIdx + 1)
        .some((nq) => nq.preferKeywords);
      if (bestConfidence >= 80 && (bestConfirmsSeriesOrSeq || !hasSeriesQueryRemaining)) {
        break;
      }
    }

    const rawPooled = Array.from(pooledByAsin.values());
    if (rawPooled.length === 0) {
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

    const enriched = await enrichAudibleCandidates(preRanked, query.region, fetchFn, undefined, 10);
    const ranked = scoreAndSort(enriched);

    const topAsin = ranked.items[0]?.asin.toUpperCase();
    const winningPass = topAsin ? passByAsin.get(topAsin) : undefined;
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
          matchedSource: body.source ?? 'audible',
          matchedMethod: 'manual',
          matchedAt: nowIso,
          updatedAt: nowIso,
        })
        .where(eq(books.id, id))
        .run();

      if (body.title !== undefined || body.asin !== undefined) {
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
            ? await fetchAudibleCoverImage(body.coverUrl, deps.fetchFn ?? fetch)
            : await fetchRemoteImage(body.coverUrl, deps.fetchFn ?? fetch);
        tempPath = join(tmpdir(), `match-cover-${id}-${Date.now()}${ext}`);
        writeFileSync(tempPath, bytes);

        const coverFilename = `${id}.jpg`;
        const cachedCoverPath = join(deps.config.coversDir, coverFilename);
        const ok = await extractAndResizeCover(tempPath, cachedCoverPath);
        if (!ok) {
          throw new Error('Failed to process downloaded cover image.');
        }

        const bookRootDir = getBookRootDir(deps.db, deps.config, existing);
        writeSidecarCover(bookRootDir, existing.relativePath, ext, bytes, cachedCoverPath);

        const cachedMeta = inspectImageFile(cachedCoverPath);
        const coverHash = toCoverHashToken(cachedMeta?.sha256);
        invalidateCoverThumbnail(deps.config.coversDir, id);
        deps.db
          .update(books)
          .set({
            coverPath: coverFilename,
            coverMime: cachedMeta?.mimeType ?? 'image/jpeg',
            coverHash,
            updatedAt: new Date().toISOString(),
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
      const bookRootDir = getBookRootDir(deps.db, deps.config, existing);
      const sidecarPath = resolveSidecarMetadataPath(bookRootDir, existing.relativePath);
      if (sidecarPath) {
        sidecarWritten = writeSidecarMetadata(sidecarPath, {
          title: updatedBook.title,
          subtitle: updatedBook.subtitle,
          author: updatedBook.author,
          narrator: updatedBook.narrator,
          series: updatedBook.series,
          seriesIndex: updatedBook.seriesIndex,
          seriesList: (updatedRel?.seriesList ?? []).map((s) => ({
            name: s.name,
            sequence: s.sequence,
          })),
          publisher: updatedBook.publisher,
          description: updatedBook.description,
          publishedYear: updatedBook.publishedYear,
          publishedDate: updatedBook.publishedDate,
          genres: parseStringListJson(updatedBook.genresJson),
          tags: parseStringListJson(updatedBook.tagsJson),
          language: updatedBook.language,
          asin: updatedBook.asin,
          isbn: updatedBook.isbn,
          explicit: updatedBook.explicit,
          abridged: updatedBook.abridged,
          matchedSource: updatedBook.matchedSource,
          matchedMethod: updatedBook.matchedMethod,
          matchedAt: updatedBook.matchedAt,
        });
      }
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
}
