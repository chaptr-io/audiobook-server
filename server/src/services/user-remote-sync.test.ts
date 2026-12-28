import { afterEach, describe, expect, it } from 'bun:test';
import { eq } from 'drizzle-orm';
import { createTestContext, registerUser, type TestContext } from '../../tests/helpers/test-app';
import {
  activityLog,
  books,
  libraries,
  libraryFolders,
  progress,
  sessions,
  tracks,
  userRemoteSyncSettings,
} from '../db/schema';
import type { SerializedUserRemoteSyncSettings } from './user-remote-sync';

function seedBook(
  ctx: TestContext,
  opts: {
    id: string;
    trackId: string;
    title: string;
    relativePath: string;
    fingerprint: string;
  }
) {
  const lib = ctx.deps.db.select().from(libraries).limit(1).get()!;
  const folder = ctx.deps.db.select().from(libraryFolders).limit(1).get()!;
  const now = new Date().toISOString();

  ctx.deps.db
    .insert(books)
    .values({
      id: opts.id,
      libraryId: lib.id,
      folderId: folder.id,
      title: opts.title,
      relativePath: opts.relativePath,
      durationSec: 3600,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  ctx.deps.db
    .insert(tracks)
    .values({
      id: opts.trackId,
      bookId: opts.id,
      folderId: folder.id,
      relativePath: `${opts.relativePath}/book.m4b`,
      filename: 'book.m4b',
      title: 'Part 1',
      trackIndex: 0,
      durationSec: 3600,
      sizeBytes: 1024,
      mtimeMs: Date.now(),
      fingerprint: opts.fingerprint,
      mimeType: 'audio/mp4',
      createdAt: now,
      updatedAt: now,
    })
    .run();
}

function wireFetchToRemote(localCtx: TestContext, remoteCtx: TestContext) {
  localCtx.deps.fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    );
    return remoteCtx.app.request(`${url.pathname}${url.search}`, {
      method: init?.method ?? 'GET',
      headers: init?.headers,
      body: init?.body,
    });
  }) as typeof fetch;
}

describe('UserRemoteSyncService — Bi-directional Smart Merge Auto-Sync', () => {
  const contexts: TestContext[] = [];

  function makeCtx(): TestContext {
    const ctx = createTestContext();
    contexts.push(ctx);
    return ctx;
  }

  afterEach(() => {
    while (contexts.length > 0) {
      contexts.pop()?.cleanup();
    }
  });

  it('connects with encrypted refresh token, runs dry-run & real bi-directional Smart Merge, rotates token, and is idempotent', async () => {
    const devCtx = makeCtx();
    const prodCtx = makeCtx();
    wireFetchToRemote(devCtx, prodCtx);

    const devUser = await registerUser(devCtx.app, 'alice', 'DevPass123!');
    const prodUser = await registerUser(prodCtx.app, 'alice', 'ProdPass456!');
    const devHeaders = {
      Authorization: `Bearer ${devUser.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    // Seed Book A and Book B with completely different UUIDs on dev vs prod
    seedBook(devCtx, {
      id: 'dev-book-a',
      trackId: 'dev-track-a',
      title: 'Book A',
      relativePath: 'Author/Book A',
      fingerprint: 'fp-book-a',
    });
    seedBook(devCtx, {
      id: 'dev-book-b',
      trackId: 'dev-track-b',
      title: 'Book B',
      relativePath: 'Author/Book B',
      fingerprint: 'fp-book-b',
    });
    seedBook(prodCtx, {
      id: 'prod-book-a',
      trackId: 'prod-track-a',
      title: 'Book A',
      relativePath: 'Library/Book A',
      fingerprint: 'fp-book-a',
    });
    seedBook(prodCtx, {
      id: 'prod-book-b',
      trackId: 'prod-track-b',
      title: 'Book B',
      relativePath: 'Library/Book B',
      fingerprint: 'fp-book-b',
    });

    // Dev has NEWER Book A (1500) and OLDER Book B (100)
    devCtx.deps.db
      .insert(progress)
      .values([
        {
          userId: devUser.body.user.id,
          bookId: 'dev-book-a',
          trackId: 'dev-track-a',
          positionSec: 1500,
          isFinished: false,
          creditDuration: true,
          clientUpdatedAt: '2026-03-02T12:00:00.000Z',
          serverUpdatedAt: '2026-03-02T12:00:00.000Z',
        },
        {
          userId: devUser.body.user.id,
          bookId: 'dev-book-b',
          trackId: 'dev-track-b',
          positionSec: 100,
          isFinished: false,
          creditDuration: true,
          clientUpdatedAt: '2026-03-01T10:00:00.000Z',
          serverUpdatedAt: '2026-03-01T10:00:00.000Z',
        },
      ])
      .run();

    // Prod has OLDER Book A (200) and NEWER Book B (2400)
    prodCtx.deps.db
      .insert(progress)
      .values([
        {
          userId: prodUser.body.user.id,
          bookId: 'prod-book-a',
          trackId: 'prod-track-a',
          positionSec: 200,
          isFinished: false,
          creditDuration: true,
          clientUpdatedAt: '2026-03-01T10:00:00.000Z',
          serverUpdatedAt: '2026-03-01T10:00:00.000Z',
        },
        {
          userId: prodUser.body.user.id,
          bookId: 'prod-book-b',
          trackId: 'prod-track-b',
          positionSec: 2400,
          isFinished: false,
          creditDuration: true,
          clientUpdatedAt: '2026-03-02T15:00:00.000Z',
          serverUpdatedAt: '2026-03-02T15:00:00.000Z',
        },
      ])
      .run();

    // 1. Connect dev -> prod
    const connectRes = await devCtx.app.request('/api/user-data/auto-sync/connect', {
      method: 'POST',
      headers: devHeaders,
      body: JSON.stringify({
        remoteUrl: 'https://prod.example.com',
        username: 'alice',
        password: 'ProdPass456!',
        direction: 'bidirectional',
        autoSyncEnabled: true,
        intervalMinutes: 60,
      }),
    });
    expect(connectRes.status).toBe(200);
    const connected = (await connectRes.json()) as SerializedUserRemoteSyncSettings;
    expect(connected.connected).toBe(true);
    expect(connected.remoteUrl).toBe('https://prod.example.com');
    expect(connected.remoteUsername).toBe('alice');
    expect(connected.direction).toBe('bidirectional');
    expect(connected.autoSyncEnabled).toBe(true);
    expect(connected.nextSyncAt).not.toBeNull();

    // Stored token must be encrypted (and password never stored)
    const rawRowBefore = devCtx.deps.db
      .select()
      .from(userRemoteSyncSettings)
      .where(eq(userRemoteSyncSettings.userId, devUser.body.user.id))
      .get();
    expect(rawRowBefore?.encryptedRefreshToken).toBeTruthy();
    expect(rawRowBefore?.encryptedRefreshToken).not.toContain('ProdPass456!');

    // 2. Dry-run preview leaves both servers untouched
    const dryRes = await devCtx.app.request('/api/user-data/auto-sync/run', {
      method: 'POST',
      headers: devHeaders,
      body: JSON.stringify({ dryRun: true }),
    });
    expect(dryRes.status).toBe(200);
    const dryBody = (await dryRes.json()) as {
      pullResult: { dryRun: boolean; stats: { progress: { updated: number; skipped: number } } };
      pushResult: { dryRun: boolean; stats: { progress: { updated: number; skipped: number } } };
    };
    expect(dryBody.pullResult.dryRun).toBe(true);
    expect(dryBody.pullResult.stats.progress.updated).toBe(1); // Book B from prod
    expect(dryBody.pushResult.dryRun).toBe(true);
    expect(dryBody.pushResult.stats.progress.updated).toBe(1); // Book A from dev

    // Refresh token rotated even on dry-run refresh
    const rawRowAfterDry = devCtx.deps.db
      .select()
      .from(userRemoteSyncSettings)
      .where(eq(userRemoteSyncSettings.userId, devUser.body.user.id))
      .get();
    expect(rawRowAfterDry?.encryptedRefreshToken).not.toBe(rawRowBefore?.encryptedRefreshToken);

    // 3. Real bi-directional Smart Merge run
    const runRes = await devCtx.app.request('/api/user-data/auto-sync/run', {
      method: 'POST',
      headers: devHeaders,
      body: JSON.stringify({ dryRun: false }),
    });
    expect(runRes.status).toBe(200);
    const runBody = (await runRes.json()) as {
      settings: SerializedUserRemoteSyncSettings;
    };
    expect(runBody.settings.lastStatus).toBe('completed');
    expect(runBody.settings.lastSummary).toContain('Pulled 1 change, pushed 1 change');

    // Verify BOTH dev and prod now have newest progress for Book A (1500) and Book B (2400)
    const devProg = devCtx.deps.db
      .select()
      .from(progress)
      .where(eq(progress.userId, devUser.body.user.id))
      .all();
    expect(devProg.find((p) => p.bookId === 'dev-book-a')?.positionSec).toBe(1500);
    expect(devProg.find((p) => p.bookId === 'dev-book-b')?.positionSec).toBe(2400);

    const prodProg = prodCtx.deps.db
      .select()
      .from(progress)
      .where(eq(progress.userId, prodUser.body.user.id))
      .all();
    expect(prodProg.find((p) => p.bookId === 'prod-book-a')?.positionSec).toBe(1500);
    expect(prodProg.find((p) => p.bookId === 'prod-book-b')?.positionSec).toBe(2400);

    // Verify a single unified rich activity_log entry was recorded under category 'sync'
    const devSyncLogs = devCtx.deps.db
      .select()
      .from(activityLog)
      .where(eq(activityLog.category, 'sync'))
      .all()
      .filter((row) => row.action.startsWith('user_data_'));
    expect(devSyncLogs).toHaveLength(1);
    expect(devSyncLogs[0]?.action).toBe('user_data_saved_sync');
    const logDetails = JSON.parse(devSyncLogs[0]!.detailsJson) as {
      durationMs: number;
      pull: {
        bookMatching: { matchedBooks: number };
        changes: Array<{ category: string; label: string; bookId?: string; detail?: string }>;
      };
      push: {
        bookMatching: { matchedBooks: number };
        changes: Array<{ category: string; label: string; detail?: string }>;
      };
    };
    expect(logDetails.durationMs).toBeGreaterThanOrEqual(0);
    expect(logDetails.pull.bookMatching.matchedBooks).toBe(2);
    expect(logDetails.pull.changes).toHaveLength(1);
    expect(logDetails.pull.changes[0]?.label).toBe('Book B');
    expect(logDetails.pull.changes[0]?.bookId).toBe('dev-book-b');
    expect(logDetails.pull.changes[0]?.detail).toContain('1:40 → 40:00');
    expect(logDetails.push.bookMatching.matchedBooks).toBe(2);
    expect(logDetails.push.changes).toHaveLength(1);
    expect(logDetails.push.changes[0]?.label).toBe('Book A');
    expect(logDetails.push.changes[0]?.detail).toContain('3:20 → 25:00');

    // 4. Re-running immediately is 100% idempotent ("Already up to date")
    const secondRun = await devCtx.app.request('/api/user-data/auto-sync/run', {
      method: 'POST',
      headers: devHeaders,
      body: JSON.stringify({ dryRun: false }),
    });
    expect(secondRun.status).toBe(200);
    const secondBody = (await secondRun.json()) as {
      settings: SerializedUserRemoteSyncSettings;
    };
    expect(secondBody.settings.lastStatus).toBe('up_to_date');
    expect(secondBody.settings.lastSummary).toBe('Already up to date');

    // 5. Disconnect revokes remote session and clears saved row
    const discRes = await devCtx.app.request('/api/user-data/auto-sync', {
      method: 'DELETE',
      headers: devHeaders,
    });
    expect(discRes.status).toBe(200);
    const discBody = (await discRes.json()) as SerializedUserRemoteSyncSettings;
    expect(discBody.connected).toBe(false);
    expect(
      devCtx.deps.db
        .select()
        .from(userRemoteSyncSettings)
        .where(eq(userRemoteSyncSettings.userId, devUser.body.user.id))
        .get()
    ).toBeUndefined();
  });

  it('runs scheduled due auto-syncs and auto-pauses cleanly if remote session is revoked', async () => {
    const devCtx = makeCtx();
    const prodCtx = makeCtx();
    wireFetchToRemote(devCtx, prodCtx);

    const devUser = await registerUser(devCtx.app, 'bob', 'DevPass123!');
    const prodUser = await registerUser(prodCtx.app, 'bob', 'ProdPass456!');

    await devCtx.deps.userRemoteSync!.connect(devUser.body.user.id, {
      remoteUrl: 'https://prod.example.com',
      username: 'bob',
      password: 'ProdPass456!',
      direction: 'bidirectional',
      autoSyncEnabled: true,
      intervalMinutes: 60,
    });

    // Not due yet -> processes 0
    const skippedCount = await devCtx.deps.userRemoteSync!.runDueAutoSyncs(Date.now());
    expect(skippedCount).toBe(0);

    // Force nextSyncAt into the past -> runs scheduled sync
    devCtx.deps.db
      .update(userRemoteSyncSettings)
      .set({ nextSyncAt: '2020-01-01T00:00:00.000Z' })
      .where(eq(userRemoteSyncSettings.userId, devUser.body.user.id))
      .run();

    const ranCount = await devCtx.deps.userRemoteSync!.runDueAutoSyncs(Date.now());
    expect(ranCount).toBe(1);
    const afterRun = devCtx.deps.userRemoteSync!.getSettings(devUser.body.user.id);
    expect(afterRun.lastStatus).toBe('up_to_date');
    expect(afterRun.autoSyncEnabled).toBe(true);

    // Revoke all sessions on prod for bob, then trigger due sync -> should pause autoSyncEnabled
    prodCtx.deps.db.delete(sessions).where(eq(sessions.userId, prodUser.body.user.id)).run();
    devCtx.deps.db
      .update(userRemoteSyncSettings)
      .set({ nextSyncAt: '2020-01-01T00:00:00.000Z' })
      .where(eq(userRemoteSyncSettings.userId, devUser.body.user.id))
      .run();

    await devCtx.deps.userRemoteSync!.runDueAutoSyncs(Date.now());
    const afterRevoke = devCtx.deps.userRemoteSync!.getSettings(devUser.body.user.id);
    expect(afterRevoke.autoSyncEnabled).toBe(false);
    expect(afterRevoke.lastStatus).toBe('failed');
    expect(afterRevoke.lastError).toContain('revoked');
  });

  it('runs manual saved sync asynchronously as a server_sync batch job with live progress, phase details, and cached result', async () => {
    const devCtx = makeCtx();
    const prodCtx = makeCtx();
    wireFetchToRemote(devCtx, prodCtx);

    const devUser = await registerUser(devCtx.app, 'alice', 'DevPass123!');
    const prodUser = await registerUser(prodCtx.app, 'alice', 'ProdPass456!');
    const devHeaders = {
      Authorization: `Bearer ${devUser.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    seedBook(devCtx, {
      id: 'dev-book-a',
      trackId: 'dev-track-a',
      title: 'Book A',
      fingerprint: 'fp-a',
      relativePath: 'Author/BookA',
    });
    seedBook(devCtx, {
      id: 'dev-book-b',
      trackId: 'dev-track-b',
      title: 'Book B',
      fingerprint: 'fp-b',
      relativePath: 'Author/BookB',
    });
    seedBook(prodCtx, {
      id: 'prod-book-a',
      trackId: 'prod-track-a',
      title: 'Book A',
      fingerprint: 'fp-a',
      relativePath: 'Author/BookA',
    });
    seedBook(prodCtx, {
      id: 'prod-book-b',
      trackId: 'prod-track-b',
      title: 'Book B',
      fingerprint: 'fp-b',
      relativePath: 'Author/BookB',
    });

    devCtx.deps.db
      .insert(progress)
      .values({
        userId: devUser.body.user.id,
        bookId: 'dev-book-a',
        trackId: 'dev-track-a',
        positionSec: 1500,
        isFinished: false,
        creditDuration: true,
        clientUpdatedAt: '2026-04-02T12:00:00.000Z',
        serverUpdatedAt: '2026-04-02T12:00:00.000Z',
      })
      .run();
    prodCtx.deps.db
      .insert(progress)
      .values({
        userId: prodUser.body.user.id,
        bookId: 'prod-book-b',
        trackId: 'prod-track-b',
        positionSec: 2400,
        isFinished: false,
        creditDuration: true,
        clientUpdatedAt: '2026-04-02T14:00:00.000Z',
        serverUpdatedAt: '2026-04-02T14:00:00.000Z',
      })
      .run();

    const connectRes = await devCtx.app.request('/api/user-data/auto-sync/connect', {
      method: 'POST',
      headers: devHeaders,
      body: JSON.stringify({
        remoteUrl: 'https://prod.example.com',
        username: 'alice',
        password: 'ProdPass456!',
        direction: 'bidirectional',
        categories: ['progress'],
        autoSyncEnabled: true,
        intervalMinutes: 30,
      }),
    });
    expect(connectRes.status).toBe(200);

    const emittedStages: string[] = [];
    const emittedPercents: number[] = [];
    let terminalJob: {
      jobId: string;
      status: string;
      stage?: string | null;
      percent: number;
      results: Array<{
        bookId: string;
        title: string;
        status: string;
        message?: string;
        details?: Array<{ label: string; value: string }>;
      }>;
    } | null = null;

    let resolveDone!: () => void;
    const donePromise = new Promise<void>((resolve) => {
      resolveDone = resolve;
    });

    const unsub = devCtx.deps.events.subscribe((event) => {
      if (event.type === 'batch_progress' && event.job.kind === 'server_sync') {
        if (event.job.stage) emittedStages.push(event.job.stage);
        emittedPercents.push(event.job.percent);
        if (
          event.job.status === 'completed' ||
          event.job.status === 'failed' ||
          event.job.status === 'cancelled'
        ) {
          terminalJob = event.job;
          resolveDone();
        }
      }
    });

    try {
      const startRes = await devCtx.app.request('/api/user-data/auto-sync/run-async', {
        method: 'POST',
        headers: devHeaders,
        body: JSON.stringify({ categories: ['progress'] }),
      });
      expect(startRes.status).toBe(202);
      const startedJob = (await startRes.json()) as {
        jobId: string;
        kind: string;
        ownerUserId?: string | null;
      };
      expect(startedJob.kind).toBe('server_sync');
      expect(startedJob.ownerUserId).toBe(devUser.body.user.id);

      await donePromise;
      expect(terminalJob).not.toBeNull();
      expect(terminalJob!.status).toBe('completed');
      expect(terminalJob!.percent).toBe(100);
      expect(terminalJob!.stage).toBe('Pulled 1 • Pushed 1');
      expect(emittedStages.length).toBeGreaterThanOrEqual(2);
      expect(emittedPercents[emittedPercents.length - 1]).toBe(100);
      expect(terminalJob!.results).toHaveLength(2);
      expect(terminalJob!.results[0]?.title).toContain('Pull ← prod.example.com (@alice)');
      expect(terminalJob!.results[1]?.title).toContain('Push → prod.example.com (@alice)');
      expect(
        terminalJob!.results[0]?.details?.some(
          (d) => d.label === 'Books matched' && d.value === '1 / 1'
        )
      ).toBe(true);

      const resultRes = await devCtx.app.request(
        `/api/user-data/sync-jobs/${encodeURIComponent(startedJob.jobId)}/result`,
        {
          method: 'GET',
          headers: devHeaders,
        }
      );
      expect(resultRes.status).toBe(200);
      const resultBody = (await resultRes.json()) as {
        direction: string;
        pullResult?: { stats: { progress: { created: number; updated: number } } };
        pushResult?: { stats: { progress: { created: number; updated: number } } };
        settings?: SerializedUserRemoteSyncSettings;
      };
      expect(resultBody.direction).toBe('bidirectional');
      expect(resultBody.settings?.lastStatus).toBe('completed');
      expect(
        (resultBody.pullResult?.stats.progress.created ?? 0) +
          (resultBody.pullResult?.stats.progress.updated ?? 0)
      ).toBe(1);
      expect(
        (resultBody.pushResult?.stats.progress.created ?? 0) +
          (resultBody.pushResult?.stats.progress.updated ?? 0)
      ).toBe(1);

      // Dedicated 'sync' activity entry is recorded, and NO duplicate 'job' entry for server_sync
      const syncLogs = devCtx.deps.db
        .select()
        .from(activityLog)
        .where(eq(activityLog.category, 'sync'))
        .all();
      const jobLogs = devCtx.deps.db
        .select()
        .from(activityLog)
        .where(eq(activityLog.category, 'job'))
        .all()
        .filter((r) => r.action === 'batch_server_sync');
      expect(syncLogs).toHaveLength(1);
      expect(jobLogs).toHaveLength(0);
    } finally {
      unsub();
    }
  });

  it('runs one-off remote sync asynchronously via /api/user-data/remote-sync/async and exposes its result', async () => {
    const devCtx = makeCtx();
    const prodCtx = makeCtx();
    wireFetchToRemote(devCtx, prodCtx);

    const devUser = await registerUser(devCtx.app, 'alice', 'DevPass123!');
    const prodUser = await registerUser(prodCtx.app, 'alice', 'ProdPass456!');
    const devHeaders = {
      Authorization: `Bearer ${devUser.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    seedBook(devCtx, {
      id: 'dev-book-a',
      trackId: 'dev-track-a',
      title: 'Book A',
      fingerprint: 'fp-a',
      relativePath: 'Author/BookA',
    });
    seedBook(prodCtx, {
      id: 'prod-book-a',
      trackId: 'prod-track-a',
      title: 'Book A',
      fingerprint: 'fp-a',
      relativePath: 'Author/BookA',
    });
    prodCtx.deps.db
      .insert(progress)
      .values({
        userId: prodUser.body.user.id,
        bookId: 'prod-book-a',
        trackId: 'prod-track-a',
        positionSec: 900,
        isFinished: false,
        creditDuration: true,
        clientUpdatedAt: '2026-04-02T15:00:00.000Z',
        serverUpdatedAt: '2026-04-02T15:00:00.000Z',
      })
      .run();

    let resolveDone!: () => void;
    const donePromise = new Promise<void>((resolve) => {
      resolveDone = resolve;
    });
    const unsub = devCtx.deps.events.subscribe((event) => {
      if (
        event.type === 'batch_progress' &&
        event.job.kind === 'server_sync' &&
        (event.job.status === 'completed' || event.job.status === 'failed')
      ) {
        resolveDone();
      }
    });

    try {
      const res = await devCtx.app.request('/api/user-data/remote-sync/async', {
        method: 'POST',
        headers: devHeaders,
        body: JSON.stringify({
          remoteUrl: 'https://prod.example.com',
          username: 'alice',
          password: 'ProdPass456!',
          direction: 'pull',
          mode: 'merge',
          categories: ['progress'],
        }),
      });
      expect(res.status).toBe(202);
      const job = (await res.json()) as { jobId: string; kind: string };
      expect(job.kind).toBe('server_sync');

      await donePromise;

      const resultRes = await devCtx.app.request(
        `/api/user-data/sync-jobs/${encodeURIComponent(job.jobId)}/result`,
        {
          method: 'GET',
          headers: devHeaders,
        }
      );
      expect(resultRes.status).toBe(200);
      const resultBody = (await resultRes.json()) as {
        direction: string;
        pullResult?: { stats: { progress: { created: number; updated: number } } };
      };
      expect(resultBody.direction).toBe('pull');
      expect(
        (resultBody.pullResult?.stats.progress.created ?? 0) +
          (resultBody.pullResult?.stats.progress.updated ?? 0)
      ).toBe(1);
    } finally {
      unsub();
    }
  });
});
