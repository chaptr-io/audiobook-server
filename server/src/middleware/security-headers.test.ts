import { describe, expect, test } from 'bun:test';
import { Hono } from 'hono';
import { createSecurityHeadersMiddleware, DEFAULT_CSP } from './security-headers';

describe('security-headers middleware', () => {
  test('sets standard security headers and CSP on normal routes', async () => {
    const app = new Hono();
    app.use('*', createSecurityHeadersMiddleware({ COOKIE_SECURE: false }));
    app.get('/health', (c) => c.json({ ok: true }));

    const res = await app.request('/health');
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('X-Frame-Options')).toBe('DENY');
    expect(res.headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    expect(res.headers.get('Permissions-Policy')).toBe('camera=(), microphone=(), geolocation=()');
    expect(res.headers.get('Content-Security-Policy')).toBe(DEFAULT_CSP);
    expect(res.headers.get('Strict-Transport-Security')).toBeNull();
  });

  test('sets Strict-Transport-Security when COOKIE_SECURE is true', async () => {
    const app = new Hono();
    app.use('*', createSecurityHeadersMiddleware({ COOKIE_SECURE: true }));
    app.get('/health', (c) => c.json({ ok: true }));

    const res = await app.request('/health');
    expect(res.headers.get('Strict-Transport-Security')).toBe(
      'max-age=31536000; includeSubDomains'
    );
  });

  test('skips strict CSP on /api/docs so Scalar assets load cleanly', async () => {
    const app = new Hono();
    app.use('*', createSecurityHeadersMiddleware({ COOKIE_SECURE: false }));
    app.get('/api/docs', (c) => c.html('<html></html>'));

    const res = await app.request('/api/docs');
    expect(res.headers.get('Content-Security-Policy')).toBeNull();
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
  });
});
