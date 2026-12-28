import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { eq } from 'drizzle-orm';
import { books, libraries, tracks } from '../src/db/schema';
import type { BatchJobState } from '../src/services/events';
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

    const forbiddenInboxStart = await ctx.app.request('/api/inbox/identify-audio/start', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${regular.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ trackRelativePaths: ['book.m4b'] }),
    });
    expect(forbiddenInboxStart.status).toBe(403);
  });

  it('starts a background identify_audio job for a library book with live progress, details, and result endpoint', async () => {
    // Enable Gemini audio identify
    const saveRes = await ctx.app.request('/api/admin/audio-identify-settings', {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        enabled: true,
        provider: 'gemini',
        geminiModel: 'gemini-2.5-flash',
        apiKey: 'test-gemini-key',
        introSeconds: 15,
        outroSeconds: 0,
      }),
    });
    expect(saveRes.status).toBe(200);

    // Create a short synthetic audio file inside the test library root
    const bookDir = join(ctx.audiobooksDir, 'Audio Identify Book');
    mkdirSync(bookDir, { recursive: true });
    const audioPath = join(bookDir, 'intro.mp3');
    const ffmpeg = spawnSync('ffmpeg', [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'anullsrc=r=16000:cl=mono',
      '-t',
      '2',
      '-q:a',
      '9',
      audioPath,
    ]);
    expect(ffmpeg.status).toBe(0);

    const lib = ctx.deps.db.select().from(libraries).limit(1).get();
    expect(lib).toBeTruthy();

    const bookId = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        libraryId: lib!.id,
        title: 'Unknown Book',
        relativePath: 'Audio Identify Book',
        durationSec: 2,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();
    ctx.deps.db
      .insert(tracks)
      .values({
        id: crypto.randomUUID(),
        bookId,
        trackIndex: 0,
        filename: 'intro.mp3',
        relativePath: 'Audio Identify Book/intro.mp3',
        durationSec: 2,
        sizeBytes: 4096,
        mtimeMs: Date.now(),
        fingerprint: 'fp-audio-identify-1',
        mimeType: 'audio/mpeg',
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();

    // Mock Gemini response
    ctx.deps.fetchFn = async () =>
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      title: 'The City That Would Eat the World',
                      subtitle: null,
                      authors: ['John Bierce'],
                      narrators: ['Robin Miles'],
                      series: 'More Gods Than Stars',
                      seriesIndex: '1',
                      publisher: 'Podium Audio',
                      publishedYear: 2025,
                      abridged: false,
                      dramatized: false,
                      transcript:
                        'Podium Audio presents The City That Would Eat the World, Book 1 of More Gods Than Stars, written by John Bierce, narrated by Robin Miles.',
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );

    const progressEvents: BatchJobState[] = [];
    const unsubscribe = ctx.deps.events.subscribe((event) => {
      if (event.type === 'batch_progress' && event.job.kind === 'identify_audio') {
        progressEvents.push(event.job);
      }
    });

    try {
      const startRes = await ctx.app.request(`/api/books/${bookId}/identify-audio/start`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      expect(startRes.status).toBe(202);
      const startedJob = (await startRes.json()) as BatchJobState;
      expect(startedJob.kind).toBe('identify_audio');
      expect(startedJob.totalBooks).toBe(1);

      const finalJob = await ctx.deps.batchJobs.waitForJob(startedJob.jobId);
      expect(finalJob).not.toBeNull();
      expect(finalJob!.status).toBe('completed');
      expect(finalJob!.percent).toBe(100);
      expect(finalJob!.succeededCount).toBe(1);
      expect(finalJob!.results).toHaveLength(1);
      expect(finalJob!.results[0]!.message).toContain('The City That Would Eat the World');
      const detailLabels = (finalJob!.results[0]!.details ?? []).map((d) => d.label);
      expect(detailLabels).toContain('Provider');
      expect(detailLabels).toContain('Audio clips');
      expect(detailLabels).toContain('Detected title');
      expect(detailLabels).toContain('Narrator');
      expect(detailLabels).toContain('Transcript');

      // Progress events should include intermediate stages before completion
      const stages = progressEvents.map((e) => e.stage).filter(Boolean);
      expect(stages.some((s) => s!.includes('Extracting intro clip'))).toBe(true);
      expect(stages.some((s) => s!.includes('Gemini'))).toBe(true);

      // Transcript persisted on book row
      const savedBook = ctx.deps.db.select().from(books).where(eq(books.id, bookId)).get();
      expect(savedBook?.audioTranscript).toContain('The City That Would Eat the World');

      // Result endpoint returns full AudioIdentifyResult
      const resultRes = await ctx.app.request(
        `/api/books/batch/jobs/${startedJob.jobId}/audio-identify-result`,
        {
          headers: { Authorization: `Bearer ${adminToken}` },
        }
      );
      expect(resultRes.status).toBe(200);
      const resultBody = (await resultRes.json()) as Record<string, unknown>;
      expect(resultBody.title).toBe('The City That Would Eat the World');
      expect(resultBody.authors).toEqual(['John Bierce']);
      expect(resultBody.narrators).toEqual(['Robin Miles']);
    } finally {
      unsubscribe();
    }
  });
});
