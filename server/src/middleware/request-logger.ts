import type { MiddlewareHandler } from 'hono';
import { getClientIp } from '../lib/rate-limit';
import { emitStructuredHttpLog } from '../services/server-logs';
import type { AppDependencies } from '../types';

const ABS_PUBLIC_SESSION_PATH_RE = /^(\/abs\/public\/session\/)[^/]+(\/.*)?$/i;

/**
 * Strips query strings (preventing OAuth code/state/token query leaks) and masks
 * unauthenticated bearer-equivalent ABS public playback session UUIDs in log paths.
 */
export function sanitizeRequestLogPath(path: string): string {
  const withoutQuery = path.split('?')[0] ?? path;
  return withoutQuery.replace(ABS_PUBLIC_SESSION_PATH_RE, '$1[REDACTED]$2');
}

/**
 * Single-line structured HTTP request logger:
 * - Skips `GET /api/admin/logs` always (avoids log-viewer self-noise).
 * - Skips healthy `GET /health` responses (status < 400) so Docker's 30s healthcheck
 *   does not evict the 2,000-entry Admin ServerLogBuffer every ~8 hours.
 * - Never logs raw query strings (e.g., OIDC `?code=&state=`) or ABS public session IDs.
 * - Emits true JSON fields (`method`, `path`, `status`, `durationMs`, `ip`) when `LOG_FORMAT=json`.
 */
export function createRequestLoggerMiddleware(deps: AppDependencies): MiddlewareHandler {
  return async (c, next) => {
    const method = c.req.method.toUpperCase();
    const rawPath = c.req.path;
    if (method === 'GET' && rawPath === '/api/admin/logs') {
      return next();
    }

    const startedAt = performance.now();
    await next();
    const status = c.res.status;

    if (method === 'GET' && rawPath === '/health' && status < 400) {
      return;
    }

    const durationMs = Math.max(0, Math.round(performance.now() - startedAt));
    const safePath = sanitizeRequestLogPath(rawPath);
    const ip = getClientIp(c, deps.config.trustProxyPolicy ?? deps.config.TRUST_PROXY);

    emitStructuredHttpLog({
      method,
      path: safePath,
      status,
      durationMs,
      ip,
      format: deps.config.LOG_FORMAT,
    });
  };
}
