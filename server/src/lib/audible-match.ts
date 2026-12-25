import { basename, extname } from 'node:path';
import type { AudibleBookMatch } from './audible';
import {
  AUTHOR_ROLE_SUFFIX_PATTERN,
  cleanAuthorNameForMatch,
  cleanQueryAuthor,
  cleanQueryTitle,
  extractEmbeddedAsin,
  extractExplicitSequenceFromText,
  extractPathMetadataCues,
  extractSharedMultiFileStem,
  isStudioOrPublisherAuthorTag,
  normalizeForMatch,
  normalizeSequenceValue,
  PATH_AUDIO_EXTENSIONS,
  type PathMetadataCues,
  PLACEHOLDER_AUTHOR_PATTERN,
  parseSeriesCodePrefixedStem,
  stripAudioExtension,
  stripLeadingIndexFromStem,
  tokenizeForMatch,
} from './path-metadata';

export {
  cleanAuthorNameForMatch,
  cleanQueryAuthor,
  cleanQueryTitle,
  extractEmbeddedAsin,
  extractExplicitSequenceFromText,
  extractPathMetadataCues,
  normalizeForMatch,
  normalizeSequenceValue,
  type PathMetadataCues,
  tokenizeForMatch,
};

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

const OMNIBUS_PATTERN =
  /\b(?:omnibus|box(?:ed)?\s*set|complete\s+(?:series|trilogy|collection|saga)|books?\s+\d+(?:\.\d+)?\s*(?:-|–|—|to|&)\s*\d+(?:\.\d+)?|\d+\s*[- ]?books?\s+(?:set|bundle|collection|pack)|book\s+set)\b/i;

const DRAMATIZED_PATTERN =
  /\b(?:dramatized(?:\s+adaptation)?|graphic\s*audio|full[\s-]*cast(?:\s+(?:audio|edition|production|recording))?|audio\s+drama|radio\s+drama)\b/i;

const SPLIT_PART_OF_TOTAL_PATTERN =
  /(?:\(\s*(?:part\s*)?\d+\s+of\s+\d+\s*\)|\[\s*(?:part\s*)?\d+\s+of\s+\d+\s*\]|\bpart\s+\d+\s+of\s+\d+\b)/i;

const STUDY_GUIDE_OR_SUMMARY_PATTERN =
  /\b(?:summary\s+of|study\s+guide|reading\s+guide|book\s+summary|cliffs?\s*notes|sparknotes|key\s+takeaways|companion\s+guide|preview\s+kindle\s+edition|unabridged\s+insights|high\s+quality\s+trending\s+title)\b/i;

const GENERIC_TRACK_STEM_REGEX =
  /^(?:(?:part|pt\.?|cd|disc|disk|track|trk|chapter|ch\.?|chap\.?|section|sec\.?|file|segment|seg\.?|side)\s*[-–_.:#]?\s*\d+(?:\s*(?:of|\/)\s*\d+)?|\d+(?:\s*(?:of|\/)\s*\d+)?|\d+\s*[-–_.:)]+\s*(?:part|pt\.?|cd|disc|disk|track|trk|chapter|ch\.?|chap\.?|prologue|epilogue|intro|introduction|outro|opening|closing|credits)\b.*|cd\s*\d+\s*[-–_.:]+\s*\d+)$/i;

const COLON_BOOK_SUFFIX_REGEX =
  /^(?:(?:book|bk\.?|episode|ep\.?|vol\.?|volume|part|pt\.?|tome|#)\s*(?:\d+(?:\.\d+)?(?:\s*[-–—]\s*\d+(?:\.\d+)?)?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|[ivx]+)|books?\s+\d+\s*[-–—]\s*\d+)$/i;

export interface QuickMatchBookInput {
  title: string;
  subtitle?: string | null;
  author?: string | null;
  authors?: string[];
  narrator?: string | null;
  narrators?: string[];
  explicitNarrator?: boolean;
  language?: string | null;
  series?: string | null;
  seriesIndex?: string | null;
  seriesList?: Array<{ name: string; sequence: string | null }>;
  publishedYear?: number | null;
  durationSec?: number | null;
  asin?: string | null;
  relativePath?: string | null;
  primaryTrackFilename?: string | null;
  trackFilenames?: string[];
}

export interface LocalSequenceInfo {
  value: string;
  strength: 'strong' | 'weak';
  source: 'title' | 'subtitle' | 'series_index' | 'path_explicit' | 'path_index';
}

export interface AudibleSearchQuery {
  title: string;
  author?: string;
  asin?: string;
  preferKeywords?: boolean;
}

export interface SuggestedAudibleQuery {
  title: string;
  author?: string;
  asin?: string;
  label: string;
  source: 'asin' | 'filename' | 'folder' | 'cleaned' | 'series' | 'db';
  sourceLabel: string;
}

export interface AudibleMatchConfidenceDTO {
  score: number; // 0..100
  durationLabel: 'exact match' | 'close match' | null;
  breakdown: string;
  sequenceStatus: 'match' | 'conflict' | 'neutral';
}

export interface ScoredAudibleCandidate {
  candidate: AudibleBookMatch;
  score: number;
  confidencePercent: number;
  durationLabel: 'exact match' | 'close match' | null;
  breakdown: string;
  titleScore: number;
  authorScore: number | null;
  durationScore: number | null;
  narratorScore: number | null;
  seriesScore: number | null;
  sequenceStatus: 'match' | 'conflict' | 'neutral';
  disqualified: boolean;
}

function extractTrailingBookNumber(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.replace(/\((?:unabridged|abridged)\)/gi, '').trim();
  if (!cleaned) return null;

  const match = cleaned.match(/(?:\s+(?:[-–—]\s*)?|_)0*(\d+(?:\.\d+)?)$/);
  if (!match?.[1]) return null;
  const num = Number.parseFloat(match[1]);
  if (!Number.isFinite(num) || num <= 0 || num > 200) return null;
  return String(num);
}

function extractLeadingPathNumber(stem: string): string | null {
  return stripLeadingIndexFromStem(stem).sequence;
}

/**
 * Strips parenthetical/bracketed qualifiers like "(Broken Universe #1)" from a query title.
 */
export function stripQueryParentheticals(rawTitle: string): string {
  const stripped = rawTitle
    .replace(/\s*[([][^()[\]]*[)\]]\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return stripped.length >= 2 ? stripped : rawTitle.trim();
}

function looksLikeLeadingIndexOrCodeSegment(segment: string): boolean {
  const s = segment.trim();
  if (!s || /^00\d/.test(s)) return false;
  // Pure book number <= 200 ("09", "9", "2.5") or "#9"
  if (/^#?\s*0*(\d+(?:\.\d+)?)$/.test(s)) {
    const n = Number.parseFloat(s.replace(/^#\s*/, ''));
    return Number.isFinite(n) && n > 0 && n <= 200;
  }
  // Explicit book/vol/part prefix ("Book 9", "Vol. 2")
  if (COLON_BOOK_SUFFIX_REGEX.test(s)) return true;
  // Short series code + zero-padded number ("DW09", "SA01", "WoT04", "DW 09")
  const codeMatch = s.match(/^[A-Za-z]{1,6}\s*[-_.]?\s*0([1-9]\d?(?:\.\d+)?)$/);
  if (codeMatch?.[1]) {
    const n = Number.parseFloat(codeMatch[1]);
    return Number.isFinite(n) && n > 0 && n <= 200;
  }
  return false;
}

/**
 * Extracts the core title from a colon/dash-delimited string:
 * - Drops descriptive suffixes ("Project Hail Mary: A Novel" -> "Project Hail Mary")
 *   while preserving ": Book N" suffixes.
 * - Drops leading index/series-code prefixes ("DW09 - Eric" -> "Eric", "09 - Eric" -> "Eric").
 */
export function extractCoreTitleSegment(rawTitle: string): string | null {
  const trimmed = rawTitle.trim();
  if (!trimmed) return null;

  const colonIdx = trimmed.indexOf(':');
  if (colonIdx > 1) {
    const left = trimmed.slice(0, colonIdx).trim();
    const right = trimmed.slice(colonIdx + 1).trim();
    if (left.length >= 2 && right.length >= 2) {
      if (looksLikeLeadingIndexOrCodeSegment(left)) {
        return right;
      }
      if (!COLON_BOOK_SUFFIX_REGEX.test(right)) {
        return left;
      }
    }
  }

  const dashMatch = trimmed.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (dashMatch?.[1] && dashMatch[2]) {
    const left = dashMatch[1].trim();
    const right = dashMatch[2].trim();
    if (left.length >= 2 && right.length >= 2) {
      if (looksLikeLeadingIndexOrCodeSegment(left)) {
        return right;
      }
      if (!COLON_BOOK_SUFFIX_REGEX.test(right)) {
        return left;
      }
    }
  }

  return null;
}

/**
 * Converts explicit Roman numerals and English number words after Book/Vol/Part
 * to Arabic digits ("Book IV" -> "Book 4", "Book One" -> "Book 1").
 */
export function normalizeQueryNumbersToArabic(rawTitle: string): string {
  let out = rawTitle.trim();
  if (!out) return '';

  out = out.replace(
    /\b(book|bk\.?|vol\.?|volume|part|pt\.?|tome)\s+(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)\b/gi,
    (_m, marker: string, word: string) => {
      const digit = WORD_NUMBERS[word.toLowerCase()];
      return digit ? `${marker} ${digit}` : `${marker} ${word}`;
    }
  );

  out = out.replace(
    /\b([Bb]ook|[Vv]ol\.?|[Vv]olume|[Pp]art|[Tt]ome)\s+(XX|XIX|XVIII|XVII|XVI|XV|XIV|XIII|XII|XI|X|IX|VIII|VII|VI|V|IV|III|II)(?=$|[\s:,\-–—)\]])/g,
    (_m, marker: string, roman: string) => {
      const digit = ROMAN_NUMERALS[roman];
      return digit ? `${marker} ${digit}` : `${marker} ${roman}`;
    }
  );

  out = out.replace(
    /\b([Bb]ook|[Vv]ol\.?|[Vv]olume|[Pp]art|[Tt]ome)\s+(I)(?=$|\s*[:,\-–—)\]]|\s+(?:of|in)\b)/g,
    (_m, marker: string) => `${marker} 1`
  );

  return out;
}

/**
 * Toggles between "<Series> <N>" and "<Series> Book <N>" (and strips "#" from "#<N>")
 * so Audible search fallbacks can match whichever format Audible indexed.
 */
export function toggleQueryBookPhrase(cleanedTitle: string): string | null {
  const trimmed = cleanedTitle.trim();
  if (!trimmed) return null;

  const hashMatch = trimmed.match(/^(.+?)\s*#\s*(\d+(?:\.\d+)?)$/);
  if (hashMatch?.[1] && hashMatch[2]) {
    const base = hashMatch[1].replace(/[:,-]\s*$/, '').trim();
    if (base.length >= 2) return `${base} Book ${hashMatch[2]}`;
  }

  const explicitMatch = trimmed.match(
    /^(.+?)(?:[:,-]\s*|\s+)(?:book|bk\.?|vol\.?|volume|part)\s+(\d+(?:\.\d+)?)$/i
  );
  if (explicitMatch?.[1] && explicitMatch[2]) {
    const base = explicitMatch[1].trim();
    if (base.length >= 2) return `${base} ${explicitMatch[2]}`;
  }

  const bareMatch = trimmed.match(/^(.+?)\s+(?:-\s*)?(\d+(?:\.\d+)?)$/);
  if (bareMatch?.[1] && bareMatch[2]) {
    const num = Number.parseFloat(bareMatch[2]);
    const base = bareMatch[1].trim();
    if (base.length >= 2 && Number.isFinite(num) && num > 0 && num <= 200) {
      return `${base} Book ${bareMatch[2]}`;
    }
  }

  return null;
}

/**
 * Strips a trailing book/sequence number for last-resort series-wide search
 * (e.g. "Broken Universe 1" or "Broken Universe: Book 1" -> "Broken Universe").
 */
export function stripTrailingBookNumber(cleanedTitle: string): string | null {
  const trimmed = cleanedTitle.trim();
  if (!trimmed) return null;

  const explicitMatch = trimmed.match(
    /^(.+?)(?:[:,-]\s*|\s+)(?:(?:book|bk\.?|vol\.?|volume|part|pt\.?|tome)\s*#?\s*|#\s*)\d+(?:\.\d+)?$/i
  );
  if (explicitMatch?.[1]) {
    const base = explicitMatch[1].trim();
    if (base.length >= 3) return base;
  }

  const bareMatch = trimmed.match(/^(.+?)\s+(?:-\s*)?(\d+(?:\.\d+)?)$/);
  if (bareMatch?.[1] && bareMatch[2]) {
    const num = Number.parseFloat(bareMatch[2]);
    const base = bareMatch[1].trim();
    if (base.length >= 3 && Number.isFinite(num) && num > 0 && num <= 200) {
      return base;
    }
  }

  return null;
}

function getRelativePathStem(relativePath: string | null | undefined): string | null {
  if (!relativePath) return null;
  const normalizedPath = relativePath.replace(/\\/g, '/').replace(/\/+$/, '');
  if (!normalizedPath) return null;
  const lastSegment = basename(normalizedPath);
  const ext = extname(lastSegment).toLowerCase();
  const withoutExt = PATH_AUDIO_EXTENSIONS.has(ext) ? basename(lastSegment, ext) : lastSegment;
  const withoutBy = withoutExt.replace(/(?:\s+|_+)by(?:\s+|_+).+$/i, '').trim();
  return withoutBy || withoutExt || null;
}

function resolveBookTrackFilenames(book: QuickMatchBookInput): string | string[] | null {
  if (book.trackFilenames && book.trackFilenames.length > 0) {
    return book.trackFilenames;
  }
  return book.primaryTrackFilename ?? null;
}

function resolveLocalAuthorsRaw(book: QuickMatchBookInput): string[] {
  return book.authors && book.authors.length > 0
    ? book.authors.filter((a) => !PLACEHOLDER_AUTHOR_PATTERN.test(a.trim()))
    : splitBasicNames(book.author);
}

function resolveLocalNarratorsRaw(book: QuickMatchBookInput): string[] {
  return book.narrators && book.narrators.length > 0
    ? book.narrators.filter((n) => !PLACEHOLDER_AUTHOR_PATTERN.test(n.trim()))
    : splitBasicNames(book.narrator);
}

function isDecimalSequenceValue(raw: string | null | undefined): boolean {
  return Boolean(raw && /^\d+\.\d+$/.test(raw));
}

export function extractLocalSequenceInfo(book: QuickMatchBookInput): LocalSequenceInfo | null {
  // 1. Explicit marker in title ("The Order of Architects: Book 04", "Mistborn #2")
  const titleExplicit = extractExplicitSequenceFromText(book.title);
  if (titleExplicit) {
    return { value: titleExplicit, strength: 'strong', source: 'title' };
  }

  // 2. Explicit marker in subtitle ("The Order of Architects, Book 4")
  const subtitleExplicit = extractExplicitSequenceFromText(book.subtitle);
  if (subtitleExplicit) {
    return { value: subtitleExplicit, strength: 'strong', source: 'subtitle' };
  }

  // 3. Structured series sequence field
  const structuredRaw = book.seriesList?.[0]?.sequence ?? book.seriesIndex;
  const structuredSeq = normalizeSequenceValue(structuredRaw);
  if (structuredSeq) {
    return { value: structuredSeq, strength: 'strong', source: 'series_index' };
  }

  // 4. Trailing standalone book number in title ("The Order of Architects 4", "Broken Universe 01")
  const titleTrailing = extractTrailingBookNumber(book.title);
  if (titleTrailing) {
    return { value: titleTrailing, strength: 'strong', source: 'title' };
  }

  const localAuthorsRaw = resolveLocalAuthorsRaw(book);
  const localNarratorsRaw = resolveLocalNarratorsRaw(book);
  const trackFilesInput = resolveBookTrackFilenames(book);
  const cues = extractPathMetadataCues(
    book.relativePath,
    trackFilesInput,
    localAuthorsRaw,
    localNarratorsRaw
  );

  // 5. Series-code prefix in DB title ("DW09 - Eric", "DW09", "WoT04 - Shadow Rising")
  const titleCodeSeriesHint =
    book.seriesList?.[0]?.name ?? book.series ?? cues.folderSeries ?? cues.parentFolder;
  const titleCodeSeq = parseSeriesCodePrefixedStem(book.title, titleCodeSeriesHint);
  if (titleCodeSeq) {
    return { value: titleCodeSeq.sequence, strength: 'weak', source: 'path_index' };
  }

  // 6. Explicit sequence marker in single-file or shared multi-file stem
  //    (uses shared stem for multi-file books so "Title - Part 01.mp3" isn't mistaken for Book 1)
  let trackStemForExplicit: string | null = null;
  if (Array.isArray(trackFilesInput) && trackFilesInput.length > 1) {
    trackStemForExplicit = extractSharedMultiFileStem(trackFilesInput);
  } else {
    const singleTrack = Array.isArray(trackFilesInput) ? trackFilesInput[0] : trackFilesInput;
    if (singleTrack) {
      const stem = stripAudioExtension(basename(singleTrack));
      if (stem && !GENERIC_TRACK_STEM_REGEX.test(stem)) {
        trackStemForExplicit = stem;
      }
    }
  }
  if (trackStemForExplicit) {
    const trackExplicit = extractExplicitSequenceFromText(trackStemForExplicit);
    if (trackExplicit) {
      return { value: trackExplicit, strength: 'strong', source: 'path_explicit' };
    }
  }

  const pathStem = getRelativePathStem(book.relativePath);
  if (pathStem) {
    const pathExplicit = extractExplicitSequenceFromText(pathStem);
    if (pathExplicit) {
      return { value: pathExplicit, strength: 'strong', source: 'path_explicit' };
    }
    const pathLeading = extractLeadingPathNumber(pathStem);
    if (pathLeading) {
      return { value: pathLeading, strength: 'weak', source: 'path_index' };
    }
    const pathTrailing = extractTrailingBookNumber(pathStem);
    if (pathTrailing) {
      return { value: pathTrailing, strength: 'weak', source: 'path_index' };
    }
  }

  // 7. Parsed filename/folder sequence cues (strong folder cue beats weak filename trailing number)
  if (cues.filenameSequence && cues.folderSequence) {
    if (cues.folderSequenceStrength === 'strong' && cues.filenameSequenceStrength !== 'strong') {
      return { value: cues.folderSequence, strength: 'weak', source: 'path_index' };
    }
    return { value: cues.filenameSequence, strength: 'weak', source: 'path_index' };
  }
  if (cues.filenameSequence) {
    return { value: cues.filenameSequence, strength: 'weak', source: 'path_index' };
  }
  if (cues.folderSequence) {
    return { value: cues.folderSequence, strength: 'weak', source: 'path_index' };
  }

  return null;
}

export function extractCandidateSequences(cand: AudibleBookMatch): {
  all: Set<string>;
  titleSequence: string | null;
} {
  const all = new Set<string>();

  for (const s of cand.seriesList ?? []) {
    const norm = normalizeSequenceValue(s.sequence);
    if (norm) all.add(norm);
  }

  const titleExplicit = extractExplicitSequenceFromText(cand.title);
  const titleTrailing = titleExplicit ?? extractTrailingBookNumber(cand.title);
  if (titleTrailing) all.add(titleTrailing);

  const subtitleExplicit = extractExplicitSequenceFromText(cand.subtitle);
  if (subtitleExplicit) all.add(subtitleExplicit);

  return {
    all,
    titleSequence: titleTrailing,
  };
}

function isOmnibusText(text: string | null | undefined): boolean {
  if (!text) return false;
  return OMNIBUS_PATTERN.test(text);
}

function isDramatizedText(text: string | null | undefined): boolean {
  if (!text) return false;
  return DRAMATIZED_PATTERN.test(text);
}

function isSplitPartText(text: string | null | undefined): boolean {
  if (!text) return false;
  return SPLIT_PART_OF_TOTAL_PATTERN.test(text);
}

function isStudyGuideOrSummaryText(text: string | null | undefined): boolean {
  if (!text) return false;
  return STUDY_GUIDE_OR_SUMMARY_PATTERN.test(text);
}

function isSequenceRange(seq: string | null | undefined): boolean {
  return Boolean(seq?.includes('-'));
}

function isBookNumberColonSuffix(title: string): boolean {
  const colonIdx = title.indexOf(':');
  if (colonIdx < 0) return false;
  const suffix = title.slice(colonIdx + 1).trim();
  if (!suffix) return false;
  return COLON_BOOK_SUFFIX_REGEX.test(suffix);
}

function scoreTitlePair(
  rawA: string,
  rawB: string,
  opts: { sequenceConflict: boolean; candidateHasUnconfirmedBookSuffix: boolean }
): number {
  const normA = normalizeForMatch(rawA);
  const normB = normalizeForMatch(rawB);
  if (!normA || !normB) return 0;
  if (normA === normB) return 1;

  if (!opts.sequenceConflict) {
    const primaryA = normalizeForMatch(rawA.split(':')[0]);
    const primaryB = normalizeForMatch(rawB.split(':')[0]);
    if (primaryA && primaryB && primaryA === primaryB) {
      return opts.candidateHasUnconfirmedBookSuffix ? 0.78 : 0.92;
    }

    if (
      (normA.length >= 4 && normB.includes(normA)) ||
      (normB.length >= 4 && normA.includes(normB))
    ) {
      const ratio = Math.min(normA.length, normB.length) / Math.max(normA.length, normB.length);
      const isPrefixMatch = normA.startsWith(normB) || normB.startsWith(normA);
      if (isPrefixMatch || ratio >= 0.35) {
        const base = Math.min(0.88, 0.7 + ratio * 0.18);
        return opts.candidateHasUnconfirmedBookSuffix ? Math.min(base, 0.76) : base;
      }
    }
  }

  const tokensA = tokenizeForMatch(rawA);
  const tokensB = tokenizeForMatch(rawB);
  if (tokensA.size === 0 || tokensB.size === 0) return 0;

  let overlap = 0;
  for (const tok of tokensA) {
    if (tokensB.has(tok)) overlap++;
  }
  const dice = (2 * overlap) / (tokensA.size + tokensB.size);
  const minRecall = overlap / Math.min(tokensA.size, tokensB.size);
  const sizeRatio = Math.min(tokensA.size, tokensB.size) / Math.max(tokensA.size, tokensB.size);
  return Math.max(dice, minRecall * (0.45 + 0.4 * sizeRatio));
}

function scoreNameListSimilarity(localNames: string[], candidateNames: string[]): number | null {
  if (localNames.length === 0 || candidateNames.length === 0) return null;
  let best = 0;
  for (const localRaw of localNames) {
    const localTokens = tokenizeForMatch(cleanAuthorNameForMatch(localRaw));
    if (localTokens.size === 0) continue;
    for (const candRaw of candidateNames) {
      const candTokens = tokenizeForMatch(cleanAuthorNameForMatch(candRaw));
      if (candTokens.size === 0) continue;
      let overlap = 0;
      for (const tok of localTokens) {
        if (candTokens.has(tok)) overlap++;
      }
      const score = overlap / Math.max(1, Math.min(localTokens.size, candTokens.size));
      if (score > best) best = score;
    }
  }
  return best;
}

export function scoreDurationSimilarity(
  localDurationSec: number | null | undefined,
  candidateDurationSec: number | null | undefined
): number | null {
  if (
    typeof localDurationSec !== 'number' ||
    typeof candidateDurationSec !== 'number' ||
    !Number.isFinite(localDurationSec) ||
    !Number.isFinite(candidateDurationSec) ||
    localDurationSec < 60 ||
    candidateDurationSec < 60
  ) {
    return null;
  }

  const diffSec = Math.abs(candidateDurationSec - localDurationSec);
  const pctDiff = diffSec / localDurationSec;

  if (diffSec <= 90) return 1.0;
  if (diffSec <= 300 || pctDiff <= 0.01) return 0.92;
  if (diffSec <= 900 || pctDiff <= 0.03) return 0.75;
  if (pctDiff <= 0.08) return 0.5;
  if (pctDiff <= 0.2) return 0.2;
  return 0;
}

function getDurationLabel(
  localDurationSec: number | null | undefined,
  candidateDurationSec: number | null | undefined
): 'exact match' | 'close match' | null {
  if (
    typeof localDurationSec !== 'number' ||
    typeof candidateDurationSec !== 'number' ||
    !Number.isFinite(localDurationSec) ||
    !Number.isFinite(candidateDurationSec) ||
    localDurationSec < 60 ||
    candidateDurationSec < 60
  ) {
    return null;
  }

  const diffSec = Math.abs(candidateDurationSec - localDurationSec);
  const pctDiff = diffSec / localDurationSec;
  if (diffSec <= 90) return 'exact match';
  if (diffSec <= 300 || pctDiff <= 0.01) return 'close match';
  return null;
}

function splitBasicNames(raw: string | null | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(/[,;]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && !PLACEHOLDER_AUTHOR_PATTERN.test(s));
}

function extractSubtitleSeriesEntry(
  subtitle: string | null | undefined
): { name: string; sequence: string } | null {
  if (!subtitle) return null;
  const trimmed = subtitle.trim();
  if (!trimmed) return null;

  // "Discworld, Book 9" / "Frontiers Saga, Part 3: Fringe Worlds, Episode 1" / "Mistborn #2"
  // Prefer specific installment markers (Book, Episode, Vol., Tome, #) over broader "Part" markers
  // so multi-part sagas like "Frontiers Saga, Part 3: Fringe Worlds, Book 8" extract sequence 8.
  const trailingPrimary = trimmed.match(
    /^(.+)(?:\s*,\s*|\s+)(?:(?:book|bk\.?|episode|ep\.?|vol\.?|volume|tome)\s*#?\s*|#\s*)0*(\d+(?:\.\d+)?)\b/i
  );
  if (trailingPrimary?.[1] && trailingPrimary[2]) {
    const name = trailingPrimary[1].replace(/[,:\-–—]+$/, '').trim();
    const seq = normalizeSequenceValue(trailingPrimary[2]);
    if (name.length >= 2 && seq) return { name, sequence: seq };
  }

  const trailingPart = trimmed.match(
    /^(.+?)(?:\s*,\s*|\s+)(?:part|pt\.?)\s*#?\s*0*(\d+(?:\.\d+)?)\b/i
  );
  if (trailingPart?.[1] && trailingPart[2]) {
    const name = trailingPart[1].replace(/[,:\-–—]+$/, '').trim();
    const seq = normalizeSequenceValue(trailingPart[2]);
    if (name.length >= 2 && seq) return { name, sequence: seq };
  }

  // "Book 9 of the Discworld Series" / "Episode 1 of Frontiers Saga" / "Book 1 in Mistborn"
  const bookOf = trimmed.match(
    /^(?:book|bk\.?|episode|ep\.?|vol\.?|volume|part)\s*#?\s*0*(\d+(?:\.\d+)?)\s+(?:of|in)\s+(?:the\s+)?(.+?)(?:\s+series)?$/i
  );
  if (bookOf?.[1] && bookOf[2]) {
    const seq = normalizeSequenceValue(bookOf[1]);
    const name = bookOf[2].trim();
    if (name.length >= 2 && seq) return { name, sequence: seq };
  }

  return null;
}

/**
 * Scores a single Audible candidate against a local book using title, subtitle,
 * filename/folder cues, book/series sequence, author, duration, narrator, and series signals.
 */
export function scoreAudibleCandidate(
  book: QuickMatchBookInput,
  cand: AudibleBookMatch,
  minScore = 0.55
): ScoredAudibleCandidate {
  const localAuthorsRaw = resolveLocalAuthorsRaw(book);
  const localNarratorsRaw = resolveLocalNarratorsRaw(book);
  const pathCues = extractPathMetadataCues(
    book.relativePath,
    resolveBookTrackFilenames(book),
    localAuthorsRaw,
    localNarratorsRaw
  );

  const durationScore = scoreDurationSimilarity(book.durationSec, cand.durationSec);
  const durationLabel = getDurationLabel(book.durationSec, cand.durationSec);

  const targetAsin = book.asin?.trim().toUpperCase() || pathCues.asin;
  if (targetAsin && cand.asin.trim().toUpperCase() === targetAsin) {
    const asinLocalNarrators =
      localNarratorsRaw.length > 0
        ? localNarratorsRaw
        : splitBasicNames(pathCues.filenameNarrator ?? pathCues.folderNarrator);
    const concreteLocalNarrators = asinLocalNarrators.filter(
      (n) => !isStudioOrPublisherAuthorTag(n)
    );
    const asinNarratorScore = scoreNameListSimilarity(concreteLocalNarrators, cand.narrators);
    const asinLocalIsDramatized =
      isDramatizedText(book.title) ||
      isDramatizedText(book.subtitle) ||
      isDramatizedText(book.series) ||
      isDramatizedText(book.relativePath) ||
      asinLocalNarrators.some((n) => isDramatizedText(n));
    const asinCandIsDramatized =
      isDramatizedText(cand.title) ||
      isDramatizedText(cand.subtitle) ||
      isDramatizedText(cand.publisher) ||
      cand.narrators.some((n) => isDramatizedText(n)) ||
      (cand.seriesList ?? []).some((s) => isDramatizedText(s.name));
    const hasAsinDramatizedConflict =
      asinLocalIsDramatized !== asinCandIsDramatized &&
      durationScore !== null &&
      durationLabel === null;
    const hasAsinEditionConflict =
      (asinNarratorScore === 0 && durationScore !== null && durationLabel === null) ||
      hasAsinDramatizedConflict;

    const reasons = [book.asin?.trim() ? 'Exact ASIN match' : 'Exact path ASIN match'];
    if (durationLabel) reasons.push(`Duration ${durationLabel}`);
    if (hasAsinEditionConflict) {
      if (asinNarratorScore === 0) reasons.push('Narrator mismatch');
      if (hasAsinDramatizedConflict) {
        reasons.push(asinCandIsDramatized ? 'Dramatized mismatch' : 'Standard edition mismatch');
      }
      reasons.push(`Duration ${Math.round(durationScore! * 100)}%`);
      const penalizedScore = Math.max(0.25, Math.min(0.5, 0.25 + durationScore! * 0.25));
      return {
        candidate: cand,
        score: penalizedScore,
        confidencePercent: Math.round(penalizedScore * 100),
        durationLabel,
        breakdown: reasons.join(' · '),
        titleScore: 1.0,
        authorScore: null,
        durationScore,
        narratorScore: asinNarratorScore,
        seriesScore: null,
        sequenceStatus: 'neutral',
        disqualified: true,
      };
    }

    return {
      candidate: cand,
      score: 1.0,
      confidencePercent: 100,
      durationLabel,
      breakdown: reasons.join(' · '),
      titleScore: 1.0,
      authorScore: null,
      durationScore,
      narratorScore: asinNarratorScore,
      seriesScore: null,
      sequenceStatus: 'match',
      disqualified: false,
    };
  }

  const localSeq = extractLocalSequenceInfo(book);
  const candSeqInfo = extractCandidateSequences(cand);

  let sequenceStatus: 'match' | 'conflict' | 'neutral' = 'neutral';
  if (localSeq && candSeqInfo.all.size > 0) {
    sequenceStatus = candSeqInfo.all.has(localSeq.value) ? 'match' : 'conflict';
  }

  const sequenceConflict = sequenceStatus === 'conflict';
  const candidateHasUnconfirmedBookSuffix =
    !localSeq && (isBookNumberColonSuffix(cand.title) || Boolean(candSeqInfo.titleSequence));

  const confirmedLocalSeries =
    book.seriesList?.[0]?.name ??
    book.series ??
    pathCues.filenameSeries ??
    pathCues.folderSeries ??
    null;

  const candSeriesEntries: Array<{ name: string; sequence: string | null }> = [
    ...(cand.seriesList ?? []),
  ];
  const subtitleSeries = extractSubtitleSeriesEntry(cand.subtitle);
  if (
    subtitleSeries &&
    !candSeriesEntries.some(
      (s) => normalizeForMatch(s.name) === normalizeForMatch(subtitleSeries.name)
    )
  ) {
    candSeriesEntries.push(subtitleSeries);
  }
  const candSeriesNames = candSeriesEntries.map((s) => s.name).filter(Boolean);

  const normBookTitle = normalizeForMatch(book.title);
  const normBookSubtitle = normalizeForMatch(book.subtitle);
  const localTitleVariants: Array<{ text: string; scale: number; label: string }> = [
    { text: book.title, scale: 1.0, label: 'Title' },
  ];
  if (book.subtitle?.trim()) {
    if (normBookTitle.length >= 3 && normBookSubtitle.includes(normBookTitle)) {
      localTitleVariants.push({ text: book.subtitle, scale: 0.98, label: 'Subtitle' });
    } else {
      localTitleVariants.push({
        text: `${book.title} ${book.subtitle}`,
        scale: 0.97,
        label: 'Title',
      });
    }
  }
  // If DB title has a leading code/index prefix (e.g. "DW09 - Eric"), also compare the stripped core title
  const codePrefixedBookTitle = parseSeriesCodePrefixedStem(
    book.title,
    confirmedLocalSeries ?? pathCues.parentFolder
  );
  if (
    codePrefixedBookTitle?.title &&
    normalizeForMatch(codePrefixedBookTitle.title) !== normBookTitle
  ) {
    localTitleVariants.push({
      text: codePrefixedBookTitle.title,
      scale: 0.95,
      label: 'Title',
    });
  }
  if (pathCues.filenameTitle && normalizeForMatch(pathCues.filenameTitle) !== normBookTitle) {
    localTitleVariants.push({
      text: pathCues.filenameTitle,
      scale: 0.96,
      label: 'Filename title',
    });
  }
  if (
    pathCues.folderTitle &&
    normalizeForMatch(pathCues.folderTitle) !== normBookTitle &&
    normalizeForMatch(pathCues.folderTitle) !== normalizeForMatch(pathCues.filenameTitle)
  ) {
    localTitleVariants.push({
      text: pathCues.folderTitle,
      scale: 0.94,
      label: 'Folder title',
    });
  }

  const candTitleVariants: Array<{ text: string; scale: number }> = [
    { text: cand.title, scale: 1.0 },
  ];
  if (cand.subtitle?.trim()) {
    const subtitleHasUnconfirmedSeries =
      subtitleSeries !== null && (!localSeq || subtitleSeries.sequence !== localSeq.value);
    const candTitleTokens = tokenizeForMatch(cand.title);
    const candTitleHasLocalOverlap = localTitleVariants.some((lv) => {
      const lvTokens = tokenizeForMatch(lv.text);
      for (const tok of lvTokens) {
        if (candTitleTokens.has(tok)) return true;
      }
      return false;
    });
    const subtitleConfirmsLocalSeq =
      subtitleSeries !== null && localSeq !== null && subtitleSeries.sequence === localSeq.value;
    if (!subtitleHasUnconfirmedSeries && (candTitleHasLocalOverlap || subtitleConfirmsLocalSeq)) {
      candTitleVariants.push({ text: `${cand.title} ${cand.subtitle}`, scale: 0.98 });
    }
  }
  if (!sequenceConflict && localSeq) {
    for (const s of candSeriesEntries) {
      const seriesName = s.name?.trim();
      const seq = normalizeSequenceValue(s.sequence);
      if (seriesName && seq && seq === localSeq.value) {
        candTitleVariants.push({ text: `${seriesName} ${seq}`, scale: 0.92 });
        candTitleVariants.push({ text: `${seriesName} Book ${seq}`, scale: 0.92 });
      }
    }
  }

  let titleScore = 0;
  let bestTitleLabel = 'Title';
  for (const lv of localTitleVariants) {
    for (const cv of candTitleVariants) {
      const s =
        scoreTitlePair(lv.text, cv.text, {
          sequenceConflict,
          candidateHasUnconfirmedBookSuffix,
        }) *
        lv.scale *
        cv.scale;
      if (s > titleScore) {
        titleScore = s;
        bestTitleLabel = lv.label;
      }
    }
  }

  let authorScore: number | null = scoreNameListSimilarity(localAuthorsRaw, cand.authors);
  let authorSource: 'db' | 'filename' | 'folder' = 'db';
  if (authorScore === null && cand.authors.length > 0) {
    if (pathCues.filenameAuthor) {
      authorScore = scoreNameListSimilarity(splitBasicNames(pathCues.filenameAuthor), cand.authors);
      authorSource = 'filename';
    } else if (pathCues.folderAuthor) {
      const folderScore = scoreNameListSimilarity(
        splitBasicNames(pathCues.folderAuthor),
        cand.authors
      );
      if (folderScore !== null && folderScore >= 0.5) {
        authorScore = folderScore;
        authorSource = 'folder';
      }
    }
  }

  const dbNarrators =
    book.narrators && book.narrators.length > 0 ? book.narrators : splitBasicNames(book.narrator);
  const pathNarrators =
    dbNarrators.length === 0
      ? splitBasicNames(pathCues.filenameNarrator ?? pathCues.folderNarrator)
      : [];
  const localNarrators = dbNarrators.length > 0 ? dbNarrators : pathNarrators;
  const narratorScore = scoreNameListSimilarity(localNarrators, cand.narrators);

  let seriesScore: number | null =
    confirmedLocalSeries && candSeriesNames.length > 0
      ? scoreNameListSimilarity([confirmedLocalSeries], candSeriesNames)
      : null;

  const parentFolder = pathCues.parentFolder;
  let matchedParentAsSeries = false;

  // Fallback: unconfirmed parent folder in 2-level layout (e.g. "Harry Potter/03 - PoA")
  // Only boosts when candidate actually belongs to that series (zero penalty for Author/Book layouts)
  if (!confirmedLocalSeries && parentFolder && candSeriesNames.length > 0) {
    const parentSeriesSim = scoreNameListSimilarity([parentFolder], candSeriesNames);
    if (parentSeriesSim !== null && parentSeriesSim >= 0.7) {
      seriesScore = parentSeriesSim;
      matchedParentAsSeries = true;
    }
  }

  // Scanner-inferred folder-author recovery:
  // If an untagged 2-level series folder (e.g. "Harry Potter/03 - PoA") was previously scanned
  // with author = "Harry Potter" and the candidate actually belongs to series "Harry Potter",
  // treat parentFolder as a series match rather than an author mismatch.
  if (
    authorScore !== null &&
    authorScore < 0.3 &&
    authorSource === 'db' &&
    localAuthorsRaw.length === 1 &&
    parentFolder &&
    candSeriesNames.length > 0 &&
    normalizeForMatch(cleanAuthorNameForMatch(localAuthorsRaw[0]!)) ===
      normalizeForMatch(parentFolder)
  ) {
    const parentAsSeriesSim = scoreNameListSimilarity([parentFolder], candSeriesNames);
    if (parentAsSeriesSim !== null && parentAsSeriesSim >= 0.8) {
      authorScore = null;
      if (seriesScore === null || parentAsSeriesSim > seriesScore) {
        seriesScore = parentAsSeriesSim;
      }
      matchedParentAsSeries = true;
    }
  }

  // Verified Series + Book # title-equivalent scoring:
  // Enables matching when the book folder/title has no distinct book title (e.g. "Discworld/DW09",
  // "Discworld/09") or uses an alternate/regional title (e.g. "Philosopher's Stone" vs "Sorcerer's Stone"),
  // strictly requiring BOTH a high-similarity series name match (>= 0.8) AND matching sequence number.
  const effectiveLocalSeries =
    confirmedLocalSeries ?? (matchedParentAsSeries ? parentFolder : null);
  if (!sequenceConflict && effectiveLocalSeries && localSeq) {
    const normLocalSeries = normalizeForMatch(effectiveLocalSeries);
    if (normLocalSeries.length >= 3) {
      const cleanedBookTitle = cleanQueryTitle(book.title);
      const localHasNoDistinctTitle =
        !pathCues.filenameTitle &&
        !pathCues.folderTitle &&
        (!cleanedBookTitle ||
          dbTitleLooksLikeSeriesPlaceholder(cleanedBookTitle, pathCues, book) ||
          looksLikeLeadingIndexOrCodeSegment(cleanedBookTitle) ||
          codePrefixedBookTitle?.title === null);
      const seriesScale = localHasNoDistinctTitle ? 0.92 : 0.84;

      for (const s of candSeriesEntries) {
        const candSeq = normalizeSequenceValue(s.sequence);
        if (!candSeq || candSeq !== localSeq.value) continue;
        const sScore = scoreTitlePair(effectiveLocalSeries, s.name, {
          sequenceConflict: false,
          candidateHasUnconfirmedBookSuffix: false,
        });
        if (sScore >= 0.8) {
          const combined = sScore * seriesScale;
          if (combined > titleScore) {
            titleScore = combined;
            bestTitleLabel = 'Series #';
          }
        }
      }
    }
  }

  const isDecimalNovellaNumbering =
    sequenceConflict &&
    Boolean(localSeq) &&
    !isSequenceRange(localSeq?.value) &&
    !Array.from(candSeqInfo.all).some((s) => isSequenceRange(s)) &&
    (isDecimalSequenceValue(localSeq?.value) ||
      Array.from(candSeqInfo.all).some((s) => isDecimalSequenceValue(s)));

  const softenDecimalNovellaConflict =
    isDecimalNovellaNumbering &&
    titleScore >= 0.85 &&
    authorScore !== null &&
    authorScore >= 0.8 &&
    narratorScore !== null &&
    narratorScore >= 0.8 &&
    durationLabel === 'exact match';

  if (softenDecimalNovellaConflict) {
    sequenceStatus = 'neutral';
  }

  let disqualified = false;
  if (titleScore < 0.45) {
    disqualified = true;
  } else if (
    sequenceConflict &&
    !softenDecimalNovellaConflict &&
    localSeq &&
    localSeq.strength === 'strong'
  ) {
    const titleOrSubtitleExplicit =
      localSeq.source === 'title' ||
      localSeq.source === 'subtitle' ||
      localSeq.source === 'path_explicit';
    const candidateTitleHasConflictingSeq =
      candSeqInfo.titleSequence !== null && candSeqInfo.titleSequence !== localSeq.value;

    if (titleOrSubtitleExplicit || candidateTitleHasConflictingSeq) {
      disqualified = true;
    }
  }

  const reasons: string[] = [];
  let weightedSum = titleScore * 0.4;
  let totalWeight = 0.4;
  reasons.push(`${bestTitleLabel} ${Math.round(titleScore * 100)}%`);

  if (authorScore !== null) {
    const authorWeight = authorSource === 'db' ? 0.2 : authorSource === 'filename' ? 0.18 : 0.12;
    weightedSum += authorScore * authorWeight;
    totalWeight += authorWeight;
    const authorLabel =
      authorSource === 'filename'
        ? 'Filename author'
        : authorSource === 'folder'
          ? 'Folder author'
          : 'Author';
    reasons.push(`${authorLabel} ${Math.round(authorScore * 100)}%`);
  }
  if (durationScore !== null) {
    weightedSum += durationScore * 0.25;
    totalWeight += 0.25;
    reasons.push(
      durationLabel ? `Duration ${durationLabel}` : `Duration ${Math.round(durationScore * 100)}%`
    );
  }
  if (narratorScore !== null) {
    const narratorWeight = book.explicitNarrator ? 0.25 : 0.1;
    weightedSum += narratorScore * narratorWeight;
    totalWeight += narratorWeight;
    reasons.push(
      `${dbNarrators.length > 0 ? 'Narrator' : 'Path narrator'} ${Math.round(narratorScore * 100)}%`
    );
  }
  if (seriesScore !== null) {
    weightedSum += seriesScore * 0.05;
    totalWeight += 0.05;
    if (seriesScore >= 0.6) {
      reasons.push(`Series ${Math.round(seriesScore * 100)}%`);
    }
  }

  let score = totalWeight > 0 ? weightedSum / totalWeight : 0;

  if (sequenceStatus === 'match') {
    score += 0.12;
    if (localSeq) reasons.push(`Book #${localSeq.value} match`);
  } else if (softenDecimalNovellaConflict) {
    score -= 0.05;
    reasons.push('Novella # differs');
  } else if (sequenceStatus === 'conflict') {
    score -= 0.4;
    reasons.push('Book # mismatch');
  }

  const localIsOmnibus =
    isOmnibusText(book.title) || isOmnibusText(book.subtitle) || isSequenceRange(localSeq?.value);
  const candIsOmnibus =
    isOmnibusText(cand.title) ||
    isOmnibusText(cand.subtitle) ||
    Array.from(candSeqInfo.all).some((s) => isSequenceRange(s));
  if (localIsOmnibus !== candIsOmnibus) {
    score -= 0.3;
    reasons.push(candIsOmnibus ? 'Omnibus mismatch' : 'Single-book mismatch');
  }

  const localIsDramatized =
    isDramatizedText(book.title) ||
    isDramatizedText(book.subtitle) ||
    isDramatizedText(book.series) ||
    isDramatizedText(book.relativePath) ||
    localNarrators.some((n) => isDramatizedText(n));
  const candIsDramatized =
    isDramatizedText(cand.title) ||
    isDramatizedText(cand.subtitle) ||
    isDramatizedText(cand.publisher) ||
    cand.narrators.some((n) => isDramatizedText(n)) ||
    candSeriesNames.some((s) => isDramatizedText(s));
  if (localIsDramatized !== candIsDramatized) {
    score -= 0.3;
    reasons.push(candIsDramatized ? 'Dramatized mismatch' : 'Standard edition mismatch');
  }

  const localIsSplitPart =
    isSplitPartText(book.title) ||
    isSplitPartText(book.subtitle) ||
    isSplitPartText(book.relativePath);
  const candIsSplitPart = isSplitPartText(cand.title) || isSplitPartText(cand.subtitle);
  if (localIsSplitPart !== candIsSplitPart) {
    score -= 0.25;
    reasons.push(candIsSplitPart ? 'Split-part mismatch' : 'Complete-edition mismatch');
  }

  const localIsStudyGuide =
    isStudyGuideOrSummaryText(book.title) || isStudyGuideOrSummaryText(book.subtitle);
  const candIsStudyGuide =
    isStudyGuideOrSummaryText(cand.title) || isStudyGuideOrSummaryText(cand.subtitle);
  if (localIsStudyGuide !== candIsStudyGuide) {
    score -= 0.35;
    reasons.push(candIsStudyGuide ? 'Summary/guide mismatch' : 'Full-book mismatch');
  }

  if (score < minScore) {
    disqualified = true;
  }

  let confidencePercent = Math.max(0, Math.min(100, Math.round(score * 100)));
  if (sequenceStatus === 'conflict') {
    confidencePercent = Math.min(50, confidencePercent);
  }

  return {
    candidate: cand,
    score,
    confidencePercent,
    durationLabel,
    breakdown: reasons.join(' · '),
    titleScore,
    authorScore,
    durationScore,
    narratorScore,
    seriesScore,
    sequenceStatus,
    disqualified,
  };
}

export function toConfidenceDTO(scored: ScoredAudibleCandidate): AudibleMatchConfidenceDTO {
  return {
    score: scored.confidencePercent,
    durationLabel: scored.durationLabel,
    breakdown: scored.breakdown,
    sequenceStatus: scored.sequenceStatus,
  };
}

/**
 * Selects the best confident Audible match for Quick Match, or returns null when
 * no candidate passes confidence and sequence-consistency checks.
 */
export function pickBestAudibleMatch(
  book: QuickMatchBookInput,
  candidates: AudibleBookMatch[],
  minConfidence = 55
): AudibleBookMatch | null {
  if (candidates.length === 0) return null;

  const pathCues = extractPathMetadataCues(
    book.relativePath,
    resolveBookTrackFilenames(book),
    resolveLocalAuthorsRaw(book),
    resolveLocalNarratorsRaw(book)
  );
  const effectiveMinScore = Math.max(0, Math.min(1, minConfidence / 100));
  const targetAsin = book.asin?.trim().toLowerCase() || pathCues.asin?.toLowerCase() || null;
  if (targetAsin) {
    const exact = candidates.find((c) => c.asin.trim().toLowerCase() === targetAsin);
    if (exact) {
      const scoredExact = scoreAudibleCandidate(book, exact, effectiveMinScore);
      if (!scoredExact.disqualified) return exact;
    }
  }
  let best: ScoredAudibleCandidate | null = null;
  for (const cand of candidates) {
    const scored = scoreAudibleCandidate(book, cand, effectiveMinScore);
    if (scored.disqualified || scored.sequenceStatus === 'conflict') continue;
    if (minConfidence > 0 && scored.confidencePercent < minConfidence) continue;
    if (!best || scored.score > best.score) {
      best = scored;
    }
  }

  return best?.candidate ?? null;
}

function pickPrimarySearchAuthor(book: QuickMatchBookInput): string | undefined {
  const candidates =
    book.authors && book.authors.length > 0 ? book.authors : splitBasicNames(book.author);
  if (candidates.length > 0) {
    const nonRole = candidates.find((name) => !AUTHOR_ROLE_SUFFIX_PATTERN.test(name));
    const chosen = cleanQueryAuthor(nonRole ?? candidates[0]);
    if (chosen) return chosen;
  }
  return cleanQueryAuthor(book.author);
}

function dbTitleLooksLikeSeriesPlaceholder(
  cleanedTitle: string,
  pathCues: PathMetadataCues,
  book: QuickMatchBookInput
): boolean {
  const normTitle = normalizeForMatch(cleanedTitle);
  if (!normTitle) return false;

  const seriesCandidates = [
    pathCues.filenameSeries,
    pathCues.folderSeries,
    book.seriesList?.[0]?.name,
    book.series,
  ]
    .map((s) => normalizeForMatch(s))
    .filter((s) => s.length >= 3);

  for (const normSeries of seriesCandidates) {
    if (normTitle === normSeries) return true;
    if (
      normTitle.startsWith(`${normSeries} `) &&
      /^(?:(?:book|bk|vol|volume|part|pt|tome)\s+)?\d+(?:\.\d+)?$/.test(
        normTitle.slice(normSeries.length + 1).trim()
      )
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Builds ordered, deduplicated Audible search queries for Quick Match & smart auto-search.
 */
export function buildQuickMatchSearchQueries(book: QuickMatchBookInput): AudibleSearchQuery[] {
  const cleanedTitle = cleanQueryTitle(book.title);
  const localAuthorsRaw = resolveLocalAuthorsRaw(book);
  const dbAuthor = pickPrimarySearchAuthor(book);
  const pathCues = extractPathMetadataCues(
    book.relativePath,
    resolveBookTrackFilenames(book),
    localAuthorsRaw.length > 0 ? localAuthorsRaw : dbAuthor ? [dbAuthor] : undefined,
    resolveLocalNarratorsRaw(book)
  );

  const filenamePrimaryAuthor = cleanQueryAuthor(pathCues.filenameAuthor);
  const folderPrimaryAuthor = cleanQueryAuthor(pathCues.folderAuthor);
  const primaryAuthor = dbAuthor ?? filenamePrimaryAuthor ?? undefined;
  const localSeq = extractLocalSequenceInfo(book);

  const confirmedSeriesName =
    book.seriesList?.[0]?.name ??
    book.series ??
    pathCues.filenameSeries ??
    pathCues.folderSeries ??
    null;
  const fallbackSeriesFolder =
    !confirmedSeriesName && pathCues.parentFolder ? pathCues.parentFolder : null;
  const effectiveSeriesName = confirmedSeriesName ?? fallbackSeriesFolder;
  const dbAuthorMatchesFallbackFolder = Boolean(
    fallbackSeriesFolder &&
    dbAuthor &&
    normalizeForMatch(dbAuthor) === normalizeForMatch(fallbackSeriesFolder)
  );

  const rawQueries: AudibleSearchQuery[] = [];

  if (!book.asin?.trim() && pathCues.asin) {
    rawQueries.push({ title: cleanedTitle || book.title, asin: pathCues.asin });
  }

  const cueTitle = pathCues.filenameTitle ?? pathCues.folderTitle;
  const cueAuthor = dbAuthor ?? filenamePrimaryAuthor ?? folderPrimaryAuthor ?? undefined;
  const normCleanedTitle = normalizeForMatch(cleanedTitle);
  const normCueTitle = normalizeForMatch(cueTitle);

  const codePrefixedTitle = parseSeriesCodePrefixedStem(book.title, effectiveSeriesName);
  const coreTitleFromCleaned = extractCoreTitleSegment(cleanedTitle);
  const titleHasStrippedIndexPrefix =
    Boolean(cueTitle && normCueTitle.length >= 2) &&
    normCueTitle !== normCleanedTitle &&
    ((coreTitleFromCleaned !== null && normalizeForMatch(coreTitleFromCleaned) === normCueTitle) ||
      (codePrefixedTitle?.title !== null &&
        codePrefixedTitle?.title !== undefined &&
        normalizeForMatch(codePrefixedTitle.title) === normCueTitle));

  const cueHasDistinctRealTitle =
    Boolean(cueTitle && normCueTitle.length >= 2) &&
    normCueTitle !== normCleanedTitle &&
    ((!normCueTitle.startsWith(`${normCleanedTitle} `) &&
      !normCleanedTitle.startsWith(`${normCueTitle} `) &&
      dbTitleLooksLikeSeriesPlaceholder(cleanedTitle, pathCues, book)) ||
      titleHasStrippedIndexPrefix);

  const titleIsPureCodeOrNumber =
    !cueTitle &&
    Boolean(cleanedTitle) &&
    (looksLikeLeadingIndexOrCodeSegment(cleanedTitle) ||
      codePrefixedTitle?.title === null ||
      GENERIC_TRACK_STEM_REGEX.test(cleanedTitle));

  const titleAlreadyHasSeq =
    extractExplicitSequenceFromText(cleanedTitle) !== null ||
    extractTrailingBookNumber(cleanedTitle) !== null;

  const normSubtitle = normalizeForMatch(book.subtitle);
  const normSeries = normalizeForMatch(confirmedSeriesName);
  const normPathStem = normalizeForMatch(getRelativePathStem(book.relativePath));

  const isPureSequenceSubtitle =
    normSubtitle.length > 0 &&
    /^(?:book|bk|episode|ep|vol|volume|part|pt|tome)\s+\d+(?:\.\d+)?(?:\s*-\s*\d+(?:\.\d+)?)?$/i.test(
      normSubtitle
    );

  const titleLooksLikeSeriesName =
    normCleanedTitle.length >= 3 &&
    ((normSubtitle.length > 0 &&
      (normSubtitle.includes(normCleanedTitle) || isPureSequenceSubtitle)) ||
      (normSeries.length > 0 &&
        (normSeries === normCleanedTitle || normSeries.includes(normCleanedTitle))) ||
      (normPathStem.length > 0 && normPathStem.startsWith(normCleanedTitle)));

  const numberedTitle =
    cleanedTitle && !titleAlreadyHasSeq && localSeq && titleLooksLikeSeriesName
      ? `${cleanedTitle} Book ${localSeq.value}`
      : null;

  const seriesBookQueryTitle =
    effectiveSeriesName && localSeq ? `${effectiveSeriesName} Book ${localSeq.value}` : null;
  const seriesBookAuthor = dbAuthorMatchesFallbackFolder ? undefined : primaryAuthor;

  const preferSeriesQueryFirst =
    Boolean(seriesBookQueryTitle) &&
    (titleIsPureCodeOrNumber ||
      (Boolean(confirmedSeriesName) && !cueAuthor && !titleLooksLikeSeriesName));

  if (preferSeriesQueryFirst && seriesBookQueryTitle) {
    rawQueries.push({
      title: seriesBookQueryTitle,
      author: seriesBookAuthor,
      preferKeywords: true,
    });
  }

  if (cueHasDistinctRealTitle && cueTitle) {
    rawQueries.push({ title: cueTitle, author: cueAuthor });
    // Immediately follow a stripped/extracted title with the series+number keyword query
    // so alternate/regional/short titles (e.g. "DW09 - Eric", "HP01 - Philosopher's Stone")
    // fall back to "{Series} Book {#}" before noisy raw DB titles.
    if (seriesBookQueryTitle && !preferSeriesQueryFirst) {
      rawQueries.push({
        title: seriesBookQueryTitle,
        author: seriesBookAuthor,
        preferKeywords: true,
      });
    }
  }

  if (numberedTitle) {
    rawQueries.push({ title: numberedTitle, author: primaryAuthor });
  }
  if (cleanedTitle && !titleIsPureCodeOrNumber) {
    rawQueries.push({
      title: cleanedTitle,
      author: primaryAuthor,
    });
  }

  if (seriesBookQueryTitle && !preferSeriesQueryFirst && !cueHasDistinctRealTitle) {
    rawQueries.push({
      title: seriesBookQueryTitle,
      author: seriesBookAuthor,
      preferKeywords: true,
    });
  }

  if (cueTitle && !cueHasDistinctRealTitle && normCueTitle && normCueTitle !== normCleanedTitle) {
    rawQueries.push({ title: cueTitle, author: cueAuthor });
  }

  // If the cleaned title has a "<Series/Prefix> <N> - <Book Title>" structure
  // (e.g. "Alcatraz 3 - The Knights of Crystallia"), also include the bare
  // book title so Audible can match alternate/dramatized editions when the
  // prefixed query only returns a single mismatched-duration edition.
  const numberedPrefixDashMatch = cleanedTitle.match(
    /^.+?(?:\s+#?|\s+(?:book|bk\.?|vol\.?|volume|part|pt\.?)\s*#?)\d+(?:\.\d+)?\s+[-–—:]\s+(.+)$/i
  );
  const strippedPrefixedBookTitle = numberedPrefixDashMatch?.[1]?.trim();
  if (
    strippedPrefixedBookTitle &&
    strippedPrefixedBookTitle.length >= 3 &&
    normalizeForMatch(strippedPrefixedBookTitle) !== normCleanedTitle
  ) {
    rawQueries.push({ title: strippedPrefixedBookTitle, author: primaryAuthor });
  }

  const toggled =
    cleanedTitle && !titleIsPureCodeOrNumber ? toggleQueryBookPhrase(cleanedTitle) : null;
  if (toggled) {
    rawQueries.push({ title: toggled, author: primaryAuthor });
  }

  if (seriesBookQueryTitle && seriesBookAuthor) {
    rawQueries.push({
      title: seriesBookQueryTitle,
      preferKeywords: true,
    });
  }

  if (cueHasDistinctRealTitle && cueTitle && cueAuthor) {
    rawQueries.push({ title: cueTitle });
  }
  if (primaryAuthor) {
    if (numberedTitle) {
      rawQueries.push({ title: numberedTitle });
    }
    if (cleanedTitle && !titleIsPureCodeOrNumber) {
      rawQueries.push({ title: cleanedTitle });
    }
  }
  if (titleIsPureCodeOrNumber && cleanedTitle) {
    rawQueries.push({ title: cleanedTitle, author: primaryAuthor });
  }

  const seen = new Set<string>();
  const out: AudibleSearchQuery[] = [];
  for (const q of rawQueries) {
    const titleTrim = q.title.trim();
    const authorTrim = q.author?.trim() || undefined;
    const asinTrim = q.asin?.trim().toUpperCase() || undefined;
    if (!asinTrim && !titleTrim && !authorTrim) continue;
    const key = asinTrim
      ? `asin::${asinTrim}`
      : `${titleTrim.toLowerCase()}::${(authorTrim ?? '').toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      title: titleTrim,
      ...(authorTrim ? { author: authorTrim } : {}),
      ...(asinTrim ? { asin: asinTrim } : {}),
      ...(q.preferKeywords ? { preferKeywords: true } : {}),
    });
  }
  return out;
}

/**
 * Builds concise, human-labeled 1-click search suggestions for the Match with Audible UI.
 */
export function buildSuggestedSearchQueries(book: QuickMatchBookInput): SuggestedAudibleQuery[] {
  const rawTitleLower = book.title.trim().toLowerCase();
  const rawAuthorLower = (book.author ?? '').trim().toLowerCase();

  const localAuthorsRaw = resolveLocalAuthorsRaw(book);
  const dbAuthor = pickPrimarySearchAuthor(book);
  const pathCues = extractPathMetadataCues(
    book.relativePath,
    resolveBookTrackFilenames(book),
    localAuthorsRaw.length > 0 ? localAuthorsRaw : dbAuthor ? [dbAuthor] : undefined,
    resolveLocalNarratorsRaw(book)
  );
  const filenamePrimaryAuthor = cleanQueryAuthor(pathCues.filenameAuthor);
  const folderPrimaryAuthor = cleanQueryAuthor(pathCues.folderAuthor);
  const cleanedTitle = cleanQueryTitle(book.title);
  const localSeq = extractLocalSequenceInfo(book);

  const candidates: SuggestedAudibleQuery[] = [];
  const seen = new Set<string>();

  const pushUnique = (item: SuggestedAudibleQuery, allowMatchRaw = false) => {
    const key = item.asin
      ? `asin::${item.asin.toUpperCase()}`
      : `${item.title.trim().toLowerCase()}::${(item.author ?? '').trim().toLowerCase()}`;
    if (seen.has(key)) return;
    if (
      !allowMatchRaw &&
      !item.asin &&
      item.title.trim().toLowerCase() === rawTitleLower &&
      (item.author ?? '').trim().toLowerCase() === rawAuthorLower
    ) {
      return;
    }
    seen.add(key);
    candidates.push(item);
  };

  if (pathCues.asin && pathCues.asin.toUpperCase() !== (book.asin ?? '').trim().toUpperCase()) {
    pushUnique({
      title: '',
      asin: pathCues.asin,
      label: `ASIN ${pathCues.asin}`,
      source: 'asin',
      sourceLabel: 'Path ASIN',
    });
  }

  if (pathCues.filenameTitle) {
    const author = filenamePrimaryAuthor ?? dbAuthor;
    pushUnique({
      title: pathCues.filenameTitle,
      ...(author ? { author } : {}),
      label: author ? `${pathCues.filenameTitle} · ${author}` : pathCues.filenameTitle,
      source: 'filename',
      sourceLabel: 'Filename',
    });
    if (author) {
      pushUnique({
        title: pathCues.filenameTitle,
        label: pathCues.filenameTitle,
        source: 'filename',
        sourceLabel: 'Filename title',
      });
    }
  }

  if (pathCues.folderTitle) {
    const author = dbAuthor ?? filenamePrimaryAuthor ?? folderPrimaryAuthor;
    pushUnique({
      title: pathCues.folderTitle,
      ...(author ? { author } : {}),
      label: author ? `${pathCues.folderTitle} · ${author}` : pathCues.folderTitle,
      source: 'folder',
      sourceLabel: 'Folder',
    });
  }

  const inferredAuthor = dbAuthor ?? filenamePrimaryAuthor;
  const confirmedSeriesName =
    book.seriesList?.[0]?.name ??
    book.series ??
    pathCues.filenameSeries ??
    pathCues.folderSeries ??
    null;
  const fallbackSeriesFolder =
    !confirmedSeriesName && pathCues.parentFolder ? pathCues.parentFolder : null;
  const effectiveSeriesName = confirmedSeriesName ?? fallbackSeriesFolder;

  if (effectiveSeriesName && localSeq) {
    const seriesAuthor =
      fallbackSeriesFolder &&
      inferredAuthor &&
      normalizeForMatch(inferredAuthor) === normalizeForMatch(fallbackSeriesFolder)
        ? undefined
        : inferredAuthor;
    const seriesQuery = `${effectiveSeriesName} Book ${localSeq.value}`;
    pushUnique({
      title: seriesQuery,
      ...(seriesAuthor ? { author: seriesAuthor } : {}),
      label: seriesAuthor ? `${seriesQuery} · ${seriesAuthor}` : seriesQuery,
      source: 'series',
      sourceLabel: 'Series',
    });
  }

  if (cleanedTitle) {
    if (cleanedTitle.toLowerCase() !== rawTitleLower || (inferredAuthor && !rawAuthorLower)) {
      pushUnique({
        title: cleanedTitle,
        ...(inferredAuthor ? { author: inferredAuthor } : {}),
        label: inferredAuthor ? `${cleanedTitle} · ${inferredAuthor}` : cleanedTitle,
        source: 'cleaned',
        sourceLabel: 'Cleaned',
      });
    }
    if (inferredAuthor && cleanedTitle.toLowerCase() !== rawTitleLower) {
      pushUnique({
        title: cleanedTitle,
        label: cleanedTitle,
        source: 'cleaned',
        sourceLabel: 'Cleaned title',
      });
    }
  }

  if (!(effectiveSeriesName && localSeq) && cleanedTitle) {
    const toggled = toggleQueryBookPhrase(cleanedTitle);
    if (toggled) {
      pushUnique({
        title: toggled,
        ...(inferredAuthor ? { author: inferredAuthor } : {}),
        label: inferredAuthor ? `${toggled} · ${inferredAuthor}` : toggled,
        source: 'series',
        sourceLabel: 'Book #',
      });
    }
  }

  return candidates.slice(0, 5);
}
