import {
  type AudibleRegion,
  type FetchLike,
  fetchJsonWithTimeout,
  parseAudibleProduct,
  type RawAudibleProduct,
  REGION_TLD,
} from '../audible';
import { createAbortError } from '../ffprobe';

export const REGION_DEFAULT_LANGUAGE: Record<AudibleRegion, string> = {
  us: 'english',
  uk: 'english',
  ca: 'english',
  au: 'english',
  in: 'english',
  de: 'german',
  fr: 'french',
  es: 'spanish',
  it: 'italian',
  jp: 'japanese',
};

const LANGUAGE_ALIASES: Record<string, string> = {
  en: 'english',
  eng: 'english',
  english: 'english',
  de: 'german',
  deu: 'german',
  ger: 'german',
  deutsch: 'german',
  german: 'german',
  fr: 'french',
  fra: 'french',
  fre: 'french',
  francais: 'french',
  français: 'french',
  french: 'french',
  es: 'spanish',
  spa: 'spanish',
  espanol: 'spanish',
  español: 'spanish',
  spanish: 'spanish',
  it: 'italian',
  ita: 'italian',
  italiano: 'italian',
  italian: 'italian',
  ja: 'japanese',
  jp: 'japanese',
  jpn: 'japanese',
  japanese: 'japanese',
  pt: 'portuguese',
  por: 'portuguese',
  portuguese: 'portuguese',
  nl: 'dutch',
  nld: 'dutch',
  dut: 'dutch',
  dutch: 'dutch',
  sv: 'swedish',
  swe: 'swedish',
  swedish: 'swedish',
  pl: 'polish',
  pol: 'polish',
  polish: 'polish',
  ru: 'russian',
  rus: 'russian',
  russian: 'russian',
  zh: 'chinese',
  zho: 'chinese',
  chi: 'chinese',
  chinese: 'chinese',
  ko: 'korean',
  kor: 'korean',
  korean: 'korean',
};

export function normalizeAudibleLanguage(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return null;
  if (LANGUAGE_ALIASES[trimmed]) return LANGUAGE_ALIASES[trimmed]!;
  // Handle locale tags like "en-US", "en_GB", "de-DE"
  const primary = trimmed.split(/[-_\s]/)[0] ?? '';
  if (primary && LANGUAGE_ALIASES[primary]) return LANGUAGE_ALIASES[primary]!;
  return trimmed;
}

export function inferPreferredLanguage(
  languages: Array<string | null | undefined>,
  region: AudibleRegion = 'us'
): string {
  const counts = new Map<string, number>();
  for (const raw of languages) {
    const norm = normalizeAudibleLanguage(raw);
    if (!norm) continue;
    counts.set(norm, (counts.get(norm) ?? 0) + 1);
  }
  let best: string | null = null;
  let bestCount = 0;
  for (const [lang, count] of counts) {
    if (count > bestCount) {
      bestCount = count;
      best = lang;
    }
  }
  return best ?? REGION_DEFAULT_LANGUAGE[region];
}

export function buildAudibleProductUrl(asin: string, region: AudibleRegion = 'us'): string {
  const tld = REGION_TLD[region];
  return `https://www.audible.${tld}/pd/${encodeURIComponent(asin)}`;
}

export interface AudibleSeriesBookItem {
  asin: string;
  title: string;
  subtitle: string | null;
  authors: string[];
  narrators: string[];
  sequence: string | null;
  coverUrl: string | null;
  publishedDate: string | null;
  durationSec: number | null;
  rating?: number | null;
  ratingCount?: number | null;
  language?: string | null;
  region: AudibleRegion;
  audibleUrl: string;
}

export interface AudibleAuthorBookItem extends AudibleSeriesBookItem {
  seriesName: string | null;
}

const DRAMATIZED_SERIES_SUFFIX_RE = /\s*[[(]\s*dramatized(?:\s+adaptation)?\s*[\])]\s*$/i;
const DRAMATIZED_TITLE_RE =
  /(?:[[(]\s*dramatized(?:\s+adaptation)?\s*[\])]|\bdramatized\s+adaptation\b)/i;

export function normalizeSeriesMatchKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/\bdramatized(?:\s+adaptation)?\b/g, ' ')
    .replace(/\b(the|a|an)\b/g, ' ')
    .replace(/\b(series|trilogy|duology|quartet|saga|cycle|chronicles)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function normalizeBookTitleKey(title: string): string {
  return title
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function extractCoveredSequenceNumbers(sequences: Array<string | null | undefined>): Set<number> {
  const covered = new Set<number>();
  for (const raw of sequences) {
    if (!raw) continue;
    const cleaned = raw
      .trim()
      .replace(/^#/, '')
      .replace(/^books?\s*/i, '')
      .trim();
    if (!cleaned) continue;
    const comboNums = extractComboSequenceNumbers({ title: raw, sequence: raw });
    if (comboNums.length >= 2) {
      for (const n of comboNums) covered.add(n);
      continue;
    }
    const rangeMatch = cleaned.match(/^(\d+)\s*[-–—]\s*(\d+)$/);
    if (rangeMatch) {
      const start = Number.parseInt(rangeMatch[1]!, 10);
      const end = Number.parseInt(rangeMatch[2]!, 10);
      if (start >= 1 && end >= start && end <= 150 && end - start <= 50) {
        for (let n = start; n <= end; n++) covered.add(n);
      }
      continue;
    }
    const numMatch = cleaned.match(/^(\d+(?:\.\d+)?)$/);
    if (numMatch) {
      const num = Number.parseFloat(numMatch[1]!);
      if (Number.isFinite(num) && num >= 0 && num <= 150) {
        covered.add(num);
      }
    }
  }
  return covered;
}

const BOX_SET_TITLE_PATTERNS: ReadonlyArray<RegExp> = [
  /\bbox(?:ed)?\s*set\b/i,
  /\bboxset\b/i,
  /\bomnibus\b/i,
  /\b\d+\s*[-–—]\s*in\s*[-–—]\s*1\b/i,
  /\b\d+\s*[-–—]?\s*book\s+(?:bundle|collection|set|pack)\b/i,
  /\b(?:books?|volumes?|vols?\.?)\s+\d+\s*(?:[-–—]|to|through|thru|&|and|\+)\s*\d+\b/i,
  /\bcomplete\s+(?:series|trilogy|duology|quartet|quintet|saga)\b/i,
  /\b(?:series|trilogy|duology|quartet|quintet)\s+(?:bundle|collection|set)\b/i,
  /\bbook\s+bundle\b/i,
];

function expandSequenceRange(start: number, end: number): number[] {
  if (!Number.isInteger(start) || !Number.isInteger(end)) return [];
  if (start < 1 || end <= start || end > 150 || end - start > 50) return [];
  const nums: number[] = [];
  for (let n = start; n <= end; n++) nums.push(n);
  return nums;
}

export function extractComboSequenceNumbers(item: {
  sequence?: string | null;
  title?: string | null;
  subtitle?: string | null;
}): number[] {
  if (item.sequence) {
    const cleaned = item.sequence
      .trim()
      .replace(/^#/, '')
      .replace(/^books?\s*/i, '')
      .trim();
    if (cleaned) {
      const rangeMatch = cleaned.match(/^(\d+)\s*(?:[-–—]|to|through|thru)\s*(\d+)$/i);
      if (rangeMatch) {
        const expanded = expandSequenceRange(
          Number.parseInt(rangeMatch[1]!, 10),
          Number.parseInt(rangeMatch[2]!, 10)
        );
        if (expanded.length >= 2) return expanded;
      }
      if (/(?:,|&|\+|\band\b)/i.test(cleaned)) {
        const parts = cleaned
          .split(/\s*(?:,|&|\+|\band\b)\s*/i)
          .map((p) => p.trim())
          .filter(Boolean);
        if (parts.length >= 2 && parts.every((p) => /^\d+(?:\.\d+)?$/.test(p))) {
          const unique = Array.from(
            new Set(
              parts
                .map((p) => Number.parseFloat(p))
                .filter((n) => Number.isFinite(n) && n >= 0 && n <= 150)
            )
          ).sort((a, b) => a - b);
          if (unique.length >= 2) return unique;
        }
      }
    }
  }

  const text = [item.title ?? '', item.subtitle ?? ''].filter(Boolean).join(' ');
  if (text) {
    const rangeMatch = text.match(
      /\b(?:books?|volumes?|vols?\.?|parts?)\s+(\d+)\s*(?:[-–—]|to|through|thru)\s*(\d+)\b/i
    );
    if (rangeMatch) {
      const expanded = expandSequenceRange(
        Number.parseInt(rangeMatch[1]!, 10),
        Number.parseInt(rangeMatch[2]!, 10)
      );
      if (expanded.length >= 2) return expanded;
    }
    const pairMatch = text.match(
      /\b(?:books?|volumes?|vols?\.?|parts?)\s+(\d+)\s*(?:&|and|\+)\s*(\d+)\b/i
    );
    if (pairMatch) {
      const a = Number.parseInt(pairMatch[1]!, 10);
      const b = Number.parseInt(pairMatch[2]!, 10);
      if (a >= 1 && b >= 1 && a !== b && a <= 150 && b <= 150) {
        return a < b ? [a, b] : [b, a];
      }
    }
  }

  return [];
}

export function isBoxSetOrComboBook(item: {
  sequence?: string | null;
  title: string;
  subtitle?: string | null;
}): boolean {
  if (extractComboSequenceNumbers(item).length >= 2) return true;
  const text = [item.title, item.subtitle ?? ''].filter(Boolean).join(' ');
  return BOX_SET_TITLE_PATTERNS.some((pattern) => pattern.test(text));
}

export function parseSequenceSortValue(sequence: string | null): number {
  if (!sequence) return Number.POSITIVE_INFINITY;
  const cleaned = sequence
    .trim()
    .replace(/^#/, '')
    .replace(/^book\s*/i, '')
    .trim();
  const m = cleaned.match(/^(\d+(?:\.\d+)?)/);
  if (!m) return Number.POSITIVE_INFINITY;
  const num = Number.parseFloat(m[1]!);
  return Number.isFinite(num) ? num : Number.POSITIVE_INFINITY;
}

export async function searchAudibleSeriesBooks(params: {
  seriesName: string;
  author?: string | null;
  region?: AudibleRegion;
  language?: string | null;
  fetchFn?: FetchLike;
  signal?: AbortSignal;
}): Promise<AudibleSeriesBookItem[]> {
  const seriesName = params.seriesName.trim();
  if (!seriesName) return [];
  const region: AudibleRegion = params.region ?? 'us';
  const targetLanguage =
    normalizeAudibleLanguage(params.language) ?? REGION_DEFAULT_LANGUAGE[region];
  const fetchFn: FetchLike = params.fetchFn ?? fetch;
  const tld = REGION_TLD[region];
  const isDramatizedSeries = DRAMATIZED_SERIES_SUFFIX_RE.test(seriesName);
  const baseSeriesName = isDramatizedSeries
    ? seriesName.replace(DRAMATIZED_SERIES_SUFFIX_RE, '').trim() || seriesName
    : seriesName;
  const targetKey = normalizeSeriesMatchKey(baseSeriesName);
  const targetLower = baseSeriesName.toLowerCase();

  const queries: string[] = [];
  const cleanAuthor = params.author?.trim() ?? '';
  if (isDramatizedSeries) {
    if (cleanAuthor) {
      queries.push(`${baseSeriesName} dramatized ${cleanAuthor}`);
    }
    queries.push(`${baseSeriesName} dramatized`);
  } else {
    if (cleanAuthor) {
      queries.push(`${baseSeriesName} ${cleanAuthor}`);
    }
    queries.push(baseSeriesName);
  }

  const seenAsins = new Set<string>();
  const exactMatched: AudibleSeriesBookItem[] = [];
  const fuzzyMatched: AudibleSeriesBookItem[] = [];

  for (const keywords of queries) {
    if (params.signal?.aborted) {
      throw createAbortError('Audible series search cancelled');
    }
    const qs = new URLSearchParams({
      num_results: '50',
      products_sort_by: 'Relevance',
      response_groups: 'contributors,media,product_attrs,series,rating',
      image_sizes: '500',
      keywords,
    });
    const url = `https://api.audible.${tld}/1.0/catalog/products?${qs.toString()}`;
    const res = await fetchJsonWithTimeout<{ products?: RawAudibleProduct[] }>(
      url,
      8000,
      fetchFn,
      params.signal,
      { throwOnError: true }
    );
    const rawProducts = res?.products ?? [];
    for (const prod of rawProducts) {
      const parsed = parseAudibleProduct(prod, region);
      if (!parsed || seenAsins.has(parsed.asin)) continue;
      const itemLang = normalizeAudibleLanguage(parsed.language);
      if (itemLang && itemLang !== targetLanguage) continue;

      if (isDramatizedSeries) {
        const titleAndSub = `${parsed.title} ${parsed.subtitle ?? ''}`;
        const publisher = parsed.publisher ?? '';
        const isDramatizedProduct =
          DRAMATIZED_TITLE_RE.test(titleAndSub) || /graphic\s*audio/i.test(publisher);
        if (!isDramatizedProduct) continue;
      }

      const exactMatch = parsed.seriesList.find((entry) => {
        const entryLower = entry.name.toLowerCase();
        if (entryLower === targetLower) return true;
        const entryKey = normalizeSeriesMatchKey(entry.name);
        return Boolean(targetKey && entryKey && entryKey === targetKey);
      });
      const fuzzyMatch = exactMatch
        ? null
        : parsed.seriesList.find((entry) => {
            const entryKey = normalizeSeriesMatchKey(entry.name);
            if (!targetKey || !entryKey || targetKey.length < 4 || entryKey.length < 4) {
              return false;
            }
            const paddedEntry = ` ${entryKey} `;
            const paddedTarget = ` ${targetKey} `;
            return paddedEntry.includes(paddedTarget) || paddedTarget.includes(paddedEntry);
          });
      const matchingSeries = exactMatch ?? fuzzyMatch;
      if (!matchingSeries) continue;

      if (cleanAuthor && parsed.authors.length > 0) {
        const authorNorm = normalizeSeriesMatchKey(cleanAuthor);
        const authorTokens = authorNorm.split(' ').filter((t) => t.length >= 2);
        const authorMatches = parsed.authors.some((a) => {
          const candNorm = normalizeSeriesMatchKey(a);
          if (!candNorm) return false;
          if (candNorm === authorNorm) return true;
          const candTokens = new Set(candNorm.split(' ').filter((t) => t.length >= 2));
          return authorTokens.length > 0 && authorTokens.every((t) => candTokens.has(t));
        });
        if (!authorMatches) continue;
      }

      seenAsins.add(parsed.asin);
      const item: AudibleSeriesBookItem = {
        asin: parsed.asin,
        title: parsed.title,
        subtitle: parsed.subtitle,
        authors: parsed.authors,
        narrators: parsed.narrators,
        sequence: matchingSeries.sequence,
        coverUrl: parsed.coverUrl,
        publishedDate: parsed.publishedDate,
        durationSec: parsed.durationSec,
        rating: parsed.rating ?? null,
        ratingCount: parsed.ratingCount ?? null,
        language: itemLang,
        region,
        audibleUrl: buildAudibleProductUrl(parsed.asin, region),
      };
      if (exactMatch) {
        exactMatched.push(item);
      } else {
        fuzzyMatched.push(item);
      }
    }
    if (exactMatched.length > 0) break;
  }

  const matched = exactMatched.length > 0 ? exactMatched : fuzzyMatched;

  matched.sort((a, b) => {
    const numA = parseSequenceSortValue(a.sequence);
    const numB = parseSequenceSortValue(b.sequence);
    if (numA !== numB) return numA - numB;
    const comboA = isBoxSetOrComboBook(a) ? 1 : 0;
    const comboB = isBoxSetOrComboBook(b) ? 1 : 0;
    if (comboA !== comboB) return comboA - comboB;
    const langMatchA = a.language === targetLanguage ? 0 : 1;
    const langMatchB = b.language === targetLanguage ? 0 : 1;
    if (langMatchA !== langMatchB) return langMatchA - langMatchB;
    return a.title.localeCompare(b.title);
  });

  return matched;
}

export function isReleasedAudibleBook(
  publishedDate: string | null | undefined,
  todayIso: string = new Date().toISOString().slice(0, 10)
): boolean {
  if (!publishedDate) return true;
  const trimmed = publishedDate.trim();
  const match = trimmed.match(/^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?/);
  if (!match) return true;
  const year = match[1]!;
  const month = match[2] ?? '01';
  const day = match[3] ?? '01';
  const normalized = `${year}-${month}-${day}`;
  return normalized <= todayIso;
}

export function countReleasedMissingBooks(
  items: ReadonlyArray<Pick<AudibleSeriesBookItem, 'publishedDate'>>,
  todayIso?: string
): number {
  let count = 0;
  for (const item of items) {
    if (isReleasedAudibleBook(item.publishedDate, todayIso)) {
      count++;
    }
  }
  return count;
}

export function filterMissingAudibleSeriesBooks(
  audibleBooks: AudibleSeriesBookItem[],
  ownedBooks: Array<{ asin?: string | null; sequence?: string | null; title: string }>
): AudibleSeriesBookItem[] {
  const ownedAsins = new Set(
    ownedBooks.map((b) => b.asin?.trim().toUpperCase()).filter((a): a is string => Boolean(a))
  );
  const ownedSequences = extractCoveredSequenceNumbers(ownedBooks.map((b) => b.sequence));
  const ownedTitleKeys = new Set(
    ownedBooks.map((b) => normalizeBookTitleKey(b.title)).filter(Boolean)
  );

  const individualBooks: AudibleSeriesBookItem[] = [];
  const comboBooks: AudibleSeriesBookItem[] = [];
  const availableIndividualSeqs = new Set<number>();

  for (const item of audibleBooks) {
    if (isBoxSetOrComboBook(item)) {
      comboBooks.push(item);
    } else {
      individualBooks.push(item);
      const seqNum = parseSequenceSortValue(item.sequence);
      if (Number.isFinite(seqNum)) {
        availableIndividualSeqs.add(seqNum);
      }
    }
  }

  const seenSequences = new Set<string>();
  const seenUnnumberedTitles = new Set<string>();
  const missing: AudibleSeriesBookItem[] = [];

  for (const item of individualBooks) {
    const itemAsin = item.asin.trim().toUpperCase();
    if (ownedAsins.has(itemAsin)) continue;

    const seqNum = parseSequenceSortValue(item.sequence);
    if (Number.isFinite(seqNum) && ownedSequences.has(seqNum)) continue;

    // If the Audible book has a known sequence number that is not owned, only match
    // by title against unnumbered owned books so series where every book shares the
    // same title (e.g. "The Hunter's Code" Book 1, Book 2, ..., Book 12) aren't hidden.
    const titleKey = normalizeBookTitleKey(item.title);
    if (titleKey) {
      if (Number.isFinite(seqNum)) {
        const unnumberedMatches = ownedBooks.some((b) => {
          if (Number.isFinite(parseSequenceSortValue(b.sequence ?? null))) return false;
          if (normalizeBookTitleKey(b.title) !== titleKey) return false;
          const bAsin = b.asin?.trim().toUpperCase() || '';
          return !(bAsin && itemAsin && bAsin !== itemAsin);
        });
        if (unnumberedMatches) continue;
      } else {
        const titleMatches = ownedBooks.some((b) => {
          if (normalizeBookTitleKey(b.title) !== titleKey) return false;
          const bAsin = b.asin?.trim().toUpperCase() || '';
          return !(bAsin && itemAsin && bAsin !== itemAsin);
        });
        if (titleMatches) continue;
      }
    }

    // Deduplicate multiple editions of the same sequence number (e.g. abridged vs unabridged)
    if (Number.isFinite(seqNum)) {
      const seqKey = String(seqNum);
      if (seenSequences.has(seqKey)) continue;
      seenSequences.add(seqKey);
    } else if (titleKey) {
      const dedupeKey = itemAsin ? `${titleKey}::${itemAsin}` : titleKey;
      if (seenUnnumberedTitles.has(dedupeKey)) continue;
      seenUnnumberedTitles.add(dedupeKey);
    }

    missing.push(item);
  }

  // Only fall back to box sets / combo editions if they cover books not available individually
  const seenComboKeys = new Set<string>();
  for (const item of comboBooks) {
    if (ownedAsins.has(item.asin.trim().toUpperCase())) continue;

    const titleKey = normalizeBookTitleKey(item.title);
    if (titleKey && ownedTitleKeys.has(titleKey)) continue;

    const covered = extractComboSequenceNumbers(item);
    if (covered.length > 0) {
      const allCoveredByOwnedOrIndividual = covered.every(
        (n) => ownedSequences.has(n) || availableIndividualSeqs.has(n)
      );
      if (allCoveredByOwnedOrIndividual) continue;

      const comboKey = covered.join(',');
      if (seenComboKeys.has(comboKey)) continue;
      seenComboKeys.add(comboKey);
    } else if (individualBooks.length > 0) {
      continue;
    }

    missing.push(item);
  }

  missing.sort((a, b) => {
    const numA = parseSequenceSortValue(a.sequence);
    const numB = parseSequenceSortValue(b.sequence);
    if (numA !== numB) return numA - numB;
    return 0;
  });

  return missing;
}

export function normalizeAuthorMatchKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function contributorMatchesTarget(contributors: string[], targetKey: string): boolean {
  if (!targetKey) return false;
  for (const contributor of contributors) {
    const key = normalizeAuthorMatchKey(contributor);
    if (!key) continue;
    if (key === targetKey) return true;
    // Handle middle initials or slight spacing differences (e.g. "J. R. R. Tolkien" vs "J.R.R. Tolkien")
    if (key.replace(/\s+/g, '') === targetKey.replace(/\s+/g, '')) return true;
  }
  return false;
}

async function searchAudibleContributorBooks(params: {
  role: 'author' | 'narrator';
  name: string;
  region?: AudibleRegion;
  language?: string | null;
  maxPages?: number;
  fetchFn?: FetchLike;
  signal?: AbortSignal;
}): Promise<AudibleAuthorBookItem[]> {
  const name = params.name.trim();
  if (!name) return [];
  const region: AudibleRegion = params.region ?? 'us';
  const targetLanguage =
    normalizeAudibleLanguage(params.language) ?? REGION_DEFAULT_LANGUAGE[region];
  const fetchFn: FetchLike = params.fetchFn ?? fetch;
  const tld = REGION_TLD[region];
  const targetKey = normalizeAuthorMatchKey(name);
  const maxPages = Math.max(1, Math.min(params.maxPages ?? 4, 6));

  const seenAsins = new Set<string>();
  const matched: AudibleAuthorBookItem[] = [];

  const collectProducts = (rawProducts: RawAudibleProduct[]) => {
    for (const prod of rawProducts) {
      const parsed = parseAudibleProduct(prod, region);
      if (!parsed || seenAsins.has(parsed.asin)) continue;
      const itemLang = normalizeAudibleLanguage(parsed.language);
      if (itemLang && itemLang !== targetLanguage) continue;
      const contributors = params.role === 'author' ? parsed.authors : parsed.narrators;
      if (!contributorMatchesTarget(contributors, targetKey)) continue;

      seenAsins.add(parsed.asin);
      const primarySeries = parsed.seriesList[0] ?? null;
      matched.push({
        asin: parsed.asin,
        title: parsed.title,
        subtitle: parsed.subtitle,
        authors: parsed.authors,
        narrators: parsed.narrators,
        seriesName: primarySeries?.name ?? null,
        sequence: primarySeries?.sequence ?? null,
        coverUrl: parsed.coverUrl,
        publishedDate: parsed.publishedDate,
        durationSec: parsed.durationSec,
        rating: parsed.rating ?? null,
        ratingCount: parsed.ratingCount ?? null,
        language: itemLang,
        region,
        audibleUrl: buildAudibleProductUrl(parsed.asin, region),
      });
    }
  };

  for (let page = 0; page < maxPages; page++) {
    if (params.signal?.aborted) {
      throw createAbortError(`Audible ${params.role} search cancelled`);
    }
    const qs = new URLSearchParams({
      num_results: '50',
      page: String(page),
      products_sort_by: 'Relevance',
      response_groups: 'contributors,media,product_attrs,series,rating',
      image_sizes: '500',
      [params.role]: name,
    });
    const url = `https://api.audible.${tld}/1.0/catalog/products?${qs.toString()}`;
    const res = await fetchJsonWithTimeout<{ products?: RawAudibleProduct[] }>(
      url,
      8000,
      fetchFn,
      params.signal,
      { throwOnError: true }
    );
    const rawProducts = res?.products ?? [];
    if (rawProducts.length === 0) break;

    collectProducts(rawProducts);

    if (rawProducts.length < 50) break;
  }

  // Also fetch newest/upcoming releases sorted by -ReleaseDate so pre-orders for
  // prolific authors/narrators are always discovered even if they fall outside Relevance pages.
  if (!params.signal?.aborted) {
    try {
      const newestQs = new URLSearchParams({
        num_results: '50',
        page: '0',
        products_sort_by: '-ReleaseDate',
        response_groups: 'contributors,media,product_attrs,series,rating',
        image_sizes: '500',
        [params.role]: name,
      });
      const newestUrl = `https://api.audible.${tld}/1.0/catalog/products?${newestQs.toString()}`;
      const newestRes = await fetchJsonWithTimeout<{ products?: RawAudibleProduct[] }>(
        newestUrl,
        8000,
        fetchFn,
        params.signal,
        { throwOnError: false }
      );
      if (newestRes?.products && newestRes.products.length > 0) {
        collectProducts(newestRes.products);
      }
    } catch (err) {
      if (params.signal?.aborted) throw err;
    }
  }

  matched.sort((a, b) => {
    const seriesA = a.seriesName ?? '';
    const seriesB = b.seriesName ?? '';
    if (seriesA && seriesB) {
      const cmp = seriesA.localeCompare(seriesB);
      if (cmp !== 0) return cmp;
      const numA = parseSequenceSortValue(a.sequence);
      const numB = parseSequenceSortValue(b.sequence);
      if (numA !== numB) return numA - numB;
      const comboA = isBoxSetOrComboBook(a) ? 1 : 0;
      const comboB = isBoxSetOrComboBook(b) ? 1 : 0;
      if (comboA !== comboB) return comboA - comboB;
    } else if (seriesA && !seriesB) {
      return -1;
    } else if (!seriesA && seriesB) {
      return 1;
    }
    const langMatchA = a.language === targetLanguage ? 0 : 1;
    const langMatchB = b.language === targetLanguage ? 0 : 1;
    if (langMatchA !== langMatchB) return langMatchA - langMatchB;
    return a.title.localeCompare(b.title);
  });

  return matched;
}

export async function searchAudibleAuthorBooks(params: {
  authorName: string;
  region?: AudibleRegion;
  language?: string | null;
  maxPages?: number;
  fetchFn?: FetchLike;
  signal?: AbortSignal;
}): Promise<AudibleAuthorBookItem[]> {
  return searchAudibleContributorBooks({
    role: 'author',
    name: params.authorName,
    region: params.region,
    language: params.language,
    maxPages: params.maxPages,
    fetchFn: params.fetchFn,
    signal: params.signal,
  });
}

export async function searchAudibleNarratorBooks(params: {
  narratorName: string;
  region?: AudibleRegion;
  language?: string | null;
  maxPages?: number;
  fetchFn?: FetchLike;
  signal?: AbortSignal;
}): Promise<AudibleAuthorBookItem[]> {
  return searchAudibleContributorBooks({
    role: 'narrator',
    name: params.narratorName,
    region: params.region,
    language: params.language,
    maxPages: params.maxPages,
    fetchFn: params.fetchFn,
    signal: params.signal,
  });
}

export function filterMissingAudibleAuthorBooks(
  audibleBooks: AudibleAuthorBookItem[],
  ownedBooks: Array<{
    asin?: string | null;
    title: string;
    series?: Array<{ name: string; sequence?: string | null }>;
  }>
): AudibleAuthorBookItem[] {
  const ownedAsins = new Set(
    ownedBooks.map((b) => b.asin?.trim().toUpperCase()).filter((a): a is string => Boolean(a))
  );
  const ownedTitleKeys = new Set(
    ownedBooks.map((b) => normalizeBookTitleKey(b.title)).filter(Boolean)
  );
  const ownedSeriesSequences = new Map<string, Set<number>>();
  for (const b of ownedBooks) {
    for (const s of b.series ?? []) {
      const sKey = normalizeSeriesMatchKey(s.name);
      if (!sKey) continue;
      let seqSet = ownedSeriesSequences.get(sKey);
      if (!seqSet) {
        seqSet = new Set<number>();
        ownedSeriesSequences.set(sKey, seqSet);
      }
      for (const n of extractCoveredSequenceNumbers([s.sequence])) {
        seqSet.add(n);
      }
    }
  }

  const individualBooks: AudibleAuthorBookItem[] = [];
  const comboBooks: AudibleAuthorBookItem[] = [];
  const availableSeriesIndividualSeqs = new Map<string, Set<number>>();
  const seriesHasIndividualBooks = new Set<string>();

  for (const item of audibleBooks) {
    if (isBoxSetOrComboBook(item)) {
      comboBooks.push(item);
    } else {
      individualBooks.push(item);
      const seriesKey = item.seriesName ? normalizeSeriesMatchKey(item.seriesName) : '';
      if (seriesKey) {
        seriesHasIndividualBooks.add(seriesKey);
        const seqNum = parseSequenceSortValue(item.sequence);
        if (Number.isFinite(seqNum)) {
          let seqSet = availableSeriesIndividualSeqs.get(seriesKey);
          if (!seqSet) {
            seqSet = new Set<number>();
            availableSeriesIndividualSeqs.set(seriesKey, seqSet);
          }
          seqSet.add(seqNum);
        }
      }
    }
  }

  const seenSeriesSeqs = new Set<string>();
  const seenStandaloneTitles = new Set<string>();
  const missing: AudibleAuthorBookItem[] = [];

  for (const item of individualBooks) {
    const itemAsin = item.asin.trim().toUpperCase();
    if (ownedAsins.has(itemAsin)) continue;

    const titleKey = normalizeBookTitleKey(item.title);
    const seriesKey = item.seriesName ? normalizeSeriesMatchKey(item.seriesName) : '';
    const seqNum = parseSequenceSortValue(item.sequence);

    // Never hide an Audible book purely by title when owned books carry distinct ASINs
    // or distinct normalized series sequences.
    if (titleKey) {
      const matchesOwnedByTitle = ownedBooks.some((b) => {
        if (normalizeBookTitleKey(b.title) !== titleKey) return false;
        const bAsin = b.asin?.trim().toUpperCase() || '';
        if (bAsin && itemAsin && bAsin !== itemAsin) return false;
        if (seriesKey && Number.isFinite(seqNum) && b.series && b.series.length > 0) {
          const sameSeriesEntries = b.series.filter(
            (s) => normalizeSeriesMatchKey(s.name) === seriesKey
          );
          if (sameSeriesEntries.length > 0) {
            const hasMatchingSeq = sameSeriesEntries.some((s) =>
              extractCoveredSequenceNumbers([s.sequence]).has(seqNum)
            );
            const hasDifferentSeq = sameSeriesEntries.some((s) => {
              const nums = extractCoveredSequenceNumbers([s.sequence]);
              return nums.size > 0 && !nums.has(seqNum);
            });
            if (hasDifferentSeq && !hasMatchingSeq) return false;
          }
        }
        return true;
      });
      if (matchesOwnedByTitle) continue;
    }

    if (seriesKey && Number.isFinite(seqNum)) {
      const ownedSeqs = ownedSeriesSequences.get(seriesKey);
      if (ownedSeqs?.has(seqNum)) continue;

      // Deduplicate multiple editions of the same series + sequence
      const dedupeKey = `${seriesKey}::${seqNum}`;
      if (seenSeriesSeqs.has(dedupeKey)) continue;
      seenSeriesSeqs.add(dedupeKey);
    } else if (titleKey) {
      // Deduplicate multiple editions of the same standalone or unnumbered title
      const dedupeKey = seriesKey ? `${seriesKey}::title::${titleKey}` : `standalone::${titleKey}`;
      if (seenStandaloneTitles.has(dedupeKey)) continue;
      seenStandaloneTitles.add(dedupeKey);
    }

    missing.push(item);
  }

  // Only fall back to box sets / combo editions if individual books don't cover them
  const seenComboKeys = new Set<string>();
  for (const item of comboBooks) {
    if (ownedAsins.has(item.asin.trim().toUpperCase())) continue;

    const titleKey = normalizeBookTitleKey(item.title);
    if (titleKey && ownedTitleKeys.has(titleKey)) continue;

    const seriesKey = item.seriesName ? normalizeSeriesMatchKey(item.seriesName) : '';
    const covered = extractComboSequenceNumbers(item);

    if (seriesKey) {
      if (covered.length > 0) {
        const ownedSeqs = ownedSeriesSequences.get(seriesKey);
        const availSeqs = availableSeriesIndividualSeqs.get(seriesKey);
        const allCovered = covered.every((n) => ownedSeqs?.has(n) || availSeqs?.has(n));
        if (allCovered) continue;

        const comboKey = `${seriesKey}::combo::${covered.join(',')}`;
        if (seenComboKeys.has(comboKey)) continue;
        seenComboKeys.add(comboKey);
      } else {
        if (seriesHasIndividualBooks.has(seriesKey) || ownedSeriesSequences.has(seriesKey)) {
          continue;
        }
        if (titleKey) {
          const dedupeKey = `${seriesKey}::title::${titleKey}`;
          if (seenStandaloneTitles.has(dedupeKey)) continue;
          seenStandaloneTitles.add(dedupeKey);
        }
      }
    } else {
      if (individualBooks.length > 0) continue;
      if (titleKey) {
        const dedupeKey = `standalone::${titleKey}`;
        if (seenStandaloneTitles.has(dedupeKey)) continue;
        seenStandaloneTitles.add(dedupeKey);
      }
    }

    missing.push(item);
  }

  return missing;
}

export interface HardcoverAuthorBookInput {
  hardcoverBookId: number;
  asin: string | null;
  title: string;
  subtitle: string | null;
  slug: string | null;
  authors: string[];
  seriesName: string | null;
  sequence: string | null;
  coverUrl: string | null;
  publishedDate: string | null;
  durationSec: number | null;
  rating: number | null;
  ratingCount: number | null;
}

/**
 * Merges Hardcover author books into an Audible author book list, deduplicating
 * by ASIN, normalized title, and (series + sequence) so Audible entries win
 * when both sources have the same book.
 */
export function mergeHardcoverAuthorBooks(
  audibleBooks: AudibleAuthorBookItem[],
  hardcoverBooks: HardcoverAuthorBookInput[],
  region: AudibleRegion = 'us'
): AudibleAuthorBookItem[] {
  if (hardcoverBooks.length === 0) return audibleBooks;

  const seenAsins = new Set<string>();
  const seenTitleKeys = new Set<string>();
  const seenSeriesSeqKeys = new Set<string>();

  for (const item of audibleBooks) {
    if (item.asin) seenAsins.add(item.asin.trim().toUpperCase());
    const tKey = normalizeBookTitleKey(item.title);
    if (tKey) seenTitleKeys.add(tKey);
    const sKey = item.seriesName ? normalizeSeriesMatchKey(item.seriesName) : '';
    if (sKey) {
      for (const n of extractCoveredSequenceNumbers([item.sequence])) {
        seenSeriesSeqKeys.add(`${sKey}::${n}`);
      }
    }
  }

  const merged = [...audibleBooks];

  for (const hc of hardcoverBooks) {
    const cleanAsin = hc.asin?.trim().toUpperCase() || null;
    if (cleanAsin && seenAsins.has(cleanAsin)) continue;

    const tKey = normalizeBookTitleKey(hc.title);
    if (tKey && seenTitleKeys.has(tKey)) continue;

    const sKey = hc.seriesName ? normalizeSeriesMatchKey(hc.seriesName) : '';
    const seqNums = sKey ? Array.from(extractCoveredSequenceNumbers([hc.sequence])) : [];
    if (sKey && seqNums.some((n) => seenSeriesSeqKeys.has(`${sKey}::${n}`))) {
      continue;
    }

    const stableAsin = cleanAsin ?? `hc:${hc.hardcoverBookId}`;
    if (seenAsins.has(stableAsin.toUpperCase())) continue;

    seenAsins.add(stableAsin.toUpperCase());
    if (tKey) seenTitleKeys.add(tKey);
    for (const n of seqNums) {
      seenSeriesSeqKeys.add(`${sKey}::${n}`);
    }

    const url = cleanAsin
      ? buildAudibleProductUrl(cleanAsin, region)
      : hc.slug
        ? `https://hardcover.app/books/${encodeURIComponent(hc.slug)}`
        : 'https://hardcover.app';

    merged.push({
      asin: stableAsin,
      title: hc.title,
      subtitle: hc.subtitle,
      authors: hc.authors,
      narrators: [],
      seriesName: hc.seriesName,
      sequence: hc.sequence,
      coverUrl: hc.coverUrl,
      publishedDate: hc.publishedDate,
      durationSec: hc.durationSec,
      rating: hc.rating,
      ratingCount: hc.ratingCount,
      language: null,
      region,
      audibleUrl: url,
    });
  }

  return merged;
}
