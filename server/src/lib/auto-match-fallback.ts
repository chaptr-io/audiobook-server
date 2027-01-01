import type { AutoMatchSettings } from './app-settings';
import type { AudibleBookMatch, AudibleRegion, FetchLike } from './audible';
import {
  type AudibleMatchConfidenceDTO,
  type QuickMatchBookInput,
  scoreAudibleCandidate,
  toConfidenceDTO,
} from './audible-match';
import {
  type ExternalMetadataProvider,
  type ProviderSearchRequestTrace,
  resolveAutoMatchProvidersForMedia,
  searchExternalMetadataProvider,
} from './metadata-providers';

type AudibleMatchScore = ReturnType<typeof scoreAudibleCandidate>;

const CLEAN_NARRATOR_MIN_SCORE = 0.5;
const CLEAN_DURATION_MIN_SCORE = 0.65;
const SERIES_CONFIRMATION_MIN_SCORE = 0.7;

/**
 * Returns true when an Audible candidate meets the confidence threshold with no
 * narrator or duration mismatch (used to decide early-exit across regions/queries).
 */
export function isCleanAudibleCandidateScore(
  scored: Pick<
    AudibleMatchScore,
    'disqualified' | 'sequenceStatus' | 'confidencePercent' | 'narratorScore' | 'durationScore'
  >,
  confidentThreshold: number,
  options?: { ignoreDisqualified?: boolean }
): boolean {
  if (
    !options?.ignoreDisqualified &&
    (scored.disqualified || scored.sequenceStatus === 'conflict')
  ) {
    return false;
  }
  if (scored.confidencePercent < confidentThreshold) return false;
  const hasNarratorMismatch =
    scored.narratorScore !== null && scored.narratorScore < CLEAN_NARRATOR_MIN_SCORE;
  const hasDurationMismatch =
    scored.durationScore !== null && scored.durationScore < CLEAN_DURATION_MIN_SCORE;
  return !hasNarratorMismatch && !hasDurationMismatch;
}

export function hasSeriesOrSequenceConfirmation(
  scored: Pick<AudibleMatchScore, 'sequenceStatus' | 'seriesScore'>
): boolean {
  return (
    scored.sequenceStatus === 'match' ||
    (scored.seriesScore !== null && scored.seriesScore >= SERIES_CONFIRMATION_MIN_SCORE)
  );
}

const PROVIDER_DISPLAY_LABELS: Record<string, string> = {
  audible: 'Audible',
  itunes: 'iTunes',
  google_books: 'Google Books',
  open_library: 'Open Library',
  hardcover: 'Hardcover',
  goodreads: 'Goodreads',
  librivox: 'LibriVox',
  internet_archive: 'Internet Archive',
};

export function formatMetadataProviderLabel(
  provider: string | undefined,
  options?: { itunesLabel?: string }
): string | null {
  if (!provider) return null;
  if (provider === 'itunes' && options?.itunesLabel) {
    return options.itunesLabel;
  }
  return PROVIDER_DISPLAY_LABELS[provider] ?? null;
}

export interface RunExternalProviderFallbackCascadeParams {
  autoSettings: AutoMatchSettings;
  isEbookOnly: boolean;
  title?: string;
  author?: string;
  isbn?: string;
  asin?: string;
  region: AudibleRegion;
  limit?: number;
  fetchFn: FetchLike;
  signal?: AbortSignal;
  googleBooksApiKey?: string;
  hardcoverToken?: string;
  baseAttempts: number;
  initialItems: AudibleBookMatch[];
  requests: ProviderSearchRequestTrace[];
  isConfident: (extItems: AudibleBookMatch[]) => boolean;
}

export interface RunExternalProviderFallbackCascadeResult {
  pooled: AudibleBookMatch[];
  attempts: number;
  winningProvider: ExternalMetadataProvider | null;
}

/**
 * Shared external provider fallback cascade used by both interactive library search
 * (`routes/book-audible.ts`) and interactive inbox search (`routes/inbox.ts`).
 */
export async function runExternalProviderFallbackCascade(
  params: RunExternalProviderFallbackCascadeParams
): Promise<RunExternalProviderFallbackCascadeResult | null> {
  const fallbackOrder = resolveAutoMatchProvidersForMedia(
    params.autoSettings,
    Boolean(params.hardcoverToken),
    params.isEbookOnly ? 'ebook' : 'audiobook'
  ).filter((p): p is ExternalMetadataProvider => p !== 'audible');

  const pooled: AudibleBookMatch[] = [...params.initialItems];
  let attempts = params.baseAttempts;
  let winningProvider: ExternalMetadataProvider | null = null;

  for (const extProvider of fallbackOrder) {
    attempts += 1;
    try {
      const extItems = await searchExternalMetadataProvider(extProvider, {
        title: params.title,
        author: params.author,
        isbn: params.isbn,
        asin: params.asin,
        region: params.region,
        limit: params.limit ?? 12,
        fetchFn: params.fetchFn,
        signal: params.signal,
        googleBooksApiKey: params.googleBooksApiKey,
        hardcoverToken: params.hardcoverToken,
        preferEbookEdition: params.isEbookOnly,
        onRequest: (trace) => params.requests.push(trace),
      });
      if (extItems.length > 0) {
        pooled.push(...extItems);
        if (params.isConfident(extItems)) {
          winningProvider = extProvider;
          break;
        }
        if (!winningProvider) {
          winningProvider = extProvider;
        }
      }
    } catch {
      // Continue to next fallback provider
    }
  }

  if (pooled.length === params.initialItems.length) {
    return null;
  }

  return {
    pooled,
    attempts,
    winningProvider,
  };
}

export interface InteractiveMatchScorerOptions {
  scoreInput: QuickMatchBookInput;
  sortMode: 'confidence_then_score' | 'score_only';
  skipSort?: boolean;
  confidenceKey: (item: AudibleBookMatch) => string;
  transformItem?: (item: AudibleBookMatch) => AudibleBookMatch;
}

/**
 * Memoized interactive candidate scorer/formatter shared by library (`book-audible.ts`)
 * and inbox (`inbox.ts`) metadata search endpoints while preserving each route's
 * confidence-map key format, sort tie-breakers, and optional entity canonicalization.
 */
export function createInteractiveMatchScorer(options: InteractiveMatchScorerOptions) {
  const cache = new WeakMap<AudibleBookMatch, AudibleMatchScore>();

  const getScore = (item: AudibleBookMatch): AudibleMatchScore => {
    let cached = cache.get(item);
    if (!cached) {
      cached = scoreAudibleCandidate(options.scoreInput, item);
      cache.set(item, cached);
    }
    return cached;
  };

  const sortCandidates = (candidates: AudibleBookMatch[]): AudibleBookMatch[] => {
    if (options.skipSort) return candidates;
    return [...candidates].sort((a, b) => {
      const sa = getScore(a);
      const sb = getScore(b);
      if (
        options.sortMode === 'confidence_then_score' &&
        sb.confidencePercent !== sa.confidencePercent
      ) {
        return sb.confidencePercent - sa.confidencePercent;
      }
      return sb.score - sa.score;
    });
  };

  const rankAndFormat = (
    candidates: AudibleBookMatch[],
    transformItem = options.transformItem
  ): {
    items: AudibleBookMatch[];
    confidences: Record<string, AudibleMatchConfidenceDTO>;
  } => {
    const sorted = sortCandidates(candidates);
    const items: AudibleBookMatch[] = [];
    const confidences: Record<string, AudibleMatchConfidenceDTO> = {};
    for (const item of sorted) {
      confidences[options.confidenceKey(item)] = toConfidenceDTO(getScore(item));
      items.push(transformItem ? transformItem(item) : item);
    }
    return { items, confidences };
  };

  return { getScore, sortCandidates, rankAndFormat };
}
