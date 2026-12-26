import type { MiddlewareHandler } from 'hono';
import type { HonoEnv } from '../types';

/**
 * Allows optional-body (`required: false`) OpenAPI routes to accept requests that
 * include `Content-Type: application/json` with an empty body (or a non-JSON header
 * with no payload) without `@hono/zod-openapi` rejecting them with HTTP 400 before
 * handler fallbacks can run.
 */
export const tolerateOptionalJsonBody: MiddlewareHandler<HonoEnv> = async (c, next) => {
  const contentType = c.req.header('content-type');
  if (contentType) {
    const isJson = contentType.toLowerCase().includes('json');
    const text = isJson ? await c.req.text().catch(() => '') : '';
    if (!isJson || text.trim() === '') {
      const headers = new Headers(c.req.raw.headers);
      headers.delete('content-type');
      headers.delete('content-length');
      Object.defineProperty(c.req, 'raw', {
        value: new Request(c.req.raw.url, { method: c.req.raw.method, headers }),
        configurable: true,
      });
    }
  }
  await next();
};
