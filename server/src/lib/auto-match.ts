import { type AutoMatchSettings, DEFAULT_AUTO_MATCH_SETTINGS } from './app-settings';
import {
  type AudibleBookMatch,
  type AudibleCatalogSearchResult,
  type AudibleRateLimitGate,
  type AudibleRateLimitWaitInfo,
  type AudibleRegion,
  enrichAudibleCandidate,
  type FetchLike,
  searchAudibleBooksWithMeta,
  searchAudibleCatalog,
} from './audible';
import {
  buildQuickMatchSearchQueries,
  pickBestAudibleMatch,
  type QuickMatchBookInput,
  scoreAudibleCandidate,
} from './audible-match';
import { createAbortError, isAbortError } from './ffprobe';
import {
  getMatchKey,
  type MetadataProvider,
  resolveAutoMatchProviders,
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
  asin?: string;
  primaryRegion: AudibleRegion;
  language?: string | null;
  numResults?: number;
  scoreBookInput: QuickMatchBookInput;
  confidentThreshold: number;
  allowRegionFallback: boolean;
  fetchFn: FetchLike;
  signal?: AbortSignal;
}): Promise<AudibleCatalogSearchResult> {
  const {
    title,
    author,
    narrator,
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

  const hasCleanConfidentMatch = (items: AudibleBookMatch[]): boolean => {
    for (const cand of items) {
      const scored = scoreAudibleCandidate(scoreBookInput, cand);
      if (scored.disqualified || scored.sequenceStatus === 'conflict') continue;
      if (scored.confidencePercent < confidentThreshold) continue;
      const hasNarratorMismatch = scored.narratorScore !== null && scored.narratorScore < 0.5;
      const hasDurationMismatch = scored.durationScore !== null && scored.durationScore < 0.65;
      if (!hasNarratorMismatch && !hasDurationMismatch) {
        return true;
      }
    }
    return false;
  };

  for (const targetRegion of regions) {
    if (signal?.aborted) {
      throw createAbortError('Audible search cancelled');
    }
    const res = await searchAudibleBooksWithMeta(
      {
        title,
        author,
        narrator,
        asin,
        region: targetRegion,
        numResults,
      },
      fetchFn,
      signal
    );
    totalAttempts += res.info.attempts;
    lastInfo = res.info;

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

  return {
    items: pooled,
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
  googleBooksApiKey?: string;
  hardcoverToken?: string;
  provider?: AutoMatchProviderOption;
  autoMatchSettings?: AutoMatchSettings;
  audibleRateLimitGate?: AudibleRateLimitGate;
  maxAudibleRateLimitRetries?: number;
  onAudibleRateLimitWait?: (info: AudibleRateLimitWaitInfo) => void;
  onBeforeEnrich?: () => void;
  onStatus?: (detail: string) => void;
}

export interface RunAutoMatchResult {
  match: AudibleBookMatch | null;
  confidence: number | null;
  breakdown: string | null;
}

const DRAMATIZED_TITLE_BRACKET_RE = /\s*[[(]\s*dramatized(?:\s+adaptation)?\s*[\])]/gi;
const DRAMATIZED_TITLE_SEPARATOR_RE = /\s*[:\-–—]\s*dramatized(?:\s+adaptation)?\s*$/i;
const DRAMATIZED_SERIES_SUFFIX_RE = /[[(]\s*dramatized(?:\s+adaptation)?\s*[\])]\s*$/i;

function appendDramatizedSeriesSuffix(seriesName: string): string {
  const trimmed = seriesName.trim();
  if (!trimmed) return trimmed;
  if (DRAMATIZED_SERIES_SUFFIX_RE.test(trimmed)) return trimmed;
  return `${trimmed} (Dramatized)`;
}

/**
 * When enabled and the matched book belongs to at least one series, strips
 * dramatized tags (e.g. `[Dramatized Adaptation]`, `(Dramatized)`) from the
 * title and appends `(Dramatized)` to each series name. Standalones (no series)
 * are left unchanged.
 */
export function applyDramatizedSeriesRule(
  match: AudibleBookMatch,
  enabled: boolean
): AudibleBookMatch {
  if (!enabled || match.seriesList.length === 0) {
    return match;
  }

  let foundDramatized = false;
  let cleanedTitle = match.title.replace(DRAMATIZED_TITLE_BRACKET_RE, () => {
    foundDramatized = true;
    return '';
  });
  cleanedTitle = cleanedTitle.replace(DRAMATIZED_TITLE_SEPARATOR_RE, () => {
    foundDramatized = true;
    return '';
  });

  if (!foundDramatized) {
    return match;
  }

  cleanedTitle = cleanedTitle
    .replace(/\s{2,}/g, ' ')
    .replace(/[\s:–—-]+$/, '')
    .trim();

  if (!cleanedTitle) {
    return match;
  }

  return {
    ...match,
    title: cleanedTitle,
    seriesList: match.seriesList.map((entry) => ({
      ...entry,
      name: appendDramatizedSeriesSuffix(entry.name),
    })),
  };
}

const PROVIDER_DISPLAY_LABELS: Record<string, string> = {
  audible: 'Audible',
  itunes: 'iTunes',
  google_books: 'Google Books',
  open_library: 'Open Library',
  hardcover: 'Hardcover',
  goodreads: 'Goodreads',
};

function formatProviderLabel(provider: MetadataProvider): string {
  return PROVIDER_DISPLAY_LABELS[provider] ?? provider;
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
    googleBooksApiKey,
    hardcoverToken,
    provider = 'auto',
    autoMatchSettings = DEFAULT_AUTO_MATCH_SETTINGS,
    audibleRateLimitGate,
    maxAudibleRateLimitRetries = 3,
    onAudibleRateLimitWait,
    onBeforeEnrich,
    onStatus,
  } = params;

  const isAuto = provider === 'auto';
  const minConfidence = isAuto ? autoMatchSettings.minConfidence : 55;
  const minScore = Math.max(0, Math.min(1, minConfidence / 100));
  const confidentThreshold = autoMatchSettings.confidentMatchThreshold;
  const providersToSearch: MetadataProvider[] = isAuto
    ? resolveAutoMatchProviders(autoMatchSettings, Boolean(hardcoverToken))
    : [provider];

  const queries = buildQuickMatchSearchQueries(input);
  const externalQueries: Array<{ title: string; author?: string }> = [];
  const seenExternalQueryKeys = new Set<string>();
  for (const q of queries) {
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
        const meetsThreshold = !isAuto || scored.confidencePercent >= confidentThreshold;
        const hasNarratorMismatch = scored.narratorScore !== null && scored.narratorScore < 0.5;
        const hasDurationMismatch = scored.durationScore !== null && scored.durationScore < 0.65;
        return meetsThreshold && !hasNarratorMismatch && !hasDurationMismatch;
      };

      const addAudibleItems = (items: AudibleBookMatch[]) => {
        for (const item of items) {
          const regionKey = `${item.region}:${item.asin.toUpperCase()}`;
          if (!seenAudibleKeys.has(regionKey)) {
            seenAudibleKeys.add(regionKey);
            audibleCandidates.push(item);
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
          const asinRes = await searchAudibleCatalog(
            {
              asin: input.asin.trim(),
              region: targetRegion,
              rateLimitGate: audibleRateLimitGate,
              maxRateLimitRetries: maxAudibleRateLimitRetries,
              onRateLimitWait: onAudibleRateLimitWait,
            },
            fetchFn,
            signal
          );
          if (asinRes.info.rateLimited) {
            regionRateLimited = true;
          }
          addAudibleItems(asinRes.items);
          regionPick = pickBestAudibleMatch(input, asinRes.items, minConfidence);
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
            const batchRes = await searchAudibleCatalog(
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
              },
              fetchFn,
              signal
            );
            if (batchRes.info.rateLimited) {
              regionRateLimited = true;
              break;
            }
            addAudibleItems(batchRes.items);
            const bestSoFar = pickBestAudibleMatch(input, audibleCandidates, minConfidence);
            if (bestSoFar) {
              const bestScored = scoreAudibleCandidate(input, bestSoFar, minScore);
              const meetsConfidentThreshold =
                !isAuto || bestScored.confidencePercent >= confidentThreshold;
              const confirmsSeriesOrSeq =
                bestScored.sequenceStatus === 'match' ||
                (bestScored.seriesScore !== null && bestScored.seriesScore >= 0.7);
              const hasSeriesQueryRemaining = regionQueries
                .slice(passIdx + 1)
                .some((nq) => nq.preferKeywords);
              const satisfied =
                regionIdx === 0
                  ? meetsConfidentThreshold && (confirmsSeriesOrSeq || !hasSeriesQueryRemaining)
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
          const extItems = await searchExternalMetadataProvider(activeProvider, {
            title: extQuery.title,
            author: extQuery.author,
            isbn: qIdx === 0 ? (isbn ?? undefined) : undefined,
            durationSec: input.durationSec ?? null,
            region,
            limit: 10,
            fetchFn,
            signal,
            googleBooksApiKey,
            hardcoverToken,
          });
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
              break;
            }
          }
        } catch (err) {
          if (isAbortError(err) || signal?.aborted) throw err;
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
      }
      if (!isAuto || scored.confidencePercent >= confidentThreshold) {
        break;
      }
    }
  }

  if (signal?.aborted) {
    throw createAbortError(abortMessage);
  }

  if (!bestMatch) {
    let bestDisqualifiedScore: number | null = null;
    let bestDisqualifiedBreakdown: string | null = null;
    for (const cand of pooledCandidates) {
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
    };
  }

  const shouldEnrichAudible =
    (bestMatch.candidate.source === 'audible' || bestMatch.candidate.source === 'audnexus') &&
    (!isAuto || autoMatchSettings.enrichAudibleWithAudnexus);

  let finalMatch = bestMatch.candidate;
  if (shouldEnrichAudible) {
    onStatus?.('Enriching via Audnexus');
    onBeforeEnrich?.();
    finalMatch = await enrichAudibleCandidate(
      bestMatch.candidate,
      bestMatch.candidate.region,
      fetchFn,
      signal
    );
  }

  finalMatch = applyDramatizedSeriesRule(finalMatch, autoMatchSettings.dramatizedInSeries);

  return {
    match: finalMatch,
    confidence: bestMatch.confidencePercent,
    breakdown: bestMatch.breakdown,
  };
}
