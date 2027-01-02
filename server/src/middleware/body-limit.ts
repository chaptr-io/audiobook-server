import type { MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { BodyTooLargeError } from '../lib/read-body';
import type { HonoEnv } from '../types';

export const DEFAULT_MAX_BODY_BYTES = 2 * 1024 * 1024; // 2 MiB
export const IMAGE_UPLOAD_MAX_BODY_BYTES = 20 * 1024 * 1024; // 20 MiB
export const EBOOK_UPLOAD_MAX_BODY_BYTES = 160 * 1024 * 1024; // 160 MiB
export const USER_DATA_IMPORT_MAX_BODY_BYTES = 32 * 1024 * 1024; // 32 MiB
export const BACKUP_UPLOAD_MAX_BODY_BYTES = 2 * 1024 * 1024 * 1024; // 2 GiB
export const INBOX_UPLOAD_MAX_BODY_BYTES = 10 * 1024 * 1024 * 1024; // 10 GiB

const MUTATION_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const BOOK_COVER_PATH_RE = /^\/api\/books\/[^/]+\/cover$/;
const BOOK_EBOOKS_PATH_RE = /^\/api\/books\/[^/]+\/ebooks(?:\/[^/]+)?$/;
const AUTHOR_IMAGE_PATH_RE = /^\/api\/authors\/[^/]+\/image$/;
const USER_DATA_ASSET_PATH_RE = /^\/api\/user-data\/assets\/(?:book-cover|author-image)\/[^/]+$/;
const USER_DATA_EBOOK_ASSET_PATH_RE = /^\/api\/user-data\/assets\/book-ebook\/[^/]+$/;
const USER_DATA_ALIGNMENT_ASSET_PATH_RE = /^\/api\/user-data\/assets\/book-ebook-alignment\/[^/]+$/;
export const ALIGNMENT_UPLOAD_MAX_BODY_BYTES = 52 * 1024 * 1024; // 52 MiB (`F-17`, >= SYNC_MAX_ALIGNMENT_BYTES)

export interface BodyLimitRule {
  maxBytes: number;
  streamingPassthrough: boolean;
}

export function resolveRouteBodyLimit(method: string, path: string): BodyLimitRule {
  if (method === 'POST' && path === '/api/inbox/upload') {
    return { maxBytes: INBOX_UPLOAD_MAX_BODY_BYTES, streamingPassthrough: true };
  }
  if (
    method === 'POST' &&
    (path === '/api/admin/backups/restore-upload' ||
      path === '/api/admin/backups/restore-upload/start')
  ) {
    return { maxBytes: BACKUP_UPLOAD_MAX_BODY_BYTES, streamingPassthrough: true };
  }
  if (method === 'POST' && path === '/api/user-data/import') {
    return { maxBytes: USER_DATA_IMPORT_MAX_BODY_BYTES, streamingPassthrough: false };
  }
  if (method === 'POST' && USER_DATA_ASSET_PATH_RE.test(path)) {
    return { maxBytes: IMAGE_UPLOAD_MAX_BODY_BYTES, streamingPassthrough: false };
  }
  if (method === 'POST' && USER_DATA_EBOOK_ASSET_PATH_RE.test(path)) {
    return { maxBytes: EBOOK_UPLOAD_MAX_BODY_BYTES, streamingPassthrough: true };
  }
  if (method === 'POST' && USER_DATA_ALIGNMENT_ASSET_PATH_RE.test(path)) {
    return { maxBytes: ALIGNMENT_UPLOAD_MAX_BODY_BYTES, streamingPassthrough: false };
  }
  if ((method === 'POST' || method === 'PUT') && BOOK_EBOOKS_PATH_RE.test(path)) {
    return { maxBytes: EBOOK_UPLOAD_MAX_BODY_BYTES, streamingPassthrough: true };
  }
  if (method === 'PUT' && (BOOK_COVER_PATH_RE.test(path) || AUTHOR_IMAGE_PATH_RE.test(path))) {
    return { maxBytes: IMAGE_UPLOAD_MAX_BODY_BYTES, streamingPassthrough: false };
  }
  return { maxBytes: DEFAULT_MAX_BODY_BYTES, streamingPassthrough: false };
}

function wrapStreamWithByteLimit(
  body: ReadableStream<Uint8Array>,
  maxBytes: number
): ReadableStream<Uint8Array> {
  const reader = body.getReader();
  let totalBytes = 0;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { done, value } = await reader.read();
      if (done) {
        controller.close();
        return;
      }
      if (!value) return;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => {});
        controller.error(new BodyTooLargeError(maxBytes));
        return;
      }
      controller.enqueue(value);
    },
    async cancel(reason) {
      await reader.cancel(reason).catch(() => {});
    },
  });
}

/**
 * Enforces per-route request body size caps on mutation endpoints before body parsing or audit logging.
 */
export function createBodyLimitMiddleware(): MiddlewareHandler<HonoEnv> {
  const limiters = new Map<number, MiddlewareHandler<HonoEnv>>();

  const getLimiter = (maxBytes: number): MiddlewareHandler<HonoEnv> => {
    let limiter = limiters.get(maxBytes);
    if (!limiter) {
      limiter = bodyLimit({
        maxSize: maxBytes,
        onError: (c) => c.json({ error: 'Request body too large' }, 413),
      });
      limiters.set(maxBytes, limiter);
    }
    return limiter;
  };

  return async (c, next) => {
    const method = c.req.method.toUpperCase();
    if (!MUTATION_METHODS.has(method)) {
      await next();
      return;
    }

    const { maxBytes, streamingPassthrough } = resolveRouteBodyLimit(method, c.req.path);
    const rawContentLength = c.req.header('content-length');
    if (rawContentLength !== undefined) {
      const trimmed = rawContentLength.trim();
      if (!/^\d+$/.test(trimmed)) {
        return c.json({ error: 'Invalid Content-Length header' }, 400);
      }
      const parsedLength = Number.parseInt(trimmed, 10);
      if (!Number.isSafeInteger(parsedLength) || parsedLength > maxBytes) {
        return c.json({ error: 'Request body too large' }, 413);
      }
    }

    if (!c.req.raw.body) {
      await next();
      return;
    }

    if (streamingPassthrough) {
      const hasTransferEncoding = c.req.raw.headers.has('transfer-encoding');
      if (rawContentLength === undefined || hasTransferEncoding) {
        c.req.raw = new Request(c.req.raw, {
          method: c.req.raw.method,
          body: wrapStreamWithByteLimit(c.req.raw.body, maxBytes),
        });
      }
      await next();
      return;
    }

    return getLimiter(maxBytes)(c, next);
  };
}
