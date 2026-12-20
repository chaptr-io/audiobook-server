import { type AutoMatchSettings, DEFAULT_AUTO_MATCH_SETTINGS } from './app-settings';
import {
  type AudibleBookMatch,
  type AudibleRegion,
  enrichAudibleCandidate,
  type FetchLike,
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
  onBeforeEnrich?: () => void;
}

export interface RunAutoMatchResult {
  match: AudibleBookMatch | null;
  confidence: number | null;
  breakdown: string | null;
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
    onBeforeEnrich,
  } = params;

  const isAuto = provider === 'auto';
  const minConfidence = isAuto ? autoMatchSettings.minConfidence : 55;
  const minScore = Math.max(0, Math.min(1, minConfidence / 100));
  const confidentThreshold = autoMatchSettings.confidentMatchThreshold;
  const providersToSearch: MetadataProvider[] = isAuto
    ? resolveAutoMatchProviders(autoMatchSettings, Boolean(hardcoverToken))
    : [provider];

  const queries = buildQuickMatchSearchQueries(input);
  const primaryQuery = queries[0];
  const searchTitle = primaryQuery?.title ?? input.title;
  const searchAuthor = primaryQuery?.author ?? input.authors?.[0] ?? input.author ?? undefined;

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
      const seenAudibleAsins = new Set<string>();

      if (input.asin && input.asin.trim().length > 0) {
        const asinRes = await searchAudibleCatalog(
          { asin: input.asin.trim(), region },
          fetchFn,
          signal
        );
        for (const item of asinRes.items) {
          const key = item.asin.toUpperCase();
          if (!seenAudibleAsins.has(key)) {
            seenAudibleAsins.add(key);
            audibleCandidates.push(item);
          }
          if (!seenKeys.has(key)) {
            seenKeys.add(key);
            pooledCandidates.push(item);
          }
        }
        providerPick = pickBestAudibleMatch(input, asinRes.items, minConfidence);
      }

      if (!providerPick) {
        for (let passIdx = 0; passIdx < queries.length; passIdx++) {
          const q = queries[passIdx]!;
          if (signal?.aborted) {
            throw createAbortError(abortMessage);
          }
          const batchRes = await searchAudibleCatalog(
            {
              title: q.title,
              author: q.author,
              asin: q.asin,
              region,
              numResults: 12,
              preferKeywords: q.preferKeywords,
            },
            fetchFn,
            signal
          );
          for (const item of batchRes.items) {
            const key = item.asin.toUpperCase();
            if (!seenAudibleAsins.has(key)) {
              seenAudibleAsins.add(key);
              audibleCandidates.push(item);
            }
            if (!seenKeys.has(key)) {
              seenKeys.add(key);
              pooledCandidates.push(item);
            }
          }
          const bestSoFar = pickBestAudibleMatch(input, audibleCandidates, minConfidence);
          if (bestSoFar) {
            const bestScored = scoreAudibleCandidate(input, bestSoFar, minScore);
            const confirmsSeriesOrSeq =
              bestScored.sequenceStatus === 'match' ||
              (bestScored.seriesScore !== null && bestScored.seriesScore >= 0.7);
            const hasSeriesQueryRemaining = queries
              .slice(passIdx + 1)
              .some((nq) => nq.preferKeywords);
            if (confirmsSeriesOrSeq || !hasSeriesQueryRemaining) {
              providerPick = bestSoFar;
              break;
            }
          }
        }

        if (!providerPick && audibleCandidates.length > 0) {
          providerPick = pickBestAudibleMatch(input, audibleCandidates, minConfidence);
        }
      }
    } else {
      try {
        const extItems = await searchExternalMetadataProvider(activeProvider, {
          title: searchTitle,
          author: searchAuthor,
          isbn: isbn ?? undefined,
          region,
          limit: 10,
          fetchFn,
          signal,
          googleBooksApiKey,
          hardcoverToken,
        });
        for (const item of extItems) {
          const key = `${item.source}:${getMatchKey(item).toUpperCase()}`;
          if (!seenKeys.has(key)) {
            seenKeys.add(key);
            pooledCandidates.push(item);
          }
        }
        providerPick = pickBestAudibleMatch(input, extItems, minConfidence);
      } catch (err) {
        if (isAbortError(err) || signal?.aborted) throw err;
        // Continue to next provider on transient upstream errors (e.g. 429)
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
    onBeforeEnrich?.();
    finalMatch = await enrichAudibleCandidate(bestMatch.candidate, region, fetchFn, signal);
  }

  return {
    match: finalMatch,
    confidence: bestMatch.confidencePercent,
    breakdown: bestMatch.breakdown,
  };
}
