import {
  type AudibleBookMatch,
  type AudibleRegion,
  buildAudibleProductUrl,
  dedupeStrings,
  type FetchLike,
  fetchJsonWithTimeout,
  isBoxSetOrComboBook,
  isReleasedAudibleBook,
  normalizeAudibleLanguage,
  parseAudibleProduct,
  type RawAudibleProduct,
  REGION_DEFAULT_LANGUAGE,
  REGION_TLD,
} from './audible';
import { createAbortError } from './ffprobe';
import { searchHardcoverMetadata } from './metadata-providers';

export const BOOK_DISCOVERY_PROVIDERS = ['audible', 'hardcover'] as const;
export type BookDiscoveryProvider = (typeof BOOK_DISCOVERY_PROVIDERS)[number];

export interface DiscoveredBookCandidate {
  key: string;
  title: string;
  subtitle: string | null;
  authors: string[];
  narrators: string[];
  seriesName: string | null;
  seriesSequence: string | null;
  description: string | null;
  publishedDate: string | null;
  publishedYear: number | null;
  durationSec: number | null;
  coverUrl: string | null;
  asin: string | null;
  isbn: string | null;
  audibleUrl: string | null;
  hardcoverUrl: string | null;
  region: AudibleRegion;
  source: BookDiscoveryProvider;
  providers: BookDiscoveryProvider[];
  externalId: string | null;
  rating: number | null;
  ratingCount: number | null;
  isUpcoming: boolean;
  genres: string[];
  tags: string[];
  publisher: string | null;
}

export interface BookDiscoveryProviderError {
  provider: BookDiscoveryProvider;
  message: string;
}

export interface BookDiscoveryResult {
  candidates: DiscoveredBookCandidate[];
  providerErrors: BookDiscoveryProviderError[];
}

export function normalizeBookTextKey(raw: string | null | undefined): string {
  return (raw ?? '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[\u2018\u2019\u02BC\u2032`]/g, "'")
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\b(unabridged|abridged)\b/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function normalizeIsbnKey(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.replace(/[^0-9xX]+/g, '').toUpperCase();
  return cleaned.length >= 10 ? cleaned : null;
}

export function normalizeAsinKey(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().toUpperCase();
  return cleaned.length > 0 ? cleaned : null;
}

export function buildTitleAuthorKey(
  title: string | null | undefined,
  primaryAuthor: string | null | undefined
): string | null {
  const t = normalizeBookTextKey(title);
  if (!t) return null;
  const a = normalizeBookTextKey(primaryAuthor);
  return a ? `${t}|${a}` : null;
}

function extractPublishedYear(
  publishedYear: number | null | undefined,
  publishedDate: string | null | undefined
): number | null {
  if (typeof publishedYear === 'number' && Number.isFinite(publishedYear)) {
    return publishedYear;
  }
  if (!publishedDate) return null;
  const match = publishedDate.trim().match(/^(\d{4})/);
  if (!match) return null;
  const parsed = Number.parseInt(match[1]!, 10);
  return Number.isFinite(parsed) ? parsed : null;
}

interface RawBookHit {
  candidate: DiscoveredBookCandidate;
  isCombo: boolean;
}

function buildHitFromAudible(
  parsed: AudibleBookMatch,
  region: AudibleRegion,
  todayIso: string
): RawBookHit {
  const cleanAsin = parsed.asin?.trim() || null;
  const primarySeries = parsed.seriesList[0] ?? null;
  const seriesName = primarySeries?.name?.trim() || null;
  const seriesSequence = primarySeries?.sequence?.trim() || null;
  const publishedDate = parsed.publishedDate?.trim() || null;
  const publishedYear = extractPublishedYear(parsed.publishedYear, publishedDate);
  const isUpcoming = !isReleasedAudibleBook(publishedDate, todayIso);

  const candidate: DiscoveredBookCandidate = {
    key: cleanAsin
      ? `audible:${cleanAsin}`
      : `audible:${normalizeBookTextKey(parsed.title)}:${normalizeBookTextKey(parsed.authors[0])}`,
    title: parsed.title,
    subtitle: parsed.subtitle,
    authors: parsed.authors,
    narrators: parsed.narrators,
    seriesName,
    seriesSequence,
    description: parsed.description,
    publishedDate,
    publishedYear,
    durationSec: parsed.durationSec,
    coverUrl: parsed.coverUrl,
    asin: cleanAsin,
    isbn: parsed.isbn,
    audibleUrl: cleanAsin ? buildAudibleProductUrl(cleanAsin, region) : null,
    hardcoverUrl: null,
    region,
    source: 'audible',
    providers: ['audible'],
    externalId: parsed.externalId ?? cleanAsin,
    rating: parsed.rating ?? null,
    ratingCount: parsed.ratingCount ?? null,
    isUpcoming,
    genres: parsed.genres,
    tags: parsed.tags,
    publisher: parsed.publisher,
  };

  return {
    candidate,
    isCombo: isBoxSetOrComboBook({ title: parsed.title, sequence: seriesSequence }),
  };
}

function buildHitFromHardcover(
  match: AudibleBookMatch,
  region: AudibleRegion,
  todayIso: string
): RawBookHit {
  const cleanAsin = match.asin?.trim() || null;
  const primarySeries = match.seriesList[0] ?? null;
  const seriesName = primarySeries?.name?.trim() || null;
  const seriesSequence = primarySeries?.sequence?.trim() || null;
  const publishedDate = match.publishedDate?.trim() || null;
  const publishedYear = extractPublishedYear(match.publishedYear, publishedDate);
  const isUpcoming = !isReleasedAudibleBook(publishedDate, todayIso);
  const externalId = match.externalId?.trim() || null;

  const candidate: DiscoveredBookCandidate = {
    key: externalId
      ? `hardcover:${externalId}`
      : cleanAsin
        ? `hardcover:${cleanAsin}`
        : `hardcover:${normalizeBookTextKey(match.title)}:${normalizeBookTextKey(match.authors[0])}`,
    title: match.title,
    subtitle: match.subtitle,
    authors: match.authors,
    narrators: match.narrators,
    seriesName,
    seriesSequence,
    description: match.description,
    publishedDate,
    publishedYear,
    durationSec: match.durationSec,
    coverUrl: match.coverUrl,
    asin: cleanAsin,
    isbn: match.isbn,
    audibleUrl: cleanAsin ? buildAudibleProductUrl(cleanAsin, region) : null,
    hardcoverUrl: match.sourceUrl ?? null,
    region,
    source: 'hardcover',
    providers: ['hardcover'],
    externalId,
    rating: match.rating ?? null,
    ratingCount: match.ratingCount ?? null,
    isUpcoming,
    genres: match.genres,
    tags: match.tags,
    publisher: match.publisher,
  };

  return {
    candidate,
    isCombo: isBoxSetOrComboBook({ title: match.title, sequence: seriesSequence }),
  };
}

function mergeCandidates(
  primary: DiscoveredBookCandidate,
  secondary: DiscoveredBookCandidate,
  todayIso: string
): DiscoveredBookCandidate {
  const providers = Array.from(new Set([...primary.providers, ...secondary.providers]));
  const mergedPublishedDate = primary.publishedDate ?? secondary.publishedDate;
  return {
    ...primary,
    subtitle: primary.subtitle ?? secondary.subtitle,
    authors: primary.authors.length > 0 ? primary.authors : secondary.authors,
    narrators: primary.narrators.length > 0 ? primary.narrators : secondary.narrators,
    seriesName: primary.seriesName ?? secondary.seriesName,
    seriesSequence: primary.seriesSequence ?? secondary.seriesSequence,
    description: primary.description ?? secondary.description,
    publishedDate: mergedPublishedDate,
    publishedYear:
      primary.publishedYear ??
      secondary.publishedYear ??
      extractPublishedYear(null, mergedPublishedDate),
    durationSec: primary.durationSec ?? secondary.durationSec,
    coverUrl: primary.coverUrl ?? secondary.coverUrl,
    asin: primary.asin ?? secondary.asin,
    isbn: primary.isbn ?? secondary.isbn,
    isUpcoming: !isReleasedAudibleBook(mergedPublishedDate, todayIso),
    audibleUrl: primary.audibleUrl ?? secondary.audibleUrl,
    hardcoverUrl: primary.hardcoverUrl ?? secondary.hardcoverUrl,
    rating: primary.rating ?? secondary.rating,
    ratingCount: primary.ratingCount ?? secondary.ratingCount,
    genres: dedupeStrings([...primary.genres, ...secondary.genres]),
    tags: dedupeStrings([...primary.tags, ...secondary.tags]),
    publisher: primary.publisher ?? secondary.publisher,
    providers,
  };
}

function scoreCandidate(hit: RawBookHit, rawQuery: string): number {
  const { candidate, isCombo } = hit;
  const queryNorm = normalizeBookTextKey(rawQuery);
  const queryTokens = queryNorm.split(/\s+/).filter(Boolean);

  const titleNorm = normalizeBookTextKey(candidate.title);
  const subtitleNorm = normalizeBookTextKey(candidate.subtitle);
  const authorsNorm = candidate.authors.map(normalizeBookTextKey).join(' ');
  const seriesNorm = normalizeBookTextKey(candidate.seriesName);
  const asinNorm = normalizeAsinKey(candidate.asin)?.toLowerCase() ?? '';
  const combined = `${titleNorm} ${subtitleNorm} ${authorsNorm} ${seriesNorm} ${asinNorm}`;

  let score = 0;
  if (asinNorm && rawQuery.trim().toLowerCase() === asinNorm) {
    score += 200;
  } else if (queryNorm.length > 0) {
    if (titleNorm === queryNorm) {
      score += 130;
    } else if (titleNorm.startsWith(queryNorm)) {
      score += 90;
    } else if (titleNorm.includes(queryNorm)) {
      score += 60;
    }
  }

  if (queryTokens.length > 0) {
    const matchedTokens = queryTokens.filter((token) => combined.includes(token)).length;
    if (matchedTokens === queryTokens.length) {
      score += 35;
    } else if (matchedTokens > 0) {
      score += Math.round((matchedTokens / queryTokens.length) * 20);
    }
  }

  if (authorsNorm && queryNorm.length >= 3 && authorsNorm.includes(queryNorm)) {
    score += 25;
  }

  if (candidate.source === 'audible') {
    score += 15;
  }
  if (candidate.providers.length > 1) {
    score += 8;
  }
  if (candidate.coverUrl) {
    score += 4;
  }
  if (isCombo) {
    score -= 35;
  }

  return score;
}

async function fetchAudibleBookHits(params: {
  query: string;
  region: AudibleRegion;
  todayIso: string;
  fetchFn: FetchLike;
  signal?: AbortSignal;
}): Promise<RawBookHit[]> {
  if (params.signal?.aborted) {
    throw createAbortError('Audible book discovery cancelled');
  }
  const tld = REGION_TLD[params.region];
  const targetLanguage = REGION_DEFAULT_LANGUAGE[params.region];
  const qs = new URLSearchParams({
    num_results: '30',
    products_sort_by: 'Relevance',
    response_groups: 'contributors,media,product_attrs,series,rating,category_ladders',
    image_sizes: '500',
    keywords: params.query,
  });
  const url = `https://api.audible.${tld}/1.0/catalog/products?${qs.toString()}`;
  const res = await fetchJsonWithTimeout<{ products?: RawAudibleProduct[] }>(
    url,
    10_000,
    params.fetchFn,
    params.signal,
    { throwOnError: true }
  );

  const hits: RawBookHit[] = [];
  for (const raw of res?.products ?? []) {
    const parsed = parseAudibleProduct(raw, params.region);
    if (!parsed) continue;
    const itemLang = normalizeAudibleLanguage(parsed.language);
    if (itemLang && itemLang !== targetLanguage) continue;
    hits.push(buildHitFromAudible(parsed, params.region, params.todayIso));
  }
  return hits;
}

async function fetchHardcoverBookHits(params: {
  query: string;
  region: AudibleRegion;
  hardcoverToken: string;
  todayIso: string;
  fetchFn: FetchLike;
  signal?: AbortSignal;
}): Promise<RawBookHit[]> {
  if (params.signal?.aborted) {
    throw createAbortError('Hardcover book discovery cancelled');
  }
  const matches = await searchHardcoverMetadata({
    title: params.query,
    region: params.region,
    limit: 20,
    hardcoverToken: params.hardcoverToken,
    fetchFn: params.fetchFn,
    signal: params.signal,
  });

  return matches.map((match) => buildHitFromHardcover(match, params.region, params.todayIso));
}

export async function discoverBooksFromProviders(params: {
  query: string;
  region?: AudibleRegion;
  providers?: BookDiscoveryProvider[];
  hardcoverToken?: string | null;
  todayIso?: string;
  fetchFn?: FetchLike;
  signal?: AbortSignal;
}): Promise<BookDiscoveryResult> {
  const query = params.query.trim();
  if (!query) {
    return { candidates: [], providerErrors: [] };
  }

  const region: AudibleRegion = params.region ?? 'us';
  const fetchFn: FetchLike = params.fetchFn ?? fetch;
  const todayIso = params.todayIso ?? new Date().toISOString().slice(0, 10);
  const requestedProviders: BookDiscoveryProvider[] =
    params.providers && params.providers.length > 0 ? params.providers : ['audible', 'hardcover'];

  const tasks: Array<{
    provider: BookDiscoveryProvider;
    promise: Promise<RawBookHit[]>;
  }> = [];

  if (requestedProviders.includes('audible')) {
    tasks.push({
      provider: 'audible',
      promise: fetchAudibleBookHits({
        query,
        region,
        todayIso,
        fetchFn,
        signal: params.signal,
      }),
    });
  }

  const trimmedHardcoverToken = params.hardcoverToken?.trim() || '';
  const initialErrors: BookDiscoveryProviderError[] = [];
  if (requestedProviders.includes('hardcover') && trimmedHardcoverToken) {
    tasks.push({
      provider: 'hardcover',
      promise: fetchHardcoverBookHits({
        query,
        region,
        hardcoverToken: trimmedHardcoverToken,
        todayIso,
        fetchFn,
        signal: params.signal,
      }),
    });
  } else if (
    requestedProviders.length === 1 &&
    requestedProviders[0] === 'hardcover' &&
    !trimmedHardcoverToken
  ) {
    initialErrors.push({
      provider: 'hardcover',
      message: 'Hardcover API token is not configured. Connect Hardcover in Settings first.',
    });
  }

  if (tasks.length === 0) {
    return { candidates: [], providerErrors: initialErrors };
  }

  const settled = await Promise.allSettled(tasks.map((t) => t.promise));
  if (params.signal?.aborted) {
    throw createAbortError('Book discovery cancelled');
  }

  const rawHits: RawBookHit[] = [];
  const providerErrors: BookDiscoveryProviderError[] = [];

  for (let i = 0; i < settled.length; i++) {
    const result = settled[i]!;
    const provider = tasks[i]!.provider;
    if (result.status === 'fulfilled') {
      rawHits.push(...result.value);
    } else {
      const err = result.reason;
      if (err instanceof Error && err.name === 'AbortError') {
        throw err;
      }
      providerErrors.push({
        provider,
        message: err instanceof Error ? err.message : `${provider} lookup failed`,
      });
    }
  }

  // Prefer Audible hits first so Audible metadata leads when merging duplicates with Hardcover.
  rawHits.sort((a, b) => {
    const srcA = a.candidate.source === 'audible' ? 0 : 1;
    const srcB = b.candidate.source === 'audible' ? 0 : 1;
    if (srcA !== srcB) return srcA - srcB;
    const comboA = a.isCombo ? 1 : 0;
    const comboB = b.isCombo ? 1 : 0;
    return comboA - comboB;
  });

  const mergedHits: RawBookHit[] = [];
  const indexByAsin = new Map<string, number>();
  const indexByIsbn = new Map<string, number>();
  const indexByTitleAuthor = new Map<string, number[]>();

  const hasConflictingIdentity = (
    a: DiscoveredBookCandidate,
    b: DiscoveredBookCandidate
  ): boolean => {
    const aAsin = normalizeAsinKey(a.asin);
    const bAsin = normalizeAsinKey(b.asin);
    if (aAsin && bAsin && aAsin !== bAsin) return true;
    const aSeq = a.seriesSequence?.trim().toLowerCase() || '';
    const bSeq = b.seriesSequence?.trim().toLowerCase() || '';
    if (aSeq && bSeq && aSeq !== bSeq) return true;
    return false;
  };

  for (const hit of rawHits) {
    const asinKey = normalizeAsinKey(hit.candidate.asin);
    const isbnKey = normalizeIsbnKey(hit.candidate.isbn);
    const taKey = buildTitleAuthorKey(hit.candidate.title, hit.candidate.authors[0]);

    let existingIdx: number | undefined;
    if (asinKey && indexByAsin.has(asinKey)) {
      existingIdx = indexByAsin.get(asinKey);
    } else if (isbnKey && indexByIsbn.has(isbnKey)) {
      const candidateIdx = indexByIsbn.get(isbnKey)!;
      if (!hasConflictingIdentity(mergedHits[candidateIdx]!.candidate, hit.candidate)) {
        existingIdx = candidateIdx;
      }
    } else if (taKey && indexByTitleAuthor.has(taKey)) {
      existingIdx = indexByTitleAuthor
        .get(taKey)!
        .find((idx) => !hasConflictingIdentity(mergedHits[idx]!.candidate, hit.candidate));
    }

    if (existingIdx !== undefined) {
      const existing = mergedHits[existingIdx]!;
      const mergedCandidate = mergeCandidates(existing.candidate, hit.candidate, todayIso);
      mergedHits[existingIdx] = {
        candidate: mergedCandidate,
        isCombo: existing.isCombo && hit.isCombo,
      };
      const mergedAsin = normalizeAsinKey(mergedCandidate.asin);
      const mergedIsbn = normalizeIsbnKey(mergedCandidate.isbn);
      if (mergedAsin) indexByAsin.set(mergedAsin, existingIdx);
      if (mergedIsbn) indexByIsbn.set(mergedIsbn, existingIdx);
      continue;
    }

    const nextIdx = mergedHits.length;
    mergedHits.push(hit);
    if (asinKey) indexByAsin.set(asinKey, nextIdx);
    if (isbnKey) indexByIsbn.set(isbnKey, nextIdx);
    if (taKey) {
      const bucket = indexByTitleAuthor.get(taKey);
      if (bucket) bucket.push(nextIdx);
      else indexByTitleAuthor.set(taKey, [nextIdx]);
    }
  }

  mergedHits.sort((a, b) => {
    const diff = scoreCandidate(b, query) - scoreCandidate(a, query);
    if (diff !== 0) return diff;
    return a.candidate.title.localeCompare(b.candidate.title);
  });

  return {
    candidates: mergedHits.slice(0, 30).map((h) => h.candidate),
    providerErrors,
  };
}
