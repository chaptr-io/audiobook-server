import { type AutoMatchSettings, DEFAULT_AUTO_MATCH_SETTINGS } from './app-settings';
import {
  type AudibleBookMatch,
  type AudibleCatalogSearchResult,
  type AudibleRateLimitGate,
  type AudibleRateLimitWaitInfo,
  type AudibleRegion,
  type AudibleSearchAttemptInfo,
  enrichAudibleCandidate,
  type FetchLike,
  searchAudibleCatalog,
} from './audible';
import {
  type AudibleSearchQuery,
  buildQuickMatchSearchQueries,
  pickBestAudibleMatch,
  type QuickMatchBookInput,
  scoreAudibleCandidate,
} from './audible-match';
import {
  formatMetadataProviderLabel,
  isCleanAudibleCandidateScore,
  prependDirectDbSearchQuery,
} from './auto-match-fallback';
import { createAbortError, isAbortError } from './ffprobe';
import {
  getMatchKey,
  type MetadataProvider,
  type ProviderSearchRequestTrace,
  resolveAutoMatchProvidersForMedia,
  searchExternalMetadataProvider,
} from './metadata-providers';

export type AutoMatchProviderOption = 'auto' | MetadataProvider;

const LANGUAGE_LOCALE_TO_AUDIBLE_REGION: Record<string, AudibleRegion> = {
  'en-us': 'us',
  'en-gb': 'uk',
  'en-uk': 'uk',
  'en-au': 'au',
  'en-ca': 'ca',
  'en-in': 'in',
  de: 'de',
  deu: 'de',
  ger: 'de',
  german: 'de',
  deutsch: 'de',
  fr: 'fr',
  fra: 'fr',
  fre: 'fr',
  french: 'fr',
  francais: 'fr',
  français: 'fr',
  es: 'es',
  spa: 'es',
  spanish: 'es',
  espanol: 'es',
  español: 'es',
  it: 'it',
  ita: 'it',
  italian: 'it',
  italiano: 'it',
  ja: 'jp',
  jp: 'jp',
  jpn: 'jp',
  japanese: 'jp',
  hi: 'in',
  hin: 'in',
  hindi: 'in',
};

const ENGLISH_SIBLING_REGIONS: Partial<Record<AudibleRegion, readonly AudibleRegion[]>> = {
  us: ['uk', 'au', 'ca'],
  uk: ['us', 'au', 'ca'],
  au: ['uk', 'us', 'ca'],
  ca: ['us', 'uk', 'au'],
  in: ['uk', 'us', 'au'],
};

/**
 * Resolves the ordered list of Audible regions to try during auto-match.
 * Language tags (e.g. `de`, `fr`, `en-GB`) promote their matching storefront to
 * the front; English / unspecified books start with `primaryRegion` and fall
 * back to English sibling storefronts only when the primary region misses or
 * has a narrator/duration mismatch.
 */
export function resolveAudibleRegionSearchOrder(
  primaryRegion: AudibleRegion,
  language?: string | null
): AudibleRegion[] {
  const ordered: AudibleRegion[] = [];
  const push = (r: AudibleRegion) => {
    if (!ordered.includes(r)) ordered.push(r);
  };

  const rawLang = language?.trim().toLowerCase().replace(/_/g, '-') ?? '';
  const langExact = rawLang ? LANGUAGE_LOCALE_TO_AUDIBLE_REGION[rawLang] : undefined;
  const langBase = rawLang.split('-')[0] ?? '';
  const langFromBase = langBase ? LANGUAGE_LOCALE_TO_AUDIBLE_REGION[langBase] : undefined;
  const languageRegion = langExact ?? langFromBase;

  if (languageRegion) {
    push(languageRegion);
  }
  push(primaryRegion);

  const isExplicitNonEnglish =
    Boolean(languageRegion) &&
    languageRegion !== 'us' &&
    languageRegion !== 'uk' &&
    languageRegion !== 'au' &&
    languageRegion !== 'ca' &&
    languageRegion !== 'in';

  if (!isExplicitNonEnglish) {
    for (const sibling of ENGLISH_SIBLING_REGIONS[languageRegion ?? primaryRegion] ?? [
      'us',
      'uk',
    ]) {
      push(sibling);
    }
  }

  return ordered;
}

/**
 * Searches Audible (with Audnexus enrichment) starting in `primaryRegion` and,
 * when `allowRegionFallback` is true (e.g. `provider === 'auto'`), lazily probes
 * sibling Audible storefronts before callers fall back to non-Audible providers
 * like Hardcover or Apple Books.
 */
export async function searchAudibleAcrossRegions(params: {
  title?: string;
  author?: string;
  narrator?: string;
  publisher?: string;
  series?: string;
  seriesIndex?: string;
  asin?: string;
  primaryRegion: AudibleRegion;
  language?: string | null;
  numResults?: number;
  scoreBookInput: QuickMatchBookInput;
  confidentThreshold: number;
  allowRegionFallback: boolean;
  enrichWithAudnexus?: boolean;
  fetchFn: FetchLike;
  signal?: AbortSignal;
}): Promise<AudibleCatalogSearchResult> {
  const {
    title,
    author,
    narrator,
    publisher,
    series,
    seriesIndex,
    asin,
    primaryRegion,
    language,
    numResults = 10,
    scoreBookInput,
    confidentThreshold,
    allowRegionFallback,
    fetchFn,
    signal,
  } = params;

  const regions = allowRegionFallback
    ? resolveAudibleRegionSearchOrder(primaryRegion, language)
    : [primaryRegion];

  const pooled: AudibleBookMatch[] = [];
  const seenKeys = new Set<string>();
  let totalAttempts = 0;
  let lastInfo: AudibleCatalogSearchResult['info'] | null = null;
  const allRequests: NonNullable<AudibleCatalogSearchResult['info']['requests']> = [];

  const hasCleanConfidentMatch = (items: AudibleBookMatch[]): boolean => {
    for (const cand of items) {
      const scored = scoreAudibleCandidate(scoreBookInput, cand);
      if (isCleanAudibleCandidateScore(scored, confidentThreshold)) {
        return true;
      }
    }
    return false;
  };

  for (const targetRegion of regions) {
    if (signal?.aborted) {
      throw createAbortError('Audible search cancelled');
    }
    const res = await searchAudibleCatalog(
      {
        title,
        author,
        narrator,
        publisher,
        series,
        seriesIndex,
        asin,
        region: targetRegion,
        numResults,
        enrichWithAudnexus: false,
      },
      fetchFn,
      signal
    );
    totalAttempts += res.info.attempts;
    lastInfo = res.info;
    if (res.info.requests?.length) {
      allRequests.push(...res.info.requests);
    }

    for (const item of res.items) {
      const key = `${item.region}:${item.asin.toUpperCase()}`;
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        pooled.push(item);
      }
    }

    if (res.info.rateLimited || hasCleanConfidentMatch(pooled)) {
      break;
    }
  }

  // Enrich top N pooled Audible candidates once instead of up to 10 per region
  let finalItems = pooled;
  if (pooled.length > 0 && params.enrichWithAudnexus !== false) {
    const topToEnrich = [...pooled]
      .sort(
        (a, b) =>
          scoreAudibleCandidate(scoreBookInput, b).score -
          scoreAudibleCandidate(scoreBookInput, a).score
      )
      .slice(0, Math.min(numResults, 8));
    const enrichedList = await Promise.all(
      topToEnrich.map((cand) => enrichAudibleCandidate(cand, cand.region, fetchFn, signal))
    );
    const enrichedByKey = new Map(
      enrichedList.map((item) => [`${item.region}:${item.asin.toUpperCase()}`, item])
    );
    finalItems = pooled.map(
      (item) => enrichedByKey.get(`${item.region}:${item.asin.toUpperCase()}`) ?? item
    );
  }

  return {
    items: finalItems,
    info: {
      ...(lastInfo ?? {
        originalTitle: title ?? '',
        originalAuthor: author ?? '',
        appliedTitle: title ?? '',
        appliedAuthor: author ?? '',
        mode: 'title' as const,
        fallbackUsed: false,
        reason: 'direct' as const,
        note: null,
        attempts: 0,
      }),
      attempts: totalAttempts,
      fallbackUsed: Boolean(lastInfo?.fallbackUsed) || (regions.length > 1 && totalAttempts > 1),
      requests: allRequests,
    },
  };
}

export interface RunAutoMatchParams {
  input: QuickMatchBookInput;
  region: AudibleRegion;
  fetchFn: FetchLike;
  signal?: AbortSignal;
  abortMessage?: string;
  isbn?: string | null;
  mediaType?: 'audiobook' | 'ebook';
  googleBooksApiKey?: string;
  hardcoverToken?: string;
  provider?: AutoMatchProviderOption;
  autoMatchSettings?: AutoMatchSettings;
  audibleRateLimitGate?: AudibleRateLimitGate;
  maxAudibleRateLimitRetries?: number;
  onAudibleRateLimitWait?: (info: AudibleRateLimitWaitInfo) => void;
  onBeforeEnrich?: () => void;
  onStatus?: (detail: string) => void;
  /** How many top Audible candidates to enrich via Audnexus (default 1 for Quick Match; interactive Match uses 10). */
  enrichTopN?: number;
  /** Optional cap on Audible auto-search query passes per primary region. */
  maxAutoPasses?: number;
  /** When true and a single non-Audible provider is explicitly requested, rethrow upstream errors instead of swallowing them. */
  throwOnSingleProviderError?: boolean;
}

export interface RunAutoMatchResult {
  match: AudibleBookMatch | null;
  confidence: number | null;
  breakdown: string | null;
  candidates: AudibleBookMatch[];
  requests: ProviderSearchRequestTrace[];
  attempts: number;
  appliedTitle: string;
  appliedAuthor: string;
  appliedMode: 'asin' | 'title' | 'keywords';
  fallbackUsed: boolean;
  winningProvider: MetadataProvider | null;
  winningPass: { query: AudibleSearchQuery; info: AudibleSearchAttemptInfo } | null;
}

function formatProviderLabel(provider: MetadataProvider): string {
  return formatMetadataProviderLabel(provider) ?? provider;
}

/**
 * Unified auto-match runner shared by Quick Match and Inbox Auto Quick Match.
 *
 * Searches enabled providers in configured order:
 * - Immediately stops when a provider returns a match >= `confidentMatchThreshold`.
 * - Keeps checking subsequent providers if a match is only between `minConfidence`
 *   and `confidentMatchThreshold`, falling back to the highest-scoring match >= `minConfidence`.
 */
export async function runAutoMatchForBook(params: RunAutoMatchParams): Promise<RunAutoMatchResult> {
  const {
    input,
    region,
    fetchFn,
    signal,
    abortMessage = 'Quick match cancelled',
    isbn,
    mediaType = 'audiobook',
    googleBooksApiKey,
    hardcoverToken,
    provider = 'auto',
    autoMatchSettings = DEFAULT_AUTO_MATCH_SETTINGS,
    audibleRateLimitGate,
    maxAudibleRateLimitRetries = 3,
    onAudibleRateLimitWait,
    onBeforeEnrich,
    onStatus,
    enrichTopN = 1,
    maxAutoPasses,
    throwOnSingleProviderError = false,
  } = params;

  const isAuto = provider === 'auto';
  const minConfidence = autoMatchSettings.minConfidence;
  const minScore = Math.max(0, Math.min(1, minConfidence / 100));
  const confidentThreshold = autoMatchSettings.confidentMatchThreshold;
  const isEbookOnly = mediaType === 'ebook';
  const providersToSearch: MetadataProvider[] = isAuto
    ? resolveAutoMatchProvidersForMedia(autoMatchSettings, Boolean(hardcoverToken), mediaType)
    : [provider];

  const allQueries = prependDirectDbSearchQuery(input, buildQuickMatchSearchQueries(input));
  const queries = maxAutoPasses ? allQueries.slice(0, maxAutoPasses) : allQueries;
  const externalQueries: Array<{ title: string; author?: string }> = [];
  const seenExternalQueryKeys = new Set<string>();
  for (const q of allQueries) {
    if (q.asin && !q.title) continue;
    const title = q.title.trim();
    if (!title) continue;
    const author = q.author?.trim() || undefined;
    const key = `${title.toLowerCase()}::${(author ?? '').toLowerCase()}`;
    if (seenExternalQueryKeys.has(key)) continue;
    seenExternalQueryKeys.add(key);
    externalQueries.push({ title, author });
    if (externalQueries.length >= 3) break;
  }
  if (externalQueries.length === 0) {
    externalQueries.push({
      title: input.title,
      author: input.authors?.[0] ?? input.author ?? undefined,
    });
  }

  let bestMatch: {
    candidate: AudibleBookMatch;
    score: number;
    confidencePercent: number;
    breakdown: string;
  } | null = null;
  const pooledCandidates: AudibleBookMatch[] = [];
  const seenKeys = new Set<string>();
  const requests: ProviderSearchRequestTrace[] = [];
  const passByKey = new Map<
    string,
    { query: AudibleSearchQuery; info: AudibleSearchAttemptInfo }
  >();
  let totalAttempts = 0;
  let lastAudibleInfo: AudibleSearchAttemptInfo | null = null;
  let lastExternalQuery: { title: string; author?: string } | null = null;
  let fallbackUsed = false;
  let winningProvider: MetadataProvider | null = null;

  for (const activeProvider of providersToSearch) {
    if (signal?.aborted) {
      throw createAbortError(abortMessage);
    }

    let providerPick: AudibleBookMatch | null = null;

    if (activeProvider === 'audible') {
      const audibleCandidates: AudibleBookMatch[] = [];
      const seenAudibleKeys = new Set<string>();
      const audibleRegions = resolveAudibleRegionSearchOrder(region, input.language);

      const primaryLocalNarrator =
        input.narrators?.map((n) => n.trim()).find(Boolean) ??
        input.narrator
          ?.split(/[,;]+/)
          .map((n) => n.trim())
          .find(Boolean);

      const isCleanAudibleMatch = (cand: AudibleBookMatch | null): boolean => {
        if (!cand) return false;
        const scored = scoreAudibleCandidate(input, cand, minScore);
        return isCleanAudibleCandidateScore(scored, isAuto ? confidentThreshold : 0, {
          ignoreDisqualified: true,
        });
      };

      const addAudibleItems = (
        items: AudibleBookMatch[],
        pass?: { query: AudibleSearchQuery; info: AudibleSearchAttemptInfo }
      ) => {
        for (const item of items) {
          const regionKey = `${item.region}:${item.asin.toUpperCase()}`;
          if (!seenAudibleKeys.has(regionKey)) {
            seenAudibleKeys.add(regionKey);
            audibleCandidates.push(item);
            if (pass) {
              passByKey.set(regionKey, pass);
            }
          }
          if (!seenKeys.has(regionKey)) {
            seenKeys.add(regionKey);
            pooledCandidates.push(item);
          }
        }
      };

      for (let regionIdx = 0; regionIdx < audibleRegions.length; regionIdx++) {
        const targetRegion = audibleRegions[regionIdx]!;
        if (signal?.aborted) {
          throw createAbortError(abortMessage);
        }

        let regionRateLimited = false;
        let regionPick: AudibleBookMatch | null = null;

        if (input.asin && input.asin.trim().length > 0) {
          onStatus?.(`Searching Audible (${targetRegion.toUpperCase()}) by ASIN`);
          try {
            const asinRes = await searchAudibleCatalog(
              {
                asin: input.asin.trim(),
                region: targetRegion,
                rateLimitGate: audibleRateLimitGate,
                maxRateLimitRetries: maxAudibleRateLimitRetries,
                onRateLimitWait: onAudibleRateLimitWait,
                enrichWithAudnexus: !isAuto || autoMatchSettings.enrichAudibleWithAudnexus,
              },
              fetchFn,
              signal
            );
            totalAttempts += asinRes.info.attempts;
            lastAudibleInfo = asinRes.info;
            if (asinRes.info.requests?.length) {
              requests.push(...asinRes.info.requests);
            }
            if (regionIdx > 0 && asinRes.items.length > 0) {
              fallbackUsed = true;
            }
            if (asinRes.info.rateLimited) {
              regionRateLimited = true;
            }
            addAudibleItems(asinRes.items, {
              query: { title: input.title, asin: input.asin.trim() },
              info: asinRes.info,
            });
            regionPick = pickBestAudibleMatch(input, asinRes.items, minConfidence);
          } catch (err) {
            if (isAbortError(err) || signal?.aborted) throw err;
            if (throwOnSingleProviderError && !isAuto) throw err;
          }
        }

        if (!regionPick && !regionRateLimited) {
          // On fallback regions, pass the local narrator when available so Audible
          // surfaces that narrator's regional edition directly.
          const fallbackNarrator = regionIdx > 0 ? primaryLocalNarrator : undefined;
          const regionQueries = regionIdx === 0 ? queries : queries.slice(0, 2);

          for (let passIdx = 0; passIdx < regionQueries.length; passIdx++) {
            const q = regionQueries[passIdx]!;
            if (signal?.aborted) {
              throw createAbortError(abortMessage);
            }
            onStatus?.(
              regionQueries.length > 1
                ? `Searching Audible (${targetRegion.toUpperCase()}) ${passIdx + 1}/${regionQueries.length}`
                : `Searching Audible (${targetRegion.toUpperCase()})`
            );
            let batchRes: AudibleCatalogSearchResult;
            try {
              batchRes = await searchAudibleCatalog(
                {
                  title: q.title,
                  author: q.author,
                  narrator: passIdx === 0 ? fallbackNarrator : undefined,
                  asin: q.asin,
                  region: targetRegion,
                  numResults: 12,
                  preferKeywords: q.preferKeywords,
                  rateLimitGate: audibleRateLimitGate,
                  maxRateLimitRetries: maxAudibleRateLimitRetries,
                  onRateLimitWait: onAudibleRateLimitWait,
                  enrichWithAudnexus: false,
                },
                fetchFn,
                signal
              );
            } catch (err) {
              if (isAbortError(err) || signal?.aborted) throw err;
              if (throwOnSingleProviderError && !isAuto) throw err;
              break;
            }
            totalAttempts += batchRes.info.attempts;
            lastAudibleInfo = batchRes.info;
            if (batchRes.info.requests?.length) {
              requests.push(...batchRes.info.requests);
            }
            if (batchRes.info.rateLimited) {
              regionRateLimited = true;
              break;
            }
            if ((regionIdx > 0 || passIdx > 0) && batchRes.items.length > 0) {
              fallbackUsed = true;
            }
            addAudibleItems(batchRes.items, { query: q, info: batchRes.info });
            const bestSoFar = pickBestAudibleMatch(input, audibleCandidates, minConfidence);
            if (bestSoFar) {
              const bestScored = scoreAudibleCandidate(input, bestSoFar, minScore);
              const confirmsSeriesOrSeq =
                bestScored.sequenceStatus === 'match' ||
                (bestScored.seriesScore !== null && bestScored.seriesScore >= 0.7);
              const hasSeriesQueryRemaining = regionQueries
                .slice(passIdx + 1)
                .some((nq) => nq.preferKeywords);
              const satisfied =
                regionIdx === 0
                  ? isCleanAudibleMatch(bestSoFar) &&
                    (confirmsSeriesOrSeq || !hasSeriesQueryRemaining)
                  : isCleanAudibleMatch(bestSoFar);
              if (satisfied) {
                regionPick = bestSoFar;
                break;
              }
            }
          }
        }

        const bestAcrossRegions = pickBestAudibleMatch(input, audibleCandidates, minConfidence);
        if (isCleanAudibleMatch(bestAcrossRegions) || regionRateLimited) {
          providerPick = bestAcrossRegions;
          break;
        }
      }

      if (!providerPick && audibleCandidates.length > 0) {
        providerPick = pickBestAudibleMatch(input, audibleCandidates, minConfidence);
      }
    } else {
      const providerCandidates: AudibleBookMatch[] = [];
      const seenProviderKeys = new Set<string>();
      for (let qIdx = 0; qIdx < externalQueries.length; qIdx++) {
        if (signal?.aborted) {
          throw createAbortError(abortMessage);
        }
        const extQuery = externalQueries[qIdx]!;
        const providerLabel = formatProviderLabel(activeProvider);
        onStatus?.(
          externalQueries.length > 1
            ? `Searching ${providerLabel} ${qIdx + 1}/${externalQueries.length}`
            : `Searching ${providerLabel}`
        );
        try {
          totalAttempts += 1;
          lastExternalQuery = extQuery;
          let extItems = await searchExternalMetadataProvider(activeProvider, {
            title: extQuery.title,
            author: extQuery.author,
            isbn: qIdx === 0 ? (isbn ?? undefined) : undefined,
            asin: qIdx === 0 ? (input.asin ?? undefined) : undefined,
            durationSec: isEbookOnly ? null : (input.durationSec ?? null),
            region,
            limit: 10,
            fetchFn,
            signal,
            googleBooksApiKey,
            hardcoverToken,
            preferEbookEdition: isEbookOnly,
            onRequest: (trace) => requests.push(trace),
          });
          // If an ISBN search returned 0 results and we have a title, retry by title+author
          if (extItems.length === 0 && qIdx === 0 && isbn && extQuery.title) {
            totalAttempts += 1;
            extItems = await searchExternalMetadataProvider(activeProvider, {
              title: extQuery.title,
              author: extQuery.author,
              durationSec: isEbookOnly ? null : (input.durationSec ?? null),
              region,
              limit: 10,
              fetchFn,
              signal,
              googleBooksApiKey,
              hardcoverToken,
              preferEbookEdition: isEbookOnly,
              onRequest: (trace) => requests.push(trace),
            });
          }
          if (extItems.length > 0) {
            if (qIdx > 0 || activeProvider !== providersToSearch[0]) {
              fallbackUsed = true;
            }
            if (!winningProvider) {
              winningProvider = activeProvider;
            }
          }
          for (const item of extItems) {
            const key = `${item.source}:${getMatchKey(item).toUpperCase()}`;
            if (!seenProviderKeys.has(key)) {
              seenProviderKeys.add(key);
              providerCandidates.push(item);
            }
            if (!seenKeys.has(key)) {
              seenKeys.add(key);
              pooledCandidates.push(item);
            }
          }
          const bestSoFar = pickBestAudibleMatch(input, providerCandidates, minConfidence);
          if (bestSoFar) {
            providerPick = bestSoFar;
            const bestScored = scoreAudibleCandidate(input, bestSoFar, minScore);
            if (!isAuto || bestScored.confidencePercent >= confidentThreshold) {
              winningProvider = activeProvider;
              break;
            }
          }
        } catch (err) {
          if (isAbortError(err) || signal?.aborted) throw err;
          if (throwOnSingleProviderError && !isAuto) {
            throw err;
          }
          // Continue to next provider on transient upstream errors (e.g. 429)
          break;
        }
      }
    }

    if (providerPick) {
      const scored = scoreAudibleCandidate(input, providerPick, minScore);
      if (!bestMatch || scored.score > bestMatch.score) {
        bestMatch = {
          candidate: providerPick,
          score: scored.score,
          confidencePercent: scored.confidencePercent,
          breakdown: scored.breakdown,
        };
        winningProvider = activeProvider;
      }
      if (!isAuto || scored.confidencePercent >= confidentThreshold) {
        break;
      }
    }
  }

  if (signal?.aborted) {
    throw createAbortError(abortMessage);
  }

  const shouldEnrichAudible = !isAuto || autoMatchSettings.enrichAudibleWithAudnexus;
  let finalCandidates = pooledCandidates;
  let finalMatch: AudibleBookMatch | null = bestMatch?.candidate ?? null;

  if (shouldEnrichAudible && enrichTopN > 1 && pooledCandidates.length > 0) {
    const audibleToEnrich = pooledCandidates
      .filter((c) => c.source === 'audible' || c.source === 'audnexus')
      .map((cand) => ({ cand, score: scoreAudibleCandidate(input, cand, minScore).score }))
      .sort((a, b) => b.score - a.score)
      .slice(0, enrichTopN)
      .map((x) => x.cand);
    if (audibleToEnrich.length > 0) {
      onStatus?.('Enriching via Audnexus');
      onBeforeEnrich?.();
      const enrichedList = await Promise.all(
        audibleToEnrich.map((cand) => enrichAudibleCandidate(cand, cand.region, fetchFn, signal))
      );
      const enrichedByKey = new Map<string, AudibleBookMatch>();
      for (const item of enrichedList) {
        enrichedByKey.set(`${item.region}:${item.asin.toUpperCase()}`, item);
      }
      finalCandidates = pooledCandidates.map((cand) => {
        if (cand.source === 'audible' || cand.source === 'audnexus') {
          return enrichedByKey.get(`${cand.region}:${cand.asin.toUpperCase()}`) ?? cand;
        }
        return cand;
      });
      if (finalMatch && (finalMatch.source === 'audible' || finalMatch.source === 'audnexus')) {
        finalMatch =
          enrichedByKey.get(`${finalMatch.region}:${finalMatch.asin.toUpperCase()}`) ?? finalMatch;
      }
    }
  } else if (
    shouldEnrichAudible &&
    finalMatch &&
    (finalMatch.source === 'audible' || finalMatch.source === 'audnexus')
  ) {
    onStatus?.('Enriching via Audnexus');
    onBeforeEnrich?.();
    const enrichedSingle = await enrichAudibleCandidate(
      finalMatch,
      finalMatch.region,
      fetchFn,
      signal
    );
    const enrichedKey = `${enrichedSingle.region}:${enrichedSingle.asin.toUpperCase()}`;
    finalCandidates = pooledCandidates.map((cand) =>
      (cand.source === 'audible' || cand.source === 'audnexus') &&
      `${cand.region}:${cand.asin.toUpperCase()}` === enrichedKey
        ? enrichedSingle
        : cand
    );
    finalMatch = enrichedSingle;
  }

  // Re-score after Audnexus enrichment so returned confidence/breakdown reflect merged metadata
  if (finalMatch && bestMatch) {
    const rescored = scoreAudibleCandidate(input, finalMatch, minScore);
    if (rescored.disqualified || rescored.confidencePercent < minConfidence) {
      bestMatch = null;
      finalMatch = null;
    } else {
      bestMatch = {
        candidate: finalMatch,
        score: rescored.score,
        confidencePercent: rescored.confidencePercent,
        breakdown: rescored.breakdown,
      };
    }
  }

  const winningPass = finalMatch
    ? (passByKey.get(`${finalMatch.region}:${finalMatch.asin.toUpperCase()}`) ?? null)
    : null;
  const appliedTitle =
    winningPass?.info.appliedTitle ??
    lastExternalQuery?.title ??
    lastAudibleInfo?.appliedTitle ??
    input.title;
  const appliedAuthor =
    winningPass?.info.appliedAuthor ??
    lastExternalQuery?.author ??
    lastAudibleInfo?.appliedAuthor ??
    input.authors?.[0] ??
    input.author ??
    '';
  const appliedMode: 'asin' | 'title' | 'keywords' =
    winningPass?.info.mode ?? lastAudibleInfo?.mode ?? 'title';

  if (!bestMatch) {
    let bestDisqualifiedScore: number | null = null;
    let bestDisqualifiedBreakdown: string | null = null;
    for (const cand of finalCandidates) {
      const scored = scoreAudibleCandidate(input, cand, minScore);
      if (bestDisqualifiedScore === null || scored.confidencePercent > bestDisqualifiedScore) {
        bestDisqualifiedScore = scored.confidencePercent;
        bestDisqualifiedBreakdown = scored.breakdown;
      }
    }
    return {
      match: null,
      confidence: bestDisqualifiedScore,
      breakdown: bestDisqualifiedBreakdown,
      candidates: finalCandidates,
      requests,
      attempts: Math.max(1, totalAttempts || requests.length),
      appliedTitle,
      appliedAuthor,
      appliedMode,
      fallbackUsed: fallbackUsed || totalAttempts > 1 || Boolean(lastAudibleInfo?.fallbackUsed),
      winningProvider,
      winningPass,
    };
  }

  return {
    match: finalMatch,
    confidence: bestMatch.confidencePercent,
    breakdown: bestMatch.breakdown,
    candidates: finalCandidates,
    requests,
    attempts: Math.max(1, totalAttempts || requests.length),
    appliedTitle,
    appliedAuthor,
    appliedMode,
    fallbackUsed: fallbackUsed || Boolean(lastAudibleInfo?.fallbackUsed),
    winningProvider,
    winningPass,
  };
}
