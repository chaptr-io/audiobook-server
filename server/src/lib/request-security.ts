import type { Context } from 'hono';

export type CookieSecureMode = 'auto' | boolean;

/**
 * Determines whether the incoming request arrived over HTTPS.
 *
 * - `COOKIE_SECURE === true` always returns `true`.
 * - `COOKIE_SECURE === false` always returns `false`.
 * - `COOKIE_SECURE === 'auto'` returns `true` when the request URL uses `https://`
 *   or when `TRUST_PROXY` is enabled and the first `X-Forwarded-Proto` value is `https`.
 */
export function isRequestSecure(
  c: Context,
  config: { COOKIE_SECURE: CookieSecureMode; TRUST_PROXY?: boolean }
): boolean {
  if (config.COOKIE_SECURE === true) return true;
  if (config.COOKIE_SECURE === false) return false;

  if (c.req.url.toLowerCase().startsWith('https://')) {
    return true;
  }

  if (config.TRUST_PROXY) {
    const forwardedProto = c.req.header('x-forwarded-proto');
    if (forwardedProto) {
      const firstProto = forwardedProto.split(',')[0]?.trim().toLowerCase();
      if (firstProto === 'https') {
        return true;
      }
    }
  }

  return false;
}

/**
 * Resolves the external origin (`scheme://host`) of a request, honoring
 * `X-Forwarded-Proto` and `X-Forwarded-Host` when `TRUST_PROXY` is enabled.
 */
export function getRequestOrigin(
  c: Context,
  config: { COOKIE_SECURE: CookieSecureMode; TRUST_PROXY?: boolean }
): string {
  const parsed = new URL(c.req.url);
  let proto = parsed.protocol.replace(/:$/, '');
  let host = c.req.header('host')?.trim() || parsed.host;

  if (config.TRUST_PROXY) {
    const forwardedProto = c.req.header('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
    if (forwardedProto === 'https' || forwardedProto === 'http') {
      proto = forwardedProto;
    }
    const forwardedHost = c.req.header('x-forwarded-host')?.split(',')[0]?.trim();
    if (forwardedHost) {
      host = forwardedHost;
    }
  } else if (config.COOKIE_SECURE === true) {
    proto = 'https';
  }

  return `${proto}://${host}`;
}
