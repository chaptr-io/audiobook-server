export type CoverSize = 'small' | 'thumb' | 'full';

export function buildCoverUrl(
  coverUrl: string | null,
  options?: { version?: number; size?: CoverSize }
): string | null {
  if (!coverUrl) return null;
  const size = options?.size ?? 'thumb';
  const version = options?.version ?? 0;

  const queryIdx = coverUrl.indexOf('?');
  const pathname = queryIdx >= 0 ? coverUrl.slice(0, queryIdx) : coverUrl;
  const params = new URLSearchParams(queryIdx >= 0 ? coverUrl.slice(queryIdx + 1) : '');

  const isBookCoverEndpoint = pathname.startsWith('/api/books/') && pathname.endsWith('/cover');

  if (isBookCoverEndpoint) {
    if (size === 'thumb' || size === 'small') {
      params.set('size', size);
    } else if (params.get('size') === 'thumb' || params.get('size') === 'small') {
      params.delete('size');
    }
  }

  // Server coverUrl carries a persistent `?v=<token>`; only fall back to the
  // ephemeral client counter when a URL has no server version token.
  if (version && !params.has('v')) {
    params.set('v', String(version));
  }

  const query = params.toString();
  return query ? `${pathname}?${query}` : pathname;
}

const BOOK_COVER_ENDPOINT_RE = /^\/api\/books\/([^/?#]+)\/cover(?:$|[?#])/;

/**
 * Builds a server-side composite collage URL for 2-4 books that all have
 * server `/api/books/:id/cover` URLs. Returns `null` if fewer than 2 books
 * are provided or any book lacks a server cover URL.
 */
export type SeriesCollageSize = 'thumb' | 'medium' | 'small';

export function buildSeriesCollageUrl(
  books: ReadonlyArray<{ id: string; coverUrl: string | null }>,
  coverVersions: Record<string, number>,
  size: SeriesCollageSize = 'thumb'
): string | null {
  const shown = books.slice(0, 4);
  if (shown.length < 2) return null;

  const ids: string[] = [];
  const versionTokens: string[] = [];

  for (const book of shown) {
    if (!book.coverUrl) return null;
    const match = BOOK_COVER_ENDPOINT_RE.exec(book.coverUrl);
    if (!match?.[1]) return null;

    const queryIdx = book.coverUrl.indexOf('?');
    const params = new URLSearchParams(queryIdx >= 0 ? book.coverUrl.slice(queryIdx + 1) : '');
    const token = params.get('v') || String(coverVersions[book.id] ?? 0);
    ids.push(book.id);
    versionTokens.push(token);
  }

  const params = new URLSearchParams();
  params.set('ids', ids.join(','));
  params.set('size', size);
  params.set('v', `v2-${versionTokens.join('-')}`);
  return `/api/books/series-collage?${params.toString()}`;
}

export function buildSeriesCollageSrcSet(
  books: ReadonlyArray<{ id: string; coverUrl: string | null }>,
  coverVersions: Record<string, number>
): string | undefined {
  const small = buildSeriesCollageUrl(books, coverVersions, 'small');
  const medium = buildSeriesCollageUrl(books, coverVersions, 'medium');
  const thumb = buildSeriesCollageUrl(books, coverVersions, 'thumb');
  if (!small || !medium || !thumb) return undefined;
  return `${small} 160w, ${medium} 256w, ${thumb} 500w`;
}
