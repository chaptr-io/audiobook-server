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

  test('auto COOKIE_SECURE sets HSTS only on HTTPS or trusted proxy HTTPS', async () => {
    const appTrusted = new Hono();
    appTrusted.use(
      '*',
      createSecurityHeadersMiddleware({ COOKIE_SECURE: 'auto', TRUST_PROXY: true })
    );
    appTrusted.get('/health', (c) => c.json({ ok: true }));

    const plainHttp = await appTrusted.request('http://localhost:3000/health');
    expect(plainHttp.headers.get('Strict-Transport-Security')).toBeNull();

    const directHttps = await appTrusted.request('https://books.example.com/health');
    expect(directHttps.headers.get('Strict-Transport-Security')).toBe(
      'max-age=31536000; includeSubDomains'
    );

    // Single trusted proxy (1 hop) honors rightmost hop (defends against client-spoofed leftmost header)
    const proxiedHttps = await appTrusted.request('http://localhost:3000/health', {
      headers: { 'X-Forwarded-Proto': 'http, https' },
    });
    expect(proxiedHttps.headers.get('Strict-Transport-Security')).toBe(
      'max-age=31536000; includeSubDomains'
    );

    const spoofedLeftmost = await appTrusted.request('http://localhost:3000/health', {
      headers: { 'X-Forwarded-Proto': 'https, http' },
    });
    expect(spoofedLeftmost.headers.get('Strict-Transport-Security')).toBeNull();

    const appUntrusted = new Hono();
    appUntrusted.use(
      '*',
      createSecurityHeadersMiddleware({ COOKIE_SECURE: 'auto', TRUST_PROXY: false })
    );
    appUntrusted.get('/health', (c) => c.json({ ok: true }));

    const untrustedHeader = await appUntrusted.request('http://localhost:3000/health', {
      headers: { 'X-Forwarded-Proto': 'https' },
    });
    expect(untrustedHeader.headers.get('Strict-Transport-Security')).toBeNull();
  });
});
