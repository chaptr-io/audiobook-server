import { describe, expect, it } from 'bun:test';
import { exportOpenApiDocument } from '../scripts/export-openapi';

// Endpoints that intentionally return binary streams, images, redirects, or SSE rather than JSON
const NON_JSON_API_OPERATIONS = new Set([
  'GET /api/admin/backups/{filename}/download',
  'GET /api/admin/logs/download',
  'GET /api/admin/recycle-bin/books/{id}/ebook',
  'GET /api/admin/recycle-bin/inbox/{id}/cover',
  'GET /api/admin/recycle-bin/inbox/{id}/ebook',
  'GET /api/admin/recycle-bin/inbox/{id}/stream',
  'HEAD /api/admin/recycle-bin/inbox/{id}/stream',
  'GET /api/admin/recycle-bin/versions/{id}/stream',
  'HEAD /api/admin/recycle-bin/versions/{id}/stream',
  'GET /api/auth/sso/{slug}/callback',
  'GET /api/auth/sso/{slug}/start',
  'GET /api/authors/{id}/image',
  'POST /api/books/{id}/convert-preview',
  'GET /api/books/{id}/cover',
  'GET /api/books/{id}/ebooks/{ebookId}/file',
  'GET /api/books/{id}/files/download',
  'GET /api/books/{id}/history/covers/{hash}',
  'GET /api/books/{id}/metadata-sources/cover',
  'GET /api/books/batch/download',
  'POST /api/books/batch/download',
  'GET /api/books/series-collage',
  'GET /api/events',
  'GET /api/inbox/cover',
  'GET /api/inbox/ebook',
  'GET /api/inbox/stream',
  'HEAD /api/inbox/stream',
  'GET /api/mobile/android/apk',
  'GET /api/tracks/{id}/download',
  'HEAD /api/tracks/{id}/download',
  'GET /api/tracks/{id}/stream',
  'HEAD /api/tracks/{id}/stream',
  'GET /api/user-data/assets/author-image/{authorId}',
  'GET /api/user-data/assets/book-cover/{bookId}',
  'GET /api/user-data/assets/book-ebook/{bookId}',
  'GET /api/user-data/assets/book-ebook-alignment/{bookId}',
]);

const HTTP_METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'] as const;

describe('OpenAPI export script', () => {
  it('exports a valid OpenAPI 3.1 document in-process without a database', async () => {
    const doc = await exportOpenApiDocument();

    expect(doc.openapi).toBe('3.1.0');
    expect(doc.info.title).toBe('Advanced Audiobook Server API');
    expect(doc.paths['/api/changelog']).toBeDefined();
    expect(doc.paths['/api/books']).toBeDefined();
    expect(doc.components?.schemas?.ChangelogEntry).toBeDefined();
    expect(doc.components?.schemas?.PaginatedChangelogResponse).toBeDefined();
  });

  it('declares a 2xx application/json response schema for every JSON /api/* operation', async () => {
    const doc = await exportOpenApiDocument();
    const missing: string[] = [];
    const unexpectedAllowlistEntries: string[] = [];
    const seenKeys = new Set<string>();

    for (const [path, pathItem] of Object.entries(doc.paths)) {
      if (!path.startsWith('/api/') || !pathItem || typeof pathItem !== 'object') continue;
      const item = pathItem as Record<
        string,
        { responses?: Record<string, { content?: Record<string, unknown> }> }
      >;
      for (const method of HTTP_METHODS) {
        const op = item[method];
        if (!op) continue;
        const key = `${method.toUpperCase()} ${path}`;
        seenKeys.add(key);
        const responses = op.responses ?? {};
        const has2xxJson = Object.entries(responses).some(
          ([status, resp]) => status.startsWith('2') && Boolean(resp?.content?.['application/json'])
        );
        if (!has2xxJson && !NON_JSON_API_OPERATIONS.has(key)) {
          missing.push(key);
        }
        if (has2xxJson && NON_JSON_API_OPERATIONS.has(key)) {
          unexpectedAllowlistEntries.push(key);
        }
      }
    }

    const staleAllowlist = [...NON_JSON_API_OPERATIONS].filter((key) => !seenKeys.has(key));

    expect(missing).toEqual([]);
    expect(unexpectedAllowlistEntries).toEqual([]);
    expect(staleAllowlist).toEqual([]);
  });

  it('does not pollute named components.schemas with top-level nullable: true', async () => {
    const doc = await exportOpenApiDocument();
    const nullableComponents = Object.entries(doc.components?.schemas ?? {})
      .filter(([, schema]) => Boolean((schema as { nullable?: boolean } | null)?.nullable))
      .map(([name]) => name);

    expect(nullableComponents).toEqual([]);
  });
});
