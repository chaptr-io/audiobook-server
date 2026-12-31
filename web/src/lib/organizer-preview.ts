import type { BookNumberPadding, LibraryOrganizationConfig } from '../types/api';
import { isEbookFilename } from './ebook-formats';

export const DEFAULT_ORGANIZATION_CONFIG: LibraryOrganizationConfig = {
  seriesFolderTemplate:
    '{author}/{series}[ ({edition})]/[{series} {book_number}][ - {distinct_title}]',
  standaloneFolderTemplate: '{author}/{title}[ ({edition})]',
  renameAudioFiles: true,
  singleFileTemplate: '[{series} {book_number}][ - {distinct_title}][ ({edition})]',
  multiFileTemplate:
    '[{series} {book_number}][ - {distinct_title}][ ({edition})] - Part {track_number}',
  bookNumberPadding: 'auto',
  groupMultiAuthorSeries: true,
  cleanEmptyFolders: true,
  useCustomEbookSchema: false,
  ebookSeriesFolderTemplate:
    '{author}/{series}[ ({edition})]/[{series} {book_number}][ - {distinct_title}]',
  ebookStandaloneFolderTemplate: '{author}/{title}[ ({edition})]',
  renameEbookFiles: true,
  ebookFileTemplate: '[{series} {book_number}][ - {distinct_title}][ ({edition})]',
};

export interface OrganizationPreset {
  id: string;
  label: string;
  description: string;
  seriesFolderTemplate: string;
  standaloneFolderTemplate: string;
  singleFileTemplate: string;
  multiFileTemplate: string;
}

export const ORGANIZATION_PRESETS: readonly OrganizationPreset[] = [
  {
    id: 'series_smart_title',
    label: 'Series + Smart Title (Default)',
    description: 'Author / Series / Series 01 - Title (omits redundant title)',
    seriesFolderTemplate:
      '{author}/{series}[ ({edition})]/[{series} {book_number}][ - {distinct_title}]',
    standaloneFolderTemplate: '{author}/{title}[ ({edition})]',
    singleFileTemplate: '[{series} {book_number}][ - {distinct_title}][ ({edition})]',
    multiFileTemplate:
      '[{series} {book_number}][ - {distinct_title}][ ({edition})] - Part {track_number}',
  },
  {
    id: 'series_number_only',
    label: 'Series Number',
    description: 'Author / Series / Series 01',
    seriesFolderTemplate: '{author}/{series}[ ({edition})]/[{series} {book_number}]',
    standaloneFolderTemplate: '{author}/{title}[ ({edition})]',
    singleFileTemplate: '[{series} {book_number}][ ({edition})]',
    multiFileTemplate: '[{series} {book_number}][ ({edition})] - Part {track_number}',
  },
  {
    id: 'series_title',
    label: 'Series + Title',
    description: 'Author / Series / Series 01 - Title',
    seriesFolderTemplate: '{author}/{series}[ ({edition})]/[{series} {book_number} - ]{title}',
    standaloneFolderTemplate: '{author}/{title}[ ({edition})]',
    singleFileTemplate: '[{series} {book_number} - ]{title}[ ({edition})]',
    multiFileTemplate: '[{series} {book_number} - ]{title}[ ({edition})] - Part {track_number}',
  },
  {
    id: 'abs_classic',
    label: 'Number - Title',
    description: 'Author / Series / 01 - Title',
    seriesFolderTemplate: '{author}/{series}[ ({edition})]/[{book_number} - ]{title}',
    standaloneFolderTemplate: '{author}/{title}[ ({edition})]',
    singleFileTemplate: '[{book_number} - ]{title}[ ({edition})]',
    multiFileTemplate: '[{book_number} - ]{title}[ ({edition})] - Part {track_number}',
  },
  {
    id: 'author_year_title',
    label: 'With Year',
    description: 'Author / Series / 01 - 2006 - Title',
    seriesFolderTemplate: '{author}/{series}[ ({edition})]/[{book_number} - ][{year} - ]{title}',
    standaloneFolderTemplate: '{author}/[{year} - ]{title}[ ({edition})]',
    singleFileTemplate: '[{book_number} - ][{year} - ]{title}[ ({edition})]',
    multiFileTemplate: '[{book_number} - ][{year} - ]{title}[ ({edition})] - Part {track_number}',
  },
  {
    id: 'flat_author',
    label: 'Flat by Author',
    description: 'Author / Series 01 - Title',
    seriesFolderTemplate: '{author}/[{series} {book_number} - ]{title}[ ({edition})]',
    standaloneFolderTemplate: '{author}/{title}[ ({edition})]',
    singleFileTemplate: '[{series} {book_number} - ]{title}[ ({edition})]',
    multiFileTemplate: '[{series} {book_number} - ]{title}[ ({edition})] - Part {track_number}',
  },
];

export const SERIES_FOLDER_TOKENS = [
  '{author}',
  '{series}',
  '{book_number}',
  '{title}',
  '{distinct_title}',
  '{subtitle}',
  '{year}',
  '{narrator}',
  '{edition}',
  '{asin}',
  '{isbn}',
  '{book_author}',
  '{authors}',
  '{author_sort}',
] as const;

export const STANDALONE_FOLDER_TOKENS = [
  '{author}',
  '{title}',
  '{subtitle}',
  '{year}',
  '{narrator}',
  '{edition}',
  '{asin}',
  '{isbn}',
  '{authors}',
  '{author_sort}',
] as const;

export const SINGLE_FILE_TOKENS = [
  '{parent_folder}',
  '{title}',
  '{distinct_title}',
  '{series}',
  '{book_number}',
  '{author}',
  '{year}',
  '{narrator}',
  '{edition}',
  '{asin}',
  '{isbn}',
] as const;

export const MULTI_FILE_TOKENS = [
  '{parent_folder}',
  '{track_number}',
  '{disc_number}',
  '{track_title}',
  '{title}',
  '{series}',
  '{book_number}',
  '{author}',
  '{edition}',
] as const;

type TemplateKind = 'folder' | 'single_file' | 'multi_file';

const FOLDER_TOKENS = new Set([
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
  'edition',
  'asin',
  'isbn',
  'publisher',
  'library',
]);
const FILE_ONLY_TOKENS = new Set(['parent_folder']);
const TRACK_ONLY_TOKENS = new Set(['track_number', 'track_title', 'disc_number']);

const TOKEN_ALIASES: Record<string, string> = {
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

const WINDOWS_RESERVED_REGEX = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?$/i;
const DISC_FOLDER_REGEX = /^(?:cd|disc|disk|part)\s*\d+$/i;
const ILLEGAL_PATH_CHARS_REGEX = /[<>:"|?*\x00-\x1f\x7f]/;
const STANDALONE_AUDIO_EXTS = new Set([
  '.mp3',
  '.m4b',
  '.m4a',
  '.mp4',
  '.flac',
  '.ogg',
  '.opus',
  '.aac',
  '.wav',
  '.wma',
]);
const MAX_SEGMENT_LENGTH = 180;
const MAX_MANUAL_PATH_LENGTH = 500;

type AstNode =
  | { type: 'text'; value: string }
  | { type: 'token'; name: string }
  | { type: 'conditional'; children: AstNode[] };

function resolveToken(raw: string): string | null {
  const norm = raw.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!norm) return null;
  const canonical = TOKEN_ALIASES[norm] ?? norm;
  if (
    FOLDER_TOKENS.has(canonical) ||
    FILE_ONLY_TOKENS.has(canonical) ||
    TRACK_ONLY_TOKENS.has(canonical)
  ) {
    return canonical;
  }
  return null;
}

function parseAst(
  input: string
):
  | { nodes: AstNode[]; tokens: Set<string>; error: null }
  | { nodes: null; tokens: null; error: string } {
  const tokens = new Set<string>();
  let pos = 0;

  function walk(stopAtClose: boolean): { nodes: AstNode[]; error: string | null } {
    const nodes: AstNode[] = [];
    let buf = '';
    const flush = () => {
      if (buf) {
        nodes.push({ type: 'text', value: buf });
        buf = '';
      }
    };

    while (pos < input.length) {
      const ch = input[pos]!;
      if (ch === '\\' && pos + 1 < input.length) {
        const next = input[pos + 1]!;
        if (next === '[' || next === ']' || next === '{' || next === '}') {
          buf += next;
          pos += 2;
          continue;
        }
      }
      if (ch === ']') {
        if (!stopAtClose) {
          return { nodes: [], error: 'Unexpected "]" without a matching "["' };
        }
        flush();
        pos++;
        return { nodes, error: null };
      }
      if (ch === '[') {
        flush();
        pos++;
        const inner = walk(true);
        if (inner.error) return inner;
        nodes.push({ type: 'conditional', children: inner.nodes });
        continue;
      }
      if (ch === '}') {
        return { nodes: [], error: 'Unexpected "}" without a matching "{"' };
      }
      if (ch === '{') {
        flush();
        const end = input.indexOf('}', pos + 1);
        if (end === -1) return { nodes: [], error: 'Unclosed token brace "{"' };
        const rawInner = input.slice(pos + 1, end);
        if (rawInner.includes('{') || rawInner.includes('[') || rawInner.includes(']')) {
          return { nodes: [], error: `Invalid nested syntax in "{${rawInner}}"` };
        }
        const trimmed = rawInner.trim();
        if (!trimmed) return { nodes: [], error: 'Empty token "{}" is not allowed' };
        const resolved = resolveToken(trimmed);
        if (!resolved) return { nodes: [], error: `Unknown token "{${trimmed}}"` };
        tokens.add(resolved);
        nodes.push({ type: 'token', name: resolved });
        pos = end + 1;
        continue;
      }
      buf += ch;
      pos++;
    }

    if (stopAtClose) return { nodes: [], error: 'Unclosed conditional bracket "["' };
    flush();
    return { nodes, error: null };
  }

  const res = walk(false);
  if (res.error) return { nodes: null, tokens: null, error: res.error };
  return { nodes: res.nodes, tokens, error: null };
}

export function validateTemplateClient(template: string, kind: TemplateKind): string | null {
  const trimmed = template.trim();
  if (!trimmed) return 'Template cannot be empty';
  if (trimmed.length > 500) return 'Template is too long (max 500 characters)';

  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed[i] === '\\') {
      const next = trimmed[i + 1];
      if (next === '[' || next === ']' || next === '{' || next === '}') {
        i++;
        continue;
      }
      return 'Use "/" instead of "\\" for folder separators';
    }
  }

  if (kind === 'folder') {
    if (trimmed.startsWith('/') || trimmed.endsWith('/')) {
      return 'Folder template cannot start or end with "/"';
    }
    const segs = trimmed.split('/');
    if (segs.some((s) => s.trim() === '')) return 'Folder template cannot contain "//"';
    if (segs.some((s) => s.trim() === '.' || s.trim() === '..')) {
      return 'Folder template cannot contain "." or ".."';
    }
  } else {
    if (trimmed.includes('/')) return 'File name template cannot contain "/"';
    if (trimmed === '.' || trimmed === '..') return 'Invalid file name template';
  }

  const parsed = parseAst(trimmed);
  if (parsed.error !== null) return parsed.error;

  for (const token of parsed.tokens) {
    if (kind === 'folder' && FILE_ONLY_TOKENS.has(token)) {
      return `"{${token}}" can only be used in audio file name templates`;
    }
    if (kind !== 'multi_file' && TRACK_ONLY_TOKENS.has(token)) {
      return `"{${token}}" can only be used in multi-file track templates`;
    }
  }

  if (kind === 'multi_file' && !parsed.tokens.has('track_number')) {
    return 'Multi-file template must include "{track_number}"';
  }

  return null;
}

export function validateOrganizationConfigClient(config: LibraryOrganizationConfig): string | null {
  const sErr = validateTemplateClient(config.seriesFolderTemplate, 'folder');
  if (sErr) return `Series folder: ${sErr}`;
  const stErr = validateTemplateClient(config.standaloneFolderTemplate, 'folder');
  if (stErr) return `Standalone folder: ${stErr}`;
  const fErr = validateTemplateClient(config.singleFileTemplate, 'single_file');
  if (fErr) return `Single-file name: ${fErr}`;
  const mErr = validateTemplateClient(config.multiFileTemplate, 'multi_file');
  if (mErr) return `Multi-file track: ${mErr}`;
  if (config.useCustomEbookSchema) {
    const ebSeriesErr = validateTemplateClient(
      config.ebookSeriesFolderTemplate ?? config.seriesFolderTemplate,
      'folder'
    );
    if (ebSeriesErr) return `Ebook series folder: ${ebSeriesErr}`;
    const ebStandaloneErr = validateTemplateClient(
      config.ebookStandaloneFolderTemplate ?? config.standaloneFolderTemplate,
      'folder'
    );
    if (ebStandaloneErr) return `Ebook standalone folder: ${ebStandaloneErr}`;
    const ebFileErr = validateTemplateClient(
      config.ebookFileTemplate ?? config.singleFileTemplate,
      'single_file'
    );
    if (ebFileErr) return `Ebook file name: ${ebFileErr}`;
  }
  return null;
}

export function detectMatchingPresetId(config: LibraryOrganizationConfig): string {
  const match = ORGANIZATION_PRESETS.find(
    (p) =>
      p.seriesFolderTemplate === config.seriesFolderTemplate.trim() &&
      p.standaloneFolderTemplate === config.standaloneFolderTemplate.trim() &&
      p.singleFileTemplate === config.singleFileTemplate.trim() &&
      p.multiFileTemplate === config.multiFileTemplate.trim()
  );
  return match?.id ?? 'custom';
}

export function isCustomOrganizationConfig(config: LibraryOrganizationConfig): boolean {
  return (
    config.seriesFolderTemplate !== DEFAULT_ORGANIZATION_CONFIG.seriesFolderTemplate ||
    config.standaloneFolderTemplate !== DEFAULT_ORGANIZATION_CONFIG.standaloneFolderTemplate ||
    config.renameAudioFiles !== DEFAULT_ORGANIZATION_CONFIG.renameAudioFiles ||
    config.singleFileTemplate !== DEFAULT_ORGANIZATION_CONFIG.singleFileTemplate ||
    config.multiFileTemplate !== DEFAULT_ORGANIZATION_CONFIG.multiFileTemplate ||
    config.bookNumberPadding !== DEFAULT_ORGANIZATION_CONFIG.bookNumberPadding ||
    config.groupMultiAuthorSeries !== DEFAULT_ORGANIZATION_CONFIG.groupMultiAuthorSeries ||
    config.cleanEmptyFolders !== DEFAULT_ORGANIZATION_CONFIG.cleanEmptyFolders ||
    Boolean(config.useCustomEbookSchema) !==
      Boolean(DEFAULT_ORGANIZATION_CONFIG.useCustomEbookSchema) ||
    (config.renameEbookFiles ?? true) !== (DEFAULT_ORGANIZATION_CONFIG.renameEbookFiles ?? true)
  );
}

function sanitizeVal(raw: string): string {
  return raw
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f\x7f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function sanitizeSegment(raw: string): string {
  let s = raw
    .replace(/[<>:"/\\|?*\x00-\x1f\x7f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  s = s.replace(/\s*-\s*(?:-\s*)+/g, ' - ');
  s = s
    .replace(/^[\s.-]+/, '')
    .replace(/[\s.]+$/, '')
    .replace(/\s+-\s*$/, '')
    .trim();
  s = s.replace(/^[\s.]+/, '').replace(/[\s.]+$/, '');
  if (!s || s === '.' || s === '..') return '';
  if (WINDOWS_RESERVED_REGEX.test(s)) s = `${s}_`;
  return s.slice(0, MAX_SEGMENT_LENGTH).trim();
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

function isGenericTagline(raw: string): boolean {
  const cleaned = raw
    .trim()
    .replace(/^[\s,:\-–—|.]+|[\s,:\-–—|.!]+$/g, '')
    .replace(/\s+/g, ' ')
    .toLowerCase();
  if (!cleaned) return false;
  if (STANDALONE_GENERIC_TAGLINES.has(cleaned)) return true;

  const articleMatch = cleaned.match(/^(?:a|an)\s+(.+)$/);
  if (!articleMatch?.[1]) return false;

  const tokens = articleMatch[1]
    .split(/[\s\-–—/&]+/)
    .map((t) => t.replace(/^['’]+|['’]+$/g, ''))
    .filter(Boolean);
  if (tokens.length === 0 || tokens.length > 6) return false;

  const last = tokens[tokens.length - 1]!;
  if (!GENERIC_TAGLINE_NOUNS.has(last)) return false;

  return tokens.every((t) => GENERIC_TAGLINE_WORDS.has(t));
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

  if (
    coreWords.length >= 2 &&
    OPTIONAL_TRAILING_SERIES_WORDS.has(coreWords[coreWords.length - 1]!.toLowerCase())
  ) {
    coreWords = coreWords.slice(0, -1);
  }
  const trailingOpt = `(?:${sep}(?:${Array.from(OPTIONAL_TRAILING_SERIES_WORDS).join('|')}))?`;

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

export function resolveDistinctTitleClient(
  rawTitle: string,
  rawSeries?: string | null,
  rawBookNumber?: string | null
): string {
  const initial = rawTitle.trim();
  if (!initial) return '';
  if (!rawSeries?.trim()) return initial;

  const seriesSource = buildSeriesRegexSource(rawSeries);
  if (!seriesSource) return initial;

  const isTaglineOrIgnored = (s: string) => isGenericTagline(s);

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

  if (isWholeRedundant(working)) return '';

  const leadSeriesMatch = working.match(leadingSeriesRe);
  if (leadSeriesMatch) {
    const afterSeries = working.slice(leadSeriesMatch[0].length);
    let stripped = false;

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

function formatNum(raw: string | null, padding: BookNumberPadding, maxInt = 10): string {
  if (!raw) return '';
  const width =
    padding === 'none'
      ? 0
      : padding === '2'
        ? 2
        : padding === '3'
          ? 3
          : Math.max(2, String(maxInt).length);
  const padPart = (i: string, f?: string) => {
    const norm = String(Number.parseInt(i, 10));
    const p = width > 0 ? norm.padStart(width, '0') : norm;
    return f !== undefined ? `${p}.${f}` : p;
  };
  const range = raw.match(/^0*(\d+)(?:\.(\d+))?\s*[-–—]\s*0*(\d+)(?:\.(\d+))?$/);
  if (range?.[1] && range[3])
    return `${padPart(range[1], range[2])}-${padPart(range[3], range[4])}`;
  const single = raw.match(/^0*(\d+)(?:\.(\d+))?$/);
  if (single?.[1]) return padPart(single[1], single[2]);
  return raw;
}

function evalAst(
  nodes: AstNode[],
  values: Record<string, string>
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
  for (const n of nodes) {
    if (n.type === 'text') {
      text += n.value;
    } else if (n.type === 'token') {
      hasDirectToken = true;
      const v = values[n.name] ?? '';
      if (!v) allDirectTokensNonEmpty = false;
      else text += v;
    } else {
      const inner = evalAst(n.children, values);
      const keep = inner.hasDirectToken
        ? inner.allDirectTokensNonEmpty
        : inner.renderedChildConditional;
      if (keep && inner.text.length > 0) {
        text += inner.text;
        renderedChildConditional = true;
      }
    }
  }
  return { text, hasDirectToken, allDirectTokensNonEmpty, renderedChildConditional };
}

function renderFolder(
  template: string,
  values: Record<string, string>
): { path: string; folderName: string } {
  const rawSegs = template.trim().split('/');
  const segs: string[] = [];
  for (let i = 0; i < rawSegs.length; i++) {
    const rawSeg = rawSegs[i]!;
    const parsed = parseAst(rawSeg);
    if (parsed.error !== null) return { path: '(invalid template)', folderName: '' };
    const clean = sanitizeSegment(evalAst(parsed.nodes, values).text);
    if (clean) {
      segs.push(clean);
    } else if (i === rawSegs.length - 1 && segs.length > 0) {
      const fallbackLeaf = sanitizeSegment(values.title || 'Untitled');
      if (fallbackLeaf) segs.push(fallbackLeaf);
    }
  }
  return {
    path: segs.join('/'),
    folderName: segs[segs.length - 1] ?? '',
  };
}

function renderFile(template: string, values: Record<string, string>, ext: string): string {
  const parsed = parseAst(template.trim());
  if (parsed.error !== null) return `(invalid template)${ext}`;
  const stem = sanitizeSegment(evalAst(parsed.nodes, values).text) || 'Audiobook';
  return `${stem}${ext}`;
}

export interface OrganizationExamplePreview {
  label: string;
  folderPath: string;
  sampleFiles: string[];
}

export function buildOrganizationExamples(
  config: LibraryOrganizationConfig,
  libraryName = 'Audiobooks'
): OrganizationExamplePreview[] {
  const makeValues = (opts: {
    author: string;
    authorSort: string;
    series: string;
    seq: string | null;
    title: string;
    subtitle: string;
    year: string;
    narrator: string;
    asin: string;
    publisher: string;
    dramatized?: boolean;
  }): Record<string, string> => ({
    author: sanitizeVal(opts.author),
    book_author: sanitizeVal(opts.author),
    authors: sanitizeVal(opts.author),
    author_sort: sanitizeVal(opts.authorSort),
    series: sanitizeVal(opts.series),
    book_number: sanitizeVal(formatNum(opts.seq, config.bookNumberPadding, 10)),
    book_number_raw: sanitizeVal(formatNum(opts.seq, 'none', 10)),
    title: sanitizeVal(opts.title),
    distinct_title: sanitizeVal(resolveDistinctTitleClient(opts.title, opts.series, opts.seq)),
    subtitle: sanitizeVal(opts.subtitle),
    year: opts.year,
    narrator: sanitizeVal(opts.narrator),
    narrators: sanitizeVal(opts.narrator),
    asin: opts.asin,
    publisher: sanitizeVal(opts.publisher),
    library: sanitizeVal(libraryName),
    edition: sanitizeVal(opts.dramatized ? 'Dramatized' : ''),
  });

  const book1Vals = makeValues({
    author: 'Brandon Sanderson',
    authorSort: 'Sanderson, Brandon',
    series: 'Mistborn',
    seq: '1',
    title: 'The Final Empire',
    subtitle: 'Mistborn, Book 1',
    year: '2006',
    narrator: 'Michael Kramer',
    asin: 'B002V0QCYU',
    publisher: 'Macmillan Audio',
  });
  const book1Folder = renderFolder(config.seriesFolderTemplate, book1Vals);

  const novellaVals = makeValues({
    author: 'Brandon Sanderson',
    authorSort: 'Sanderson, Brandon',
    series: 'Mistborn',
    seq: '1.5',
    title: 'The Eleventh Metal',
    subtitle: '',
    year: '2011',
    narrator: 'Michael Kramer',
    asin: 'B01N25X4V1',
    publisher: 'Macmillan Audio',
  });
  const novellaFolder = renderFolder(config.seriesFolderTemplate, novellaVals);

  const unnumberedVals = makeValues({
    author: 'Brandon Sanderson',
    authorSort: 'Sanderson, Brandon',
    series: 'Mistborn',
    seq: null,
    title: 'Secret History',
    subtitle: '',
    year: '2016',
    narrator: 'Michael Kramer',
    asin: 'B01M25X4V2',
    publisher: 'Macmillan Audio',
  });
  const unnumberedFolder = renderFolder(config.seriesFolderTemplate, unnumberedVals);

  const standaloneVals = makeValues({
    author: 'Andy Weir',
    authorSort: 'Weir, Andy',
    series: '',
    seq: null,
    title: 'Project Hail Mary',
    subtitle: 'A Novel',
    year: '2021',
    narrator: 'Ray Porter',
    asin: 'B08G9PRS1K',
    publisher: 'Audible Studios',
  });
  const standaloneFolder = renderFolder(config.standaloneFolderTemplate, standaloneVals);

  const dramatizedVals = makeValues({
    author: 'Brandon Sanderson',
    authorSort: 'Sanderson, Brandon',
    series: 'Mistborn',
    seq: '1',
    title: 'The Final Empire',
    subtitle: 'Dramatized Adaptation',
    year: '2022',
    narrator: 'Full Cast',
    asin: 'B09DRAMAT1',
    publisher: 'GraphicAudio',
    dramatized: true,
  });
  const dramatizedFolder = renderFolder(config.seriesFolderTemplate, dramatizedVals);

  const dramatizedStandaloneVals = makeValues({
    author: 'Andy Weir',
    authorSort: 'Weir, Andy',
    series: '',
    seq: null,
    title: 'Project Hail Mary',
    subtitle: 'Dramatized Adaptation',
    year: '2022',
    narrator: 'Full Cast',
    asin: 'B09DRAMAT2',
    publisher: 'GraphicAudio',
    dramatized: true,
  });
  const dramatizedStandaloneFolder = renderFolder(
    config.standaloneFolderTemplate,
    dramatizedStandaloneVals
  );

  const singleFile1 = config.renameAudioFiles
    ? renderFile(
        config.singleFileTemplate,
        { ...book1Vals, parent_folder: book1Folder.folderName },
        '.m4b'
      )
    : 'original-filename.m4b';

  const multiFile1 = config.renameAudioFiles
    ? [
        renderFile(
          config.multiFileTemplate,
          {
            ...book1Vals,
            parent_folder: book1Folder.folderName,
            track_number: '01',
            disc_number: '01',
            track_title: 'Prologue',
          },
          '.mp3'
        ),
        renderFile(
          config.multiFileTemplate,
          {
            ...book1Vals,
            parent_folder: book1Folder.folderName,
            track_number: '02',
            disc_number: '01',
            track_title: 'Chapter 1',
          },
          '.mp3'
        ),
      ]
    : ['01.mp3', '02.mp3'];

  const standaloneFile = config.renameAudioFiles
    ? renderFile(
        config.singleFileTemplate,
        { ...standaloneVals, parent_folder: standaloneFolder.folderName },
        '.m4b'
      )
    : 'original-filename.m4b';

  const dramatizedFile = config.renameAudioFiles
    ? renderFile(
        config.singleFileTemplate,
        { ...dramatizedVals, parent_folder: dramatizedFolder.folderName },
        '.m4b'
      )
    : 'original-filename.m4b';

  const dramatizedMultiFile = config.renameAudioFiles
    ? renderFile(
        config.multiFileTemplate,
        {
          ...dramatizedVals,
          parent_folder: dramatizedFolder.folderName,
          track_number: '01',
          disc_number: '01',
          track_title: 'Prologue',
        },
        '.mp3'
      )
    : '01.mp3';

  const dramatizedStandaloneFile = config.renameAudioFiles
    ? renderFile(
        config.singleFileTemplate,
        { ...dramatizedStandaloneVals, parent_folder: dramatizedStandaloneFolder.folderName },
        '.m4b'
      )
    : 'original-filename.m4b';

  const usesDistinctTitle = [
    config.seriesFolderTemplate,
    config.singleFileTemplate,
    config.multiFileTemplate,
  ].some((tmpl) => {
    const parsed = parseAst(tmpl.trim());
    return parsed.error === null && parsed.tokens.has('distinct_title');
  });

  const examples: OrganizationExamplePreview[] = [
    {
      label: 'Series Book #1 (single & multi-file)',
      folderPath: book1Folder.path,
      sampleFiles: [singleFile1, ...multiFile1],
    },
    {
      label: 'Series Decimal (#1.5)',
      folderPath: novellaFolder.path,
      sampleFiles: [],
    },
    {
      label: 'Series Unnumbered',
      folderPath: unnumberedFolder.path,
      sampleFiles: [],
    },
    {
      label: 'Standalone Book',
      folderPath: standaloneFolder.path,
      sampleFiles: [standaloneFile],
    },
    {
      label: 'Dramatized Edition (Series #1)',
      folderPath: dramatizedFolder.path,
      sampleFiles: [dramatizedFile, dramatizedMultiFile],
    },
    {
      label: 'Dramatized Edition (Standalone)',
      folderPath: dramatizedStandaloneFolder.path,
      sampleFiles: [dramatizedStandaloneFile],
    },
  ];

  if (usesDistinctTitle) {
    const redundantVals = makeValues({
      author: 'OstensibleMammal',
      authorSort: 'OstensibleMammal',
      series: 'Path of the Deathless',
      seq: '1',
      title: 'Path of the Deathless, Book One',
      subtitle: '',
      year: '2025',
      narrator: 'Heath Miller',
      asin: 'B0EXAMPLE1',
      publisher: 'Podium Audio',
    });
    const redundantFolder = renderFolder(config.seriesFolderTemplate, redundantVals);
    examples.splice(1, 0, {
      label: 'Series Redundant Title ("Path of the Deathless, Book One")',
      folderPath: redundantFolder.path,
      sampleFiles: [],
    });
  }

  return examples;
}

export function splitFilenameStemExt(filename: string): { stem: string; ext: string } {
  const lastDot = filename.lastIndexOf('.');
  if (lastDot <= 0 || lastDot === filename.length - 1) {
    return { stem: filename, ext: '' };
  }
  return {
    stem: filename.slice(0, lastDot),
    ext: filename.slice(lastDot),
  };
}

export function validateManualFolderPathClient(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return 'Folder path cannot be empty';
  if (trimmed.length > MAX_MANUAL_PATH_LENGTH) {
    return `Folder path is too long (max ${MAX_MANUAL_PATH_LENGTH} characters)`;
  }

  const slashNormalized = trimmed.replace(/\\/g, '/');
  if (slashNormalized.startsWith('/')) {
    return 'Folder path must be relative to the library root (cannot start with "/")';
  }

  const withoutTrailing = slashNormalized.replace(/\/+$/, '');
  if (!withoutTrailing) return 'Folder path cannot be empty';

  const rawSegments = withoutTrailing.split('/');
  const cleanedSegments: string[] = [];

  for (const rawSeg of rawSegments) {
    const seg = rawSeg.trim();
    if (!seg) return 'Folder path cannot contain empty segments ("//")';
    if (seg === '.' || seg === '..') return 'Folder path cannot contain "." or ".."';
    if (seg.startsWith('.'))
      return 'Folder names cannot start with "." (hidden folders are ignored)';
    if (seg.endsWith('.')) return 'Folder names cannot end with "."';
    if (seg.toLowerCase() === '@eadir') return 'Folder name "@eaDir" is ignored by scanner';
    if (ILLEGAL_PATH_CHARS_REGEX.test(seg)) {
      return 'Folder path contains illegal characters (< > : " | ? *)';
    }
    if (WINDOWS_RESERVED_REGEX.test(seg)) return `Folder name "${seg}" is reserved on Windows`;
    if (seg.length > MAX_SEGMENT_LENGTH) {
      return `Folder name exceeds ${MAX_SEGMENT_LENGTH} characters`;
    }
    cleanedSegments.push(seg);
  }

  const leaf = cleanedSegments[cleanedSegments.length - 1]!;
  const { ext } = splitFilenameStemExt(leaf);
  if ((ext && STANDALONE_AUDIO_EXTS.has(ext.toLowerCase())) || isEbookFilename(leaf)) {
    return 'Folder path cannot end with an audio or ebook file extension (.mp3, .m4b, .m4a, .epub, .pdf, etc.)';
  }
  if (cleanedSegments.length > 1 && DISC_FOLDER_REGEX.test(leaf)) {
    return `Leaf folder "${leaf}" looks like a disc subfolder and would merge into its parent on scan`;
  }

  return null;
}

export function validateManualTrackStemClient(stemRaw: string, ext: string): string | null {
  const trimmed = stemRaw.trim();
  if (!trimmed) return null; // Empty means "use automatic naming"
  if (trimmed.includes('/') || trimmed.includes('\\')) {
    return 'Filename cannot contain "/" or "\\"';
  }
  if (trimmed === '.' || trimmed === '..') return 'Filename cannot be "." or ".."';
  if (trimmed.startsWith('.')) return 'Filename cannot start with "."';
  if (trimmed.endsWith('.')) return 'Filename stem cannot end with "."';
  if (ILLEGAL_PATH_CHARS_REGEX.test(trimmed)) {
    return 'Filename contains illegal characters (< > : " | ? *)';
  }
  const full = `${trimmed}${ext}`;
  if (WINDOWS_RESERVED_REGEX.test(trimmed) || WINDOWS_RESERVED_REGEX.test(full)) {
    return `Filename "${trimmed}" is reserved on Windows`;
  }
  if (full.length > MAX_SEGMENT_LENGTH) {
    return `Filename exceeds ${MAX_SEGMENT_LENGTH} characters`;
  }
  return null;
}
