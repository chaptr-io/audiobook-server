import { describe, expect, it } from 'bun:test';
import { eq } from 'drizzle-orm';
import { createTestContext, registerUser } from '../../tests/helpers/test-app';
import {
  bookmarks,
  books,
  bookVersions,
  libraries,
  libraryFolders,
  progress,
  tracks,
} from '../db/schema';
import { CONVERT_TMP_PREFIX, isInternalTempName } from '../lib/temp-names';
import { exportUserData, importUserData } from './user-data-sync';

function getDefaultLibAndFolder(ctx: ReturnType<typeof createTestContext>) {
  const lib = ctx.deps.db.select().from(libraries).get()!;
  const folder = ctx.deps.db.select().from(libraryFolders).get()!;
  return { libraryId: lib.id, folderId: folder.id };
}

describe('progress remapping and Smart Merge sync integrity', () => {
  it('B1: CONVERT_TMP_PREFIX is non-dot and recognized by isInternalTempName', () => {
    expect(CONVERT_TMP_PREFIX.startsWith('.')).toBe(false);
    expect(isInternalTempName(`${CONVERT_TMP_PREFIX}abc123.m4b`)).toBe(true);
  });

  it('P1: PUT /books/:id/progress remaps stale trackId using overallPositionSec onto active version', async () => {
    const ctx = createTestContext();
    try {
      const admin = await registerUser(ctx.app, 'admin', 'AdminPass123!');
      const { libraryId, folderId } = getDefaultLibAndFolder(ctx);
      const nowIso = new Date().toISOString();

      // Create a single-file M4B book (converted from a 2-track MP3 whose tracks were purged)
      const bookId = '00000000-0000-4000-8000-000000000001';
      const versionId = '00000000-0000-4000-8000-000000000010';
      const m4bTrackId = '00000000-0000-4000-8000-000000000011';
      const staleMp3TrackId = '00000000-0000-4000-8000-000000000099';

      ctx.deps.db
        .insert(books)
        .values({
          id: bookId,
          libraryId,
          folderId,
          title: 'Converted Book',
          author: 'Author One',
          relativePath: 'Converted Book',
          durationSec: 7200,
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        .run();

      ctx.deps.db
        .insert(bookVersions)
        .values({
          id: versionId,
          bookId,
          label: 'M4B',
          format: 'm4b',
          isPrimary: true,
          durationSec: 7200,
          totalSizeBytes: 1000,
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        .run();

      ctx.deps.db
        .insert(tracks)
        .values({
          id: m4bTrackId,
          bookId,
          versionId,
          trackIndex: 0,
          filename: 'book.m4b',
          relativePath: 'Converted Book/book.m4b',
          durationSec: 7200,
          sizeBytes: 1000,
          mimeType: 'audio/mp4',
          fingerprint: 'fp-m4b-1',
          mtimeMs: Date.now(),
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        .run();

      // Offline client syncs stale MP3 Track 2 (positionSec = 120, overallPositionSec = 3720)
      const res = await ctx.app.request(`/api/books/${bookId}/progress`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${admin.body.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          trackId: staleMp3TrackId,
          positionSec: 120,
          overallPositionSec: 3720,
          isFinished: false,
          updatedAt: nowIso,
        }),
      });

      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        applied: boolean;
        progress: { trackId: string | null; positionSec: number; overallPositionSec: number };
      };
      expect(body.applied).toBe(true);
      expect(body.progress.trackId).toBe(m4bTrackId);
      expect(body.progress.positionSec).toBe(3720);
      expect(body.progress.overallPositionSec).toBe(3720);
    } finally {
      ctx.cleanup();
    }
  });

  it('P3: POST /books/:id/bookmarks scopes duration accumulation to the target track version', async () => {
    const ctx = createTestContext();
    try {
      const admin = await registerUser(ctx.app, 'admin', 'AdminPass123!');
      const { libraryId, folderId } = getDefaultLibAndFolder(ctx);
      const nowIso = new Date().toISOString();

      const bookId = '00000000-0000-4000-8000-000000000002';
      const v1Id = '00000000-0000-4000-8000-000000000020';
      const v2Id = '00000000-0000-4000-8000-000000000021';
      const v1Track0 = '00000000-0000-4000-8000-000000000201';
      const v1Track1 = '00000000-0000-4000-8000-000000000202';
      const v2Track0 = '00000000-0000-4000-8000-000000000203';

      ctx.deps.db
        .insert(books)
        .values({
          id: bookId,
          libraryId,
          folderId,
          title: 'Multi-Version Book',
          author: 'Author Two',
          relativePath: 'Multi-Version Book',
          durationSec: 3600,
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        .run();

      ctx.deps.db
        .insert(bookVersions)
        .values([
          {
            id: v1Id,
            bookId,
            label: 'MP3',
            format: 'mp3',
            isPrimary: true,
            durationSec: 3600,
            totalSizeBytes: 1000,
            createdAt: nowIso,
            updatedAt: nowIso,
          },
          {
            id: v2Id,
            bookId,
            label: 'M4B',
            format: 'm4b',
            isPrimary: false,
            durationSec: 3600,
            totalSizeBytes: 900,
            createdAt: nowIso,
            updatedAt: nowIso,
          },
        ])
        .run();

      ctx.deps.db
        .insert(tracks)
        .values([
          {
            id: v1Track0,
            bookId,
            versionId: v1Id,
            trackIndex: 0,
            filename: '01.mp3',
            relativePath: 'Multi-Version Book/01.mp3',
            durationSec: 1800,
            sizeBytes: 500,
            mimeType: 'audio/mpeg',
            fingerprint: 'fp-v1-t0',
            mtimeMs: Date.now(),
            createdAt: nowIso,
            updatedAt: nowIso,
          },
          {
            id: v1Track1,
            bookId,
            versionId: v1Id,
            trackIndex: 1,
            filename: '02.mp3',
            relativePath: 'Multi-Version Book/02.mp3',
            durationSec: 1800,
            sizeBytes: 500,
            mimeType: 'audio/mpeg',
            fingerprint: 'fp-v1-t0',
            mtimeMs: Date.now(),
            createdAt: nowIso,
            updatedAt: nowIso,
          },
          {
            id: v2Track0,
            bookId,
            versionId: v2Id,
            trackIndex: 0,
            filename: 'book.m4b',
            relativePath: 'Multi-Version Book/.versions/v2/book.m4b',
            durationSec: 3600,
            sizeBytes: 900,
            mimeType: 'audio/mp4',
            fingerprint: 'fp-v2-t0',
            mtimeMs: Date.now(),
            createdAt: nowIso,
            updatedAt: nowIso,
          },
        ])
        .run();

      // Create bookmark on v1Track1 at 100s -> timeSec should be 1800 + 100 = 1900 (NOT 1800 + 3600 + 100 = 5500!)
      const res = await ctx.app.request(`/api/books/${bookId}/bookmarks`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${admin.body.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          trackId: v1Track1,
          positionSec: 100,
          title: 'Key moment',
        }),
      });

      expect(res.status).toBe(201);
      const body = (await res.json()) as { bookmark: { timeSec: number; trackId: string } };
      expect(body.bookmark.trackId).toBe(v1Track1);
      expect(body.bookmark.timeSec).toBe(1900);

      // Verify stored row in DB
      const row = ctx.deps.db.select().from(bookmarks).where(eq(bookmarks.bookId, bookId)).get()!;
      expect(row.timeSec).toBe(1900);
    } finally {
      ctx.cleanup();
    }
  });

  it('S1: Uncurated raw scan on a newer peer does not overwrite curated bookMetadata in Smart Merge', async () => {
    const prodCtx = createTestContext();
    const newPeerCtx = createTestContext();
    try {
      const prodAdmin = await registerUser(prodCtx.app, 'admin', 'AdminPass123!');
      const peerAdmin = await registerUser(newPeerCtx.app, 'admin', 'AdminPass123!');
      const prodLoc = getDefaultLibAndFolder(prodCtx);
      const peerLoc = getDefaultLibAndFolder(newPeerCtx);

      const oldCuratedIso = '2026-01-01T00:00:00.000Z';
      const newerRawScanIso = '2026-12-19T12:00:00.000Z';

      // Production has older curated/matched metadata
      prodCtx.deps.db
        .insert(books)
        .values({
          id: 'prod-b1',
          libraryId: prodLoc.libraryId,
          folderId: prodLoc.folderId,
          title: 'Curated Title',
          author: 'Curated Author',
          description: 'Curated Audible description',
          asin: 'B0CURATED1',
          matchedSource: 'audible',
          matchedMethod: 'asin',
          matchedAt: oldCuratedIso,
          metadataUpdatedAt: oldCuratedIso,
          relativePath: 'Author/Book',
          durationSec: 3600,
          createdAt: oldCuratedIso,
          updatedAt: oldCuratedIso,
        })
        .run();

      // New peer just scanned the same folder (newer updatedAt, no match/curation)
      newPeerCtx.deps.db
        .insert(books)
        .values({
          id: 'peer-b1',
          libraryId: peerLoc.libraryId,
          folderId: peerLoc.folderId,
          title: 'Raw ID3 Title',
          author: 'Curated Author',
          description: null,
          asin: 'B0CURATED1',
          matchedSource: null,
          matchedMethod: null,
          matchedAt: null,
          metadataUpdatedAt: null,
          relativePath: 'Author/Book',
          durationSec: 3600,
          createdAt: newerRawScanIso,
          updatedAt: newerRawScanIso,
        })
        .run();

      const peerSnapshot = await exportUserData(newPeerCtx.deps, peerAdmin.body.user.id, {
        categories: ['bookMetadata'],
      });
      const result = await importUserData(prodCtx.deps, prodAdmin.body.user.id, peerSnapshot, {
        mode: 'merge',
        categories: ['bookMetadata'],
      });

      expect(result.stats.bookMetadata?.skipped).toBe(1);
      expect(result.stats.bookMetadata?.updated).toBe(0);

      const prodBook = prodCtx.deps.db.select().from(books).where(eq(books.id, 'prod-b1')).get()!;
      expect(prodBook.title).toBe('Curated Title');
      expect(prodBook.description).toBe('Curated Audible description');
      expect(prodBook.matchedSource).toBe('audible');
    } finally {
      prodCtx.cleanup();
      newPeerCtx.cleanup();
    }
  });

  it('S2: Cross-edition progress sync remaps multi-track overallPositionSec onto single-file peer', async () => {
    const mp3Ctx = createTestContext();
    const m4bCtx = createTestContext();
    try {
      const mp3Admin = await registerUser(mp3Ctx.app, 'admin', 'AdminPass123!');
      const m4bAdmin = await registerUser(m4bCtx.app, 'admin', 'AdminPass123!');
      const mp3Loc = getDefaultLibAndFolder(mp3Ctx);
      const m4bLoc = getDefaultLibAndFolder(m4bCtx);
      const nowIso = new Date().toISOString();

      // Source peer: 2-track MP3 book, user is at Track 2 (index 1), positionSec = 120 (overall = 1920s)
      mp3Ctx.deps.db
        .insert(books)
        .values({
          id: 'mp3-b1',
          libraryId: mp3Loc.libraryId,
          folderId: mp3Loc.folderId,
          title: 'Edition Book',
          author: 'Same Author',
          asin: 'B0EDITION1',
          relativePath: 'Same Author/Edition Book',
          durationSec: 3600,
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        .run();
      mp3Ctx.deps.db
        .insert(bookVersions)
        .values({
          id: 'mp3-v1',
          bookId: 'mp3-b1',
          label: 'MP3',
          format: 'mp3',
          isPrimary: true,
          durationSec: 3600,
          totalSizeBytes: 1000,
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        .run();
      mp3Ctx.deps.db
        .insert(tracks)
        .values([
          {
            id: 'mp3-t0',
            bookId: 'mp3-b1',
            versionId: 'mp3-v1',
            trackIndex: 0,
            filename: '01.mp3',
            relativePath: 'Same Author/Edition Book/01.mp3',
            durationSec: 1800,
            sizeBytes: 500,
            mimeType: 'audio/mpeg',
            fingerprint: 'fp-v1-t0',
            mtimeMs: Date.now(),
            createdAt: nowIso,
            updatedAt: nowIso,
          },
          {
            id: 'mp3-t1',
            bookId: 'mp3-b1',
            versionId: 'mp3-v1',
            trackIndex: 1,
            filename: '02.mp3',
            relativePath: 'Same Author/Edition Book/02.mp3',
            durationSec: 1800,
            sizeBytes: 500,
            mimeType: 'audio/mpeg',
            fingerprint: 'fp-v1-t0',
            mtimeMs: Date.now(),
            createdAt: nowIso,
            updatedAt: nowIso,
          },
        ])
        .run();
      mp3Ctx.deps.db
        .insert(progress)
        .values({
          userId: mp3Admin.body.user.id,
          bookId: 'mp3-b1',
          trackId: 'mp3-t1',
          positionSec: 120,
          isFinished: false,
          clientUpdatedAt: nowIso,
          serverUpdatedAt: nowIso,
        })
        .run();

      // Target peer: single-file M4B book
      m4bCtx.deps.db
        .insert(books)
        .values({
          id: 'm4b-b1',
          libraryId: m4bLoc.libraryId,
          folderId: m4bLoc.folderId,
          title: 'Edition Book',
          author: 'Same Author',
          asin: 'B0EDITION1',
          relativePath: 'Same Author/Edition Book',
          durationSec: 3600,
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        .run();
      m4bCtx.deps.db
        .insert(bookVersions)
        .values({
          id: 'm4b-v1',
          bookId: 'm4b-b1',
          label: 'M4B',
          format: 'm4b',
          isPrimary: true,
          durationSec: 3600,
          totalSizeBytes: 900,
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        .run();
      m4bCtx.deps.db
        .insert(tracks)
        .values({
          id: 'm4b-t0',
          bookId: 'm4b-b1',
          versionId: 'm4b-v1',
          trackIndex: 0,
          filename: 'book.m4b',
          relativePath: 'Same Author/Edition Book/book.m4b',
          durationSec: 3600,
          sizeBytes: 900,
          mimeType: 'audio/mp4',
          fingerprint: 'fp-m4b-t0',
          mtimeMs: Date.now(),
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        .run();

      const snapshot = await exportUserData(mp3Ctx.deps, mp3Admin.body.user.id, {
        categories: ['progress'],
      });
      expect(snapshot.progress?.[0]?.overallPositionSec).toBe(1920);

      await importUserData(m4bCtx.deps, m4bAdmin.body.user.id, snapshot, {
        mode: 'merge',
        categories: ['progress'],
      });

      const imported = m4bCtx.deps.db
        .select()
        .from(progress)
        .where(eq(progress.bookId, 'm4b-b1'))
        .get()!;
      expect(imported.trackId).toBe('m4b-t0');
      expect(imported.positionSec).toBe(1920);
    } finally {
      mp3Ctx.cleanup();
      m4bCtx.cleanup();
    }
  });
});
