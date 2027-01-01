import { extname } from 'node:path';
import { getEbookExtension } from '../ebook-formats';
import {
  AUTHOR_ROLE_SUFFIX_PATTERN,
  CODE_TITLE_TAG_PATTERN,
  DISC_FOLDER_REGEX,
  EMBEDDED_BRACKET_ASIN_REGEX,
  EMBEDDED_LABELED_ASIN_REGEX,
  EXPLICIT_PART_ORDINAL_BOOK_REGEX,
  EXPLICIT_PART_SEQ_NUM_REGEX,
  EXPLICIT_PART_SEQ_RANGE_REGEX,
  EXPLICIT_PART_SEQ_ROMAN_MULTI_REGEX,
  EXPLICIT_PART_SEQ_ROMAN_ONE_REGEX,
  EXPLICIT_PART_SEQ_WORD_REGEX,
  EXPLICIT_PRIMARY_ORDINAL_BOOK_REGEX,
  EXPLICIT_PRIMARY_SEQ_NUM_REGEX,
  EXPLICIT_PRIMARY_SEQ_RANGE_REGEX,
  EXPLICIT_PRIMARY_SEQ_ROMAN_MULTI_REGEX,
  EXPLICIT_PRIMARY_SEQ_ROMAN_ONE_REGEX,
  EXPLICIT_PRIMARY_SEQ_WORD_REGEX,
  GENERIC_BUCKET_FOLDERS,
  NOISE_BRACKET_TAG_REGEX,
  PAREN_NARRATOR_REGEX,
  PATH_AUDIO_EXTENSIONS,
  PLACEHOLDER_AUTHOR_PATTERN,
  PLACEHOLDER_TITLE_PATTERN,
  ROMAN_NUMERALS,
  STUDIO_OR_PUBLISHER_AUTHOR_PATTERN,
  TRAILING_YEAR_BRACKET_REGEX,
  WORD_NUMBERS,
} from './types-and-patterns';

/**
 * Normalizes text for fuzzy title/author/series comparisons.
 * Strips diacritics, edition tags like "(Unabridged)", removes punctuation (preserving
 * decimal points between digits), and strips leading zeros on numbers ("04" -> "4").
 */
export function normalizeForMatch(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/ø/g, 'o')
    .replace(/ł/g, 'l')
    .replace(/æ/g, 'ae')
    .replace(/œ/g, 'oe')
    .replace(/\((?:unabridged|abridged)\)/gi, ' ')
    .replace(/['’`]/g, '')
    .replace(/(\d)\.(\d)/g, '$1__dot__$2')
    .replace(/[^\p{L}\p{N}_\s]+/gu, ' ')
    .replace(/__dot__/g, '.')
    .replace(/_/g, ' ')
    .replace(/\b0+(\d+(?:\.\d+)?)\b/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokenizeForMatch(raw: string | null | undefined, minLength = 1): Set<string> {
  const norm = normalizeForMatch(raw);
  if (!norm) return new Set();
  return new Set(norm.split(' ').filter((t) => t.length >= minLength));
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

export function isStudioOrPublisherAuthorTag(raw: string | null | undefined): boolean {
  if (!raw) return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  return STUDIO_OR_PUBLISHER_AUTHOR_PATTERN.test(trimmed);
}

export function isPlaceholderTitleTag(raw: string | null | undefined): boolean {
  if (!raw) return true;
  const trimmed = raw.trim();
  if (!trimmed) return true;
  return PLACEHOLDER_TITLE_PATTERN.test(trimmed) || CODE_TITLE_TAG_PATTERN.test(trimmed);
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

export function extractTrailingBookNumber(raw: string | null | undefined): string | null {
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

export function isPathBookMediaFile(filenameOrPath: string): boolean {
  const trimmed = filenameOrPath.trim();
  if (!trimmed) return false;
  if (getEbookExtension(trimmed) !== null) return true;
  const ext = extname(trimmed).toLowerCase();
  return ext.length > 0 && PATH_AUDIO_EXTENSIONS.has(ext) && trimmed.length > ext.length;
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

export function stripBookMediaExtension(filename: string): string {
  let current = filename;
  // Strip stacked audio/ebook extensions (e.g. "Book.m4b.mp4" or "Book.fb2.zip" -> "Book")
  for (let i = 0; i < 2; i++) {
    const ebookExt = getEbookExtension(current);
    if (ebookExt && current.length > ebookExt.length) {
      current = current.slice(0, -ebookExt.length);
      continue;
    }
    const ext = extname(current).toLowerCase();
    if (!PATH_AUDIO_EXTENSIONS.has(ext) || current.length <= ext.length) break;
    current = current.slice(0, -ext.length);
  }
  return current;
}

export function normalizeDotOrUnderscoreStem(raw: string): string {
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

  s = stripBookMediaExtension(s);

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
  // while leaving codes like "007", decimals like "0.5", hyphenations like "Catch-22",
  // and all-caps designators like "CV-01" / "SCP-01" untouched.
  const hasLowercase = /[a-z]/.test(s);
  s = s.replace(
    /(^|[\s\-:,/(])0([1-9](?:\.\d+)?)(?=$|[\s\-:,/)])/g,
    (match, prefix: string, num: string, offset: number, full: string) => {
      if (prefix === '-') {
        const beforeHyphen = full.slice(0, offset);
        const codeMatch = beforeHyphen.match(/(?:^|[\s:,/(])([A-Z]{1,4})$/);
        if (
          codeMatch?.[1] &&
          !/^(?:BOOK|BK|VOL|PART|PT|TOME|NO)$/i.test(codeMatch[1]) &&
          (hasLowercase || codeMatch[1].length <= 3)
        ) {
          return match;
        }
      }
      return `${prefix}${num}`;
    }
  );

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
    /^\p{L}[\p{L}'-]{1,24}$/u.test(parts[0]) &&
    /^(?:\p{L}\.(?:\s*\p{L}\.)*|\p{L}[\p{L}'\-.]{0,20}(?:\s+\p{L}[\p{L}'\-.]{0,20})?)$/u.test(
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

export function isBucketOrHiddenSegment(segment: string): boolean {
  const trimmed = segment.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith('_') || trimmed.startsWith('.')) return true;
  if (DISC_FOLDER_REGEX.test(trimmed)) return true;
  return GENERIC_BUCKET_FOLDERS.has(trimmed.toLowerCase());
}

export function looksLikeAuthorSegment(raw: string): boolean {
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
  return /\p{L}{2,}/u.test(cleaned);
}

export function looksLikeInitialedAuthorName(raw: string): boolean {
  const cleaned = raw.trim();
  if (!looksLikeAuthorSegment(cleaned)) return false;
  return /^(?:\p{Lu}\.\s*){1,3}\p{Lu}[\p{L}'-]+$/u.test(cleaned);
}

export function looksLikeLastFirstAuthorName(raw: string): boolean {
  const cleaned = raw.trim();
  if (!cleaned.includes(',')) return false;
  return flipLastFirstIfUnambiguous(cleaned) !== null;
}

export function extractPureSequenceValue(raw: string): string | null {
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

export function knownAuthorsMatchDir(knownAuthors: string[] | undefined, dirName: string): boolean {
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

export function knownAuthorsContainDifferentAuthor(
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
