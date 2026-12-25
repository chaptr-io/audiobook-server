import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import { join } from 'node:path';
import { OpenAPIHono } from '@hono/zod-openapi';
import { eq } from 'drizzle-orm';
import { sessions } from '../src/db/schema';
import type { AndroidApkInfo } from '../src/lib/android-apk';
import { createEventRoutes } from '../src/routes/events';
import {
  type BatchJobState,
  type EmbedJobState,
  MAX_LIVE_BATCH_RESULTS,
  type PlayerPreferencesPayload,
} from '../src/services/events';
import { createMp3Fixture } from './helpers/fixtures';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

async function readSseChunk(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  timeoutMs = 2000
): Promise<string> {
  const timer = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error('SSE read timed out')), timeoutMs)
  );
  const res = await Promise.race([reader.read(), timer]);
  return res.value ? new TextDecoder().decode(res.value) : '';
}

interface ParsedSseEvent {
  event: string;
  data: unknown;
}

// Prefer collectSseEventsUntil over asserting on a single readSseChunk, since admin streams
// also emit `event: activity_logged` frames.
async function collectSseEventsUntil(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  predicate: (events: ParsedSseEvent[]) => boolean,
  timeoutMs = 5000
): Promise<ParsedSseEvent[]> {
  const events: ParsedSseEvent[] = [];
  let buffer = '';
  const deadline = Date.now() + timeoutMs;

  while (!predicate(events)) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      throw new Error(
        `Timed out waiting for SSE events. Collected: ${events.map((e) => e.event).join(', ')}`
      );
    }
    const chunk = await readSseChunk(reader, remaining);
    if (!chunk) break;
    buffer += chunk;

    const frames = buffer.split('\n\n');
    buffer = frames.pop() ?? '';
    for (const frame of frames) {
      let eventName = 'message';
      const dataLines: string[] = [];
      for (const line of frame.split('\n')) {
        if (line.startsWith('event:')) {
          eventName = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          dataLines.push(line.slice(5).trim());
        }
      }
      if (dataLines.length > 0) {
        events.push({
          event: eventName,
          data: JSON.parse(dataLines.join('\n')),
        });
      }
    }
  }

  return events;
}

describe('Server-Sent Events (GET /api/events)', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('rejects unauthenticated connections with 401', async () => {
    ctx = createTestContext();
    const res = await ctx.app.request('/api/events');
    expect(res.status).toBe(401);
  });

  it('streams connected, user-scoped progress, and library_updated events without leaking across users', async () => {
    ctx = createTestContext();
    const alice = await registerUser(ctx.app, 'alice', 'password1234', 'Desktop');
    const bob = await registerUser(ctx.app, 'bob', 'password1234', 'Bob Phone');

    await createMp3Fixture(join(ctx.audiobooksDir, 'LiveBook.mp3'), {
      durationSec: 2.0,
      title: 'Live Book',
      artist: 'Live Author',
    });

    await ctx.app.request('/api/admin/scan', {
      method: 'POST',
      headers: { Authorization: `Bearer ${alice.body.accessToken}` },
    });

    const booksJson = (await (
      await ctx.app.request('/api/books', {
        headers: { Authorization: `Bearer ${alice.body.accessToken}` },
      })
    ).json()) as { items: Array<{ id: string }> };
    const bookId = booksJson.items[0]!.id;

    // Open SSE stream for Alice via cookie auth
    const abortCtrl = new AbortController();
    const sseRes = await ctx.app.request('/api/events', {
      headers: { Cookie: alice.cookieHeader },
      signal: abortCtrl.signal,
    });
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get('content-type')).toContain('text/event-stream');
    expect(sseRes.headers.get('x-accel-buffering')).toBe('no');

    const reader = sseRes.body!.getReader();

    try {
      // 1. Initial connected event
      const chunk1 = await readSseChunk(reader);
      expect(chunk1).toContain('event: connected');
      expect(chunk1).toContain(alice.body.sessionId);

      // 2. Bob updates his own progress -> Alice should NOT receive Bob's progress event
      await ctx.app.request(`/api/books/${bookId}/progress`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${bob.body.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ positionSec: 99 }),
      });

      // 3. Alice updates progress from another device (or same user) -> Alice receives progress event
      await ctx.app.request(`/api/books/${bookId}/progress`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${alice.body.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ positionSec: 42.5 }),
      });

      const progressEvents = await collectSseEventsUntil(reader, (events) =>
        events.some((e) => e.event === 'progress')
      );
      const progressEvent = progressEvents.find((e) => e.event === 'progress');
      expect(progressEvent).toBeDefined();
      expect(JSON.stringify(progressEvent?.data)).toContain('"positionSec":42.5');
      expect(JSON.stringify(progressEvents)).not.toContain('"positionSec":99');

      // 4. Admin edits book metadata -> library_updated broadcast received
      await ctx.app.request(`/api/books/${bookId}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${alice.body.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ title: 'Live Book Renamed', writeSidecar: false }),
      });

      const libraryEvents = await collectSseEventsUntil(reader, (events) =>
        events.some((e) => e.event === 'library_updated')
      );
      const libraryEvent = libraryEvents.find((e) => e.event === 'library_updated');
      expect(libraryEvent).toBeDefined();
      expect(JSON.stringify(libraryEvent?.data)).toContain('"reason":"book_updated"');
    } finally {
      abortCtrl.abort();
      await reader.cancel();
    }
  });

  it('streams incremental scan_books and scan_progress events during an async scan', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'alice', 'password1234', 'Admin Desktop');
    const regular = await registerUser(ctx.app, 'bob', 'password1234', 'Bob Browser');

    await createMp3Fixture(join(ctx.audiobooksDir, 'BookOne.mp3'), {
      durationSec: 1.2,
      title: 'Book One',
      artist: 'Author One',
    });
    await createMp3Fixture(join(ctx.audiobooksDir, 'BookTwo.mp3'), {
      durationSec: 1.5,
      title: 'Book Two',
      artist: 'Author Two',
    });

    const libsRes = await ctx.app.request('/api/libraries', {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    const libsJson = (await libsRes.json()) as { items: Array<{ id: string }> };
    const libraryId = libsJson.items[0]!.id;

    // Open SSE streams for both admin and non-admin user
    const adminAbort = new AbortController();
    const userAbort = new AbortController();
    const [adminSseRes, userSseRes] = await Promise.all([
      ctx.app.request('/api/events', {
        headers: { Authorization: `Bearer ${admin.body.accessToken}` },
        signal: adminAbort.signal,
      }),
      ctx.app.request('/api/events', {
        headers: { Authorization: `Bearer ${regular.body.accessToken}` },
        signal: userAbort.signal,
      }),
    ]);

    const adminReader = adminSseRes.body!.getReader();
    const userReader = userSseRes.body!.getReader();

    try {
      // Consume initial connected frames
      const adminConnected = await readSseChunk(adminReader);
      const userConnected = await readSseChunk(userReader);
      expect(adminConnected).toContain('event: connected');
      expect(userConnected).toContain('event: connected');

      // Trigger async scan on the library -> returns 202 immediately with running ScanRun
      const scanRes = await ctx.app.request(`/api/libraries/${libraryId}/scan?async=true`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${admin.body.accessToken}` },
      });
      expect(scanRes.status).toBe(202);
      const startedRun = (await scanRes.json()) as {
        id: string;
        status: string;
        libraryId: string;
      };
      expect(startedRun.status).toBe('running');
      expect(startedRun.libraryId).toBe(libraryId);

      // Collect events until library_updated(scan) arrives
      const [adminEvents, userEvents] = await Promise.all([
        collectSseEventsUntil(adminReader, (evs) =>
          evs.some(
            (e) =>
              e.event === 'library_updated' && (e.data as { reason?: string }).reason === 'scan'
          )
        ),
        collectSseEventsUntil(userReader, (evs) =>
          evs.some(
            (e) =>
              e.event === 'library_updated' && (e.data as { reason?: string }).reason === 'scan'
          )
        ),
      ]);

      // Admin receives scan_progress, scan_books, scan_status, and final library_updated
      const adminBookBatches = adminEvents.filter((e) => e.event === 'scan_books');
      expect(adminBookBatches.length).toBeGreaterThanOrEqual(1);

      const streamedBooks = adminBookBatches.flatMap(
        (e) =>
          (
            e.data as {
              runId: string;
              libraryId: string;
              books: Array<{ id: string; title: string; progress: unknown }>;
              booksAddedDelta: number;
            }
          ).books
      );
      expect(streamedBooks.map((b) => b.title).sort()).toEqual(['Book One', 'Book Two']);
      expect(streamedBooks.every((b) => b.progress === null)).toBe(true);

      // First scan_books batch must arrive before the completed scan_progress and final library_updated
      const firstBooksIdx = adminEvents.findIndex((e) => e.event === 'scan_books');
      const completedIdx = adminEvents.findIndex(
        (e) => e.event === 'scan_progress' && (e.data as { phase?: string }).phase === 'completed'
      );
      const finalLibIdx = adminEvents.findIndex(
        (e) => e.event === 'library_updated' && (e.data as { reason?: string }).reason === 'scan'
      );
      expect(firstBooksIdx).toBeGreaterThanOrEqual(0);
      expect(completedIdx).toBeGreaterThan(firstBooksIdx);
      expect(finalLibIdx).toBeGreaterThan(firstBooksIdx);

      // Admin receives scan_status; regular user receives scan_books & scan_progress, NOT scan_status
      expect(adminEvents.some((e) => e.event === 'scan_status')).toBe(true);
      expect(userEvents.some((e) => e.event === 'scan_books')).toBe(true);
      expect(userEvents.some((e) => e.event === 'scan_progress')).toBe(true);
      expect(userEvents.some((e) => e.event === 'scan_status')).toBe(false);

      // Intermediate scan_progress events omit changedBooks; terminal completed event includes them
      const adminScanProgressEvents = adminEvents
        .filter((e) => e.event === 'scan_progress')
        .map(
          (e) =>
            e.data as {
              phase: string;
              changedBooks?: Array<{ title: string; action: string; reasons: string[] }>;
              changedBooksTruncated?: boolean;
            }
        );
      const intermediateProgress = adminScanProgressEvents.filter(
        (p) => p.phase === 'discovering' || p.phase === 'scanning' || p.phase === 'finalizing'
      );
      expect(intermediateProgress.every((p) => p.changedBooks === undefined)).toBe(true);

      const completedProgress = adminScanProgressEvents.find((p) => p.phase === 'completed')!;
      expect(completedProgress.changedBooksTruncated).toBe(false);
      expect(
        completedProgress.changedBooks?.map((b) => ({ title: b.title, action: b.action }))
      ).toEqual([
        { title: 'Book One', action: 'added' },
        { title: 'Book Two', action: 'added' },
      ]);
    } finally {
      adminAbort.abort();
      userAbort.abort();
      await adminReader.cancel();
      await userReader.cancel();
    }
  });

  it('hydrates active embed jobs on SSE connect for admins only', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'alice', 'password1234', 'Admin Desktop');
    const regular = await registerUser(ctx.app, 'bob', 'password1234', 'Bob Browser');

    const activeJob: EmbedJobState = {
      jobId: '11111111-1111-4111-8111-111111111111',
      bookId: '22222222-2222-4222-8222-222222222222',
      bookTitle: 'Ceaseless Horizons Book 2',
      batchJobId: null,
      status: 'running',
      stage: 'preparing',
      currentTrack: 1,
      totalTracks: 1,
      trackFilename: 'Ceaseless Horizons Book 2.m4b',
      percent: 20,
      transferBytesPerSec: null,
      transferredBytes: null,
      totalBytes: null,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      error: null,
    };

    const activeSpy = spyOn(ctx.deps.embedder, 'getActiveJobs').mockReturnValue([activeJob]);

    const adminAbort = new AbortController();
    const userAbort = new AbortController();
    const [adminSseRes, userSseRes] = await Promise.all([
      ctx.app.request('/api/events', {
        headers: { Authorization: `Bearer ${admin.body.accessToken}` },
        signal: adminAbort.signal,
      }),
      ctx.app.request('/api/events', {
        headers: { Authorization: `Bearer ${regular.body.accessToken}` },
        signal: userAbort.signal,
      }),
    ]);

    const adminReader = adminSseRes.body!.getReader();
    const userReader = userSseRes.body!.getReader();

    try {
      const adminEvents = await collectSseEventsUntil(adminReader, (evs) =>
        evs.some((e) => e.event === 'embed_progress')
      );
      const hydrated = adminEvents.find((e) => e.event === 'embed_progress')?.data as EmbedJobState;
      expect(hydrated.jobId).toBe(activeJob.jobId);
      expect(hydrated.bookTitle).toBe('Ceaseless Horizons Book 2');
      expect(hydrated.batchJobId).toBeNull();
      expect(hydrated.percent).toBe(20);

      // Emit a library_updated sentinel so we can verify non-admin did NOT receive embed_progress beforehand
      const userFirst = await collectSseEventsUntil(userReader, (evs) =>
        evs.some((e) => e.event === 'connected')
      );
      ctx.deps.events.emitLibraryUpdated('book_updated');
      const userLater = await collectSseEventsUntil(userReader, (evs) =>
        evs.some((e) => e.event === 'library_updated')
      );
      const allUserEvents = [...userFirst, ...userLater];
      expect(allUserEvents.some((e) => e.event === 'embed_progress')).toBe(false);
    } finally {
      activeSpy.mockRestore();
      adminAbort.abort();
      userAbort.abort();
      await adminReader.cancel();
      await userReader.cancel();
    }
  });

  it('streams android_apk_updated events in both dev/test and production', async () => {
    ctx = createTestContext();
    const alice = await registerUser(ctx.app, 'alice', 'password1234', 'Desktop');

    const devAbort = new AbortController();
    const devRes = await ctx.app.request('/api/events', {
      headers: { Authorization: `Bearer ${alice.body.accessToken}` },
      signal: devAbort.signal,
    });
    const devReader = devRes.body!.getReader();

    try {
      await collectSseEventsUntil(devReader, (evs) => evs.some((e) => e.event === 'connected'));

      const apkInfo: AndroidApkInfo = {
        available: true,
        filename: 'app-release.apk',
        version: '1.28',
        sizeBytes: 12345,
        updatedAt: '2026-11-27T15:00:00.000Z',
      };
      ctx.deps.events.emitAndroidApkUpdated(apkInfo);

      const devEvents = await collectSseEventsUntil(devReader, (evs) =>
        evs.some((e) => e.event === 'android_apk_updated')
      );
      const pushed = devEvents.find((e) => e.event === 'android_apk_updated')
        ?.data as AndroidApkInfo;
      expect(pushed).toEqual(apkInfo);
    } finally {
      devAbort.abort();
      await devReader.cancel();
    }

    ctx.cleanup();
    ctx = createTestContext({ NODE_ENV: 'production' });
    const prodUser = await registerUser(ctx.app, 'alice', 'password1234', 'Desktop');

    const prodAbort = new AbortController();
    const prodRes = await ctx.app.request('/api/events', {
      headers: { Authorization: `Bearer ${prodUser.body.accessToken}` },
      signal: prodAbort.signal,
    });
    const prodReader = prodRes.body!.getReader();

    try {
      await collectSseEventsUntil(prodReader, (evs) => evs.some((e) => e.event === 'connected'));

      const prodApkInfo: AndroidApkInfo = {
        available: true,
        filename: 'app-release.apk',
        version: '1.29',
        sizeBytes: 999,
        updatedAt: '2026-11-27T15:05:00.000Z',
      };
      ctx.deps.events.emitAndroidApkUpdated(prodApkInfo);

      const prodEvents = await collectSseEventsUntil(prodReader, (evs) =>
        evs.some((e) => e.event === 'android_apk_updated')
      );
      const pushedProd = prodEvents.find((e) => e.event === 'android_apk_updated')
        ?.data as AndroidApkInfo;
      expect(pushedProd).toEqual(prodApkInfo);
    } finally {
      prodAbort.abort();
      await prodReader.cancel();
    }
  });

  it('emits named ping heartbeats on idle streams', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'alice', 'password1234', 'Admin Desktop');

    const fastEventsApp = new OpenAPIHono();
    fastEventsApp.route('/api', createEventRoutes(ctx.deps, { heartbeatMs: 40 }));

    const abortCtrl = new AbortController();
    const res = await fastEventsApp.request('/api/events', {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
      signal: abortCtrl.signal,
    });
    expect(res.status).toBe(200);
    const reader = res.body!.getReader();

    try {
      const events = await collectSseEventsUntil(
        reader,
        (evs) => evs.some((e) => e.event === 'ping'),
        2000
      );
      expect(events.some((e) => e.event === 'connected')).toBe(true);
      expect(events.some((e) => e.event === 'ping')).toBe(true);
    } finally {
      abortCtrl.abort();
      await reader.cancel();
    }
  });

  it('closes open SSE streams on shutdown and rejects new connections with 503', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'alice', 'password1234', 'Admin Desktop');

    const res = await ctx.app.request('/api/events', {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(res.status).toBe(200);
    const reader = res.body!.getReader();

    try {
      const chunk1 = await readSseChunk(reader);
      expect(chunk1).toContain('event: connected');

      ctx.deps.events.emitShutdown();

      const endResult = await Promise.race([
        reader.read(),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('SSE stream did not close on shutdown')), 1000)
        ),
      ]);
      expect(endResult.done).toBe(true);

      ctx.deps.isShuttingDown = () => true;
      const rejected = await ctx.app.request('/api/events', {
        headers: { Authorization: `Bearer ${admin.body.accessToken}` },
      });
      expect(rejected.status).toBe(503);
      expect(rejected.headers.get('retry-after')).toBe('2');
    } finally {
      await reader.cancel();
    }
  });

  it('caps hydrated active batch job results to MAX_LIVE_BATCH_RESULTS on SSE connect', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'alice', 'password1234', 'Admin Desktop');

    const totalResults = MAX_LIVE_BATCH_RESULTS + 40;
    const allResults = Array.from({ length: totalResults }, (_, i) => ({
      bookId: `book-${i + 1}`,
      title: `Book ${i + 1}`,
      status: 'succeeded' as const,
      message: 'Updated',
    }));

    const activeBatch: BatchJobState = {
      jobId: 'batch-hydrate-cap-1',
      kind: 'refresh_ratings',
      status: 'running',
      totalBooks: 200,
      completedBooks: totalResults,
      succeededCount: totalResults,
      skippedCount: 0,
      failedCount: 0,
      currentBookId: `book-${totalResults + 1}`,
      currentBookTitle: `Book ${totalResults + 1}`,
      percent: Math.round((totalResults / 200) * 100),
      startedAt: new Date().toISOString(),
      finishedAt: null,
      results: allResults,
      error: null,
    };

    const activeSpy = spyOn(ctx.deps.batchJobs, 'getActiveJobs').mockImplementation((opts) => {
      const maxResults = opts?.maxResults;
      return [
        {
          ...activeBatch,
          results:
            maxResults !== undefined && activeBatch.results.length > maxResults
              ? activeBatch.results.slice(-maxResults)
              : activeBatch.results,
        },
      ];
    });

    const abortCtrl = new AbortController();
    const res = await ctx.app.request('/api/events', {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
      signal: abortCtrl.signal,
    });
    expect(res.status).toBe(200);
    const reader = res.body!.getReader();

    try {
      const events = await collectSseEventsUntil(reader, (evs) =>
        evs.some((e) => e.event === 'batch_progress')
      );
      const hydrated = events.find((e) => e.event === 'batch_progress')?.data as BatchJobState;
      expect(activeSpy).toHaveBeenCalledWith({ maxResults: MAX_LIVE_BATCH_RESULTS });
      expect(hydrated.jobId).toBe(activeBatch.jobId);
      expect(hydrated.completedBooks).toBe(totalResults);
      expect(hydrated.results).toHaveLength(MAX_LIVE_BATCH_RESULTS);
      expect(hydrated.results[0]?.bookId).toBe(`book-${totalResults - MAX_LIVE_BATCH_RESULTS + 1}`);
      expect(hydrated.results[MAX_LIVE_BATCH_RESULTS - 1]?.bookId).toBe(`book-${totalResults}`);
    } finally {
      activeSpy.mockRestore();
      abortCtrl.abort();
      await reader.cancel();
    }
  });

  it('closes active SSE streams immediately when the session is logged out or revoked', async () => {
    ctx = createTestContext();
    const user = await registerUser(ctx.app, 'sseuser', 'StrongPass123!');
    const abortCtrl = new AbortController();

    const res = await ctx.app.request('/api/events', {
      headers: { Authorization: `Bearer ${user.body.accessToken}` },
      signal: abortCtrl.signal,
    });
    expect(res.status).toBe(200);
    const reader = res.body!.getReader();

    try {
      const firstChunk = await readSseChunk(reader);
      expect(firstChunk).toContain('event: connected');

      // Logout revokes the session and emits session_revoked -> stream must close
      const logoutRes = await ctx.app.request('/api/auth/logout', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${user.body.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ refreshToken: user.body.refreshToken }),
      });
      expect(logoutRes.status).toBe(200);

      const nextRead = await Promise.race([
        reader.read(),
        new Promise<{ done: boolean; value: undefined }>((resolve) =>
          setTimeout(() => resolve({ done: false, value: undefined }), 1500)
        ),
      ]);
      expect(nextRead.done).toBe(true);
    } finally {
      abortCtrl.abort();
      await reader.cancel().catch(() => {});
    }
  });

  it('enforces MAX_SSE_CONNECTIONS_PER_USER (20 concurrent streams -> 21st returns 429) and frees slots on close', async () => {
    ctx = createTestContext();
    const alice = await registerUser(ctx.app, 'alice', 'StrongPass123!');
    const bob = await registerUser(ctx.app, 'bob', 'StrongPass123!');

    const openStreams: Array<{
      abort: AbortController;
      reader: ReadableStreamDefaultReader<Uint8Array>;
    }> = [];

    try {
      for (let i = 0; i < 20; i++) {
        const abort = new AbortController();
        const res = await ctx.app.request('/api/events', {
          headers: { Authorization: `Bearer ${alice.body.accessToken}` },
          signal: abort.signal,
        });
        expect(res.status).toBe(200);
        const reader = res.body!.getReader();
        openStreams.push({ abort, reader });
        const connectedChunk = await readSseChunk(reader);
        expect(connectedChunk).toContain('event: connected');
      }

      // 21st concurrent connection for Alice must be rejected with 429
      const rejectedRes = await ctx.app.request('/api/events', {
        headers: { Authorization: `Bearer ${alice.body.accessToken}` },
      });
      expect(rejectedRes.status).toBe(429);
      const rejectedBody = (await rejectedRes.json()) as { error: string };
      expect(rejectedBody.error).toMatch(/too many concurrent event streams/i);

      // Cap is per-user: Bob can still connect cleanly
      const bobAbort = new AbortController();
      const bobRes = await ctx.app.request('/api/events', {
        headers: { Authorization: `Bearer ${bob.body.accessToken}` },
        signal: bobAbort.signal,
      });
      expect(bobRes.status).toBe(200);
      const bobReader = bobRes.body!.getReader();
      openStreams.push({ abort: bobAbort, reader: bobReader });
      expect(await readSseChunk(bobReader)).toContain('event: connected');

      // Closing one of Alice's streams releases a slot so Alice can reconnect
      const freed = openStreams.shift()!;
      freed.abort.abort();
      await freed.reader.cancel().catch(() => {});
      await new Promise((r) => setTimeout(r, 25));

      const retryAbort = new AbortController();
      const retryRes = await ctx.app.request('/api/events', {
        headers: { Authorization: `Bearer ${alice.body.accessToken}` },
        signal: retryAbort.signal,
      });
      expect(retryRes.status).toBe(200);
      const retryReader = retryRes.body!.getReader();
      openStreams.push({ abort: retryAbort, reader: retryReader });
      expect(await readSseChunk(retryReader)).toContain('event: connected');
    } finally {
      for (const s of openStreams) {
        s.abort.abort();
        await s.reader.cancel().catch(() => {});
      }
    }
  });

  it('closes idle SSE streams on heartbeat when sessions.expiresAt <= now or revokedAt is set directly in DB', async () => {
    ctx = createTestContext();
    const userA = await registerUser(ctx.app, 'expired_user', 'StrongPass123!');
    const userB = await registerUser(ctx.app, 'revoked_user', 'StrongPass123!');

    const fastEventsApp = new OpenAPIHono();
    fastEventsApp.route('/api', createEventRoutes(ctx.deps, { heartbeatMs: 30 }));

    const waitForStreamEof = async (
      reader: ReadableStreamDefaultReader<Uint8Array>,
      timeoutMs = 1500
    ): Promise<boolean> => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const remaining = Math.max(1, deadline - Date.now());
        const res = await Promise.race([
          reader.read(),
          new Promise<{ done: false; value: undefined }>((resolve) =>
            setTimeout(() => resolve({ done: false, value: undefined }), remaining)
          ),
        ]);
        if (res.done) return true;
        if (res.value === undefined) return false;
      }
      return false;
    };

    const abortA = new AbortController();
    const abortB = new AbortController();
    const [resA, resB] = await Promise.all([
      fastEventsApp.request('/api/events', {
        headers: { Authorization: `Bearer ${userA.body.accessToken}` },
        signal: abortA.signal,
      }),
      fastEventsApp.request('/api/events', {
        headers: { Authorization: `Bearer ${userB.body.accessToken}` },
        signal: abortB.signal,
      }),
    ]);
    expect(resA.status).toBe(200);
    expect(resB.status).toBe(200);
    const readerA = resA.body!.getReader();
    const readerB = resB.body!.getReader();

    try {
      // Ensure both streams are live and emitting heartbeats
      await collectSseEventsUntil(readerA, (evs) => evs.some((e) => e.event === 'ping'), 1500);
      await collectSseEventsUntil(readerB, (evs) => evs.some((e) => e.event === 'connected'), 1500);

      // Mutate DB directly without emitting session_revoked:
      // Case 1: expiresAt <= now
      ctx.deps.db
        .update(sessions)
        .set({ expiresAt: '2000-01-01T00:00:00.000Z' })
        .where(eq(sessions.id, userA.body.sessionId))
        .run();

      // Case 2: revokedAt set directly
      ctx.deps.db
        .update(sessions)
        .set({ revokedAt: new Date().toISOString() })
        .where(eq(sessions.id, userB.body.sessionId))
        .run();

      const [closedA, closedB] = await Promise.all([
        waitForStreamEof(readerA, 1500),
        waitForStreamEof(readerB, 1500),
      ]);
      expect(closedA).toBe(true);
      expect(closedB).toBe(true);
    } finally {
      abortA.abort();
      abortB.abort();
      await readerA.cancel().catch(() => {});
      await readerB.cancel().catch(() => {});
    }
  });

  it('closes the target user SSE stream after emitting user_updated with isActive: false while keeping other streams open', async () => {
    ctx = createTestContext();
    const alice = await registerUser(ctx.app, 'alice', 'StrongPass123!');
    const bob = await registerUser(ctx.app, 'bob', 'StrongPass123!');

    const aliceAbort = new AbortController();
    const bobAbort = new AbortController();
    const [aliceRes, bobRes] = await Promise.all([
      ctx.app.request('/api/events', {
        headers: { Authorization: `Bearer ${alice.body.accessToken}` },
        signal: aliceAbort.signal,
      }),
      ctx.app.request('/api/events', {
        headers: { Authorization: `Bearer ${bob.body.accessToken}` },
        signal: bobAbort.signal,
      }),
    ]);

    const aliceReader = aliceRes.body!.getReader();
    const bobReader = bobRes.body!.getReader();

    try {
      await collectSseEventsUntil(aliceReader, (evs) => evs.some((e) => e.event === 'connected'));
      await collectSseEventsUntil(bobReader, (evs) => evs.some((e) => e.event === 'connected'));

      // Active user_updated delivers event without closing Alice's stream
      ctx.deps.events.emitUserUpdated(alice.body.user.id, true);
      const aliceActiveEvs = await collectSseEventsUntil(aliceReader, (evs) =>
        evs.some((e) => e.event === 'user_updated')
      );
      expect(aliceActiveEvs.find((e) => e.event === 'user_updated')?.data).toEqual({
        isActive: true,
      });

      // Deactivating Bob emits user_updated(isActive: false) then closes Bob's stream
      ctx.deps.events.emitUserUpdated(bob.body.user.id, false);
      const bobEvents = await collectSseEventsUntil(bobReader, (evs) =>
        evs.some((e) => e.event === 'user_updated')
      );
      expect(bobEvents.find((e) => e.event === 'user_updated')?.data).toEqual({
        isActive: false,
      });

      const bobNext = await Promise.race([
        bobReader.read(),
        new Promise<{ done: boolean; value: undefined }>((resolve) =>
          setTimeout(() => resolve({ done: false, value: undefined }), 1500)
        ),
      ]);
      expect(bobNext.done).toBe(true);

      // Alice's stream must remain open and receive subsequent broadcasts
      ctx.deps.events.emitLibraryUpdated('book_updated');
      const aliceAfter = await collectSseEventsUntil(aliceReader, (evs) =>
        evs.some((e) => e.event === 'library_updated')
      );
      expect(aliceAfter.some((e) => e.event === 'library_updated')).toBe(true);
      expect(
        aliceAfter.some(
          (e) => e.event === 'user_updated' && (e.data as { isActive: boolean }).isActive === false
        )
      ).toBe(false);
    } finally {
      aliceAbort.abort();
      bobAbort.abort();
      await aliceReader.cancel().catch(() => {});
      await bobReader.cancel().catch(() => {});
    }
  });

  it('delivers bookmarks_updated, preferences_updated, batch_jobs_dismissed, activity_logged, and scheduled_task_updated with proper scoping', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'alice', 'StrongPass123!');
    const regular = await registerUser(ctx.app, 'bob', 'StrongPass123!');

    const adminAbort = new AbortController();
    const userAbort = new AbortController();
    const [adminRes, userRes] = await Promise.all([
      ctx.app.request('/api/events', {
        headers: { Authorization: `Bearer ${admin.body.accessToken}` },
        signal: adminAbort.signal,
      }),
      ctx.app.request('/api/events', {
        headers: { Authorization: `Bearer ${regular.body.accessToken}` },
        signal: userAbort.signal,
      }),
    ]);

    const adminReader = adminRes.body!.getReader();
    const userReader = userRes.body!.getReader();

    try {
      await collectSseEventsUntil(adminReader, (evs) => evs.some((e) => e.event === 'connected'));
      await collectSseEventsUntil(userReader, (evs) => evs.some((e) => e.event === 'connected'));

      const prefsPayload: PlayerPreferencesPayload = {
        useChapterTrack: true,
        showChapterSkipButtons: true,
        rewindSec: 15,
        forwardSec: 30,
        smartRewindEnabled: true,
        smartRewindMaxSec: 10,
        shakeToResetSleepTimer: false,
        shakeToResetIntensity: 5,
        pageTransitionMs: 200,
        theme: 'warm-stone',
        updatedAt: '2026-03-10T12:00:00.000Z',
      };

      // User-scoped events targeted at Bob (regular user)
      ctx.deps.events.emitBookmarksUpdated(regular.body.user.id, 'bob-sess-1', 'book-bm-1');
      ctx.deps.events.emitPreferencesUpdated(regular.body.user.id, 'bob-sess-1', prefsPayload);
      ctx.deps.events.emitBatchJobsDismissed(regular.body.user.id, 'bob-sess-1', [
        'job-a',
        'job-b',
      ]);

      // Admin-only events
      ctx.deps.events.emitActivityLogged();
      ctx.deps.events.emitScheduledTaskUpdated('nightly-backup');

      // Broadcast sentinel so both readers drain everything emitted above
      ctx.deps.events.emitLibraryUpdated('entity_updated');

      const [adminEvents, userEvents] = await Promise.all([
        collectSseEventsUntil(adminReader, (evs) =>
          evs.some(
            (e) =>
              e.event === 'library_updated' &&
              (e.data as { reason?: string }).reason === 'entity_updated'
          )
        ),
        collectSseEventsUntil(userReader, (evs) =>
          evs.some(
            (e) =>
              e.event === 'library_updated' &&
              (e.data as { reason?: string }).reason === 'entity_updated'
          )
        ),
      ]);

      // Regular user receives their own bookmarks, preferences, and batch_jobs_dismissed
      expect(userEvents.find((e) => e.event === 'bookmarks_updated')?.data).toEqual({
        originSessionId: 'bob-sess-1',
        bookId: 'book-bm-1',
      });
      expect(userEvents.find((e) => e.event === 'preferences_updated')?.data).toEqual({
        originSessionId: 'bob-sess-1',
        preferences: prefsPayload,
      });
      expect(userEvents.find((e) => e.event === 'batch_jobs_dismissed')?.data).toEqual({
        originSessionId: 'bob-sess-1',
        jobIds: ['job-a', 'job-b'],
      });

      // Regular user must NOT receive admin-only activity_logged or scheduled_task_updated
      expect(userEvents.some((e) => e.event === 'activity_logged')).toBe(false);
      expect(userEvents.some((e) => e.event === 'scheduled_task_updated')).toBe(false);

      // Admin receives activity_logged and scheduled_task_updated
      const activityEv = adminEvents.find((e) => e.event === 'activity_logged');
      expect(activityEv).toBeDefined();
      expect(typeof (activityEv?.data as { timestamp?: string } | undefined)?.timestamp).toBe(
        'string'
      );

      const taskEv = adminEvents.find((e) => e.event === 'scheduled_task_updated');
      expect(taskEv).toBeDefined();
      expect((taskEv?.data as { taskId?: string } | undefined)?.taskId).toBe('nightly-backup');
      expect(typeof (taskEv?.data as { timestamp?: string } | undefined)?.timestamp).toBe('string');

      // Admin must NOT receive Bob's user-scoped events
      expect(adminEvents.some((e) => e.event === 'bookmarks_updated')).toBe(false);
      expect(adminEvents.some((e) => e.event === 'preferences_updated')).toBe(false);
      expect(adminEvents.some((e) => e.event === 'batch_jobs_dismissed')).toBe(false);
    } finally {
      adminAbort.abort();
      userAbort.abort();
      await adminReader.cancel().catch(() => {});
      await userReader.cancel().catch(() => {});
    }
  });
});
