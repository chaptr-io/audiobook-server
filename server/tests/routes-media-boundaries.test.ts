import { afterEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { books, bookVersions, tracks } from '../src/db/schema';
import { invalidateInboxListingCache } from '../src/services/inbox';
import { createCoverImage, createMp3Fixture } from './helpers/fixtures';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

const MISSING_UUID = '00000000-0000-4000-8000-000000000000';

async function pollBatchJobUntilDone(
  app: TestContext['app'],
  headers: Record<string, string>,
  jobId: string,
  timeoutMs = 30_000
) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await app.request(`/api/books/batch/jobs/${jobId}`, { headers });
    expect(res.status).toBe(200);
    const job = (await res.json()) as {
      jobId: string;
      kind: string;
      status: string;
      succeededCount: number;
      failedCount: number;
      totalBooks: number;
      completedBooks: number;
      error: string | null;
      results: Array<{ bookId: string; status: string; message?: string }>;
    };
    if (
      job.status === 'completed' ||
      job.status === 'failed' ||
      job.status === 'cancelled' ||
      job.status === 'paused'
    ) {
      return job;
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`Timed out polling batch job ${jobId}`);
}

describe('Server Media HTTP Route Boundaries', () => {
  let ctx: TestContext;

  afterEach(() => {
    invalidateInboxListingCache();
    ctx?.cleanup();
  });

  describe('GET & HEAD /api/inbox/stream', () => {
    it('supports full GET, HEAD, 206 Range, 416 invalid Range, 304 ETag, and enforces traversal/symlink/RBAC boundaries', async () => {
      ctx = createTestContext();
      const admin = await registerUser(ctx.app, 'admin');
      const regular = await registerUser(ctx.app, 'listener');
      const adminHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };
      const adminJsonHeaders = { ...adminHeaders, 'Content-Type': 'application/json' };
      const userHeaders = { Authorization: `Bearer ${regular.body.accessToken}` };

      const inboxDir = join(ctx.rootDir, 'inbox');
      const bookDir = join(inboxDir, 'StreamBook');
      mkdirSync(bookDir, { recursive: true });

      const audioPath = join(bookDir, '01.mp3');
      await createMp3Fixture(audioPath, {
        durationSec: 1.5,
        frequency: 440,
        title: 'Stream Track',
      });
      const audioBytes = readFileSync(audioPath);
      const audioSize = audioBytes.byteLength;

      // Non-audio file in inbox
      writeFileSync(join(bookDir, 'notes.txt'), 'not audio');

      // Outside file + symlink inside inbox pointing outside inbox
      const outsidePath = join(ctx.rootDir, 'outside-secret.mp3');
      await createMp3Fixture(outsidePath, { durationSec: 1.0, title: 'Secret' });
      symlinkSync(outsidePath, join(inboxDir, 'escape-link.mp3'));

      // File inside .recycle-bin must be rejected by /api/inbox/stream
      const recycleFile = join(inboxDir, '.recycle-bin', 'entry-1', 'trashed.mp3');
      await createMp3Fixture(recycleFile, { durationSec: 1.0, title: 'Trashed' });

      // Configure inbox
      const cfgRes = await ctx.app.request('/api/inbox/config', {
        method: 'PATCH',
        headers: adminJsonHeaders,
        body: JSON.stringify({ inboxPath: inboxDir, autoQuickMatch: false }),
      });
      expect(cfgRes.status).toBe(200);

      // .recycle-bin rejected (400) on /api/inbox/stream
      const recycleStreamRes = await ctx.app.request(
        '/api/inbox/stream?path=.recycle-bin/entry-1/trashed.mp3',
        { headers: adminHeaders }
      );
      expect(recycleStreamRes.status).toBe(400);

      // Non-admin blocked (403) on both GET and HEAD
      const userGet = await ctx.app.request('/api/inbox/stream?path=StreamBook/01.mp3', {
        headers: userHeaders,
      });
      expect(userGet.status).toBe(403);
      const userHead = await ctx.app.request('/api/inbox/stream?path=StreamBook/01.mp3', {
        method: 'HEAD',
        headers: userHeaders,
      });
      expect(userHead.status).toBe(403);

      // Full GET -> 200
      const fullRes = await ctx.app.request('/api/inbox/stream?path=StreamBook/01.mp3', {
        headers: adminHeaders,
      });
      expect(fullRes.status).toBe(200);
      expect(fullRes.headers.get('content-type')).toBe('audio/mpeg');
      expect(fullRes.headers.get('accept-ranges')).toBe('bytes');
      expect(fullRes.headers.get('content-length')).toBe(String(audioSize));
      const etag = fullRes.headers.get('etag');
      expect(etag).toBeTruthy();
      expect(Buffer.from(await fullRes.arrayBuffer()).equals(audioBytes)).toBe(true);

      // ETag 304 Not Modified
      const notMod = await ctx.app.request('/api/inbox/stream?path=StreamBook/01.mp3', {
        headers: { ...adminHeaders, 'If-None-Match': etag! },
      });
      expect(notMod.status).toBe(304);

      // HEAD -> 200 with headers and empty body
      const headRes = await ctx.app.request('/api/inbox/stream?path=StreamBook/01.mp3', {
        method: 'HEAD',
        headers: adminHeaders,
      });
      expect(headRes.status).toBe(200);
      expect(headRes.headers.get('content-type')).toBe('audio/mpeg');
      expect(headRes.headers.get('content-length')).toBe(String(audioSize));
      expect((await headRes.arrayBuffer()).byteLength).toBe(0);

      // Valid Range on GET -> 206 Partial Content
      const rangeGet = await ctx.app.request('/api/inbox/stream?path=StreamBook/01.mp3', {
        headers: { ...adminHeaders, Range: 'bytes=0-127' },
      });
      expect(rangeGet.status).toBe(206);
      expect(rangeGet.headers.get('content-range')).toBe(`bytes 0-127/${audioSize}`);
      expect(rangeGet.headers.get('content-length')).toBe('128');
      expect(Buffer.from(await rangeGet.arrayBuffer()).equals(audioBytes.subarray(0, 128))).toBe(
        true
      );

      // Valid Range on HEAD -> 206 with empty body
      const rangeHead = await ctx.app.request('/api/inbox/stream?path=StreamBook/01.mp3', {
        method: 'HEAD',
        headers: { ...adminHeaders, Range: 'bytes=10-59' },
      });
      expect(rangeHead.status).toBe(206);
      expect(rangeHead.headers.get('content-range')).toBe(`bytes 10-59/${audioSize}`);
      expect(rangeHead.headers.get('content-length')).toBe('50');
      expect((await rangeHead.arrayBuffer()).byteLength).toBe(0);

      // Invalid Ranges -> 416 Range Not Satisfiable
      for (const badRange of [`bytes=${audioSize + 100}-`, 'bytes=500-100', 'items=0-10']) {
        const badGet = await ctx.app.request('/api/inbox/stream?path=StreamBook/01.mp3', {
          headers: { ...adminHeaders, Range: badRange },
        });
        expect(badGet.status).toBe(416);
        expect(badGet.headers.get('content-range')).toBe(`bytes */${audioSize}`);

        const badHead = await ctx.app.request('/api/inbox/stream?path=StreamBook/01.mp3', {
          method: 'HEAD',
          headers: { ...adminHeaders, Range: badRange },
        });
        expect(badHead.status).toBe(416);
      }

      // Path traversal rejected (400)
      for (const traversal of ['../outside-secret.mp3', 'StreamBook/../../outside-secret.mp3']) {
        const res = await ctx.app.request(
          `/api/inbox/stream?path=${encodeURIComponent(traversal)}`,
          { headers: adminHeaders }
        );
        expect([400, 403]).toContain(res.status);
      }

      // Symlink escape rejected (400) on both GET and HEAD
      const symGet = await ctx.app.request('/api/inbox/stream?path=escape-link.mp3', {
        headers: adminHeaders,
      });
      expect([400, 403]).toContain(symGet.status);
      const symHead = await ctx.app.request('/api/inbox/stream?path=escape-link.mp3', {
        method: 'HEAD',
        headers: adminHeaders,
      });
      expect([400, 403]).toContain(symHead.status);

      // Unsupported extension -> 400; missing audio file -> 404
      const txtRes = await ctx.app.request('/api/inbox/stream?path=StreamBook/notes.txt', {
        headers: adminHeaders,
      });
      expect(txtRes.status).toBe(400);

      const missingRes = await ctx.app.request('/api/inbox/stream?path=StreamBook/missing.mp3', {
        headers: adminHeaders,
      });
      expect(missingRes.status).toBe(404);

      // Note: handleInboxStream in server/src/routes/inbox.ts does not currently block
      // `.recycle-bin/` paths (unlike delete/split/upload/import-executor). See test report.
    });
  });

  describe('POST /api/inbox/delete and POST /api/inbox/delete/start', () => {
    it('enforces RBAC, rejects .recycle-bin and traversal paths, and supports recycle_bin, permanent, and async delete/start', async () => {
      ctx = createTestContext();
      const admin = await registerUser(ctx.app, 'admin');
      const regular = await registerUser(ctx.app, 'listener');
      const adminHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };
      const adminJsonHeaders = { ...adminHeaders, 'Content-Type': 'application/json' };
      const userJsonHeaders = {
        Authorization: `Bearer ${regular.body.accessToken}`,
        'Content-Type': 'application/json',
      };

      const inboxDir = join(ctx.rootDir, 'inbox');
      mkdirSync(join(inboxDir, 'RecycleFolder'), { recursive: true });
      mkdirSync(join(inboxDir, 'PermanentFolder'), { recursive: true });
      mkdirSync(join(inboxDir, 'AsyncFolder'), { recursive: true });
      await createMp3Fixture(join(inboxDir, 'RecycleFolder', '01.mp3'), {
        durationSec: 1.0,
        title: 'Recycle Me',
      });
      await createMp3Fixture(join(inboxDir, 'PermanentFolder', '01.mp3'), {
        durationSec: 1.0,
        title: 'Delete Forever',
      });
      await createMp3Fixture(join(inboxDir, 'AsyncFolder', '01.mp3'), {
        durationSec: 1.0,
        title: 'Async Delete',
      });

      await ctx.app.request('/api/inbox/config', {
        method: 'PATCH',
        headers: adminJsonHeaders,
        body: JSON.stringify({ inboxPath: inboxDir, autoQuickMatch: false }),
      });

      // Non-admin 403 on both sync and async delete routes
      const userSyncDel = await ctx.app.request('/api/inbox/delete', {
        method: 'POST',
        headers: userJsonHeaders,
        body: JSON.stringify({
          items: [{ sourceRelativePath: 'RecycleFolder', sourceKind: 'folder' }],
        }),
      });
      expect(userSyncDel.status).toBe(403);

      const userAsyncDel = await ctx.app.request('/api/inbox/delete/start', {
        method: 'POST',
        headers: userJsonHeaders,
        body: JSON.stringify({
          items: [{ sourceRelativePath: 'RecycleFolder', sourceKind: 'folder' }],
        }),
      });
      expect(userAsyncDel.status).toBe(403);

      // Rejects .recycle-bin and path traversal on POST /api/inbox/delete
      const binReject = await ctx.app.request('/api/inbox/delete', {
        method: 'POST',
        headers: adminJsonHeaders,
        body: JSON.stringify({
          items: [{ sourceRelativePath: '.recycle-bin/some-item', sourceKind: 'folder' }],
        }),
      });
      expect(binReject.status).toBe(400);

      const traversalReject = await ctx.app.request('/api/inbox/delete', {
        method: 'POST',
        headers: adminJsonHeaders,
        body: JSON.stringify({
          items: [{ sourceRelativePath: '../audiobooks', sourceKind: 'folder' }],
        }),
      });
      expect(traversalReject.status).toBe(400);

      // Sync recycle_bin mode
      const recycleRes = await ctx.app.request('/api/inbox/delete', {
        method: 'POST',
        headers: adminJsonHeaders,
        body: JSON.stringify({
          mode: 'recycle_bin',
          items: [
            {
              sourceRelativePath: 'RecycleFolder',
              sourceKind: 'folder',
              title: 'Recycle Me',
              author: 'Trash Author',
              durationSec: 1,
            },
          ],
        }),
      });
      expect(recycleRes.status).toBe(200);
      const recycleBody = (await recycleRes.json()) as {
        mode: string;
        deletedCount: number;
        deletedPaths: string[];
        recycledIds: string[];
      };
      expect(recycleBody.mode).toBe('recycle_bin');
      expect(recycleBody.deletedCount).toBe(1);
      expect(recycleBody.deletedPaths).toEqual(['RecycleFolder']);
      expect(recycleBody.recycledIds).toHaveLength(1);
      expect(existsSync(join(inboxDir, 'RecycleFolder'))).toBe(false);

      // Sync permanent mode
      const permRes = await ctx.app.request('/api/inbox/delete', {
        method: 'POST',
        headers: adminJsonHeaders,
        body: JSON.stringify({
          mode: 'permanent',
          items: [{ sourceRelativePath: 'PermanentFolder', sourceKind: 'folder' }],
        }),
      });
      expect(permRes.status).toBe(200);
      const permBody = (await permRes.json()) as {
        mode: string;
        deletedCount: number;
        recycledIds: string[];
      };
      expect(permBody.mode).toBe('permanent');
      expect(permBody.deletedCount).toBe(1);
      expect(permBody.recycledIds).toEqual([]);
      expect(existsSync(join(inboxDir, 'PermanentFolder'))).toBe(false);

      // Async POST /api/inbox/delete/start -> 202
      const asyncRes = await ctx.app.request('/api/inbox/delete/start', {
        method: 'POST',
        headers: adminJsonHeaders,
        body: JSON.stringify({
          mode: 'recycle_bin',
          items: [
            {
              sourceRelativePath: 'AsyncFolder',
              sourceKind: 'folder',
              title: 'Async Delete',
            },
          ],
        }),
      });
      expect(asyncRes.status).toBe(202);
      const startedJob = (await asyncRes.json()) as { jobId: string; kind: string };
      expect(startedJob.kind).toBe('inbox_delete');
      const finishedJob = await ctx.deps.batchJobs.waitForJob(startedJob.jobId);
      expect(finishedJob?.status).toBe('completed');
      expect(finishedJob?.succeededCount).toBe(1);
      expect(existsSync(join(inboxDir, 'AsyncFolder'))).toBe(false);
    });
  });

  describe('Convert preview, batch convert-info, batch convert execution & cancel', () => {
    it('serves convert-preview audio with X-Preview-* headers, batch convert-info, real batch convert with perBookOptions, and mid-job cancel', async () => {
      ctx = createTestContext();
      const admin = await registerUser(ctx.app, 'admin');
      const regular = await registerUser(ctx.app, 'listener');
      const adminHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };
      const adminJsonHeaders = { ...adminHeaders, 'Content-Type': 'application/json' };
      const userJsonHeaders = {
        Authorization: `Bearer ${regular.body.accessToken}`,
        'Content-Type': 'application/json',
      };

      await createMp3Fixture(join(ctx.audiobooksDir, 'Author A', 'Book Alpha', '01.mp3'), {
        durationSec: 2.0,
        frequency: 440,
        title: 'Chapter 1',
        album: 'Book Alpha',
        artist: 'Author A',
      });
      await createMp3Fixture(join(ctx.audiobooksDir, 'Author B', 'Book Beta', '01.mp3'), {
        durationSec: 2.0,
        frequency: 520,
        title: 'Chapter 1',
        album: 'Book Beta',
        artist: 'Author B',
      });

      const scanRes = await ctx.app.request('/api/admin/scan', {
        method: 'POST',
        headers: adminHeaders,
      });
      expect(scanRes.status).toBe(200);

      const listBody = (await (
        await ctx.app.request('/api/books', { headers: adminHeaders })
      ).json()) as { items: Array<{ id: string; title: string }> };
      const bookAlpha = listBody.items.find((b) => b.title === 'Book Alpha')!;
      const bookBeta = listBody.items.find((b) => b.title === 'Book Beta')!;
      expect(bookAlpha).toBeDefined();
      expect(bookBeta).toBeDefined();

      // RBAC 403 for non-admin
      const userPreview = await ctx.app.request(`/api/books/${bookAlpha.id}/convert-preview`, {
        method: 'POST',
        headers: userJsonHeaders,
        body: JSON.stringify({ format: 'opus', bitrate: '48k', mono: true }),
      });
      expect(userPreview.status).toBe(403);

      const userBatchInfo = await ctx.app.request('/api/books/batch/convert-info', {
        method: 'POST',
        headers: userJsonHeaders,
        body: JSON.stringify({ bookIds: [bookAlpha.id] }),
      });
      expect(userBatchInfo.status).toBe(403);

      const userBatchConvert = await ctx.app.request('/api/books/batch/convert', {
        method: 'POST',
        headers: userJsonHeaders,
        body: JSON.stringify({ bookIds: [bookAlpha.id], format: 'opus' }),
      });
      expect(userBatchConvert.status).toBe(403);

      // 404 on missing book for convert-preview & convert-info
      const missingPreview = await ctx.app.request(`/api/books/${MISSING_UUID}/convert-preview`, {
        method: 'POST',
        headers: adminJsonHeaders,
        body: JSON.stringify({ format: 'm4b', bitrate: '64k' }),
      });
      expect(missingPreview.status).toBe(404);

      const missingInfo = await ctx.app.request(`/api/books/${MISSING_UUID}/convert-info`, {
        headers: adminHeaders,
      });
      expect(missingInfo.status).toBe(404);

      // Real POST /api/books/:id/convert-preview (Opus mono)
      const previewRes = await ctx.app.request(`/api/books/${bookAlpha.id}/convert-preview`, {
        method: 'POST',
        headers: adminJsonHeaders,
        body: JSON.stringify({ format: 'opus', bitrate: '48k', mono: true }),
      });
      expect(previewRes.status).toBe(200);
      expect(previewRes.headers.get('content-type')).toBe('audio/mp4');
      expect(previewRes.headers.get('cache-control')).toBe('no-store');
      const previewBuf = await previewRes.arrayBuffer();
      expect(previewBuf.byteLength).toBeGreaterThan(0);
      expect(previewRes.headers.get('content-length')).toBe(String(previewBuf.byteLength));
      expect(Number(previewRes.headers.get('x-preview-start-sec'))).toBeGreaterThanOrEqual(0);
      expect(previewRes.headers.get('x-preview-track-id')).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
      );
      expect(Number(previewRes.headers.get('x-preview-track-offset-sec'))).toBeGreaterThanOrEqual(
        0
      );
      expect(Number(previewRes.headers.get('x-preview-duration-sec'))).toBeGreaterThan(0);
      expect(Number(previewRes.headers.get('x-original-total-bytes'))).toBeGreaterThan(0);
      expect(Number(previewRes.headers.get('x-estimated-total-bytes'))).toBeGreaterThan(0);
      expect(Number(previewRes.headers.get('x-estimated-savings-bytes'))).toBeGreaterThanOrEqual(0);

      // Real POST /api/books/batch/convert-info
      const batchInfoRes = await ctx.app.request('/api/books/batch/convert-info', {
        method: 'POST',
        headers: adminJsonHeaders,
        body: JSON.stringify({ bookIds: [bookAlpha.id, bookBeta.id] }),
      });
      expect(batchInfoRes.status).toBe(200);
      const batchInfoBody = (await batchInfoRes.json()) as {
        items: Record<
          string,
          {
            fileCount: number;
            totalBytes: number;
            totalDurationSec: number;
            extensions: string[];
            codecs: string[];
          }
        >;
      };
      expect(batchInfoBody.items[bookAlpha.id]?.fileCount).toBe(1);
      expect(batchInfoBody.items[bookAlpha.id]?.extensions).toEqual(['.mp3']);
      expect(batchInfoBody.items[bookAlpha.id]?.totalBytes).toBeGreaterThan(0);
      expect(batchInfoBody.items[bookBeta.id]?.fileCount).toBe(1);

      // Real POST /api/books/batch/convert with perBookOptions
      const startConvertRes = await ctx.app.request('/api/books/batch/convert', {
        method: 'POST',
        headers: adminJsonHeaders,
        body: JSON.stringify({
          bookIds: [bookAlpha.id, bookBeta.id],
          format: 'opus',
          bitrate: '48k',
          mono: false,
          originalHandling: 'keep',
          perBookOptions: {
            [bookBeta.id]: { bitrate: '32k', mono: true },
          },
        }),
      });
      expect(startConvertRes.status).toBe(202);
      const startedConvert = (await startConvertRes.json()) as { jobId: string; kind: string };
      expect(startedConvert.kind).toBe('convert');

      const completedConvert = await pollBatchJobUntilDone(
        ctx.app,
        adminHeaders,
        startedConvert.jobId
      );
      expect(completedConvert.status).toBe('completed');
      expect(completedConvert.succeededCount).toBe(2);
      expect(completedConvert.failedCount).toBe(0);

      // Verify both books now have a new primary Opus-in-M4B version + kept original MP3 version
      const alphaVersionsBody = (await (
        await ctx.app.request(`/api/books/${bookAlpha.id}/versions`, { headers: adminHeaders })
      ).json()) as {
        versions: Array<{
          id: string;
          label: string;
          format: string;
          codec: string | null;
          mono: boolean;
          isPrimary: boolean;
          createdFrom: string;
        }>;
      };
      expect(alphaVersionsBody.versions).toHaveLength(2);
      const alphaPrimary = alphaVersionsBody.versions.find((v) => v.isPrimary)!;
      expect(alphaPrimary.format).toBe('m4b');
      expect(alphaPrimary.codec).toBe('opus');
      expect(alphaPrimary.mono).toBe(false);
      expect(alphaPrimary.label).toContain('48k');

      const betaVersionsBody = (await (
        await ctx.app.request(`/api/books/${bookBeta.id}/versions`, { headers: adminHeaders })
      ).json()) as {
        versions: Array<{
          id: string;
          label: string;
          format: string;
          codec: string | null;
          mono: boolean;
          isPrimary: boolean;
        }>;
      };
      expect(betaVersionsBody.versions).toHaveLength(2);
      const betaPrimary = betaVersionsBody.versions.find((v) => v.isPrimary)!;
      expect(betaPrimary.format).toBe('m4b');
      expect(betaPrimary.codec).toBe('opus');
      expect(betaPrimary.mono).toBe(true);
      expect(betaPrimary.label).toContain('32k');
      expect(betaPrimary.label).toContain('Mono');

      // Mid-job cancel test: seed 3 longer MP3 books so cancel reliably interrupts mid-batch
      const cancelBookIds: string[] = [];
      for (let i = 1; i <= 3; i++) {
        await createMp3Fixture(
          join(ctx.audiobooksDir, 'Cancel Author', `Cancel Book ${i}`, '01.mp3'),
          {
            durationSec: 25,
            frequency: 330 + i * 40,
            title: `Cancel Book ${i}`,
            album: `Cancel Book ${i}`,
            artist: 'Cancel Author',
          }
        );
      }
      await ctx.app.request('/api/admin/scan', { method: 'POST', headers: adminHeaders });
      const afterScan = (await (
        await ctx.app.request('/api/books', { headers: adminHeaders })
      ).json()) as { items: Array<{ id: string; title: string }> };
      for (let i = 1; i <= 3; i++) {
        const found = afterScan.items.find((b) => b.title === `Cancel Book ${i}`);
        expect(found).toBeDefined();
        cancelBookIds.push(found!.id);
      }

      const cancelStartRes = await ctx.app.request('/api/books/batch/convert', {
        method: 'POST',
        headers: adminJsonHeaders,
        body: JSON.stringify({
          bookIds: cancelBookIds,
          format: 'opus',
          bitrate: '48k',
          mono: false,
          originalHandling: 'keep',
        }),
      });
      expect(cancelStartRes.status).toBe(202);
      const cancelJob = (await cancelStartRes.json()) as { jobId: string };

      const cancelReq = await ctx.app.request(`/api/books/batch/jobs/${cancelJob.jobId}/cancel`, {
        method: 'POST',
        headers: adminHeaders,
      });
      expect([200, 202]).toContain(cancelReq.status);

      const settledCancel = await ctx.deps.batchJobs.waitForJob(cancelJob.jobId);
      expect(settledCancel?.status).toBe('cancelled');
      // Last book in the batch must still have its untouched original MP3 file
      expect(existsSync(join(ctx.audiobooksDir, 'Cancel Author', 'Cancel Book 3', '01.mp3'))).toBe(
        true
      );
    }, 30_000);
  });

  describe('All 5 /api/books/:id/versions* HTTP routes and RBAC', () => {
    it('supports list, promote, delete (trash), restore, and purge with admin RBAC enforcement', async () => {
      ctx = createTestContext();
      const admin = await registerUser(ctx.app, 'admin');
      const regular = await registerUser(ctx.app, 'listener');
      const adminHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };
      const adminJsonHeaders = { ...adminHeaders, 'Content-Type': 'application/json' };
      const userHeaders = { Authorization: `Bearer ${regular.body.accessToken}` };

      await createMp3Fixture(join(ctx.audiobooksDir, 'VerAuthor', 'VerBook', '01.mp3'), {
        durationSec: 1.5,
        title: 'VerBook',
        album: 'VerBook',
        artist: 'VerAuthor',
      });
      await createMp3Fixture(join(ctx.audiobooksDir, 'VerAuthor', 'OtherBook', '01.mp3'), {
        durationSec: 1.5,
        title: 'OtherBook',
        album: 'OtherBook',
        artist: 'VerAuthor',
      });
      await ctx.app.request('/api/admin/scan', { method: 'POST', headers: adminHeaders });

      const booksList = (await (
        await ctx.app.request('/api/books', { headers: adminHeaders })
      ).json()) as { items: Array<{ id: string; title: string }> };
      const book = booksList.items.find((b) => b.title === 'VerBook')!;
      const otherBook = booksList.items.find((b) => b.title === 'OtherBook')!;

      // Convert VerBook with originalHandling: 'keep' to create 2 real versions
      const convRes = await ctx.app.request('/api/books/batch/convert', {
        method: 'POST',
        headers: adminJsonHeaders,
        body: JSON.stringify({
          bookIds: [book.id],
          format: 'm4b',
          bitrate: '64k',
          originalHandling: 'keep',
        }),
      });
      expect(convRes.status).toBe(202);
      const convJob = (await convRes.json()) as { jobId: string };
      const convDone = await ctx.deps.batchJobs.waitForJob(convJob.jobId);
      expect(convDone?.status).toBe('completed');

      // 1. GET /api/books/:id/versions (both admin and non-admin can list active versions; 404 on unknown book)
      expect(
        (await ctx.app.request(`/api/books/${MISSING_UUID}/versions`, { headers: adminHeaders }))
          .status
      ).toBe(404);

      const listAdmin = await ctx.app.request(`/api/books/${book.id}/versions`, {
        headers: adminHeaders,
      });
      expect(listAdmin.status).toBe(200);
      const listAdminBody = (await listAdmin.json()) as {
        versions: Array<{ id: string; isPrimary: boolean; trashedAt: string | null }>;
      };
      expect(listAdminBody.versions).toHaveLength(2);
      const primaryVer = listAdminBody.versions.find((v) => v.isPrimary)!;
      const altVer = listAdminBody.versions.find((v) => !v.isPrimary)!;

      const listUser = await ctx.app.request(`/api/books/${book.id}/versions`, {
        headers: userHeaders,
      });
      expect(listUser.status).toBe(200);
      expect(((await listUser.json()) as { versions: unknown[] }).versions).toHaveLength(2);

      // Non-admin 403 on ALL 4 version mutation endpoints
      expect(
        (
          await ctx.app.request(`/api/books/${book.id}/versions/${altVer.id}/promote`, {
            method: 'POST',
            headers: userHeaders,
          })
        ).status
      ).toBe(403);
      expect(
        (
          await ctx.app.request(`/api/books/${book.id}/versions/${altVer.id}`, {
            method: 'DELETE',
            headers: userHeaders,
          })
        ).status
      ).toBe(403);
      expect(
        (
          await ctx.app.request(`/api/books/${book.id}/versions/${altVer.id}/restore`, {
            method: 'POST',
            headers: userHeaders,
          })
        ).status
      ).toBe(403);
      expect(
        (
          await ctx.app.request(`/api/books/${book.id}/versions/${altVer.id}/purge`, {
            method: 'DELETE',
            headers: userHeaders,
          })
        ).status
      ).toBe(403);

      // 2. POST /api/books/:id/versions/:versionId/promote -> swaps primary
      const promoteRes = await ctx.app.request(
        `/api/books/${book.id}/versions/${altVer.id}/promote`,
        { method: 'POST', headers: adminHeaders }
      );
      expect(promoteRes.status).toBe(200);
      const promoteBody = (await promoteRes.json()) as {
        version: { id: string; isPrimary: boolean };
      };
      expect(promoteBody.version.id).toBe(altVer.id);
      expect(promoteBody.version.isPrimary).toBe(true);

      // 3. DELETE /api/books/:id/versions/:versionId -> moves old primary to recycle bin
      const deleteRes = await ctx.app.request(`/api/books/${book.id}/versions/${primaryVer.id}`, {
        method: 'DELETE',
        headers: adminHeaders,
      });
      expect(deleteRes.status).toBe(200);
      const deleteBody = (await deleteRes.json()) as {
        version: { id: string; trashedAt: string | null };
      };
      expect(deleteBody.version.id).toBe(primaryVer.id);
      expect(deleteBody.version.trashedAt).toBeTruthy();

      // Non-admin listing hides trashed versions while admin listing includes them
      const userAfterTrash = (await (
        await ctx.app.request(`/api/books/${book.id}/versions`, { headers: userHeaders })
      ).json()) as { versions: Array<{ id: string }> };
      expect(userAfterTrash.versions.map((v) => v.id)).toEqual([altVer.id]);

      const adminAfterTrash = (await (
        await ctx.app.request(`/api/books/${book.id}/versions`, { headers: adminHeaders })
      ).json()) as { versions: Array<{ id: string; trashedAt: string | null }> };
      expect(adminAfterTrash.versions).toHaveLength(2);
      expect(adminAfterTrash.versions.find((v) => v.id === primaryVer.id)?.trashedAt).toBeTruthy();

      // Cannot delete the sole remaining active version -> 400
      const deleteLastRes = await ctx.app.request(`/api/books/${book.id}/versions/${altVer.id}`, {
        method: 'DELETE',
        headers: adminHeaders,
      });
      expect(deleteLastRes.status).toBe(400);

      // 4. POST /api/books/:id/versions/:versionId/restore -> restores as non-primary alternate
      const restoreRes = await ctx.app.request(
        `/api/books/${book.id}/versions/${primaryVer.id}/restore`,
        { method: 'POST', headers: adminHeaders }
      );
      expect(restoreRes.status).toBe(200);
      const restoreBody = (await restoreRes.json()) as {
        version: { id: string; isPrimary: boolean; trashedAt: string | null };
      };
      expect(restoreBody.version.trashedAt).toBeNull();
      expect(restoreBody.version.isPrimary).toBe(false);

      // 5. Trash again -> cross-book purge rejected (404), own-book purge succeeds (200)
      expect(
        (
          await ctx.app.request(`/api/books/${book.id}/versions/${primaryVer.id}`, {
            method: 'DELETE',
            headers: adminHeaders,
          })
        ).status
      ).toBe(200);

      const crossBookPurge = await ctx.app.request(
        `/api/books/${otherBook.id}/versions/${primaryVer.id}/purge`,
        { method: 'DELETE', headers: adminHeaders }
      );
      expect(crossBookPurge.status).toBe(404);

      const purgeRes = await ctx.app.request(
        `/api/books/${book.id}/versions/${primaryVer.id}/purge`,
        { method: 'DELETE', headers: adminHeaders }
      );
      expect(purgeRes.status).toBe(200);
      const purgeBody = (await purgeRes.json()) as { deletedFiles: boolean; sizeBytes: number };
      expect(purgeBody.deletedFiles).toBe(true);
      expect(purgeBody.sizeBytes).toBeGreaterThan(0);

      const finalVersions = (await (
        await ctx.app.request(`/api/books/${book.id}/versions`, { headers: adminHeaders })
      ).json()) as { versions: Array<{ id: string }> };
      expect(finalVersions.versions.map((v) => v.id)).toEqual([altVer.id]);
    });
  });

  describe('Admin Recycle Bin HTTP routes (library, inbox, versions, previews, settings, async jobs & RBAC)', () => {
    it('covers all /api/admin/recycle-bin* routes including previews, covers, settings, restore, delete, and non-admin 403', async () => {
      ctx = createTestContext();
      const admin = await registerUser(ctx.app, 'admin');
      const regular = await registerUser(ctx.app, 'listener');
      const adminHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };
      const adminJsonHeaders = { ...adminHeaders, 'Content-Type': 'application/json' };
      const userHeaders = { Authorization: `Bearer ${regular.body.accessToken}` };
      const userJsonHeaders = { ...userHeaders, 'Content-Type': 'application/json' };

      // Setup 2 library books (one to recycle as a book, one to convert+recycle a version)
      await createMp3Fixture(join(ctx.audiobooksDir, 'BinAuthor', 'TrashedBook', '01.mp3'), {
        durationSec: 1.5,
        title: 'TrashedBook',
        album: 'TrashedBook',
        artist: 'BinAuthor',
      });
      await createMp3Fixture(join(ctx.audiobooksDir, 'BinAuthor', 'VersionedBook', '01.mp3'), {
        durationSec: 1.5,
        title: 'VersionedBook',
        album: 'VersionedBook',
        artist: 'BinAuthor',
      });
      await ctx.app.request('/api/admin/scan', { method: 'POST', headers: adminHeaders });

      const booksList = (await (
        await ctx.app.request('/api/books', { headers: adminHeaders })
      ).json()) as { items: Array<{ id: string; title: string; libraryId: string }> };
      const trashedBook = booksList.items.find((b) => b.title === 'TrashedBook')!;
      const versionedBook = booksList.items.find((b) => b.title === 'VersionedBook')!;

      // Recycle library book via batch/delete/start
      const trashBookRes = await ctx.app.request('/api/books/batch/delete/start', {
        method: 'POST',
        headers: adminJsonHeaders,
        body: JSON.stringify({ bookIds: [trashedBook.id], mode: 'recycle_bin' }),
      });
      expect(trashBookRes.status).toBe(202);
      const trashBookJob = (await trashBookRes.json()) as { jobId: string };
      const trashBookDone = await ctx.deps.batchJobs.waitForJob(trashBookJob.jobId);
      expect(trashBookDone?.status).toBe('completed');

      // Convert VersionedBook with originalHandling: 'recycle' to create a recycled version
      const convRes = await ctx.app.request('/api/books/batch/convert', {
        method: 'POST',
        headers: adminJsonHeaders,
        body: JSON.stringify({
          bookIds: [versionedBook.id],
          format: 'm4b',
          bitrate: '64k',
          originalHandling: 'recycle',
        }),
      });
      expect(convRes.status).toBe(202);
      const convJob = (await convRes.json()) as { jobId: string };
      await ctx.deps.batchJobs.waitForJob(convJob.jobId);

      // Setup inbox with 2 items (one with cover.jpg for preview/cover/stream, one to empty via delete/start)
      const inboxDir = join(ctx.rootDir, 'inbox');
      mkdirSync(join(inboxDir, 'RecycledInboxBook'), { recursive: true });
      mkdirSync(join(inboxDir, 'RecycledInboxBook2'), { recursive: true });
      await createMp3Fixture(join(inboxDir, 'RecycledInboxBook', '01.mp3'), {
        durationSec: 1.5,
        title: 'Inbox Audio',
      });
      await createCoverImage(join(inboxDir, 'RecycledInboxBook', 'cover.jpg'), 'green');
      await createMp3Fixture(join(inboxDir, 'RecycledInboxBook2', '01.mp3'), {
        durationSec: 1.0,
        title: 'Inbox Audio 2',
      });
      await ctx.app.request('/api/inbox/config', {
        method: 'PATCH',
        headers: adminJsonHeaders,
        body: JSON.stringify({ inboxPath: inboxDir, autoQuickMatch: false }),
      });

      const delInboxRes = await ctx.app.request('/api/inbox/delete', {
        method: 'POST',
        headers: adminJsonHeaders,
        body: JSON.stringify({
          mode: 'recycle_bin',
          items: [
            {
              sourceRelativePath: 'RecycledInboxBook',
              sourceKind: 'folder',
              title: 'Recycled Inbox Book',
              author: 'Inbox Author',
            },
            {
              sourceRelativePath: 'RecycledInboxBook2',
              sourceKind: 'folder',
              title: 'Recycled Inbox Book 2',
            },
          ],
        }),
      });
      expect(delInboxRes.status).toBe(200);
      const delInboxBody = (await delInboxRes.json()) as { recycledIds: string[] };
      const [inboxItemId1, inboxItemId2] = delInboxBody.recycledIds as [string, string];

      // 1. GET /api/admin/recycle-bin (all + source filter + pagination)
      const allBinRes = await ctx.app.request('/api/admin/recycle-bin', { headers: adminHeaders });
      expect(allBinRes.status).toBe(200);
      const allBin = (await allBinRes.json()) as {
        total: number;
        totalSizeBytes: number;
        retentionDays: number;
        items: Array<{ id: string; source: string }>;
      };
      expect(allBin.total).toBe(4);
      expect(allBin.totalSizeBytes).toBeGreaterThan(0);

      const pagedBin = (await (
        await ctx.app.request('/api/admin/recycle-bin?limit=2&offset=1', { headers: adminHeaders })
      ).json()) as { total: number; items: Array<{ id: string }> };
      expect(pagedBin.total).toBe(4);
      expect(pagedBin.items).toHaveLength(2);

      const versionOnlyBin = (await (
        await ctx.app.request('/api/admin/recycle-bin?source=version', { headers: adminHeaders })
      ).json()) as { items: Array<{ id: string; source: string }> };
      expect(versionOnlyBin.items).toHaveLength(1);
      const recycledVersionId = versionOnlyBin.items[0]!.id;

      // 2. Non-admin 403 across ALL admin recycle-bin endpoints
      const nonAdminChecks: Array<[string, RequestInit]> = [
        ['/api/admin/recycle-bin', { headers: userHeaders }],
        [
          '/api/admin/recycle-bin/restore',
          {
            method: 'POST',
            headers: userJsonHeaders,
            body: JSON.stringify({ bookIds: [trashedBook.id] }),
          },
        ],
        [
          '/api/admin/recycle-bin',
          {
            method: 'DELETE',
            headers: userJsonHeaders,
            body: JSON.stringify({ bookIds: [trashedBook.id] }),
          },
        ],
        [
          '/api/admin/recycle-bin/settings',
          {
            method: 'PATCH',
            headers: userJsonHeaders,
            body: JSON.stringify({ retentionDays: 14 }),
          },
        ],
        [
          '/api/admin/recycle-bin/restore/start',
          {
            method: 'POST',
            headers: userJsonHeaders,
            body: JSON.stringify({ bookIds: [trashedBook.id] }),
          },
        ],
        [
          '/api/admin/recycle-bin/delete/start',
          {
            method: 'POST',
            headers: userJsonHeaders,
            body: JSON.stringify({ bookIds: [trashedBook.id] }),
          },
        ],
        [`/api/admin/recycle-bin/inbox/${inboxItemId1}/stream`, { headers: userHeaders }],
        [`/api/admin/recycle-bin/inbox/${inboxItemId1}/playback`, { headers: userHeaders }],
        [`/api/admin/recycle-bin/inbox/${inboxItemId1}/cover`, { headers: userHeaders }],
        [`/api/admin/recycle-bin/versions/${recycledVersionId}/stream`, { headers: userHeaders }],
        [`/api/admin/recycle-bin/versions/${recycledVersionId}/playback`, { headers: userHeaders }],
        ['/api/admin/recycle-bin/versions', { headers: userHeaders }],
        [
          `/api/admin/recycle-bin/versions/${recycledVersionId}/restore`,
          { method: 'POST', headers: userHeaders },
        ],
        [
          `/api/admin/recycle-bin/versions/${recycledVersionId}`,
          { method: 'DELETE', headers: userHeaders },
        ],
      ];
      for (const [url, init] of nonAdminChecks) {
        const res = await ctx.app.request(url, init);
        expect(res.status).toBe(403);
      }

      // 3. PATCH /api/admin/recycle-bin/settings
      const settingsRes = await ctx.app.request('/api/admin/recycle-bin/settings', {
        method: 'PATCH',
        headers: adminJsonHeaders,
        body: JSON.stringify({ retentionDays: 14 }),
      });
      expect(settingsRes.status).toBe(200);
      expect((await settingsRes.json()) as { retentionDays: number }).toEqual({
        retentionDays: 14,
      });

      // 4. Recycled Inbox preview routes: playback, cover (+304), stream GET/HEAD/206/416/404
      const inboxPlaybackRes = await ctx.app.request(
        `/api/admin/recycle-bin/inbox/${inboxItemId1}/playback`,
        { headers: adminHeaders }
      );
      expect(inboxPlaybackRes.status).toBe(200);
      const inboxPlayback = (await inboxPlaybackRes.json()) as {
        id: string;
        tracks: Array<{ streamUrl: string }>;
      };
      expect(inboxPlayback.id).toBe(inboxItemId1);
      expect(inboxPlayback.tracks).toHaveLength(1);
      expect(inboxPlayback.tracks[0]!.streamUrl).toContain(
        `/api/admin/recycle-bin/inbox/${inboxItemId1}/stream`
      );

      expect(
        (
          await ctx.app.request(`/api/admin/recycle-bin/inbox/${MISSING_UUID}/playback`, {
            headers: adminHeaders,
          })
        ).status
      ).toBe(404);

      const inboxCoverRes = await ctx.app.request(
        `/api/admin/recycle-bin/inbox/${inboxItemId1}/cover`,
        { headers: adminHeaders }
      );
      expect(inboxCoverRes.status).toBe(200);
      expect(inboxCoverRes.headers.get('content-type')).toBe('image/jpeg');
      const coverEtag = inboxCoverRes.headers.get('etag');
      expect(coverEtag).toBeTruthy();
      expect((await inboxCoverRes.arrayBuffer()).byteLength).toBeGreaterThan(0);

      const inboxCover304 = await ctx.app.request(
        `/api/admin/recycle-bin/inbox/${inboxItemId1}/cover`,
        { headers: { ...adminHeaders, 'If-None-Match': coverEtag! } }
      );
      expect(inboxCover304.status).toBe(304);

      // Item 2 has no cover -> 404
      expect(
        (
          await ctx.app.request(`/api/admin/recycle-bin/inbox/${inboxItemId2}/cover`, {
            headers: adminHeaders,
          })
        ).status
      ).toBe(404);

      const inboxStreamHead = await ctx.app.request(
        `/api/admin/recycle-bin/inbox/${inboxItemId1}/stream?track=0`,
        { method: 'HEAD', headers: adminHeaders }
      );
      expect(inboxStreamHead.status).toBe(200);
      expect(inboxStreamHead.headers.get('content-type')).toBe('audio/mpeg');
      expect((await inboxStreamHead.arrayBuffer()).byteLength).toBe(0);

      const inboxStreamRange = await ctx.app.request(
        `/api/admin/recycle-bin/inbox/${inboxItemId1}/stream?track=0`,
        { headers: { ...adminHeaders, Range: 'bytes=0-63' } }
      );
      expect(inboxStreamRange.status).toBe(206);
      expect((await inboxStreamRange.arrayBuffer()).byteLength).toBe(64);

      const inboxStreamBadRange = await ctx.app.request(
        `/api/admin/recycle-bin/inbox/${inboxItemId1}/stream?track=0`,
        { headers: { ...adminHeaders, Range: 'bytes=99999999-' } }
      );
      expect(inboxStreamBadRange.status).toBe(416);

      expect(
        (
          await ctx.app.request(`/api/admin/recycle-bin/inbox/${inboxItemId1}/stream?track=99`, {
            headers: adminHeaders,
          })
        ).status
      ).toBe(404);

      // 5. Recycled Version preview & CRUD routes
      const listRecycledVersionsRes = await ctx.app.request('/api/admin/recycle-bin/versions', {
        headers: adminHeaders,
      });
      expect(listRecycledVersionsRes.status).toBe(200);
      const listRecycledVersions = (await listRecycledVersionsRes.json()) as {
        total: number;
        totalSizeBytes: number;
        items: Array<{ id: string; bookId: string }>;
      };
      expect(listRecycledVersions.total).toBe(1);
      expect(listRecycledVersions.totalSizeBytes).toBeGreaterThan(0);
      expect(listRecycledVersions.items[0]!.id).toBe(recycledVersionId);

      const verPlaybackRes = await ctx.app.request(
        `/api/admin/recycle-bin/versions/${recycledVersionId}/playback`,
        { headers: adminHeaders }
      );
      expect(verPlaybackRes.status).toBe(200);
      const verPlayback = (await verPlaybackRes.json()) as {
        id: string;
        tracks: Array<{ streamUrl: string }>;
      };
      expect(verPlayback.id).toBe(recycledVersionId);
      expect(verPlayback.tracks).toHaveLength(1);

      expect(
        (
          await ctx.app.request(`/api/admin/recycle-bin/versions/${MISSING_UUID}/playback`, {
            headers: adminHeaders,
          })
        ).status
      ).toBe(404);

      const verStreamHead = await ctx.app.request(
        `/api/admin/recycle-bin/versions/${recycledVersionId}/stream?track=0`,
        { method: 'HEAD', headers: adminHeaders }
      );
      expect(verStreamHead.status).toBe(200);
      expect((await verStreamHead.arrayBuffer()).byteLength).toBe(0);

      const verStreamRange = await ctx.app.request(
        `/api/admin/recycle-bin/versions/${recycledVersionId}/stream?track=0`,
        { headers: { ...adminHeaders, Range: 'bytes=0-31' } }
      );
      expect(verStreamRange.status).toBe(206);
      expect((await verStreamRange.arrayBuffer()).byteLength).toBe(32);

      // Restore version via admin route, then trash it again and purge via admin route
      const restoreVerRes = await ctx.app.request(
        `/api/admin/recycle-bin/versions/${recycledVersionId}/restore`,
        { method: 'POST', headers: adminHeaders }
      );
      expect(restoreVerRes.status).toBe(200);

      // Restoring an already-active (not recycled) version -> 404
      expect(
        (
          await ctx.app.request(`/api/admin/recycle-bin/versions/${recycledVersionId}/restore`, {
            method: 'POST',
            headers: adminHeaders,
          })
        ).status
      ).toBe(404);

      // Trash version again via book versions route, then purge via DELETE /api/admin/recycle-bin/versions/:versionId
      expect(
        (
          await ctx.app.request(`/api/books/${versionedBook.id}/versions/${recycledVersionId}`, {
            method: 'DELETE',
            headers: adminHeaders,
          })
        ).status
      ).toBe(200);

      const purgeVerRes = await ctx.app.request(
        `/api/admin/recycle-bin/versions/${recycledVersionId}`,
        { method: 'DELETE', headers: adminHeaders }
      );
      expect(purgeVerRes.status).toBe(200);
      expect((await purgeVerRes.json()) as { deletedFiles: boolean }).toMatchObject({
        deletedFiles: true,
      });

      expect(
        (
          await ctx.app.request(`/api/admin/recycle-bin/versions/${MISSING_UUID}`, {
            method: 'DELETE',
            headers: adminHeaders,
          })
        ).status
      ).toBe(404);

      // 6. POST /api/admin/recycle-bin/restore (sync restore library book)
      const syncRestoreRes = await ctx.app.request('/api/admin/recycle-bin/restore', {
        method: 'POST',
        headers: adminJsonHeaders,
        body: JSON.stringify({ bookIds: [trashedBook.id] }),
      });
      expect(syncRestoreRes.status).toBe(200);
      const syncRestore = (await syncRestoreRes.json()) as {
        restoredCount: number;
        restoredBookIds: string[];
      };
      expect(syncRestore.restoredCount).toBe(1);
      expect(syncRestore.restoredBookIds).toEqual([trashedBook.id]);

      // 7. POST /api/admin/recycle-bin/restore/start (async restore inbox item 1)
      const asyncRestoreRes = await ctx.app.request('/api/admin/recycle-bin/restore/start', {
        method: 'POST',
        headers: adminJsonHeaders,
        body: JSON.stringify({ bookIds: [inboxItemId1] }),
      });
      expect(asyncRestoreRes.status).toBe(202);
      const asyncRestoreJob = (await asyncRestoreRes.json()) as { jobId: string };
      const doneRestore = await ctx.deps.batchJobs.waitForJob(asyncRestoreJob.jobId);
      expect(doneRestore?.status).toBe('completed');
      expect(existsSync(join(inboxDir, 'RecycledInboxBook', '01.mp3'))).toBe(true);

      // 8. DELETE /api/admin/recycle-bin (specific bookIds) & POST /api/admin/recycle-bin/delete/start
      // Trash trashedBook again so we can test both sync DELETE and async delete/start
      const trashAgainRes = await ctx.app.request('/api/books/batch/delete/start', {
        method: 'POST',
        headers: adminJsonHeaders,
        body: JSON.stringify({ bookIds: [trashedBook.id], mode: 'recycle_bin' }),
      });
      expect(trashAgainRes.status).toBe(202);
      const trashAgainJob = (await trashAgainRes.json()) as { jobId: string };
      await ctx.deps.batchJobs.waitForJob(trashAgainJob.jobId);

      const syncDeleteBinRes = await ctx.app.request('/api/admin/recycle-bin?source=inbox', {
        method: 'DELETE',
        headers: adminJsonHeaders,
        body: JSON.stringify({}),
      });
      expect(syncDeleteBinRes.status).toBe(200);
      const syncDeleteBin = (await syncDeleteBinRes.json()) as {
        deletedCount: number;
        deletedBookIds: string[];
      };
      expect(syncDeleteBin.deletedCount).toBe(1);
      expect(syncDeleteBin.deletedBookIds).toEqual([inboxItemId2]);

      const asyncDeleteBinRes = await ctx.app.request('/api/admin/recycle-bin/delete/start', {
        method: 'POST',
        headers: adminJsonHeaders,
        body: JSON.stringify({ bookIds: [trashedBook.id] }),
      });
      expect(asyncDeleteBinRes.status).toBe(202);
      const asyncDeleteJob = (await asyncDeleteBinRes.json()) as { jobId: string };
      const doneDelete = await ctx.deps.batchJobs.waitForJob(asyncDeleteJob.jobId);
      expect(doneDelete?.status).toBe('completed');

      const finalBin = (await (
        await ctx.app.request('/api/admin/recycle-bin', { headers: adminHeaders })
      ).json()) as { total: number };
      expect(finalBin.total).toBe(0);
    });
  });

  describe('progress.ts & bookmarks.ts boundary and regression cases', () => {
    it('remaps stale/null trackId via overallPositionSec, rejects trashed/invalid preferredVersionId, persists audio overrides across GET /books/:id and GET /books, and handles BUG-3 stale bookmark trackId fallback', async () => {
      ctx = createTestContext();
      const admin = await registerUser(ctx.app, 'admin');
      const adminHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };
      const adminJsonHeaders = { ...adminHeaders, 'Content-Type': 'application/json' };

      const bookDir = join(ctx.audiobooksDir, 'ProgAuthor', 'MultiTrackBook');
      await createMp3Fixture(join(bookDir, '01.mp3'), {
        durationSec: 2.0,
        frequency: 440,
        title: 'Part 1',
        album: 'MultiTrackBook',
        artist: 'ProgAuthor',
      });
      await createMp3Fixture(join(bookDir, '02.mp3'), {
        durationSec: 2.0,
        frequency: 520,
        title: 'Part 2',
        album: 'MultiTrackBook',
        artist: 'ProgAuthor',
      });
      await ctx.app.request('/api/admin/scan', { method: 'POST', headers: adminHeaders });

      const listRes = await ctx.app.request('/api/books', { headers: adminHeaders });
      const listBody = (await listRes.json()) as { items: Array<{ id: string }> };
      const bookId = listBody.items[0]!.id;

      const detailRes = await ctx.app.request(`/api/books/${bookId}`, { headers: adminHeaders });
      const detail = (await detailRes.json()) as {
        tracks: Array<{ id: string; durationSec: number }>;
      };
      expect(detail.tracks).toHaveLength(2);
      const track1 = detail.tracks[0]!;
      const track2 = detail.tracks[1]!;

      // 1. Stale trackId WITHOUT overallPositionSec -> 400
      const staleNoOverall = await ctx.app.request(`/api/books/${bookId}/progress`, {
        method: 'PUT',
        headers: adminJsonHeaders,
        body: JSON.stringify({
          trackId: MISSING_UUID,
          positionSec: 0.5,
        }),
      });
      expect(staleNoOverall.status).toBe(400);

      // 2. Stale trackId + valid overallPositionSec -> 200 remapped onto Track 2
      const targetOverall1 = track1.durationSec + 0.6;
      const staleWithOverall = await ctx.app.request(`/api/books/${bookId}/progress`, {
        method: 'PUT',
        headers: adminJsonHeaders,
        body: JSON.stringify({
          trackId: MISSING_UUID,
          positionSec: 0.1,
          overallPositionSec: targetOverall1,
        }),
      });
      expect(staleWithOverall.status).toBe(200);
      const staleBody = (await staleWithOverall.json()) as {
        applied: boolean;
        progress: { trackId: string | null; positionSec: number; overallPositionSec: number };
      };
      expect(staleBody.applied).toBe(true);
      expect(staleBody.progress.trackId).toBe(track2.id);
      expect(staleBody.progress.positionSec).toBeCloseTo(0.6, 2);
      expect(staleBody.progress.overallPositionSec).toBeCloseTo(targetOverall1, 2);

      // 3. trackId: null + overallPositionSec > 0 -> 200 remapped onto Track 2
      const targetOverall2 = track1.durationSec + 0.9;
      const nullTrackRes = await ctx.app.request(`/api/books/${bookId}/progress`, {
        method: 'PUT',
        headers: adminJsonHeaders,
        body: JSON.stringify({
          trackId: null,
          positionSec: 0,
          overallPositionSec: targetOverall2,
          updatedAt: new Date(Date.now() + 2_000).toISOString(),
        }),
      });
      expect(nullTrackRes.status).toBe(200);
      const nullTrackBody = (await nullTrackRes.json()) as {
        applied: boolean;
        progress: { trackId: string | null; positionSec: number; overallPositionSec: number };
      };
      expect(nullTrackBody.applied).toBe(true);
      expect(nullTrackBody.progress.trackId).toBe(track2.id);
      expect(nullTrackBody.progress.positionSec).toBeCloseTo(0.9, 2);

      // 4. preferredVersionId pointing to a trashed or invalid version -> 400
      const invalidVerRes = await ctx.app.request(`/api/books/${bookId}/progress`, {
        method: 'PUT',
        headers: adminJsonHeaders,
        body: JSON.stringify({
          trackId: track1.id,
          positionSec: 0.5,
          preferredVersionId: MISSING_UUID,
          updatedAt: new Date(Date.now() + 3_000).toISOString(),
        }),
      });
      expect(invalidVerRes.status).toBe(400);

      // Seed a trashed book_versions row for this book and verify 400
      const nowIso = new Date().toISOString();
      const trashedVerId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
      ctx.deps.db
        .insert(bookVersions)
        .values({
          id: trashedVerId,
          bookId,
          label: 'Trashed M4B',
          format: 'm4b',
          isPrimary: false,
          trackCount: 1,
          totalSizeBytes: 100,
          durationSec: 4,
          trashedAt: nowIso,
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        .run();

      const trashedVerRes = await ctx.app.request(`/api/books/${bookId}/progress`, {
        method: 'PUT',
        headers: adminJsonHeaders,
        body: JSON.stringify({
          trackId: track1.id,
          positionSec: 0.5,
          preferredVersionId: trashedVerId,
          updatedAt: new Date(Date.now() + 4_000).toISOString(),
        }),
      });
      expect(trashedVerRes.status).toBe(400);

      // 5. Non-null per-book audio override persistence returned identically on PUT, GET /books/:id, and GET /books
      const overrides = {
        playbackRate: 1.35,
        volumeBoostDb: 6,
        autoNormalizeEnabled: true,
        drcEnabled: true,
        eqPreset: 'custom' as const,
        eqBands: [2, 1, 0, -1, 3],
      };

      const saveOverridesRes = await ctx.app.request(`/api/books/${bookId}/progress`, {
        method: 'PUT',
        headers: adminJsonHeaders,
        body: JSON.stringify({
          trackId: track1.id,
          positionSec: 0.75,
          ...overrides,
          updatedAt: new Date(Date.now() + 5_000).toISOString(),
        }),
      });
      expect(saveOverridesRes.status).toBe(200);
      const saveOverridesBody = (await saveOverridesRes.json()) as {
        progress: Record<string, unknown>;
      };

      const detailAfter = (await (
        await ctx.app.request(`/api/books/${bookId}`, { headers: adminHeaders })
      ).json()) as { progress: Record<string, unknown> };

      const listAfter = (await (
        await ctx.app.request('/api/books', { headers: adminHeaders })
      ).json()) as { items: Array<{ id: string; progress: Record<string, unknown> }> };
      const listItem = listAfter.items.find((b) => b.id === bookId)!;

      const deltaAfter = (await (
        await ctx.app.request('/api/progress', { headers: adminHeaders })
      ).json()) as { items: Array<Record<string, unknown>> };
      const deltaItem = deltaAfter.items.find((p) => p.bookId === bookId)!;

      for (const source of [
        saveOverridesBody.progress,
        detailAfter.progress,
        listItem.progress,
        deltaItem,
      ]) {
        expect(source.playbackRate).toBe(overrides.playbackRate);
        expect(source.volumeBoostDb).toBe(overrides.volumeBoostDb);
        expect(source.autoNormalizeEnabled).toBe(overrides.autoNormalizeEnabled);
        expect(source.drcEnabled).toBe(overrides.drcEnabled);
        expect(source.eqPreset).toBe(overrides.eqPreset);
        expect(source.eqBands).toEqual(overrides.eqBands);
      }

      // 6. BUG-3 regression on POST /api/books/:id/bookmarks:
      // Stale trackId + valid timeSec succeeds by falling back to timeSec
      const bmTargetTime = Math.round((track1.durationSec + 0.55) * 100) / 100;
      const bmFallbackRes = await ctx.app.request(`/api/books/${bookId}/bookmarks`, {
        method: 'POST',
        headers: adminJsonHeaders,
        body: JSON.stringify({
          trackId: MISSING_UUID,
          positionSec: 0.1,
          timeSec: bmTargetTime,
          title: 'Recovered After Conversion',
        }),
      });
      expect(bmFallbackRes.status).toBe(201);
      const bmFallbackBody = (await bmFallbackRes.json()) as {
        bookmark: { trackId: string | null; positionSec: number; timeSec: number; title: string };
      };
      expect(bmFallbackBody.bookmark.trackId).toBe(track2.id);
      expect(bmFallbackBody.bookmark.positionSec).toBeCloseTo(0.55, 2);
      expect(bmFallbackBody.bookmark.timeSec).toBeCloseTo(bmTargetTime, 2);
      expect(bmFallbackBody.bookmark.title).toBe('Recovered After Conversion');

      // Stale trackId WITHOUT timeSec still returns 400
      const bmStaleNoTime = await ctx.app.request(`/api/books/${bookId}/bookmarks`, {
        method: 'POST',
        headers: adminJsonHeaders,
        body: JSON.stringify({
          trackId: MISSING_UUID,
          positionSec: 0.5,
          title: 'Should Reject',
        }),
      });
      expect(bmStaleNoTime.status).toBe(400);

      // Verify DB tracks & books remain healthy
      expect(ctx.deps.db.select().from(books).where(eq(books.id, bookId)).get()).toBeTruthy();
      expect(ctx.deps.db.select().from(tracks).where(eq(tracks.bookId, bookId)).all()).toHaveLength(
        2
      );
      expect(statSync(join(bookDir, '01.mp3')).size).toBeGreaterThan(0);
    });
  });
});
