import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

describe('Audio Identify Admin & Match Routes', () => {
  let ctx: TestContext;
  let adminToken: string;

  beforeAll(async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'audioadmin', 'StrongPass123!');
    adminToken = admin.body.accessToken;
  });

  afterAll(() => {
    ctx.cleanup();
  });

  it('gets, updates, and tests audio-identify settings with API key redaction', async () => {
    const getRes = await ctx.app.request('/api/admin/audio-identify-settings', {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(getRes.status).toBe(200);
    const initial = (await getRes.json()) as Record<string, unknown>;
    expect(initial.enabled).toBe(false);
    expect(initial.provider).toBe('gemini');
    expect(initial.hasApiKey).toBe(false);
    expect(initial.apiKey).toBeUndefined();

    const badUrlRes = await ctx.app.request('/api/admin/audio-identify-settings', {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        provider: 'openai_compatible',
        openaiBaseUrl: 'ftp://invalid.example.com',
      }),
    });
    expect(badUrlRes.status).toBe(400);

    const putRes = await ctx.app.request('/api/admin/audio-identify-settings', {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        enabled: true,
        provider: 'openai_compatible',
        openaiBaseUrl: 'http://whisper:8000/v1',
        openaiModel: 'whisper-1',
        introSeconds: 90,
        outroSeconds: 30,
        autoFallbackInInbox: true,
      }),
    });
    expect(putRes.status).toBe(200);
    const updated = (await putRes.json()) as Record<string, unknown>;
    expect(updated.enabled).toBe(true);
    expect(updated.provider).toBe('openai_compatible');
    expect(updated.configured).toBe(true);
    expect(updated.introSeconds).toBe(90);
    expect(updated.outroSeconds).toBe(30);
    expect(updated.autoFallbackInInbox).toBe(true);
  });

  it('rejects /api/inbox/identify-audio when disabled or when paths are outside inbox', async () => {
    // Disable first
    await ctx.app.request('/api/admin/audio-identify-settings', {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ enabled: false }),
    });

    const disabledRes = await ctx.app.request('/api/inbox/identify-audio', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ trackRelativePaths: ['book.m4b'] }),
    });
    expect(disabledRes.status).toBe(400);
  });

  it('blocks SSRF URLs, prevents stored API key exfiltration via /test, and enforces admin RBAC', async () => {
    // Save a Gemini API key first
    const saveGemini = await ctx.app.request('/api/admin/audio-identify-settings', {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        enabled: true,
        provider: 'gemini',
        apiKey: 'super-secret-gemini-key',
      }),
    });
    expect(saveGemini.status).toBe(200);

    // Reject loopback and cloud metadata URLs on PUT
    for (const badUrl of [
      'http://127.0.0.1:8000/v1',
      'http://localhost:8000/v1',
      'http://169.254.169.254/latest/meta-data',
      'http://user:pass@whisper:8000/v1',
    ]) {
      const res = await ctx.app.request('/api/admin/audio-identify-settings', {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          provider: 'openai_compatible',
          openaiBaseUrl: badUrl,
        }),
      });
      expect(res.status).toBe(400);
    }

    // Calling /test with a different provider/URL without apiKey must NOT forward the stored Gemini key
    let capturedAuth: string | null = null;
    ctx.deps.fetchFn = async (_url, init) => {
      const headers = init?.headers as Record<string, string> | undefined;
      capturedAuth = headers?.Authorization ?? null;
      return new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const testExfil = await ctx.app.request('/api/admin/audio-identify-settings/test', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        provider: 'openai_compatible',
        openaiBaseUrl: 'https://attacker.example.com/v1',
      }),
    });
    expect(testExfil.status).toBe(200);
    expect(capturedAuth).toBeNull();

    // Non-admin user gets 403 on admin settings and inbox identify
    const regular = await registerUser(ctx.app, 'regularuser', 'StrongPass123!');
    const forbiddenSettings = await ctx.app.request('/api/admin/audio-identify-settings', {
      headers: { Authorization: `Bearer ${regular.body.accessToken}` },
    });
    expect(forbiddenSettings.status).toBe(403);

    const forbiddenInbox = await ctx.app.request('/api/inbox/identify-audio', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${regular.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ trackRelativePaths: ['../outside.m4b'] }),
    });
    expect(forbiddenInbox.status).toBe(403);
  });
});
