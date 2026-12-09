import { basename, extname } from 'node:path';

export const PATH_AUDIO_EXTENSIONS = new Set([
  '.mp3',
  '.m4b',
  '.m4a',
  '.mp4',
  '.ogg',
  '.opus',
  '.flac',
  '.wav',
]);

const WORD_NUMBERS: Record<string, string> = {
  zero: '0',
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
  ten: '10',
  eleven: '11',
  twelve: '12',
  thirteen: '13',
  fourteen: '14',
  fifteen: '15',
  sixteen: '16',
  seventeen: '17',
  eighteen: '18',
  nineteen: '19',
  twenty: '20',
  first: '1',
  second: '2',
  third: '3',
  fourth: '4',
  fifth: '5',
  sixth: '6',
  seventh: '7',
  eighth: '8',
  ninth: '9',
  tenth: '10',
  eleventh: '11',
  twelfth: '12',
};

const ROMAN_NUMERALS: Record<string, string> = {
  I: '1',
  II: '2',
  III: '3',
  IV: '4',
  V: '5',
  VI: '6',
  VII: '7',
  VIII: '8',
  IX: '9',
  X: '10',
  XI: '11',
  XII: '12',
  XIII: '13',
  XIV: '14',
  XV: '15',
  XVI: '16',
  XVII: '17',
  XVIII: '18',
  XIX: '19',
  XX: '20',
};

export const AUTHOR_ROLE_SUFFIX_PATTERN =
  /\s*(?:-|–|—|,|:|\()\s*(?:translators?|translated\s+by|trans\.|illustrators?|illustrated\s+by|editors?|edited\s+by|foreword(?:\s+by)?|afterword(?:\s+by)?|introduction(?:\s+by)?|narrators?|narrated\s+by|adapters?|adapted\s+by|compilers?|compiled\s+by|contributor)\)?\s*$/i;

export const PLACEHOLDER_AUTHOR_PATTERN =
  /^(?:unknown(?:\s+(?:author|artist))?|various(?:\s+(?:authors|artists))?|none|n\/a|anonymous|tbd|audiobooks?)$/i;

const PLACEHOLDER_TITLE_PATTERN =
  /^(?:unknown(?:\s+(?:title|album|book))?|untitled|audiobooks?|none|n\/a|tbd|(?:audio\s+)?(?:track|trk|chapter|ch\.?|chap\.?|part|pt\.?|cd|disc|disk|file|segment|side)\s*[-–_.:#]?\s*\d+(?:\s*(?:of|\/)\s*\d+)?|\d+)$/i;

const GENERIC_BUCKET_FOLDERS = new Set([
  'audiobooks',
  'audiobook',
  'books',
  'book',
  'library',
  'media',
  'audio',
  'fiction',
  'nonfiction',
  'non-fiction',
  'fantasy',
  'scifi',
  'sci-fi',
  'science fiction',
  'litrpg',
  'progression',
  'progression fantasy',
  'mystery',
  'thriller',
  'romance',
  'horror',
  'history',
  'biography',
  'series',
  'standalone',
  'standalones',
  'unsorted',
  'incoming',
  'new',
  'misc',
]);

const SERIES_FOLDER_SUFFIX_REGEX =
  /\b(?:series|trilogy|saga|chronicles|cycle|quartet|duology|collection)\s*$/i;

const GENERIC_TRACK_STEM_REGEX =
  /^(?:(?:part|pt\.?|cd|disc|disk|track|trk|chapter|ch\.?|chap\.?|section|sec\.?|file|segment|seg\.?|side)\s*[-–_.:#]?\s*\d+(?:\s*(?:of|\/)\s*\d+)?|\d+(?:\s*(?:of|\/)\s*\d+)?|\d+\s*[-–_.:)]+\s*(?:part|pt\.?|cd|disc|disk|track|trk|chapter|ch\.?|chap\.?|prologue|epilogue|intro|introduction|outro|opening|closing|credits)\b.*|cd\s*\d+\s*[-–_.:]+\s*\d+)$/i;

const DISC_FOLDER_REGEX = /^(?:cd|disc|disk|part)\s*\d+$/i;

const NOISE_BRACKET_TAG_REGEX =
  /\s*[([]\s*(?:unabridged|abridged|audiobook|audio\s*edition|m4b|mp3|m4a|flac|opus|ogg|\d+\s*kbps|complete\s+unabridged|retail|audible)\s*[)\]]/gi;

const ABRIDGED_TAG_REGEX = /[([]\s*abridged\s*[)\]]/i;
const UNABRIDGED_TAG_REGEX = /[([]\s*(?:complete\s+)?unabridged\s*[)\]]/i;

const TRAILING_YEAR_BRACKET_REGEX = /\s*[([]\s*((?:19|20)\d{2})\s*[)\]]\s*$/;
const LEADING_YEAR_BRACKET_REGEX = /^\s*[([]\s*((?:19|20)\d{2})\s*[)\]]\s*(?:[-–—]\s*)?(.+)$/;
const LEADING_YEAR_DASH_REGEX = /^\s*((?:19|20)\d{2})\s+[-–—]\s+(.+)$/;

const EMBEDDED_BRACKET_ASIN_REGEX = /[([{]\s*(?:ASIN[\s.:_-]+)?(B0[A-Z0-9]{8})\s*[)\]}]/i;
const EMBEDDED_LABELED_ASIN_REGEX = /\bASIN[\s.:_-]+([A-Z0-9]{10})\b/i;

const CURLY_NARRATOR_REGEX = /\{([^{}]+)\}/g;
const PAREN_NARRATOR_REGEX = /\s*[([]\s*(?:narrated|read)\s+by\s+([^()[\]]+?)\s*[)\]]/gi;

const EXPLICIT_PRIMARY_SEQ_RANGE_REGEX =
  /(?:\b(?:books?|bk\.?|episodes?|ep\.?|vols?\.?|volumes?|tomes?)\s*#?\s*|#\s*)0*(\d+(?:\.\d+)?)\s*(?:-|–|—|to|&)\s*0*(\d+(?:\.\d+)?)\b/i;

const EXPLICIT_PART_SEQ_RANGE_REGEX =
  /\b(?:parts?|pts?\.?)\s*#?\s*0*(\d+(?:\.\d+)?)\s*(?:-|–|—|to|&)\s*0*(\d+(?:\.\d+)?)\b/i;

const EXPLICIT_PRIMARY_SEQ_NUM_REGEX =
  /(?:\b(?:book|bk\.?|episode|ep\.?|vol\.?|volume|tome|no\.?|number)\s*#?\s*|#\s*)0*(\d+(?:\.\d+)?)\b/i;

const EXPLICIT_PART_SEQ_NUM_REGEX = /\b(?:part|pt\.?)\s*#?\s*0*(\d+(?:\.\d+)?)\b/i;

const EXPLICIT_PRIMARY_SEQ_WORD_REGEX =
  /\b(?:book|bk\.?|episode|ep\.?|vol\.?|volume|tome)\s+(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)\b/i;

const EXPLICIT_PART_SEQ_WORD_REGEX =
  /\b(?:part|pt\.?)\s+(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)\b/i;

const EXPLICIT_PRIMARY_ORDINAL_BOOK_REGEX =
  /\b(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth)\s+(?:book|episode|volume|installment)\b/i;

const EXPLICIT_PART_ORDINAL_BOOK_REGEX =
  /\b(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth)\s+part\b/i;

const EXPLICIT_PRIMARY_SEQ_ROMAN_MULTI_REGEX =
  /\b(?:[Bb]ook|[Ee]pisode|[Vv]ol\.?|[Vv]olume|[Tt]ome)\s+(XX|XIX|XVIII|XVII|XVI|XV|XIV|XIII|XII|XI|X|IX|VIII|VII|VI|V|IV|III|II)(?=$|[\s:,\-–—)\]])/;

const EXPLICIT_PART_SEQ_ROMAN_MULTI_REGEX =
  /\b[Pp]art\s+(XX|XIX|XVIII|XVII|XVI|XV|XIV|XIII|XII|XI|X|IX|VIII|VII|VI|V|IV|III|II)(?=$|[\s:,\-–—)\]])/;

const EXPLICIT_PRIMARY_SEQ_ROMAN_ONE_REGEX =
  /\b(?:[Bb]ook|[Ee]pisode|[Vv]ol\.?|[Vv]olume|[Tt]ome)\s+(I)(?=$|\s*[:,\-–—)\]]|\s+(?:of|in)\b)/;

const EXPLICIT_PART_SEQ_ROMAN_ONE_REGEX = /\b[Pp]art\s+(I)(?=$|\s*[:,\-–—)\]]|\s+(?:of|in)\b)/;

const PART_LABEL_WORD =
  '(?:part|pt\\.?|cd|disc|disk|track|trk|chapter|ch\\.?|chap\\.?|section|sec\\.?|file|segment|seg\\.?|side)';
const MULTI_TRAILING_EXPLICIT_PART_REGEX = new RegExp(
  `^(.+?)(?:\\s*[-–_,.:]+\\s*|\\s+|\\s*[(\\[]\\s*)(?:${PART_LABEL_WORD}\\s*[-–_.:#]?\\s*(\\d+)(?:\\s*(?:of|\\/)\\s*\\d+)?|(\\d+)\\s*(?:of|\\/)\\s*\\d+)\\s*[)\\]]?$`,
  'i'
);
const MULTI_TRAILING_DELIMITED_NUMBER_REGEX = /^(.+?)\s*[-–_.]+\s*(\d+)$/;
const MULTI_TRAILING_BRACKET_NUMBER_REGEX = /^(.+?)\s*(?:\((\d+)\)|\[(\d+)\])$/;
const MULTI_TRAILING_SPACE_ZERO_PAD_REGEX = /^(.+?)\s+(0\d+|\d+)$/;
const MULTI_LEADING_NUMBER_REGEX = /^(\d+)\s*[-–_.:)]+\s*(.+)$/;
const TRAILING_BOOK_KEYWORD_REGEX = /(?:^|[\s\-–_,.:([])(?:book|bk\.?|vol\.?|volume|tome|#)\s*$/i;

export type PathSequenceStrength = 'strong' | 'weak';

export interface PathMetadataCues {
  asin: string | null;
  parentFolder: string | null;
  filenameTitle: string | null;
  filenameAuthor: string | null;
  filenameNarrator: string | null;
  filenameSeries: string | null;
  filenameSequence: string | null;
  filenameSequenceStrength: PathSequenceStrength | null;
  filenameYear: number | null;
  filenameAbridged: boolean | null;
  folderTitle: string | null;
  folderAuthor: string | null;
  folderNarrator: string | null;
  folderSeries: string | null;
  folderSequence: string | null;
  folderSequenceStrength: PathSequenceStrength | null;
  folderYear: number | null;
  folderAbridged: boolean | null;
}

export interface ResolvedPathFallback {
  title: string;
  author: string | null;
  narrator: string | null;
  series: string | null;
  seriesIndex: string | null;
  publishedYear: number | null;
  asin: string | null;
  abridged: boolean | null;
  hasDistinctBookTitle: boolean;
  cues: PathMetadataCues;
}

/**
 * Normalizes text for fuzzy title/author/series comparisons.
 * Strips edition tags like "(Unabridged)", removes punctuation (preserving decimal
 * points between digits), and strips leading zeros on numbers ("04" -> "4").
 */
export function normalizeForMatch(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw
    .toLowerCase()
    .replace(/\((?:unabridged|abridged)\)/gi, ' ')
    .replace(/['’`]/g, '')
    .replace(/(\d)\.(\d)/g, '$1__dot__$2')
    .replace(/[^a-z0-9_\s]+/g, ' ')
    .replace(/__dot__/g, '.')
    .replace(/_/g, ' ')
    .replace(/\b0+(\d+(?:\.\d+)?)\b/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

export function cleanAuthorNameForMatch(raw: string): string {
  return raw.replace(AUTHOR_ROLE_SUFFIX_PATTERN, '').trim();
}

export function isPlaceholderAuthorTag(raw: string | null | undefined): boolean {
  if (!raw) return true;
  const trimmed = raw.trim();
  if (!trimmed) return true;
  return PLACEHOLDER_AUTHOR_PATTERN.test(trimmed);
}

export function isPlaceholderTitleTag(raw: string | null | undefined): boolean {
  if (!raw) return true;
  const trimmed = raw.trim();
  if (!trimmed) return true;
  return PLACEHOLDER_TITLE_PATTERN.test(trimmed);
}

/**
 * Extracts an embedded 10-character Audible ASIN from bracketed or labeled text,
 * e.g. "[B0FPMQ4TD8]", "(B0FPMQ4TD8)", "{B0FPMQ4TD8}", "[ASIN.B0FPMQ4TD8]", or "ASIN: B0FPMQ4TD8".
 */
export function extractEmbeddedAsin(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const bracketed = raw.match(EMBEDDED_BRACKET_ASIN_REGEX);
  if (bracketed?.[1]) return bracketed[1].toUpperCase();
  const labeled = raw.match(EMBEDDED_LABELED_ASIN_REGEX);
  if (labeled?.[1]) return labeled[1].toUpperCase();
  return null;
}

function normalizeNumericPart(raw: string): string | null {
  const cleaned = raw.trim();
  if (!/^\d+(?:\.\d+)?$/.test(cleaned)) return null;
  const num = Number.parseFloat(cleaned);
  if (!Number.isFinite(num) || num < 0) return null;
  // Exclude 4-digit years (e.g. 1984, 2026) from being treated as series sequence numbers
  if (num >= 1000) return null;
  return String(num);
}

/**
 * Extracts a sequence/book number from explicit markers like "Book 04", "Episode 1", "Vol. 2.5",
 * "#4", "Books 1-3", "Book Four", or "Book IV".
 * Prioritizes specific installment markers (Book, Episode, Vol., #) over broader "Part" markers
 * so multi-part sagas like "The Frontiers Saga Part 3 - Book 01" extract "1" instead of "3".
 */
export function extractExplicitSequenceFromText(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const extractWithPatterns = (
    rangeRe: RegExp,
    numRe: RegExp,
    wordRe: RegExp,
    ordinalRe: RegExp,
    romanMultiRe: RegExp,
    romanOneRe: RegExp
  ): string | null => {
    const rangeMatch = trimmed.match(rangeRe);
    if (rangeMatch?.[1] && rangeMatch[2]) {
      const start = normalizeNumericPart(rangeMatch[1]);
      const end = normalizeNumericPart(rangeMatch[2]);
      if (start !== null && end !== null) return `${start}-${end}`;
    }

    const numMatch = trimmed.match(numRe);
    if (numMatch?.[1]) {
      const normalized = normalizeNumericPart(numMatch[1]);
      if (normalized !== null) return normalized;
    }

    const wordMatch = trimmed.match(wordRe);
    if (wordMatch?.[1]) {
      return WORD_NUMBERS[wordMatch[1].toLowerCase()] ?? null;
    }

    const ordinalMatch = trimmed.match(ordinalRe);
    if (ordinalMatch?.[1]) {
      return WORD_NUMBERS[ordinalMatch[1].toLowerCase()] ?? null;
    }

    const romanMatch = trimmed.match(romanMultiRe) ?? trimmed.match(romanOneRe);
    if (romanMatch?.[1]) {
      return ROMAN_NUMERALS[romanMatch[1]] ?? null;
    }

    return null;
  };

  return (
    extractWithPatterns(
      EXPLICIT_PRIMARY_SEQ_RANGE_REGEX,
      EXPLICIT_PRIMARY_SEQ_NUM_REGEX,
      EXPLICIT_PRIMARY_SEQ_WORD_REGEX,
      EXPLICIT_PRIMARY_ORDINAL_BOOK_REGEX,
      EXPLICIT_PRIMARY_SEQ_ROMAN_MULTI_REGEX,
      EXPLICIT_PRIMARY_SEQ_ROMAN_ONE_REGEX
    ) ??
    extractWithPatterns(
      EXPLICIT_PART_SEQ_RANGE_REGEX,
      EXPLICIT_PART_SEQ_NUM_REGEX,
      EXPLICIT_PART_SEQ_WORD_REGEX,
      EXPLICIT_PART_ORDINAL_BOOK_REGEX,
      EXPLICIT_PART_SEQ_ROMAN_MULTI_REGEX,
      EXPLICIT_PART_SEQ_ROMAN_ONE_REGEX
    )
  );
}

/**
 * Normalizes a structured sequence field such as "04", "Book 04", "#2.5", "1-3", or "Book One".
 */
export function normalizeSequenceValue(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const rangeMatch =
    trimmed.match(EXPLICIT_PRIMARY_SEQ_RANGE_REGEX) ??
    trimmed.match(EXPLICIT_PART_SEQ_RANGE_REGEX) ??
    trimmed.match(/^0*(\d+(?:\.\d+)?)\s*(?:-|–|—|to|&)\s*0*(\d+(?:\.\d+)?)$/i);
  if (rangeMatch?.[1] && rangeMatch[2]) {
    const start = normalizeNumericPart(rangeMatch[1]);
    const end = normalizeNumericPart(rangeMatch[2]);
    if (start !== null && end !== null) return `${start}-${end}`;
  }

  const bare = normalizeNumericPart(trimmed.replace(/^#/, ''));
  if (bare !== null) return bare;

  return extractExplicitSequenceFromText(trimmed);
}

function extractTrailingBookNumber(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw
    .replace(NOISE_BRACKET_TAG_REGEX, '')
    .replace(new RegExp(EMBEDDED_BRACKET_ASIN_REGEX.source, 'gi'), '')
    .trim();
  if (!cleaned) return null;

  const match = cleaned.match(/(?:\s+(?:[-–—]\s*)?|_)0*(\d+(?:\.\d+)?)$/);
  if (!match?.[1]) return null;
  const num = Number.parseFloat(match[1]);
  if (!Number.isFinite(num) || num <= 0 || num > 200) return null;
  return String(num);
}

export function stripAudioExtension(filename: string): string {
  let current = filename;
  // Strip stacked audio extensions (e.g. "Book.m4b.mp4" -> "Book")
  for (let i = 0; i < 2; i++) {
    const ext = extname(current).toLowerCase();
    if (!PATH_AUDIO_EXTENSIONS.has(ext) || current.length <= ext.length) break;
    current = current.slice(0, -ext.length);
  }
  return current;
}

function normalizeDotOrUnderscoreStem(raw: string): string {
  let s = raw.trim();
  if (!s) return '';
  if (s.includes('_')) {
    s = s.replace(/_+/g, ' ');
  }
  if (!/\s/.test(s) && /^[A-Za-z0-9]+(?:\.[A-Za-z0-9]+){2,}$/.test(s)) {
    const segs = s.split('.');
    const multiCharWords = segs.filter((seg) => /[A-Za-z]{2,}/.test(seg)).length;
    if (multiCharWords >= 2) {
      s = segs.join(' ');
    }
  }
  return s.replace(/\s+/g, ' ').trim();
}

/**
 * Cleans an audiobook title for search queries and path-derived titles:
 * - Strips audio extensions, bracketed ASINs, narrator braces, and edition/format noise tags
 * - Converts underscore/dot-separated stems to spaces
 * - Normalizes zero-padded book/sequence numbers ("Broken Universe 01" -> "Broken Universe 1",
 *   "Book 04" -> "Book 4", "Broken Universe 01 Homecoming" -> "Broken Universe 1 Homecoming")
 *   while preserving codes like "007", decimals like "0.5", and years like "1984"/"2001".
 */
export function cleanQueryTitle(rawTitle: string): string {
  let s = rawTitle.trim();
  if (!s) return '';

  s = stripAudioExtension(s);

  s = s
    .replace(new RegExp(EMBEDDED_BRACKET_ASIN_REGEX.source, 'gi'), ' ')
    .replace(PAREN_NARRATOR_REGEX, ' ')
    .replace(NOISE_BRACKET_TAG_REGEX, ' ')
    .replace(TRAILING_YEAR_BRACKET_REGEX, '')
    .replace(/[’‘`]/g, "'")
    .replace(/[–—]/g, '-');

  s = normalizeDotOrUnderscoreStem(s);

  // Normalize zero-padded explicit book numbers ("Book 04" -> "Book 4", "#01" -> "#1", "Book 001" -> "Book 1")
  s = s.replace(
    /(\b(?:book|bk\.?|vol\.?|volume|part|pt\.?|tome|no\.?|number)\s*#?\s*|#\s*)0+(\d+(?:\.\d+)?)\b/gi,
    '$1$2'
  );

  // Normalize standalone 2-digit zero-padded numbers ("01".."09", "01.5") anywhere
  // while leaving codes like "007", decimals like "0.5", and hyphenations like "Catch-22" untouched.
  s = s.replace(/(^|[\s\-:,/(])0([1-9](?:\.\d+)?)(?=$|[\s\-:,/)])/g, '$1$2');

  return s.replace(/\s+/g, ' ').trim();
}

function flipLastFirstIfUnambiguous(raw: string): string | null {
  const parts = raw
    .split(/,+/)
    .map((p) => p.trim())
    .filter(Boolean);

  if (
    parts.length === 2 &&
    parts[0] &&
    parts[1] &&
    !AUTHOR_ROLE_SUFFIX_PATTERN.test(raw) &&
    !parts[0].includes('&') &&
    !parts[1].includes('&') &&
    /^[A-Za-z][A-Za-z'-]{1,24}$/.test(parts[0]) &&
    /^(?:[A-Za-z]\.(?:\s*[A-Za-z]\.)*|[A-Za-z][A-Za-z'\-.]{0,20}(?:\s+[A-Za-z][A-Za-z'\-.]{0,20})?)$/.test(
      parts[1]
    )
  ) {
    return `${parts[1]} ${parts[0]}`.replace(/\s+/g, ' ').trim();
  }
  return null;
}

/**
 * Cleans an author string for Audible search queries (returns the primary author):
 * - Ignores placeholder values like "Unknown" or "Various Authors"
 * - Strips role suffixes ("- Translator", "(Editor)")
 * - Flips unambiguous "Last, First" to "First Last"
 * - Picks the primary author when multiple authors are listed
 */
export function cleanQueryAuthor(rawAuthor: string | null | undefined): string | undefined {
  if (!rawAuthor) return undefined;
  const trimmed = rawAuthor.trim();
  if (!trimmed || PLACEHOLDER_AUTHOR_PATTERN.test(trimmed)) return undefined;

  if (trimmed.includes(';')) {
    const parts = trimmed
      .split(/;+/)
      .map((p) => p.trim())
      .filter(Boolean);
    const nonRole = parts.find((p) => !AUTHOR_ROLE_SUFFIX_PATTERN.test(p));
    return cleanQueryAuthor(nonRole ?? parts[0]);
  }

  if (trimmed.includes(',')) {
    const flipped = flipLastFirstIfUnambiguous(trimmed);
    if (flipped) {
      return PLACEHOLDER_AUTHOR_PATTERN.test(flipped) ? undefined : flipped;
    }

    const parts = trimmed
      .split(/,+/)
      .map((p) => p.trim())
      .filter(Boolean);
    const nonRole = parts.find((p) => !AUTHOR_ROLE_SUFFIX_PATTERN.test(p));
    const chosen = cleanAuthorNameForMatch(nonRole ?? parts[0] ?? '');
    return cleanQueryAuthor(chosen);
  }

  const ampSplit = trimmed
    .split(/\s+(?:&|and)\s+/i)
    .map((p) => p.trim())
    .filter(Boolean);
  const first = cleanAuthorNameForMatch(ampSplit[0] ?? trimmed).trim();
  if (!first || PLACEHOLDER_AUTHOR_PATTERN.test(first)) return undefined;
  return first;
}

/**
 * Normalizes a single or multi-person list (authors or narrators) extracted from a path/filename
 * into a comma-separated string suitable for `splitNames` in the scanner (preserving co-authors
 * like "Oleg Sapphire & Yuri Vinokuroff" -> "Oleg Sapphire, Yuri Vinokuroff" while flipping
 * unambiguous "Last, First").
 */
export function normalizePathPersonList(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || PLACEHOLDER_AUTHOR_PATTERN.test(trimmed)) return null;

  if (trimmed.includes(',') && !trimmed.includes(';') && !/\s+(?:&|and)\s+/i.test(trimmed)) {
    const flipped = flipLastFirstIfUnambiguous(trimmed);
    if (flipped && !PLACEHOLDER_AUTHOR_PATTERN.test(flipped)) {
      return flipped;
    }
  }

  const rawParts = trimmed
    .split(/(?:\s*;\s*|\s*,\s*|\s+(?:&|and)\s+)/i)
    .map((p) => cleanAuthorNameForMatch(p).trim())
    .filter((p) => p.length > 0 && !PLACEHOLDER_AUTHOR_PATTERN.test(p));

  if (rawParts.length === 0) return null;

  const seen = new Set<string>();
  const unique: string[] = [];
  for (const part of rawParts) {
    const key = part.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(part);
    }
  }
  return unique.length > 0 ? unique.join(', ') : null;
}

function isBucketOrHiddenSegment(segment: string): boolean {
  const trimmed = segment.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith('_') || trimmed.startsWith('.')) return true;
  if (DISC_FOLDER_REGEX.test(trimmed)) return true;
  return GENERIC_BUCKET_FOLDERS.has(trimmed.toLowerCase());
}

function looksLikeAuthorSegment(raw: string): boolean {
  const cleaned = raw.trim();
  if (!cleaned || cleaned.length > 80) return false;
  if (PLACEHOLDER_AUTHOR_PATTERN.test(cleaned)) return false;
  if (/^\d+(?:\.\d+)?$/.test(cleaned)) return false;
  if (
    /^(?:book|bk\.?|vol\.?|volume|part|pt\.?|tome|chapter|unabridged|abridged|audiobook)\b/i.test(
      cleaned
    )
  ) {
    return false;
  }
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length === 0 || words.length > 8) return false;
  return /[A-Za-z]{2,}/.test(cleaned);
}

function looksLikeInitialedAuthorName(raw: string): boolean {
  const cleaned = raw.trim();
  if (!looksLikeAuthorSegment(cleaned)) return false;
  return /^(?:[A-Z]\.\s*){1,3}[A-Z][a-zA-Z'-]+$/.test(cleaned);
}

function looksLikeLastFirstAuthorName(raw: string): boolean {
  const cleaned = raw.trim();
  if (!cleaned.includes(',')) return false;
  return flipLastFirstIfUnambiguous(cleaned) !== null;
}

/**
 * When a multi-file audiobook's filenames share a common non-generic base stem
 * (e.g. "Escape Adventures on Terra, Book 2 (Unabridged) - 01.m4b", "... - 02.m4b",
 * or "Dune - Part 1.m4b", "Dune - Part 2.m4b"), returns that shared base stem.
 * Returns null for generic track names like "01.mp3", "02.mp3" or unrelated stems.
 */
export function extractSharedMultiFileStem(filenames: string[]): string | null {
  if (filenames.length < 2) return null;

  const stems = filenames.map((name) => stripAudioExtension(basename(name)).trim());
  if (stems.some((s) => s.length === 0)) return null;
  if (stems.every((s) => GENERIC_TRACK_STEM_REGEX.test(s))) return null;

  const tryExtractor = (
    extractBase: (stem: string) => { base: string; num: string } | null
  ): string | null => {
    let canonicalBase: string | null = null;
    let normalizedBase: string | null = null;
    const nums = new Set<string>();
    for (const stem of stems) {
      const res = extractBase(stem);
      if (!res) return null;
      const baseTrim = res.base.trim();
      const baseNorm = baseTrim.toLowerCase().replace(/\s+/g, ' ');
      if (!baseTrim || GENERIC_TRACK_STEM_REGEX.test(baseTrim)) return null;
      if (normalizedBase === null) {
        normalizedBase = baseNorm;
        canonicalBase = baseTrim;
      } else if (normalizedBase !== baseNorm) {
        return null;
      }
      nums.add(res.num);
    }
    return nums.size >= 2 ? canonicalBase : null;
  };

  // 1. Explicit part/disc/chapter/N-of-M suffix ("Title - Part 1", "Title (1 of 3)")
  const fromExplicit = tryExtractor((stem) => {
    const m = stem.match(MULTI_TRAILING_EXPLICIT_PART_REGEX);
    const base = m?.[1];
    const num = m?.[2] ?? m?.[3];
    return base && num ? { base, num } : null;
  });
  if (fromExplicit) return fromExplicit;

  // 2. Leading track number + identical base ("01 - Dune", "02 - Dune")
  const fromLeading = tryExtractor((stem) => {
    const m = stem.match(MULTI_LEADING_NUMBER_REGEX);
    return m?.[1] && m[2] ? { base: m[2], num: m[1] } : null;
  });
  if (fromLeading) return fromLeading;

  // 3. Delimited or bracketed trailing number ("Title - 01", "Title (01)")
  const fromDelimited = tryExtractor((stem) => {
    const m =
      stem.match(MULTI_TRAILING_DELIMITED_NUMBER_REGEX) ??
      stem.match(MULTI_TRAILING_BRACKET_NUMBER_REGEX);
    const base = m?.[1];
    const num = m?.[2] ?? m?.[3];
    if (!base || !num || TRAILING_BOOK_KEYWORD_REGEX.test(base)) return null;
    return { base, num };
  });
  if (fromDelimited) return fromDelimited;

  // 4. Space + zero-padded trailing number ("Dune 01", "Dune 02", "Dune 10")
  let sawZeroPad = false;
  const fromSpaceZeroPad = tryExtractor((stem) => {
    const m = stem.match(MULTI_TRAILING_SPACE_ZERO_PAD_REGEX);
    const base = m?.[1];
    const num = m?.[2];
    if (!base || !num || TRAILING_BOOK_KEYWORD_REGEX.test(base)) return null;
    if (/^0\d+$/.test(num)) sawZeroPad = true;
    return { base, num };
  });
  if (fromSpaceZeroPad && sawZeroPad) return fromSpaceZeroPad;

  // 5. Invariant prefix + inline varying track counter + invariant suffix
  //    e.g. "Eric 01 - Terry Pratchett" .. "Eric 08 - Terry Pratchett" -> "Eric - Terry Pratchett"
  //         "DW09 - Part 01 - Eric" .. "DW09 - Part 02 - Eric" -> "DW09 - Eric"
  //         "01 Eric - Terry Pratchett" .. "02 Eric - Terry Pratchett" -> "Eric - Terry Pratchett"
  const lowerStems = stems.map((s) => s.toLowerCase());
  const minLen = Math.min(...lowerStems.map((s) => s.length));
  let lcpLen = 0;
  while (lcpLen < minLen && lowerStems.every((s) => s[lcpLen] === lowerStems[0]![lcpLen])) {
    lcpLen++;
  }
  let lcsLen = 0;
  while (
    lcsLen < minLen - lcpLen &&
    lowerStems.every(
      (s) => s[s.length - 1 - lcsLen] === lowerStems[0]![lowerStems[0]!.length - 1 - lcsLen]
    )
  ) {
    lcsLen++;
  }

  // Back prefix up over trailing digits so "01".."08" doesn't leave "0" stuck in the prefix
  while (lcpLen > 0 && /\d/.test(stems[0]![lcpLen - 1]!)) {
    lcpLen--;
  }
  // Trim leading digits (and optional "of N" / "/N" total) off the suffix
  while (lcsLen > 0 && /\d/.test(stems[0]![stems[0]!.length - lcsLen]!)) {
    lcsLen--;
  }
  const suffixBeforeOf = stems[0]!.slice(stems[0]!.length - lcsLen);
  const ofTotalMatch = suffixBeforeOf.match(/^\s*(?:of|\/)\s*\d+/i);
  if (ofTotalMatch?.[0]) {
    lcsLen = Math.max(0, lcsLen - ofTotalMatch[0].length);
  }

  const rawPrefix = stems[0]!.slice(0, lcpLen);
  const rawSuffix = lcsLen > 0 ? stems[0]!.slice(stems[0]!.length - lcsLen) : '';
  const mids = stems.map((s) => s.slice(lcpLen, lcsLen > 0 ? s.length - lcsLen : s.length));

  const inlinePartPrefixRegex = new RegExp(
    `^(.+?)(?:\\s*[-–_,.:]+\\s*|\\s+|\\s*[(\\[]\\s*)(${PART_LABEL_WORD}\\s*[-–_.:#]?\\s*)$`,
    'i'
  );
  const prefixPartMatch = rawPrefix.match(inlinePartPrefixRegex);
  const hasExplicitPartPrefix = Boolean(prefixPartMatch);

  const inlineCounterRegex = new RegExp(
    `^(?:${PART_LABEL_WORD}\\s*[-–_.:#]?\\s*)?(\\d+)(?:\\s*(?:of|\\/)\\s*\\d+)?$`,
    'i'
  );
  const boundaryOk =
    (rawPrefix.length === 0 || /[\s\-–_.,:([]$/.test(rawPrefix) || hasExplicitPartPrefix) &&
    (rawSuffix.length === 0 || /^[\s\-–_.,:)\]]/.test(rawSuffix));

  if (boundaryOk && (hasExplicitPartPrefix || !TRAILING_BOOK_KEYWORD_REGEX.test(rawPrefix))) {
    const inlineNums = new Set<string>();
    let allCounters = true;
    for (const mid of mids) {
      const m = mid.trim().match(inlineCounterRegex);
      if (!m?.[1]) {
        allCounters = false;
        break;
      }
      inlineNums.add(m[1]);
    }

    if (allCounters && inlineNums.size >= 2) {
      let left = prefixPartMatch?.[1] ?? rawPrefix;
      let right = rawSuffix;

      // Remove now-empty matching brackets around the counter (e.g. "Eric (" + ") - Author")
      if (
        (left.trimEnd().endsWith('(') && right.trimStart().startsWith(')')) ||
        (left.trimEnd().endsWith('[') && right.trimStart().startsWith(']'))
      ) {
        left = left.trimEnd().slice(0, -1);
        right = right.trimStart().slice(1);
      }

      let joined: string;
      const leftClean = left.trim();
      const rightClean = right.trim();
      if (!leftClean) {
        joined = rightClean.replace(/^[-–_.,:)]+\s*/, '').trim();
      } else if (!rightClean) {
        joined = leftClean.replace(/\s*[-–_.,:(]+$/, '').trim();
      } else {
        const leftHasTrailingDash = /[-–—_.:]$/.test(leftClean);
        const rightHasLeadingDash = /^[-–—_.:]/.test(rightClean);
        if (leftHasTrailingDash && rightHasLeadingDash) {
          const trimmedLeft = leftClean.replace(/\s*[-–—_.:]+$/, '').trim();
          joined = trimmedLeft ? `${trimmedLeft} ${rightClean}` : rightClean;
        } else if (leftHasTrailingDash || rightHasLeadingDash) {
          joined = `${leftClean} ${rightClean}`;
        } else {
          joined = `${leftClean} ${rightClean}`;
        }
      }

      joined = joined.replace(/\s+/g, ' ').trim();
      if (joined && !GENERIC_TRACK_STEM_REGEX.test(joined)) {
        return joined;
      }
    }
  }

  return null;
}

interface ParsedStemTokens {
  working: string;
  asin: string | null;
  narrator: string | null;
  publishedYear: number | null;
  abridged: boolean | null;
}

function extractInlineStemTokens(rawStem: string): ParsedStemTokens {
  let working = rawStem.trim();
  if (!working) {
    return { working: '', asin: null, narrator: null, publishedYear: null, abridged: null };
  }

  // 1. ASIN
  const asin = extractEmbeddedAsin(working);
  working = working
    .replace(new RegExp(EMBEDDED_BRACKET_ASIN_REGEX.source, 'gi'), ' ')
    .replace(new RegExp(EMBEDDED_LABELED_ASIN_REGEX.source, 'gi'), ' ');

  // 2. Narrator in {Braces} or (Narrated by ...) / (Read by ...)
  const narrators: string[] = [];
  working = working.replace(CURLY_NARRATOR_REGEX, (full, inner: string) => {
    const trimmed = inner.trim();
    if (
      !trimmed ||
      /^\d{4}$/.test(trimmed) ||
      /^(?:unabridged|abridged|audiobook|m4b|mp3|flac)$/i.test(trimmed) ||
      /^B0[A-Z0-9]{8}$/i.test(trimmed)
    ) {
      return full;
    }
    const normalized = normalizePathPersonList(trimmed);
    if (normalized) {
      narrators.push(normalized);
      return ' ';
    }
    return full;
  });

  working = working.replace(PAREN_NARRATOR_REGEX, (_full, inner: string) => {
    const normalized = normalizePathPersonList(inner);
    if (normalized) narrators.push(normalized);
    return ' ';
  });

  const narrator = narrators.length > 0 ? normalizePathPersonList(narrators.join(', ')) : null;

  // 3. Abridged / Unabridged / edition noise tags
  let abridged: boolean | null = null;
  if (ABRIDGED_TAG_REGEX.test(working)) {
    abridged = true;
  } else if (UNABRIDGED_TAG_REGEX.test(working)) {
    abridged = false;
  }
  working = working.replace(NOISE_BRACKET_TAG_REGEX, ' ').replace(/\s+/g, ' ').trim();

  // 4. Published year: trailing "(2025)"/"[2025]" or leading "(2025) Title" / "2025 - Title"
  let publishedYear: number | null = null;
  const trailingYear = working.match(TRAILING_YEAR_BRACKET_REGEX);
  if (trailingYear?.[1]) {
    const remainder = working.slice(0, trailingYear.index).trim();
    if (remainder.length >= 2) {
      publishedYear = Number.parseInt(trailingYear[1], 10);
      working = remainder;
    }
  }

  if (publishedYear === null) {
    const leadingBracketYear = working.match(LEADING_YEAR_BRACKET_REGEX);
    if (
      leadingBracketYear?.[1] &&
      leadingBracketYear[2] &&
      leadingBracketYear[2].trim().length >= 2
    ) {
      publishedYear = Number.parseInt(leadingBracketYear[1], 10);
      working = leadingBracketYear[2].trim();
    } else {
      const leadingDashYear = working.match(LEADING_YEAR_DASH_REGEX);
      if (leadingDashYear?.[1] && leadingDashYear[2] && leadingDashYear[2].trim().length >= 2) {
        publishedYear = Number.parseInt(leadingDashYear[1], 10);
        working = leadingDashYear[2].trim();
      }
    }
  }

  working = normalizeDotOrUnderscoreStem(working);

  return { working, asin, narrator, publishedYear, abridged };
}

function parseParentheticalSeries(rawTitle: string): {
  title: string;
  series: string | null;
  sequence: string | null;
} {
  const trimmed = rawTitle.trim();
  if (!trimmed) return { title: '', series: null, sequence: null };

  // "Homecoming (Broken Universe #1)" or "Homecoming (Broken Universe, Book 1)" or "Homecoming [Broken Universe Book 01]"
  const trailingSeriesMatch = trimmed.match(
    /^(.+?)\s*[([]\s*([^()[\]]+?)(?:\s*,\s*|\s+)(?:(?:book|bk\.?|vol\.?|volume|part|pt\.?|tome)\s*#?\s*|#\s*)0*(\d+(?:\.\d+)?(?:\s*[-–—]\s*0*\d+(?:\.\d+)?)?)\s*[)\]]\s*$/i
  );
  if (trailingSeriesMatch?.[1] && trailingSeriesMatch[2] && trailingSeriesMatch[3]) {
    const title = trailingSeriesMatch[1].trim();
    const series = trailingSeriesMatch[2].replace(/[,:\-–—]+$/, '').trim();
    const sequence = normalizeSequenceValue(trailingSeriesMatch[3]);
    if (title.length >= 2 && series.length >= 2) {
      return { title, series, sequence };
    }
  }

  // "Homecoming (Book 1 of Broken Universe)" / "Homecoming (Book 1 in the Broken Universe Series)"
  const bookOfMatch = trimmed.match(
    /^(.+?)\s*[([]\s*(?:book|bk\.?|vol\.?|volume|part)\s*#?\s*0*(\d+(?:\.\d+)?)\s+(?:of|in)\s+(?:the\s+)?([^()[\]]+?)\s*[)\]]\s*$/i
  );
  if (bookOfMatch?.[1] && bookOfMatch[2] && bookOfMatch[3]) {
    const title = bookOfMatch[1].trim();
    const sequence = normalizeSequenceValue(bookOfMatch[2]);
    const series = bookOfMatch[3].replace(/\s+series$/i, '').trim();
    if (title.length >= 2 && series.length >= 2) {
      return { title, series, sequence };
    }
  }

  // "Homecoming (Broken Universe 1)"
  const bareNumMatch = trimmed.match(
    /^(.+?)\s*[([]\s*([^()[\]]+?)\s+0*(\d+(?:\.\d+)?)\s*[)\]]\s*$/
  );
  if (bareNumMatch?.[1] && bareNumMatch[2] && bareNumMatch[3]) {
    const title = bareNumMatch[1].trim();
    const series = bareNumMatch[2].replace(/[,:\-–—]+$/, '').trim();
    const num = Number.parseFloat(bareNumMatch[3]);
    if (title.length >= 2 && series.length >= 2 && Number.isFinite(num) && num > 0 && num <= 200) {
      return { title, series, sequence: String(num) };
    }
  }

  // "Eric (Book 09)", "Eric (#9)", "Eric [Vol. 9]", "Eric (09)", "Eric [9]"
  const bareSeqOnlyMatch = trimmed.match(
    /^(.+?)\s*[([]\s*(?:(?:book|bk\.?|vol\.?|volume|part|pt\.?|tome)\s*#?\s*|#\s*)?(\d+(?:\.\d+)?(?:\s*[-–—]\s*\d+(?:\.\d+)?)?)\s*[)\]]\s*$/i
  );
  if (bareSeqOnlyMatch?.[1] && bareSeqOnlyMatch[2]) {
    const title = bareSeqOnlyMatch[1].trim();
    const rawSeq = bareSeqOnlyMatch[2].trim();
    if (title.length >= 2 && !/^00\d/.test(rawSeq)) {
      const normalized = normalizeSequenceValue(rawSeq);
      if (normalized) {
        const parts = normalized.split('-').map((p) => Number.parseFloat(p));
        if (parts.every((n) => Number.isFinite(n) && n > 0 && n <= 200)) {
          return { title, series: null, sequence: normalized };
        }
      }
    }
  }

  return { title: trimmed, series: null, sequence: null };
}

function stripLeadingIndexFromStem(
  stem: string,
  confirmedSeriesName?: string | null
): { rest: string; sequence: string | null } {
  const trimmed = stem.trim();

  // "[09] Eric", "(09) - Eric", "[Book 09] Eric", "(#9) Eric"
  const bracketPrefix = trimmed.match(
    /^[([]\s*(?:(?:book|bk\.?|vol\.?|volume|part|pt\.?|tome)\s*#?\s*|#\s*)?(\d+(?:\.\d+)?)\s*[)\]]\s*(?:[-–—:_.]+\s*)?(.+)$/i
  );
  if (bracketPrefix?.[1] && bracketPrefix[2] && !/^00\d/.test(bracketPrefix[1])) {
    const num = Number.parseFloat(bracketPrefix[1]);
    if (Number.isFinite(num) && num > 0 && num <= 200 && bracketPrefix[2].trim().length >= 2) {
      return { rest: bracketPrefix[2].trim(), sequence: String(num) };
    }
  }

  // "01 - Homecoming", "01. Homecoming", "01_Homecoming", "2.5 - Secret History"
  const numDelim = trimmed.match(/^0*(\d+(?:\.\d+)?)\s*[-–—_.]+\s*(.+)$/);
  if (numDelim?.[1] && numDelim[2]) {
    const num = Number.parseFloat(numDelim[1]);
    if (Number.isFinite(num) && num > 0 && num <= 200) {
      return { rest: numDelim[2].trim(), sequence: String(num) };
    }
  }

  // "Book 01 - Homecoming", "Book 1: Homecoming", "#01 Homecoming"
  const bookPrefix = trimmed.match(
    /^(?:(?:book|bk\.?|vol\.?|volume|part|pt\.?)\s*#?\s*|#\s*)0*(\d+(?:\.\d+)?)\s*(?:[-–—:_.]+\s*|\s+)(.+)$/i
  );
  if (bookPrefix?.[1] && bookPrefix[2]) {
    const num = Number.parseFloat(bookPrefix[1]);
    if (Number.isFinite(num) && num > 0 && num <= 200) {
      return { rest: bookPrefix[2].trim(), sequence: String(num) };
    }
  }

  // Zero-padded "01 Accidental Champion" (space without dash — avoids "12 Rules for Life")
  const zeroSpace = trimmed.match(/^0([1-9](?:\.\d+)?)\s+([A-Za-z].+)$/);
  if (zeroSpace?.[1] && zeroSpace[2]) {
    const num = Number.parseFloat(zeroSpace[1]);
    if (Number.isFinite(num) && num > 0 && num <= 200) {
      return { rest: zeroSpace[2].trim(), sequence: String(num) };
    }
  }

  // Bare leading index ("2 Escape Adventures on Terra") ONLY when parent series is confirmed
  // AND the remaining text explicitly references that series name (avoids "12 Rules for Life").
  if (confirmedSeriesName) {
    const normSeries = normalizeForMatch(confirmedSeriesName);
    const bareSpace = trimmed.match(/^(\d{1,2}(?:\.\d+)?)\s+([A-Za-z].+)$/);
    if (bareSpace?.[1] && bareSpace[2] && normSeries.length >= 3) {
      const restNorm = normalizeForMatch(bareSpace[2]);
      if (restNorm.includes(normSeries)) {
        const num = Number.parseFloat(bareSpace[1]);
        if (Number.isFinite(num) && num > 0 && num <= 200) {
          return { rest: bareSpace[2].trim(), sequence: String(num) };
        }
      }
    }
  }

  return { rest: trimmed, sequence: null };
}

const NON_SERIES_CODE_PREFIXES = new Set([
  'cd',
  'disc',
  'disk',
  'dvd',
  'mp',
  'm4b',
  'm4a',
  'flac',
  'ogg',
  'opus',
  'aac',
  'wav',
  'track',
  'trk',
  'ch',
  'chap',
  'chapter',
  'pt',
  'part',
  'sec',
  'section',
  'file',
  'side',
  'seg',
  'segment',
  'ver',
  'v',
  'ed',
  'kbps',
  'book',
  'bk',
  'vol',
  'volume',
  'tome',
  'no',
  'num',
  'number',
]);

const SERIES_CODE_STOPWORDS = new Set([
  'the',
  'a',
  'an',
  'of',
  'and',
  'in',
  'on',
  'to',
  'for',
  'with',
  'at',
  'by',
]);

function isOrderedSubsequence(needle: string, haystack: string): boolean {
  let j = 0;
  for (let i = 0; i < haystack.length && j < needle.length; i++) {
    if (haystack[i] === needle[j]) j++;
  }
  return j === needle.length;
}

function codeMatchesSeriesName(
  rawCode: string,
  seriesName: string,
  opts: { spaceSeparated: boolean; isZeroPadded: boolean }
): boolean {
  const codeLower = rawCode.replace(/\./g, '').toLowerCase();
  if (!codeLower || NON_SERIES_CODE_PREFIXES.has(codeLower)) return false;

  const seriesWords = normalizeForMatch(seriesName)
    .split(' ')
    .filter((w) => /[a-z]/.test(w));
  if (seriesWords.length === 0) return false;

  const contentWords = seriesWords.filter((w) => !SERIES_CODE_STOPWORDS.has(w));
  const effectiveWords = contentWords.length > 0 ? contentWords : seriesWords;
  const seriesCompact = seriesWords.join('');
  const contentCompact = effectiveWords.join('');

  // 1. Exact initials / acronym ("WoT"/"WT" for "Wheel of Time", "DF"/"TDF" for "The Dresden Files", "HP" for "Harry Potter")
  if (codeLower.length >= 2) {
    const allInitials = seriesWords.map((w) => w[0]).join('');
    const contentInitials = effectiveWords.map((w) => w[0]).join('');
    if (
      (seriesWords.length >= 2 && codeLower === allInitials) ||
      (effectiveWords.length >= 2 && codeLower === contentInitials)
    ) {
      return true;
    }
  }

  // 2. 3+ character prefix of series name or first content word ("Disc" for "Discworld", "Mist" for "Mistborn")
  if (
    codeLower.length >= 3 &&
    (seriesCompact.startsWith(codeLower) || contentCompact.startsWith(codeLower))
  ) {
    return true;
  }

  // 3. 2-6 character ordered subsequence starting with first letter ("DW" for "Discworld", "MB" for "Mistborn", "SLA" for "Stormlight Archive")
  const looksLikeAcronymCase =
    /^[A-Z]{2,6}$/.test(rawCode) || /^[A-Z][a-z]?[A-Z][A-Za-z]{0,4}$/.test(rawCode);
  if (
    (!opts.spaceSeparated || looksLikeAcronymCase) &&
    codeLower.length >= 2 &&
    codeLower.length <= 6 &&
    (codeLower[0] === seriesCompact[0] || codeLower[0] === contentCompact[0]) &&
    isOrderedSubsequence(codeLower, seriesCompact)
  ) {
    return true;
  }

  // 4. 1-letter series code + zero-padded 2-digit number under a single-word series ("C01" under "Cradle", "D09" under "Discworld")
  if (
    !opts.spaceSeparated &&
    opts.isZeroPadded &&
    codeLower.length === 1 &&
    effectiveWords.length === 1 &&
    codeLower === effectiveWords[0]![0]
  ) {
    return true;
  }

  return false;
}

/**
 * Extracts a series abbreviation/code + book sequence prefix such as:
 * - "DW09 - Eric", "DW 09 - Eric", "DW-09 - Eric", "DW09", "[DW09] Eric" (under "Discworld")
 * - "WoT04 - The Shadow Rising", "HP1 - Philosopher's Stone", "C01 - Unsouled"
 * - Standalone zero-padded uppercase/CamelCase code + delimiter ("DW09 - Eric", "SA01 - Way of Kings")
 *   even without a matching parent folder, while protecting "WW2 - A History" and "Area 51".
 */
export function parseSeriesCodePrefixedStem(
  stem: string,
  parentFolderName?: string | null
): {
  title: string | null;
  series: string | null;
  sequence: string;
  matchedParentSeries: boolean;
} | null {
  const trimmed = stem.trim();
  if (!trimmed) return null;

  const parentTrim = parentFolderName?.trim() || null;

  const evaluateCandidate = (params: {
    code: string;
    rawNum: string;
    rawRemainder: string;
    hasDelim: boolean;
    spaceSeparated: boolean;
  }) => {
    const { code, rawNum, rawRemainder, hasDelim, spaceSeparated } = params;
    if (/^00\d/.test(rawNum)) return null;
    const num = Number.parseFloat(rawNum);
    if (!Number.isFinite(num) || num <= 0 || num > 200) return null;

    const codeLower = code.replace(/\./g, '').toLowerCase();
    if (!codeLower || NON_SERIES_CODE_PREFIXES.has(codeLower)) return null;

    const isZeroPadded = /^0[1-9]/.test(rawNum);
    const cleanedRemainder = rawRemainder.trim() ? cleanQueryTitle(rawRemainder) : '';
    const title =
      cleanedRemainder && !GENERIC_TRACK_STEM_REGEX.test(cleanedRemainder)
        ? cleanedRemainder
        : null;

    if (parentTrim && codeMatchesSeriesName(code, parentTrim, { spaceSeparated, isZeroPadded })) {
      return {
        title,
        series: parentTrim,
        sequence: String(num),
        matchedParentSeries: true,
      };
    }

    const looksLikeAcronymCase =
      /^[A-Z]{2,6}$/.test(code) || /^[A-Z][a-z]?[A-Z][A-Za-z]{0,4}$/.test(code);
    if (!spaceSeparated && hasDelim && isZeroPadded && looksLikeAcronymCase && title) {
      return {
        title,
        series: null,
        sequence: String(num),
        matchedParentSeries: false,
      };
    }

    return null;
  };

  // Pattern 0: Bracketed series code "[DW09] Eric", "(DW09) - Eric"
  const bracketed = trimmed.match(
    /^[([]\s*([A-Za-z]{1,6})\s*[-_.]?\s*(\d+(?:\.\d+)?)\s*[)\]]\s*(?:[-–—:_.]+\s*)?(.*)$/
  );
  if (bracketed?.[1] && bracketed[2]) {
    const res = evaluateCandidate({
      code: bracketed[1],
      rawNum: bracketed[2],
      rawRemainder: bracketed[3] ?? '',
      hasDelim: true,
      spaceSeparated: false,
    });
    if (res) return res;
  }

  // Pattern A: Attached letters + digits ("DW09 - Eric", "DW09", "WoT04 - Shadow", "HP1 - Stone", "Discworld09 - Eric")
  const attached = trimmed.match(
    /^([A-Za-z][A-Za-z.]{0,19}?)(\d+(?:\.\d+)?)(?:\s*[-–—:_.]+\s*(.+)|\s+([A-Za-z].+)|$)$/
  );
  if (attached?.[1] && attached[2]) {
    const res = evaluateCandidate({
      code: attached[1],
      rawNum: attached[2],
      rawRemainder: attached[3] ?? attached[4] ?? '',
      hasDelim: Boolean(attached[3]),
      spaceSeparated: false,
    });
    if (res) return res;
  }

  // Pattern B: Space or dash between code and digits ("DW 09 - Eric", "WoT 04 - Shadow", "DW-09 - Eric")
  // Only matches when parentFolderName confirms the code!
  if (parentTrim) {
    const separated = trimmed.match(
      /^([A-Za-z]{2,12})(?:\s+|[-_.]\s*)(\d+(?:\.\d+)?)(?:\s*[-–—:_.]+\s*(.+)|$)$/
    );
    if (separated?.[1] && separated[2]) {
      const res = evaluateCandidate({
        code: separated[1],
        rawNum: separated[2],
        rawRemainder: separated[3] ?? '',
        hasDelim: Boolean(separated[3]),
        spaceSeparated: true,
      });
      if (res) return res;
    }
  }

  return null;
}

function extractPureSequenceValue(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || /^00\d/.test(trimmed)) return null;

  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const n = Number.parseFloat(trimmed);
    return Number.isFinite(n) && n > 0 && n <= 200 ? String(n) : null;
  }

  if (
    /^(?:(?:books?|bk\.?|vols?\.?|volumes?|parts?|pts?\.?|tomes?|no\.?|number)\s*#?\s*|#\s*)(?:0*\d+(?:\.\d+)?(?:\s*(?:-|–|—|to|&)\s*0*\d+(?:\.\d+)?)?|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|XX|XIX|XVIII|XVII|XVI|XV|XIV|XIII|XII|XI|X|IX|VIII|VII|VI|V|IV|III|II|I)$/i.test(
      trimmed
    )
  ) {
    const norm = normalizeSequenceValue(trimmed);
    if (!norm) return null;
    const parts = norm.split('-').map((p) => Number.parseFloat(p));
    return parts.every((n) => Number.isFinite(n) && n > 0 && n <= 200) ? norm : null;
  }

  return null;
}

function knownAuthorsMatchDir(knownAuthors: string[] | undefined, dirName: string): boolean {
  if (!knownAuthors || knownAuthors.length === 0) return false;
  const validKnown = knownAuthors
    .map((a) => cleanAuthorNameForMatch(a).trim())
    .filter((a) => a.length > 0 && !PLACEHOLDER_AUTHOR_PATTERN.test(a));
  if (validKnown.length === 0) return false;

  const normDir = normalizeForMatch(dirName);
  const normFlippedDir = normalizeForMatch(cleanQueryAuthor(dirName) ?? dirName);
  return validKnown.some((author) => {
    const normA = normalizeForMatch(author);
    const normFlippedA = normalizeForMatch(cleanQueryAuthor(author) ?? author);
    return (
      (normA.length > 0 && (normA === normDir || normA === normFlippedDir)) ||
      (normFlippedA.length > 0 && (normFlippedA === normDir || normFlippedA === normFlippedDir))
    );
  });
}

function knownAuthorsContainDifferentAuthor(
  knownAuthors: string[] | undefined,
  dirName: string
): boolean {
  if (!knownAuthors || knownAuthors.length === 0) return false;
  const validKnown = knownAuthors
    .map((a) => cleanAuthorNameForMatch(a).trim())
    .filter((a) => a.length > 0 && !PLACEHOLDER_AUTHOR_PATTERN.test(a));
  if (validKnown.length === 0) return false;
  return !knownAuthorsMatchDir(validKnown, dirName);
}

function parseSeriesPrefixedFolder(
  folderName: string,
  parentFolderName: string
): { title: string | null; series: string; sequence: string | null } | null {
  const normFolder = normalizeForMatch(folderName);
  const normParent = normalizeForMatch(parentFolderName);
  if (!normParent || normParent.length < 3 || !normFolder.startsWith(normParent)) {
    return null;
  }

  const escapedWords = parentFolderName
    .trim()
    .split(/\s+/)
    .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (escapedWords.length === 0) return null;
  const prefixRegex = new RegExp(
    `^${escapedWords.join('[\\s_\\-–—.:]+')}(?:[\\s_\\-–—.:]+|$)`,
    'i'
  );
  const match = folderName.trim().match(prefixRegex);
  if (!match) return null;

  const remainder = folderName.trim().slice(match[0].length).trim();
  if (!remainder) return null;

  // Case 1: Remainder is pure sequence ("Book 04", "04", "#1")
  const pureSeq = normalizeSequenceValue(remainder);
  if (pureSeq) {
    return { title: null, series: parentFolderName.trim(), sequence: pureSeq };
  }

  // Case 2: Remainder is "<seq> <Book Title>" or "Book <seq> - <Book Title>"
  // e.g. "01 Homecoming", "01 - Homecoming", "Book 01: Homecoming", "#1 Homecoming"
  const seqAndTitle = remainder.match(
    /^(?:(?:book|bk\.?|vol\.?|volume|part|pt\.?)\s*#?\s*|#\s*)?0*(\d+(?:\.\d+)?)(?:\s*[-–—:_.]+\s*|\s+)(.+)$/i
  );
  if (seqAndTitle?.[1] && seqAndTitle[2] && !/^by\s+/i.test(seqAndTitle[2].trim())) {
    const num = Number.parseFloat(seqAndTitle[1]);
    const extractedTitle = cleanQueryTitle(seqAndTitle[2]);
    if (Number.isFinite(num) && num > 0 && num <= 200 && extractedTitle.length >= 2) {
      return {
        title: extractedTitle,
        series: parentFolderName.trim(),
        sequence: String(num),
      };
    }
  }

  return null;
}

function parseFilenameStem(
  rawStem: string,
  meaningfulDirs: string[],
  knownAuthors?: string[],
  seriesCandidateDir?: string | null
): {
  title: string | null;
  author: string | null;
  narrator: string | null;
  series: string | null;
  sequence: string | null;
  sequenceStrength: PathSequenceStrength | null;
  publishedYear: number | null;
  asin: string | null;
  abridged: boolean | null;
} {
  const tokens = extractInlineStemTokens(rawStem);
  let working = tokens.working;
  let author: string | null = null;
  let series: string | null = null;
  let sequence: string | null = null;
  let sequenceStrength: PathSequenceStrength | null = null;

  // 1. Check explicit "... by <Author>" suffix first so trailing author text isn't absorbed as a book title
  const byMatch = working.match(/^(.+?)\s+by\s+(.+)$/i);
  if (byMatch?.[1] && byMatch[2] && looksLikeAuthorSegment(byMatch[2])) {
    working = byMatch[1].trim();
    author = normalizePathPersonList(byMatch[2]);
  }

  // 2. Check series prefix or series-code prefix against the parent series folder BEFORE author dash-splitting
  //    (prevents "Discworld - 09 - Eric.m4b" from misclassifying "Discworld" as an author)
  const seriesPrefix = seriesCandidateDir
    ? parseSeriesPrefixedFolder(working, seriesCandidateDir)
    : null;
  if (seriesPrefix) {
    series = seriesPrefix.series;
    if (seriesPrefix.sequence) {
      sequence = seriesPrefix.sequence;
      sequenceStrength = 'strong';
    }
    if (seriesPrefix.title) {
      working = seriesPrefix.title;
    }
  } else {
    const codePrefix = parseSeriesCodePrefixedStem(working, seriesCandidateDir);
    if (codePrefix) {
      if (codePrefix.series) series = codePrefix.series;
      sequence = codePrefix.sequence;
      sequenceStrength = 'strong';
      working = codePrefix.title ?? '';
    }
  }

  // 3. Strip leading book index ("01 - ...", "Book 01 - ...", "01 Accidental Champion", "[09] Eric")
  if (working && !sequence) {
    const leading = stripLeadingIndexFromStem(working, seriesCandidateDir);
    working = leading.rest;
    if (leading.sequence) {
      sequence = leading.sequence;
      sequenceStrength = 'strong';
    }
  }

  // 4. Check "... - <Author>" or "<Author> - ..." when delimited with spaces around a dash
  if (!author && working) {
    const dashParts = working
      .split(/\s+[-–—]\s+/)
      .map((p) => p.trim())
      .filter(Boolean);
    if (dashParts.length >= 2) {
      const lastPart = dashParts[dashParts.length - 1]!;
      const beforeLast = dashParts.slice(0, -1).join(' - ').trim();
      const firstPart = dashParts[0]!;
      const afterFirst = dashParts.slice(1).join(' - ').trim();

      const normKnownAuthors = (knownAuthors ?? [])
        .map((a) => normalizeForMatch(cleanAuthorNameForMatch(a)))
        .filter(Boolean);
      const normMeaningfulDirs = meaningfulDirs.map((d) => normalizeForMatch(d));

      const lastMatchesKnown =
        normKnownAuthors.length > 0 &&
        normKnownAuthors.includes(normalizeForMatch(cleanQueryAuthor(lastPart) ?? lastPart));
      const firstMatchesKnown =
        normKnownAuthors.length > 0 &&
        normKnownAuthors.includes(normalizeForMatch(cleanQueryAuthor(firstPart) ?? firstPart));
      const firstMatchesParentDir =
        normMeaningfulDirs.length > 0 && normMeaningfulDirs.includes(normalizeForMatch(firstPart));

      const beforeLastHasSeries =
        parseParentheticalSeries(beforeLast).series !== null ||
        extractExplicitSequenceFromText(beforeLast) !== null;
      const afterFirstHasSeries =
        parseParentheticalSeries(afterFirst).series !== null ||
        extractExplicitSequenceFromText(afterFirst) !== null;

      if (
        looksLikeAuthorSegment(lastPart) &&
        (beforeLastHasSeries ||
          lastMatchesKnown ||
          looksLikeInitialedAuthorName(lastPart) ||
          looksLikeLastFirstAuthorName(lastPart))
      ) {
        working = beforeLast;
        author = normalizePathPersonList(lastPart);
      } else if (
        looksLikeAuthorSegment(firstPart) &&
        afterFirst.length >= 2 &&
        (firstMatchesKnown ||
          firstMatchesParentDir ||
          (afterFirstHasSeries &&
            (looksLikeInitialedAuthorName(firstPart) || looksLikeLastFirstAuthorName(firstPart))))
      ) {
        working = afterFirst;
        author = normalizePathPersonList(firstPart);
      }
    }
  }

  // 4. Extract parenthetical series "(Broken Universe #1)" or bare "(09)" from the title portion
  if (working) {
    const paren = parseParentheticalSeries(working);
    working = paren.title;
    if (paren.series) series = paren.series;
    if (paren.sequence) {
      sequence = paren.sequence;
      sequenceStrength = 'strong';
    }
  }

  const cleanedTitle = cleanQueryTitle(working);
  const title = cleanedTitle && !GENERIC_TRACK_STEM_REGEX.test(cleanedTitle) ? cleanedTitle : null;
  if (title && !sequence) {
    const explicit = extractExplicitSequenceFromText(title);
    if (explicit) {
      sequence = explicit;
      sequenceStrength = 'strong';
    } else {
      const trailing = extractTrailingBookNumber(title);
      if (trailing) {
        sequence = trailing;
        sequenceStrength = 'weak';
      }
    }
  } else if (!title && !sequence && working) {
    const pure = extractPureSequenceValue(working);
    if (pure) {
      sequence = pure;
      sequenceStrength = 'strong';
    }
  }

  return {
    title,
    author,
    narrator: tokens.narrator,
    series,
    sequence,
    sequenceStrength,
    publishedYear: tokens.publishedYear,
    asin: tokens.asin,
    abridged: tokens.abridged,
  };
}

/**
 * Extracts structured metadata cues (ASIN, title, author, narrator, series, sequence,
 * publish year, abridged) from a book's relative path and track filename(s).
 *
 * Accepts either a single primary track filename or an array of all track filenames in
 * the book group (enabling shared stem extraction on multi-part .m4b/.mp3 books).
 */
export function extractPathMetadataCues(
  relativePath: string | null | undefined,
  trackFilenamesOrPrimary?: string | string[] | null,
  knownAuthors?: string[]
): PathMetadataCues {
  const cues: PathMetadataCues = {
    asin: null,
    parentFolder: null,
    filenameTitle: null,
    filenameAuthor: null,
    filenameNarrator: null,
    filenameSeries: null,
    filenameSequence: null,
    filenameSequenceStrength: null,
    filenameYear: null,
    filenameAbridged: null,
    folderTitle: null,
    folderAuthor: null,
    folderNarrator: null,
    folderSeries: null,
    folderSequence: null,
    folderSequenceStrength: null,
    folderYear: null,
    folderAbridged: null,
  };

  const normalizedRel = (relativePath ?? '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  const rawSegments = normalizedRel ? normalizedRel.split('/').filter(Boolean) : [];

  const lastSeg = rawSegments[rawSegments.length - 1] ?? '';
  const relIsAudioFile =
    lastSeg.length > 0 && PATH_AUDIO_EXTENSIONS.has(extname(lastSeg).toLowerCase());
  const dirSegments = relIsAudioFile ? rawSegments.slice(0, -1) : rawSegments;

  // Resolve effective filename stem (single file OR shared multi-part stem)
  const trackFiles = Array.isArray(trackFilenamesOrPrimary)
    ? trackFilenamesOrPrimary.filter((f) => typeof f === 'string' && f.trim().length > 0)
    : trackFilenamesOrPrimary?.trim()
      ? [trackFilenamesOrPrimary.trim()]
      : relIsAudioFile
        ? [lastSeg]
        : [];

  let effectiveStem: string | null = null;
  if (trackFiles.length === 1) {
    const stem = stripAudioExtension(basename(trackFiles[0]!)).trim();
    if (stem && !GENERIC_TRACK_STEM_REGEX.test(stem)) {
      effectiveStem = stem;
    }
  } else if (trackFiles.length > 1) {
    effectiveStem = extractSharedMultiFileStem(trackFiles);
  }

  // Clean folder segments (skip leading-underscore/hidden/generic bucket folders & disc subdirs)
  const meaningfulDirs = dirSegments.filter((seg) => !isBucketOrHiddenSegment(seg));
  const immediateParentDir = relIsAudioFile
    ? (meaningfulDirs[meaningfulDirs.length - 1] ?? null)
    : meaningfulDirs.length >= 2
      ? (meaningfulDirs[meaningfulDirs.length - 2] ?? null)
      : null;
  cues.parentFolder = immediateParentDir;

  // 1. Parse filename stem
  let filenameAsin: string | null = null;
  if (effectiveStem) {
    const parsedFn = parseFilenameStem(
      effectiveStem,
      meaningfulDirs,
      knownAuthors,
      immediateParentDir
    );
    cues.filenameTitle = parsedFn.title;
    cues.filenameAuthor = parsedFn.author;
    cues.filenameNarrator = parsedFn.narrator;
    cues.filenameSeries = parsedFn.series;
    cues.filenameSequence = parsedFn.sequence;
    cues.filenameSequenceStrength = parsedFn.sequenceStrength;
    cues.filenameYear = parsedFn.publishedYear;
    cues.filenameAbridged = parsedFn.abridged;
    filenameAsin = parsedFn.asin;
  } else if (trackFiles.length > 0) {
    // Still check embedded ASIN in raw track filename(s) even if stem was generic
    for (const f of trackFiles) {
      const found = extractEmbeddedAsin(f);
      if (found) {
        filenameAsin = found;
        break;
      }
    }
  }

  // 2. Parse folder hierarchy
  let folderAsin: string | null = null;
  if (meaningfulDirs.length >= 1) {
    if (relIsAudioFile) {
      // Standalone file inside folders:
      // - Depth >= 2: Author/.../Series/Book.m4b (preserves immediate parent as series)
      // - Depth === 1: Author/Book.m4b OR Series/Book.m4b (disambiguated!)
      if (meaningfulDirs.length >= 2) {
        const firstDir = meaningfulDirs[0]!;
        const lastDir = meaningfulDirs[meaningfulDirs.length - 1]!;
        const candidateAuthor = normalizePathPersonList(firstDir);
        if (candidateAuthor && looksLikeAuthorSegment(candidateAuthor)) {
          cues.folderAuthor = candidateAuthor;
        }
        cues.folderSeries = lastDir;
      } else {
        const onlyDir = meaningfulDirs[0]!;
        const normOnly = normalizeForMatch(onlyDir);
        const normFnSeries = normalizeForMatch(cues.filenameSeries);
        const fnSeriesPrefix =
          effectiveStem !== null ? parseSeriesPrefixedFolder(effectiveStem, onlyDir) : null;
        const fnCodePrefix =
          effectiveStem !== null ? parseSeriesCodePrefixedStem(effectiveStem, onlyDir) : null;
        const fnStartsWithDir =
          fnSeriesPrefix !== null || Boolean(fnCodePrefix?.matchedParentSeries);
        const fnHasDifferentAuthor =
          (Boolean(cues.filenameAuthor) && normalizeForMatch(cues.filenameAuthor) !== normOnly) ||
          knownAuthorsContainDifferentAuthor(knownAuthors, onlyDir);

        const onlyDirIsSeries =
          (normFnSeries.length > 0 && normOnly === normFnSeries) ||
          fnStartsWithDir ||
          SERIES_FOLDER_SUFFIX_REGEX.test(onlyDir) ||
          (Boolean(cues.filenameSequence) && fnHasDifferentAuthor);

        if (onlyDirIsSeries) {
          cues.folderSeries = onlyDir;
          if (fnSeriesPrefix) {
            if (fnSeriesPrefix.title && !cues.filenameSeries) {
              cues.filenameTitle = fnSeriesPrefix.title;
            }
            if (fnSeriesPrefix.sequence && !cues.filenameSequence) {
              cues.filenameSequence = fnSeriesPrefix.sequence;
              cues.filenameSequenceStrength = 'strong';
            }
          }
        } else if (looksLikeAuthorSegment(onlyDir)) {
          cues.folderAuthor = normalizePathPersonList(onlyDir);
        }
      }
    } else {
      // Folder-based book
      const bookDir = meaningfulDirs[meaningfulDirs.length - 1]!;
      const parentDir =
        meaningfulDirs.length >= 2 ? meaningfulDirs[meaningfulDirs.length - 2]! : null;
      const grandParentDir =
        meaningfulDirs.length >= 3 ? meaningfulDirs[meaningfulDirs.length - 3]! : null;

      // Extract inline folder tokens first ({Narrator}, [ASIN], (2025), (Unabridged)/(Abridged))
      const folderTokens = extractInlineStemTokens(bookDir);
      folderAsin = folderTokens.asin;
      cues.folderNarrator = folderTokens.narrator;
      cues.folderYear = folderTokens.publishedYear;
      cues.folderAbridged = folderTokens.abridged;

      const parentMatchesKnownAuthor =
        meaningfulDirs.length === 2 &&
        parentDir !== null &&
        knownAuthorsMatchDir(knownAuthors, parentDir);

      const parsedSeriesFolder =
        parentDir && !parentMatchesKnownAuthor
          ? parseSeriesPrefixedFolder(folderTokens.working, parentDir)
          : null;
      const parsedSeriesCodeFolder = !parsedSeriesFolder
        ? parseSeriesCodePrefixedStem(
            folderTokens.working,
            parentMatchesKnownAuthor ? null : parentDir
          )
        : null;
      const pureFolderSeq =
        !parsedSeriesFolder && !parsedSeriesCodeFolder && parentDir && !parentMatchesKnownAuthor
          ? extractPureSequenceValue(folderTokens.working)
          : null;

      if (parsedSeriesFolder) {
        cues.folderSeries = parsedSeriesFolder.series;
        cues.folderSequence = parsedSeriesFolder.sequence;
        cues.folderSequenceStrength = parsedSeriesFolder.sequence ? 'strong' : null;
        cues.folderTitle = parsedSeriesFolder.title;
        if (grandParentDir && looksLikeAuthorSegment(grandParentDir)) {
          cues.folderAuthor = normalizePathPersonList(grandParentDir);
        }
      } else if (parsedSeriesCodeFolder?.matchedParentSeries) {
        cues.folderSeries = parsedSeriesCodeFolder.series;
        cues.folderSequence = parsedSeriesCodeFolder.sequence;
        cues.folderSequenceStrength = 'strong';
        if (parsedSeriesCodeFolder.title) {
          const parsedRemainder = parseFilenameStem(
            parsedSeriesCodeFolder.title,
            meaningfulDirs.slice(0, -1),
            knownAuthors
          );
          cues.folderTitle = parsedRemainder.title ?? parsedSeriesCodeFolder.title;
          if (parsedRemainder.author) cues.folderAuthor = parsedRemainder.author;
        } else {
          cues.folderTitle = null;
        }
        if (!cues.folderAuthor && grandParentDir && looksLikeAuthorSegment(grandParentDir)) {
          cues.folderAuthor = normalizePathPersonList(grandParentDir);
        }
      } else if (pureFolderSeq && parentDir) {
        // Pure-sequence folder inside a parent folder ("Discworld/09", "Discworld/Book 09", "Discworld/#9")
        cues.folderSeries = parentDir;
        cues.folderSequence = pureFolderSeq;
        cues.folderSequenceStrength = 'strong';
        cues.folderTitle = null;
        if (grandParentDir && looksLikeAuthorSegment(grandParentDir)) {
          cues.folderAuthor = normalizePathPersonList(grandParentDir);
        }
      } else {
        const confirmedSeriesForLeading =
          meaningfulDirs.length >= 3 && parentDir
            ? parentDir
            : parentDir &&
                cues.filenameSeries &&
                normalizeForMatch(parentDir) === normalizeForMatch(cues.filenameSeries)
              ? parentDir
              : null;

        let folderWorking = folderTokens.working;
        if (parsedSeriesCodeFolder) {
          cues.folderSequence = parsedSeriesCodeFolder.sequence;
          cues.folderSequenceStrength = 'strong';
          folderWorking = parsedSeriesCodeFolder.title ?? '';
        } else {
          const leading = stripLeadingIndexFromStem(folderWorking, confirmedSeriesForLeading);
          folderWorking = leading.rest;
          if (leading.sequence) {
            cues.folderSequence = leading.sequence;
            cues.folderSequenceStrength = 'strong';
          }
        }

        // Also check parenthetical series or author delimiter inside book folder name itself
        // e.g. "Homecoming (Broken Universe #1) - D.K. Landtroop"
        const folderParsed = parseFilenameStem(
          folderWorking,
          meaningfulDirs.slice(0, -1),
          knownAuthors
        );
        if (folderParsed.series) cues.folderSeries = folderParsed.series;
        if (folderParsed.sequence && !cues.folderSequence) {
          cues.folderSequence = folderParsed.sequence;
          cues.folderSequenceStrength = folderParsed.sequenceStrength;
        }
        if (folderParsed.author) cues.folderAuthor = folderParsed.author;
        cues.folderTitle = folderParsed.title;

        if (meaningfulDirs.length >= 3) {
          if (!cues.folderAuthor) {
            const authorDir = meaningfulDirs[meaningfulDirs.length - 3]!;
            const candidateAuthor = normalizePathPersonList(authorDir);
            if (candidateAuthor && looksLikeAuthorSegment(candidateAuthor)) {
              cues.folderAuthor = candidateAuthor;
            }
          }
          if (!cues.folderSeries && parentDir) {
            cues.folderSeries = parentDir;
          }
        } else if (meaningfulDirs.length === 2 && parentDir) {
          const normParent = normalizeForMatch(parentDir);
          const normFnSeries = normalizeForMatch(cues.filenameSeries);
          const normFolderSeries = normalizeForMatch(cues.folderSeries);
          const hasExplicitDifferentAuthor =
            (Boolean(cues.filenameAuthor) &&
              normalizeForMatch(cues.filenameAuthor) !== normParent) ||
            (Boolean(cues.folderAuthor) && normalizeForMatch(cues.folderAuthor) !== normParent) ||
            knownAuthorsContainDifferentAuthor(knownAuthors, parentDir);

          const parentIsSeries =
            (normFnSeries.length > 0 && normParent === normFnSeries) ||
            (normFolderSeries.length > 0 && normParent === normFolderSeries) ||
            SERIES_FOLDER_SUFFIX_REGEX.test(parentDir) ||
            (Boolean(cues.folderSequence || cues.filenameSequence) && hasExplicitDifferentAuthor);

          if (parentIsSeries) {
            cues.folderSeries = parentDir;
          } else if (!cues.folderAuthor && looksLikeAuthorSegment(parentDir)) {
            cues.folderAuthor = normalizePathPersonList(parentDir);
          }
        }
      }
    }
  }

  cues.asin = filenameAsin ?? folderAsin ?? extractEmbeddedAsin(normalizedRel);
  return cues;
}

function selectPreferredPathSequence(cues: PathMetadataCues): string | null {
  if (cues.filenameSequence && cues.folderSequence) {
    if (cues.folderSequenceStrength === 'strong' && cues.filenameSequenceStrength !== 'strong') {
      return cues.folderSequence;
    }
    return cues.filenameSequence;
  }
  return cues.filenameSequence ?? cues.folderSequence ?? null;
}

function titleMatchesSeriesOrSeriesNumber(title: string, series: string): boolean {
  const normTitle = normalizeForMatch(title);
  const normSeries = normalizeForMatch(series);
  if (!normTitle || !normSeries || normSeries.length < 3) return false;
  if (normTitle === normSeries) return true;
  if (
    normTitle.startsWith(`${normSeries} `) &&
    /^(?:(?:book|bk|vol|volume|part|pt|tome)\s+)?\d+(?:\.\d+)?$/.test(
      normTitle.slice(normSeries.length + 1).trim()
    )
  ) {
    return true;
  }
  return false;
}

/**
 * Resolves unified scanner fallback metadata (title, author, narrator, series, sequence,
 * publishedYear, ASIN, abridged) from a book's folder path and track filename(s).
 */
export function resolvePathFallbackMetadata(opts: {
  relativePath: string;
  trackFilenames?: string[];
  isSingleFile?: boolean;
  knownAuthors?: string[];
}): ResolvedPathFallback {
  const cues = extractPathMetadataCues(opts.relativePath, opts.trackFilenames, opts.knownAuthors);

  const normalizedRel = opts.relativePath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  const rawLastSeg = basename(normalizedRel);
  const rawStem = stripAudioExtension(rawLastSeg) || rawLastSeg;

  const series = cues.filenameSeries ?? cues.folderSeries ?? null;
  const seriesIndex = selectPreferredPathSequence(cues);
  const author = cues.filenameAuthor ?? cues.folderAuthor ?? null;
  const narrator = cues.filenameNarrator ?? cues.folderNarrator ?? null;
  const publishedYear = cues.filenameYear ?? cues.folderYear ?? null;
  const asin = cues.asin;
  const abridged = cues.filenameAbridged ?? cues.folderAbridged ?? null;

  // Choose the cleanest title from filename vs folder vs synthesized series+number / raw stem
  let title: string | null = null;
  if (cues.filenameTitle && cues.folderTitle) {
    const fnIsSeriesPlaceholder =
      series !== null && titleMatchesSeriesOrSeriesNumber(cues.filenameTitle, series);
    const folderIsSeriesPlaceholder =
      series !== null && titleMatchesSeriesOrSeriesNumber(cues.folderTitle, series);

    if (folderIsSeriesPlaceholder && !fnIsSeriesPlaceholder) {
      title = cues.filenameTitle;
    } else if (fnIsSeriesPlaceholder && !folderIsSeriesPlaceholder) {
      title = cues.folderTitle;
    } else if (
      cues.filenameSeries ||
      cues.filenameAuthor ||
      cues.filenameNarrator ||
      cues.filenameYear
    ) {
      // Filename had rich structured metadata (e.g. "Homecoming (Broken Universe #1) - D.K. Landtroop")
      title = cues.filenameTitle;
    } else {
      title = cues.folderTitle;
    }
  } else if (cues.folderTitle || cues.filenameTitle) {
    title = cues.folderTitle ?? cues.filenameTitle;
  } else if (series && seriesIndex) {
    title = `${series} Book ${seriesIndex}`;
  } else {
    title = cleanQueryTitle(rawStem) || rawStem;
  }

  if (!title?.trim()) {
    title = cleanQueryTitle(rawStem) || rawStem;
  }

  const hasDistinctBookTitle =
    series !== null &&
    title.trim().length >= 2 &&
    !titleMatchesSeriesOrSeriesNumber(title, series) &&
    normalizeForMatch(title) !== normalizeForMatch(series);

  return {
    title: title.trim(),
    author,
    narrator,
    series,
    seriesIndex,
    publishedYear,
    asin,
    abridged,
    hasDistinctBookTitle,
    cues,
  };
}

/**
 * Returns true when an embedded audio `title` tag is merely a placeholder repeating the
 * series name or "<Series> <Book #>" (e.g. "Broken Universe 01") while the book's path
 * and filename unambiguously identify a distinct book title ("Homecoming") in that series.
 */
export function isSeriesPlaceholderTitle(
  embeddedTitle: string | null | undefined,
  fallback: ResolvedPathFallback
): boolean {
  if (
    !embeddedTitle ||
    !fallback.hasDistinctBookTitle ||
    !fallback.series ||
    !fallback.seriesIndex
  ) {
    return false;
  }
  const normEmbedded = normalizeForMatch(embeddedTitle);
  const normSeries = normalizeForMatch(fallback.series);
  const normSeq = normalizeSequenceValue(fallback.seriesIndex);
  if (!normEmbedded || normSeries.length < 3 || !normSeq) return false;

  if (normEmbedded === normSeries) return true;

  if (normEmbedded.startsWith(`${normSeries} `)) {
    const rest = normEmbedded.slice(normSeries.length + 1).trim();
    if (rest === normSeq) return true;
    const explicitRest = rest.match(/^(?:book|bk|vol|volume|part|pt|tome)\s+(.+)$/);
    if (explicitRest?.[1] && normalizeSequenceValue(explicitRest[1]) === normSeq) {
      return true;
    }
  }

  return false;
}
