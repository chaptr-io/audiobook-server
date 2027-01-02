import type { FetchLike } from '../audible';
import { sleepWithSignal } from '../concurrency';
import { BodyTooLargeError, readStreamWithLimit } from '../read-body';
import { normalizeIdentifier } from './matching';
import {
  findExactAuthorHitId,
  mapAuthorBookRows,
  mapBookWithEditionsRow,
  mapEditionsByIdentifiersRows,
  mapNarratorEditionRows,
  parseBookReviewsResponse,
  parseSearchBookHits,
  parseUserBookRow,
  type RawAuthorBook,
  type RawBookReviewsBook,
  type RawNarratorEdition,
} from './parsers';
import {
  HARDCOVER_GRAPHQL_URL,
  HARDCOVER_STATUS,
  HardcoverApiError,
  type HardcoverBookCandidate,
  type HardcoverClientOptions,
  type HardcoverRequestOptions,
  type HardcoverSearchOptions,
  type HardcoverStatusId,
  type HardcoverUser,
  type HardcoverUserBook,
} from './types';

const MAX_HARDCOVER_RESPONSE_BYTES = 5 * 1024 * 1024;

function normalizeRequestOptions(
  signalOrOpts?: AbortSignal | HardcoverRequestOptions
): HardcoverRequestOptions {
  if (!signalOrOpts) return {};
  if (signalOrOpts instanceof AbortSignal) {
    return { signal: signalOrOpts };
  }
  return signalOrOpts;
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

const SEARCH_AUTHORS_QUERY = `
  query SearchHardcoverAuthors($query: String!, $perPage: Int!) {
    search(query: $query, query_type: "Author", per_page: $perPage, page: 1) {
      results
    }
  }
`;

const AUTHOR_BOOKS_QUERY = `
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

const SEARCH_NARRATOR_QUERY = `
  query SearchHardcoverNarrator($query: String!) {
    search(query: $query, query_type: "Author", per_page: 10, page: 1) {
      results
    }
  }
`;

const NARRATOR_EDITIONS_QUERY = `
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
        await sleepWithSignal(waitMs, signal, 'Aborted');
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
            await sleepWithSignal(delayMs, signal, 'Aborted');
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
            await sleepWithSignal(delayMs, signal, 'Aborted');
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
          await sleepWithSignal(delayMs, signal, 'Aborted');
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
        await sleepWithSignal(retryDelayMs, signal, 'Aborted');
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
          await sleepWithSignal(delayMs, signal, 'Aborted');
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
    return mapEditionsByIdentifiersRows(data.editions ?? []);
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

    const { orderedIds, fallbackById } = parseSearchBookHits(data.search?.results);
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
    return (data.books ?? []).map(mapBookWithEditionsRow);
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
    return parseUserBookRow(data.me);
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

    const data = await this.graphql<{ books_by_pk?: RawBookReviewsBook | null }>(
      query,
      { bookId, limit, offset },
      signalOrOpts
    );

    return parseBookReviewsResponse(bookId, page, limit, data.books_by_pk);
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

    const searchData = await this.graphql<{ search?: { results?: unknown } }>(
      SEARCH_AUTHORS_QUERY,
      { query: trimmed, perPage: 5 },
      reqOpts
    );
    const matchedAuthorId = findExactAuthorHitId(searchData.search?.results, trimmed);
    if (!matchedAuthorId) return [];

    const authorData = await this.graphql<{ books?: RawAuthorBook[] }>(
      AUTHOR_BOOKS_QUERY,
      { id: matchedAuthorId },
      reqOpts
    );

    const rawBooks = Array.isArray(authorData.books) ? authorData.books : [];
    if (rawBooks.length === 0) return [];
    return mapAuthorBookRows(rawBooks, trimmed);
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
    const searchData = await this.graphql<{ search?: { results?: unknown } }>(
      SEARCH_NARRATOR_QUERY,
      { query: trimmed },
      reqOpts
    );
    const matchedAuthorId = findExactAuthorHitId(searchData.search?.results, trimmed);
    if (!matchedAuthorId) return [];

    const editionsData = await this.graphql<{ editions?: RawNarratorEdition[] }>(
      NARRATOR_EDITIONS_QUERY,
      { id: matchedAuthorId },
      reqOpts
    );

    const rawEditions = Array.isArray(editionsData.editions) ? editionsData.editions : [];
    if (rawEditions.length === 0) return [];
    return mapNarratorEditionRows(rawEditions, trimmed);
  }
}
