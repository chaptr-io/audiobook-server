import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { bookEbooks, books, tracks } from '../../db/schema';
import { getAutoMatchSettings, getGoogleBooksApiKey } from '../../lib/app-settings';
import {
  type AudibleBookMatch,
  combineTitleWithSeriesSearchPhrase,
  searchAudibleBooksWithMeta,
} from '../../lib/audible';
import {
  buildSuggestedSearchQueries,
  extractLocalSequenceInfo,
  type QuickMatchBookInput,
} from '../../lib/audible-match';
import { runAutoMatchForBook, searchAudibleAcrossRegions } from '../../lib/auto-match';
import {
  createInteractiveMatchScorer,
  formatMetadataProviderLabel,
  runExternalProviderFallbackCascade,
} from '../../lib/auto-match-fallback';
import { safeClientError } from '../../lib/error-response';
import {
  getMatchKey,
  type ProviderSearchRequestTrace,
  resolveAutoMatchProvidersForMedia,
  searchExternalMetadataProvider,
} from '../../lib/metadata-providers';
import { getUserHardcoverToken } from '../../services/hardcover-sync';
import { loadBookRelationsMap, splitNames } from '../../services/relations';
import type { AppDependencies, HonoEnv } from '../../types';
import {
  AudibleBookMatchSchema,
  AudibleMatchConfidenceSchema,
  AudibleRegionSchema,
  AudibleSearchInfoSchema,
  ErrorSchema,
  QuickMatchProviderSchema,
  SuggestedAudibleQuerySchema,
} from '../schemas';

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

export function registerBookMatchSearchRoutes(router: OpenAPIHono<HonoEnv>, deps: AppDependencies) {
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
}
