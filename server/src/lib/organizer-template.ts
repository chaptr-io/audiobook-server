import { extname } from 'node:path';
import { isStandaloneAudioRelativePath } from './series-folder';

export const BOOK_NUMBER_PADDING_VALUES = ['auto', '2', '3', 'none'] as const;
export type BookNumberPadding = (typeof BOOK_NUMBER_PADDING_VALUES)[number];

export interface DistinctTitleFilters {
  ignoredPhrases: string[];
  extraGenreKeywords: string[];
}

export const DEFAULT_DISTINCT_TITLE_FILTERS: DistinctTitleFilters = {
  ignoredPhrases: [],
  extraGenreKeywords: [],
};

export const MAX_IGNORED_PHRASES = 200;
export const MAX_IGNORED_PHRASE_LENGTH = 120;
export const MAX_EXTRA_GENRE_KEYWORDS = 200;
export const MAX_EXTRA_GENRE_KEYWORD_LENGTH = 40;

export interface LibraryOrganizationConfig {
  seriesFolderTemplate: string;
  standaloneFolderTemplate: string;
  renameAudioFiles: boolean;
  singleFileTemplate: string;
  multiFileTemplate: string;
  bookNumberPadding: BookNumberPadding;
  groupMultiAuthorSeries: boolean;
  cleanEmptyFolders: boolean;
  distinctTitleFilters: DistinctTitleFilters;
}

export const DEFAULT_LIBRARY_ORGANIZATION_CONFIG: LibraryOrganizationConfig = {
  seriesFolderTemplate: '{author}/{series}/[{series} {book_number}][ - {distinct_title}]',
  standaloneFolderTemplate: '{author}/{title}',
  renameAudioFiles: true,
  singleFileTemplate: '{parent_folder}',
  multiFileTemplate: '{parent_folder} - Part {track_number}',
  bookNumberPadding: 'auto',
  groupMultiAuthorSeries: true,
  cleanEmptyFolders: true,
  distinctTitleFilters: {
    ignoredPhrases: [],
    extraGenreKeywords: [],
  },
};

export type FolderTemplateToken =
  | 'author'
  | 'book_author'
  | 'authors'
  | 'author_sort'
  | 'series'
  | 'book_number'
  | 'book_number_raw'
  | 'title'
  | 'distinct_title'
  | 'subtitle'
  | 'year'
  | 'narrator'
  | 'narrators'
  | 'asin'
  | 'publisher'
  | 'library';

export type SingleFileTemplateToken = FolderTemplateToken | 'parent_folder';

export type MultiFileTemplateToken =
  | SingleFileTemplateToken
  | 'track_number'
  | 'track_title'
  | 'disc_number';

export type TemplateTokenName = MultiFileTemplateToken;
export type TemplateKind = 'folder' | 'single_file' | 'multi_file';

const FOLDER_TOKENS = new Set<string>([
  'author',
  'book_author',
  'authors',
  'author_sort',
  'series',
  'book_number',
  'book_number_raw',
  'title',
  'distinct_title',
  'subtitle',
  'year',
  'narrator',
  'narrators',
  'asin',
  'publisher',
  'library',
]);

const FILE_ONLY_TOKENS = new Set<string>(['parent_folder']);
const TRACK_ONLY_TOKENS = new Set<string>(['track_number', 'track_title', 'disc_number']);

const TOKEN_ALIASES: Record<string, TemplateTokenName> = {
  series_name: 'series',
  'series name': 'series',
  book_num: 'book_number',
  'book number': 'book_number',
  series_index: 'book_number',
  series_number: 'book_number',
  sequence: 'book_number',
  'distinct title': 'distinct_title',
  short_title: 'distinct_title',
  unique_title: 'distinct_title',
  folder_name: 'parent_folder',
  'parent folder': 'parent_folder',
  directory: 'parent_folder',
  track: 'track_number',
  track_num: 'track_number',
  disc: 'disc_number',
};

const WINDOWS_RESERVED_NAME_REGEX = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?$/i;
const DISC_FOLDER_REGEX = /^(?:cd|disc|disk|part)\s*\d+$/i;
const ILLEGAL_PATH_CHARS_REGEX = /[<>:"|?*\x00-\x1f\x7f]/;
const MAX_SEGMENT_LENGTH = 180;
const MAX_MANUAL_PATH_LENGTH = 500;
const AUTHOR_SUFFIX_REGEX = /^(?:jr\.?|sr\.?|ii|iii|iv|v|phd|ph\.d\.?|md|m\.d\.?)$/i;

export interface OrganizeBookTemplateContext {
  title: string;
  subtitle?: string | null;
  author: string | null;
  bookAuthor?: string | null;
  authors?: string[];
  series?: string | null;
  seriesIndex?: string | null;
  seriesMaxInt?: number | null;
  publishedYear?: number | null;
  publishedDate?: string | null;
  narrator?: string | null;
  narrators?: string[];
  asin?: string | null;
  publisher?: string | null;
  libraryName?: string | null;
}

export interface OrganizeTrackTemplateContext {
  trackIndex: number; // 0-based index in sorted track order
  totalTracks: number;
  originalFilename: string;
  trackTitle?: string | null;
  discNumber?: number | null;
  folderName: string;
}

type TemplateNode =
  | { type: 'text'; value: string }
  | { type: 'token'; name: TemplateTokenName }
  | { type: 'conditional'; children: TemplateNode[] };

function resolveTokenAlias(rawName: string): TemplateTokenName | null {
  const normalized = rawName.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!normalized) return null;
  const canonical = TOKEN_ALIASES[normalized] ?? normalized;
  if (
    FOLDER_TOKENS.has(canonical) ||
    FILE_ONLY_TOKENS.has(canonical) ||
    TRACK_ONLY_TOKENS.has(canonical)
  ) {
    return canonical as TemplateTokenName;
  }
  return null;
}

function parseTemplateAst(
  input: string
):
  | { nodes: TemplateNode[]; tokens: Set<TemplateTokenName>; error: null }
  | { nodes: null; tokens: null; error: string } {
  const tokens = new Set<TemplateTokenName>();
  let pos = 0;

  function parseUntil(stopAtCloseBracket: boolean): {
    nodes: TemplateNode[];
    error: string | null;
  } {
    const nodes: TemplateNode[] = [];
    let textBuf = '';

    const flushText = () => {
      if (textBuf.length > 0) {
        nodes.push({ type: 'text', value: textBuf });
        textBuf = '';
      }
    };

    while (pos < input.length) {
      const ch = input[pos]!;

      if (ch === '\\' && pos + 1 < input.length) {
        const next = input[pos + 1]!;
        if (next === '[' || next === ']' || next === '{' || next === '}') {
          textBuf += next;
          pos += 2;
          continue;
        }
      }

      if (ch === ']') {
        if (!stopAtCloseBracket) {
          return { nodes: [], error: 'Unexpected closing bracket "]" without a matching "["' };
        }
        flushText();
        pos++;
        return { nodes, error: null };
      }

      if (ch === '[') {
        flushText();
        pos++;
        const inner = parseUntil(true);
        if (inner.error) return inner;
        nodes.push({ type: 'conditional', children: inner.nodes });
        continue;
      }

      if (ch === '}') {
        return { nodes: [], error: 'Unexpected closing brace "}" without a matching "{"' };
      }

      if (ch === '{') {
        flushText();
        const closeIdx = input.indexOf('}', pos + 1);
        if (closeIdx === -1) {
          return { nodes: [], error: 'Unclosed token brace "{"' };
        }
        const rawInner = input.slice(pos + 1, closeIdx);
        if (rawInner.includes('{') || rawInner.includes('[') || rawInner.includes(']')) {
          return { nodes: [], error: `Invalid nested syntax inside token "{${rawInner}}"` };
        }
        const trimmed = rawInner.trim();
        if (!trimmed) {
          return { nodes: [], error: 'Empty token "{}" is not allowed' };
        }
        const resolved = resolveTokenAlias(trimmed);
        if (!resolved) {
          return { nodes: [], error: `Unknown template token "{${trimmed}}"` };
        }
        tokens.add(resolved);
        nodes.push({ type: 'token', name: resolved });
        pos = closeIdx + 1;
        continue;
      }

      textBuf += ch;
      pos++;
    }

    if (stopAtCloseBracket) {
      return { nodes: [], error: 'Unclosed conditional bracket "["' };
    }

    flushText();
    return { nodes, error: null };
  }

  const parsed = parseUntil(false);
  if (parsed.error) {
    return { nodes: null, tokens: null, error: parsed.error };
  }
  return { nodes: parsed.nodes, tokens, error: null };
}

export function validateTemplateString(template: string, kind: TemplateKind): string | null {
  const trimmed = template.trim();
  if (!trimmed) {
    return 'Template cannot be empty';
  }
  if (trimmed.length > 500) {
    return 'Template is too long (maximum 500 characters)';
  }

  // Check for backslashes that are NOT valid bracket/brace escapes
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed[i] === '\\') {
      const next = trimmed[i + 1];
      if (next === '[' || next === ']' || next === '{' || next === '}') {
        i++;
        continue;
      }
      return 'Use forward slashes "/" for folders instead of backslashes "\\"';
    }
  }

  if (kind === 'folder') {
    if (trimmed.startsWith('/') || trimmed.endsWith('/')) {
      return 'Folder template cannot start or end with "/"';
    }
    const rawSegments = trimmed.split('/');
    if (rawSegments.some((seg) => seg.trim() === '')) {
      return 'Folder template cannot contain empty path segments ("//")';
    }
    if (rawSegments.some((seg) => seg.trim() === '.' || seg.trim() === '..')) {
      return 'Folder template cannot contain "." or ".." path segments';
    }
  } else {
    if (trimmed.includes('/')) {
      return 'File name template cannot contain "/" path separators';
    }
    if (trimmed === '.' || trimmed === '..') {
      return 'File name template cannot be "." or ".."';
    }
  }

  const parsed = parseTemplateAst(trimmed);
  if (parsed.error !== null) {
    return parsed.error;
  }

  for (const token of parsed.tokens) {
    if (kind === 'folder' && FILE_ONLY_TOKENS.has(token)) {
      return `"{${token}}" can only be used in audio file name templates`;
    }
    if (kind !== 'multi_file' && TRACK_ONLY_TOKENS.has(token)) {
      return `"{${token}}" can only be used in multi-file track templates`;
    }
  }

  if (kind === 'multi_file' && !parsed.tokens.has('track_number')) {
    return 'Multi-file track template must include "{track_number}" so track filenames stay unique';
  }

  return null;
}

export function normalizeDistinctTitleFilters(
  raw?: Partial<DistinctTitleFilters> | null
): DistinctTitleFilters {
  const seenPhrases = new Set<string>();
  const ignoredPhrases: string[] = [];
  if (Array.isArray(raw?.ignoredPhrases)) {
    for (const item of raw.ignoredPhrases) {
      if (typeof item !== 'string') continue;
      const cleaned = item.trim().replace(/\s+/g, ' ');
      if (!cleaned || cleaned.length > MAX_IGNORED_PHRASE_LENGTH) continue;
      const key = cleaned.toLowerCase();
      if (seenPhrases.has(key)) continue;
      seenPhrases.add(key);
      ignoredPhrases.push(cleaned);
      if (ignoredPhrases.length >= MAX_IGNORED_PHRASES) break;
    }
  }

  const seenKeywords = new Set<string>();
  const extraGenreKeywords: string[] = [];
  if (Array.isArray(raw?.extraGenreKeywords)) {
    for (const item of raw.extraGenreKeywords) {
      if (typeof item !== 'string') continue;
      const cleaned = item
        .trim()
        .toLowerCase()
        .replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '');
      if (
        !cleaned ||
        cleaned.length > MAX_EXTRA_GENRE_KEYWORD_LENGTH ||
        !/^[a-z0-9-]+$/.test(cleaned)
      ) {
        continue;
      }
      if (seenKeywords.has(cleaned)) continue;
      seenKeywords.add(cleaned);
      extraGenreKeywords.push(cleaned);
      if (extraGenreKeywords.length >= MAX_EXTRA_GENRE_KEYWORDS) break;
    }
  }

  return { ignoredPhrases, extraGenreKeywords };
}

export function validateDistinctTitleFilters(
  raw?: Partial<DistinctTitleFilters> | null
): string | null {
  if (!raw) return null;
  if (raw.ignoredPhrases !== undefined) {
    if (!Array.isArray(raw.ignoredPhrases)) {
      return 'Ignored phrases must be an array of strings';
    }
    if (raw.ignoredPhrases.length > MAX_IGNORED_PHRASES) {
      return `Too many ignored phrases (maximum ${MAX_IGNORED_PHRASES})`;
    }
    for (const item of raw.ignoredPhrases) {
      if (typeof item !== 'string') return 'Each ignored phrase must be a string';
      const cleaned = item.trim();
      if (cleaned.length > MAX_IGNORED_PHRASE_LENGTH) {
        return `Ignored phrase exceeds ${MAX_IGNORED_PHRASE_LENGTH} characters`;
      }
    }
  }
  if (raw.extraGenreKeywords !== undefined) {
    if (!Array.isArray(raw.extraGenreKeywords)) {
      return 'Extra genre keywords must be an array of strings';
    }
    if (raw.extraGenreKeywords.length > MAX_EXTRA_GENRE_KEYWORDS) {
      return `Too many extra genre keywords (maximum ${MAX_EXTRA_GENRE_KEYWORDS})`;
    }
    for (const item of raw.extraGenreKeywords) {
      if (typeof item !== 'string') return 'Each genre keyword must be a string';
      const cleaned = item
        .trim()
        .toLowerCase()
        .replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '');
      if (!cleaned) continue;
      if (cleaned.length > MAX_EXTRA_GENRE_KEYWORD_LENGTH) {
        return `Genre keyword "${cleaned}" exceeds ${MAX_EXTRA_GENRE_KEYWORD_LENGTH} characters`;
      }
      if (!/^[a-z0-9-]+$/.test(cleaned)) {
        return `Genre keyword "${item.trim()}" must be a single word (letters, numbers, or hyphens)`;
      }
    }
  }
  return null;
}

export function mergeDistinctTitleFilters(
  ...sources: Array<Partial<DistinctTitleFilters> | null | undefined>
): DistinctTitleFilters {
  const ignoredPhrases: string[] = [];
  const extraGenreKeywords: string[] = [];
  for (const src of sources) {
    if (!src) continue;
    if (Array.isArray(src.ignoredPhrases)) ignoredPhrases.push(...src.ignoredPhrases);
    if (Array.isArray(src.extraGenreKeywords)) extraGenreKeywords.push(...src.extraGenreKeywords);
  }
  return normalizeDistinctTitleFilters({ ignoredPhrases, extraGenreKeywords });
}

export function validateLibraryOrganizationConfig(
  config: LibraryOrganizationConfig
): string | null {
  if (!BOOK_NUMBER_PADDING_VALUES.includes(config.bookNumberPadding)) {
    return `Invalid book number padding mode "${String(config.bookNumberPadding)}"`;
  }

  const seriesErr = validateTemplateString(config.seriesFolderTemplate, 'folder');
  if (seriesErr) return `Series folder template: ${seriesErr}`;

  const standaloneErr = validateTemplateString(config.standaloneFolderTemplate, 'folder');
  if (standaloneErr) return `Standalone folder template: ${standaloneErr}`;

  const singleErr = validateTemplateString(config.singleFileTemplate, 'single_file');
  if (singleErr) return `Single-file name template: ${singleErr}`;

  const multiErr = validateTemplateString(config.multiFileTemplate, 'multi_file');
  if (multiErr) return `Multi-file track template: ${multiErr}`;

  const filterErr = validateDistinctTitleFilters(config.distinctTitleFilters);
  if (filterErr) return `Distinct title filters: ${filterErr}`;

  return null;
}

export function mergeLibraryOrganizationConfig(
  base: LibraryOrganizationConfig,
  patch?: Partial<LibraryOrganizationConfig> | null
): LibraryOrganizationConfig {
  const baseFilters = normalizeDistinctTitleFilters(base.distinctTitleFilters);
  if (!patch) {
    return {
      ...base,
      distinctTitleFilters: baseFilters,
    };
  }
  return {
    seriesFolderTemplate:
      typeof patch.seriesFolderTemplate === 'string'
        ? patch.seriesFolderTemplate.trim()
        : base.seriesFolderTemplate,
    standaloneFolderTemplate:
      typeof patch.standaloneFolderTemplate === 'string'
        ? patch.standaloneFolderTemplate.trim()
        : base.standaloneFolderTemplate,
    renameAudioFiles:
      typeof patch.renameAudioFiles === 'boolean' ? patch.renameAudioFiles : base.renameAudioFiles,
    singleFileTemplate:
      typeof patch.singleFileTemplate === 'string'
        ? patch.singleFileTemplate.trim()
        : base.singleFileTemplate,
    multiFileTemplate:
      typeof patch.multiFileTemplate === 'string'
        ? patch.multiFileTemplate.trim()
        : base.multiFileTemplate,
    bookNumberPadding:
      patch.bookNumberPadding && BOOK_NUMBER_PADDING_VALUES.includes(patch.bookNumberPadding)
        ? patch.bookNumberPadding
        : base.bookNumberPadding,
    groupMultiAuthorSeries:
      typeof patch.groupMultiAuthorSeries === 'boolean'
        ? patch.groupMultiAuthorSeries
        : base.groupMultiAuthorSeries,
    cleanEmptyFolders:
      typeof patch.cleanEmptyFolders === 'boolean'
        ? patch.cleanEmptyFolders
        : base.cleanEmptyFolders,
    distinctTitleFilters:
      patch.distinctTitleFilters !== undefined
        ? normalizeDistinctTitleFilters({
            ignoredPhrases: patch.distinctTitleFilters.ignoredPhrases ?? baseFilters.ignoredPhrases,
            extraGenreKeywords:
              patch.distinctTitleFilters.extraGenreKeywords ?? baseFilters.extraGenreKeywords,
          })
        : baseFilters,
  };
}

export function parseLibraryOrganizationConfig(
  rawJson: string | null | undefined
): LibraryOrganizationConfig {
  if (!rawJson) return { ...DEFAULT_LIBRARY_ORGANIZATION_CONFIG };
  try {
    const parsed = JSON.parse(rawJson) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ...DEFAULT_LIBRARY_ORGANIZATION_CONFIG };
    }
    const merged = mergeLibraryOrganizationConfig(
      DEFAULT_LIBRARY_ORGANIZATION_CONFIG,
      parsed as Partial<LibraryOrganizationConfig>
    );
    if (validateLibraryOrganizationConfig(merged) !== null) {
      return { ...DEFAULT_LIBRARY_ORGANIZATION_CONFIG };
    }
    return merged;
  } catch {
    return { ...DEFAULT_LIBRARY_ORGANIZATION_CONFIG };
  }
}

export function serializeLibraryOrganizationConfig(config: LibraryOrganizationConfig): string {
  return JSON.stringify(config);
}

function stripSequencePrefix(raw: string): string {
  return raw
    .trim()
    .replace(/^#\s*/, '')
    .replace(/^(?:books?|bk\.?|vols?\.?|volumes?|parts?|pts?\.?)\s*#?\s*/i, '')
    .trim();
}

const NUMBER_WORDS_ONES: Record<string, number> = {
  zero: 0,
  one: 1,
  first: 1,
  two: 2,
  second: 2,
  three: 3,
  third: 3,
  four: 4,
  fourth: 4,
  five: 5,
  fifth: 5,
  six: 6,
  sixth: 6,
  seven: 7,
  seventh: 7,
  eight: 8,
  eighth: 8,
  nine: 9,
  ninth: 9,
  ten: 10,
  tenth: 10,
  eleven: 11,
  eleventh: 11,
  twelve: 12,
  twelfth: 12,
  thirteen: 13,
  thirteenth: 13,
  fourteen: 14,
  fourteenth: 14,
  fifteen: 15,
  fifteenth: 15,
  sixteen: 16,
  sixteenth: 16,
  seventeen: 17,
  seventeenth: 17,
  eighteen: 18,
  eighteenth: 18,
  nineteen: 19,
  nineteenth: 19,
};

const NUMBER_WORDS_TENS: Record<string, number> = {
  twenty: 20,
  twentieth: 20,
  thirty: 30,
  thirtieth: 30,
  forty: 40,
  fortieth: 40,
  fifty: 50,
  fiftieth: 50,
  sixty: 60,
  sixtieth: 60,
  seventy: 70,
  seventieth: 70,
  eighty: 80,
  eightieth: 80,
  ninety: 90,
  ninetieth: 90,
};

const ROMAN_VALUES: Record<string, number> = { I: 1, V: 5, X: 10, L: 50 };
const VALID_ROMAN_REGEX = /^(?:X{0,3}(?:IX|IV|V?I{0,3})|XL(?:IX|IV|V?I{0,3})|L)$/;
const BOOK_LABEL_PREFIX_REGEX =
  /^(?:books?|bk\.?|volumes?|vols?\.?|parts?|pts?\.?|novels?|episodes?|eps?\.?|installments?|numbers?|nos?\.?|#)(?:\s*#\s*|\s*[:.\-–—]\s*|\s+|(?=\d))/i;

const STANDALONE_GENERIC_TAGLINES = new Set<string>([
  'unabridged',
  'abridged',
  'audiobook',
  'audio book',
  'audio edition',
  'unabridged edition',
  'abridged edition',
  'complete series',
  'complete trilogy',
  'box set',
  'boxed set',
  'omnibus',
  'omnibus edition',
  "collector's edition",
  'collectors edition',
  'special edition',
  'deluxe edition',
  'anniversary edition',
  'illustrated edition',
]);

const GENERIC_TAGLINE_NOUNS = new Set<string>([
  'novel',
  'novella',
  'story',
  'stories',
  'tale',
  'tales',
  'epic',
  'saga',
  'adventure',
  'adventures',
  'fantasy',
  'thriller',
  'mystery',
  'romance',
  'comedy',
  'memoir',
  'biography',
  'chronicle',
  'chronicles',
  'odyssey',
  'journey',
  'quest',
  'series',
  'trilogy',
  'duology',
  'anthology',
  'collection',
  'omnibus',
  'litrpg',
  'gamelit',
  'apocalypse',
  'isekai',
  'wuxia',
  'xianxia',
  'cultivation',
  'fiction',
  'scifi',
  'fi',
  'opera',
  'book',
  'audiobook',
  'edition',
  'set',
  'horror',
  'western',
  'drama',
  'satire',
  'parody',
]);

const GENERIC_TAGLINE_WORDS = new Set<string>([
  ...GENERIC_TAGLINE_NOUNS,
  'progression',
  'system',
  'post',
  'apocalyptic',
  'dungeon',
  'core',
  'portal',
  'grimdark',
  'cozy',
  'slice',
  'of',
  'life',
  'high',
  'dark',
  'urban',
  'romantic',
  'sci',
  'science',
  'space',
  'cyberpunk',
  'steampunk',
  'military',
  'historical',
  'contemporary',
  'paranormal',
  'supernatural',
  'suspense',
  'action',
  'humorous',
  'young',
  'adult',
  'ya',
  'short',
  'complete',
  'unabridged',
  'abridged',
  'illustrated',
  'audio',
  'and',
  'harem',
]);

function compileWildcardPhraseRegex(phrase: string): RegExp | null {
  const cleaned = phrase
    .trim()
    .replace(/^[\s,:\-–—|.]+|[\s,:\-–—|.!]+$/g, '')
    .replace(/\s+/g, ' ');
  if (!cleaned) return null;
  const escaped = cleaned
    .split('*')
    .map((part) => escapeRegexLiteral(part))
    .join('.*');
  return new RegExp(`^${escaped}$`, 'i');
}

function isGenericTagline(
  raw: string,
  extraKeywords?: ReadonlySet<string>,
  ignoredPhraseRegexes?: readonly RegExp[]
): boolean {
  const cleaned = raw
    .trim()
    .replace(/^[\s,:\-–—|.]+|[\s,:\-–—|.!]+$/g, '')
    .replace(/\s+/g, ' ')
    .toLowerCase();
  if (!cleaned) return false;
  if (STANDALONE_GENERIC_TAGLINES.has(cleaned)) return true;

  if (ignoredPhraseRegexes && ignoredPhraseRegexes.length > 0) {
    const sanitizedForMatch = cleaned
      .replace(/[<>:"/\\|?*]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    for (const re of ignoredPhraseRegexes) {
      if (re.test(cleaned) || (sanitizedForMatch !== cleaned && re.test(sanitizedForMatch))) {
        return true;
      }
    }
  }

  const articleMatch = cleaned.match(/^(?:a|an)\s+(.+)$/);
  if (!articleMatch?.[1]) return false;

  const tokens = articleMatch[1]
    .split(/[\s\-–—/&]+/)
    .map((t) => t.replace(/^['’]+|['’]+$/g, ''))
    .filter(Boolean);
  if (tokens.length === 0 || tokens.length > 6) return false;

  const last = tokens[tokens.length - 1]!;
  if (!GENERIC_TAGLINE_NOUNS.has(last) && !extraKeywords?.has(last)) return false;

  return tokens.every((t) => GENERIC_TAGLINE_WORDS.has(t) || Boolean(extraKeywords?.has(t)));
}

function escapeRegexLiteral(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeDecimalPart(numStr: string): string {
  const [intPart, fracPart] = numStr.split('.');
  const normInt = String(Number.parseInt(intPart ?? '0', 10));
  return fracPart !== undefined ? `${normInt}.${fracPart}` : normInt;
}

function parseRomanNumeral(raw: string): number | null {
  const upper = raw.toUpperCase();
  if (!upper || !VALID_ROMAN_REGEX.test(upper)) return null;
  let total = 0;
  for (let i = 0; i < upper.length; i++) {
    const curr = ROMAN_VALUES[upper[i]!]!;
    const next = i + 1 < upper.length ? ROMAN_VALUES[upper[i + 1]!]! : 0;
    total += curr < next ? -curr : curr;
  }
  return total > 0 ? total : null;
}

function parseNumberWord(raw: string): number | null {
  const lower = raw.trim().toLowerCase();
  if (!lower) return null;
  if (lower in NUMBER_WORDS_ONES) return NUMBER_WORDS_ONES[lower]!;
  if (lower in NUMBER_WORDS_TENS) return NUMBER_WORDS_TENS[lower]!;
  const compound = lower.match(/^([a-z]+)[\s-]+([a-z]+)$/);
  if (compound?.[1] && compound[2]) {
    const tens = NUMBER_WORDS_TENS[compound[1]];
    const ones = NUMBER_WORDS_ONES[compound[2]];
    if (tens !== undefined && ones !== undefined && ones >= 1 && ones <= 9) {
      return tens + ones;
    }
  }
  return null;
}

function parseNumberToken(raw: string, allowUnlabeledRoman: boolean): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const rangeMatch = trimmed.match(/^0*(\d+(?:\.\d+)?)\s*[-–—]\s*0*(\d+(?:\.\d+)?)$/);
  if (rangeMatch?.[1] && rangeMatch[2]) {
    return `${normalizeDecimalPart(rangeMatch[1])}-${normalizeDecimalPart(rangeMatch[2])}`;
  }

  const singleMatch = trimmed.match(/^0*(\d+(?:\.\d+)?)$/);
  if (singleMatch?.[1]) {
    return normalizeDecimalPart(singleMatch[1]);
  }

  const wordNum = parseNumberWord(trimmed);
  if (wordNum !== null) return String(wordNum);

  if (allowUnlabeledRoman || /^[IVXL]+$/.test(trimmed)) {
    const roman = parseRomanNumeral(trimmed);
    if (roman !== null) return String(roman);
  }

  return null;
}

function normalizeBookNumberForComparison(raw: string | null | undefined): string {
  if (!raw) return '';
  const cleaned = stripSequencePrefix(raw);
  if (!cleaned) return '';
  return parseNumberToken(cleaned, true) ?? cleaned.toLowerCase();
}

const OPTIONAL_TRAILING_SERIES_WORDS = new Set(['series', 'trilogy']);

function buildSeriesRegexSource(rawSeries: string): string | null {
  const words = rawSeries
    .trim()
    .split(/[\s:,\-–—".!?/\\|]+/)
    .filter(Boolean);
  if (words.length === 0) return null;

  const encodeWord = (w: string) => escapeRegexLiteral(w).replace(/['’]/g, "['’]?");

  const sep = '[\\s:,\\-–—".!?/\\\\|]+';
  let coreWords = words;
  if (coreWords.length >= 2 && coreWords[0]!.toLowerCase() === 'the') {
    coreWords = coreWords.slice(1);
  }

  let trailingOpt = '';
  if (
    coreWords.length >= 2 &&
    OPTIONAL_TRAILING_SERIES_WORDS.has(coreWords[coreWords.length - 1]!.toLowerCase())
  ) {
    const lastWord = coreWords[coreWords.length - 1]!;
    coreWords = coreWords.slice(0, -1);
    trailingOpt = `(?:${sep}${encodeWord(lastWord)})?`;
  }

  return `(?:the${sep})?${coreWords.map(encodeWord).join(sep)}${trailingOpt}`;
}

function isMatchingBookNumberMarker(
  raw: string,
  targetNormNum: string,
  requireLabel = false
): boolean {
  if (!targetNormNum) return false;
  const cleaned = raw
    .trim()
    .replace(/^[\s,:\-–—]+|[\s,:\-–—.]+$/g, '')
    .trim();
  if (!cleaned) return false;

  const labelMatch = cleaned.match(BOOK_LABEL_PREFIX_REGEX);
  if (labelMatch) {
    const rest = cleaned.slice(labelMatch[0].length).trim();
    const parsed = parseNumberToken(rest, true);
    return parsed !== null && parsed === targetNormNum;
  }

  if (requireLabel) return false;
  const parsed = parseNumberToken(cleaned, false);
  return parsed !== null && parsed === targetNormNum;
}

/**
 * Returns the distinct portion of a book's title relative to its series and book number:
 * - Returns "" when the entire title is redundant with series + book number
 *   (e.g. "Path of the Deathless, Book One" -> "").
 * - Smart-strips redundant leading/trailing series + book-number prefixes, suffixes,
 *   and parentheticals when separated by a clear delimiter
 *   (e.g. "Path of the Deathless 2: The Ashen Crown" -> "The Ashen Crown",
 *   "Leviathan Wakes (The Expanse, Book 1)" -> "Leviathan Wakes").
 * - Preserves titles where the series name flows naturally into the title without a
 *   delimiter (e.g. "Harry Potter and the Sorcerer's Stone").
 */
export function resolveDistinctTitle(
  rawTitle: string,
  rawSeries?: string | null,
  rawBookNumber?: string | null,
  customFilters?: Partial<DistinctTitleFilters> | null
): string {
  const initial = rawTitle.trim();
  if (!initial) return '';
  if (!rawSeries?.trim()) return initial;

  const seriesSource = buildSeriesRegexSource(rawSeries);
  if (!seriesSource) return initial;

  const normalizedFilters = customFilters ? normalizeDistinctTitleFilters(customFilters) : null;
  const extraKeywordSet =
    normalizedFilters && normalizedFilters.extraGenreKeywords.length > 0
      ? new Set(
          normalizedFilters.extraGenreKeywords.flatMap((kw) =>
            kw.includes('-') ? [kw, ...kw.split('-').filter(Boolean)] : [kw]
          )
        )
      : undefined;
  const ignoredPhraseRegexes =
    normalizedFilters && normalizedFilters.ignoredPhrases.length > 0
      ? normalizedFilters.ignoredPhrases
          .map(compileWildcardPhraseRegex)
          .filter((re): re is RegExp => re !== null)
      : undefined;
  const isTaglineOrIgnored = (s: string) =>
    isGenericTagline(s, extraKeywordSet, ignoredPhraseRegexes);

  const targetNormNum = normalizeBookNumberForComparison(rawBookNumber);
  const exactSeriesRe = new RegExp(`^${seriesSource}$`, 'i');
  const leadingSeriesRe = new RegExp(`^${seriesSource}(?=$|[\\s:,\\-–—|(\\[])`, 'i');
  const trailingSeriesRe = new RegExp(`(?:^|[\\s:,\\-–—|])${seriesSource}$`, 'i');

  const matchesSeriesOnly = (s: string): boolean => {
    const trimmed = s
      .trim()
      .replace(/^[\s,:\-–—|]+|[\s,:\-–—|.]+$/g, '')
      .trim();
    return Boolean(trimmed) && exactSeriesRe.test(trimmed);
  };

  const matchesSeriesAndNumber = (s: string): boolean => {
    if (!targetNormNum) return false;
    const trimmed = s
      .trim()
      .replace(/^[\s,:\-–—|]+|[\s,:\-–—|.]+$/g, '')
      .trim();
    if (!trimmed) return false;

    const lead = trimmed.match(leadingSeriesRe);
    if (lead) {
      const rest = trimmed.slice(lead[0].length);
      if (isMatchingBookNumberMarker(rest, targetNormNum, false)) {
        return true;
      }
    }

    const trail = trimmed.match(trailingSeriesRe);
    if (trail && trail.index !== undefined) {
      const prefix = trimmed
        .slice(0, trail.index)
        .replace(/\s+(?:of|in)\s*$/i, '')
        .trim();
      if (isMatchingBookNumberMarker(prefix, targetNormNum, true)) {
        return true;
      }
    }

    return false;
  };

  const isWholeRedundant = (s: string): boolean => {
    const trimmed = s.trim();
    if (!trimmed) return true;
    if (matchesSeriesOnly(trimmed)) return true;
    if (matchesSeriesAndNumber(trimmed)) return true;
    if (targetNormNum && isMatchingBookNumberMarker(trimmed, targetNormNum, false)) return true;
    return false;
  };

  let working = initial;

  // Pass A: Strip trailing parenthetical/bracketed series, book-number, or generic tagline tags
  // e.g. "Leviathan Wakes (The Expanse, Book 1)" -> "Leviathan Wakes", "Unsouled (Unabridged)" -> "Unsouled"
  while (working) {
    const parenMatch = working.match(/\s*(?:\(([^()]+)\)|\[([^[\]]+)\])\s*$/);
    if (!parenMatch || parenMatch.index === undefined) break;
    const inner = (parenMatch[1] ?? parenMatch[2] ?? '').trim();
    const isRedundantTag =
      matchesSeriesOnly(inner) ||
      matchesSeriesAndNumber(inner) ||
      isMatchingBookNumberMarker(inner, targetNormNum, false) ||
      isTaglineOrIgnored(inner);
    if (!isRedundantTag) break;
    working = working.slice(0, parenMatch.index).trim();
  }

  // Pass B: Whole-title redundancy check
  if (isWholeRedundant(working)) return '';

  // Pass C: Smart-strip leading redundant "<series> [<book_number>]" prefix before a clear delimiter
  const leadSeriesMatch = working.match(leadingSeriesRe);
  if (leadSeriesMatch) {
    const afterSeries = working.slice(leadSeriesMatch[0].length);
    let stripped = false;

    // C1: "<series> <book_number> <delimiter> <distinct>"
    if (targetNormNum) {
      const numDelimRe =
        /^([\s,:\-–—#]*[^\s,:|–—]+(?:\s+[^\s,:|–—]+){0,2}?)\s*(?:[:|–—]|\s+-\s+|,\s+)\s*(.+)$/;
      const numDelimMatch = afterSeries.match(numDelimRe);
      if (numDelimMatch?.[1] && numDelimMatch[2]) {
        if (isMatchingBookNumberMarker(numDelimMatch[1], targetNormNum, false)) {
          const rest = numDelimMatch[2].trim();
          if (rest) {
            working = rest;
            stripped = true;
          }
        }
      }
    }

    // C2: "<series> <strong delimiter> <distinct>" (e.g. "Mistborn: The Final Empire")
    if (!stripped) {
      const strongDelimMatch = afterSeries.match(/^\s*(?:[:|–—]|\s+-\s+)\s*(.+)$/);
      if (strongDelimMatch?.[1]) {
        const rest = strongDelimMatch[1].trim();
        if (rest) {
          working = rest;
        }
      }
    }
  } else if (targetNormNum) {
    // C3: Leading labeled book number before strong delimiter (e.g. "Book 1: The Way of Kings")
    const leadNumMatch = working.match(/^([^:|–—-]+?)\s*(?:[:|–—]|\s+-\s+)\s*(.+)$/);
    if (
      leadNumMatch?.[1] &&
      leadNumMatch[2] &&
      isMatchingBookNumberMarker(leadNumMatch[1], targetNormNum, true)
    ) {
      const rest = leadNumMatch[2].trim();
      if (rest) {
        working = rest;
      }
    }
  }

  // Pass D: Smart-strip trailing delimited "<series> [<book_number>]", labeled "<book_number>", or generic tagline
  const trailDelimMatch = working.match(/^(.+?)\s*(?:[:|–—]|\s+-\s+|,\s+)\s*([^:|–—]+)$/);
  if (trailDelimMatch?.[1] && trailDelimMatch[2]) {
    const head = trailDelimMatch[1].trim();
    const tail = trailDelimMatch[2].trim();
    const isCommaSep = working.slice(trailDelimMatch[1].length).trimStart().startsWith(',');
    const isRedundantTail =
      (!isCommaSep && matchesSeriesOnly(tail)) ||
      matchesSeriesAndNumber(tail) ||
      isMatchingBookNumberMarker(tail, targetNormNum, true) ||
      (!isCommaSep && isTaglineOrIgnored(tail));
    if (head && isRedundantTail) {
      working = head;
    }
  }

  working = working.replace(/^[\s:\-–—|,]+|[\s:\-–—|,]+$/g, '').trim();
  if (isWholeRedundant(working)) return '';
  if ((working !== initial || Boolean(targetNormNum)) && isTaglineOrIgnored(working)) return '';

  return working;
}

/**
 * Extracts the largest integer part from a sequence value (e.g. "12.5" -> 12,
 * "98-100" -> 100, "#04" -> 4) for auto-padding width calculations.
 */
export function extractSequenceMaxInt(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const cleaned = stripSequencePrefix(raw);
  if (!cleaned) return null;

  const rangeMatch = cleaned.match(/^0*(\d+)(?:\.\d+)?\s*[-–—]\s*0*(\d+)(?:\.\d+)?$/);
  if (rangeMatch?.[1] && rangeMatch[2]) {
    const a = Number.parseInt(rangeMatch[1], 10);
    const b = Number.parseInt(rangeMatch[2], 10);
    if (Number.isFinite(a) && Number.isFinite(b)) {
      return Math.max(a, b);
    }
  }

  const singleMatch = cleaned.match(/^0*(\d+)(?:\.\d+)?$/);
  if (singleMatch?.[1]) {
    const n = Number.parseInt(singleMatch[1], 10);
    if (Number.isFinite(n)) return n;
  }

  return null;
}

export function computeBookNumberPadWidth(
  padding: BookNumberPadding,
  seriesMaxInt?: number | null
): number {
  if (padding === 'none') return 0;
  if (padding === '2') return 2;
  if (padding === '3') return 3;
  // auto: at least 2 digits, expanding to 3 for 100+, 4 for 1000+, etc.
  const maxVal =
    typeof seriesMaxInt === 'number' && Number.isFinite(seriesMaxInt) && seriesMaxInt > 0
      ? Math.floor(seriesMaxInt)
      : 0;
  return Math.min(6, Math.max(2, String(maxVal).length));
}

export function formatBookNumber(
  raw: string | null | undefined,
  padding: BookNumberPadding,
  seriesMaxInt?: number | null
): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';

  const cleaned = stripSequencePrefix(trimmed);
  if (!cleaned) return '';

  const width = computeBookNumberPadWidth(padding, seriesMaxInt);

  const padPart = (intDigits: string, fracDigits?: string): string => {
    const num = Number.parseInt(intDigits, 10);
    const normalizedInt = Number.isFinite(num) ? String(num) : intDigits;
    const paddedInt = width > 0 ? normalizedInt.padStart(width, '0') : normalizedInt;
    return fracDigits !== undefined ? `${paddedInt}.${fracDigits}` : paddedInt;
  };

  const rangeMatch = cleaned.match(/^0*(\d+)(?:\.(\d+))?\s*[-–—]\s*0*(\d+)(?:\.(\d+))?$/);
  if (rangeMatch?.[1] && rangeMatch[3]) {
    return `${padPart(rangeMatch[1], rangeMatch[2])}-${padPart(rangeMatch[3], rangeMatch[4])}`;
  }

  const singleMatch = cleaned.match(/^0*(\d+)(?:\.(\d+))?$/);
  if (singleMatch?.[1]) {
    return padPart(singleMatch[1], singleMatch[2]);
  }

  return trimmed;
}

export function formatAuthorSort(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return '';
  if (trimmed.includes(',')) return trimmed;

  const parts = trimmed.split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return trimmed;

  let suffix = '';
  let working = parts;
  if (parts.length >= 3 && AUTHOR_SUFFIX_REGEX.test(parts[parts.length - 1]!)) {
    suffix = ` ${parts[parts.length - 1]!}`;
    working = parts.slice(0, -1);
  }

  const last = working[working.length - 1]!;
  const rest = working.slice(0, -1).join(' ');
  return `${last}, ${rest}${suffix}`;
}

/**
 * Sanitizes an individual token value BEFORE inserting it into a template so
 * embedded slashes or colons in metadata (e.g. "AC/DC", "Dune: Messiah") never
 * create unintended subdirectories or illegal SMB/Windows characters.
 */
export function sanitizeTokenValue(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  return trimmed
    .replace(/[<>:"/\\|?*\x00-\x1f\x7f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function truncateSegment(value: string, maxLen: number): string {
  if (value.length <= maxLen) return value;
  let cut = value.slice(0, maxLen);
  const lastSpace = cut.lastIndexOf(' ');
  if (lastSpace >= Math.floor(maxLen * 0.6)) {
    cut = cut.slice(0, lastSpace);
  }
  return cut.replace(/[\s.-]+$/g, '').trim() || value.slice(0, maxLen).trim();
}

/**
 * Sanitizes a single rendered folder segment or filename stem for Windows, SMB,
 * macOS, and Linux compatibility. Also strips leading dots so scanner.ts never
 * ignores a book folder as a hidden dotfile.
 */
export function sanitizePathSegment(raw: string, maxLen = MAX_SEGMENT_LENGTH): string {
  let s = raw
    .replace(/[<>:"/\\|?*\x00-\x1f\x7f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Collapse repeated dash separators left over when unbracketed tokens are empty
  s = s.replace(/\s*-\s*(?:-\s*)+/g, ' - ');
  // Strip leading/trailing dangling dashes, whitespace, and leading/trailing dots
  s = s
    .replace(/^[\s.-]+/, '')
    .replace(/[\s.]+$/, '')
    .replace(/\s+-\s*$/, '')
    .trim();
  s = s.replace(/^[\s.]+/, '').replace(/[\s.]+$/, '');

  if (!s || s === '.' || s === '..') {
    return '';
  }

  if (WINDOWS_RESERVED_NAME_REGEX.test(s)) {
    const dotIdx = s.indexOf('.');
    s = dotIdx === -1 ? `${s}_` : `${s.slice(0, dotIdx)}_${s.slice(dotIdx)}`;
  }

  return truncateSegment(s, maxLen);
}

function evaluateNodes(
  nodes: TemplateNode[],
  values: Partial<Record<TemplateTokenName, string>>
): {
  text: string;
  hasDirectToken: boolean;
  allDirectTokensNonEmpty: boolean;
  renderedChildConditional: boolean;
} {
  let text = '';
  let hasDirectToken = false;
  let allDirectTokensNonEmpty = true;
  let renderedChildConditional = false;

  for (const node of nodes) {
    if (node.type === 'text') {
      text += node.value;
    } else if (node.type === 'token') {
      hasDirectToken = true;
      const val = values[node.name] ?? '';
      if (!val) {
        allDirectTokensNonEmpty = false;
      } else {
        text += val;
      }
    } else {
      const inner = evaluateNodes(node.children, values);
      const shouldInclude = inner.hasDirectToken
        ? inner.allDirectTokensNonEmpty
        : inner.renderedChildConditional;
      if (shouldInclude && inner.text.length > 0) {
        text += inner.text;
        renderedChildConditional = true;
      }
    }
  }

  return { text, hasDirectToken, allDirectTokensNonEmpty, renderedChildConditional };
}

function resolveBookYear(ctx: OrganizeBookTemplateContext): string {
  if (typeof ctx.publishedYear === 'number' && Number.isInteger(ctx.publishedYear)) {
    return String(ctx.publishedYear);
  }
  if (ctx.publishedDate) {
    const m = ctx.publishedDate.match(/\b(\d{4})\b/);
    if (m?.[1]) return m[1];
  }
  return '';
}

function buildBookTokenMap(
  config: LibraryOrganizationConfig,
  ctx: OrganizeBookTemplateContext
): { values: Partial<Record<TemplateTokenName, string>>; missingAuthor: boolean } {
  const rawPrimaryAuthor = ctx.author?.trim() || '';
  const rawBookAuthor = ctx.bookAuthor?.trim() || rawPrimaryAuthor;
  const rawAuthorsList = (ctx.authors ?? []).map((a) => a.trim()).filter(Boolean);
  const missingAuthor = !rawPrimaryAuthor && rawAuthorsList.length === 0;

  const effectiveAuthor = rawPrimaryAuthor || rawAuthorsList[0] || 'Unknown Author';
  const effectiveBookAuthor = rawBookAuthor || rawAuthorsList[0] || 'Unknown Author';
  const effectiveAuthors =
    rawAuthorsList.length > 0 ? rawAuthorsList.join(', ') : effectiveBookAuthor;

  const rawNarratorsList = (ctx.narrators ?? []).map((n) => n.trim()).filter(Boolean);
  const primaryNarrator = ctx.narrator?.trim() || rawNarratorsList[0] || '';
  const allNarrators = rawNarratorsList.length > 0 ? rawNarratorsList.join(', ') : primaryNarrator;

  const paddedBookNumber = formatBookNumber(
    ctx.seriesIndex,
    config.bookNumberPadding,
    ctx.seriesMaxInt
  );
  const rawBookNumber = formatBookNumber(ctx.seriesIndex, 'none');

  const values: Partial<Record<TemplateTokenName, string>> = {
    author: sanitizeTokenValue(effectiveAuthor),
    book_author: sanitizeTokenValue(effectiveBookAuthor),
    authors: sanitizeTokenValue(effectiveAuthors),
    author_sort: sanitizeTokenValue(formatAuthorSort(effectiveAuthor)),
    series: sanitizeTokenValue(ctx.series ?? ''),
    book_number: sanitizeTokenValue(paddedBookNumber),
    book_number_raw: sanitizeTokenValue(rawBookNumber),
    title: sanitizeTokenValue(ctx.title || 'Untitled'),
    distinct_title: sanitizeTokenValue(
      resolveDistinctTitle(
        ctx.title || 'Untitled',
        ctx.series,
        ctx.seriesIndex,
        config.distinctTitleFilters
      )
    ),
    subtitle: sanitizeTokenValue(ctx.subtitle ?? ''),
    year: sanitizeTokenValue(resolveBookYear(ctx)),
    narrator: sanitizeTokenValue(primaryNarrator),
    narrators: sanitizeTokenValue(allNarrators),
    asin: sanitizeTokenValue(ctx.asin ?? ''),
    publisher: sanitizeTokenValue(ctx.publisher ?? ''),
    library: sanitizeTokenValue(ctx.libraryName ?? ''),
  };

  return { values, missingAuthor };
}

export interface RenderedFolderResult {
  relativePath: string;
  folderName: string;
  warnings: string[];
}

export function renderBookFolderPath(
  config: LibraryOrganizationConfig,
  ctx: OrganizeBookTemplateContext
): RenderedFolderResult {
  const hasSeries = Boolean(ctx.series && ctx.series.trim().length > 0);
  const template = hasSeries ? config.seriesFolderTemplate : config.standaloneFolderTemplate;
  const { values, missingAuthor } = buildBookTokenMap(config, ctx);
  const warnings: string[] = [];

  if (missingAuthor) {
    warnings.push('Missing author metadata — using "Unknown Author"');
  }

  const rawSegments = template.trim().split('/');
  const renderedSegments: string[] = [];

  for (let i = 0; i < rawSegments.length; i++) {
    const rawSeg = rawSegments[i]!;
    const parsed = parseTemplateAst(rawSeg);
    if (parsed.error !== null) {
      return { relativePath: '', folderName: '', warnings: [parsed.error] };
    }
    const evaluated = evaluateNodes(parsed.nodes, values).text;
    const cleaned = sanitizePathSegment(evaluated, MAX_SEGMENT_LENGTH);
    if (cleaned) {
      renderedSegments.push(cleaned);
    } else if (i === rawSegments.length - 1 && renderedSegments.length > 0) {
      // If a conditional leaf folder segment (e.g. "[{series} {book_number}]") collapses
      // because book_number is missing, fall back to the book title so the book still gets
      // its own leaf folder instead of colliding with its parent series directory.
      const fallbackLeaf = sanitizePathSegment(values.title || 'Untitled', MAX_SEGMENT_LENGTH);
      if (fallbackLeaf) {
        renderedSegments.push(fallbackLeaf);
        warnings.push('Missing book number — using book title for folder name');
      }
    }
  }

  const relativePath = renderedSegments.join('/');
  const folderName = renderedSegments[renderedSegments.length - 1] ?? '';

  return {
    relativePath,
    folderName,
    warnings,
  };
}

export interface RenderedTrackFilenameResult {
  filename: string;
  warnings: string[];
}

export function renderTrackFilename(
  config: LibraryOrganizationConfig,
  ctx: OrganizeBookTemplateContext,
  track: OrganizeTrackTemplateContext
): RenderedTrackFilenameResult {
  const origExt = extname(track.originalFilename);
  const ext = origExt || '';
  const isMultiFile = track.totalTracks > 1;
  const template = isMultiFile ? config.multiFileTemplate : config.singleFileTemplate;

  const { values } = buildBookTokenMap(config, ctx);
  const trackPadWidth = Math.max(2, String(Math.max(1, track.totalTracks)).length);
  const trackNumStr = String(track.trackIndex + 1).padStart(trackPadWidth, '0');
  const discNumStr =
    typeof track.discNumber === 'number' &&
    Number.isFinite(track.discNumber) &&
    track.discNumber > 0
      ? String(Math.trunc(track.discNumber)).padStart(2, '0')
      : '';

  const trackValues: Partial<Record<TemplateTokenName, string>> = {
    ...values,
    parent_folder: sanitizeTokenValue(track.folderName),
    track_number: trackNumStr,
    track_title: sanitizeTokenValue(track.trackTitle?.trim() || ctx.title || 'Untitled'),
    disc_number: discNumStr,
  };

  const parsed = parseTemplateAst(template.trim());
  if (parsed.error !== null) {
    return { filename: track.originalFilename, warnings: [parsed.error] };
  }

  const maxStemLen = Math.max(24, MAX_SEGMENT_LENGTH - ext.length);
  const rawEvaluated = evaluateNodes(parsed.nodes, trackValues).text;

  // Sanitize without truncating first so multi-file truncation can preserve the trailing track number suffix.
  const fullCleanStem = sanitizePathSegment(rawEvaluated, 4096);
  let stem: string;
  if (isMultiFile && fullCleanStem.length > maxStemLen) {
    const lastNumIdx = fullCleanStem.lastIndexOf(trackNumStr);
    if (lastNumIdx !== -1 && lastNumIdx + trackNumStr.length > maxStemLen) {
      const beforeNum = fullCleanStem.slice(0, lastNumIdx);
      const labelMatch = beforeNum.match(
        /(\s*[-–_.]\s*(?:(?:part|pt\.?|track|trk|cd|disc)\s*)?|\s+(?:part|pt\.?|track|trk|cd|disc)\s*)$/i
      );
      const suffixStart = labelMatch ? lastNumIdx - labelMatch[0].length : lastNumIdx;
      const rawSuffix = fullCleanStem.slice(suffixStart);
      const suffix =
        rawSuffix.length <= 40
          ? rawSuffix
          : fullCleanStem.slice(lastNumIdx, lastNumIdx + trackNumStr.length);
      const sepPrefix = suffix.startsWith(' ') || suffix.startsWith('-') ? '' : ' - ';
      const prefixBudget = Math.max(8, maxStemLen - sepPrefix.length - suffix.length);
      const prefix = truncateSegment(fullCleanStem.slice(0, suffixStart), prefixBudget);
      stem = sanitizePathSegment(`${prefix}${sepPrefix}${suffix}`, maxStemLen);
    } else {
      stem = truncateSegment(fullCleanStem, maxStemLen);
    }
  } else {
    stem = truncateSegment(fullCleanStem, maxStemLen);
  }

  if (!stem) {
    const fallbackBase = sanitizePathSegment(
      track.folderName || ctx.title || 'Audiobook',
      maxStemLen
    );
    stem = isMultiFile
      ? `${fallbackBase || 'Track'} - ${trackNumStr}`
      : fallbackBase || 'Audiobook';
  }

  return {
    filename: `${stem}${ext}`,
    warnings: [],
  };
}

export type ManualFolderPathValidationResult =
  | { normalizedPath: string; folderName: string; error: null }
  | { normalizedPath: null; folderName: null; error: string };

/**
 * Validates and normalizes an admin-supplied manual target folder path relative
 * to a library root directory. Enforces cross-platform safety (Windows/SMB/macOS/Linux)
 * and scanner compatibility (no dotfiles, @eaDir, audio extensions, or disc subfolders).
 */
export function validateAndNormalizeManualFolderPath(
  raw: string
): ManualFolderPathValidationResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { normalizedPath: null, folderName: null, error: 'Folder path cannot be empty' };
  }
  if (trimmed.length > MAX_MANUAL_PATH_LENGTH) {
    return {
      normalizedPath: null,
      folderName: null,
      error: `Folder path is too long (maximum ${MAX_MANUAL_PATH_LENGTH} characters)`,
    };
  }

  const slashNormalized = trimmed.replace(/\\/g, '/');
  if (slashNormalized.startsWith('/')) {
    return {
      normalizedPath: null,
      folderName: null,
      error: 'Folder path must be relative to the library root (cannot start with "/")',
    };
  }

  const withoutTrailing = slashNormalized.replace(/\/+$/, '');
  if (!withoutTrailing) {
    return { normalizedPath: null, folderName: null, error: 'Folder path cannot be empty' };
  }

  const rawSegments = withoutTrailing.split('/');
  const cleanedSegments: string[] = [];

  for (const rawSeg of rawSegments) {
    const seg = rawSeg.trim();
    if (!seg) {
      return {
        normalizedPath: null,
        folderName: null,
        error: 'Folder path cannot contain empty path segments ("//")',
      };
    }
    if (seg === '.' || seg === '..') {
      return {
        normalizedPath: null,
        folderName: null,
        error: 'Folder path cannot contain "." or ".." segments',
      };
    }
    if (seg.startsWith('.')) {
      return {
        normalizedPath: null,
        folderName: null,
        error: 'Folder names cannot start with "." (hidden folders are ignored by scanner)',
      };
    }
    if (seg.endsWith('.')) {
      return {
        normalizedPath: null,
        folderName: null,
        error: 'Folder names cannot end with "."',
      };
    }
    if (seg.toLowerCase() === '@eadir') {
      return {
        normalizedPath: null,
        folderName: null,
        error: 'Folder name "@eaDir" is ignored by the library scanner',
      };
    }
    if (ILLEGAL_PATH_CHARS_REGEX.test(seg)) {
      return {
        normalizedPath: null,
        folderName: null,
        error: 'Folder path contains illegal characters (< > : " | ? *)',
      };
    }
    if (WINDOWS_RESERVED_NAME_REGEX.test(seg)) {
      return {
        normalizedPath: null,
        folderName: null,
        error: `Folder name "${seg}" is reserved on Windows`,
      };
    }
    if (seg.length > MAX_SEGMENT_LENGTH) {
      return {
        normalizedPath: null,
        folderName: null,
        error: `Folder name "${seg.slice(0, 32)}…" exceeds ${MAX_SEGMENT_LENGTH} characters`,
      };
    }
    cleanedSegments.push(seg);
  }

  const normalizedPath = cleanedSegments.join('/');
  const folderName = cleanedSegments[cleanedSegments.length - 1]!;

  if (isStandaloneAudioRelativePath(normalizedPath)) {
    return {
      normalizedPath: null,
      folderName: null,
      error: 'Folder path cannot end with an audio file extension (.mp3, .m4b, .m4a, etc.)',
    };
  }

  if (cleanedSegments.length > 1 && DISC_FOLDER_REGEX.test(folderName)) {
    return {
      normalizedPath: null,
      folderName: null,
      error: `Leaf folder name "${folderName}" looks like a disc subfolder and would merge into its parent folder on scan`,
    };
  }

  return { normalizedPath, folderName, error: null };
}

export type ManualTrackFilenameValidationResult =
  | { filename: string; error: null }
  | { filename: null; error: string };

/**
 * Validates and normalizes an admin-supplied manual audio track filename.
 * Requires keeping the track's original file extension so container/MIME detection stays intact.
 */
export function validateAndNormalizeManualTrackFilename(
  raw: string,
  originalFilename: string
): ManualTrackFilenameValidationResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { filename: null, error: 'Audio filename cannot be empty' };
  }
  if (trimmed.includes('/') || trimmed.includes('\\')) {
    return {
      filename: null,
      error: 'Audio filename cannot contain path separators ("/" or "\\")',
    };
  }
  if (trimmed === '.' || trimmed === '..') {
    return { filename: null, error: 'Audio filename cannot be "." or ".."' };
  }
  if (trimmed.startsWith('.')) {
    return { filename: null, error: 'Audio filename cannot start with "."' };
  }
  if (ILLEGAL_PATH_CHARS_REGEX.test(trimmed)) {
    return {
      filename: null,
      error: 'Audio filename contains illegal characters (< > : " | ? *)',
    };
  }

  const origExt = extname(originalFilename);
  if (origExt) {
    if (!trimmed.toLowerCase().endsWith(origExt.toLowerCase())) {
      return {
        filename: null,
        error: `Audio filename must keep the original "${origExt}" extension`,
      };
    }
    const stem = trimmed.slice(0, trimmed.length - origExt.length).trim();
    if (!stem) {
      return { filename: null, error: 'Audio filename stem cannot be empty' };
    }
    if (stem.startsWith('.')) {
      return { filename: null, error: 'Audio filename cannot start with "."' };
    }
    if (stem.endsWith('.')) {
      return { filename: null, error: 'Audio filename stem cannot end with "."' };
    }
    if (WINDOWS_RESERVED_NAME_REGEX.test(stem) || WINDOWS_RESERVED_NAME_REGEX.test(trimmed)) {
      return { filename: null, error: `Audio filename "${stem}" is reserved on Windows` };
    }
    const normalized = `${stem}${origExt}`;
    if (normalized.length > MAX_SEGMENT_LENGTH) {
      return {
        filename: null,
        error: `Audio filename exceeds ${MAX_SEGMENT_LENGTH} characters`,
      };
    }
    return { filename: normalized, error: null };
  }

  if (trimmed.endsWith('.')) {
    return { filename: null, error: 'Audio filename cannot end with "."' };
  }
  if (WINDOWS_RESERVED_NAME_REGEX.test(trimmed)) {
    return { filename: null, error: `Audio filename "${trimmed}" is reserved on Windows` };
  }
  if (trimmed.length > MAX_SEGMENT_LENGTH) {
    return {
      filename: null,
      error: `Audio filename exceeds ${MAX_SEGMENT_LENGTH} characters`,
    };
  }
  return { filename: trimmed, error: null };
}
