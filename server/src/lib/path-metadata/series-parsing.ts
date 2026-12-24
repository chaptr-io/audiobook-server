import { cleanQueryTitle, normalizeForMatch, normalizeSequenceValue } from './normalize';
import { GENERIC_TRACK_STEM_REGEX } from './types-and-patterns';

const TRAILING_SERIES_INNER_REGEX =
  /^([^()[\]]+?)(?:\s*,\s*|\s+)(?:(?:book|bk\.?|vol\.?|volume|part|pt\.?|tome)\s*#?\s*|#\s*)(\d+(?:\.\d+)?(?:\s*[-–—]\s*\d+(?:\.\d+)?)?)$/i;
const BOOK_OF_INNER_REGEX =
  /^(?:book|bk\.?|vol\.?|volume|part)\s*#?\s*(\d+(?:\.\d+)?)\s+(?:of|in)\s+(?:the\s+)?([^()[\]]+?)$/i;
const BARE_NUM_INNER_REGEX = /^([^()[\]]+?)\s+(\d+(?:\.\d+)?)$/;
const BARE_SEQ_ONLY_INNER_REGEX =
  /^(?:(?:book|bk\.?|vol\.?|volume|part|pt\.?|tome)\s*#?\s*|#\s*)?(\d+(?:\.\d+)?(?:\s*[-–—]\s*\d+(?:\.\d+)?)?)$/i;
const PART_OF_TOTAL_INNER_REGEX =
  /^(?:(?:part|pt\.?|disc|disk|cd|track|trk|file|segment|seg\.?|side)\s*#?\s*)?\d+(?:\.\d+)?\s*(?:of|\/)\s*\d+$/i;

function extractTrailingBracketSuffix(input: string): { title: string; inner: string } | null {
  const lastChar = input[input.length - 1];
  if (lastChar !== ')' && lastChar !== ']') return null;
  const openChar = lastChar === ')' ? '(' : '[';
  const openIdx = input.lastIndexOf(openChar);
  if (openIdx <= 0) return null;
  const innerRaw = input.slice(openIdx + 1, input.length - 1);
  if (/[()[\]]/.test(innerRaw)) return null;
  const title = input.slice(0, openIdx).trim();
  const inner = innerRaw.trim();
  if (!title || !inner) return null;
  return { title, inner };
}

export function parseParentheticalSeries(rawTitle: string): {
  title: string;
  series: string | null;
  sequence: string | null;
} {
  const trimmed = rawTitle.trim();
  if (!trimmed) return { title: '', series: null, sequence: null };

  const suffix = extractTrailingBracketSuffix(trimmed);
  if (!suffix) {
    return { title: trimmed, series: null, sequence: null };
  }
  const { title, inner } = suffix;

  // Multi-part/disc indicators like "(1 of 6)", "(Part 1 of 6)", "(Disc 2 of 5)", "(1/6)"
  // are split-file part counts, never a series name + book number.
  if (PART_OF_TOTAL_INNER_REGEX.test(inner)) {
    return { title: trimmed, series: null, sequence: null };
  }

  // "Homecoming (Broken Universe #1)" or "Homecoming (Broken Universe, Book 1)" or "Homecoming [Broken Universe Book 01]"
  const trailingSeriesMatch = inner.match(TRAILING_SERIES_INNER_REGEX);
  if (trailingSeriesMatch?.[1] && trailingSeriesMatch[2]) {
    const series = trailingSeriesMatch[1].replace(/[,:\-–—]+$/, '').trim();
    const sequence = normalizeSequenceValue(trailingSeriesMatch[2]);
    if (title.length >= 2 && series.length >= 2) {
      return { title, series, sequence };
    }
  }

  // "Homecoming (Book 1 of Broken Universe)" / "Homecoming (Book 1 in the Broken Universe Series)"
  const bookOfMatch = inner.match(BOOK_OF_INNER_REGEX);
  if (bookOfMatch?.[1] && bookOfMatch[2]) {
    const sequence = normalizeSequenceValue(bookOfMatch[1]);
    const series = bookOfMatch[2].replace(/\s+series$/i, '').trim();
    if (/^\d+$/.test(series)) {
      // "(Book 1 of 10)" — numeric total count, not a series name
      return title.length >= 2 && sequence
        ? { title, series: null, sequence }
        : { title: trimmed, series: null, sequence: null };
    }
    if (title.length >= 2 && series.length >= 2) {
      return { title, series, sequence };
    }
  }

  // "Homecoming (Broken Universe 1)"
  const bareNumMatch = inner.match(BARE_NUM_INNER_REGEX);
  if (bareNumMatch?.[1] && bareNumMatch[2]) {
    const series = bareNumMatch[1].replace(/[,:\-–—]+$/, '').trim();
    const num = Number.parseFloat(bareNumMatch[2]);
    if (title.length >= 2 && series.length >= 2 && Number.isFinite(num) && num > 0 && num <= 200) {
      return { title, series, sequence: String(num) };
    }
  }

  // "Eric (Book 09)", "Eric (#9)", "Eric [Vol. 9]", "Eric (09)", "Eric [9]"
  const bareSeqOnlyMatch = inner.match(BARE_SEQ_ONLY_INNER_REGEX);
  if (bareSeqOnlyMatch?.[1]) {
    const rawSeq = bareSeqOnlyMatch[1].trim();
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

function parseValidSequenceRange(rawStart: string, rawEnd: string): string | null {
  if (/^00\d/.test(rawStart) || /^00\d/.test(rawEnd)) return null;
  const start = Number.parseFloat(rawStart);
  const end = Number.parseFloat(rawEnd);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  if (start <= 0 || end <= start || end > 200) return null;
  return `${start}-${end}`;
}

export function stripLeadingIndexFromStem(
  stem: string,
  confirmedSeriesName?: string | null
): { rest: string; sequence: string | null } {
  const trimmed = stem.trim();

  // "[09] Eric", "(09) - Eric", "[Book 09] Eric", "(#9) Eric", "[01-03] Legion"
  const bracketPrefix = trimmed.match(
    /^[([]\s*(?:(?:books?|bk\.?|vol\.?|volumes?|parts?|pt\.?|tome)\s*#?\s*|#\s*)?0*(\d+(?:\.\d+)?)(?:\s*[-–—]\s*0*(\d+(?:\.\d+)?))?\s*[)\]]\s*(?:(?:[-–—:_]+|\.(?!\d))+\s*)?(.+)$/i
  );
  if (bracketPrefix?.[1] && bracketPrefix[3] && !/^00\d/.test(bracketPrefix[1])) {
    const rest = bracketPrefix[3].trim();
    if (rest.length >= 2) {
      if (bracketPrefix[2]) {
        const range = parseValidSequenceRange(bracketPrefix[1], bracketPrefix[2]);
        if (range) return { rest, sequence: range };
      } else {
        const num = Number.parseFloat(bracketPrefix[1]);
        if (Number.isFinite(num) && num > 0 && num <= 200) {
          return { rest, sequence: String(num) };
        }
      }
    }
  }

  // "01-03 Legion...", "1-3 - Complete Trilogy", "Books 1-3: Legion"
  // Require no spaces around the dash for bare leading ranges so "01 - 12 Rules for Life"
  // isn't misread as range 1-12; allow spaces around the dash when prefixed by Book(s)/Vol(s)/#.
  const explicitRange = trimmed.match(
    /^(?:(?:books?|bk\.?|vol\.?|volumes?|parts?|pt\.?)\s*#?\s*|#\s*)0*(\d+(?:\.\d+)?)\s*[-–—]\s*0*(\d+(?:\.\d+)?)(?:\s*(?:[-–—:_]+|\.(?!\d))+\s*|\s+(?=\p{L}))(.+)$/iu
  );
  if (explicitRange?.[1] && explicitRange[2] && explicitRange[3]) {
    const range = parseValidSequenceRange(explicitRange[1], explicitRange[2]);
    if (range) return { rest: explicitRange[3].trim(), sequence: range };
  }

  const bareRange = trimmed.match(
    /^0*(\d+(?:\.\d+)?)[-–—]0*(\d+(?:\.\d+)?)(?:\s*(?:[-–—:_]+|\.(?!\d))+\s*|\s+(?=\p{L}))(.+)$/u
  );
  if (bareRange?.[1] && bareRange[2] && bareRange[3]) {
    const range = parseValidSequenceRange(bareRange[1], bareRange[2]);
    if (range) return { rest: bareRange[3].trim(), sequence: range };
  }

  // "01 - Homecoming", "01. Homecoming", "01_Homecoming", "2.5 - Secret History"
  // Do not treat "." followed by a digit as a delimiter (so "01.5 Title" stays decimal 1.5).
  const numDelim = trimmed.match(/^0*(\d+(?:\.\d+)?)\s*(?:[-–—_]+|\.(?!\d))+\s*(.+)$/);
  if (numDelim?.[1] && numDelim[2]) {
    const num = Number.parseFloat(numDelim[1]);
    if (Number.isFinite(num) && num > 0 && num <= 200) {
      return { rest: numDelim[2].trim(), sequence: String(num) };
    }
  }

  // "Book 01 - Homecoming", "Book 1: Homecoming", "#01 Homecoming", "Book 1.5 Title"
  const bookPrefix = trimmed.match(
    /^(?:(?:book|bk\.?|vol\.?|volume|part|pt\.?)\s*#?\s*|#\s*)0*(\d+(?:\.\d+)?)\s*(?:(?:[-–—:_]+|\.(?!\d))+\s*|\s+)(.+)$/i
  );
  if (bookPrefix?.[1] && bookPrefix[2]) {
    const num = Number.parseFloat(bookPrefix[1]);
    if (Number.isFinite(num) && num > 0 && num <= 200) {
      return { rest: bookPrefix[2].trim(), sequence: String(num) };
    }
  }

  // Zero-padded "01 Accidental Champion", "01.5 Death & Faxes", "0.5 Secret History"
  // (space without dash — avoids "12 Rules for Life")
  const zeroSpace = trimmed.match(/^(?:0([1-9](?:\.\d+)?)|(0\.\d+))\s+(\p{L}.+)$/u);
  const zeroRaw = zeroSpace?.[1] ?? zeroSpace?.[2];
  if (zeroRaw && zeroSpace?.[3]) {
    const num = Number.parseFloat(zeroRaw);
    if (Number.isFinite(num) && num > 0 && num <= 200) {
      return { rest: zeroSpace[3].trim(), sequence: String(num) };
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

const SERIES_PREFIX_DELIM_RE = /[\s_\-–—.:]/;

function matchSeriesPrefixLinear(folder: string, parent: string): number | null {
  const tokens = parent
    .split(/[\s_\-–—.:]+/)
    .map((t) => t.toLowerCase())
    .filter((t) => t.length > 0);
  if (tokens.length === 0) return null;

  const lowerFolder = folder.toLowerCase();
  let pos = 0;

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    if (i > 0) {
      const sepStart = pos;
      while (pos < lowerFolder.length && SERIES_PREFIX_DELIM_RE.test(lowerFolder[pos]!)) {
        pos++;
      }
      if (pos === sepStart) return null;
    }
    if (!lowerFolder.startsWith(token, pos)) return null;
    pos += token.length;
  }

  if (pos < lowerFolder.length) {
    const delimStart = pos;
    while (pos < lowerFolder.length && SERIES_PREFIX_DELIM_RE.test(lowerFolder[pos]!)) {
      pos++;
    }
    if (pos === delimStart) return null;
  }

  return pos;
}

export function parseSeriesPrefixedFolder(
  folderName: string,
  parentFolderName: string
): { title: string | null; series: string; sequence: string | null } | null {
  const normFolder = normalizeForMatch(folderName);
  const normParent = normalizeForMatch(parentFolderName);
  if (!normParent || normParent.length < 3 || !normFolder.startsWith(normParent)) {
    return null;
  }

  const trimmedFolder = folderName.trim().normalize('NFC');
  const trimmedParent = parentFolderName.trim().normalize('NFC');
  const consumed = matchSeriesPrefixLinear(trimmedFolder, trimmedParent);
  if (consumed === null) return null;

  const remainder = trimmedFolder.slice(consumed).trim();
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
