import {
  cleanAuthorNameForMatch,
  cleanQueryAuthor,
  cleanQueryTitle,
  extractEmbeddedAsin,
  extractExplicitSequenceFromText,
  extractPureSequenceValue,
  extractTrailingBookNumber,
  looksLikeAuthorSegment,
  looksLikeInitialedAuthorName,
  looksLikeLastFirstAuthorName,
  normalizeDotOrUnderscoreStem,
  normalizeForMatch,
  normalizePathPersonList,
} from './normalize';
import {
  parseParentheticalSeries,
  parseSeriesCodePrefixedStem,
  parseSeriesPrefixedFolder,
  stripLeadingIndexFromStem,
} from './series-parsing';
import {
  ABRIDGED_TAG_REGEX,
  CURLY_NARRATOR_REGEX,
  EMBEDDED_BRACKET_ASIN_REGEX,
  EMBEDDED_LABELED_ASIN_REGEX,
  GENERIC_TRACK_STEM_REGEX,
  LEADING_YEAR_BRACKET_REGEX,
  LEADING_YEAR_DASH_REGEX,
  NOISE_BRACKET_TAG_REGEX,
  PAREN_NARRATOR_REGEX,
  type PathSequenceStrength,
  TRAILING_YEAR_BRACKET_REGEX,
  UNABRIDGED_TAG_REGEX,
} from './types-and-patterns';

export interface ParsedStemTokens {
  working: string;
  asin: string | null;
  narrator: string | null;
  publishedYear: number | null;
  abridged: boolean | null;
}

const TECHNICAL_CURLY_TAG_REGEX =
  /^(?:\d+(?:\.\d+)?\s*(?:b|kb|mb|gb|tb|kib|mib|gib|kbps|kbit|kb\/s|hz|khz|h|hr|hrs|m|min|mins|s|sec|secs|ch|chs|parts?|tracks?|discs?|cds?)|\d+h\s*\d+m(?:\s*\d+s)?|stereo|mono|vbr|cbr|retail|aac|ogg|opus|wav)$/i;

export function extractInlineStemTokens(rawStem: string): ParsedStemTokens {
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
    if (TECHNICAL_CURLY_TAG_REGEX.test(trimmed)) {
      return ' ';
    }
    if (
      !trimmed ||
      !/\p{L}/u.test(trimmed) ||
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

const NON_AUTHOR_BY_FIRST_WORDS = new Set([
  'me',
  'you',
  'one',
  'side',
  'step',
  'day',
  'night',
  'fire',
  'death',
  'hand',
  'law',
  'design',
  'default',
  'chance',
  'the',
  'your',
  'my',
  'his',
  'her',
  'our',
  'their',
  'all',
  'no',
]);

function looksLikeExplicitByAuthor(rawCandidate: string, knownAuthors?: string[]): boolean {
  const trimmed = rawCandidate.trim();
  if (!looksLikeAuthorSegment(trimmed)) return false;
  if (trimmed.includes(' - ') || trimmed.includes(' – ') || trimmed.includes(' — ')) {
    return false;
  }
  if (knownAuthors && knownAuthors.length > 0) {
    const normCand = trimmed.toLowerCase();
    if (knownAuthors.some((ka) => ka.trim().toLowerCase() === normCand)) {
      return true;
    }
  }
  const words = trimmed.split(/\s+/).filter(Boolean);
  const firstWord = words[0]?.toLowerCase().replace(/[^\p{L}']/gu, '') ?? '';
  if (NON_AUTHOR_BY_FIRST_WORDS.has(firstWord)) return false;
  // Require at least 2 words (or "Last, First") so "Stand by Me" / "One by One" aren't split
  if (words.length < 2 && !trimmed.includes(',')) return false;
  return true;
}

export function parseFilenameStem(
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

  // 0. Strip multi-field double-dash metadata suffixes (e.g. Anna's Archive / Calibre:
  //    "Title -- Author -- Series, 2023 -- Publisher -- md5 -- Anna's Archive")
  //    before series-prefix matching so the metadata tail cannot be mistaken for a title.
  const doubleDashParts = working
    .split(/\s+--\s+/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (doubleDashParts.length >= 2) {
    const firstPart = doubleDashParts[0]!;
    const secondPart = doubleDashParts[1]!;
    const restParts = doubleDashParts.slice(1);
    const normKnownAuthors = (knownAuthors ?? [])
      .map((a) => normalizeForMatch(cleanAuthorNameForMatch(a)))
      .filter(Boolean);
    const normMeaningfulDirs = meaningfulDirs.map((d) => normalizeForMatch(d));

    const partMatchesAuthorOrDir = (part: string): boolean => {
      const norm = normalizeForMatch(cleanQueryAuthor(part) ?? part);
      return (
        norm.length > 0 && (normKnownAuthors.includes(norm) || normMeaningfulDirs.includes(norm))
      );
    };

    const looksLikeStructuredDoubleDash =
      doubleDashParts.length >= 3 ||
      partMatchesAuthorOrDir(secondPart) ||
      restParts.some(
        (p) =>
          partMatchesAuthorOrDir(p) ||
          /\b(?:19|20)\d{2}\b/.test(p) ||
          /^[a-f0-9]{32}$/i.test(p) ||
          /anna'?s\s+archive/i.test(p)
      );

    if (looksLikeStructuredDoubleDash && firstPart.length >= 2) {
      working = firstPart;
      if (looksLikeAuthorSegment(secondPart) || partMatchesAuthorOrDir(secondPart)) {
        author = normalizePathPersonList(secondPart);
      }
    }
  }

  // 1. Check explicit "... by <Author>" suffix (match the LAST " by " so titles like "Call Me by Your Name by Andre Aciman" stay intact)
  const byMatch = working.match(/^(.+)\s+by\s+(.+)$/i);
  if (byMatch?.[1] && byMatch[2] && looksLikeExplicitByAuthor(byMatch[2], knownAuthors)) {
    const titlePart = byMatch[1].trim();
    const authorPart = byMatch[2].trim();
    const normAuthorPart = normalizeForMatch(authorPart);
    const matchesParentDir =
      normAuthorPart.length > 0 &&
      meaningfulDirs.some((d) => normalizeForMatch(d) === normAuthorPart);
    const matchesKnownAuthor =
      normAuthorPart.length > 0 &&
      (knownAuthors ?? []).some(
        (ka) => normalizeForMatch(cleanAuthorNameForMatch(ka)) === normAuthorPart
      );
    const titleHasSeriesOrSeq =
      parseParentheticalSeries(titlePart).series !== null ||
      extractExplicitSequenceFromText(titlePart) !== null ||
      stripLeadingIndexFromStem(titlePart, seriesCandidateDir).sequence !== null ||
      /\s\d+(?:\.\d+)?$/.test(titlePart);
    const clearlyFormattedAuthor =
      looksLikeInitialedAuthorName(authorPart) ||
      looksLikeLastFirstAuthorName(authorPart) ||
      /\s+(?:&|and)\s+/i.test(authorPart);

    // When a parent folder exists (e.g. "Neil deGrasse Tyson/Death by Black Hole.m4b"),
    // require strong evidence before letting "... by <phrase>" override folderAuthor.
    if (
      meaningfulDirs.length === 0 ||
      matchesParentDir ||
      matchesKnownAuthor ||
      titleHasSeriesOrSeq ||
      clearlyFormattedAuthor
    ) {
      working = titlePart;
      author = normalizePathPersonList(authorPart);
    }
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
