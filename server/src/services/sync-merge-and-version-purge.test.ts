import { describe, expect, it } from 'bun:test';
import { eq } from 'drizzle-orm';
import { createTestContext, registerUser } from '../../tests/helpers/test-app';
import {
  books,
  bookVersions,
  libraries,
  libraryFolders,
  listeningSessions,
  progress,
  tracks,
  userNotes,
} from '../db/schema';
import { purgeBookVersion } from './book-versions';
import { exportUserData, importUserData } from './user-data-sync';
import { writeSyncBookCoverBytes } from './user-data-sync-assets';

function getDefaultLibAndFolder(ctx: ReturnType<typeof createTestContext>) {
  const lib = ctx.deps.db.select().from(libraries).get()!;
  const folder = ctx.deps.db.select().from(libraryFolders).get()!;
  return { libraryId: lib.id, folderId: folder.id };
}

describe('sync merge, cover validation, and version purge progress remap', () => {
  it('S5: Extended listening session updates in-place during Smart Merge instead of freezing', async () => {
    const srcCtx = createTestContext();
    const dstCtx = createTestContext();
    try {
      const srcAdmin = await registerUser(srcCtx.app, 'admin', 'AdminPass123!');
      const dstAdmin = await registerUser(dstCtx.app, 'admin', 'AdminPass123!');
      const t1 = '2026-12-19T10:00:00.000Z';
      const t2 = '2026-12-19T10:10:00.000Z';
      const t3 = '2026-12-19T11:00:00.000Z';

      // Initial 10-minute session synced to dst
      srcCtx.deps.db
        .insert(listeningSessions)
        .values({
          id: 'sess-1',
          userId: srcAdmin.body.user.id,
          bookId: null,
          libraryId: null,
          bookTitle: 'Long Book',
          bookAuthor: 'Author',
          startedAt: t1,
          endedAt: t2,
          timeListeningSec: 600,
          startPositionSec: 0,
          endPositionSec: 600,
          playbackRate: 1,
          createdAt: t1,
          updatedAt: t2,
        })
        .run();

      const snap1 = await exportUserData(srcCtx.deps, srcAdmin.body.user.id, {
        categories: ['listeningSessions'],
      });
      await importUserData(dstCtx.deps, dstAdmin.body.user.id, snap1, {
        mode: 'merge',
        categories: ['listeningSessions'],
      });

      // Session extended in-place to 60 minutes on src
      srcCtx.deps.db
        .update(listeningSessions)
        .set({
          endedAt: t3,
          timeListeningSec: 3600,
          endPositionSec: 3600,
          updatedAt: t3,
        })
        .where(eq(listeningSessions.id, 'sess-1'))
        .run();

      const snap2 = await exportUserData(srcCtx.deps, srcAdmin.body.user.id, {
        categories: ['listeningSessions'],
      });
      const res2 = await importUserData(dstCtx.deps, dstAdmin.body.user.id, snap2, {
        mode: 'merge',
        categories: ['listeningSessions'],
      });
      expect(res2.stats.listeningSessions?.updated).toBe(1);

      const dstRow = dstCtx.deps.db
        .select()
        .from(listeningSessions)
        .where(eq(listeningSessions.id, 'sess-1'))
        .get()!;
      expect(dstRow.timeListeningSec).toBe(3600);
      expect(dstRow.endedAt).toBe(t3);
    } finally {
      srcCtx.cleanup();
      dstCtx.cleanup();
    }
  });

  it('S6: Cleared personal notes are not resurrected by older peer notes and empty notes are idempotent', async () => {
    const srcCtx = createTestContext();
    const dstCtx = createTestContext();
    try {
      const srcAdmin = await registerUser(srcCtx.app, 'admin', 'AdminPass123!');
      const dstAdmin = await registerUser(dstCtx.app, 'admin', 'AdminPass123!');

      // Source has older non-empty notes; destination intentionally cleared notes later
      srcCtx.deps.db
        .insert(userNotes)
        .values({
          userId: srcAdmin.body.user.id,
          content: 'Old deleted note',
          updatedAt: '2026-01-01T00:00:00.000Z',
        })
        .run();
      dstCtx.deps.db
        .insert(userNotes)
        .values({
          userId: dstAdmin.body.user.id,
          content: '',
          updatedAt: '2026-12-19T12:00:00.000Z',
        })
        .run();

      const snap = await exportUserData(srcCtx.deps, srcAdmin.body.user.id, {
        categories: ['notes'],
      });
      const res = await importUserData(dstCtx.deps, dstAdmin.body.user.id, snap, {
        mode: 'merge',
        categories: ['notes'],
      });
      expect(res.stats.notes?.skipped).toBe(1);
      expect(res.stats.notes?.updated).toBe(0);

      const dstNote = dstCtx.deps.db
        .select()
        .from(userNotes)
        .where(eq(userNotes.userId, dstAdmin.body.user.id))
        .get()!;
      expect(dstNote.content).toBe('');
    } finally {
      srcCtx.cleanup();
      dstCtx.cleanup();
    }
  });

  it('S8: writeSyncBookCoverBytes rejects non-image/corrupt bytes', async () => {
    const ctx = createTestContext();
    try {
      const { libraryId, folderId } = getDefaultLibAndFolder(ctx);
      const nowIso = new Date().toISOString();
      ctx.deps.db
        .insert(books)
        .values({
          id: 'b-cover-test',
          libraryId,
          folderId,
          title: 'Cover Test',
          relativePath: 'Cover Test',
          durationSec: 100,
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        .run();

      const corrupt = new TextEncoder().encode('<html>502 Bad Gateway</html>');
      const result = await writeSyncBookCoverBytes(ctx.deps, 'b-cover-test', corrupt);
      expect(result).toBeNull();
    } finally {
      ctx.cleanup();
    }
  });

  it('P4: purgeBookVersion remaps multi-track user progress onto active version before deleting tracks', async () => {
    const ctx = createTestContext();
    try {
      const admin = await registerUser(ctx.app, 'admin', 'AdminPass123!');
      const { libraryId, folderId } = getDefaultLibAndFolder(ctx);
      const nowIso = new Date().toISOString();

      ctx.deps.db
        .insert(books)
        .values({
          id: 'b-purge',
          libraryId,
          folderId,
          title: 'Purge Test',
          relativePath: 'Purge Test',
          durationSec: 3600,
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        .run();

      ctx.deps.db
        .insert(bookVersions)
        .values([
          {
            id: 'v-m4b',
            bookId: 'b-purge',
            label: 'M4B',
            format: 'm4b',
            isPrimary: true,
            durationSec: 3600,
            totalSizeBytes: 900,
            createdAt: nowIso,
            updatedAt: nowIso,
          },
          {
            id: 'v-mp3-trashed',
            bookId: 'b-purge',
            label: 'MP3',
            format: 'mp3',
            isPrimary: false,
            trashedAt: nowIso,
            durationSec: 3600,
            totalSizeBytes: 1000,
            createdAt: nowIso,
            updatedAt: nowIso,
          },
        ])
        .run();

      ctx.deps.db
        .insert(tracks)
        .values([
          {
            id: 't-m4b-0',
            bookId: 'b-purge',
            versionId: 'v-m4b',
            trackIndex: 0,
            filename: 'book.m4b',
            relativePath: 'Purge Test/book.m4b',
            durationSec: 3600,
            sizeBytes: 900,
            mimeType: 'audio/mp4',
            fingerprint: 'fp-m4b',
            mtimeMs: Date.now(),
            createdAt: nowIso,
            updatedAt: nowIso,
          },
          {
            id: 't-mp3-0',
            bookId: 'b-purge',
            versionId: 'v-mp3-trashed',
            trackIndex: 0,
            filename: '01.mp3',
            relativePath: '.recycle-bin/v/01.mp3',
            durationSec: 1800,
            sizeBytes: 500,
            mimeType: 'audio/mpeg',
            fingerprint: 'fp-mp3-0',
            mtimeMs: Date.now(),
            createdAt: nowIso,
            updatedAt: nowIso,
          },
          {
            id: 't-mp3-1',
            bookId: 'b-purge',
            versionId: 'v-mp3-trashed',
            trackIndex: 1,
            filename: '02.mp3',
            relativePath: '.recycle-bin/v/02.mp3',
            durationSec: 1800,
            sizeBytes: 500,
            mimeType: 'audio/mpeg',
            fingerprint: 'fp-mp3-1',
            mtimeMs: Date.now(),
            createdAt: nowIso,
            updatedAt: nowIso,
          },
        ])
        .run();

      // User progress is on MP3 Track 2 at 120s (overall = 1920s)
      ctx.deps.db
        .insert(progress)
        .values({
          userId: admin.body.user.id,
          bookId: 'b-purge',
          trackId: 't-mp3-1',
          positionSec: 120,
          isFinished: false,
          clientUpdatedAt: nowIso,
          serverUpdatedAt: nowIso,
        })
        .run();

      purgeBookVersion(ctx.deps.db, 'v-mp3-trashed');

      const after = ctx.deps.db
        .select()
        .from(progress)
        .where(eq(progress.bookId, 'b-purge'))
        .get()!;
      expect(after.trackId).toBe('t-m4b-0');
      expect(after.positionSec).toBe(1920);
    } finally {
      ctx.cleanup();
    }
  });
});
