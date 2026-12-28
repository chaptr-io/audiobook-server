import { describe, expect, test } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { books, libraries, libraryFolders, tracks } from '../src/db/schema';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

async function jsonReq(
  ctx: TestContext,
  method: string,
  path: string,
  token: string,
  body?: unknown
) {
  const res = await ctx.app.request(path, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

async function waitForJobTerminal(ctx: TestContext, token: string, jobId: string) {
  for (let i = 0; i < 60; i++) {
    const res = await jsonReq(ctx, 'GET', `/api/books/batch/jobs/${jobId}`, token);
    if (
      res.status === 200 &&
      (res.body.status === 'completed' ||
        res.body.status === 'failed' ||
        res.body.status === 'cancelled')
    ) {
      return res.body;
    }
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`Timed out waiting for job ${jobId}`);
}

describe('recycle bin batch delete & restore-by-batch routes', () => {
  test('POST /api/books/batch/delete/start tags recycleBatchId + label and POST /api/admin/recycle-bin/restore/start restores by batchId', async () => {
    const ctx = createTestContext();
    try {
      const admin = await registerUser(ctx.app, 'admin', 'password1234', 'Web');
      const token = admin.body.accessToken as string;
      const defaultLib = ctx.deps.db.select().from(libraries).get()!;
      const folder = ctx.deps.db.select().from(libraryFolders).get()!;
      const now = new Date().toISOString();

      const b1Id = crypto.randomUUID();
      const b2Id = crypto.randomUUID();
      for (const [id, title, rel] of [
        [b1Id, 'Book One', 'Author A/Book One'],
        [b2Id, 'Book Two', 'Author A/Book Two'],
      ] as const) {
        const absDir = join(folder.fullPath, rel);
        mkdirSync(absDir, { recursive: true });
        writeFileSync(join(absDir, '01.mp3'), 'audio');
        ctx.deps.db
          .insert(books)
          .values({
            id,
            libraryId: defaultLib.id,
            folderId: folder.id,
            title,
            author: 'Author A',
            relativePath: rel,
            durationSec: 60,
            createdAt: now,
            updatedAt: now,
          })
          .run();
        ctx.deps.db
          .insert(tracks)
          .values({
            id: crypto.randomUUID(),
            bookId: id,
            folderId: folder.id,
            trackIndex: 0,
            filename: '01.mp3',
            relativePath: `${rel}/01.mp3`,
            mimeType: 'audio/mpeg',
            durationSec: 60,
            sizeBytes: 5,
            mtimeMs: Date.now(),
            fingerprint: `fp-${id}`,
            createdAt: now,
            updatedAt: now,
          })
          .run();
      }

      const delStart = await jsonReq(ctx, 'POST', '/api/books/batch/delete/start', token, {
        bookIds: [b1Id, b2Id],
        mode: 'recycle_bin',
        batchLabel: 'Author: Author A',
      });
      expect(delStart.status).toBe(202);
      const delDone = await waitForJobTerminal(ctx, token, delStart.body.jobId as string);
      expect(delDone.status).toBe('completed');
      expect(delDone.succeededCount).toBe(2);
      expect(typeof delDone.recycleBatchId).toBe('string');
      expect(delDone.recycleBatchLabel).toBe('Author: Author A');

      const binRes = await jsonReq(ctx, 'GET', '/api/admin/recycle-bin', token);
      expect(binRes.status).toBe(200);
      const binItems = binRes.body.items as Array<Record<string, unknown>>;
      expect(binItems).toHaveLength(2);
      expect(binItems[0]?.trashedBatchId).toBe(delDone.recycleBatchId);
      expect(binItems[0]?.trashedBatchLabel).toBe('Author: Author A');

      const restoreStart = await jsonReq(
        ctx,
        'POST',
        '/api/admin/recycle-bin/restore/start',
        token,
        { batchId: delDone.recycleBatchId }
      );
      expect(restoreStart.status).toBe(202);
      const restoreDone = await waitForJobTerminal(ctx, token, restoreStart.body.jobId as string);
      expect(restoreDone.status).toBe('completed');
      expect(restoreDone.succeededCount).toBe(2);

      // Calling restore-by-batch again after all items are restored returns 404
      const secondRestore = await jsonReq(
        ctx,
        'POST',
        '/api/admin/recycle-bin/restore/start',
        token,
        { batchId: delDone.recycleBatchId }
      );
      expect(secondRestore.status).toBe(404);
    } finally {
      ctx.cleanup();
    }
  });
});
