import { afterEach, describe, expect, it } from 'bun:test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { ApiError } from '../src/lib/api/client';
import { changelogApi } from '../src/lib/api/changelog';
import { hardcoverApi } from '../src/lib/api/hardcover';
import {
  type ApiResponse,
  appendQueryString,
  interpolatePath,
  typedRequest,
} from '../src/lib/api/typed-client';

describe('typed-client helpers', () => {
  it('interpolates and URI-encodes path parameters', () => {
    expect(
      interpolatePath('/api/collections/{id}/books/{bookId}', {
        id: 'col/1',
        bookId: 'book 2',
      })
    ).toBe('/api/collections/col%2F1/books/book%202');
  });

  it('throws when a required path parameter is missing', () => {
    expect(() => interpolatePath('/api/collections/{id}', {})).toThrow(
      'Missing required path parameter "id"'
    );
  });

  it('serializes query parameters while omitting null and undefined values', () => {
    expect(
      appendQueryString('/api/books', {
        search: 'dune',
        limit: 50,
        offset: null,
        author: undefined,
        compact: 'true',
      })
    ).toBe('/api/books?search=dune&limit=50&compact=true');

    expect(
      appendQueryString('/api/books', {
        tag: ['sci-fi', 'classic', undefined],
      })
    ).toBe('/api/books?tag=sci-fi&tag=classic');

    expect(appendQueryString('/api/books', { offset: undefined, author: null })).toBe('/api/books');
  });
});

describe('typedRequest runtime behavior', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('performs GET requests cleanly and preserves in-flight deduplication', async () => {
    let fetchCount = 0;
    let capturedUrl = '';
    let capturedInit: RequestInit | undefined;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      fetchCount += 1;
      capturedUrl = String(input);
      capturedInit = init;
      await new Promise((r) => setTimeout(r, 15));
      return new Response(JSON.stringify({ items: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as unknown as typeof fetch;

    const [a, b] = await Promise.all([
      typedRequest('get', '/api/collections'),
      typedRequest('get', '/api/collections'),
    ]);

    expect(fetchCount).toBe(1);
    expect(capturedUrl).toBe('/api/collections');
    expect(capturedInit?.method).toBeUndefined();
    expect(capturedInit?.headers).toBeUndefined();
    expect(a).toEqual({ items: [] });
    expect(b).toEqual({ items: [] });
  });

  it('serializes JSON request bodies and path/query parameters', async () => {
    let capturedUrl = '';
    let capturedInit: RequestInit | undefined;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = String(input);
      capturedInit = init;
      return new Response(JSON.stringify({ addedCount: 2 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as unknown as typeof fetch;

    const res = await typedRequest('post', '/api/collections/{id}/books', {
      params: { id: 'col-1' },
      body: { bookIds: ['b1', 'b2'] },
    });

    expect(capturedUrl).toBe('/api/collections/col-1/books');
    expect(capturedInit?.method).toBe('POST');
    expect(capturedInit?.headers).toEqual({ 'Content-Type': 'application/json' });
    expect(capturedInit?.body).toBe(JSON.stringify({ bookIds: ['b1', 'b2'] }));
    expect(res).toEqual({ addedCount: 2 });
  });

  it('passes FormData bodies without clobbering multipart Content-Type', async () => {
    let capturedUrl = '';
    let capturedInit: RequestInit | undefined;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = String(input);
      capturedInit = init;
      return new Response(
        JSON.stringify({
          coverUrl: '/api/books/b1/cover',
          sidecarWritten: true,
        }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }
      );
    }) as unknown as typeof fetch;

    const formData = new FormData();
    formData.append('cover', new Blob(['img'], { type: 'image/jpeg' }), 'cover.jpg');

    const res = await typedRequest('put', '/api/books/{id}/cover', {
      params: { id: 'b1' },
      query: { writeSidecar: 'true' },
      formData,
    });

    expect(capturedUrl).toBe('/api/books/b1/cover?writeSidecar=true');
    expect(capturedInit?.method).toBe('PUT');
    expect(capturedInit?.body).toBe(formData);
    expect(capturedInit?.headers).toBeUndefined();
    expect(res.coverUrl).toBe('/api/books/b1/cover');
  });

  it('forwards signal, cache, and retryAuth options to apiRequest', async () => {
    let capturedInit: RequestInit | undefined;
    const controller = new AbortController();

    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      capturedInit = init;
      return new Response(JSON.stringify({ initialized: true, allowRegistration: false }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as unknown as typeof fetch;

    await typedRequest('get', '/api/auth/status', {
      signal: controller.signal,
      cache: 'no-store',
      retryAuth: false,
      timeoutMs: 5000,
    });

    expect(capturedInit?.cache).toBe('no-store');
    expect(capturedInit?.signal).toBeDefined();
  });

  it('sends typed JSON body for hardcoverApi.startHardcoverSyncAll', async () => {
    let capturedUrl = '';
    let capturedInit: RequestInit | undefined;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = String(input);
      capturedInit = init;
      return new Response(JSON.stringify({ jobId: 'job-1' }), {
        status: 202,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as unknown as typeof fetch;

    const res = await hardcoverApi.startHardcoverSyncAll({ force: true });

    expect(capturedUrl).toBe('/api/hardcover/sync-all');
    expect(capturedInit?.method).toBe('POST');
    expect(capturedInit?.headers).toEqual({ 'Content-Type': 'application/json' });
    expect(capturedInit?.body).toBe(JSON.stringify({ force: true }));
    expect(res).toEqual({ jobId: 'job-1' });
  });

  it('calls changelogApi.getChangelog with cache no-store and skips auth refresh on 401', async () => {
    const requestedUrls: string[] = [];
    let capturedInit: RequestInit | undefined;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      requestedUrls.push(String(input));
      capturedInit = init;
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as unknown as typeof fetch;

    await expect(
      changelogApi.getChangelog({ platform: 'web', page: 1, limit: 20 })
    ).rejects.toThrow(ApiError);

    expect(requestedUrls).toEqual(['/api/changelog?platform=web&page=1&limit=20']);
    expect(capturedInit?.cache).toBe('no-store');
  });

  it('enforces that no direct untyped apiRequest calls exist outside client.ts and typed-client.ts', () => {
    const srcRoot = resolve(import.meta.dir, '../src');
    const allowed = new Set(['lib/api/client.ts', 'lib/api/typed-client.ts']);
    const violations: string[] = [];

    const walk = (dir: string) => {
      for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        const st = statSync(full);
        if (st.isDirectory()) {
          walk(full);
        } else if (entry.endsWith('.ts') || entry.endsWith('.tsx')) {
          const rel = relative(srcRoot, full).replace(/\\/g, '/');
          if (allowed.has(rel)) continue;
          const content = readFileSync(full, 'utf8');
          if (/\bapiRequest\s*(?:<[^>]*>)?\s*\(/.test(content)) {
            violations.push(rel);
          }
        }
      }
    };

    walk(srcRoot);
    expect(violations).toEqual([]);
  });
});

// Compile-time type safety assertions (verified by `tsc -p tsconfig.tests.json --noEmit`)
export function _compileTimeTypeChecks(): unknown[] {
  // Valid calls
  const _listCollections: Promise<{ items: unknown[] }> = typedRequest('get', '/api/collections');
  const _booksWithQuery = typedRequest('get', '/api/books', {
    query: { limit: 20, compact: 'true' },
  });
  const _addBooks = typedRequest('post', '/api/collections/{id}/books', {
    params: { id: '123' },
    body: { bookIds: ['a'] },
  });
  const _backupResp: ApiResponse<'/api/admin/backups', 'get'> | null = null;

  // @ts-expect-error invalid API path must fail
  void typedRequest('get', '/api/does-not-exist');

  // @ts-expect-error missing required path parameter must fail
  void typedRequest('get', '/api/collections/{id}');

  // @ts-expect-error invalid query enum value must fail
  void typedRequest('get', '/api/books', { query: { compact: 'maybe' } });

  void typedRequest('post', '/api/collections/{id}/books', {
    params: { id: '123' },
    // @ts-expect-error invalid body property type must fail
    body: { bookIds: 'not-an-array' },
  });

  return [_listCollections, _booksWithQuery, _addBooks, _backupResp];
}
