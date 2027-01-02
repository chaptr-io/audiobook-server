import {
  type AudibleBookMatch,
  type AudibleRegion,
  buildAudibleProductUrl,
  type FetchLike,
  fetchJsonWithTimeout,
  isBoxSetOrComboBook,
  isReleasedAudibleBook,
  normalizeAudibleLanguage,
  normalizeSeriesMatchKey,
  parseAudibleProduct,
  parseSequenceSortValue,
  type RawAudibleProduct,
  REGION_DEFAULT_LANGUAGE,
  REGION_TLD,
} from './audible';
import { createAbortError } from './ffprobe';
import { searchHardcoverMetadata } from './metadata-providers';
import { normalizeEntityTypography } from '../services/relations';

export const SERIES_DISCOVERY_PROVIDERS = ['audible', 'hardcover'] as const;
export type SeriesDiscoveryProvider = (typeof SERIES_DISCOVERY_PROVIDERS)[number];

export interface DiscoveredSeriesBook {
  title: string;
  sequence: string | null;
  publishedDate: string | null;
  coverUrl: string | null;
  asin: string | null;
  audibleUrl: string | null;
  hardcoverUrl: string | null;
  isUpcoming: boolean;
  authors: string[];
  narrators: string[];
  source: SeriesDiscoveryProvider;
}

export interface DiscoveredSeriesCandidate {
  key: string;
  name: string;
  primaryAuthor: string | null;
  authors: string[];
  narrators: string[];
  description: string | null;
  providers: SeriesDiscoveryProvider[];
  audibleUrl: string | null;
  hardcoverUrl: string | null;
  bookCount: number;
  releasedCount: number;
  upcomingCount: number;
  coverUrls: string[];
  books: DiscoveredSeriesBook[];
  genres: string[];
  tags: string[];
  publisher: string | null;
}

export interface SeriesDiscoveryProviderError {
  provider: SeriesDiscoveryProvider;
  message: string;
}

export interface SeriesDiscoveryResult {
  candidates: DiscoveredSeriesCandidate[];
  providerErrors: SeriesDiscoveryProviderError[];
}

interface RawSeriesHit {
  seriesName: string;
  seriesKey: string;
  seriesUrl: string | null;
  book: DiscoveredSeriesBook;
  description: string | null;
  genres: string[];
  tags: string[];
  publisher: string | null;
  isCombo: boolean;
}

interface MutableCluster {
  seriesKey: string;
  nameCounts: Map<string, { display: string; count: number; fromAudible: boolean }>;
  authorCounts: Map<string, { display: string; count: number }>;
  authorKeys: Set<string>;
  narratorCounts: Map<string, { display: string; count: number }>;
  genreCounts: Map<string, { display: string; count: number }>;
  tagCounts: Map<string, { display: string; count: number }>;
  publisherCounts: Map<string, { display: string; count: number }>;
  providers: Set<SeriesDiscoveryProvider>;
  audibleUrl: string | null;
  hardcoverUrl: string | null;
  description: string | null;
  hits: RawSeriesHit[];
}

function normalizeTextKey(raw: string | null | undefined): string {
  return (raw ?? '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function normalizeTitleKey(title: string): string {
  return title
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\b(unabridged|abridged|book\s+\d+|volume\s+\d+|vol\.?\s*\d+)\b/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function pickPrimarySeriesKey(name: string): string {
  return normalizeSeriesMatchKey(name) || name.toLowerCase();
}

function hasSharedAuthor(a: Set<string>, b: Set<string>): boolean {
  if (a.size === 0 || b.size === 0) return true;
  for (const key of a) {
    if (b.has(key)) return true;
  }
  return false;
}

function addHitToCluster(cluster: MutableCluster, hit: RawSeriesHit): void {
  cluster.hits.push(hit);
  cluster.providers.add(hit.book.source);
  if (hit.seriesUrl) {
    if (hit.book.source === 'audible' && !cluster.audibleUrl) {
      cluster.audibleUrl = hit.seriesUrl;
    } else if (hit.book.source === 'hardcover' && !cluster.hardcoverUrl) {
      cluster.hardcoverUrl = hit.seriesUrl;
    }
  }

  const nameLower = hit.seriesName.toLowerCase();
  const existingName = cluster.nameCounts.get(nameLower);
  if (existingName) {
    existingName.count++;
    if (hit.book.source === 'audible') existingName.fromAudible = true;
  } else {
    cluster.nameCounts.set(nameLower, {
      display: hit.seriesName,
      count: 1,
      fromAudible: hit.book.source === 'audible',
    });
  }

  for (const author of hit.book.authors) {
    const key = normalizeTextKey(author);
    if (!key) continue;
    cluster.authorKeys.add(key);
    const existing = cluster.authorCounts.get(key);
    if (existing) existing.count++;
    else cluster.authorCounts.set(key, { display: author, count: 1 });
  }

  for (const narrator of hit.book.narrators) {
    const key = normalizeTextKey(narrator);
    if (!key) continue;
    const existing = cluster.narratorCounts.get(key);
    if (existing) existing.count++;
    else cluster.narratorCounts.set(key, { display: narrator, count: 1 });
  }

  for (const genre of hit.genres) {
    const key = normalizeTextKey(genre);
    if (!key) continue;
    const existing = cluster.genreCounts.get(key);
    if (existing) existing.count++;
    else cluster.genreCounts.set(key, { display: genre, count: 1 });
  }

  for (const tag of hit.tags) {
    const key = normalizeTextKey(tag);
    if (!key) continue;
    const existing = cluster.tagCounts.get(key);
    if (existing) existing.count++;
    else cluster.tagCounts.set(key, { display: tag, count: 1 });
  }

  if (hit.publisher) {
    const key = normalizeTextKey(hit.publisher);
    if (key) {
      const existing = cluster.publisherCounts.get(key);
      if (existing) existing.count++;
      else cluster.publisherCounts.set(key, { display: hit.publisher, count: 1 });
    }
  }

  if (!cluster.description && hit.description) {
    cluster.description = hit.description;
  }
}

function createCluster(seriesKey: string): MutableCluster {
  return {
    seriesKey,
    nameCounts: new Map(),
    authorCounts: new Map(),
    authorKeys: new Set(),
    narratorCounts: new Map(),
    genreCounts: new Map(),
    tagCounts: new Map(),
    publisherCounts: new Map(),
    providers: new Set(),
    audibleUrl: null,
    hardcoverUrl: null,
    description: null,
    hits: [],
  };
}

function clusterHits(hits: RawSeriesHit[]): MutableCluster[] {
  const bySeriesKey = new Map<string, RawSeriesHit[]>();
  for (const hit of hits) {
    const bucket = bySeriesKey.get(hit.seriesKey);
    if (bucket) bucket.push(hit);
    else bySeriesKey.set(hit.seriesKey, [hit]);
  }

  const allClusters: MutableCluster[] = [];

  for (const [seriesKey, bucket] of bySeriesKey) {
    // Prefer clustering Audible hits first so canonical Audible names and authors seed clusters.
    const orderedHits = [...bucket].sort((a, b) => {
      const srcA = a.book.source === 'audible' ? 0 : 1;
      const srcB = b.book.source === 'audible' ? 0 : 1;
      return srcA - srcB;
    });

    const clusters: MutableCluster[] = [];
    for (const hit of orderedHits) {
      const hitAuthorKeys = new Set(hit.book.authors.map(normalizeTextKey).filter(Boolean));
      const matchingIndices: number[] = [];
      for (let i = 0; i < clusters.length; i++) {
        if (hasSharedAuthor(clusters[i]!.authorKeys, hitAuthorKeys)) {
          matchingIndices.push(i);
        }
      }
      if (matchingIndices.length === 0) {
        const next = createCluster(seriesKey);
        addHitToCluster(next, hit);
        clusters.push(next);
      } else {
        const primaryIdx = matchingIndices[0]!;
        const primary = clusters[primaryIdx]!;
        addHitToCluster(primary, hit);
        // Transitively merge any other clusters that also share an author with this hit
        if (hitAuthorKeys.size > 0 && matchingIndices.length > 1) {
          for (let j = matchingIndices.length - 1; j >= 1; j--) {
            const dupIdx = matchingIndices[j]!;
            const dup = clusters[dupIdx]!;
            for (const dupHit of dup.hits) {
              addHitToCluster(primary, dupHit);
            }
            clusters.splice(dupIdx, 1);
          }
        }
      }
    }

    // If a shared anthology series (e.g. Star Wars) splits into > 4 disjoint author clusters,
    // collapse it back into a single unified candidate so we don't spam single-book cards.
    if (clusters.length > 4) {
      const merged = createCluster(seriesKey);
      for (const hit of orderedHits) {
        addHitToCluster(merged, hit);
      }
      allClusters.push(merged);
    } else {
      allClusters.push(...clusters);
    }
  }

  return allClusters;
}

function isDecimalSequence(sequence: string | null): boolean {
  const num = parseSequenceSortValue(sequence);
  return Number.isFinite(num) && !Number.isInteger(num);
}

function finalizeCluster(
  cluster: MutableCluster,
  todayIso: string,
  region: AudibleRegion
): DiscoveredSeriesCandidate {
  // Pick canonical display name (prefer Audible-sourced, then highest count, then shortest)
  let canonicalName = cluster.hits[0]?.seriesName ?? '';
  let bestNameScore = -1;
  for (const entry of cluster.nameCounts.values()) {
    const score = (entry.fromAudible ? 1000 : 0) + entry.count * 10 - entry.display.length * 0.01;
    if (score > bestNameScore) {
      bestNameScore = score;
      canonicalName = entry.display;
    }
  }

  const sortedAuthors = Array.from(cluster.authorCounts.values())
    .sort((a, b) => b.count - a.count || a.display.localeCompare(b.display))
    .map((entry) => entry.display);
  const sortedNarrators = Array.from(cluster.narratorCounts.values())
    .sort((a, b) => b.count - a.count || a.display.localeCompare(b.display))
    .map((entry) => entry.display);
  const sortedGenres = Array.from(cluster.genreCounts.values())
    .sort((a, b) => b.count - a.count || a.display.localeCompare(b.display))
    .map((entry) => entry.display);
  const sortedTags = Array.from(cluster.tagCounts.values())
    .sort((a, b) => b.count - a.count || a.display.localeCompare(b.display))
    .map((entry) => entry.display);
  const sortedPublishers = Array.from(cluster.publisherCounts.values())
    .sort((a, b) => b.count - a.count || a.display.localeCompare(b.display))
    .map((entry) => entry.display);

  // Deduplicate books within the cluster: individual books before combos, Audible before Hardcover,
  // released/standard editions before upcoming/dramatized/abridged
  const isSecondaryEdition = (title: string) =>
    /\b(dramatized|abridged|graphic\s*audio)\b/i.test(title);
  const sortedHits = [...cluster.hits].sort((a, b) => {
    const comboA = a.isCombo ? 1 : 0;
    const comboB = b.isCombo ? 1 : 0;
    if (comboA !== comboB) return comboA - comboB;
    const srcA = a.book.source === 'audible' ? 0 : 1;
    const srcB = b.book.source === 'audible' ? 0 : 1;
    if (srcA !== srcB) return srcA - srcB;
    const seqA = parseSequenceSortValue(a.book.sequence);
    const seqB = parseSequenceSortValue(b.book.sequence);
    if (seqA !== seqB) return seqA - seqB;
    const secA = isSecondaryEdition(a.book.title) ? 1 : 0;
    const secB = isSecondaryEdition(b.book.title) ? 1 : 0;
    if (secA !== secB) return secA - secB;
    const upA = a.book.isUpcoming ? 1 : 0;
    const upB = b.book.isUpcoming ? 1 : 0;
    if (upA !== upB) return upA - upB;
    return a.book.title.localeCompare(b.book.title);
  });

  // Prefer the earliest book's (e.g. Book 1) description for the series blurb
  const earliestDescription =
    sortedHits.find((h) => !h.isCombo && h.description?.trim())?.description ?? cluster.description;
  cluster.description = earliestDescription;

  const seenAsins = new Set<string>();
  const seenSeqKeys = new Set<string>();
  const seenTitles = new Set<string>();
  const dedupedIndividual: DiscoveredSeriesBook[] = [];
  const dedupedCombos: DiscoveredSeriesBook[] = [];

  for (const hit of sortedHits) {
    const book = hit.book;
    const asinKey = book.asin?.trim().toUpperCase() || null;
    if (asinKey && seenAsins.has(asinKey)) continue;

    const seqNum = parseSequenceSortValue(book.sequence);
    const seqNorm = book.sequence?.trim().toLowerCase() ?? '';
    const titleKey = normalizeTitleKey(book.title);

    if (hit.isCombo) {
      if (titleKey && seenTitles.has(titleKey)) continue;
      if (asinKey) seenAsins.add(asinKey);
      if (titleKey) seenTitles.add(titleKey);
      dedupedCombos.push(book);
      continue;
    }

    if (Number.isFinite(seqNum)) {
      const seqKey = seqNorm || String(seqNum);
      if (seenSeqKeys.has(seqKey)) continue;
      seenSeqKeys.add(seqKey);
    } else {
      if (titleKey && seenTitles.has(titleKey)) continue;
    }

    if (asinKey) seenAsins.add(asinKey);
    if (titleKey) seenTitles.add(titleKey);
    dedupedIndividual.push(book);
  }

  const books = dedupedIndividual.length > 0 ? dedupedIndividual : dedupedCombos;
  books.sort((a, b) => {
    const seqA = parseSequenceSortValue(a.sequence);
    const seqB = parseSequenceSortValue(b.sequence);
    if (seqA !== seqB) return seqA - seqB;
    return a.title.localeCompare(b.title);
  });

  let releasedCount = 0;
  let upcomingCount = 0;
  for (const b of books) {
    if (b.isUpcoming || !isReleasedAudibleBook(b.publishedDate, todayIso)) {
      upcomingCount++;
    } else {
      releasedCount++;
    }
  }

  const coverUrls: string[] = [];
  const seenCovers = new Set<string>();
  const pushCovers = (candidates: DiscoveredSeriesBook[]) => {
    for (const b of candidates) {
      if (coverUrls.length >= 4) break;
      if (!b.coverUrl || seenCovers.has(b.coverUrl)) continue;
      seenCovers.add(b.coverUrl);
      coverUrls.push(b.coverUrl);
    }
  };
  const mainBooks = books.filter((b) => !isDecimalSequence(b.sequence));
  pushCovers(mainBooks.filter((b) => b.source === 'audible'));
  pushCovers(mainBooks.filter((b) => b.source !== 'audible'));
  if (coverUrls.length === 0) {
    pushCovers(books.filter((b) => b.source === 'audible'));
    pushCovers(books.filter((b) => b.source !== 'audible'));
  }

  const providers: SeriesDiscoveryProvider[] = [];
  if (cluster.providers.has('audible')) providers.push('audible');
  if (cluster.providers.has('hardcover')) providers.push('hardcover');

  const audibleTld = REGION_TLD[region];
  const audibleUrl = providers.includes('audible')
    ? (cluster.audibleUrl ??
      `https://www.audible.${audibleTld}/search?keywords=${encodeURIComponent(canonicalName)}`)
    : null;
  const hardcoverUrl = providers.includes('hardcover')
    ? (cluster.hardcoverUrl ??
      `https://hardcover.app/search?q=${encodeURIComponent(canonicalName)}`)
    : null;

  const primaryAuthor = sortedAuthors[0] ?? null;
  const authorKeySuffix = primaryAuthor ? normalizeTextKey(primaryAuthor) : '';
  const key = authorKeySuffix ? `${cluster.seriesKey}::${authorKeySuffix}` : cluster.seriesKey;

  return {
    key,
    name: canonicalName,
    primaryAuthor,
    authors: sortedAuthors.slice(0, 6),
    narrators: sortedNarrators.slice(0, 6),
    description: cluster.description,
    providers,
    audibleUrl,
    hardcoverUrl,
    bookCount: books.length,
    releasedCount,
    upcomingCount,
    coverUrls,
    books,
    genres: sortedGenres.slice(0, 8),
    tags: sortedTags.slice(0, 12),
    publisher: sortedPublishers[0] ?? null,
  };
}

function scoreCandidate(candidate: DiscoveredSeriesCandidate, rawQuery: string): number {
  const queryLower = rawQuery.trim().toLowerCase();
  const querySeriesKey = pickPrimarySeriesKey(rawQuery);
  const queryTokens = normalizeTextKey(rawQuery).split(' ').filter(Boolean);

  const nameLower = candidate.name.toLowerCase();
  const nameSeriesKey = pickPrimarySeriesKey(candidate.name);
  const authorsText = normalizeTextKey(candidate.authors.join(' '));
  const combinedHaystack = `${normalizeTextKey(candidate.name)} ${authorsText}`.trim();

  let score = 0;
  if (nameLower === queryLower || (querySeriesKey && nameSeriesKey === querySeriesKey)) {
    score += 120;
  } else if (
    nameLower.startsWith(queryLower) ||
    (querySeriesKey && nameSeriesKey.startsWith(querySeriesKey))
  ) {
    score += 75;
  } else if (
    nameLower.includes(queryLower) ||
    (querySeriesKey && nameSeriesKey.includes(querySeriesKey))
  ) {
    score += 50;
  }

  if (queryTokens.length > 0) {
    const matchedTokens = queryTokens.filter((token) => combinedHaystack.includes(token)).length;
    if (matchedTokens === queryTokens.length) {
      score += 30;
    } else if (matchedTokens > 0) {
      score += Math.round((matchedTokens / queryTokens.length) * 18);
    }
  }

  const queryNormKey = normalizeTextKey(rawQuery);
  if (authorsText && queryNormKey.length >= 3 && authorsText.includes(queryNormKey)) {
    score += 25;
  }

  if (candidate.providers.includes('audible')) {
    score += 15;
  }

  score += Math.min(candidate.bookCount, 12) * 2;
  return score;
}

async function fetchAudibleSeriesHits(params: {
  query: string;
  region: AudibleRegion;
  todayIso: string;
  fetchFn: FetchLike;
  signal?: AbortSignal;
}): Promise<RawSeriesHit[]> {
  if (params.signal?.aborted) {
    throw createAbortError('Audible series discovery cancelled');
  }
  const tld = REGION_TLD[params.region];
  const targetLanguage = REGION_DEFAULT_LANGUAGE[params.region];
  const qs = new URLSearchParams({
    num_results: '50',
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

  const hits: RawSeriesHit[] = [];
  for (const raw of res?.products ?? []) {
    const parsed = parseAudibleProduct(raw, params.region);
    if (!parsed || parsed.seriesList.length === 0) continue;

    const itemLang = normalizeAudibleLanguage(parsed.language);
    if (itemLang && itemLang !== targetLanguage) continue;

    for (const entry of parsed.seriesList) {
      const seriesName = normalizeEntityTypography(entry.name);
      if (!seriesName) continue;
      const isUpcoming = !isReleasedAudibleBook(parsed.publishedDate, params.todayIso);
      hits.push({
        seriesName,
        seriesKey: pickPrimarySeriesKey(seriesName),
        seriesUrl: entry.sourceUrl ?? null,
        description: parsed.description,
        genres: parsed.genres,
        tags: parsed.tags,
        publisher: parsed.publisher,
        isCombo: isBoxSetOrComboBook({ title: parsed.title, sequence: entry.sequence }),
        book: {
          title: parsed.title,
          sequence: entry.sequence,
          publishedDate: parsed.publishedDate,
          coverUrl: parsed.coverUrl,
          asin: parsed.asin,
          audibleUrl: buildAudibleProductUrl(parsed.asin, params.region),
          hardcoverUrl: null,
          isUpcoming,
          authors: parsed.authors,
          narrators: parsed.narrators,
          source: 'audible',
        },
      });
    }
  }

  return hits;
}

async function fetchHardcoverSeriesHits(params: {
  query: string;
  region: AudibleRegion;
  hardcoverToken: string;
  hardcoverAudioOnly?: boolean;
  todayIso: string;
  fetchFn: FetchLike;
  signal?: AbortSignal;
}): Promise<RawSeriesHit[]> {
  if (params.signal?.aborted) {
    throw createAbortError('Hardcover series discovery cancelled');
  }
  const matches: AudibleBookMatch[] = await searchHardcoverMetadata({
    title: params.query,
    region: params.region,
    limit: 20,
    hardcoverToken: params.hardcoverToken,
    hardcoverAudioOnly: params.hardcoverAudioOnly,
    fetchFn: params.fetchFn,
    signal: params.signal,
  });

  const hits: RawSeriesHit[] = [];
  for (const match of matches) {
    if (!match.seriesList || match.seriesList.length === 0) continue;
    for (const entry of match.seriesList) {
      const seriesName = normalizeEntityTypography(entry.name);
      if (!seriesName) continue;
      const isUpcoming = !isReleasedAudibleBook(match.publishedDate, params.todayIso);
      const cleanAsin = match.asin?.trim() || null;
      hits.push({
        seriesName,
        seriesKey: pickPrimarySeriesKey(seriesName),
        seriesUrl: entry.sourceUrl ?? null,
        description: match.description,
        genres: match.genres,
        tags: match.tags,
        publisher: match.publisher,
        isCombo: isBoxSetOrComboBook({ title: match.title, sequence: entry.sequence }),
        book: {
          title: match.title,
          sequence: entry.sequence,
          publishedDate: match.publishedDate,
          coverUrl: match.coverUrl,
          asin: cleanAsin,
          audibleUrl: cleanAsin ? buildAudibleProductUrl(cleanAsin, params.region) : null,
          hardcoverUrl: match.sourceUrl ?? null,
          isUpcoming,
          authors: match.authors,
          narrators: match.narrators,
          source: 'hardcover',
        },
      });
    }
  }

  return hits;
}

export async function discoverSeriesFromProviders(params: {
  query: string;
  region?: AudibleRegion;
  providers?: SeriesDiscoveryProvider[];
  hardcoverToken?: string | null;
  hardcoverAudioOnly?: boolean;
  todayIso?: string;
  fetchFn?: FetchLike;
  signal?: AbortSignal;
}): Promise<SeriesDiscoveryResult> {
  const query = params.query.trim();
  if (!query) {
    return { candidates: [], providerErrors: [] };
  }

  const region: AudibleRegion = params.region ?? 'us';
  const fetchFn: FetchLike = params.fetchFn ?? fetch;
  const todayIso = params.todayIso ?? new Date().toISOString().slice(0, 10);
  const requestedProviders: SeriesDiscoveryProvider[] =
    params.providers && params.providers.length > 0 ? params.providers : ['audible', 'hardcover'];

  const tasks: Array<{
    provider: SeriesDiscoveryProvider;
    promise: Promise<RawSeriesHit[]>;
  }> = [];

  if (requestedProviders.includes('audible')) {
    tasks.push({
      provider: 'audible',
      promise: fetchAudibleSeriesHits({
        query,
        region,
        todayIso,
        fetchFn,
        signal: params.signal,
      }),
    });
  }

  const trimmedHardcoverToken = params.hardcoverToken?.trim() || '';
  const initialErrors: SeriesDiscoveryProviderError[] = [];
  if (requestedProviders.includes('hardcover') && trimmedHardcoverToken) {
    tasks.push({
      provider: 'hardcover',
      promise: fetchHardcoverSeriesHits({
        query,
        region,
        hardcoverToken: trimmedHardcoverToken,
        hardcoverAudioOnly: params.hardcoverAudioOnly,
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
    throw createAbortError('Series discovery cancelled');
  }

  const allHits: RawSeriesHit[] = [];
  const providerErrors: SeriesDiscoveryProviderError[] = [];

  for (let i = 0; i < settled.length; i++) {
    const result = settled[i]!;
    const provider = tasks[i]!.provider;
    if (result.status === 'fulfilled') {
      allHits.push(...result.value);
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

  const clusters = clusterHits(allHits);
  const candidates = clusters
    .map((cluster) => finalizeCluster(cluster, todayIso, region))
    .sort((a, b) => {
      const scoreDiff = scoreCandidate(b, query) - scoreCandidate(a, query);
      if (scoreDiff !== 0) return scoreDiff;
      if (b.bookCount !== a.bookCount) return b.bookCount - a.bookCount;
      return a.name.localeCompare(b.name);
    })
    .slice(0, 25);

  return { candidates, providerErrors };
}
