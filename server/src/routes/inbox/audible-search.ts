import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { getAutoMatchSettings, getGoogleBooksApiKey } from '../../lib/app-settings';
import { type AudibleBookMatch, combineTitleWithSeriesSearchPhrase } from '../../lib/audible';
import { searchAudibleAcrossRegions } from '../../lib/auto-match';
import {
  createInteractiveMatchScorer,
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
import {
  canonicalizeAuthorList,
  canonicalizeNarratorList,
  loadCanonicalEntityCache,
} from '../../services/relations';
import type { AppDependencies, HonoEnv } from '../../types';
import {
  AudibleRegionSchema,
  ErrorSchema,
  InboxAudibleSearchResponseSchema,
  QuickMatchProviderSchema,
} from './schemas';

const audibleSearchInboxRoute = createRoute({
  method: 'get',
  path: '/audible-search',
  tags: ['Inbox'],
  summary: 'Search Audible catalog for matching a staged inbox audiobook (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    query: z.object({
      title: z.string().trim().optional(),
      author: z.string().trim().optional(),
      publisher: z.string().trim().optional(),
      series: z.string().trim().optional(),
      seriesIndex: z.string().trim().optional(),
      asin: z.string().trim().optional(),
      isbn: z.string().trim().optional(),
      durationSec: z.coerce.number().nonnegative().optional(),
      narrators: z.string().trim().optional(),
      explicitNarrator: z.enum(['true', 'false']).optional(),
      relativePath: z.string().trim().optional(),
      region: AudibleRegionSchema.optional().default('us'),
      provider: QuickMatchProviderSchema.optional().default('auto'),
      mediaType: z.enum(['audiobook', 'ebook']).optional(),
    }),
  },
  responses: {
    200: {
      description: 'Audible search results',
      content: { 'application/json': { schema: InboxAudibleSearchResponseSchema } },
    },
    502: {
      description: 'Upstream metadata provider failed',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    400: {
      description: 'Missing search query',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'Server scan cache is cold; client should resend full items array',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

export function registerInboxAudibleSearchRoutes(
  router: OpenAPIHono<HonoEnv>,
  deps: AppDependencies
): void {
  router.openapi(audibleSearchInboxRoute, async (c) => {
    const {
      title,
      author,
      publisher,
      series,
      seriesIndex,
      asin,
      isbn,
      durationSec,
      narrators,
      explicitNarrator,
      relativePath,
      region,
      provider,
      mediaType,
    } = c.req.valid('query');
    const isEbookOnly = mediaType === 'ebook';
    const cleanTitle = title?.trim() || undefined;
    const cleanAuthor = author?.trim() || undefined;
    const cleanPublisher = publisher?.trim() || undefined;
    const cleanSeries = series?.trim() || undefined;
    const cleanSeriesIndex = seriesIndex?.trim() || undefined;
    const externalQueryTitle =
      combineTitleWithSeriesSearchPhrase(cleanTitle, cleanSeries, cleanSeriesIndex) || undefined;
    const cleanAsin = asin?.trim() || undefined;
    const cleanIsbn = isbn?.trim() || undefined;
    const parsedNarrators = narrators
      ? narrators
          .split(/[,;]+/)
          .map((n) => n.trim())
          .filter(Boolean)
      : [];
    const cleanNarrator = parsedNarrators[0];
    const isExplicitNarrator = explicitNarrator === 'true' && parsedNarrators.length > 0;
    const fetchFn = deps.fetchFn ?? fetch;
    const requestSignal = c.req.raw.signal;

    const scoreBookInput = {
      title: cleanTitle ?? '',
      author: cleanAuthor ?? null,
      authors: cleanAuthor ? [cleanAuthor] : [],
      narrator: isEbookOnly ? null : parsedNarrators.length > 0 ? parsedNarrators.join(', ') : null,
      narrators: isEbookOnly ? [] : parsedNarrators,
      explicitNarrator: isEbookOnly ? false : isExplicitNarrator,
      series: cleanSeries ?? null,
      seriesIndex: cleanSeriesIndex ?? null,
      durationSec: isEbookOnly
        ? null
        : typeof durationSec === 'number' && durationSec > 0
          ? durationSec
          : null,
      relativePath: relativePath?.trim() || cleanTitle || '',
      asin: cleanAsin ?? null,
    };

    const autoMatchSettings = getAutoMatchSettings(deps.db);

    const interactiveScorer = createInteractiveMatchScorer({
      scoreInput: scoreBookInput,
      sortMode: 'score_only',
      skipSort: !cleanTitle && !cleanAuthor && !cleanNarrator && !cleanSeries,
      confidenceKey: (item) => `${item.source}:${getMatchKey(item)}`,
    });
    const getScored = interactiveScorer.getScore;
    const scoreItems = interactiveScorer.sortCandidates;

    const formatSearchPayload = (rankedItems: AudibleBookMatch[]) => {
      const entityCache = loadCanonicalEntityCache(deps.db);
      return interactiveScorer.rankAndFormat(rankedItems, (item) => ({
        ...item,
        authors: canonicalizeAuthorList(item.authors, entityCache),
        narrators: canonicalizeNarratorList(item.narrators, entityCache),
      }));
    };

    const isConfidentMatch = (items: AudibleBookMatch[], threshold: number): boolean => {
      const top = items[0];
      if (!top) return false;
      if (!cleanTitle && !cleanAuthor) return true;
      const scored = getScored(top);
      return (
        !scored.disqualified &&
        scored.sequenceStatus !== 'conflict' &&
        scored.confidencePercent >= threshold
      );
    };

    if (provider !== 'audible' && provider !== 'auto') {
      if (!externalQueryTitle && !cleanAuthor && !cleanIsbn && !cleanAsin) {
        return c.json({ error: 'Provide a title, author, series, ISBN, or ASIN to search' }, 400);
      }
      const providerRequests: ProviderSearchRequestTrace[] = [];
      try {
        const googleBooksApiKey = getGoogleBooksApiKey(deps.db, deps.config).apiKey ?? undefined;
        const hardcoverToken =
          getUserHardcoverToken(deps.db, deps.config, c.get('auth').userId) ?? undefined;
        let rawItems = await searchExternalMetadataProvider(provider, {
          title: externalQueryTitle,
          author: cleanAuthor,
          isbn: cleanIsbn,
          asin: cleanAsin,
          durationSec: isEbookOnly ? null : (scoreBookInput.durationSec ?? null),
          region,
          limit: 12,
          fetchFn,
          signal: requestSignal,
          googleBooksApiKey,
          hardcoverToken,
          preferEbookEdition: isEbookOnly,
          onRequest: (trace) => providerRequests.push(trace),
        });
        if (rawItems.length === 0 && cleanIsbn && externalQueryTitle && !requestSignal.aborted) {
          rawItems = await searchExternalMetadataProvider(provider, {
            title: externalQueryTitle,
            author: cleanAuthor,
            durationSec: isEbookOnly ? null : (scoreBookInput.durationSec ?? null),
            region,
            limit: 12,
            fetchFn,
            signal: requestSignal,
            googleBooksApiKey,
            hardcoverToken,
            preferEbookEdition: isEbookOnly,
            onRequest: (trace) => providerRequests.push(trace),
          });
        }
        const rankedItems = scoreItems(rawItems);
        const formatted = formatSearchPayload(rankedItems);
        return c.json(
          {
            items: formatted.items,
            confidences: formatted.confidences,
            searchInfo: {
              appliedTitle: externalQueryTitle ?? '',
              appliedAuthor: cleanAuthor ?? '',
              mode: 'title' as const,
              fallbackUsed: false,
              note: null,
              attempts: Math.max(1, providerRequests.length),
              requests: providerRequests,
            },
          },
          200
        );
      } catch (err) {
        return c.json(
          {
            error: safeClientError(err, 'External metadata search failed', {
              logContext: 'inbox-metadata-search',
              nodeEnv: deps.config.NODE_ENV,
            }),
          },
          502
        );
      }
    }

    const hasIsbnOnlyAuto =
      provider === 'auto' &&
      !cleanTitle &&
      !cleanAuthor &&
      !cleanPublisher &&
      !cleanSeries &&
      !cleanAsin &&
      !cleanNarrator &&
      Boolean(cleanIsbn);
    if (
      !cleanTitle &&
      !cleanAuthor &&
      !cleanPublisher &&
      !cleanSeries &&
      !cleanAsin &&
      !cleanNarrator &&
      !hasIsbnOnlyAuto
    ) {
      return c.json(
        {
          error: 'Provide a title, author, narrator, publisher, series, or ASIN to search Audible',
        },
        400
      );
    }

    const runAutoFallbacks = async (
      baseAttempts: number,
      initialItems: AudibleBookMatch[],
      initialRequests: ProviderSearchRequestTrace[],
      asPrimaryEbook = false
    ) => {
      const hardcoverToken =
        getUserHardcoverToken(deps.db, deps.config, c.get('auth').userId) ?? undefined;
      const googleBooksApiKey = getGoogleBooksApiKey(deps.db, deps.config).apiKey ?? undefined;
      const autoSettings = getAutoMatchSettings(deps.db);
      const cascade = await runExternalProviderFallbackCascade({
        autoSettings,
        isEbookOnly,
        title: externalQueryTitle,
        author: cleanAuthor,
        isbn: cleanIsbn,
        asin: cleanAsin,
        region,
        limit: 12,
        fetchFn,
        signal: requestSignal,
        googleBooksApiKey,
        hardcoverToken,
        baseAttempts,
        initialItems,
        requests: initialRequests,
        isConfident: (extItems) =>
          isConfidentMatch(scoreItems(extItems), autoSettings.confidentMatchThreshold),
      });
      if (!cascade) return null;
      const { pooled, attempts } = cascade;
      const rankedPooled = scoreItems(pooled);
      const formatted = formatSearchPayload(rankedPooled);
      return {
        items: formatted.items,
        confidences: formatted.confidences,
        searchInfo: {
          appliedTitle: cleanTitle ?? cleanIsbn ?? '',
          appliedAuthor: cleanAuthor ?? '',
          mode: 'title' as const,
          fallbackUsed: !asPrimaryEbook,
          note: asPrimaryEbook ? null : 'Searched fallback providers',
          attempts,
          requests: initialRequests,
        },
      };
    };

    if (hasIsbnOnlyAuto) {
      const isbnRequests: ProviderSearchRequestTrace[] = [];
      const fallbackRes = await runAutoFallbacks(0, [], isbnRequests, isEbookOnly);
      if (fallbackRes) {
        return c.json(fallbackRes, 200);
      }
      return c.json(
        {
          items: [],
          confidences: {},
          searchInfo: {
            appliedTitle: cleanIsbn ?? '',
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

    if (provider === 'auto') {
      const hardcoverToken =
        getUserHardcoverToken(deps.db, deps.config, c.get('auth').userId) ?? undefined;
      const configuredProviders = resolveAutoMatchProvidersForMedia(
        autoMatchSettings,
        Boolean(hardcoverToken),
        isEbookOnly ? 'ebook' : 'audiobook'
      );
      if (!configuredProviders.includes('audible')) {
        const extRequests: ProviderSearchRequestTrace[] = [];
        const extRes = await runAutoFallbacks(0, [], extRequests, isEbookOnly);
        if (extRes) {
          return c.json(extRes, 200);
        }
        return c.json(
          {
            items: [],
            confidences: {},
            searchInfo: {
              appliedTitle: externalQueryTitle ?? cleanIsbn ?? '',
              appliedAuthor: cleanAuthor ?? '',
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
        title: cleanTitle,
        author: cleanAuthor,
        narrator: cleanNarrator,
        publisher: cleanPublisher,
        series: cleanSeries,
        seriesIndex: cleanSeriesIndex,
        asin: cleanAsin,
        primaryRegion: region,
        numResults: 10,
        scoreBookInput,
        confidentThreshold: autoMatchSettings.confidentMatchThreshold,
        allowRegionFallback: provider === 'auto',
        enrichWithAudnexus: autoMatchSettings.enrichAudibleWithAudnexus,
        fetchFn,
        signal: requestSignal,
      });
    } catch (err) {
      const safeMsg = safeClientError(err, 'Audible search failed');
      if (provider === 'auto') {
        res = {
          items: [] as AudibleBookMatch[],
          info: {
            originalTitle: cleanTitle ?? '',
            originalAuthor: cleanAuthor ?? '',
            appliedTitle: cleanTitle ?? '',
            appliedAuthor: cleanAuthor ?? '',
            mode: 'title' as const,
            fallbackUsed: true,
            reason: 'raw_fallback' as const,
            note: safeMsg,
            attempts: 0,
            requests: [] as ProviderSearchRequestTrace[],
          },
        };
      } else {
        return c.json({ error: safeMsg }, 502);
      }
    }
    const rankedAudible = scoreItems(res.items);
    const allRequests: ProviderSearchRequestTrace[] = [...(res.info.requests ?? [])];
    if (provider === 'auto') {
      if (!isConfidentMatch(rankedAudible, autoMatchSettings.confidentMatchThreshold)) {
        const fallbackRes = await runAutoFallbacks(res.info.attempts, res.items, allRequests);
        if (fallbackRes) {
          return c.json(fallbackRes, 200);
        }
      }
    }
    const formatted = formatSearchPayload(rankedAudible);
    return c.json(
      {
        items: formatted.items,
        confidences: formatted.confidences,
        searchInfo: {
          ...res.info,
          requests: allRequests,
        },
      },
      200
    );
  });
}
