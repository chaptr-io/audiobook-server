import type { FetchLike } from '../audible';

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

export interface HardcoverProgressPayload {
  statusId: HardcoverStatusId;
  progressSeconds?: number;
  progressPages?: number;
  finishedAt?: string | null;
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
