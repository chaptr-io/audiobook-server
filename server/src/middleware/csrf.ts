import { getCookie } from 'hono/cookie';
import { createMiddleware } from 'hono/factory';
import type { AppConfig } from '../config';
import { SAVED_ACCOUNTS_COOKIE_NAME } from '../lib/account-jar';
import { getRequestOrigin } from '../lib/request-security';
import type { HonoEnv } from '../types';
import { ACCESS_COOKIE_NAME, REFRESH_COOKIE_NAME } from './auth';

const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function parseOrigin(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

function isAllowedOrigin(
  candidateOrigin: string,
  expectedOrigin: string,
  corsOrigins: readonly string[]
): boolean {
  if (candidateOrigin === expectedOrigin) return true;
  if (corsOrigins.includes(candidateOrigin)) return true;
  return false;
}

/**
 * CSRF protection for cookie-authenticated state-changing `/api/*` requests.
 *
 * - Safe methods (`GET`, `HEAD`, `OPTIONS`) pass through.
 * - Requests authenticated with `Authorization: Bearer ...` pass through (mobile/API clients).
 * - Requests carrying no auth cookies pass through.
 * - Otherwise validates `Sec-Fetch-Site` (`same-origin` or `none`, rejecting `cross-site`
 *   and `same-site` unless `Origin` is explicitly allowlisted in `CORS_ORIGINS`) and
 *   verifies `Origin` (or `Referer` origin fallback) against the expected request origin
 *   or `CORS_ORIGINS`. Requests sending none of these headers are rejected.
 */
export function createCsrfMiddleware(
  config: Pick<AppConfig, 'COOKIE_SECURE' | 'TRUST_PROXY' | 'PUBLIC_URL' | 'CORS_ORIGINS'> &
    Partial<Pick<AppConfig, 'trustProxyPolicy'>>
) {
  let lastProxyMismatchWarnMs = 0;

  return createMiddleware<HonoEnv>(async (c, next) => {
    if (!STATE_CHANGING_METHODS.has(c.req.method.toUpperCase())) {
      await next();
      return;
    }

    const authHeader = c.req.header('authorization');
    if (authHeader?.toLowerCase().startsWith('bearer ')) {
      await next();
      return;
    }

    const hasAuthCookie = Boolean(
      getCookie(c, ACCESS_COOKIE_NAME) ||
      getCookie(c, REFRESH_COOKIE_NAME) ||
      getCookie(c, SAVED_ACCOUNTS_COOKIE_NAME)
    );
    if (!hasAuthCookie) {
      await next();
      return;
    }

    const expectedOrigin = getRequestOrigin(c, config);
    const secFetchSite = c.req.header('sec-fetch-site')?.trim().toLowerCase();
    const originHeader = c.req.header('origin');
    const refererHeader = c.req.header('referer');
    const requestOrigin = parseOrigin(originHeader) ?? parseOrigin(refererHeader);

    if (secFetchSite) {
      if (secFetchSite === 'same-origin' || secFetchSite === 'none') {
        if (requestOrigin && !isAllowedOrigin(requestOrigin, expectedOrigin, config.CORS_ORIGINS)) {
          if (
            !config.TRUST_PROXY &&
            requestOrigin.startsWith('https://') &&
            expectedOrigin.startsWith('http://') &&
            requestOrigin.slice('https://'.length) === expectedOrigin.slice('http://'.length)
          ) {
            const now = Date.now();
            if (now - lastProxyMismatchWarnMs > 60_000) {
              lastProxyMismatchWarnMs = now;
              console.warn(
                `[csrf] Rejected same-origin HTTPS request (${requestOrigin}) against expected HTTP origin (${expectedOrigin}) because TRUST_PROXY is false. Set TRUST_PROXY=true (and PUBLIC_URL=${requestOrigin}) when running behind a TLS reverse proxy.`
              );
            }
          }
          return c.json({ error: 'Cross-site request rejected' }, 403);
        }
        await next();
        return;
      }

      // `cross-site` and `same-site` (e.g. sibling subdomain) are rejected unless
      // the explicit `Origin` header is allowlisted in `CORS_ORIGINS`.
      const explicitOrigin = parseOrigin(originHeader);
      if (explicitOrigin && config.CORS_ORIGINS.includes(explicitOrigin)) {
        await next();
        return;
      }

      return c.json({ error: 'Cross-site request rejected' }, 403);
    }

    if (requestOrigin && isAllowedOrigin(requestOrigin, expectedOrigin, config.CORS_ORIGINS)) {
      await next();
      return;
    }

    return c.json({ error: 'Cross-site request rejected' }, 403);
  });
}
