import type { AudibleRegion, CustomSearchLink } from '../types/api';

export const AUDIBLE_REGION_STORAGE_KEY = 'audiobook_audible_region';
export const CUSTOM_SEARCH_LINKS_STORAGE_KEY = 'audiobook_custom_search_links';
export const MAX_CUSTOM_SEARCH_LINKS = 10;

export interface AudibleRegionOption {
  value: AudibleRegion;
  label: string;
  shortLabel: string;
  tld: string;
}

export const AUDIBLE_REGION_OPTIONS: readonly AudibleRegionOption[] = [
  { value: 'us', label: 'United States (.com)', shortLabel: 'US (.com)', tld: 'com' },
  { value: 'uk', label: 'United Kingdom (.co.uk)', shortLabel: 'UK (.co.uk)', tld: 'co.uk' },
  { value: 'ca', label: 'Canada (.ca)', shortLabel: 'CA (.ca)', tld: 'ca' },
  { value: 'au', label: 'Australia (.com.au)', shortLabel: 'AU (.com.au)', tld: 'com.au' },
  { value: 'de', label: 'Germany (.de)', shortLabel: 'DE (.de)', tld: 'de' },
  { value: 'fr', label: 'France (.fr)', shortLabel: 'FR (.fr)', tld: 'fr' },
  { value: 'es', label: 'Spain (.es)', shortLabel: 'ES (.es)', tld: 'es' },
  { value: 'it', label: 'Italy (.it)', shortLabel: 'IT (.it)', tld: 'it' },
  { value: 'in', label: 'India (.in)', shortLabel: 'IN (.in)', tld: 'in' },
  { value: 'jp', label: 'Japan (.co.jp)', shortLabel: 'JP (.co.jp)', tld: 'co.jp' },
] as const;

export const AUDIBLE_REGION_TLD: Record<AudibleRegion, string> = {
  us: 'com',
  uk: 'co.uk',
  ca: 'ca',
  au: 'com.au',
  de: 'de',
  fr: 'fr',
  es: 'es',
  it: 'it',
  in: 'in',
  jp: 'co.jp',
};

export function isValidAudibleRegion(value: unknown): value is AudibleRegion {
  return typeof value === 'string' && Object.hasOwn(AUDIBLE_REGION_TLD, value);
}

export function readStoredAudibleRegion(): AudibleRegion {
  try {
    const raw = localStorage.getItem(AUDIBLE_REGION_STORAGE_KEY);
    if (isValidAudibleRegion(raw)) return raw;
  } catch {
    // ignore storage access errors
  }
  return 'us';
}

export function writeStoredAudibleRegion(region: AudibleRegion): void {
  try {
    localStorage.setItem(AUDIBLE_REGION_STORAGE_KEY, region);
  } catch {
    // ignore storage access errors
  }
}

const CUSTOM_SEARCH_PLACEHOLDER_RE =
  /\{(?:title|author|author_first|author_last|series|sequence)\}/g;
const CUSTOM_SEARCH_PLACEHOLDER_TEST_RE =
  /\{(?:title|author|author_first|author_last|series|sequence)\}/;
const CUSTOM_SEARCH_ADJACENT_PLACEHOLDERS_RE =
  /(?:\{(?:title|author|author_first|author_last|series|sequence)\})+/g;

export function isValidCustomSearchUrlTemplate(urlTemplate: string): boolean {
  const trimmed = urlTemplate.trim();
  if (
    !trimmed ||
    !/^https?:\/\//i.test(trimmed) ||
    !CUSTOM_SEARCH_PLACEHOLDER_TEST_RE.test(trimmed)
  ) {
    return false;
  }
  try {
    const testUrl = new URL(trimmed.replace(CUSTOM_SEARCH_PLACEHOLDER_RE, 'test'));
    return testUrl.protocol === 'http:' || testUrl.protocol === 'https:';
  } catch {
    return false;
  }
}

export function normalizeCustomSearchLinks(raw: unknown): CustomSearchLink[] {
  let items: unknown = raw;
  if (typeof items === 'string') {
    try {
      items = JSON.parse(items);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(items)) return [];

  const result: CustomSearchLink[] = [];
  const seenIds = new Set<string>();
  for (const entry of items) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const rawId = typeof obj.id === 'string' ? obj.id.trim().slice(0, 64) : '';
    const label = typeof obj.label === 'string' ? obj.label.trim().slice(0, 40) : '';
    const urlTemplate =
      typeof obj.urlTemplate === 'string' ? obj.urlTemplate.trim().slice(0, 500) : '';
    if (!label || !isValidCustomSearchUrlTemplate(urlTemplate)) continue;
    const id = rawId || `custom-${result.length + 1}`;
    if (seenIds.has(id)) continue;
    seenIds.add(id);
    result.push({ id, label, urlTemplate });
    if (result.length >= MAX_CUSTOM_SEARCH_LINKS) break;
  }
  return result;
}

export function readStoredCustomSearchLinks(): CustomSearchLink[] {
  try {
    const raw = localStorage.getItem(CUSTOM_SEARCH_LINKS_STORAGE_KEY);
    if (!raw) return [];
    return normalizeCustomSearchLinks(raw);
  } catch {
    return [];
  }
}

export function writeStoredCustomSearchLinks(links: CustomSearchLink[]): void {
  try {
    const normalized = normalizeCustomSearchLinks(links);
    if (normalized.length === 0) {
      localStorage.removeItem(CUSTOM_SEARCH_LINKS_STORAGE_KEY);
    } else {
      localStorage.setItem(CUSTOM_SEARCH_LINKS_STORAGE_KEY, JSON.stringify(normalized));
    }
  } catch {
    // ignore storage access errors
  }
}

export function getCustomSearchHost(urlTemplate: string): string | null {
  try {
    const url = new URL(urlTemplate.replace(CUSTOM_SEARCH_PLACEHOLDER_RE, 'test'));
    return url.hostname.replace(/^www\./i, '');
  } catch {
    return null;
  }
}

export interface CustomSearchTemplateParams {
  title?: string;
  author?: string;
  authorFirst?: string;
  authorLast?: string;
  series?: string;
  sequence?: string | number;
}

function encodeSearchParam(value: string): string {
  return encodeURIComponent(value.toLowerCase()).replace(/%20/g, '+');
}

export function buildCustomSearchUrl(
  urlTemplate: string,
  params: CustomSearchTemplateParams
): string {
  const authorFirst = params.authorFirst ?? extractAuthorFirstName(params.author) ?? '';
  const authorLast = params.authorLast ?? extractAuthorLastName(params.author) ?? '';
  const hasSeriesToken = urlTemplate.includes('{series}');
  const hasSequenceToken = urlTemplate.includes('{sequence}');
  const effectiveTitle =
    !params.title && !hasSeriesToken
      ? [
          params.series ?? '',
          !hasSequenceToken && params.sequence != null ? String(params.sequence) : '',
        ]
          .filter(Boolean)
          .join(' ')
      : (params.title ?? '');
  const replacements: Record<string, string> = {
    '{title}': encodeSearchParam(effectiveTitle),
    '{author}': encodeSearchParam(params.author ?? ''),
    '{author_first}': encodeSearchParam(authorFirst),
    '{author_last}': encodeSearchParam(authorLast),
    '{series}': encodeSearchParam(params.series ?? ''),
    '{sequence}': encodeSearchParam(params.sequence != null ? String(params.sequence) : ''),
  };
  return urlTemplate.replace(CUSTOM_SEARCH_ADJACENT_PLACEHOLDERS_RE, (run) => {
    const tokens = run.match(CUSTOM_SEARCH_PLACEHOLDER_RE) ?? [];
    return tokens
      .map((token) => replacements[token] ?? '')
      .filter(Boolean)
      .join('+');
  });
}

export interface BookExternalLinkInput {
  title: string;
  author?: string | null;
  authors?: Array<{ name: string }>;
  asin?: string | null;
}

export interface SeriesExternalLinkInput {
  name: string;
  author?: string | null;
  authors?: Array<{ name: string }>;
}

export type ExternalLinkSiteId =
  | 'audible'
  | 'goodreads'
  | 'storygraph'
  | 'hardcover'
  | 'amazon'
  | 'custom';

export interface ExternalLinkItem {
  id: string;
  siteId?: ExternalLinkSiteId;
  label: string;
  href: string;
  description: string;
  kind: 'direct' | 'search';
}

export type BookExternalLink = ExternalLinkItem;

export function normalizeAsin(asin: string | null | undefined): string | null {
  if (!asin) return null;
  const cleaned = asin.trim().toUpperCase();
  return /^[A-Z0-9]{10}$/.test(cleaned) ? cleaned : null;
}

export function cleanBookSearchTitle(title: string): string {
  const cleaned = title
    .replace(/\s*\((?:unabridged|abridged)\)\s*/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || title.trim();
}

/**
 * Strips parenthetical/bracketed tags and colon subtitles from a book title
 * for concise search queries (e.g. "Defender (A Scifi Alien Romance)" -> "Defender",
 * "Guard: A Scifi Alien Romance" -> "Guard").
 */
export function cleanShortBookTitle(title: string): string {
  const cleaned = title
    .replace(/\s*\([^)]*\)\s*/g, ' ')
    .replace(/\s*\[[^\]]*\]\s*/g, ' ')
    .replace(/:\s*.*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || title.trim();
}

export function cleanSeriesSearchName(name: string): string {
  const collapsed = name.replace(/\s+/g, ' ').trim();
  const withoutTrailingSeries = collapsed.replace(/\s+series$/i, '').trim();
  return withoutTrailingSeries || collapsed;
}

export function getPrimaryAuthor(input: {
  author?: string | null;
  authors?: Array<{ name: string }>;
}): string | null {
  if (input.authors && input.authors.length > 0) {
    for (const entry of input.authors) {
      const trimmed = entry.name.trim();
      if (trimmed) return trimmed;
    }
  }
  if (input.author) {
    const first = input.author
      .split(/[,;]+/)
      .map((part) => part.trim())
      .find(Boolean);
    if (first) return first;
  }
  return null;
}

const AUTHOR_NAME_SUFFIX_RE = /^(?:jr|sr|ii|iii|iv|v|phd|md)\.?$/i;

/**
 * Extracts the first name from the first author in a name string.
 */
export function extractAuthorFirstName(author: string | null | undefined): string | null {
  if (!author) return null;
  const first = author
    .split(/[,;]+/)
    .map((part) => part.trim())
    .find(Boolean);
  if (!first) return null;

  const tokens = first.split(/\s+/).filter(Boolean);
  return tokens[0] ?? null;
}

/**
 * Extracts the last name from the first author in a name string.
 * Strips common trailing generational/academic suffixes when preceding tokens exist.
 */
export function extractAuthorLastName(author: string | null | undefined): string | null {
  if (!author) return null;
  const first = author
    .split(/[,;]+/)
    .map((part) => part.trim())
    .find(Boolean);
  if (!first) return null;

  const tokens = first.split(/\s+/).filter(Boolean);
  while (tokens.length > 1 && AUTHOR_NAME_SUFFIX_RE.test(tokens[tokens.length - 1]!)) {
    tokens.pop();
  }
  return tokens[tokens.length - 1] ?? null;
}

export function buildBookSearchQuery(book: BookExternalLinkInput): string {
  const title = cleanBookSearchTitle(book.title);
  const author = getPrimaryAuthor(book);
  return [title, author].filter(Boolean).join(' ');
}

export function buildSeriesSearchQuery(series: SeriesExternalLinkInput): string {
  const name = cleanSeriesSearchName(series.name);
  const author = getPrimaryAuthor(series);
  return [name, author].filter(Boolean).join(' ');
}

export function buildAudibleAsinUrl(asin: string, region: AudibleRegion = 'us'): string | null {
  const normalized = normalizeAsin(asin);
  if (!normalized) return null;
  const tld = AUDIBLE_REGION_TLD[region];
  return `https://www.audible.${tld}/pd/${encodeURIComponent(normalized)}`;
}

export function buildAudibleBookUrl(
  book: BookExternalLinkInput,
  region: AudibleRegion = 'us'
): { href: string; kind: 'direct' | 'search'; asin: string | null; tld: string } {
  const tld = AUDIBLE_REGION_TLD[region];
  const asin = normalizeAsin(book.asin);
  if (asin) {
    return {
      href: `https://www.audible.${tld}/pd/${encodeURIComponent(asin)}`,
      kind: 'direct',
      asin,
      tld,
    };
  }
  const query = buildBookSearchQuery(book);
  return {
    href: `https://www.audible.${tld}/search?keywords=${encodeURIComponent(query)}`,
    kind: 'search',
    asin: null,
    tld,
  };
}

export function buildGoodreadsBookUrl(book: BookExternalLinkInput): string {
  const query = buildBookSearchQuery(book);
  return `https://www.goodreads.com/search?q=${encodeURIComponent(query)}`;
}

export function buildStoryGraphBookUrl(book: BookExternalLinkInput): string {
  const query = buildBookSearchQuery(book);
  return `https://app.thestorygraph.com/browse?search_term=${encodeURIComponent(query)}`;
}

export function buildHardcoverBookUrl(book: BookExternalLinkInput): string {
  const query = buildBookSearchQuery(book);
  return `https://hardcover.app/search?q=${encodeURIComponent(query)}`;
}

export function buildAmazonBookUrl(
  book: BookExternalLinkInput,
  region: AudibleRegion = 'us'
): { href: string; tld: string } {
  const tld = AUDIBLE_REGION_TLD[region];
  const query = buildBookSearchQuery(book);
  return {
    href: `https://www.amazon.${tld}/s?k=${encodeURIComponent(query)}`,
    tld,
  };
}

export function buildBookExternalLinks(
  book: BookExternalLinkInput,
  region: AudibleRegion = 'us',
  customSearchLinks: CustomSearchLink[] = []
): BookExternalLink[] {
  const audible = buildAudibleBookUrl(book, region);
  const amazon = buildAmazonBookUrl(book, region);
  const shortTitle = cleanShortBookTitle(book.title);
  const primaryAuthor = getPrimaryAuthor(book);

  const customItems: BookExternalLink[] = customSearchLinks.map((custom) => {
    const host = getCustomSearchHost(custom.urlTemplate);
    return {
      id: `custom:${custom.id}`,
      siteId: 'custom',
      label: custom.label,
      href: buildCustomSearchUrl(custom.urlTemplate, {
        title: shortTitle,
        author: primaryAuthor ?? '',
      }),
      description: host ? `Search ${host}` : 'Custom search',
      kind: 'search',
    };
  });

  return [
    {
      id: 'audible',
      siteId: 'audible',
      label: 'Audible',
      href: audible.href,
      description: audible.asin ? `Direct page · ${audible.asin}` : `Search audible.${audible.tld}`,
      kind: audible.kind,
    },
    {
      id: 'goodreads',
      siteId: 'goodreads',
      label: 'Goodreads',
      href: buildGoodreadsBookUrl(book),
      description: 'Search by title & author',
      kind: 'search',
    },
    {
      id: 'storygraph',
      siteId: 'storygraph',
      label: 'The StoryGraph',
      href: buildStoryGraphBookUrl(book),
      description: 'Search by title & author',
      kind: 'search',
    },
    {
      id: 'hardcover',
      siteId: 'hardcover',
      label: 'Hardcover',
      href: buildHardcoverBookUrl(book),
      description: 'Search by title & author',
      kind: 'search',
    },
    {
      id: 'amazon',
      siteId: 'amazon',
      label: 'Amazon',
      href: amazon.href,
      description: `Search amazon.${amazon.tld}`,
      kind: 'search',
    },
    ...customItems,
  ];
}

export function buildAudibleSeriesUrl(
  series: SeriesExternalLinkInput,
  region: AudibleRegion = 'us'
): { href: string; tld: string } {
  const tld = AUDIBLE_REGION_TLD[region];
  const query = buildSeriesSearchQuery(series);
  return {
    href: `https://www.audible.${tld}/search?keywords=${encodeURIComponent(query)}`,
    tld,
  };
}

export function buildAudibleSeriesBookSearchUrl(
  series: SeriesExternalLinkInput,
  sequenceNumber: number | string,
  region: AudibleRegion = 'us'
): { href: string; tld: string } {
  const tld = AUDIBLE_REGION_TLD[region];
  const name = cleanSeriesSearchName(series.name);
  const author = getPrimaryAuthor(series);
  const seq = String(sequenceNumber).trim().replace(/^#/, '');
  const query = [name, seq ? `Book ${seq}` : null, author].filter(Boolean).join(' ');
  return {
    href: `https://www.audible.${tld}/search?keywords=${encodeURIComponent(query)}`,
    tld,
  };
}

export function buildGoodreadsSeriesUrl(series: SeriesExternalLinkInput): string {
  const query = buildSeriesSearchQuery(series);
  return `https://www.goodreads.com/search?q=${encodeURIComponent(query)}`;
}

export function buildStoryGraphSeriesUrl(series: SeriesExternalLinkInput): string {
  const query = buildSeriesSearchQuery(series);
  return `https://app.thestorygraph.com/browse?search_term=${encodeURIComponent(query)}`;
}

export function buildHardcoverSeriesUrl(series: SeriesExternalLinkInput): string {
  const query = buildSeriesSearchQuery(series);
  return `https://hardcover.app/search?q=${encodeURIComponent(query)}`;
}

export function buildAmazonSeriesUrl(
  series: SeriesExternalLinkInput,
  region: AudibleRegion = 'us'
): { href: string; tld: string } {
  const tld = AUDIBLE_REGION_TLD[region];
  const query = buildSeriesSearchQuery(series);
  return {
    href: `https://www.amazon.${tld}/s?k=${encodeURIComponent(query)}`,
    tld,
  };
}

export function buildCustomSeriesSearchQuery(
  series: SeriesExternalLinkInput,
  sequenceNumber?: number
): string {
  const name = cleanSeriesSearchName(series.name);
  const seq = sequenceNumber != null ? String(sequenceNumber) : null;
  const authorLastName = extractAuthorLastName(getPrimaryAuthor(series));
  return [name, seq, authorLastName].filter(Boolean).join(' ').toLowerCase();
}

export function buildSeriesExternalLinks(
  series: SeriesExternalLinkInput,
  region: AudibleRegion = 'us',
  customSearchLinks: CustomSearchLink[] = []
): ExternalLinkItem[] {
  const audible = buildAudibleSeriesUrl(series, region);
  const amazon = buildAmazonSeriesUrl(series, region);
  const primaryAuthor = getPrimaryAuthor(series);
  const hasAuthor = Boolean(primaryAuthor);
  const searchDescription = hasAuthor ? 'Search by series & author' : 'Search by series name';

  const customItems: ExternalLinkItem[] = customSearchLinks.map((custom) => {
    const host = getCustomSearchHost(custom.urlTemplate);
    return {
      id: `custom:${custom.id}`,
      siteId: 'custom',
      label: custom.label,
      href: buildCustomSearchUrl(custom.urlTemplate, {
        series: cleanSeriesSearchName(series.name),
        author: primaryAuthor ?? '',
      }),
      description: host ? `Search ${host}` : 'Custom search',
      kind: 'search',
    };
  });

  return [
    {
      id: 'audible',
      siteId: 'audible',
      label: 'Audible',
      href: audible.href,
      description: `Search audible.${audible.tld}`,
      kind: 'search',
    },
    {
      id: 'goodreads',
      siteId: 'goodreads',
      label: 'Goodreads',
      href: buildGoodreadsSeriesUrl(series),
      description: searchDescription,
      kind: 'search',
    },
    {
      id: 'storygraph',
      siteId: 'storygraph',
      label: 'The StoryGraph',
      href: buildStoryGraphSeriesUrl(series),
      description: searchDescription,
      kind: 'search',
    },
    {
      id: 'hardcover',
      siteId: 'hardcover',
      label: 'Hardcover',
      href: buildHardcoverSeriesUrl(series),
      description: searchDescription,
      kind: 'search',
    },
    {
      id: 'amazon',
      siteId: 'amazon',
      label: 'Amazon',
      href: amazon.href,
      description: `Search amazon.${amazon.tld}`,
      kind: 'search',
    },
    ...customItems,
  ];
}
