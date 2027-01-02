import type { FetchLike } from './audible';
import { normalizeForMatch, normalizeSequenceValue, tokenizeForMatch } from './path-metadata';
import { BodyTooLargeError, readStreamWithLimit } from './read-body';
import { normalizeUnicodeWordKey } from './text-search';

const MAX_HARDCOVER_RESPONSE_BYTES = 5 * 1024 * 1024;

function resolveHardcoverSeriesSequence(position: unknown, details: unknown): string | null {
  const posSeq =
    typeof position === 'number' && Number.isFinite(position)
      ? String(position)
      : typeof position === 'string' && position.trim().length > 0
        ? position.trim()
        : null;

  const rawDetails = typeof details === 'string' ? details.trim() : '';
  if (rawDetails) {
    const normalizedDetails = normalizeSequenceValue(rawDetails);
    if (normalizedDetails && (normalizedDetails.includes('-') || !posSeq)) {
      return normalizedDetails;
    }
  }

  return posSeq;
}

export const HARDCOVER_GRAPHQL_URL = 'https://api.hardcover.app/v1/graphql';

export const HARDCOVER_STATUS = {
  WANT_TO_READ: 1,
  CURRENTLY_READING: 2,
  READ: 3,
  DNF: 5,
} as const;

export type HardcoverStatusId = (typeof HARDCOVER_STATUS)[keyof typeof HARDCOVER_STATUS];

export interface HardcoverUser {
  id: number;
  username: string;
}

export interface HardcoverEdition {
  id: number;
  bookId: number;
  title: string | null;
  editionFormat: string | null;
  isbn10: string | null;
  isbn13: string | null;
  asin: string | null;
  audioSeconds: number | null;
  pages: number | null;
  publisher?: string | null;
  narrators?: string[];
  coverUrl?: string | null;
}

export interface HardcoverBookCandidate {
  id: number;
  title: string;
  subtitle?: string | null;
  slug: string | null;
  authors: string[];
  narrators?: string[];
  releaseYear: number | null;
  releaseDate?: string | null;
  coverUrl: string | null;
  description?: string | null;
  seriesList?: Array<{ name: string; sequence: string | null; slug?: string | null }>;
  genres?: string[];
  rating?: number | null;
  ratingsCount?: number | null;
  editions: HardcoverEdition[];
}

export interface HardcoverUserBookRead {
  id: number;
  editionId: number | null;
  progressSeconds: number | null;
  progressPages: number | null;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface HardcoverUserBook {
  id: number;
  statusId: number;
  editionId: number | null;
  rating: number | null;
  reviewRaw: string | null;
  latestRead: HardcoverUserBookRead | null;
}

export interface HardcoverRequestOptions {
  signal?: AbortSignal;
  onStatus?: (status: string) => void;
  stepLabel?: string;
}

export interface HardcoverSearchOptions extends HardcoverRequestOptions {
  /** Whether to enrich search hits with full edition details via BooksWithEditions. Defaults to true. */
  includeEditions?: boolean;
}

export interface HardcoverClientOptions {
  token: string;
  fetchFn?: FetchLike;
  endpoint?: string;
  /** Minimum delay between consecutive requests (ms). Defaults to 1050ms (~57 req/min). */
  minRequestIntervalMs?: number;
  /** Max retries on 429, transient 5xx, or transient network errors/timeouts. Defaults to 2. */
  maxRetries?: number;
  /** Per-request timeout (ms). Defaults to 15000ms. */
  requestTimeoutMs?: number;
  /** Interval (ms) before reporting slow Hardcover API responses via onStatus. Defaults to 4000ms. */
  slowRequestThresholdMs?: number;
  /** Base backoff delay (ms) for retries. Defaults to 1500ms. */
  retryBaseDelayMs?: number;
}

export class HardcoverApiError extends Error {
  status?: number;
  isAuthError: boolean;
  isRateLimited: boolean;
  isTransient: boolean;

  constructor(
    message: string,
    opts?: {
      status?: number;
      isAuthError?: boolean;
      isRateLimited?: boolean;
      isTransient?: boolean;
    }
  ) {
    super(message);
    this.name = 'HardcoverApiError';
    this.status = opts?.status;
    this.isAuthError = Boolean(opts?.isAuthError);
    this.isRateLimited = Boolean(opts?.isRateLimited);
    this.isTransient = Boolean(opts?.isTransient);
  }
}

export function isHardcoverBookNotFoundError(err: unknown): boolean {
  if (!(err instanceof HardcoverApiError)) return false;
  if (err.isAuthError || err.isRateLimited || err.isTransient) return false;
  const detail = err.message.replace(/^Hardcover\s+(?:insert|update)_user_book(?:_read)?:\s*/i, '');
  if (/user_book(?:_read)?/i.test(detail)) return false;
  return /weren't able to find that book|unable to find that book|\bbook not found\b|was it deleted/i.test(
    detail
  );
}

function normalizeRequestOptions(
  signalOrOpts?: AbortSignal | HardcoverRequestOptions
): HardcoverRequestOptions {
  if (!signalOrOpts) return {};
  if (signalOrOpts instanceof AbortSignal) {
    return { signal: signalOrOpts };
  }
  return signalOrOpts;
}

function sleepWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) {
    if (signal?.aborted) {
      return Promise.reject(new DOMException('Aborted', 'AbortError'));
    }
    return Promise.resolve();
  }
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function classifyNetworkError(err: unknown): {
  isTransient: boolean;
  shortReason: string;
  detailMessage: string;
} {
  const errObj = err as {
    code?: unknown;
    message?: unknown;
    cause?: { code?: unknown; message?: unknown };
  } | null;
  const codeRaw =
    (typeof errObj?.code === 'string' && errObj.code) ||
    (typeof errObj?.cause?.code === 'string' && errObj.cause.code) ||
    '';
  const code = codeRaw.toUpperCase();
  const message = [
    typeof errObj?.message === 'string' ? errObj.message : '',
    typeof errObj?.cause?.message === 'string' ? errObj.cause.message : '',
  ]
    .filter(Boolean)
    .join(' ');
  const lower = `${code} ${message}`.toLowerCase();

  if (
    code === 'ECONNREFUSED' ||
    lower.includes('econnrefused') ||
    lower.includes('connection refused')
  ) {
    return {
      isTransient: true,
      shortReason: 'connection refused',
      detailMessage: 'Could not connect to Hardcover API (ECONNREFUSED)',
    };
  }
  if (code === 'ECONNRESET' || lower.includes('econnreset') || lower.includes('connection reset')) {
    return {
      isTransient: true,
      shortReason: 'connection reset',
      detailMessage: 'Hardcover API connection reset (ECONNRESET)',
    };
  }
  if (
    code === 'ETIMEDOUT' ||
    code === 'UND_ERR_CONNECT_TIMEOUT' ||
    lower.includes('etimedout') ||
    lower.includes('timed out')
  ) {
    return {
      isTransient: true,
      shortReason: 'connection timed out',
      detailMessage: 'Hardcover API connection timed out',
    };
  }
  if (
    code === 'ENOTFOUND' ||
    code === 'EAI_AGAIN' ||
    lower.includes('enotfound') ||
    lower.includes('eai_again')
  ) {
    return {
      isTransient: true,
      shortReason: 'DNS lookup failed',
      detailMessage: `Could not resolve Hardcover API host (${code || 'DNS error'})`,
    };
  }
  if (
    code === 'EPIPE' ||
    code === 'UND_ERR_SOCKET' ||
    lower.includes('unable to connect') ||
    lower.includes('fetch failed') ||
    lower.includes('socket') ||
    lower.includes('network')
  ) {
    return {
      isTransient: true,
      shortReason: 'network error',
      detailMessage: `Hardcover API network error${code ? ` (${code})` : ''}`,
    };
  }

  return {
    isTransient: false,
    shortReason: 'request failed',
    detailMessage: message || 'Hardcover API request failed',
  };
}

/**
 * Strips any leading "Bearer " prefix and surrounding whitespace from a Hardcover API token.
 */
export function normalizeHardcoverToken(raw: string): string {
  const token = raw
    .trim()
    .replace(/^Bearer\s+/i, '')
    .trim();
  if (/[\r\n\u0000-\u001f\u007f]/.test(token) || /[^\x20-\x7e]/.test(token)) {
    throw new HardcoverApiError(
      'Hardcover API token contains invalid control or non-ASCII characters',
      { status: 400, isAuthError: true }
    );
  }
  return token;
}

export function normalizeIdentifier(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.replace(/[-\s]/g, '').trim().toUpperCase();
  return cleaned.length > 0 ? cleaned : null;
}

function stripSearchTitleNoise(title: string): string {
  return title
    .replace(/\s*\((?:unabridged|abridged|audiobook|audio edition)[^)]*\)\s*/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripTitleNoise(title: string): string {
  return normalizeForMatch(stripSearchTitleNoise(title).replace(/\s*:\s*a novel$/i, ''));
}

function splitLocalAuthors(author: string): string[] {
  return author
    .split(/\s*(?:,|;|&|\band\b)\s*/i)
    .map((part) => part.trim())
    .filter(Boolean);
}

function extractPrimaryAuthorSurname(author: string): string | null {
  const firstAuthor = splitLocalAuthors(author)[0] ?? author.trim();
  const rawParts = firstAuthor.split(/\s+/).filter(Boolean);
  if (rawParts.length < 2) return null;
  const last = rawParts[rawParts.length - 1]!.replace(
    /^[^A-Za-z0-9\u00C0-\u024F]+|[^A-Za-z0-9\u00C0-\u024F]+$/g,
    ''
  );
  return last.length >= 2 ? last : null;
}

/**
 * Normalizes a Hardcover search query so spaced single-letter initials
 * (e.g. "B. V. Larson", "J. R. R. Tolkien") match Hardcover's compact initial format
 * ("B.V. Larson", "J.R.R. Tolkien").
 */
export function normalizeHardcoverSearchQuery(query: string): string {
  return query
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/\b([A-Za-z]\.)\s+(?=[A-Za-z]\.)/g, '$1');
}

/**
 * Builds an ordered, deduplicated list of search queries for strict auto-matching:
 * 1. Cleaned title + normalized author (compact initials, e.g. "Steel World B.V. Larson")
 * 2. Cleaned title + primary author surname (e.g. "Steel World Larson")
 * 3. Cleaned title only (e.g. "Steel World")
 */
export function buildHardcoverAutoMatchQueries(title: string, author?: string | null): string[] {
  const cleanTitle = stripSearchTitleNoise(title);
  if (!cleanTitle) return [];

  const queries: string[] = [];
  const seen = new Set<string>();
  const addQuery = (raw: string) => {
    const normalized = normalizeHardcoverSearchQuery(raw);
    if (!normalized) return;
    const key = normalized.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    queries.push(normalized);
  };

  const trimmedAuthor = author?.trim() ?? '';
  if (trimmedAuthor) {
    addQuery(`${cleanTitle} ${trimmedAuthor}`);
    const surname = extractPrimaryAuthorSurname(trimmedAuthor);
    if (surname) {
      addQuery(`${cleanTitle} ${surname}`);
    }
  }
  addQuery(cleanTitle);

  return queries;
}

function scoreSingleAuthorPair(localAuthor: string, candAuthor: string): number {
  if (!localAuthor || !candAuthor) return 0;
  if (candAuthor === localAuthor) return 1.0;

  const localParts = localAuthor.split(' ').filter(Boolean);
  const candParts = candAuthor.split(' ').filter(Boolean);
  const localLast = localParts[localParts.length - 1] ?? '';
  const candLast = candParts[candParts.length - 1] ?? '';

  if (localLast.length >= 2 && localLast === candLast) {
    if (localParts.length > 1 && candParts.length > 1) {
      const localPrefix = localParts.slice(0, -1).join('');
      const candPrefix = candParts.slice(0, -1).join('');
      if (localPrefix === candPrefix) return 1.0;
      if (localParts[0]![0] === candParts[0]![0]) return 0.92;
    }
    return 0.8;
  }

  return 0;
}

export function isAudioEdition(edition: HardcoverEdition): boolean {
  if (edition.audioSeconds && edition.audioSeconds > 0) return true;
  const fmt = (edition.editionFormat ?? '').toLowerCase();
  return fmt.includes('audio') || fmt.includes('mp3') || fmt.includes('cd');
}

export function isEbookEdition(edition: HardcoverEdition): boolean {
  if (isAudioEdition(edition)) return false;
  const fmt = (edition.editionFormat ?? '').toLowerCase();
  return (
    fmt.includes('ebook') ||
    fmt.includes('e-book') ||
    fmt.includes('kindle') ||
    fmt.includes('epub') ||
    fmt.includes('digital') ||
    fmt.includes('nook') ||
    fmt.includes('kobo')
  );
}

/**
 * Selects the best edition for an audiobook (or ebook when `preferEbookEdition` is true):
 * - Audiobook mode: exact ASIN/ISBN → closest audio duration → any audio → print fallback.
 * - Ebook mode: exact ASIN → exact ISBN → ebook/Kindle edition → non-audio with pages → fallback.
 */
export function pickBestEdition(
  editions: HardcoverEdition[],
  opts?: {
    localDurationSec?: number | null;
    asin?: string | null;
    isbn?: string | null;
    preferEbookEdition?: boolean;
  }
): HardcoverEdition | null {
  if (editions.length === 0) return null;

  const targetAsin = normalizeIdentifier(opts?.asin);
  const targetIsbn = normalizeIdentifier(opts?.isbn);
  const matchesIsbn = (ed: HardcoverEdition): boolean =>
    Boolean(
      targetIsbn &&
      (normalizeIdentifier(ed.isbn13) === targetIsbn ||
        normalizeIdentifier(ed.isbn10) === targetIsbn)
    );

  if (opts?.preferEbookEdition) {
    if (targetAsin) {
      const asinMatches = editions.filter((ed) => normalizeIdentifier(ed.asin) === targetAsin);
      if (asinMatches.length > 0) {
        return (
          asinMatches.find(isEbookEdition) ??
          asinMatches.find((ed) => !isAudioEdition(ed)) ??
          asinMatches[0]!
        );
      }
    }
    if (targetIsbn) {
      const ebookIsbn = editions.find((ed) => isEbookEdition(ed) && matchesIsbn(ed));
      if (ebookIsbn) return ebookIsbn;
      const nonAudioIsbn = editions.find((ed) => !isAudioEdition(ed) && matchesIsbn(ed));
      if (nonAudioIsbn) return nonAudioIsbn;
      const anyIsbn = editions.find(matchesIsbn);
      if (anyIsbn) return anyIsbn;
    }
    const ebookEditions = editions.filter(isEbookEdition);
    if (ebookEditions.length > 0) {
      const ebookWithPublisherAndPages = ebookEditions.find(
        (ed) => Boolean(ed.publisher?.trim()) && typeof ed.pages === 'number' && ed.pages > 0
      );
      if (ebookWithPublisherAndPages) return ebookWithPublisherAndPages;
      const ebookWithPublisher = ebookEditions.find((ed) => Boolean(ed.publisher?.trim()));
      if (ebookWithPublisher) return ebookWithPublisher;
      const ebookWithPages = ebookEditions.find(
        (ed) => typeof ed.pages === 'number' && ed.pages > 0
      );
      if (ebookWithPages) return ebookWithPages;
      return ebookEditions[0]!;
    }
    const nonAudio = editions.filter((ed) => !isAudioEdition(ed));
    const nonAudioWithPages = nonAudio.find((ed) => typeof ed.pages === 'number' && ed.pages > 0);
    if (nonAudioWithPages) return nonAudioWithPages;
    if (nonAudio.length > 0) return nonAudio[0]!;
    return editions[0]!;
  }

  // 1. Exact ASIN match (preferring audio format if multiple)
  if (targetAsin) {
    const asinMatches = editions.filter((ed) => normalizeIdentifier(ed.asin) === targetAsin);
    if (asinMatches.length > 0) {
      return asinMatches.find(isAudioEdition) ?? asinMatches[0]!;
    }
  }

  // 2. Audio edition matching exact ISBN
  if (targetIsbn) {
    const audioIsbnMatch = editions.find((ed) => isAudioEdition(ed) && matchesIsbn(ed));
    if (audioIsbnMatch) return audioIsbnMatch;
  }

  // 3. Closest audio edition by audioSeconds (or any audio edition)
  const audioWithDuration = editions.filter(
    (ed) => typeof ed.audioSeconds === 'number' && ed.audioSeconds > 0
  );
  if (audioWithDuration.length > 0) {
    const localSec = opts?.localDurationSec ?? 0;
    if (localSec > 0) {
      return [...audioWithDuration].sort(
        (a, b) =>
          Math.abs((a.audioSeconds ?? 0) - localSec) - Math.abs((b.audioSeconds ?? 0) - localSec)
      )[0]!;
    }
    return audioWithDuration[0]!;
  }

  const anyAudio = editions.find(isAudioEdition);
  if (anyAudio) return anyAudio;

  // 4. Exact ISBN match (print/ebook)
  if (targetIsbn) {
    const printIsbnMatch = editions.find(matchesIsbn);
    if (printIsbnMatch) return printIsbnMatch;
  }

  // 5. Fallback order
  const withPages = editions.find((ed) => typeof ed.pages === 'number' && ed.pages > 0);
  return withPages ?? editions[0]!;
}

/**
 * Scores a Hardcover candidate against a local book for strict Title + Author auto-matching.
 * Returns a score in [0, 1] or 0 if it does not meet strict matching criteria.
 */
export function scoreBookMatch(
  local: { title: string; author?: string | null },
  candidate: { title: string; authors: string[] }
): number {
  const localTitle = stripTitleNoise(local.title);
  const candTitle = stripTitleNoise(candidate.title);
  if (!localTitle || !candTitle) return 0;

  let titleScore = 0;
  if (localTitle === candTitle) {
    titleScore = 1.0;
  } else if (
    (localTitle.length >= 4 && candTitle.startsWith(`${localTitle} `)) ||
    (candTitle.length >= 4 && localTitle.startsWith(`${candTitle} `))
  ) {
    // Handles subtitle differences like "Dune" vs "Dune: Book One"
    titleScore = 0.85;
  } else {
    const localTokens = tokenizeForMatch(localTitle, 2);
    const candTokens = tokenizeForMatch(candTitle, 2);
    if (localTokens.size === 0 || candTokens.size === 0) return 0;
    let overlap = 0;
    for (const t of localTokens) {
      if (candTokens.has(t)) overlap++;
    }
    const jaccard = overlap / (localTokens.size + candTokens.size - overlap);
    if (jaccard < 0.75) return 0;
    titleScore = jaccard * 0.9;
  }

  // Author check: if local book has an author, require strong author overlap
  const localAuthor = normalizeForMatch(local.author);
  if (localAuthor) {
    if (candidate.authors.length === 0) return 0;
    const localAuthorVariants = Array.from(
      new Set([
        localAuthor,
        ...splitLocalAuthors(local.author ?? '')
          .map((a) => normalizeForMatch(a))
          .filter(Boolean),
      ])
    );
    let bestAuthorScore = 0;
    for (const rawCandAuthor of candidate.authors) {
      const candAuthor = normalizeForMatch(rawCandAuthor);
      if (!candAuthor) continue;
      for (const localVariant of localAuthorVariants) {
        bestAuthorScore = Math.max(
          bestAuthorScore,
          scoreSingleAuthorPair(localVariant, candAuthor)
        );
        if (bestAuthorScore >= 1.0) break;
      }
      if (bestAuthorScore >= 1.0) break;
    }
    if (bestAuthorScore < 0.8) return 0;
    return titleScore * 0.6 + bestAuthorScore * 0.4;
  }

  // Without a local author, only accept exact normalized title matches
  return titleScore >= 1.0 ? 0.85 : 0;
}

export interface HardcoverProgressPayload {
  statusId: HardcoverStatusId;
  progressSeconds?: number;
  progressPages?: number;
  finishedAt?: string | null;
}

/**
 * Computes the Hardcover status + progress fields for a local progress snapshot.
 */
export function computeHardcoverProgressPayload(input: {
  overallPositionSec: number;
  durationSec: number;
  isFinished: boolean;
  finishedAt?: string | null;
  editionAudioSeconds?: number | null;
  editionPages?: number | null;
}): HardcoverProgressPayload {
  const safeDuration = Math.max(0, input.durationSec || 0);
  const clampedPos = Math.max(
    0,
    safeDuration > 0 ? Math.min(input.overallPositionSec, safeDuration) : input.overallPositionSec
  );
  const ratio = input.isFinished
    ? 1
    : safeDuration > 0
      ? Math.max(0, Math.min(1, clampedPos / safeDuration))
      : 0;

  const statusId: HardcoverStatusId = input.isFinished
    ? HARDCOVER_STATUS.READ
    : HARDCOVER_STATUS.CURRENTLY_READING;

  const finishedDate = input.isFinished
    ? input.finishedAt
      ? input.finishedAt.slice(0, 10)
      : new Date().toISOString().slice(0, 10)
    : null;

  if (input.editionAudioSeconds && input.editionAudioSeconds > 0) {
    const scaledSeconds = input.isFinished
      ? input.editionAudioSeconds
      : Math.min(
          input.editionAudioSeconds,
          Math.max(0, Math.round(safeDuration > 0 ? ratio * input.editionAudioSeconds : clampedPos))
        );
    return {
      statusId,
      progressSeconds: scaledSeconds,
      finishedAt: finishedDate,
    };
  }

  if (input.editionPages && input.editionPages > 0) {
    const pages = input.isFinished
      ? input.editionPages
      : Math.min(input.editionPages, Math.max(0, Math.round(ratio * input.editionPages)));
    return {
      statusId,
      progressPages: pages,
      finishedAt: finishedDate,
    };
  }

  return {
    statusId,
    progressSeconds: Math.max(0, Math.round(clampedPos)),
    finishedAt: finishedDate,
  };
}

const NON_AUTHOR_CONTRIBUTION_ROLES = [
  'narrat',
  'illustrat',
  'translat',
  'editor',
  'foreword',
  'introduction',
  'afterword',
  'cover artist',
  'cover design',
  'preface',
];

function parseContributors(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const primaryAuthors: string[] = [];
  const allNames: string[] = [];
  for (const item of raw) {
    if (typeof item === 'string' && item.trim()) {
      const trimmed = item.trim();
      primaryAuthors.push(trimmed);
      allNames.push(trimmed);
    } else if (item && typeof item === 'object') {
      const obj = item as Record<string, unknown>;
      const author = obj.author as Record<string, unknown> | undefined;
      const name =
        (typeof author?.name === 'string' && author.name) ||
        (typeof obj.name === 'string' && obj.name) ||
        null;
      const trimmed = name?.trim();
      if (!trimmed) continue;
      allNames.push(trimmed);
      const contribution =
        typeof obj.contribution === 'string' ? obj.contribution.trim().toLowerCase() : '';
      const isNonAuthor =
        contribution.length > 0 &&
        !contribution.includes('author') &&
        !contribution.includes('writer') &&
        NON_AUTHOR_CONTRIBUTION_ROLES.some((role) => contribution.includes(role));
      if (!isNonAuthor) {
        primaryAuthors.push(trimmed);
      }
    }
  }
  const chosen = primaryAuthors.length > 0 ? primaryAuthors : allNames;
  return Array.from(new Set(chosen));
}

function parseNarrators(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const names: string[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const contribution =
      typeof obj.contribution === 'string' ? obj.contribution.trim().toLowerCase() : '';
    if (!contribution.includes('narrat')) continue;
    const author = obj.author as Record<string, unknown> | undefined;
    const name =
      (typeof author?.name === 'string' && author.name) ||
      (typeof obj.name === 'string' && obj.name) ||
      null;
    if (name?.trim()) {
      names.push(name.trim());
    }
  }
  return Array.from(new Set(names));
}

function mapEditionRow(row: Record<string, unknown>, fallbackBookId?: number): HardcoverEdition {
  const readingFormat = row.reading_format as Record<string, unknown> | null | undefined;
  const publisherObj = row.publisher as Record<string, unknown> | null | undefined;
  const publisher =
    typeof publisherObj?.name === 'string' && publisherObj.name.trim()
      ? publisherObj.name.trim()
      : null;
  const imageObj = row.image as Record<string, unknown> | null | undefined;
  const coverUrl =
    typeof imageObj?.url === 'string' && imageObj.url.trim() ? imageObj.url.trim() : null;
  return {
    id: Number(row.id),
    bookId: Number(row.book_id ?? fallbackBookId ?? 0),
    title: typeof row.title === 'string' ? row.title : null,
    editionFormat:
      (typeof row.edition_format === 'string' && row.edition_format) ||
      (typeof readingFormat?.format === 'string' && readingFormat.format) ||
      null,
    isbn10: typeof row.isbn_10 === 'string' ? row.isbn_10 : null,
    isbn13: typeof row.isbn_13 === 'string' ? row.isbn_13 : null,
    asin: typeof row.asin === 'string' ? row.asin : null,
    audioSeconds:
      typeof row.audio_seconds === 'number' && Number.isFinite(row.audio_seconds)
        ? Math.round(row.audio_seconds)
        : null,
    pages:
      typeof row.pages === 'number' && Number.isFinite(row.pages) ? Math.round(row.pages) : null,
    publisher,
    narrators: parseNarrators(row.cached_contributors),
    coverUrl,
  };
}

const ME_QUERY = `
  query HardcoverMe {
    me {
      id
      username
    }
  }
`;

const EDITIONS_BY_IDS_QUERY = `
  query EditionsByIdentifiers($where: editions_bool_exp!) {
    editions(where: $where, limit: 15) {
      id
      book_id
      title
      edition_format
      isbn_10
      isbn_13
      asin
      audio_seconds
      pages
      reading_format {
        format
      }
      book {
        id
        title
        slug
        release_year
        rating
        ratings_count
        cached_contributors
        image {
          url
        }
      }
    }
  }
`;

const SEARCH_BOOKS_QUERY = `
  query SearchHardcoverBooks($query: String!, $perPage: Int!) {
    search(query: $query, query_type: "Book", per_page: $perPage, page: 1) {
      results
    }
  }
`;

const BOOKS_BY_IDS_QUERY = `
  query BooksWithEditions($ids: [Int!]!) {
    books(where: { id: { _in: $ids } }) {
      id
      title
      subtitle
      slug
      release_year
      release_date
      description
      rating
      ratings_count
      cached_contributors
      cached_tags
      book_series {
        position
        details
        series {
          name
          slug
        }
      }
      image {
        url
      }
      editions(limit: 40) {
        id
        book_id
        title
        edition_format
        isbn_10
        isbn_13
        asin
        audio_seconds
        pages
        cached_contributors
        publisher {
          name
        }
        image {
          url
        }
        reading_format {
          format
        }
      }
    }
  }
`;

const BOOK_CANONICAL_ID_QUERY = `
  query BookCanonicalId($bookId: Int!) {
    books_by_pk(id: $bookId) {
      id
      canonical_id
    }
  }
`;

const GET_USER_BOOK_QUERY = `
  query GetUserBook($bookId: Int!) {
    me {
      user_books(where: { book_id: { _eq: $bookId } }, limit: 1) {
        id
        status_id
        edition_id
        rating
        review_raw
        user_book_reads(order_by: { id: desc }, limit: 1) {
          id
          edition_id
          progress_seconds
          progress_pages
          started_at
          finished_at
        }
      }
    }
  }
`;

const INSERT_USER_BOOK_MUTATION = `
  mutation InsertUserBook($object: UserBookCreateInput!) {
    insert_user_book(object: $object) {
      id
      error
    }
  }
`;

const UPDATE_USER_BOOK_MUTATION = `
  mutation UpdateUserBook($id: Int!, $object: UserBookUpdateInput!) {
    update_user_book(id: $id, object: $object) {
      id
      error
    }
  }
`;

const INSERT_USER_BOOK_READ_MUTATION = `
  mutation InsertUserBookRead($userBookId: Int!, $userBookRead: DatesReadInput!) {
    insert_user_book_read(user_book_id: $userBookId, user_book_read: $userBookRead) {
      id
      error
    }
  }
`;

const UPDATE_USER_BOOK_READ_MUTATION = `
  mutation UpdateUserBookRead($id: Int!, $object: DatesReadInput!) {
    update_user_book_read(id: $id, object: $object) {
      id
      error
    }
  }
`;

export class HardcoverClient {
  private readonly token: string;
  private readonly fetchFn: FetchLike;
  private readonly endpoint: string;
  private readonly minRequestIntervalMs: number;
  private readonly maxRetries: number;
  private readonly requestTimeoutMs: number;
  private readonly slowRequestThresholdMs: number;
  private readonly retryBaseDelayMs: number;
  private lastRequestAtMs = 0;
  private blockedUntilMs = 0;
  private queue: Promise<void> = Promise.resolve();

  constructor(opts: HardcoverClientOptions) {
    this.token = normalizeHardcoverToken(opts.token);
    this.fetchFn = opts.fetchFn ?? fetch;
    this.endpoint = opts.endpoint ?? HARDCOVER_GRAPHQL_URL;
    this.minRequestIntervalMs = opts.minRequestIntervalMs ?? 1050;
    this.maxRetries = opts.maxRetries ?? 2;
    this.requestTimeoutMs = opts.requestTimeoutMs ?? 15_000;
    this.slowRequestThresholdMs = opts.slowRequestThresholdMs ?? 4_000;
    this.retryBaseDelayMs = opts.retryBaseDelayMs ?? 1500;
  }

  private async waitForTurn(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    if (this.minRequestIntervalMs <= 0 && this.blockedUntilMs <= Date.now()) return;
    const prev = this.queue;
    let release!: () => void;
    this.queue = new Promise<void>((resolve) => {
      release = resolve;
    });

    try {
      if (signal) {
        await new Promise<void>((resolve, reject) => {
          if (signal.aborted) {
            reject(new DOMException('Aborted', 'AbortError'));
            return;
          }
          const onAbort = () => reject(new DOMException('Aborted', 'AbortError'));
          signal.addEventListener('abort', onAbort, { once: true });
          prev.then(
            () => {
              signal.removeEventListener('abort', onAbort);
              resolve();
            },
            () => {
              signal.removeEventListener('abort', onAbort);
              resolve();
            }
          );
        });
      } else {
        await prev;
      }

      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      const now = Date.now();
      const targetAtMs = Math.max(
        this.lastRequestAtMs + this.minRequestIntervalMs,
        this.blockedUntilMs
      );
      const waitMs = Math.max(0, targetAtMs - now);
      if (waitMs > 0) {
        await sleepWithSignal(waitMs, signal);
      }
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      this.lastRequestAtMs = Date.now();
    } finally {
      release();
    }
  }

  private async graphql<T>(
    query: string,
    variables?: Record<string, unknown>,
    signalOrOpts?: AbortSignal | HardcoverRequestOptions
  ): Promise<T> {
    if (!this.token) {
      throw new HardcoverApiError('Hardcover API token is empty', { isAuthError: true });
    }

    const { signal, onStatus, stepLabel } = normalizeRequestOptions(signalOrOpts);
    const totalAttempts = this.maxRetries + 1;
    let attempt = 0;
    while (true) {
      await this.waitForTurn(signal);
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }

      const attemptController = new AbortController();
      let timedOut = false;
      const onExternalAbort = () => attemptController.abort();
      signal?.addEventListener('abort', onExternalAbort, { once: true });

      const timeoutTimer =
        this.requestTimeoutMs > 0
          ? setTimeout(() => {
              timedOut = true;
              attemptController.abort();
            }, this.requestTimeoutMs)
          : null;

      const attemptStartedMs = Date.now();
      const slowTimer =
        onStatus && this.slowRequestThresholdMs > 0
          ? setInterval(() => {
              const elapsedSec = Math.max(1, Math.round((Date.now() - attemptStartedMs) / 1000));
              const prefix = stepLabel ? `${stepLabel} — ` : '';
              onStatus(`${prefix}waiting on Hardcover API (${elapsedSec}s)…`);
            }, this.slowRequestThresholdMs)
          : null;

      let retryDelayMs: number | null = null;
      let retryStatusMsg: string | null = null;
      let json: {
        data?: T;
        errors?: Array<{ message?: string; extensions?: { code?: string } }>;
      } | null = null;

      try {
        const res = await this.fetchFn(this.endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${this.token}`,
            'User-Agent': 'AudiobookServer/1.0',
          },
          body: JSON.stringify({ query, variables }),
          signal: attemptController.signal,
        });

        if (res.status === 401 || res.status === 403) {
          await res.body?.cancel().catch(() => {});
          throw new HardcoverApiError('Hardcover rejected the API token (unauthorized)', {
            status: res.status,
            isAuthError: true,
          });
        }

        if ((res.status === 429 || res.status >= 500) && attempt < this.maxRetries) {
          const retryAfterHeader = res.headers.get('retry-after');
          let headerDelayMs: number | null = null;
          if (retryAfterHeader) {
            const trimmed = retryAfterHeader.trim();
            if (/^\d+$/.test(trimmed)) {
              const retrySec = Number.parseInt(trimmed, 10);
              if (Number.isFinite(retrySec) && retrySec > 0) {
                headerDelayMs = Math.min(retrySec * 1000, 15_000);
              }
            } else {
              const parsedDateMs = Date.parse(trimmed);
              if (Number.isFinite(parsedDateMs)) {
                const deltaMs = parsedDateMs - Date.now();
                if (deltaMs > 0) {
                  headerDelayMs = Math.min(deltaMs, 15_000);
                }
              }
            }
          }
          await res.body?.cancel().catch(() => {});
          attempt++;
          retryDelayMs =
            headerDelayMs ?? Math.min(this.retryBaseDelayMs * 2 ** (attempt - 1), 10_000);
          if (res.status === 429) {
            const nextBlockedUntil = Date.now() + retryDelayMs;
            if (nextBlockedUntil > this.blockedUntilMs) {
              this.blockedUntilMs = nextBlockedUntil;
            }
          }
          const waitSec = Math.max(1, Math.ceil(retryDelayMs / 1000));
          retryStatusMsg =
            res.status === 429
              ? `Rate limited by Hardcover (HTTP 429) — retrying in ${waitSec}s (attempt ${attempt + 1}/${totalAttempts})…`
              : `Hardcover API error (HTTP ${res.status}) — retrying in ${waitSec}s (attempt ${attempt + 1}/${totalAttempts})…`;
        } else if (!res.ok) {
          await res.body?.cancel().catch(() => {});
          if (res.status === 429) {
            const nextBlockedUntil = Date.now() + Math.min(this.retryBaseDelayMs * 2, 10_000);
            if (nextBlockedUntil > this.blockedUntilMs) {
              this.blockedUntilMs = nextBlockedUntil;
            }
          }
          throw new HardcoverApiError(`Hardcover API HTTP ${res.status}`, {
            status: res.status,
            isRateLimited: res.status === 429,
            isTransient: res.status === 429 || res.status >= 500,
          });
        } else {
          let rawText: string;
          if (res.body) {
            const bytes = await readStreamWithLimit(
              res.body,
              MAX_HARDCOVER_RESPONSE_BYTES,
              attemptController.signal
            );
            rawText = new TextDecoder('utf-8').decode(bytes);
          } else {
            rawText = await res.text();
            if (rawText.length > MAX_HARDCOVER_RESPONSE_BYTES) {
              throw new BodyTooLargeError(MAX_HARDCOVER_RESPONSE_BYTES);
            }
          }
          try {
            json = JSON.parse(rawText) as {
              data?: T;
              errors?: Array<{ message?: string; extensions?: { code?: string } }>;
            };
          } catch {
            throw new HardcoverApiError('Hardcover returned invalid JSON response', {
              isTransient: true,
            });
          }
        }
      } catch (err) {
        if (signal?.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        if (err instanceof BodyTooLargeError) {
          throw new HardcoverApiError('Hardcover API response exceeded maximum allowed size', {
            isTransient: false,
          });
        }
        if (timedOut) {
          if (attempt < this.maxRetries) {
            attempt++;
            const delayMs = Math.min(this.retryBaseDelayMs * 2 ** (attempt - 1), 10_000);
            onStatus?.(
              `Hardcover API timed out — retrying in ${Math.max(1, Math.ceil(delayMs / 1000))}s (attempt ${attempt + 1}/${totalAttempts})…`
            );
            await sleepWithSignal(delayMs, signal);
            continue;
          }
          throw new HardcoverApiError(
            `Hardcover API request timed out after ${Math.max(1, Math.round(this.requestTimeoutMs / 1000))}s`,
            { isTransient: true }
          );
        }
        if (err instanceof HardcoverApiError) {
          if (err.isTransient && attempt < this.maxRetries) {
            attempt++;
            const delayMs = Math.min(this.retryBaseDelayMs * 2 ** (attempt - 1), 10_000);
            onStatus?.(
              `Hardcover API error — retrying in ${Math.max(1, Math.ceil(delayMs / 1000))}s (attempt ${attempt + 1}/${totalAttempts})…`
            );
            await sleepWithSignal(delayMs, signal);
            continue;
          }
          throw err;
        }

        const classified = classifyNetworkError(err);
        if (classified.isTransient && attempt < this.maxRetries) {
          attempt++;
          const delayMs = Math.min(this.retryBaseDelayMs * 2 ** (attempt - 1), 10_000);
          onStatus?.(
            `Hardcover ${classified.shortReason} — retrying in ${Math.max(1, Math.ceil(delayMs / 1000))}s (attempt ${attempt + 1}/${totalAttempts})…`
          );
          await sleepWithSignal(delayMs, signal);
          continue;
        }
        if (classified.isTransient) {
          throw new HardcoverApiError(classified.detailMessage, { isTransient: true });
        }
        throw err;
      } finally {
        if (timeoutTimer) clearTimeout(timeoutTimer);
        if (slowTimer) clearInterval(slowTimer);
        signal?.removeEventListener('abort', onExternalAbort);
      }

      if (retryDelayMs !== null) {
        if (retryStatusMsg) onStatus?.(retryStatusMsg);
        await sleepWithSignal(retryDelayMs, signal);
        continue;
      }

      if (json!.errors && json!.errors.length > 0) {
        const msg = json!.errors
          .map((e) => e.message)
          .filter(Boolean)
          .join('; ');
        const lower = msg.toLowerCase();
        const isGraphQlRateLimit =
          json!.errors.some((e) => e.extensions?.code === 'RATE_LIMITED') ||
          /rate.?limit|too many requests|throttl/i.test(msg);
        if (isGraphQlRateLimit && attempt < this.maxRetries) {
          attempt++;
          const delayMs = Math.min(this.retryBaseDelayMs * 2 ** (attempt - 1), 10_000);
          onStatus?.(
            `Rate limited by Hardcover — retrying in ${Math.max(1, Math.ceil(delayMs / 1000))}s (attempt ${attempt + 1}/${totalAttempts})…`
          );
          await sleepWithSignal(delayMs, signal);
          continue;
        }
        throw new HardcoverApiError(msg || 'Hardcover GraphQL error', {
          isAuthError: lower.includes('unauthorized') || lower.includes('jwt'),
          isRateLimited: isGraphQlRateLimit,
          isTransient: isGraphQlRateLimit,
        });
      }

      if (!json?.data) {
        throw new HardcoverApiError('Hardcover returned an empty GraphQL response');
      }
      return json.data;
    }
  }

  async getMe(signalOrOpts?: AbortSignal | HardcoverRequestOptions): Promise<HardcoverUser> {
    const data = await this.graphql<{ me?: HardcoverUser[] | HardcoverUser }>(
      ME_QUERY,
      undefined,
      signalOrOpts
    );
    const me = Array.isArray(data.me) ? data.me[0] : data.me;
    if (!me || typeof me.id !== 'number') {
      throw new HardcoverApiError('Hardcover token did not resolve to a valid user', {
        isAuthError: true,
      });
    }
    return {
      id: me.id,
      username: typeof me.username === 'string' ? me.username : String(me.id),
    };
  }

  async findEditionsByIdentifiers(
    ids: { asin?: string | null; isbn?: string | null },
    signalOrOpts?: AbortSignal | HardcoverRequestOptions
  ): Promise<HardcoverBookCandidate[]> {
    const asin = normalizeIdentifier(ids.asin);
    const isbn = normalizeIdentifier(ids.isbn);
    const orClauses: Record<string, unknown>[] = [];
    if (asin) {
      orClauses.push({ asin: { _eq: asin } });
    }
    if (isbn) {
      if (isbn.length === 13) {
        orClauses.push({ isbn_13: { _eq: isbn } });
      } else if (isbn.length === 10) {
        orClauses.push({ isbn_10: { _eq: isbn } });
      } else {
        orClauses.push({ isbn_13: { _eq: isbn } }, { isbn_10: { _eq: isbn } });
      }
    }
    if (orClauses.length === 0) return [];

    const data = await this.graphql<{ editions?: Array<Record<string, unknown>> }>(
      EDITIONS_BY_IDS_QUERY,
      { where: { _or: orClauses } },
      signalOrOpts
    );
    const rows = data.editions ?? [];
    const byBook = new Map<number, HardcoverBookCandidate>();

    for (const row of rows) {
      const bookObj = row.book as Record<string, unknown> | null | undefined;
      if (!bookObj || typeof bookObj.id !== 'number') continue;
      const edition = mapEditionRow(row, bookObj.id);
      let entry = byBook.get(bookObj.id);
      if (!entry) {
        const imageObj = bookObj.image as Record<string, unknown> | null | undefined;
        entry = {
          id: bookObj.id,
          title: typeof bookObj.title === 'string' ? bookObj.title : 'Untitled',
          slug: typeof bookObj.slug === 'string' ? bookObj.slug : null,
          authors: parseContributors(bookObj.cached_contributors),
          releaseYear: typeof bookObj.release_year === 'number' ? bookObj.release_year : null,
          rating: typeof bookObj.rating === 'number' ? bookObj.rating : null,
          ratingsCount: typeof bookObj.ratings_count === 'number' ? bookObj.ratings_count : null,
          coverUrl: typeof imageObj?.url === 'string' ? imageObj.url : null,
          editions: [],
        };
        byBook.set(bookObj.id, entry);
      }
      if (!entry.editions.some((e) => e.id === edition.id)) {
        entry.editions.push(edition);
      }
    }

    return Array.from(byBook.values());
  }

  async searchBooks(
    query: string,
    limit = 8,
    signalOrOpts?: AbortSignal | HardcoverSearchOptions
  ): Promise<HardcoverBookCandidate[]> {
    const trimmed = query.trim();
    if (!trimmed) return [];

    const reqOpts = normalizeRequestOptions(signalOrOpts);
    const includeEditions =
      signalOrOpts && !(signalOrOpts instanceof AbortSignal)
        ? (signalOrOpts.includeEditions ?? true)
        : true;

    const data = await this.graphql<{ search?: { results?: unknown } }>(
      SEARCH_BOOKS_QUERY,
      { query: trimmed, perPage: Math.max(1, Math.min(limit, 20)) },
      reqOpts
    );

    const rawResults = data.search?.results as
      | { hits?: Array<{ document?: Record<string, unknown> }> }
      | undefined;
    const hits = Array.isArray(rawResults?.hits) ? rawResults.hits : [];
    const orderedIds: number[] = [];
    const fallbackById = new Map<number, HardcoverBookCandidate>();

    for (const hit of hits) {
      const doc = hit.document;
      if (!doc) continue;
      const id = Number(doc.id);
      if (!Number.isFinite(id) || id <= 0) continue;
      if (!orderedIds.includes(id)) {
        orderedIds.push(id);
      }
      const imageObj = doc.image as Record<string, unknown> | null | undefined;
      const authorNames = Array.isArray(doc.author_names)
        ? doc.author_names.filter((a): a is string => typeof a === 'string' && a.trim().length > 0)
        : [];
      fallbackById.set(id, {
        id,
        title: typeof doc.title === 'string' ? doc.title : 'Untitled',
        slug: typeof doc.slug === 'string' ? doc.slug : null,
        authors: authorNames,
        releaseYear: typeof doc.release_year === 'number' ? doc.release_year : null,
        coverUrl:
          typeof imageObj?.url === 'string'
            ? imageObj.url
            : typeof doc.image === 'string'
              ? doc.image
              : null,
        editions: [],
      });
    }

    if (orderedIds.length === 0) return [];
    if (!includeEditions) {
      return orderedIds.map((id) => fallbackById.get(id)!);
    }

    const enriched = await this.getBooksWithEditions(orderedIds, reqOpts);
    const enrichedMap = new Map(enriched.map((b) => [b.id, b]));

    return orderedIds.map((id) => {
      const full = enrichedMap.get(id);
      const fb = fallbackById.get(id)!;
      if (!full) return fb;
      return {
        ...full,
        authors: full.authors.length > 0 ? full.authors : fb.authors,
        coverUrl: full.coverUrl ?? fb.coverUrl,
      };
    });
  }

  async getBooksWithEditions(
    bookIds: number[],
    signalOrOpts?: AbortSignal | HardcoverRequestOptions
  ): Promise<HardcoverBookCandidate[]> {
    if (bookIds.length === 0) return [];
    const data = await this.graphql<{ books?: Array<Record<string, unknown>> }>(
      BOOKS_BY_IDS_QUERY,
      { ids: bookIds },
      signalOrOpts
    );
    return (data.books ?? []).map((row) => {
      const bookId = Number(row.id);
      const imageObj = row.image as Record<string, unknown> | null | undefined;
      const rawEditions = Array.isArray(row.editions)
        ? (row.editions as Array<Record<string, unknown>>)
        : [];
      const rawSeries = Array.isArray(row.book_series)
        ? (row.book_series as Array<Record<string, unknown>>)
        : [];
      const seriesList: Array<{ name: string; sequence: string | null; slug?: string | null }> = [];
      for (const entry of rawSeries) {
        const seriesObj = entry.series as Record<string, unknown> | null | undefined;
        const name = typeof seriesObj?.name === 'string' ? seriesObj.name.trim() : '';
        if (!name) continue;
        const slug =
          typeof seriesObj?.slug === 'string' && seriesObj.slug.trim()
            ? seriesObj.slug.trim()
            : null;
        const sequence = resolveHardcoverSeriesSequence(entry.position, entry.details);
        seriesList.push(slug ? { name, sequence, slug } : { name, sequence });
      }

      const genres: string[] = [];
      if (
        row.cached_tags &&
        typeof row.cached_tags === 'object' &&
        !Array.isArray(row.cached_tags)
      ) {
        const genreTags = (row.cached_tags as Record<string, unknown>).Genre;
        if (Array.isArray(genreTags)) {
          for (const g of genreTags) {
            const tagName =
              typeof g === 'string'
                ? g.trim()
                : g &&
                    typeof g === 'object' &&
                    typeof (g as Record<string, unknown>).tag === 'string'
                  ? ((g as Record<string, unknown>).tag as string).trim()
                  : '';
            if (tagName && !genres.includes(tagName)) genres.push(tagName);
          }
        }
      }

      return {
        id: bookId,
        title: typeof row.title === 'string' ? row.title : 'Untitled',
        subtitle:
          typeof row.subtitle === 'string' && row.subtitle.trim() ? row.subtitle.trim() : null,
        slug: typeof row.slug === 'string' ? row.slug : null,
        authors: parseContributors(row.cached_contributors),
        narrators: parseNarrators(row.cached_contributors),
        releaseYear: typeof row.release_year === 'number' ? row.release_year : null,
        releaseDate:
          typeof row.release_date === 'string' && row.release_date.trim()
            ? row.release_date.trim()
            : null,
        coverUrl: typeof imageObj?.url === 'string' ? imageObj.url : null,
        description:
          typeof row.description === 'string' && row.description.trim()
            ? row.description.trim()
            : null,
        seriesList,
        genres,
        rating: typeof row.rating === 'number' ? row.rating : null,
        ratingsCount: typeof row.ratings_count === 'number' ? row.ratings_count : null,
        editions: rawEditions.map((ed) => mapEditionRow(ed, bookId)),
      };
    });
  }

  async getCanonicalBookId(
    bookId: number,
    signalOrOpts?: AbortSignal | HardcoverRequestOptions
  ): Promise<number | null> {
    try {
      const data = await this.graphql<{
        books_by_pk?: { id?: number | null; canonical_id?: number | null } | null;
      }>(BOOK_CANONICAL_ID_QUERY, { bookId }, signalOrOpts);
      const canonicalId = data.books_by_pk?.canonical_id;
      if (typeof canonicalId === 'number' && Number.isFinite(canonicalId) && canonicalId > 0) {
        return canonicalId;
      }
      return null;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      if (err instanceof HardcoverApiError && (err.isAuthError || err.isRateLimited)) {
        throw err;
      }
      return null;
    }
  }

  async getUserBook(
    bookId: number,
    signalOrOpts?: AbortSignal | HardcoverRequestOptions
  ): Promise<HardcoverUserBook | null> {
    const data = await this.graphql<{
      me?:
        | Array<{ user_books?: Array<Record<string, unknown>> }>
        | {
            user_books?: Array<Record<string, unknown>>;
          };
    }>(GET_USER_BOOK_QUERY, { bookId }, signalOrOpts);
    const me = Array.isArray(data.me) ? data.me[0] : data.me;
    const row = me?.user_books?.[0];
    if (!row || typeof row.id !== 'number') return null;

    const reads = Array.isArray(row.user_book_reads)
      ? (row.user_book_reads as Array<Record<string, unknown>>)
      : [];
    const latest = reads[0];

    const rawRating =
      typeof row.rating === 'number' && Number.isFinite(row.rating) ? row.rating : null;
    const rating =
      rawRating !== null && rawRating >= 0.5 && rawRating <= 5
        ? Math.round(rawRating * 2) / 2
        : null;

    const rawReview = typeof row.review_raw === 'string' ? row.review_raw.trim() : '';
    const reviewRaw = rawReview.length > 0 ? rawReview : null;

    return {
      id: row.id,
      statusId: Number(row.status_id ?? 0),
      editionId: typeof row.edition_id === 'number' ? row.edition_id : null,
      rating,
      reviewRaw,
      latestRead: latest
        ? {
            id: Number(latest.id),
            editionId: typeof latest.edition_id === 'number' ? latest.edition_id : null,
            progressSeconds:
              typeof latest.progress_seconds === 'number' ? latest.progress_seconds : null,
            progressPages: typeof latest.progress_pages === 'number' ? latest.progress_pages : null,
            startedAt: typeof latest.started_at === 'string' ? latest.started_at : null,
            finishedAt: typeof latest.finished_at === 'string' ? latest.finished_at : null,
          }
        : null,
    };
  }

  async upsertUserBook(
    input: {
      existingUserBookId?: number | null;
      bookId: number;
      editionId?: number | null;
      statusId?: HardcoverStatusId;
      rating?: number | null;
      reviewRaw?: string | null;
    },
    signalOrOpts?: AbortSignal | HardcoverRequestOptions
  ): Promise<number> {
    if (input.existingUserBookId) {
      const obj: Record<string, unknown> = {};
      if (input.statusId !== undefined) obj.status_id = input.statusId;
      if (input.editionId) obj.edition_id = input.editionId;
      if (input.rating !== undefined) obj.rating = input.rating;
      if (input.reviewRaw !== undefined) obj.review_raw = input.reviewRaw ?? '';
      const data = await this.graphql<{
        update_user_book?: { id?: number | null; error?: string | null };
      }>(UPDATE_USER_BOOK_MUTATION, { id: input.existingUserBookId, object: obj }, signalOrOpts);
      if (data.update_user_book?.error) {
        throw new HardcoverApiError(`Hardcover update_user_book: ${data.update_user_book.error}`);
      }
      return data.update_user_book?.id ?? input.existingUserBookId;
    }

    const obj: Record<string, unknown> = {
      book_id: input.bookId,
      status_id: input.statusId ?? HARDCOVER_STATUS.CURRENTLY_READING,
    };
    if (input.editionId) obj.edition_id = input.editionId;
    if (input.rating !== undefined) obj.rating = input.rating;
    if (input.reviewRaw !== undefined && input.reviewRaw !== null) {
      obj.review_raw = input.reviewRaw;
    }
    const data = await this.graphql<{
      insert_user_book?: { id?: number | null; error?: string | null };
    }>(INSERT_USER_BOOK_MUTATION, { object: obj }, signalOrOpts);
    if (data.insert_user_book?.error) {
      throw new HardcoverApiError(`Hardcover insert_user_book: ${data.insert_user_book.error}`);
    }
    if (typeof data.insert_user_book?.id !== 'number') {
      throw new HardcoverApiError('Hardcover insert_user_book returned no id');
    }
    return data.insert_user_book.id;
  }

  async upsertUserBookRead(
    input: {
      userBookId: number;
      existingReadId?: number | null;
      editionId?: number | null;
      progressSeconds?: number | null;
      progressPages?: number | null;
      startedAt?: string | null;
      finishedAt?: string | null;
    },
    signalOrOpts?: AbortSignal | HardcoverRequestOptions
  ): Promise<number> {
    const payload: Record<string, unknown> = {};
    if (input.editionId) payload.edition_id = input.editionId;
    if (input.progressSeconds === null) {
      payload.progress_seconds = null;
    } else if (typeof input.progressSeconds === 'number') {
      payload.progress_seconds = Math.max(0, Math.round(input.progressSeconds));
    }
    if (input.progressPages === null) {
      payload.progress_pages = null;
    } else if (typeof input.progressPages === 'number') {
      payload.progress_pages = Math.max(0, Math.round(input.progressPages));
    }
    if (input.startedAt !== undefined) {
      payload.started_at = input.startedAt;
    }
    if (input.finishedAt !== undefined) {
      payload.finished_at = input.finishedAt;
    }

    if (input.existingReadId) {
      const data = await this.graphql<{
        update_user_book_read?: { id?: number | null; error?: string | null };
      }>(
        UPDATE_USER_BOOK_READ_MUTATION,
        { id: input.existingReadId, object: payload },
        signalOrOpts
      );
      if (data.update_user_book_read?.error) {
        throw new HardcoverApiError(
          `Hardcover update_user_book_read: ${data.update_user_book_read.error}`
        );
      }
      return data.update_user_book_read?.id ?? input.existingReadId;
    }

    const data = await this.graphql<{
      insert_user_book_read?: { id?: number | null; error?: string | null };
    }>(
      INSERT_USER_BOOK_READ_MUTATION,
      { userBookId: input.userBookId, userBookRead: payload },
      signalOrOpts
    );
    if (data.insert_user_book_read?.error) {
      throw new HardcoverApiError(
        `Hardcover insert_user_book_read: ${data.insert_user_book_read.error}`
      );
    }
    if (typeof data.insert_user_book_read?.id !== 'number') {
      throw new HardcoverApiError('Hardcover insert_user_book_read returned no id');
    }
    return data.insert_user_book_read.id;
  }

  async getBookReviews(
    bookId: number,
    opts?: { page?: number; sort?: 'helpful' | 'recent'; star?: number },
    signalOrOpts?: AbortSignal | HardcoverRequestOptions
  ): Promise<{
    slug: string | null;
    rating: number | null;
    ratingsCount: number | null;
    starCounts: { 1: number; 2: number; 3: number; 4: number; 5: number } | null;
    page: number;
    hasMore: boolean;
    reviews: Array<{
      id: string;
      title: string | null;
      body: string;
      authorName: string;
      submissionDate: string | null;
      overallRating: number | null;
      performanceRating: number | null;
      storyRating: number | null;
      helpfulCount: number | null;
    }>;
  }> {
    const page = Math.max(1, Math.floor(opts?.page ?? 1));
    const limit = 15;
    const offset = (page - 1) * limit;
    const orderBy =
      opts?.sort === 'recent'
        ? '[{ reviewed_at: desc_nulls_last }, { id: desc }]'
        : '[{ likes_count: desc_nulls_last }, { reviewed_at: desc_nulls_last }]';

    const star =
      typeof opts?.star === 'number' && opts.star >= 1 && opts.star <= 5
        ? Math.round(opts.star)
        : null;
    const ratingWhere =
      star === 1
        ? ', rating: { _gt: 0, _lt: 1.5 }'
        : star === 5
          ? ', rating: { _gte: 4.5 }'
          : star != null
            ? `, rating: { _gte: ${star - 0.5}, _lt: ${star + 0.5} }`
            : '';

    const query = `
      query BookReviews($bookId: Int!, $limit: Int!, $offset: Int!) {
        books_by_pk(id: $bookId) {
          id
          slug
          rating
          ratings_count
          ratings_distribution
          user_books(
            where: { review_raw: { _is_null: false, _neq: "" }, privacy_setting_id: { _eq: 1 }${ratingWhere} }
            order_by: ${orderBy}
            limit: $limit
            offset: $offset
          ) {
            id
            rating
            review_raw
            reviewed_at
            likes_count
            user {
              username
              name
            }
          }
        }
      }
    `;

    const data = await this.graphql<{
      books_by_pk?: {
        id?: number;
        slug?: string | null;
        rating?: number | null;
        ratings_count?: number | null;
        ratings_distribution?: Array<{ rating?: number | null; count?: number | null }> | null;
        user_books?: Array<{
          id?: number;
          rating?: number | null;
          review_raw?: string | null;
          reviewed_at?: string | null;
          likes_count?: number | null;
          user?: { username?: string | null; name?: string | null } | null;
        }>;
      } | null;
    }>(query, { bookId, limit, offset }, signalOrOpts);

    const book = data.books_by_pk;
    const rawItems = book?.user_books ?? [];
    const reviews = rawItems
      .filter((item) => typeof item.review_raw === 'string' && item.review_raw.trim().length > 0)
      .map((item, idx) => ({
        id: item.id != null ? `hc-${item.id}` : `hc-${bookId}-${page}-${idx}`,
        title: null,
        body: item.review_raw!.trim(),
        authorName:
          (typeof item.user?.name === 'string' && item.user.name.trim()) ||
          (typeof item.user?.username === 'string' && item.user.username.trim()) ||
          'Hardcover Reader',
        submissionDate: typeof item.reviewed_at === 'string' ? item.reviewed_at : null,
        overallRating:
          typeof item.rating === 'number' && Number.isFinite(item.rating) && item.rating > 0
            ? Math.round(item.rating * 100) / 100
            : null,
        performanceRating: null,
        storyRating: null,
        helpfulCount:
          typeof item.likes_count === 'number' &&
          Number.isFinite(item.likes_count) &&
          item.likes_count > 0
            ? Math.round(item.likes_count)
            : null,
      }));

    let starCounts: { 1: number; 2: number; 3: number; 4: number; 5: number } | null = null;
    if (Array.isArray(book?.ratings_distribution) && book.ratings_distribution.length > 0) {
      const buckets: { 1: number; 2: number; 3: number; 4: number; 5: number } = {
        1: 0,
        2: 0,
        3: 0,
        4: 0,
        5: 0,
      };
      let total = 0;
      for (const entry of book.ratings_distribution) {
        if (
          typeof entry?.rating === 'number' &&
          Number.isFinite(entry.rating) &&
          typeof entry?.count === 'number' &&
          Number.isFinite(entry.count) &&
          entry.count > 0
        ) {
          const star = Math.min(5, Math.max(1, Math.round(entry.rating))) as 1 | 2 | 3 | 4 | 5;
          buckets[star] += Math.round(entry.count);
          total += Math.round(entry.count);
        }
      }
      if (total > 0) starCounts = buckets;
    }

    return {
      slug: typeof book?.slug === 'string' ? book.slug : null,
      rating:
        typeof book?.rating === 'number' && Number.isFinite(book.rating) && book.rating > 0
          ? Math.round(book.rating * 100) / 100
          : null,
      ratingsCount:
        typeof book?.ratings_count === 'number' &&
        Number.isFinite(book.ratings_count) &&
        book.ratings_count > 0
          ? Math.round(book.ratings_count)
          : null,
      starCounts,
      page,
      hasMore: rawItems.length >= limit,
      reviews,
    };
  }

  /**
   * Look up an author by name on Hardcover and return their contributed books
   * (including upcoming/pre-order releases, series info, and audiobook edition metadata).
   */
  async searchAuthorBooks(
    authorName: string,
    signalOrOpts?: AbortSignal | HardcoverRequestOptions
  ): Promise<
    Array<{
      hardcoverBookId: number;
      asin: string | null;
      title: string;
      subtitle: string | null;
      slug: string | null;
      authors: string[];
      seriesName: string | null;
      sequence: string | null;
      coverUrl: string | null;
      publishedDate: string | null;
      durationSec: number | null;
      rating: number | null;
      ratingCount: number | null;
    }>
  > {
    const trimmed = authorName.trim();
    if (!trimmed) return [];
    const reqOpts = normalizeRequestOptions(signalOrOpts);

    const searchQuery = `
      query SearchHardcoverAuthors($query: String!, $perPage: Int!) {
        search(query: $query, query_type: "Author", per_page: $perPage, page: 1) {
          results
        }
      }
    `;
    const searchData = await this.graphql<{ search?: { results?: unknown } }>(
      searchQuery,
      { query: trimmed, perPage: 5 },
      reqOpts
    );
    const rawResults = searchData.search?.results as
      | { hits?: Array<{ document?: Record<string, unknown> }> }
      | undefined;
    const hits = Array.isArray(rawResults?.hits) ? rawResults.hits : [];
    const normalizeKey = (s: string) => normalizeUnicodeWordKey(s);
    const targetKey = normalizeKey(trimmed);
    if (!targetKey) return [];

    let matchedAuthorId: number | null = null;
    for (const hit of hits) {
      const doc = hit.document;
      if (!doc) continue;
      const id = Number(doc.id);
      const name = typeof doc.name === 'string' ? doc.name : '';
      if (Number.isFinite(id) && id > 0 && normalizeKey(name) === targetKey) {
        matchedAuthorId = id;
        break;
      }
    }
    if (!matchedAuthorId) return [];

    const authorBooksQuery = `
      query AuthorBooks($id: Int!) {
        books(
          where: { contributions: { author_id: { _eq: $id } } }
          order_by: { release_date: desc_nulls_last }
          limit: 200
        ) {
          id
          title
          subtitle
          slug
          release_year
          release_date
          rating
          ratings_count
          cached_contributors
          book_series {
            position
            details
            series {
              name
            }
          }
          image {
            url
          }
          editions(limit: 25) {
            asin
            audio_seconds
            edition_format
            reading_format {
              format
            }
          }
        }
      }
    `;

    const authorData = await this.graphql<{
      books?: Array<{
        id?: number;
        title?: string | null;
        subtitle?: string | null;
        slug?: string | null;
        release_year?: number | null;
        release_date?: string | null;
        rating?: number | null;
        ratings_count?: number | null;
        cached_contributors?: unknown;
        book_series?: Array<{
          position?: number | string | null;
          details?: string | null;
          series?: { name?: string | null } | null;
        }> | null;
        image?: { url?: string | null } | null;
        editions?: Array<{
          asin?: string | null;
          audio_seconds?: number | null;
          edition_format?: string | null;
          reading_format?: { format?: string | null } | null;
        }> | null;
      }>;
    }>(authorBooksQuery, { id: matchedAuthorId }, reqOpts);

    const rawBooks = Array.isArray(authorData.books) ? authorData.books : [];
    if (rawBooks.length === 0) return [];

    const seenBookIds = new Set<number>();
    const results: Array<{
      hardcoverBookId: number;
      asin: string | null;
      title: string;
      subtitle: string | null;
      slug: string | null;
      authors: string[];
      seriesName: string | null;
      sequence: string | null;
      coverUrl: string | null;
      publishedDate: string | null;
      durationSec: number | null;
      rating: number | null;
      ratingCount: number | null;
    }> = [];

    for (const b of rawBooks) {
      if (!b || typeof b.id !== 'number' || !Number.isFinite(b.id) || seenBookIds.has(b.id)) {
        continue;
      }
      const title = typeof b.title === 'string' ? b.title.trim() : '';
      if (!title) continue;
      seenBookIds.add(b.id);

      const editions = Array.isArray(b.editions) ? b.editions : [];
      const audioEdition =
        editions.find(
          (ed) =>
            (typeof ed.audio_seconds === 'number' && ed.audio_seconds > 0) ||
            ed.reading_format?.format?.toLowerCase() === 'audiobook' ||
            ed.edition_format?.toLowerCase().includes('audio')
        ) ?? editions.find((ed) => typeof ed.asin === 'string' && ed.asin.trim().length > 0);

      const asin =
        typeof audioEdition?.asin === 'string' && audioEdition.asin.trim().length > 0
          ? audioEdition.asin.trim().toUpperCase()
          : null;
      const durationSec =
        typeof audioEdition?.audio_seconds === 'number' &&
        Number.isFinite(audioEdition.audio_seconds) &&
        audioEdition.audio_seconds > 0
          ? Math.round(audioEdition.audio_seconds)
          : null;

      const primarySeries = Array.isArray(b.book_series)
        ? b.book_series.find((bs) => typeof bs.series?.name === 'string' && bs.series.name.trim())
        : null;
      const seriesName = primarySeries?.series?.name?.trim() || null;
      const sequence = resolveHardcoverSeriesSequence(
        primarySeries?.position,
        primarySeries?.details
      );

      const publishedDate =
        typeof b.release_date === 'string' && b.release_date.trim()
          ? b.release_date.trim()
          : typeof b.release_year === 'number' && Number.isFinite(b.release_year)
            ? `${b.release_year}`
            : null;

      const authorsList: string[] = [];
      if (Array.isArray(b.cached_contributors)) {
        for (const c of b.cached_contributors) {
          if (c && typeof c === 'object') {
            const authorObj = (c as { author?: { name?: unknown } }).author;
            const role = (c as { contribution?: unknown }).contribution;
            if (
              typeof authorObj?.name === 'string' &&
              authorObj.name.trim() &&
              (role == null ||
                role === '' ||
                (typeof role === 'string' && role.toLowerCase() === 'author'))
            ) {
              const n = authorObj.name.trim();
              if (!authorsList.includes(n)) authorsList.push(n);
            }
          }
        }
      }
      if (authorsList.length === 0) {
        authorsList.push(trimmed);
      }

      results.push({
        hardcoverBookId: b.id,
        asin,
        title,
        subtitle: typeof b.subtitle === 'string' && b.subtitle.trim() ? b.subtitle.trim() : null,
        slug: typeof b.slug === 'string' && b.slug.trim() ? b.slug.trim() : null,
        authors: authorsList,
        seriesName,
        sequence,
        coverUrl:
          typeof b.image?.url === 'string' && b.image.url.trim() ? b.image.url.trim() : null,
        publishedDate,
        durationSec,
        rating:
          typeof b.rating === 'number' && Number.isFinite(b.rating) && b.rating > 0
            ? Math.round(b.rating * 100) / 100
            : null,
        ratingCount:
          typeof b.ratings_count === 'number' &&
          Number.isFinite(b.ratings_count) &&
          b.ratings_count > 0
            ? Math.round(b.ratings_count)
            : null,
      });
    }

    return results;
  }

  /**
   * Look up audiobook editions narrated by the given narrator on Hardcover.
   * Queries `editions` filtered strictly to `contributions` matching the narrator
   * role (`_ilike: "%narrat%"`) so narrator-authors do not pull in books they
   * only wrote.
   */
  async searchNarratorBooks(
    narratorName: string,
    signal?: AbortSignal
  ): Promise<
    Array<{
      hardcoverBookId: number;
      asin: string | null;
      title: string;
      subtitle: string | null;
      slug: string | null;
      authors: string[];
      narrators: string[];
      seriesName: string | null;
      sequence: string | null;
      coverUrl: string | null;
      publishedDate: string | null;
      durationSec: number | null;
      rating: number | null;
      ratingCount: number | null;
    }>
  > {
    const trimmed = narratorName.trim();
    if (!trimmed) return [];

    const reqOpts = signal ? { signal } : undefined;
    const searchData = await this.graphql<{
      search?: {
        results?: {
          hits?: Array<{
            document?: {
              id?: string | number;
              name?: string;
            };
          }>;
        };
      };
    }>(
      `
        query SearchHardcoverNarrator($query: String!) {
          search(query: $query, query_type: "Author", per_page: 10, page: 1) {
            results
          }
        }
      `,
      { query: trimmed },
      reqOpts
    );

    const hits = searchData.search?.results?.hits ?? [];
    const normalizeKey = (s: string) => normalizeUnicodeWordKey(s);
    const targetKey = normalizeKey(trimmed);
    if (!targetKey) return [];

    let matchedAuthorId: number | null = null;
    for (const hit of hits) {
      const doc = hit.document;
      if (!doc) continue;
      const id = Number(doc.id);
      const name = typeof doc.name === 'string' ? doc.name : '';
      if (Number.isFinite(id) && id > 0 && normalizeKey(name) === targetKey) {
        matchedAuthorId = id;
        break;
      }
    }
    if (!matchedAuthorId) return [];

    const narratorEditionsQuery = `
      query NarratorEditions($id: Int!) {
        editions(
          where: {
            contributions: {
              author_id: { _eq: $id }
              contribution: { _ilike: "%narrat%" }
            }
          }
          order_by: { release_date: desc_nulls_last }
          limit: 200
        ) {
          id
          asin
          audio_seconds
          edition_format
          release_date
          cached_contributors
          image {
            url
          }
          reading_format {
            format
          }
          book {
            id
            title
            subtitle
            slug
            release_year
            release_date
            rating
            ratings_count
            cached_contributors
            book_series {
              position
              details
              series {
                name
              }
            }
            image {
              url
            }
          }
        }
      }
    `;

    interface RawNarratorEdition {
      id?: number;
      asin?: string | null;
      audio_seconds?: number | null;
      edition_format?: string | null;
      release_date?: string | null;
      cached_contributors?: unknown;
      image?: { url?: string | null } | null;
      reading_format?: { format?: string | null } | null;
      book?: {
        id?: number;
        title?: string | null;
        subtitle?: string | null;
        slug?: string | null;
        release_year?: number | null;
        release_date?: string | null;
        rating?: number | null;
        ratings_count?: number | null;
        cached_contributors?: unknown;
        book_series?: Array<{
          position?: number | string | null;
          details?: string | null;
          series?: { name?: string | null } | null;
        }> | null;
        image?: { url?: string | null } | null;
      } | null;
    }

    const editionsData = await this.graphql<{
      editions?: RawNarratorEdition[];
    }>(narratorEditionsQuery, { id: matchedAuthorId }, reqOpts);

    const rawEditions = Array.isArray(editionsData.editions) ? editionsData.editions : [];
    if (rawEditions.length === 0) return [];

    const scoreEdition = (ed: RawNarratorEdition): number => {
      let score = 0;
      const fmt = (ed.edition_format ?? ed.reading_format?.format ?? '').toLowerCase();
      if (fmt.includes('audio')) score += 4;
      if (typeof ed.audio_seconds === 'number' && ed.audio_seconds > 0) score += 3;
      if (typeof ed.asin === 'string' && ed.asin.trim().length > 0) score += 2;
      if (typeof ed.image?.url === 'string' && ed.image.url.trim().length > 0) score += 1;
      return score;
    };

    const bestByBookId = new Map<number, { edition: RawNarratorEdition; score: number }>();
    for (const ed of rawEditions) {
      const b = ed?.book;
      if (!b || typeof b.id !== 'number' || !Number.isFinite(b.id)) continue;
      const title = typeof b.title === 'string' ? b.title.trim() : '';
      if (!title) continue;
      const score = scoreEdition(ed);
      const existing = bestByBookId.get(b.id);
      if (!existing || score > existing.score) {
        bestByBookId.set(b.id, { edition: ed, score });
      }
    }

    const results: Array<{
      hardcoverBookId: number;
      asin: string | null;
      title: string;
      subtitle: string | null;
      slug: string | null;
      authors: string[];
      narrators: string[];
      seriesName: string | null;
      sequence: string | null;
      coverUrl: string | null;
      publishedDate: string | null;
      durationSec: number | null;
      rating: number | null;
      ratingCount: number | null;
    }> = [];

    for (const { edition: ed } of bestByBookId.values()) {
      const b = ed.book!;
      const title = (b.title ?? '').trim();
      const asin =
        typeof ed.asin === 'string' && ed.asin.trim().length > 0
          ? ed.asin.trim().toUpperCase()
          : null;
      const durationSec =
        typeof ed.audio_seconds === 'number' &&
        Number.isFinite(ed.audio_seconds) &&
        ed.audio_seconds > 0
          ? Math.round(ed.audio_seconds)
          : null;

      const primarySeries = Array.isArray(b.book_series)
        ? b.book_series.find((bs) => typeof bs.series?.name === 'string' && bs.series.name.trim())
        : null;
      const seriesName = primarySeries?.series?.name?.trim() || null;
      const sequence = resolveHardcoverSeriesSequence(
        primarySeries?.position,
        primarySeries?.details
      );

      const publishedDate =
        typeof ed.release_date === 'string' && ed.release_date.trim()
          ? ed.release_date.trim()
          : typeof b.release_date === 'string' && b.release_date.trim()
            ? b.release_date.trim()
            : typeof b.release_year === 'number' && Number.isFinite(b.release_year)
              ? `${b.release_year}`
              : null;

      const authorsList = parseContributors(b.cached_contributors);
      const editionNarrators = parseNarrators(ed.cached_contributors);
      const bookNarratorsList =
        editionNarrators.length > 0 ? editionNarrators : parseNarrators(b.cached_contributors);
      const narratorsList = bookNarratorsList.length > 0 ? bookNarratorsList : [trimmed];

      const coverUrl =
        (typeof ed.image?.url === 'string' && ed.image.url.trim()) ||
        (typeof b.image?.url === 'string' && b.image.url.trim()) ||
        null;

      results.push({
        hardcoverBookId: b.id!,
        asin,
        title,
        subtitle: typeof b.subtitle === 'string' && b.subtitle.trim() ? b.subtitle.trim() : null,
        slug: typeof b.slug === 'string' && b.slug.trim() ? b.slug.trim() : null,
        authors: authorsList,
        narrators: narratorsList,
        seriesName,
        sequence,
        coverUrl,
        publishedDate,
        durationSec,
        rating:
          typeof b.rating === 'number' && Number.isFinite(b.rating) && b.rating > 0
            ? Math.round(b.rating * 100) / 100
            : null,
        ratingCount:
          typeof b.ratings_count === 'number' &&
          Number.isFinite(b.ratings_count) &&
          b.ratings_count > 0
            ? Math.round(b.ratings_count)
            : null,
      });
    }

    return results;
  }
}
