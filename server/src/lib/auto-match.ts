import { type AutoMatchSettings, DEFAULT_AUTO_MATCH_SETTINGS } from './app-settings';
import {
  type AudibleBookMatch,
  type AudibleRateLimitGate,
  type AudibleRateLimitWaitInfo,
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
  audibleRateLimitGate?: AudibleRateLimitGate;
  maxAudibleRateLimitRetries?: number;
  onAudibleRateLimitWait?: (info: AudibleRateLimitWaitInfo) => void;
  onBeforeEnrich?: () => void;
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
      const seenAudibleAsins = new Set<string>();

      if (input.asin && input.asin.trim().length > 0) {
        const asinRes = await searchAudibleCatalog(
          {
            asin: input.asin.trim(),
            region,
            rateLimitGate: audibleRateLimitGate,
            maxRateLimitRetries: maxAudibleRateLimitRetries,
            onRateLimitWait: onAudibleRateLimitWait,
          },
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
              rateLimitGate: audibleRateLimitGate,
              maxRateLimitRetries: maxAudibleRateLimitRetries,
              onRateLimitWait: onAudibleRateLimitWait,
            },
            fetchFn,
            signal
          );
          if (batchRes.info.rateLimited) {
            break;
          }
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
            const meetsConfidentThreshold =
              !isAuto || bestScored.confidencePercent >= confidentThreshold;
            const confirmsSeriesOrSeq =
              bestScored.sequenceStatus === 'match' ||
              (bestScored.seriesScore !== null && bestScored.seriesScore >= 0.7);
            const hasSeriesQueryRemaining = queries
              .slice(passIdx + 1)
              .some((nq) => nq.preferKeywords);
            if (meetsConfidentThreshold && (confirmsSeriesOrSeq || !hasSeriesQueryRemaining)) {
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
      const providerCandidates: AudibleBookMatch[] = [];
      const seenProviderKeys = new Set<string>();
      for (let qIdx = 0; qIdx < externalQueries.length; qIdx++) {
        if (signal?.aborted) {
          throw createAbortError(abortMessage);
        }
        const extQuery = externalQueries[qIdx]!;
        try {
          const extItems = await searchExternalMetadataProvider(activeProvider, {
            title: extQuery.title,
            author: extQuery.author,
            isbn: qIdx === 0 ? (isbn ?? undefined) : undefined,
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
    onBeforeEnrich?.();
    finalMatch = await enrichAudibleCandidate(bestMatch.candidate, region, fetchFn, signal);
  }

  finalMatch = applyDramatizedSeriesRule(finalMatch, autoMatchSettings.dramatizedInSeries);

  return {
    match: finalMatch,
    confidence: bestMatch.confidencePercent,
    breakdown: bestMatch.breakdown,
  };
}
