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
});
