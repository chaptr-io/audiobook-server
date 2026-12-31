import { desc, eq, sql } from 'drizzle-orm';
import type { AppDatabase } from '../db';
import { authors, bookAuthors, bookNarrators, narrators } from '../db/schema';

export interface AudioIdentifyBookContext {
  title?: string | null;
  authors?: string[];
  narrators?: string[];
  series?: string | null;
}

export interface AudioIdentifyLibraryHints {
  prompt: string | null;
  knownNarrators: string[];
  knownAuthors: string[];
}

const DEFAULT_PUBLISHERS = [
  'Podium Audio',
  'Audible',
  'Soundbooth Theater',
  'GraphicAudio',
  'Tantor Audio',
  'Recorded Books',
  'Blackstone Publishing',
];

const GENERIC_PERSON_NAMES = new Set([
  'full cast',
  'a full cast',
  'various',
  'unknown',
  'narrator',
  'author',
]);

const MAX_WHISPER_PROMPT_CHARS = 650;

function stripDiacritics(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function normalizePersonNameForExactMatch(value: string): string {
  return stripDiacritics(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function tokenizePersonName(value: string): string[] {
  return normalizePersonNameForExactMatch(value)
    .split(/\s+/)
    .filter((token) => token.length > 0);
}

/**
 * Lightweight English phonetic skeleton for surnames, designed to equate
 * common Whisper phonetic transcriptions (e.g. `Bouldry` / `Baldry` / `Baldree` -> `bldr`,
 * `Parsno` / `Parsneau` -> `prsn`, `Hayes` / `Hays` -> `hs`, `Beers` / `Bierce` -> `brs`).
 */
export function phoneticKey(word: string): string {
  let s = stripDiacritics(word)
    .toLowerCase()
    .replace(/[^a-z]/g, '');
  if (!s) return '';

  s = s
    .replace(/^kn/, 'n')
    .replace(/^wr/, 'r')
    .replace(/^gn/, 'n')
    .replace(/^ps/, 's')
    .replace(/eau/g, 'o')
    .replace(/ough/g, 'o')
    .replace(/ph/g, 'f')
    .replace(/ck/g, 'k')
    .replace(/c(?=[eiy])/g, 's')
    .replace(/c/g, 'k')
    .replace(/q/g, 'k')
    .replace(/x/g, 'ks')
    .replace(/dg(?=[eiy])/g, 'j')
    .replace(/g(?=[eiy])/g, 'j')
    .replace(/(?:sh|ch|ti(?=[aeiou])|ci(?=[aeiou]))/g, 'x')
    .replace(/th/g, '0')
    .replace(/wh/g, 'w')
    .replace(/z/g, 's')
    .replace(/([a-z0])\1+/g, '$1');

  const first = s[0]!;
  const rest = s.slice(1).replace(/[aeiouyhw]/g, '');
  return (first + rest).replace(/([a-z0])\1+/g, '$1');
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;

  let prev = new Array<number>(b.length + 1);
  let curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    const ai = a.charCodeAt(i - 1);
    for (let j = 1; j <= b.length; j++) {
      const cost = ai === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(prev[j]! + 1, curr[j - 1]! + 1, prev[j - 1]! + cost);
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[b.length]!;
}

function isAllowedSurnameDistance(
  phoneticLen: number,
  editDist: number,
  maxTokenLen: number
): boolean {
  if (phoneticLen <= 2) {
    return editDist <= (maxTokenLen <= 4 ? 1 : 2);
  }
  if (phoneticLen === 3) {
    return editDist / maxTokenLen <= 0.55;
  }
  return editDist / maxTokenLen <= 0.6;
}

/**
 * Resolves a parsed person name against canonical library names using exact
 * normalized matching first, then high-confidence phonetic + edit-distance
 * matching with a uniqueness guard to avoid false positives.
 */
export function canonicalizePersonName(raw: string, knownNames: readonly string[]): string {
  const trimmed = raw.trim();
  if (!trimmed || knownNames.length === 0) return trimmed;

  const normalizedRaw = normalizePersonNameForExactMatch(trimmed);
  if (!normalizedRaw || GENERIC_PERSON_NAMES.has(normalizedRaw)) {
    return trimmed;
  }

  for (const candidate of knownNames) {
    if (normalizePersonNameForExactMatch(candidate) === normalizedRaw) {
      return candidate;
    }
  }

  const rawTokens = tokenizePersonName(trimmed);
  if (rawTokens.length < 2) return trimmed;

  const rawFirst = rawTokens[0]!;
  const rawLast = rawTokens[rawTokens.length - 1]!;
  const rawLastPhonetic = phoneticKey(rawLast);
  if (rawLastPhonetic.length < 2) return trimmed;

  let bestScore = Number.POSITIVE_INFINITY;
  let bestMatches: string[] = [];

  for (const candidate of knownNames) {
    const candTokens = tokenizePersonName(candidate);
    if (candTokens.length < 2) continue;

    const candFirst = candTokens[0]!;
    const candLast = candTokens[candTokens.length - 1]!;

    const firstDist = rawFirst === candFirst ? 0 : levenshtein(rawFirst, candFirst);
    const firstMatches =
      firstDist === 0 ||
      (firstDist === 1 &&
        rawFirst.length >= 4 &&
        candFirst.length >= 4 &&
        rawFirst[0] === candFirst[0]);
    if (!firstMatches) continue;

    if (rawTokens.length >= 3 && candTokens.length >= 3) {
      const rawMid = rawTokens[1]!;
      const candMid = candTokens[1]!;
      if (rawMid[0] !== candMid[0]) continue;
    }

    if (phoneticKey(candLast) !== rawLastPhonetic) continue;

    const lastDist = levenshtein(rawLast, candLast);
    const maxLen = Math.max(rawLast.length, candLast.length);
    if (!isAllowedSurnameDistance(rawLastPhonetic.length, lastDist, maxLen)) {
      continue;
    }

    const score = firstDist * 2 + lastDist;
    if (score < bestScore) {
      bestScore = score;
      bestMatches = [candidate];
    } else if (score === bestScore && !bestMatches.includes(candidate)) {
      bestMatches.push(candidate);
    }
  }

  return bestMatches.length === 1 ? bestMatches[0]! : trimmed;
}

export function canonicalizePersonNames(
  names: readonly string[],
  knownNames: readonly string[]
): string[] {
  if (names.length === 0 || knownNames.length === 0) return [...names];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const name of names) {
    const resolved = canonicalizePersonName(name, knownNames);
    const key = resolved.toLowerCase();
    if (resolved && !seen.has(key)) {
      seen.add(key);
      out.push(resolved);
    }
  }
  return out;
}

function dedupeCleanStrings(values: readonly (string | null | undefined)[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    const cleaned = raw?.replace(/\s+/g, ' ').trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (GENERIC_PERSON_NAMES.has(key) || seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
  }
  return out;
}

/**
 * Builds a concise natural-prose `prompt` for Whisper `/audio/transcriptions`
 * within Whisper's 224-token window (~650 chars). Places book-specific hints
 * last so they are preserved even if an upstream Whisper server truncates long
 * prompts from the left.
 */
export function buildWhisperHintsPrompt(params: {
  topNarrators?: readonly string[];
  topAuthors?: readonly string[];
  bookContext?: AudioIdentifyBookContext;
}): string | null {
  const narratorsList = dedupeCleanStrings(params.topNarrators ?? []);
  const authorsList = dedupeCleanStrings(params.topAuthors ?? []);
  const bookParts = dedupeCleanStrings([
    params.bookContext?.title,
    params.bookContext?.series,
    ...(params.bookContext?.authors ?? []),
    ...(params.bookContext?.narrators ?? []),
  ]);

  if (narratorsList.length === 0 && authorsList.length === 0 && bookParts.length === 0) {
    return null;
  }

  const bookSuffix = bookParts.length > 0 ? ` Book context: ${bookParts.join(', ')}.` : '';
  const prefix = `Audiobook credits. Publishers: ${DEFAULT_PUBLISHERS.join(', ')}.`;
  let prompt = prefix;

  const appendListSection = (label: string, items: string[], maxItems: number) => {
    if (items.length === 0) return;
    const selected: string[] = [];
    for (const item of items.slice(0, maxItems)) {
      const candidate = `${prompt} ${label}: ${[...selected, item].join(', ')}.${bookSuffix}`;
      if (candidate.length > MAX_WHISPER_PROMPT_CHARS) break;
      selected.push(item);
    }
    if (selected.length > 0) {
      prompt = `${prompt} ${label}: ${selected.join(', ')}.`;
    }
  };

  appendListSection('Narrators', narratorsList, 30);
  appendListSection('Authors', authorsList, 12);

  const combined = `${prompt}${bookSuffix}`.trim();
  if (combined.length <= MAX_WHISPER_PROMPT_CHARS) {
    return combined;
  }
  return combined.slice(combined.length - MAX_WHISPER_PROMPT_CHARS).trim();
}

export interface AudioIdentifyLibraryNames {
  knownNarrators: string[];
  knownAuthors: string[];
}

export function loadAudioIdentifyLibraryNames(db: AppDatabase): AudioIdentifyLibraryNames {
  const narratorRows = db
    .select({
      name: narrators.name,
      count: sql<number>`count(${bookNarrators.bookId})`,
    })
    .from(narrators)
    .leftJoin(bookNarrators, eq(bookNarrators.narratorId, narrators.id))
    .groupBy(narrators.id)
    .orderBy(desc(sql`count(${bookNarrators.bookId})`))
    .all();

  const authorRows = db
    .select({
      name: authors.name,
      count: sql<number>`count(${bookAuthors.bookId})`,
    })
    .from(authors)
    .leftJoin(bookAuthors, eq(bookAuthors.authorId, authors.id))
    .groupBy(authors.id)
    .orderBy(desc(sql`count(${bookAuthors.bookId})`))
    .all();

  return {
    knownNarrators: dedupeCleanStrings(narratorRows.map((r) => r.name)),
    knownAuthors: dedupeCleanStrings(authorRows.map((r) => r.name)),
  };
}

export function buildAudioIdentifyLibraryHints(
  names: AudioIdentifyLibraryNames,
  bookContext?: AudioIdentifyBookContext
): AudioIdentifyLibraryHints {
  const prompt = buildWhisperHintsPrompt({
    topNarrators: names.knownNarrators.slice(0, 30),
    topAuthors: names.knownAuthors.slice(0, 12),
    bookContext,
  });

  return {
    prompt,
    knownNarrators: names.knownNarrators,
    knownAuthors: names.knownAuthors,
  };
}

/**
 * Loads library narrator/author names from SQLite (ordered by book count) for
 * both Whisper prompt seeding and post-parse phonetic canonicalization.
 */
export function loadAudioIdentifyLibraryHints(
  db: AppDatabase,
  bookContext?: AudioIdentifyBookContext
): AudioIdentifyLibraryHints {
  return buildAudioIdentifyLibraryHints(loadAudioIdentifyLibraryNames(db), bookContext);
}
