import type { MiddlewareHandler } from 'hono';
import type { AppConfig } from '../config';
import { isRequestSecure } from '../lib/request-security';

export const DEFAULT_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' blob:",
  "img-src 'self' data: blob: https:",
  "media-src 'self' blob: data:",
  "font-src 'self' data: blob:",
  "frame-src 'self' blob:",
  "connect-src 'self' blob:",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

/**
 * Adds standard HTTP security headers and a Content-Security-Policy to all responses.
 * Skips the strict CSP on `/api/docs` so Scalar API docs can load its assets in dev/opt-in mode.
 */
export function createSecurityHeadersMiddleware(
  config: Pick<AppConfig, 'COOKIE_SECURE'> &
    Partial<Pick<AppConfig, 'TRUST_PROXY' | 'trustProxyPolicy' | 'PUBLIC_URL'>>
): MiddlewareHandler {
  return async (c, next) => {
    await next();

    const headers = c.res.headers;
    if (!headers.has('X-Content-Type-Options')) {
      headers.set('X-Content-Type-Options', 'nosniff');
    }
    if (!headers.has('X-Frame-Options')) {
      headers.set('X-Frame-Options', 'DENY');
    }
    if (!headers.has('Referrer-Policy')) {
      headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
    }
    if (!headers.has('Permissions-Policy')) {
      headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    }
    if (isRequestSecure(c, config) && !headers.has('Strict-Transport-Security')) {
      headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    if (!c.req.path.startsWith('/api/docs') && !headers.has('Content-Security-Policy')) {
      headers.set('Content-Security-Policy', DEFAULT_CSP);
    }
  };
}
