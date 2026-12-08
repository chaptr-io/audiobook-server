import { afterEach, describe, expect, it } from 'bun:test';
import { join } from 'node:path';
import { createMp3Fixture } from './helpers/fixtures';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

async function waitForBatchJob(
  ctx: TestContext,
  jobId: string,
  headers: Record<string, string>
): Promise<{ status: string; succeededCount: number; failedCount: number }> {
  for (let i = 0; i < 60; i++) {
    const res = await ctx.app.request(`/api/books/batch/jobs/${jobId}`, { headers });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      status: string;
      succeededCount: number;
      failedCount: number;
    };
    if (body.status === 'completed' || body.status === 'failed' || body.status === 'cancelled') {
      return body;
    }
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`Timed out waiting for batch job ${jobId}`);
}

describe('Async 202 BatchJob endpoints for cleanup and backup restore', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('supports async batch delete -> recycle-bin restore -> missing prune via 202 Accepted', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const authHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const bookDir = join(ctx.audiobooksDir, 'Author', 'Async Book');
    await createMp3Fixture(join(bookDir, '01.mp3'), {
      durationSec: 1.0,
      title: 'Async Book',
      album: 'Async Book',
      artist: 'Author',
    });

    const scanRes = await ctx.app.request('/api/admin/scan', {
      method: 'POST',
      headers: authHeaders,
    });
    expect(scanRes.status).toBe(200);

    const list = (await (await ctx.app.request('/api/books', { headers: authHeaders })).json()) as {
      items: Array<{ id: string; title: string }>;
    };
    const book = list.items[0]!;
    expect(book).toBeDefined();

    // 1. Async batch delete to recycle bin
    const delRes = await ctx.app.request('/api/books/batch/delete/start', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ bookIds: [book.id], mode: 'recycle_bin' }),
    });
    expect(delRes.status).toBe(202);
    const delJob = (await delRes.json()) as { jobId: string; kind: string };
    expect(delJob.kind).toBe('batch_delete');
    const delDone = await waitForBatchJob(ctx, delJob.jobId, authHeaders);
    expect(delDone.status).toBe('completed');
    expect(delDone.succeededCount).toBe(1);

    // 2. Async recycle-bin restore
    const restoreRes = await ctx.app.request('/api/admin/recycle-bin/restore/start', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ bookIds: [book.id] }),
    });
    expect(restoreRes.status).toBe(202);
    const restoreJob = (await restoreRes.json()) as { jobId: string; kind: string };
    expect(restoreJob.kind).toBe('recycle_restore');
    const restoreDone = await waitForBatchJob(ctx, restoreJob.jobId, authHeaders);
    expect(restoreDone.status).toBe('completed');
    expect(restoreDone.succeededCount).toBe(1);

    // 3. Async missing-items prune
    const pruneRes = await ctx.app.request('/api/admin/library/missing/prune/start', {
      method: 'POST',
      headers: authHeaders,
    });
    expect(pruneRes.status).toBe(202);
    const pruneJob = (await pruneRes.json()) as { jobId: string; kind: string };
    expect(pruneJob.kind).toBe('prune_missing');
    const pruneDone = await waitForBatchJob(ctx, pruneJob.jobId, authHeaders);
    expect(pruneDone.status).toBe('completed');
  });

  it('supports async backup restore via 202 Accepted and exposes result endpoint', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const authHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const createRes = await ctx.app.request('/api/admin/backups', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ includeCovers: false }),
    });
    expect(createRes.status).toBe(202);
    const createJob = (await createRes.json()) as { jobId: string };
    const createDone = await waitForBatchJob(ctx, createJob.jobId, authHeaders);
    expect(createDone.status).toBe('completed');

    const listRes = await ctx.app.request('/api/admin/backups', { headers: authHeaders });
    const listBody = (await listRes.json()) as { backups: Array<{ filename: string }> };
    const backupFilename = listBody.backups[0]!.filename;

    const startRes = await ctx.app.request(
      `/api/admin/backups/${encodeURIComponent(backupFilename)}/restore/start`,
      {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ clearSessions: true }),
      }
    );
    expect(startRes.status).toBe(202);
    const restoreJob = (await startRes.json()) as { jobId: string; kind: string };
    expect(restoreJob.kind).toBe('backup_restore');

    const restoreDone = await waitForBatchJob(ctx, restoreJob.jobId, authHeaders);
    expect(restoreDone.status).toBe('completed');

    const resultRes = await ctx.app.request(
      `/api/admin/backups/restore/${encodeURIComponent(restoreJob.jobId)}/result`,
      { headers: authHeaders }
    );
    expect(resultRes.status).toBe(200);
    const resultBody = (await resultRes.json()) as { safetyBackupFilename: string };
    expect(resultBody.safetyBackupFilename).toContain('.tar.gz');
  });
});
