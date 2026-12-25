import { describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { createTestContext, registerUser } from '../../tests/helpers/test-app';
import {
  appSettings,
  authors,
  books,
  bookVersions,
  chapters,
  libraries,
  libraryFolders,
  playbackPositionHistory,
  progress,
  series,
  tracks,
  userBookRatings,
  userPreferences,
} from '../db/schema';
import { exportUserData, importUserData } from './user-data-sync';
import { writeSyncAuthorImageBytes, writeSyncBookCoverBytes } from './user-data-sync-assets';

// Minimal valid 1x1 PNG
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

function getDefaultLibAndFolder(ctx: ReturnType<typeof createTestContext>) {
  const lib = ctx.deps.db.select().from(libraries).get()!;
  const folder = ctx.deps.db.select().from(libraryFolders).get()!;
  return { libraryId: lib.id, folderId: folder.id };
}

describe('Wave B Server-to-Server Sync Integrity Regression Tests', () => {
  it('C1: overwrite mode for userRatings preserves ratings on unrelated target books', async () => {
    const srcCtx = createTestContext();
    const dstCtx = createTestContext();
    try {
      const srcAdmin = await registerUser(srcCtx.app, 'admin', 'AdminPass123!');
      const dstAdmin = await registerUser(dstCtx.app, 'admin', 'AdminPass123!');
      const srcLib = getDefaultLibAndFolder(srcCtx);
      const dstLib = getDefaultLibAndFolder(dstCtx);
      const now = '2026-12-20T10:00:00.000Z';

      srcCtx.deps.db
        .insert(books)
        .values({
          id: 'src-b1',
          libraryId: srcLib.libraryId,
          folderId: srcLib.folderId,
          title: 'Shared Book',
          author: 'Author A',
          relativePath: 'Author A/Shared Book',
          asin: 'B00SHARED1',
          durationSec: 1000,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      srcCtx.deps.db
        .insert(userBookRatings)
        .values({
          userId: srcAdmin.body.user.id,
          bookId: 'src-b1',
          rating: 5,
          review: 'Great!',
          createdAt: now,
          updatedAt: now,
        })
        .run();

      dstCtx.deps.db
        .insert(books)
        .values([
          {
            id: 'dst-b1',
            libraryId: dstLib.libraryId,
            folderId: dstLib.folderId,
            title: 'Shared Book',
            author: 'Author A',
            relativePath: 'Author A/Shared Book',
            asin: 'B00SHARED1',
            durationSec: 1000,
            createdAt: now,
            updatedAt: now,
          },
          {
            id: 'dst-local-only',
            libraryId: dstLib.libraryId,
            folderId: dstLib.folderId,
            title: 'Target Only Book',
            author: 'Author B',
            relativePath: 'Author B/Target Only Book',
            asin: 'B00LOCAL99',
            durationSec: 1000,
            createdAt: now,
            updatedAt: now,
          },
        ])
        .run();
      dstCtx.deps.db
        .insert(userBookRatings)
        .values([
          {
            userId: dstAdmin.body.user.id,
            bookId: 'dst-b1',
            rating: 3,
            review: 'Old review',
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
          },
          {
            userId: dstAdmin.body.user.id,
            bookId: 'dst-local-only',
            rating: 4.5,
            review: 'Must survive overwrite!',
            createdAt: now,
            updatedAt: now,
          },
        ])
        .run();

      const snap = await exportUserData(srcCtx.deps, srcAdmin.body.user.id, {
        categories: ['userRatings'],
      });
      await importUserData(dstCtx.deps, dstAdmin.body.user.id, snap, {
        mode: 'overwrite',
        categories: ['userRatings'],
      });

      const sharedRating = dstCtx.deps.db
        .select()
        .from(userBookRatings)
        .where(eq(userBookRatings.bookId, 'dst-b1'))
        .get();
      expect(sharedRating?.rating).toBe(5);
      expect(sharedRating?.review).toBe('Great!');

      const localOnlyRating = dstCtx.deps.db
        .select()
        .from(userBookRatings)
        .where(eq(userBookRatings.bookId, 'dst-local-only'))
        .get();
      expect(localOnlyRating?.rating).toBe(4.5);
      expect(localOnlyRating?.review).toBe('Must survive overwrite!');
    } finally {
      srcCtx.cleanup();
      dstCtx.cleanup();
    }
  });

  it('S6: chapters sync propagates across both primary and alternate active versions', async () => {
    const srcCtx = createTestContext();
    const dstCtx = createTestContext();
    try {
      const srcAdmin = await registerUser(srcCtx.app, 'admin', 'AdminPass123!');
      const dstAdmin = await registerUser(dstCtx.app, 'admin', 'AdminPass123!');
      const srcLib = getDefaultLibAndFolder(srcCtx);
      const dstLib = getDefaultLibAndFolder(dstCtx);
      const t1 = '2026-12-01T00:00:00.000Z';
      const t2 = '2026-12-20T00:00:00.000Z';

      srcCtx.deps.db
        .insert(books)
        .values({
          id: 'src-b1',
          libraryId: srcLib.libraryId,
          folderId: srcLib.folderId,
          title: 'Multi-Version Book',
          author: 'Author',
          relativePath: 'Author/Multi-Version Book',
          asin: 'B00MULTI01',
          durationSec: 1200,
          chaptersUpdatedAt: t2,
          createdAt: t1,
          updatedAt: t2,
        })
        .run();
      srcCtx.deps.db
        .insert(tracks)
        .values({
          id: 'src-t1',
          bookId: 'src-b1',
          relativePath: 'Author/Multi-Version Book/book.m4b',
          filename: 'book.m4b',
          trackIndex: 0,
          durationSec: 1200,
          sizeBytes: 1000,
          mtimeMs: 1,
          mimeType: 'audio/mp4',
          fingerprint: 'fp-src-t1',
          createdAt: t1,
          updatedAt: t1,
        })
        .run();
      srcCtx.deps.db
        .insert(chapters)
        .values([
          {
            id: 'src-ch-0',
            bookId: 'src-b1',
            trackId: 'src-t1',
            chapterIndex: 0,
            title: 'Prologue',
            startSec: 0,
            endSec: 600,
          },
          {
            id: 'src-ch-1',
            bookId: 'src-b1',
            trackId: 'src-t1',
            chapterIndex: 1,
            title: 'Chapter 1',
            startSec: 600,
            endSec: 1200,
          },
        ])
        .run();

      dstCtx.deps.db
        .insert(books)
        .values({
          id: 'dst-b1',
          libraryId: dstLib.libraryId,
          folderId: dstLib.folderId,
          title: 'Multi-Version Book',
          author: 'Author',
          relativePath: 'Author/Multi-Version Book',
          asin: 'B00MULTI01',
          durationSec: 1200,
          chaptersUpdatedAt: t1,
          createdAt: t1,
          updatedAt: t1,
        })
        .run();
      dstCtx.deps.db
        .insert(bookVersions)
        .values([
          {
            id: 'ver-primary',
            bookId: 'dst-b1',
            label: 'M4B',
            format: 'm4b',
            isPrimary: true,
            durationSec: 1200,
            trackCount: 1,
            createdAt: t1,
            updatedAt: t1,
          },
          {
            id: 'ver-alt',
            bookId: 'dst-b1',
            label: 'MP3',
            format: 'mp3',
            isPrimary: false,
            durationSec: 1200,
            trackCount: 2,
            createdAt: t1,
            updatedAt: t1,
          },
        ])
        .run();
      dstCtx.deps.db
        .insert(tracks)
        .values([
          {
            id: 'dst-t-primary',
            bookId: 'dst-b1',
            versionId: 'ver-primary',
            relativePath: 'Author/Multi-Version Book/book.m4b',
            filename: 'book.m4b',
            trackIndex: 0,
            durationSec: 1200,
            sizeBytes: 1000,
            mtimeMs: 1,
            mimeType: 'audio/mp4',
            fingerprint: 'fp-dst-primary',
            createdAt: t1,
            updatedAt: t1,
          },
          {
            id: 'dst-t-alt-0',
            bookId: 'dst-b1',
            versionId: 'ver-alt',
            relativePath: 'Author/Multi-Version Book/.versions/alt/01.mp3',
            filename: '01.mp3',
            trackIndex: 0,
            durationSec: 600,
            sizeBytes: 500,
            mtimeMs: 1,
            mimeType: 'audio/mpeg',
            fingerprint: 'fp-dst-alt-0',
            createdAt: t1,
            updatedAt: t1,
          },
          {
            id: 'dst-t-alt-1',
            bookId: 'dst-b1',
            versionId: 'ver-alt',
            relativePath: 'Author/Multi-Version Book/.versions/alt/02.mp3',
            filename: '02.mp3',
            trackIndex: 1,
            durationSec: 600,
            sizeBytes: 500,
            mtimeMs: 1,
            mimeType: 'audio/mpeg',
            fingerprint: 'fp-dst-alt-1',
            createdAt: t1,
            updatedAt: t1,
          },
        ])
        .run();

      const snap = await exportUserData(srcCtx.deps, srcAdmin.body.user.id, {
        categories: ['chapters'],
      });
      await importUserData(dstCtx.deps, dstAdmin.body.user.id, snap, {
        mode: 'merge',
        categories: ['chapters'],
      });

      const primaryChapters = dstCtx.deps.db
        .select()
        .from(chapters)
        .where(eq(chapters.trackId, 'dst-t-primary'))
        .all();
      expect(primaryChapters.map((c) => c.title)).toEqual(['Prologue', 'Chapter 1']);

      const alt0Chapters = dstCtx.deps.db
        .select()
        .from(chapters)
        .where(eq(chapters.trackId, 'dst-t-alt-0'))
        .all();
      const alt1Chapters = dstCtx.deps.db
        .select()
        .from(chapters)
        .where(eq(chapters.trackId, 'dst-t-alt-1'))
        .all();
      expect(
        alt0Chapters.map((c) => ({ title: c.title, startSec: c.startSec, endSec: c.endSec }))
      ).toEqual([{ title: 'Prologue', startSec: 0, endSec: 600 }]);
      expect(
        alt1Chapters.map((c) => ({ title: c.title, startSec: c.startSec, endSec: c.endSec }))
      ).toEqual([{ title: 'Chapter 1', startSec: 0, endSec: 600 }]);
    } finally {
      srcCtx.cleanup();
      dstCtx.cleanup();
    }
  });

  it('S7 & S9: writeSyncBookCoverBytes preserves coverUpdatedAt/books.updatedAt & writes sidecar; author portrait preserves authors.updatedAt', async () => {
    const ctx = createTestContext();
    try {
      const { libraryId, folderId } = getDefaultLibAndFolder(ctx);
      const folder = ctx.deps.db.select().from(libraryFolders).get()!;
      const bookDir = join(folder.fullPath, 'Author', 'Cover Book');
      mkdirSync(bookDir, { recursive: true });

      const newerBookUpdated = '2026-12-25T12:00:00.000Z';
      const olderCoverUpdated = '2026-12-01T12:00:00.000Z';
      ctx.deps.db
        .insert(books)
        .values({
          id: 'b-cover',
          libraryId,
          folderId,
          title: 'Cover Book',
          author: 'Author',
          relativePath: 'Author/Cover Book',
          durationSec: 1000,
          createdAt: olderCoverUpdated,
          updatedAt: newerBookUpdated,
        })
        .run();

      const res = await writeSyncBookCoverBytes(ctx.deps, 'b-cover', TINY_PNG, {
        mime: 'image/png',
        coverUpdatedAt: olderCoverUpdated,
      });
      expect(res).not.toBeNull();

      const updatedBook = ctx.deps.db.select().from(books).where(eq(books.id, 'b-cover')).get()!;
      expect(updatedBook.coverUpdatedAt).toBe(olderCoverUpdated);
      // Must not rewind books.updatedAt to olderCoverUpdated
      expect(updatedBook.updatedAt).toBe(newerBookUpdated);
      // Sidecar cover should be written in the book folder
      expect(existsSync(join(bookDir, 'cover.png'))).toBe(true);

      // Author portrait sync must not bump authors.updatedAt
      const authorTs = '2026-11-01T00:00:00.000Z';
      ctx.deps.db
        .insert(authors)
        .values({
          id: 'auth-1',
          name: 'Author',
          nameLower: 'author',
          createdAt: authorTs,
          updatedAt: authorTs,
        })
        .run();
      const authorRes = writeSyncAuthorImageBytes(ctx.deps, 'auth-1', TINY_PNG);
      expect(authorRes).not.toBeNull();
      const afterAuthor = ctx.deps.db.select().from(authors).where(eq(authors.id, 'auth-1')).get()!;
      expect(afterAuthor.updatedAt).toBe(authorTs);
    } finally {
      ctx.cleanup();
    }
  });

  it('S2, S3, S4, S5, S11, S19: syncs audioIdentifySettings without secrets, guards disable_local_login, preserves preferredVersionId, prunes playbackHistory, propagates bio/description clears, and accepts future theme', async () => {
    const srcCtx = createTestContext();
    const dstCtx = createTestContext();
    try {
      const srcAdmin = await registerUser(srcCtx.app, 'admin', 'AdminPass123!');
      const dstAdmin = await registerUser(dstCtx.app, 'admin', 'AdminPass123!');
      const srcLib = getDefaultLibAndFolder(srcCtx);
      const dstLib = getDefaultLibAndFolder(dstCtx);
      const t1 = '2026-12-01T00:00:00.000Z';
      const t2 = '2026-12-22T00:00:00.000Z';

      // S3: audio_identify_settings with encrypted secret key
      srcCtx.deps.db
        .insert(appSettings)
        .values([
          {
            key: 'audio_identify_settings',
            valueJson: JSON.stringify({
              provider: 'openai_compatible',
              openaiModel: 'whisper-1',
              introSeconds: 180,
              apiKeyEncrypted: 'SUPER_SECRET_ENCRYPTED_VALUE',
            }),
            updatedAt: t2,
          },
          // S11: disable_local_login = true on source, but target has 0 SSO providers
          {
            key: 'disable_local_login',
            valueJson: 'true',
            updatedAt: t2,
          },
        ])
        .onConflictDoUpdate({
          target: appSettings.key,
          set: { valueJson: 'true', updatedAt: t2 },
        })
        .run();

      // S3: library organizationConfigJson
      srcCtx.deps.db
        .update(libraries)
        .set({
          organizationConfigJson: JSON.stringify({
            folderTemplate: '{author}/{title}',
            fileTemplate: '{title}',
          }),
          updatedAt: t2,
        })
        .where(eq(libraries.id, srcLib.libraryId))
        .run();

      // S19: author bio & series description explicitly cleared on newer source
      srcCtx.deps.db
        .insert(authors)
        .values({
          id: 'src-a1',
          name: 'Frank Herbert',
          nameLower: 'frank herbert',
          bio: null,
          createdAt: t1,
          updatedAt: t2,
        })
        .run();
      dstCtx.deps.db
        .insert(authors)
        .values({
          id: 'dst-a1',
          name: 'Frank Herbert',
          nameLower: 'frank herbert',
          bio: 'Old bio to be cleared',
          createdAt: t1,
          updatedAt: t1,
        })
        .run();
      srcCtx.deps.db
        .insert(series)
        .values({
          id: 'src-s1',
          name: 'Dune',
          nameLower: 'dune',
          description: null,
          createdAt: t1,
          updatedAt: t2,
        })
        .run();
      dstCtx.deps.db
        .insert(series)
        .values({
          id: 'dst-s1',
          name: 'Dune',
          nameLower: 'dune',
          description: 'Old series description',
          createdAt: t1,
          updatedAt: t1,
        })
        .run();

      // S4: preferredVersionId preserved when source has null (single-version)
      srcCtx.deps.db
        .insert(books)
        .values({
          id: 'src-b1',
          libraryId: srcLib.libraryId,
          folderId: srcLib.folderId,
          title: 'Dune',
          author: 'Frank Herbert',
          relativePath: 'Frank Herbert/Dune',
          asin: 'B000DUNE01',
          durationSec: 1000,
          createdAt: t1,
          updatedAt: t1,
        })
        .run();
      srcCtx.deps.db
        .insert(tracks)
        .values({
          id: 'src-t1',
          bookId: 'src-b1',
          relativePath: 'Frank Herbert/Dune/book.m4b',
          filename: 'book.m4b',
          trackIndex: 0,
          durationSec: 1000,
          sizeBytes: 1000,
          mtimeMs: 1,
          mimeType: 'audio/mp4',
          fingerprint: 'fp-src-dune',
          createdAt: t1,
          updatedAt: t1,
        })
        .run();
      srcCtx.deps.db
        .insert(progress)
        .values({
          userId: srcAdmin.body.user.id,
          bookId: 'src-b1',
          trackId: 'src-t1',
          positionSec: 500,
          preferredVersionId: null,
          clientUpdatedAt: t2,
          serverUpdatedAt: t2,
        })
        .run();

      // S5: 55 playbackHistory entries to test 50-row pruning
      for (let i = 0; i < 55; i++) {
        const ts = new Date(Date.parse('2026-12-20T00:00:00.000Z') + i * 60_000).toISOString();
        srcCtx.deps.db
          .insert(playbackPositionHistory)
          .values({
            id: `hist-${i}`,
            userId: srcAdmin.body.user.id,
            bookId: 'src-b1',
            trackId: 'src-t1',
            positionSec: i * 10,
            reason: 'pause',
            createdAt: ts,
          })
          .run();
      }

      dstCtx.deps.db
        .insert(books)
        .values({
          id: 'dst-b1',
          libraryId: dstLib.libraryId,
          folderId: dstLib.folderId,
          title: 'Dune',
          author: 'Frank Herbert',
          relativePath: 'Frank Herbert/Dune',
          asin: 'B000DUNE01',
          durationSec: 1000,
          createdAt: t1,
          updatedAt: t1,
        })
        .run();
      dstCtx.deps.db
        .insert(bookVersions)
        .values({
          id: 'dst-ver-alt',
          bookId: 'dst-b1',
          label: 'Alt MP3',
          format: 'mp3',
          isPrimary: false,
          durationSec: 1000,
          trackCount: 1,
          createdAt: t1,
          updatedAt: t1,
        })
        .run();
      dstCtx.deps.db
        .insert(tracks)
        .values({
          id: 'dst-t1',
          bookId: 'dst-b1',
          versionId: 'dst-ver-alt',
          relativePath: 'Frank Herbert/Dune/.versions/alt/book.mp3',
          filename: 'book.mp3',
          trackIndex: 0,
          durationSec: 1000,
          sizeBytes: 1000,
          mtimeMs: 1,
          mimeType: 'audio/mpeg',
          fingerprint: 'fp-dst-dune',
          createdAt: t1,
          updatedAt: t1,
        })
        .run();
      dstCtx.deps.db
        .insert(progress)
        .values({
          userId: dstAdmin.body.user.id,
          bookId: 'dst-b1',
          trackId: 'dst-t1',
          positionSec: 100,
          preferredVersionId: 'dst-ver-alt',
          clientUpdatedAt: t1,
          serverUpdatedAt: t1,
        })
        .run();

      // Insert source preferences row so exportUserData emits preferences
      srcCtx.deps.db
        .insert(userPreferences)
        .values({
          userId: srcAdmin.body.user.id,
          theme: 'warm-stone',
          updatedAt: t2,
        })
        .run();

      // Export & inject a future unknown theme string to test S2 forward compatibility
      const snap = await exportUserData(srcCtx.deps, srcAdmin.body.user.id, {
        categories: [
          'progress',
          'playbackHistory',
          'preferences',
          'authorSeriesProfiles',
          'serverConfig',
        ],
      });
      // Secret key must never appear in exported audioIdentifySettings
      expect(JSON.stringify(snap.serverConfig)).not.toContain('SUPER_SECRET_ENCRYPTED_VALUE');
      expect(snap.serverConfig?.audioIdentifySettings?.provider).toBe('openai_compatible');
      expect(snap.serverConfig?.libraryConfigs?.length).toBeGreaterThanOrEqual(1);

      // Simulate newer peer sending unknown theme string
      expect(snap.preferences).toBeTruthy();
      if (snap.preferences) {
        (snap.preferences as Record<string, unknown>).theme = 'future-aurora-theme';
        snap.preferences.updatedAt = t2;
      }

      const res = await importUserData(dstCtx.deps, dstAdmin.body.user.id, snap, {
        mode: 'merge',
        categories: [
          'progress',
          'playbackHistory',
          'preferences',
          'authorSeriesProfiles',
          'serverConfig',
        ],
      });

      // S4: preferredVersionId preserved
      const dstProg = dstCtx.deps.db
        .select()
        .from(progress)
        .where(eq(progress.bookId, 'dst-b1'))
        .get()!;
      expect(dstProg.positionSec).toBe(500);
      expect(dstProg.preferredVersionId).toBe('dst-ver-alt');

      // S5: playbackHistory capped at 50 rows
      const dstHist = dstCtx.deps.db
        .select()
        .from(playbackPositionHistory)
        .where(eq(playbackPositionHistory.bookId, 'dst-b1'))
        .all();
      expect(dstHist.length).toBeLessThanOrEqual(50);

      // S19: author bio & series description cleared
      expect(
        dstCtx.deps.db.select().from(authors).where(eq(authors.id, 'dst-a1')).get()?.bio
      ).toBeNull();
      expect(
        dstCtx.deps.db.select().from(series).where(eq(series.id, 'dst-s1')).get()?.description
      ).toBeNull();

      // S11: disable_local_login refused because 0 SSO providers exist on dst
      const disableLocal = dstCtx.deps.db
        .select()
        .from(appSettings)
        .where(eq(appSettings.key, 'disable_local_login'))
        .get();
      expect(disableLocal?.valueJson).not.toBe('true');

      // S3: audio_identify_settings imported without secrets
      const dstAudioId = dstCtx.deps.db
        .select()
        .from(appSettings)
        .where(eq(appSettings.key, 'audio_identify_settings'))
        .get();
      expect(dstAudioId).toBeTruthy();
      expect(JSON.parse(dstAudioId!.valueJson)).toMatchObject({
        provider: 'openai_compatible',
        openaiModel: 'whisper-1',
        introSeconds: 180,
      });

      // S3: library organizationConfigJson imported
      const dstLibRow = dstCtx.deps.db
        .select()
        .from(libraries)
        .where(eq(libraries.id, dstLib.libraryId))
        .get()!;
      expect(JSON.parse(dstLibRow.organizationConfigJson ?? '{}')).toMatchObject({
        folderTemplate: '{author}/{title}',
      });

      // S2: unknown future theme does not fail validation or break preferences import
      const dstPrefs = dstCtx.deps.db
        .select()
        .from(userPreferences)
        .where(eq(userPreferences.userId, dstAdmin.body.user.id))
        .get();
      expect(dstPrefs).toBeTruthy();
      expect(res.stats.preferences).toBeDefined();
    } finally {
      srcCtx.cleanup();
      dstCtx.cleanup();
    }
  });
});
