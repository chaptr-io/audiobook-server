import type { AutoMatchSettings } from './app-settings';
import {
  type AudibleBookMatch,
  type AudibleRegion,
  combineTitleWithSeriesSearchPhrase,
  createAbortError,
  type FetchLike,
  isAbortError,
} from './audible';
import {
  type AudibleMatchConfidenceDTO,
  type AudibleSearchQuery,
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
import {
  extractExplicitSequenceFromText,
  isPlaceholderTitleTag,
  normalizeForMatch,
} from './path-metadata';

type AudibleMatchScore = ReturnType<typeof scoreAudibleCandidate>;

const CLEAN_NARRATOR_MIN_SCORE = 0.5;
const CLEAN_DURATION_MIN_SCORE = 0.65;
const SERIES_CONFIRMATION_MIN_SCORE = 0.7;

export function isSameSearchTitleAuthor(
  a: { title?: string; author?: string } | undefined,
  b: { title?: string; author?: string } | undefined
): boolean {
  return (
    (a?.title ?? '').trim().toLowerCase() === (b?.title ?? '').trim().toLowerCase() &&
    (a?.author ?? '').trim().toLowerCase() === (b?.author ?? '').trim().toLowerCase()
  );
}

/**
 * Builds a direct search query from the book's stored DB metadata (`title`, `author`,
 * and `series`/`seriesIndex` if present), returning `undefined` when the title is
 * missing or looks like a code/track placeholder.
 */
export function buildDirectDbSearchQuery(
  input: Pick<
    QuickMatchBookInput,
    'title' | 'subtitle' | 'author' | 'authors' | 'series' | 'seriesIndex' | 'seriesList'
  >
): AudibleSearchQuery | undefined {
  if (isPlaceholderTitleTag(input.title)) return undefined;
  const rawTitle = input.title.trim();
  const dbSeriesName = input.seriesList?.[0]?.name ?? input.series ?? undefined;
  const dbSeriesIndex = input.seriesList?.[0]?.sequence ?? input.seriesIndex ?? undefined;
  let directTitle =
    combineTitleWithSeriesSearchPhrase(rawTitle, dbSeriesName, dbSeriesIndex) || rawTitle;
  if (
    !dbSeriesIndex &&
    input.subtitle?.trim() &&
    extractExplicitSequenceFromText(directTitle) === null
  ) {
    const subtitleSeq = extractExplicitSequenceFromText(input.subtitle);
    if (subtitleSeq) {
      const normTitle = normalizeForMatch(rawTitle);
      const normSubtitle = normalizeForMatch(input.subtitle);
      const isPureSequenceSubtitle =
        /^(?:book|bk|episode|ep|vol|volume|part|pt|tome)\s+\d+(?:\.\d+)?(?:\s*-\s*\d+(?:\.\d+)?)?$/i.test(
          normSubtitle
        );
      if (normTitle.length >= 3 && (normSubtitle.includes(normTitle) || isPureSequenceSubtitle)) {
        directTitle = `${rawTitle} Book ${subtitleSeq}`;
      }
    }
  }
  if (!directTitle) return undefined;
  const directAuthor =
    input.authors?.map((a) => a.trim()).find(Boolean) || input.author?.trim() || undefined;
  return {
    title: directTitle,
    ...(directAuthor ? { author: directAuthor } : {}),
  };
}

/**
 * Prepends the direct DB metadata query ahead of path/filename cue queries (deduplicated)
 * so auto-match tries exact stored metadata first and falls back to path/filename cues
 * only if Pass 1 does not return a confident match.
 */
export function prependDirectDbSearchQuery(
  input: Pick<
    QuickMatchBookInput,
    'title' | 'subtitle' | 'author' | 'authors' | 'series' | 'seriesIndex' | 'seriesList'
  >,
  queries: AudibleSearchQuery[]
): AudibleSearchQuery[] {
  const direct = buildDirectDbSearchQuery(input);
  if (!direct) return queries;
  return [direct, ...queries.filter((q) => q.asin || !isSameSearchTitleAuthor(q, direct))];
}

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
  durationSec?: number | null;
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
 * (`routes/book-match.ts`) and interactive inbox search (`routes/inbox.ts`).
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
  const seenKeys = new Set<string>(
    params.initialItems.map(
      (item) =>
        `${item.source}:${item.region}:${(item.asin || item.externalId || item.title).toUpperCase()}`
    )
  );
  let attempts = params.baseAttempts;
  let winningProvider: ExternalMetadataProvider | null = null;

  for (const extProvider of fallbackOrder) {
    if (params.signal?.aborted) {
      throw createAbortError('External metadata search cancelled');
    }
    attempts += 1;
    try {
      let extItems = await searchExternalMetadataProvider(extProvider, {
        title: params.title,
        author: params.author,
        isbn: params.isbn,
        asin: params.asin,
        durationSec: params.isEbookOnly ? null : (params.durationSec ?? null),
        region: params.region,
        limit: params.limit ?? 12,
        fetchFn: params.fetchFn,
        signal: params.signal,
        googleBooksApiKey: params.googleBooksApiKey,
        hardcoverToken: params.hardcoverToken,
        preferEbookEdition: params.isEbookOnly,
        onRequest: (trace) => params.requests.push(trace),
      });
      // If an ISBN search returned 0 results and we have a title, retry by title+author
      if (extItems.length === 0 && params.isbn && params.title && !params.signal?.aborted) {
        attempts += 1;
        extItems = await searchExternalMetadataProvider(extProvider, {
          title: params.title,
          author: params.author,
          durationSec: params.isEbookOnly ? null : (params.durationSec ?? null),
          region: params.region,
          limit: params.limit ?? 12,
          fetchFn: params.fetchFn,
          signal: params.signal,
          googleBooksApiKey: params.googleBooksApiKey,
          hardcoverToken: params.hardcoverToken,
          preferEbookEdition: params.isEbookOnly,
          onRequest: (trace) => params.requests.push(trace),
        });
      }
      if (extItems.length > 0) {
        for (const item of extItems) {
          const dedupeKey = `${item.source}:${item.region}:${(item.asin || item.externalId || item.title).toUpperCase()}`;
          if (!seenKeys.has(dedupeKey)) {
            seenKeys.add(dedupeKey);
            pooled.push(item);
          }
        }
        if (params.isConfident(extItems)) {
          winningProvider = extProvider;
          break;
        }
        if (!winningProvider) {
          winningProvider = extProvider;
        }
      }
    } catch (err) {
      if (isAbortError(err) || params.signal?.aborted) {
        throw err;
      }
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
 * Memoized interactive candidate scorer/formatter shared by library (`book-match.ts`)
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
      if (sa.disqualified !== sb.disqualified) {
        return sa.disqualified ? 1 : -1;
      }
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
      const dto = toConfidenceDTO(getScore(item));
      const baseKey = options.confidenceKey(item);
      if (baseKey && !(baseKey in confidences)) {
        confidences[baseKey] = dto;
      }
      const qualifiedKey = `${item.source}:${item.asin || item.externalId || item.title}`;
      if (!(qualifiedKey in confidences)) {
        confidences[qualifiedKey] = dto;
      }
      const regionKey = `${item.source}:${item.region}:${item.asin || item.externalId || item.title}`;
      if (!(regionKey in confidences)) {
        confidences[regionKey] = dto;
      }
      items.push(transformItem ? transformItem(item) : item);
    }
    return { items, confidences };
  };

  return { getScore, sortCandidates, rankAndFormat };
}
