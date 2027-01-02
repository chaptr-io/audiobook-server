import type {
  AudibleBookMatch,
  AudibleRegion,
  CustomSearchLink,
  SearchLinkLayoutItem,
} from '../types/api';

export const AUDIBLE_REGION_STORAGE_KEY = 'audiobook_audible_region';
export const CUSTOM_SEARCH_LINKS_STORAGE_KEY = 'audiobook_custom_search_links';
export const SEARCH_LINKS_LAYOUT_STORAGE_KEY = 'audiobook_search_links_layout';
export const MAX_CUSTOM_SEARCH_LINKS = 10;
export const MAX_SEARCH_LINKS_LAYOUT_ITEMS = 30;

export type SearchLinkPresetId = 'audible' | 'goodreads' | 'storygraph' | 'hardcover' | 'amazon';

export interface SearchLinkPresetMeta {
  id: SearchLinkPresetId;
  label: string;
  host: string;
  description: string;
  defaultEnabled: boolean;
}

export const SEARCH_LINK_PRESETS: readonly SearchLinkPresetMeta[] = [
  {
    id: 'audible',
    label: 'Audible',
    host: 'audible.com',
    description: 'Direct page when ASIN is known, or storefront search',
    defaultEnabled: true,
  },
  {
    id: 'goodreads',
    label: 'Goodreads',
    host: 'goodreads.com',
    description: 'Search by title & author',
    defaultEnabled: true,
  },
  {
    id: 'storygraph',
    label: 'The StoryGraph',
    host: 'app.thestorygraph.com',
    description: 'Search by title & author',
    defaultEnabled: true,
  },
  {
    id: 'hardcover',
    label: 'Hardcover',
    host: 'hardcover.app',
    description: 'Search by title & author',
    defaultEnabled: true,
  },
  {
    id: 'amazon',
    label: 'Amazon',
    host: 'amazon.com',
    description: 'Regional Amazon storefront search',
    defaultEnabled: true,
  },
] as const;

const SEARCH_LINK_PRESET_ID_SET = new Set<string>(SEARCH_LINK_PRESETS.map((p) => p.id));
const CUSTOM_LAYOUT_PREFIX = 'custom:';

export function isSearchLinkPresetId(value: string): value is SearchLinkPresetId {
  return SEARCH_LINK_PRESET_ID_SET.has(value);
}

export function makeCustomSearchLinkLayoutId(customId: string): string {
  return `${CUSTOM_LAYOUT_PREFIX}${customId}`;
}

export function parseCustomSearchLinkLayoutId(layoutId: string): string | null {
  if (!layoutId.startsWith(CUSTOM_LAYOUT_PREFIX)) return null;
  const id = layoutId.slice(CUSTOM_LAYOUT_PREFIX.length);
  return id.length > 0 ? id : null;
}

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

export function getAudibleTldForRegion(region: string | null | undefined): string {
  if (isValidAudibleRegion(region)) {
    return AUDIBLE_REGION_TLD[region];
  }
  return 'com';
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

export function normalizeSearchLinksLayout(raw: unknown): SearchLinkLayoutItem[] | null {
  if (raw === null || raw === undefined) return null;
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed || trimmed === 'null') return null;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(parsed)) return null;

  const seen = new Set<string>();
  const result: SearchLinkLayoutItem[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === 'string' ? rec.id.trim() : '';
    if (!id || seen.has(id)) continue;
    const isPreset = isSearchLinkPresetId(id);
    const customId = parseCustomSearchLinkLayoutId(id);
    const isValidCustom = customId !== null && customId.length <= 64;
    if (!isPreset && !isValidCustom) continue;
    seen.add(id);
    result.push({
      id,
      enabled: typeof rec.enabled === 'boolean' ? rec.enabled : true,
    });
    if (result.length >= MAX_SEARCH_LINKS_LAYOUT_ITEMS) break;
  }
  return result.length > 0 ? result : null;
}

export function readStoredSearchLinksLayout(): SearchLinkLayoutItem[] | null {
  try {
    const raw = localStorage.getItem(SEARCH_LINKS_LAYOUT_STORAGE_KEY);
    if (!raw) return null;
    return normalizeSearchLinksLayout(raw);
  } catch {
    return null;
  }
}

export function writeStoredSearchLinksLayout(layout: SearchLinkLayoutItem[] | null): void {
  try {
    const normalized = normalizeSearchLinksLayout(layout);
    if (!normalized || normalized.length === 0) {
      localStorage.removeItem(SEARCH_LINKS_LAYOUT_STORAGE_KEY);
    } else {
      localStorage.setItem(SEARCH_LINKS_LAYOUT_STORAGE_KEY, JSON.stringify(normalized));
    }
  } catch {
    // ignore storage access errors
  }
}

export function getDefaultSearchLinksLayout(
  customSearchLinks: readonly Pick<CustomSearchLink, 'id'>[] = []
): SearchLinkLayoutItem[] {
  return [
    ...SEARCH_LINK_PRESETS.map((preset) => ({
      id: preset.id,
      enabled: preset.defaultEnabled,
    })),
    ...customSearchLinks.map((custom) => ({
      id: makeCustomSearchLinkLayoutId(custom.id),
      enabled: true,
    })),
  ];
}

export function resolveSearchLinksLayout(
  savedLayout: readonly SearchLinkLayoutItem[] | null | undefined,
  customSearchLinks: readonly Pick<CustomSearchLink, 'id'>[]
): SearchLinkLayoutItem[] {
  if (!savedLayout || savedLayout.length === 0) {
    return getDefaultSearchLinksLayout(customSearchLinks);
  }

  const validCustomIds = new Set(customSearchLinks.map((c) => c.id));
  const seen = new Set<string>();
  const resolved: SearchLinkLayoutItem[] = [];

  for (const item of savedLayout) {
    if (!item || typeof item.id !== 'string' || seen.has(item.id)) continue;
    if (isSearchLinkPresetId(item.id)) {
      seen.add(item.id);
      resolved.push({ id: item.id, enabled: Boolean(item.enabled) });
      continue;
    }
    const customId = parseCustomSearchLinkLayoutId(item.id);
    if (customId && validCustomIds.has(customId)) {
      seen.add(item.id);
      resolved.push({ id: item.id, enabled: Boolean(item.enabled) });
    }
  }

  for (const preset of SEARCH_LINK_PRESETS) {
    if (!seen.has(preset.id)) {
      resolved.push({ id: preset.id, enabled: preset.defaultEnabled });
    }
  }
  for (const custom of customSearchLinks) {
    const layoutId = makeCustomSearchLinkLayoutId(custom.id);
    if (!seen.has(layoutId)) {
      resolved.push({ id: layoutId, enabled: true });
    }
  }

  return resolved;
}

export function isDefaultSearchLinksLayout(
  layout: readonly SearchLinkLayoutItem[],
  customSearchLinks: readonly Pick<CustomSearchLink, 'id'>[]
): boolean {
  const defaults = getDefaultSearchLinksLayout(customSearchLinks);
  if (layout.length !== defaults.length) return false;
  return layout.every(
    (item, idx) => item.id === defaults[idx]!.id && item.enabled === defaults[idx]!.enabled
  );
}

export function syncCustomLinksOrderWithLayout(
  customSearchLinks: readonly CustomSearchLink[],
  layout: readonly SearchLinkLayoutItem[]
): CustomSearchLink[] {
  const byId = new Map(customSearchLinks.map((link) => [link.id, link]));
  const ordered: CustomSearchLink[] = [];
  const seen = new Set<string>();

  for (const item of layout) {
    const customId = parseCustomSearchLinkLayoutId(item.id);
    if (!customId || seen.has(customId)) continue;
    const found = byId.get(customId);
    if (!found) continue;
    seen.add(customId);
    ordered.push(found);
  }
  for (const link of customSearchLinks) {
    if (!seen.has(link.id)) {
      ordered.push(link);
    }
  }
  return ordered;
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

function encodeSearchParam(value: string, usePlus: boolean): string {
  const encoded = encodeURIComponent(value.toLowerCase());
  return usePlus ? encoded.replace(/%20/g, '+') : encoded;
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
  const rawValues: Record<string, string> = {
    '{title}': effectiveTitle,
    '{author}': params.author ?? '',
    '{author_first}': authorFirst,
    '{author_last}': authorLast,
    '{series}': params.series ?? '',
    '{sequence}': params.sequence != null ? String(params.sequence) : '',
  };
  const queryStartIdx = urlTemplate.indexOf('?');
  const built = urlTemplate.replace(
    CUSTOM_SEARCH_ADJACENT_PLACEHOLDERS_RE,
    (run, offset: number) => {
      const inQuery = queryStartIdx !== -1 && offset > queryStartIdx;
      const tokens = run.match(CUSTOM_SEARCH_PLACEHOLDER_RE) ?? [];
      return tokens
        .map((token) => encodeSearchParam(rawValues[token] ?? '', inQuery))
        .filter(Boolean)
        .join(inQuery ? '+' : '%20');
    }
  );
  return sanitizeHttpUrl(built) ? built : '';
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

export interface MatchProviderLink {
  href: string;
  label: string;
  title: string;
}

const MATCH_PROVIDER_LINK_LABELS: Record<string, string> = {
  audible: 'Audible',
  audnexus: 'Audible',
  hardcover: 'Hardcover',
  itunes: 'Apple Books',
  google_books: 'Google Books',
  open_library: 'Open Library',
  librivox: 'LibriVox',
  internet_archive: 'Internet Archive',
};

export function sanitizeHttpUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

export function buildMatchProviderLink(
  match: Pick<AudibleBookMatch, 'source' | 'sourceUrl' | 'asin' | 'region'>
): MatchProviderLink | null {
  const rawSource = (match.source ?? '').trim().toLowerCase();
  const baseSource = rawSource.startsWith('audible:') ? 'audible' : rawSource;
  const safeSourceUrl = sanitizeHttpUrl(match.sourceUrl);
  const audibleUrl = buildAudibleAsinUrl(match.asin, match.region);

  if (!baseSource || baseSource === 'audible' || baseSource === 'audnexus') {
    const href = safeSourceUrl ?? audibleUrl;
    if (!href) return null;
    const normalizedAsin = normalizeAsin(match.asin);
    return {
      href,
      label: 'Audible',
      title: normalizedAsin ? `Open on Audible (${normalizedAsin})` : 'Open on Audible',
    };
  }

  if (safeSourceUrl) {
    const label =
      MATCH_PROVIDER_LINK_LABELS[baseSource] ??
      baseSource
        .split(/[_-]+/)
        .filter(Boolean)
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join(' ');
    return {
      href: safeSourceUrl,
      label,
      title: `Open on ${label}`,
    };
  }

  if (audibleUrl) {
    const normalizedAsin = normalizeAsin(match.asin);
    return {
      href: audibleUrl,
      label: 'Audible',
      title: normalizedAsin ? `Open on Audible (${normalizedAsin})` : 'Open on Audible',
    };
  }

  return null;
}

export interface BookMatchedProviderLinkInput {
  isMatched?: boolean;
  matchedSource?: string | null;
  matchedSourceUrl?: string | null;
  asin?: string | null;
  hardcover?: {
    mapping?: {
      hardcoverUrl?: string | null;
      hardcoverSlug?: string | null;
    } | null;
  } | null;
}

export function buildBookMatchedProviderLink(
  book: BookMatchedProviderLinkInput,
  audibleRegion: AudibleRegion = 'us'
): MatchProviderLink | null {
  if (!book.isMatched) return null;

  const rawSource = (book.matchedSource ?? '').trim().toLowerCase();
  if (rawSource === 'manual') return null;

  const isAudibleSource =
    rawSource === 'audible' || rawSource === 'audnexus' || rawSource.startsWith('audible:');
  const sourceRegionRaw = rawSource.startsWith('audible:')
    ? rawSource.slice('audible:'.length).trim()
    : null;
  const effectiveAudibleRegion: AudibleRegion = isValidAudibleRegion(sourceRegionRaw)
    ? sourceRegionRaw
    : audibleRegion;

  const label =
    MATCH_PROVIDER_LINK_LABELS[isAudibleSource ? 'audible' : rawSource] ??
    (rawSource
      ? rawSource
          .split(/[_-]+/)
          .filter(Boolean)
          .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
          .join(' ')
      : 'Provider');

  const safeSourceUrl = sanitizeHttpUrl(book.matchedSourceUrl);
  if (safeSourceUrl) {
    return {
      href: safeSourceUrl,
      label,
      title: `Open on ${label}`,
    };
  }

  if (isAudibleSource) {
    const audibleUrl = buildAudibleAsinUrl(book.asin ?? '', effectiveAudibleRegion);
    if (audibleUrl) {
      const normalizedAsin = normalizeAsin(book.asin);
      return {
        href: audibleUrl,
        label: 'Audible',
        title: normalizedAsin ? `Open on Audible (${normalizedAsin})` : 'Open on Audible',
      };
    }
  }

  if (rawSource === 'hardcover') {
    const mappingUrl = sanitizeHttpUrl(book.hardcover?.mapping?.hardcoverUrl);
    if (mappingUrl) {
      return {
        href: mappingUrl,
        label: 'Hardcover',
        title: 'Open on Hardcover',
      };
    }
    const slug = book.hardcover?.mapping?.hardcoverSlug?.trim();
    if (slug) {
      return {
        href: `https://hardcover.app/books/${encodeURIComponent(slug)}`,
        label: 'Hardcover',
        title: 'Open on Hardcover',
      };
    }
  }

  return null;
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
  customSearchLinks: CustomSearchLink[] = [],
  searchLinksLayout: readonly SearchLinkLayoutItem[] | null = null
): BookExternalLink[] {
  const audible = buildAudibleBookUrl(book, region);
  const amazon = buildAmazonBookUrl(book, region);
  const shortTitle = cleanShortBookTitle(book.title);
  const primaryAuthor = getPrimaryAuthor(book);

  const byId = new Map<string, BookExternalLink>([
    [
      'audible',
      {
        id: 'audible',
        siteId: 'audible',
        label: 'Audible',
        href: audible.href,
        description: audible.asin
          ? `Direct page · ${audible.asin}`
          : `Search audible.${audible.tld}`,
        kind: audible.kind,
      },
    ],
    [
      'goodreads',
      {
        id: 'goodreads',
        siteId: 'goodreads',
        label: 'Goodreads',
        href: buildGoodreadsBookUrl(book),
        description: 'Search by title & author',
        kind: 'search',
      },
    ],
    [
      'storygraph',
      {
        id: 'storygraph',
        siteId: 'storygraph',
        label: 'The StoryGraph',
        href: buildStoryGraphBookUrl(book),
        description: 'Search by title & author',
        kind: 'search',
      },
    ],
    [
      'hardcover',
      {
        id: 'hardcover',
        siteId: 'hardcover',
        label: 'Hardcover',
        href: buildHardcoverBookUrl(book),
        description: 'Search by title & author',
        kind: 'search',
      },
    ],
    [
      'amazon',
      {
        id: 'amazon',
        siteId: 'amazon',
        label: 'Amazon',
        href: amazon.href,
        description: `Search amazon.${amazon.tld}`,
        kind: 'search',
      },
    ],
  ]);

  for (const custom of customSearchLinks) {
    const host = getCustomSearchHost(custom.urlTemplate);
    const id = makeCustomSearchLinkLayoutId(custom.id);
    byId.set(id, {
      id,
      siteId: 'custom',
      label: custom.label,
      href: buildCustomSearchUrl(custom.urlTemplate, {
        title: shortTitle,
        author: primaryAuthor ?? '',
      }),
      description: host ? `Search ${host}` : 'Custom search',
      kind: 'search',
    });
  }

  const resolvedLayout = resolveSearchLinksLayout(searchLinksLayout, customSearchLinks);
  const result: BookExternalLink[] = [];
  for (const entry of resolvedLayout) {
    if (!entry.enabled) continue;
    const item = byId.get(entry.id);
    if (item) result.push(item);
  }
  return result;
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
  customSearchLinks: CustomSearchLink[] = [],
  searchLinksLayout: readonly SearchLinkLayoutItem[] | null = null
): ExternalLinkItem[] {
  const audible = buildAudibleSeriesUrl(series, region);
  const amazon = buildAmazonSeriesUrl(series, region);
  const primaryAuthor = getPrimaryAuthor(series);
  const hasAuthor = Boolean(primaryAuthor);
  const searchDescription = hasAuthor ? 'Search by series & author' : 'Search by series name';

  const byId = new Map<string, ExternalLinkItem>([
    [
      'audible',
      {
        id: 'audible',
        siteId: 'audible',
        label: 'Audible',
        href: audible.href,
        description: `Search audible.${audible.tld}`,
        kind: 'search',
      },
    ],
    [
      'goodreads',
      {
        id: 'goodreads',
        siteId: 'goodreads',
        label: 'Goodreads',
        href: buildGoodreadsSeriesUrl(series),
        description: searchDescription,
        kind: 'search',
      },
    ],
    [
      'storygraph',
      {
        id: 'storygraph',
        siteId: 'storygraph',
        label: 'The StoryGraph',
        href: buildStoryGraphSeriesUrl(series),
        description: searchDescription,
        kind: 'search',
      },
    ],
    [
      'hardcover',
      {
        id: 'hardcover',
        siteId: 'hardcover',
        label: 'Hardcover',
        href: buildHardcoverSeriesUrl(series),
        description: searchDescription,
        kind: 'search',
      },
    ],
    [
      'amazon',
      {
        id: 'amazon',
        siteId: 'amazon',
        label: 'Amazon',
        href: amazon.href,
        description: `Search amazon.${amazon.tld}`,
        kind: 'search',
      },
    ],
  ]);

  for (const custom of customSearchLinks) {
    const host = getCustomSearchHost(custom.urlTemplate);
    const id = makeCustomSearchLinkLayoutId(custom.id);
    byId.set(id, {
      id,
      siteId: 'custom',
      label: custom.label,
      href: buildCustomSearchUrl(custom.urlTemplate, {
        series: cleanSeriesSearchName(series.name),
        author: primaryAuthor ?? '',
      }),
      description: host ? `Search ${host}` : 'Custom search',
      kind: 'search',
    });
  }

  const resolvedLayout = resolveSearchLinksLayout(searchLinksLayout, customSearchLinks);
  const result: ExternalLinkItem[] = [];
  for (const entry of resolvedLayout) {
    if (!entry.enabled) continue;
    const item = byId.get(entry.id);
    if (item) result.push(item);
  }
  return result;
}

export interface MissingBookExternalLinkInput {
  title: string;
  authorLabel?: string | null;
  sequence?: string | null;
  asin?: string | null;
  source?: 'gap' | 'audible';
  audibleUrl: string;
  audibleTld?: string;
  customSearchLinks: ReadonlyArray<{ id: string; label: string; href: string }>;
}

export function buildMissingBookExternalLinks(
  item: MissingBookExternalLinkInput,
  options?: {
    region?: AudibleRegion;
    seriesName?: string | null;
    searchLinksLayout?: readonly SearchLinkLayoutItem[] | null;
  }
): ExternalLinkItem[] {
  const region = options?.region ?? 'us';
  const cleanedSeries = options?.seriesName?.trim()
    ? cleanSeriesSearchName(options.seriesName)
    : '';
  const gapSeq = item.sequence?.trim().replace(/^#/, '');
  const bookInput: BookExternalLinkInput =
    item.source === 'gap' && cleanedSeries
      ? {
          title: [cleanedSeries, gapSeq ? `Book ${gapSeq}` : null].filter(Boolean).join(' '),
          author: item.authorLabel ?? null,
        }
      : {
          title: item.title,
          author: item.authorLabel ?? null,
          asin: item.asin ?? null,
        };

  const amazon = buildAmazonBookUrl(bookInput, region);
  const audibleTld = item.audibleTld || AUDIBLE_REGION_TLD[region];
  const safeAudibleHref =
    sanitizeHttpUrl(item.audibleUrl) ?? buildAudibleBookUrl(bookInput, region).href;
  const byId = new Map<string, ExternalLinkItem>([
    [
      'audible',
      {
        id: 'audible',
        siteId: 'audible',
        label: 'Audible',
        href: safeAudibleHref,
        description: item.asin ? `Direct page · ${item.asin}` : `Search audible.${audibleTld}`,
        kind: item.source === 'audible' && item.asin ? 'direct' : 'search',
      },
    ],
    [
      'goodreads',
      {
        id: 'goodreads',
        siteId: 'goodreads',
        label: 'Goodreads',
        href: buildGoodreadsBookUrl(bookInput),
        description: 'Search by title & author',
        kind: 'search',
      },
    ],
    [
      'storygraph',
      {
        id: 'storygraph',
        siteId: 'storygraph',
        label: 'The StoryGraph',
        href: buildStoryGraphBookUrl(bookInput),
        description: 'Search by title & author',
        kind: 'search',
      },
    ],
    [
      'hardcover',
      {
        id: 'hardcover',
        siteId: 'hardcover',
        label: 'Hardcover',
        href: buildHardcoverBookUrl(bookInput),
        description: 'Search by title & author',
        kind: 'search',
      },
    ],
    [
      'amazon',
      {
        id: 'amazon',
        siteId: 'amazon',
        label: 'Amazon',
        href: amazon.href,
        description: `Search amazon.${amazon.tld}`,
        kind: 'search',
      },
    ],
  ]);

  for (const custom of item.customSearchLinks) {
    const safeHref = sanitizeHttpUrl(custom.href);
    if (!safeHref) continue;
    const id = makeCustomSearchLinkLayoutId(custom.id);
    byId.set(id, {
      id,
      siteId: 'custom',
      label: custom.label,
      href: safeHref,
      description: 'Custom search',
      kind: 'search',
    });
  }

  const resolvedLayout = resolveSearchLinksLayout(
    options?.searchLinksLayout,
    item.customSearchLinks
  );
  const result: ExternalLinkItem[] = [];
  for (const entry of resolvedLayout) {
    if (!entry.enabled) continue;
    const link = byId.get(entry.id);
    if (link) result.push(link);
  }
  return result;
}
