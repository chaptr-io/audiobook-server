import { normalizeStringList } from '../metadata-utils';
import type { AudioIdentifyResult } from './types';

function cleanParsedField(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw
    .replace(/^[\s,.:;—–-]+|[\s,.:;—–-]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length >= 2 ? cleaned : null;
}

const TITLE_CASE_MINOR_WORDS = new Set([
  'a',
  'an',
  'the',
  'and',
  'but',
  'or',
  'nor',
  'for',
  'so',
  'yet',
  'as',
  'at',
  'by',
  'in',
  'of',
  'off',
  'on',
  'per',
  'to',
  'up',
  'via',
]);

function capitalizeWordToken(word: string, forceCapitalize: boolean): string {
  const lower = word.toLowerCase();
  if (!forceCapitalize && TITLE_CASE_MINOR_WORDS.has(lower)) {
    return lower;
  }
  return lower.replace(/^([^a-zA-Z]*)([a-zA-Z])/, (_, prefix: string, first: string) => {
    return `${prefix}${first.toUpperCase()}`;
  });
}

function normalizeParsedTitleCase(value: string | null): string | null {
  if (!value) return null;
  const hasLower = /[a-z]/.test(value);
  const hasUpper = /[A-Z]/.test(value);
  // Preserve mixed-case values (e.g. GraphicAudio, McGraw-Hill, iRobot, RBmedia).
  if (hasLower && hasUpper) return value;
  // Preserve short all-caps acronyms (e.g. BBC, NPR, HBO).
  if (hasUpper && !hasLower && value.length <= 4 && !/\s/.test(value)) return value;
  if (!hasLower && !hasUpper) return value;

  const words = value.split(/\s+/);
  let forceNext = true;
  return words
    .map((word, index) => {
      const isEdge = index === 0 || index === words.length - 1;
      const force = isEdge || forceNext;
      const formatted = word.includes('-')
        ? word
            .split('-')
            .map((part, partIdx) => capitalizeWordToken(part, force || partIdx === 0))
            .join('-')
        : capitalizeWordToken(word, force);
      forceNext = /[:—–?!]$/.test(word);
      return formatted;
    })
    .join(' ');
}

const NUMBER_WORD_MAP: Record<string, string> = {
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

const SERIES_NUMBER_PATTERN =
  '\\d+(?:\\.\\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty';

const STRUCTURAL_NUMBER_PATTERN = `(?:${SERIES_NUMBER_PATTERN}|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|i|ii|iii|iv|v|vi|vii|viii|ix|x)`;

const STRUCTURAL_HEADING_STOP = `(?:chapter|prologue|epilogue|interlude|prelude|preface|foreword|introduction|dedication|acknowledgments|acknowledgements|author's\\s+note|afterword|appendix|glossary|dramatis\\s+personae|cast\\s+of\\s+characters|(?:act|part|book|volume|vol\\.?|section|disc|disk|track|side)\\s+${STRUCTURAL_NUMBER_PATTERN})`;

const PERSON_STOP_TERMS = `(?:and\\s+(?:directed|produced|published|adapted|edited|engineered|recorded|mastered)\\s+by|(?:directed|written|narrated|read|performed|produced|published|adapted|translated|illustrated|edited|recorded|engineered|mastered|music)\\s+by|sound\\s+design|executive\\s+producer|with\\s+a\\s+foreword|with\\s+an\\s+introduction|featuring|starring|copyright|published|produced|unabridged|abridged|this\\s+(?:audiobook|recording|unabridged)|audible|all\\s+rights|for\\s+more|visit|thank\\s+you|thanks\\s+for|hope\\s+you\\s+enjoyed|end\\s+of|opening\\s+credits|end\\s+credits|credits|${STRUCTURAL_HEADING_STOP})`;

const NAME_ABBREV_PREFIX = '(?:[A-Za-z]|St|Dr|Mr|Mrs|Ms|Prof)';

// Stop a person-name clause on punctuation or stop terms, without cutting off
// initials/abbreviations like "B.V. Larson", "J. R. R. Tolkien", or "St. Clair".
const PERSON_CLAUSE_END = `(?:[,;!?]|(?<!\\b${NAME_ABBREV_PREFIX})\\.(?![A-Za-z])|\\.(?![A-Za-z]|\\s+(?!${PERSON_STOP_TERMS}\\b)[A-Z])|\\s+${PERSON_STOP_TERMS}\\b|$)`;

const KNOWN_PUBLISHERS_RE =
  /^(?:audible|recorded books|macmillan|penguin|harper|brilliance|tantor|podium|blackstone|graphicaudio|graphic audio|soundbooth|dreamscape|hachette|simon|random house|oasis|highbridge|bolinda|rbmedia|wf howes)\b/i;

const NAME_PARTICLES = new Set([
  'de',
  'del',
  'della',
  'di',
  'da',
  'van',
  'von',
  'der',
  'den',
  'la',
  'le',
  'du',
  'des',
  'dos',
  'das',
  'st',
  'st.',
  'al',
  'bin',
  'ibn',
]);

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function stripTitleLeadIns(raw: string): string {
  let current = raw.trim();
  for (let i = 0; i < 3; i++) {
    const next = current
      .replace(
        /^(?:(?:audible|recorded books|graphicaudio)\s+presents[:,]?\s*|(?:we\s+|[A-Za-z][A-Za-z&'.]+(?:\s+[A-Za-z][A-Za-z&'.]+){0,2}\s+)?hopes?\s+you(?:'ve|\s+have)?\s+enjoyed\s+(?:listening\s+to\s+)?|(?:thank\s+you|thanks)\s+for\s+listening\s+to\s+|you(?:'ve|\s+have)\s+been\s+listening\s+to\s+|you\s+(?:have\s+)?just\s+(?:finished\s+)?listening\s+to\s+|(?:this|that)\s+(?:has\s+been|was|concludes)\s+|(?:this\s+is\s+)?(?:the\s+)?end\s+of\s+|welcome\s+to\s+|(?:now\s+)?presenting\s+|this\s+is\s+)/i,
        ''
      )
      .replace(
        /^(?:(?:the|an?|this)\s+)?(?:(?:un)?abridged\s+)?(?:audiobook|audio\s+book|recording|production|presentation|edition)\s+of\s+/i,
        ''
      )
      .trim();
    if (next === current) break;
    current = next;
  }
  return current;
}

function trimPersonNameClause(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || !/^[A-Z]/.test(trimmed)) return trimmed;

  const tokens = trimmed.split(/\s+/);
  const kept: string[] = [];

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    const stripped = token.replace(/^[,;&]+|[,;&]+$/g, '');
    const lower = stripped.toLowerCase();

    if (
      (lower === 'and' || lower === 'with' || token === '&') &&
      tokens[i + 1]?.toLowerCase() === 'a' &&
      tokens[i + 2]?.toLowerCase() === 'full' &&
      tokens[i + 3]?.replace(/[,;]+$/, '').toLowerCase() === 'cast'
    ) {
      kept.push(token, tokens[i + 1]!, tokens[i + 2]!, tokens[i + 3]!);
      i += 3;
      continue;
    }
    if (
      (lower === 'and' || lower === 'with' || token === '&') &&
      tokens[i + 1]?.toLowerCase() === 'full' &&
      tokens[i + 2]?.replace(/[,;]+$/, '').toLowerCase() === 'cast'
    ) {
      kept.push(token, tokens[i + 1]!, tokens[i + 2]!);
      i += 2;
      continue;
    }
    if (lower === 'full' && tokens[i + 1]?.replace(/[,;]+$/, '').toLowerCase() === 'cast') {
      kept.push(token, tokens[i + 1]!);
      i += 1;
      continue;
    }

    if (token === '&' || /^[A-Z]/.test(stripped)) {
      kept.push(token);
      continue;
    }

    if (lower === 'and' || lower === 'with') {
      const next = tokens[i + 1]?.replace(/^[,;&]+|[,;&]+$/g, '') ?? '';
      if (/^[A-Z]/.test(next) || NAME_PARTICLES.has(next.toLowerCase())) {
        kept.push(token);
        continue;
      }
      break;
    }

    if (NAME_PARTICLES.has(lower)) {
      let j = i + 1;
      while (
        j < tokens.length &&
        NAME_PARTICLES.has((tokens[j] ?? '').replace(/^[,;&]+|[,;&]+$/g, '').toLowerCase())
      ) {
        j += 1;
      }
      const afterParticles = (tokens[j] ?? '').replace(/^[,;&]+|[,;&]+$/g, '');
      if (/^[A-Z]/.test(afterParticles)) {
        kept.push(token);
        continue;
      }
      break;
    }

    break;
  }

  return kept.join(' ').replace(/[\s,;&]+$/, '');
}

function matchFirstCreditClause(text: string, regex: RegExp): RegExpMatchArray | null {
  for (const match of text.matchAll(regex)) {
    const candidate = match[1]?.trim() ?? '';
    if (/^[A-Z]/.test(candidate) || /^(?:a\s+)?full\s+cast\b/i.test(candidate)) {
      return match;
    }
  }
  return null;
}

function splitPersonNames(raw: string | null | undefined): string[] {
  if (!raw) return [];
  const trimmed = trimPersonNameClause(raw);
  const parts = trimmed
    .replace(/\b(?:and|with)\s+(?:a\s+)?full\s+cast\b/gi, ', Full Cast')
    .replace(/^a\s+full\s+cast$/i, 'Full Cast')
    .split(/\s*(?:,|;|&|\band\b|\bwith\b)\s*/i)
    .map((p) => cleanParsedField(p))
    .filter((p): p is string => p !== null && p.length <= 60);
  return normalizeStringList(parts);
}

/**
 * whisper.cpp's whisper-server splits long segments on BPE token boundaries when
 * `--split-on-word` is not enabled, emitting `\n ` for word-boundary breaks and
 * bare `\n` (with no leading space) for mid-word subword continuations (e.g.
 * `Travis B\nouldry.`, `Kunapan\neni`). Rejoin those mid-word splits without
 * altering ordinary newline-separated transcripts.
 */
export function repairWhisperMidWordBreaks(transcript: string, force = false): string {
  if (!transcript) return transcript;
  if (!force && !/\r?\n \S/.test(transcript)) {
    return transcript;
  }
  return transcript.replace(/([A-Za-zÀ-ÖØ-öø-ÿ])\r?\n(?=[a-zà-öø-ÿ])/g, '$1');
}

/**
 * Deterministic parser for standard audiobook intro/outro credit transcripts
 * produced by Whisper / OpenAI-compatible transcription endpoints.
 */
export function parseAudiobookCreditsTranscript(
  transcript: string
): Omit<AudioIdentifyResult, 'provider' | 'model' | 'transcript' | 'elapsedMs'> {
  const normalized = repairWhisperMidWordBreaks(transcript).replace(/\s+/g, ' ').trim();

  let title: string | null = null;
  let subtitle: string | null = null;
  let authors: string[] = [];
  let narrators: string[] = [];
  let series: string | null = null;
  let seriesIndex: string | null = null;
  let publisher: string | null = null;
  let publishedYear: number | null = null;
  let abridged: boolean | null = null;
  let dramatized: boolean | null = null;

  if (!normalized) {
    return {
      title,
      subtitle,
      authors,
      narrators,
      series,
      seriesIndex,
      publisher,
      publishedYear,
      abridged,
      dramatized,
    };
  }

  // Dramatized / GraphicAudio detection
  if (
    /\b(?:graphic\s*audio|a\s+movie\s+in\s+your\s+mind|dramatized\s+adaptation|full[\s-]*cast\s+(?:production|recording|audio))\b/i.test(
      normalized
    )
  ) {
    dramatized = true;
  }

  // Abridged vs Unabridged
  if (/\bunabridged\b/i.test(normalized)) {
    abridged = false;
  } else if (/\babridged\b/i.test(normalized)) {
    abridged = true;
  }

  // Publisher via "<Publisher> presents" / "This is Audible." / "published/produced by <Publisher>"
  // Do not allow "." followed by whitespace to cross a sentence boundary (e.g. "This is Audible. Audible Frontiers presents").
  const presentsMatch = normalized.match(
    /(?:^|[.!?]\s+)(?:this\s+is\s+)?([A-Za-z](?:[A-Za-z0-9&'\-\s]|\.(?!\s)|(?<=\b(?:[A-Za-z]|St))\.\s){1,40}?)\s+presents\b/i
  );
  if (presentsMatch?.[1]) {
    const pub = cleanParsedField(presentsMatch[1]);
    if (
      pub &&
      (KNOWN_PUBLISHERS_RE.test(pub) || (/^[A-Z]/.test(pub) && pub.split(/\s+/).length <= 4))
    ) {
      publisher = pub;
    }
  }
  if (!publisher) {
    const pubByMatch = normalized.match(
      /\b(?:published|produced)\s+by\s+([A-Z][A-Za-z0-9&'.\s]{1,45}?)(?=[.,;!?]|\s+(?:in|copyright|\d{4}|all\s+rights|and\s+(?:directed|produced|published))\b|$)/i
    );
    if (pubByMatch?.[1]) {
      publisher = cleanParsedField(pubByMatch[1]);
    }
  }
  if (!publisher) {
    const prodCopyrightMatch = normalized.match(
      /\b(?:production|recording|audio)\s+copyright\s+(?:©\s*|℗\s*)?(?:(?:19|20)\d{2}\s+)?by\s+([A-Z][A-Za-z0-9&'.\s]{1,45}?)(?=[.,;!?]|\s+(?:all\s+rights|and\s+(?:directed|produced|published))\b|$)/i
    );
    if (prodCopyrightMatch?.[1]) {
      publisher = cleanParsedField(prodCopyrightMatch[1]);
    }
  }
  if (!publisher) {
    const aProdMatch = normalized.match(
      /\ban?\s+([A-Z](?:[A-Za-z0-9&'\-\s]|\.(?!\s)|(?<=\b(?:[A-Za-z]|St))\.\s){1,40}?)\s+production\b/i
    );
    if (aProdMatch?.[1]) {
      const pub = cleanParsedField(aProdMatch[1]);
      if (pub && KNOWN_PUBLISHERS_RE.test(pub)) {
        publisher = pub;
      }
    }
  }
  if (!publisher && /\bthis\s+is\s+audible\b/i.test(normalized)) {
    publisher = 'Audible';
  }

  // Copyright / published year
  const yearMatch = normalized.match(
    /\b(?:copyright|©|℗|published\s+in)\s*(?:©\s*)?(19\d{2}|20\d{2})\b/i
  );
  if (yearMatch?.[1]) {
    publishedYear = Number.parseInt(yearMatch[1], 10);
  }

  // Narrator: "narrated by ...", "read by ...", "performed by ..."
  const narratorRegex = new RegExp(
    `\\b(?:narrated|read|performed)\\s+by\\s+([A-Za-z][A-Za-z.'\\-\\s,&]+?)(?=${PERSON_CLAUSE_END})`,
    'gi'
  );
  const narratorMatch = matchFirstCreditClause(normalized, narratorRegex);
  if (narratorMatch?.[1]) {
    narrators = splitPersonNames(narratorMatch[1]);
  }
  if (narrators.length === 0) {
    const outroSignoffNarrator = normalized.match(
      /(?:^|[.!?]\s+)[Tt]his\s+is\s+([A-Z][A-Za-z.'-]+(?:\s+[A-Za-z.'-]+){1,4})(?=[.,!]\s+(?:(?:[Ww]e\s+)?[Hh]opes?\s+you(?:'ve|\s+have)?\s+enjoyed|[Tt]hank(?:s|\s+you)\s+for\s+listening|[Yy]ou(?:'ve|\s+have)\s+been\s+listening)|,\s+thanking\s+you\s+for\s+listening)/
    );
    if (outroSignoffNarrator?.[1]) {
      const candidate = cleanParsedField(outroSignoffNarrator[1]);
      if (candidate && !KNOWN_PUBLISHERS_RE.test(candidate)) {
        narrators = splitPersonNames(candidate);
      }
    }
  }

  // Author: "written by ..." or "<Title>, by <Author>"
  const writtenByRegex = new RegExp(
    `\\bwritten\\s+by\\s+([A-Za-z][A-Za-z.'\\-\\s,&]+?)(?=${PERSON_CLAUSE_END})`,
    'gi'
  );
  const writtenByMatch = matchFirstCreditClause(normalized, writtenByRegex);
  if (writtenByMatch?.[1]) {
    authors = splitPersonNames(writtenByMatch[1]);
  }

  // Title + Author from "<Publisher> presents <Title>, written by / by <Author>"
  const presentsTitleAuthorRegex = new RegExp(
    `\\bpresents(?:\\s+(?:the|an?)\\s+(?:un)?abridged\\s+(?:audiobook\\s+|recording\\s+)?(?:edition\\s+)?(?:of)?)?[:,]?\\s+(.+?)(?<!\\b(?:narrated|read|performed|directed|published|produced))[,.]?\\s+(?:written\\s+)?by\\s+([A-Za-z][A-Za-z.'\\-\\s,&]+?)(?=${PERSON_CLAUSE_END})`,
    'i'
  );
  const presentsTitleAuthor = normalized.match(presentsTitleAuthorRegex);
  if (presentsTitleAuthor?.[1]) {
    title = cleanParsedField(presentsTitleAuthor[1]);
    if (authors.length === 0 && presentsTitleAuthor[2] && /^[A-Z]/.test(presentsTitleAuthor[2])) {
      authors = splitPersonNames(presentsTitleAuthor[2]);
    }
  }

  // Fallback: "<Publisher> presents <Title>, narrated/read/performed by <Narrator>" (no author credit)
  if (!title) {
    const presentsTitleNarrator = normalized.match(
      /\bpresents(?:\s+(?:the|an?)\s+(?:un)?abridged\s+(?:audiobook\s+|recording\s+)?(?:edition\s+)?(?:of)?)?[:,]?\s+(.+?)[,.]?\s+(?:narrated|read|performed)\s+by\b/i
    );
    if (presentsTitleNarrator?.[1]) {
      title = cleanParsedField(presentsTitleNarrator[1]);
    }
  }

  // Fallback: "This is <Title>, by <Author>" or "<Title>, by <Author>, narrated by <Narrator>"
  if (!title) {
    const genericTitleAuthorRegex = new RegExp(
      `(?:^|[.!?]\\s+)(?:this\\s+is\\s+)?([A-Z][^.;!?]{1,120}?)(?<!\\b(?:narrated|read|performed|directed|published|produced))[,.]?\\s+(?:written\\s+)?by\\s+([A-Z][A-Za-z.'\\-\\s,&]+?)(?=${PERSON_CLAUSE_END})`
    );
    const genericTitleAuthor = normalized.match(genericTitleAuthorRegex);
    if (genericTitleAuthor?.[1]) {
      const candidateTitle = cleanParsedField(stripTitleLeadIns(genericTitleAuthor[1]));
      if (
        candidateTitle &&
        !/^(?:audible|recorded books|copyright|this\s+program|this\s+audiobook|this\s+unabridged)/i.test(
          candidateTitle
        )
      ) {
        title = candidateTitle;
      }
      if (authors.length === 0 && genericTitleAuthor[2]) {
        authors = splitPersonNames(genericTitleAuthor[2]);
      }
    }
  }

  // Series + Book number: "Book 1 of the Stormlight Archive" / "Book One of More Gods Than Stars"
  const bookOfRegex = new RegExp(
    `\\b(?:book|volume|vol\\.?)\\s+(${SERIES_NUMBER_PATTERN})\\s+(?:of|in)\\s+(?:the\\s+)?([A-Za-z][A-Za-z0-9'\\-\\s]{1,50}?)(?=[.,;!?]|\\s+(?:by|written|narrated|read|performed|unabridged|abridged|copyright|published|produced)\\b|$)`,
    'i'
  );
  const bookOfMatch = normalized.match(bookOfRegex);
  if (bookOfMatch?.[1] && bookOfMatch[2]) {
    const rawSeq = bookOfMatch[1].toLowerCase();
    seriesIndex = NUMBER_WORD_MAP[rawSeq] ?? rawSeq;
    series = cleanParsedField(bookOfMatch[2].replace(/\s+series$/i, ''));

    // Strip the extracted series clause when it leaked into the end of title
    if (title && bookOfMatch[0]) {
      const strippedTitle = cleanParsedField(
        title.replace(new RegExp(`[,:;\\s—–-]*${escapeRegExp(bookOfMatch[0].trim())}$`, 'i'), '')
      );
      if (strippedTitle) {
        title = strippedTitle;
      }
    }
  }

  // Strip trailing edition noise from title (e.g. ", unabridged", "an unabridged audiobook")
  if (title) {
    const strippedEdition = cleanParsedField(
      title.replace(
        /[,:;\s—–-]+(?:an?\s+)?(?:(?:un)?abridged\s+(?:audiobook|recording|edition)|(?:un)?abridged)$/i,
        ''
      )
    );
    if (strippedEdition) {
      title = strippedEdition;
    }
  }

  // Split "Title: Subtitle" if present
  if (title && title.includes(':')) {
    const idx = title.indexOf(':');
    const left = cleanParsedField(title.slice(0, idx));
    const right = cleanParsedField(title.slice(idx + 1));
    if (left && right) {
      title = left;
      subtitle = right;
    }
  }

  return {
    title: normalizeParsedTitleCase(title),
    subtitle: normalizeParsedTitleCase(subtitle),
    authors,
    narrators,
    series: normalizeParsedTitleCase(series),
    seriesIndex,
    publisher: normalizeParsedTitleCase(publisher),
    publishedYear,
    abridged,
    dramatized,
  };
}
