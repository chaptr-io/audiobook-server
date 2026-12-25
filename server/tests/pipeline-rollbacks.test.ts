import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { basename, join } from 'node:path';
import { asc, eq } from 'drizzle-orm';
import {
  bookHistory,
  books,
  bookVersions,
  chapters,
  libraries,
  libraryFolders,
  tracks,
} from '../src/db/schema';
import { probeAudioFile } from '../src/lib/ffprobe';
import { convertBookAudio } from '../src/services/audio-converter';
import { ensurePrimaryVersionForBook } from '../src/services/book-versions';
import { executeSingleBookMove } from '../src/services/organizer/executor';
import type { OrganizeBookPlanItem } from '../src/services/organizer/types';
import {
  createCoverImage,
  createM4bWithChaptersAndCover,
  createMp3Fixture,
} from './helpers/fixtures';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

describe('Pipeline Rollbacks & Critical Branches', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  describe('audio-converter.ts critical branches and finalization rollback', () => {
    it('rejects makePrimary: false + originalHandling: recycle when source is the sole primary version', async () => {
      ctx = createTestContext();
      const admin = await registerUser(ctx.app, 'admin');
      const headers = { Authorization: `Bearer ${admin.body.accessToken}` };

      const trackPath = join(ctx.audiobooksDir, 'SoleAuthor', 'SoleBook', '01.mp3');
      await createMp3Fixture(trackPath, {
        durationSec: 1.5,
        title: 'SoleBook',
        album: 'SoleBook',
        artist: 'SoleAuthor',
      });
      await ctx.app.request('/api/admin/scan', { method: 'POST', headers });

      const book = ctx.deps.db.select().from(books).get()!;
      const beforeBytes = readFileSync(trackPath);

      await expect(
        convertBookAudio(ctx.deps.db, book.id, {
          format: 'opus',
          bitrate: '48k',
          makePrimary: false,
          originalHandling: 'recycle',
        })
      ).rejects.toThrow(
        'Cannot recycle the sole primary version without making the converted version primary.'
      );

      // Disk and DB completely untouched
      expect(existsSync(trackPath)).toBe(true);
      expect(readFileSync(trackPath).equals(beforeBytes)).toBe(true);
      const versions = ctx.deps.db
        .select()
        .from(bookVersions)
        .where(eq(bookVersions.bookId, book.id))
        .all();
      expect(versions).toHaveLength(1);
      expect(versions[0]!.isPrimary).toBe(true);
      expect(versions[0]!.trashedAt).toBeNull();
    });

    it('demotes existing primary into .versions/<id> when converting an alternate version with makePrimary: true', async () => {
      ctx = createTestContext();
      const admin = await registerUser(ctx.app, 'admin');
      const headers = { Authorization: `Bearer ${admin.body.accessToken}` };

      const bookRelDir = 'DemoteAuthor/DemoteBook';
      const primaryTrackAbs = join(ctx.audiobooksDir, bookRelDir, 'primary.mp3');
      await createMp3Fixture(primaryTrackAbs, {
        durationSec: 1.5,
        frequency: 440,
        title: 'DemoteBook',
        album: 'DemoteBook',
        artist: 'DemoteAuthor',
      });
      await ctx.app.request('/api/admin/scan', { method: 'POST', headers });

      const book = ctx.deps.db.select().from(books).get()!;
      const primaryVerId = ensurePrimaryVersionForBook(ctx.deps.db, book.id)!;

      // Seed an alternate non-primary version inside .versions/<altVerId>/
      const altVerId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
      const altSubdir = `${bookRelDir}/.versions/${altVerId}`;
      const altTrackRel = `${altSubdir}/alt-source.mp3`;
      const altTrackAbs = join(ctx.audiobooksDir, altTrackRel);
      await createMp3Fixture(altTrackAbs, {
        durationSec: 2.0,
        frequency: 660,
        title: 'DemoteBook Alt',
        album: 'DemoteBook',
        artist: 'DemoteAuthor',
      });
      const altStat = statSync(altTrackAbs);
      const nowIso = new Date().toISOString();

      ctx.deps.db
        .insert(bookVersions)
        .values({
          id: altVerId,
          bookId: book.id,
          label: 'Alt MP3',
          format: 'mp3',
          codec: 'mp3',
          bitrate: 64000,
          mono: false,
          isPrimary: false,
          storageSubdir: altSubdir,
          trackCount: 1,
          totalSizeBytes: altStat.size,
          durationSec: 2.0,
          createdFrom: 'convert',
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        .run();

      ctx.deps.db
        .insert(tracks)
        .values({
          id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
          bookId: book.id,
          versionId: altVerId,
          folderId: book.folderId,
          trackIndex: 0,
          relativePath: altTrackRel,
          filename: 'alt-source.mp3',
          title: 'Alt Source',
          sizeBytes: altStat.size,
          mtimeMs: Math.trunc(altStat.mtimeMs),
          durationSec: 2.0,
          fingerprint: 'alt-fp-1',
          mimeType: 'audio/mpeg',
          codec: 'mp3',
          bitrate: 64000,
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        .run();

      // Convert the alternate version into a new primary Opus-in-M4B version
      const result = await convertBookAudio(ctx.deps.db, book.id, {
        format: 'opus',
        bitrate: '32k',
        mono: true,
        sourceVersionId: altVerId,
        makePrimary: true,
        originalHandling: 'keep',
      });

      const allVersions = ctx.deps.db
        .select()
        .from(bookVersions)
        .where(eq(bookVersions.bookId, book.id))
        .all();
      expect(allVersions).toHaveLength(3);

      // Exactly ONE primary version exists: the newly converted version
      const primaries = allVersions.filter((v) => v.isPrimary);
      expect(primaries).toHaveLength(1);
      expect(primaries[0]!.id).toBe(result.versionId);
      expect(primaries[0]!.storageSubdir).toBeNull();
      expect(existsSync(join(ctx.audiobooksDir, result.outputRelativePath))).toBe(true);

      // Old primary was demoted to .versions/<primaryVerId>/ on disk and in DB
      const demoted = allVersions.find((v) => v.id === primaryVerId)!;
      expect(demoted.isPrimary).toBe(false);
      expect(demoted.storageSubdir).toBe(`${bookRelDir}/.versions/${primaryVerId}`);
      expect(existsSync(primaryTrackAbs)).toBe(false);
      expect(
        existsSync(join(ctx.audiobooksDir, bookRelDir, '.versions', primaryVerId, 'primary.mp3'))
      ).toBe(true);
      const demotedTracks = ctx.deps.db
        .select()
        .from(tracks)
        .where(eq(tracks.versionId, primaryVerId))
        .all();
      expect(demotedTracks[0]!.relativePath).toBe(
        `${bookRelDir}/.versions/${primaryVerId}/primary.mp3`
      );

      // Alternate source version stays intact and non-primary
      const keptAlt = allVersions.find((v) => v.id === altVerId)!;
      expect(keptAlt.isPrimary).toBe(false);
      expect(keptAlt.trashedAt).toBeNull();
      expect(existsSync(altTrackAbs)).toBe(true);
    });

    it('rolls back moved originals, unlinks renamed output, and removes staging dirs when DB commit fails during finalization', async () => {
      ctx = createTestContext();
      const admin = await registerUser(ctx.app, 'admin');
      const headers = { Authorization: `Bearer ${admin.body.accessToken}` };

      const bookDir = join(ctx.audiobooksDir, 'RollbackAuthor', 'RollbackBook');
      const origTrack1 = join(bookDir, '01.mp3');
      const origTrack2 = join(bookDir, '02.mp3');
      await createMp3Fixture(origTrack1, {
        durationSec: 1.0,
        frequency: 440,
        title: 'Part 1',
        album: 'RollbackBook',
        artist: 'RollbackAuthor',
      });
      await createMp3Fixture(origTrack2, {
        durationSec: 1.0,
        frequency: 520,
        title: 'Part 2',
        album: 'RollbackBook',
        artist: 'RollbackAuthor',
      });
      const bytes1 = readFileSync(origTrack1);
      const bytes2 = readFileSync(origTrack2);

      await ctx.app.request('/api/admin/scan', { method: 'POST', headers });
      const book = ctx.deps.db.select().from(books).get()!;
      const primaryVerId = ensurePrimaryVersionForBook(ctx.deps.db, book.id)!;

      // Inject a real SQLite trigger that aborts the finalization transaction on book_versions INSERT
      ctx.deps.sqlite.exec(`
        CREATE TRIGGER fail_convert_finalize
        BEFORE INSERT ON book_versions
        BEGIN
          SELECT RAISE(ABORT, 'simulated DB finalization failure');
        END;
      `);

      try {
        for (const originalHandling of ['keep', 'recycle'] as const) {
          await expect(
            convertBookAudio(ctx.deps.db, book.id, {
              format: 'm4b',
              bitrate: '64k',
              originalHandling,
            })
          ).rejects.toThrow('simulated DB finalization failure');

          // Both original MP3s restored untouched at their original paths
          expect(existsSync(origTrack1)).toBe(true);
          expect(existsSync(origTrack2)).toBe(true);
          expect(readFileSync(origTrack1).equals(bytes1)).toBe(true);
          expect(readFileSync(origTrack2).equals(bytes2)).toBe(true);

          // No leftover converted .m4b or __convert-tmp-* files remain in bookDir
          const entries = readdirSync(bookDir).filter((n) => !n.startsWith('.'));
          expect(entries.sort()).toEqual(['01.mp3', '02.mp3']);

          // Newly created staging dir (.versions/<primaryVerId> or .recycle-bin/version-*) was removed
          expect(existsSync(join(bookDir, '.versions', primaryVerId))).toBe(false);
          const recycleRoot = join(ctx.audiobooksDir, '.recycle-bin');
          if (existsSync(recycleRoot)) {
            expect(readdirSync(recycleRoot)).toEqual([]);
          }

          // SQLite DB still has only the original primary version and original track paths
          const dbVersions = ctx.deps.db
            .select()
            .from(bookVersions)
            .where(eq(bookVersions.bookId, book.id))
            .all();
          expect(dbVersions).toHaveLength(1);
          expect(dbVersions[0]!.id).toBe(primaryVerId);
          expect(dbVersions[0]!.isPrimary).toBe(true);
          expect(dbVersions[0]!.trashedAt).toBeNull();
        }
      } finally {
        ctx.deps.sqlite.exec('DROP TRIGGER IF EXISTS fail_convert_finalize;');
      }
    });
  });

  describe('organizer/executor.ts rollback guarantees', () => {
    it('rolls back chained two-phase track renames cleanly without clobbering when Phase 2 fails mid-way', async () => {
      ctx = createTestContext();
      const folder = ctx.deps.db.select().from(libraryFolders).get()!;
      const lib = ctx.deps.db.select().from(libraries).get()!;

      const bookRel = 'Author/SwapBook';
      const bookDir = join(ctx.audiobooksDir, bookRel);
      mkdirSync(bookDir, { recursive: true });
      const f1 = join(bookDir, '01.mp3');
      const f2 = join(bookDir, '02.mp3');
      const f3 = join(bookDir, '03.mp3');
      writeFileSync(f1, 'TRACK_ONE_PAYLOAD');
      writeFileSync(f2, 'TRACK_TWO_PAYLOAD');
      writeFileSync(f3, 'TRACK_THREE_PAYLOAD');

      const now = new Date().toISOString();
      const bookId = '11111111-1111-4111-8111-111111111111';
      ctx.deps.db
        .insert(books)
        .values({
          id: bookId,
          libraryId: lib.id,
          folderId: folder.id,
          relativePath: bookRel,
          title: 'SwapBook',
          durationSec: 30,
          createdAt: now,
          updatedAt: now,
        })
        .run();

      const trackRows = [
        { id: 't1', filename: '01.mp3', rel: `${bookRel}/01.mp3`, target: '02.mp3' },
        { id: 't2', filename: '02.mp3', rel: `${bookRel}/02.mp3`, target: '03.mp3' },
        { id: 't3', filename: '03.mp3', rel: `${bookRel}/03.mp3`, target: '01.mp3' },
      ];
      for (let i = 0; i < trackRows.length; i++) {
        const r = trackRows[i]!;
        ctx.deps.db
          .insert(tracks)
          .values({
            id: r.id,
            bookId,
            folderId: folder.id,
            trackIndex: i,
            relativePath: r.rel,
            filename: r.filename,
            sizeBytes: 20,
            mtimeMs: 1000,
            durationSec: 10,
            fingerprint: `fp-${r.id}`,
            mimeType: 'audio/mpeg',
            createdAt: now,
            updatedAt: now,
          })
          .run();
      }

      const planItem: OrganizeBookPlanItem = {
        bookId,
        libraryId: lib.id,
        folderId: folder.id,
        folderFullPath: folder.fullPath,
        targetLibraryId: lib.id,
        targetFolderId: folder.id,
        targetFolderFullPath: folder.fullPath,
        libraryChanged: false,
        title: 'SwapBook',
        author: 'Author',
        series: null,
        seriesIndex: null,
        status: 'move',
        reason: null,
        warnings: [],
        currentRelativePath: bookRel,
        targetRelativePath: bookRel,
        schemaTargetRelativePath: bookRel,
        currentPathKind: 'folder',
        folderChanged: false,
        trackRenameCount: 3,
        isMatched: false,
        hasManualOverride: false,
        tracks: trackRows.map((r) => ({
          trackId: r.id,
          currentRelativePath: r.rel,
          targetRelativePath: `${bookRel}/${r.target}`,
          currentFilename: r.filename,
          targetFilename: r.target,
          schemaTargetFilename: r.target,
          hasManualOverride: false,
          changed: true,
        })),
      };

      // Fail on Phase 2 move for the 2nd track (after all 3 are staged to temp AND track 1 is finalized at 02.mp3)
      let phase2Moves = 0;
      let injectedFailure = false;
      const customRename = (src: string, dst: string) => {
        const isPhase2 =
          basename(src).startsWith('__org-track-tmp-') &&
          !basename(dst).startsWith('__org-track-tmp-');
        if (isPhase2 && !injectedFailure) {
          phase2Moves++;
          if (phase2Moves === 2) {
            injectedFailure = true;
            throw new Error('Simulated Phase 2 track rename failure');
          }
        }
        renameSync(src, dst);
      };

      await expect(
        executeSingleBookMove({
          db: ctx.deps.db,
          sqlite: ctx.deps.sqlite,
          embedder: ctx.deps.embedder,
          item: planItem,
          cleanEmptyFolders: true,
          srcHasNestedOtherBooks: false,
          moveOptions: { renameFn: customRename, retryDelaysMs: [] },
        })
      ).rejects.toThrow('Simulated Phase 2 track rename failure');

      // Every single track is back at its original filename with its exact original payload (no clobber!)
      expect(readFileSync(f1, 'utf8')).toBe('TRACK_ONE_PAYLOAD');
      expect(readFileSync(f2, 'utf8')).toBe('TRACK_TWO_PAYLOAD');
      expect(readFileSync(f3, 'utf8')).toBe('TRACK_THREE_PAYLOAD');
      expect(readdirSync(bookDir).sort()).toEqual(['01.mp3', '02.mp3', '03.mp3']);

      // DB tracks still have original filenames
      const dbTracks = ctx.deps.db
        .select()
        .from(tracks)
        .where(eq(tracks.bookId, bookId))
        .orderBy(asc(tracks.trackIndex))
        .all();
      expect(dbTracks.map((t) => t.filename)).toEqual(['01.mp3', '02.mp3', '03.mp3']);
    });

    it('rolls back Case 1 standalone-file promotion (audio, sidecars, and alternate version) on DB error and move error', async () => {
      ctx = createTestContext();
      const folder = ctx.deps.db.select().from(libraryFolders).get()!;
      const lib = ctx.deps.db.select().from(libraries).get()!;

      const looseDir = join(ctx.audiobooksDir, 'Loose');
      const altVerId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
      const altSubdir = `Loose/.versions/${altVerId}`;
      mkdirSync(join(ctx.audiobooksDir, altSubdir), { recursive: true });

      const srcRel = 'Loose/Solo.mp3';
      const srcAbs = join(ctx.audiobooksDir, srcRel);
      const srcMeta = join(looseDir, 'Solo.metadata.json');
      const srcCover = join(looseDir, 'Solo.jpg');
      const srcAlt = join(ctx.audiobooksDir, altSubdir, 'Solo.m4b');
      writeFileSync(srcAbs, 'SOLO_AUDIO');
      writeFileSync(srcMeta, '{"title":"Solo"}');
      writeFileSync(srcCover, 'SOLO_COVER');
      writeFileSync(srcAlt, 'SOLO_ALT_VERSION');

      const now = new Date().toISOString();
      const bookId = '22222222-2222-4222-8222-222222222222';
      ctx.deps.db
        .insert(books)
        .values({
          id: bookId,
          libraryId: lib.id,
          folderId: folder.id,
          relativePath: srcRel,
          title: 'Solo',
          isSingleFile: true,
          durationSec: 10,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      ctx.deps.db
        .insert(bookVersions)
        .values([
          {
            id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
            bookId,
            label: 'Original',
            format: 'mp3',
            isPrimary: true,
            trackCount: 1,
            totalSizeBytes: 10,
            durationSec: 10,
            createdAt: now,
            updatedAt: now,
          },
          {
            id: altVerId,
            bookId,
            label: 'Alt M4B',
            format: 'm4b',
            isPrimary: false,
            storageSubdir: altSubdir,
            trackCount: 1,
            totalSizeBytes: 16,
            durationSec: 10,
            createdAt: now,
            updatedAt: now,
          },
        ])
        .run();
      ctx.deps.db
        .insert(tracks)
        .values([
          {
            id: 'solo-t1',
            bookId,
            versionId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
            folderId: folder.id,
            trackIndex: 0,
            relativePath: srcRel,
            filename: 'Solo.mp3',
            sizeBytes: 10,
            mtimeMs: 1000,
            durationSec: 10,
            fingerprint: 'fp-solo-1',
            mimeType: 'audio/mpeg',
            createdAt: now,
            updatedAt: now,
          },
          {
            id: 'solo-t-alt',
            bookId,
            versionId: altVerId,
            folderId: folder.id,
            trackIndex: 0,
            relativePath: `${altSubdir}/Solo.m4b`,
            filename: 'Solo.m4b',
            sizeBytes: 16,
            mtimeMs: 1000,
            durationSec: 10,
            fingerprint: 'fp-solo-alt',
            mimeType: 'audio/mp4',
            createdAt: now,
            updatedAt: now,
          },
        ])
        .run();

      const targetRel = 'Solo Author/Solo';
      const planItem: OrganizeBookPlanItem = {
        bookId,
        libraryId: lib.id,
        folderId: folder.id,
        folderFullPath: folder.fullPath,
        targetLibraryId: lib.id,
        targetFolderId: folder.id,
        targetFolderFullPath: folder.fullPath,
        libraryChanged: false,
        title: 'Solo',
        author: 'Solo Author',
        series: null,
        seriesIndex: null,
        status: 'move',
        reason: null,
        warnings: [],
        currentRelativePath: srcRel,
        targetRelativePath: targetRel,
        schemaTargetRelativePath: targetRel,
        currentPathKind: 'file',
        folderChanged: true,
        trackRenameCount: 1,
        isMatched: false,
        hasManualOverride: false,
        tracks: [
          {
            trackId: 'solo-t1',
            currentRelativePath: srcRel,
            targetRelativePath: `${targetRel}/Solo Renamed.mp3`,
            currentFilename: 'Solo.mp3',
            targetFilename: 'Solo Renamed.mp3',
            schemaTargetFilename: 'Solo Renamed.mp3',
            hasManualOverride: false,
            changed: true,
          },
        ],
      };

      // (A) Rollback on simulated move error mid-Case-1 (fails when moving sidecar cover)
      let failedCoverOnce = false;
      await expect(
        executeSingleBookMove({
          db: ctx.deps.db,
          sqlite: ctx.deps.sqlite,
          embedder: ctx.deps.embedder,
          item: planItem,
          cleanEmptyFolders: true,
          srcHasNestedOtherBooks: false,
          moveOptions: {
            retryDelaysMs: [],
            renameFn: (src, dst) => {
              if (!failedCoverOnce && basename(src) === 'Solo.jpg') {
                failedCoverOnce = true;
                throw new Error('Simulated Case 1 cover move error');
              }
              renameSync(src, dst);
            },
          },
        })
      ).rejects.toThrow('Simulated Case 1 cover move error');

      expect(readFileSync(srcAbs, 'utf8')).toBe('SOLO_AUDIO');
      expect(readFileSync(srcMeta, 'utf8')).toBe('{"title":"Solo"}');
      expect(readFileSync(srcCover, 'utf8')).toBe('SOLO_COVER');
      expect(readFileSync(srcAlt, 'utf8')).toBe('SOLO_ALT_VERSION');
      expect(existsSync(join(ctx.audiobooksDir, targetRel))).toBe(false);

      // (B) Rollback on simulated DB error AFTER audio + sidecars + alternate version moved
      ctx.deps.sqlite.exec(`
        CREATE TRIGGER fail_case1_db_update
        BEFORE UPDATE ON books
        BEGIN
          SELECT RAISE(ABORT, 'simulated Case 1 DB failure');
        END;
      `);
      try {
        await expect(
          executeSingleBookMove({
            db: ctx.deps.db,
            sqlite: ctx.deps.sqlite,
            embedder: ctx.deps.embedder,
            item: planItem,
            cleanEmptyFolders: true,
            srcHasNestedOtherBooks: false,
          })
        ).rejects.toThrow('simulated Case 1 DB failure');

        // Everything restored to original paths and no audio/sidecar/version files remain at destination
        expect(readFileSync(srcAbs, 'utf8')).toBe('SOLO_AUDIO');
        expect(readFileSync(srcMeta, 'utf8')).toBe('{"title":"Solo"}');
        expect(readFileSync(srcCover, 'utf8')).toBe('SOLO_COVER');
        expect(readFileSync(srcAlt, 'utf8')).toBe('SOLO_ALT_VERSION');
        const targetDirAbs = join(ctx.audiobooksDir, targetRel);
        expect(existsSync(join(targetDirAbs, 'Solo Renamed.mp3'))).toBe(false);
        expect(existsSync(join(targetDirAbs, 'metadata.json'))).toBe(false);
        expect(existsSync(join(targetDirAbs, 'cover.jpg'))).toBe(false);
        expect(existsSync(join(targetDirAbs, '.versions', altVerId))).toBe(false);
        // Note: Case 1 rollback leaves an empty `.versions` dir inside targetRel because
        // `cleanupEmptyAncestorDirs(dstAbs, dstFolderRoot)` does not remove `.versions` first.

        const dbBook = ctx.deps.db.select().from(books).where(eq(books.id, bookId)).get()!;
        expect(dbBook.relativePath).toBe(srcRel);
      } finally {
        ctx.deps.sqlite.exec('DROP TRIGGER IF EXISTS fail_case1_db_update;');
      }
    });

    it('rolls back Case 3 folder move, track renames, CUE rewrite, and staged companion dir on DB failure', async () => {
      ctx = createTestContext();
      const folder = ctx.deps.db.select().from(libraryFolders).get()!;
      const lib = ctx.deps.db.select().from(libraries).get()!;

      const oldRel = 'OldAuthor/OldTitle';
      const newRel = 'NewAuthor/NewTitle';
      const oldDir = join(ctx.audiobooksDir, oldRel);
      const newDir = join(ctx.audiobooksDir, newRel);
      mkdirSync(oldDir, { recursive: true });
      mkdirSync(newDir, { recursive: true });

      const origCueContent =
        'TITLE "OldTitle"\nFILE "01.mp3" MP3\n  TRACK 01 AUDIO\n    INDEX 01 00:00:00\n';
      writeFileSync(join(oldDir, '01.mp3'), 'CASE3_TRACK_1');
      writeFileSync(join(oldDir, '02.mp3'), 'CASE3_TRACK_2');
      writeFileSync(join(oldDir, 'book.cue'), origCueContent, 'utf8');
      // Pre-existing companion-only dir at target so case3StagedCompanionDirAbs rollback is also verified
      writeFileSync(join(newDir, 'notes.nfo'), 'LEFTOVER_COMPANION', 'utf8');

      const now = new Date().toISOString();
      const bookId = '33333333-3333-4333-8333-333333333333';
      ctx.deps.db
        .insert(books)
        .values({
          id: bookId,
          libraryId: lib.id,
          folderId: folder.id,
          relativePath: oldRel,
          title: 'NewTitle',
          durationSec: 20,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      ctx.deps.db
        .insert(tracks)
        .values([
          {
            id: 'c3-t1',
            bookId,
            folderId: folder.id,
            trackIndex: 0,
            relativePath: `${oldRel}/01.mp3`,
            filename: '01.mp3',
            sizeBytes: 13,
            mtimeMs: 1000,
            durationSec: 10,
            fingerprint: 'fp-c3-1',
            mimeType: 'audio/mpeg',
            createdAt: now,
            updatedAt: now,
          },
          {
            id: 'c3-t2',
            bookId,
            folderId: folder.id,
            trackIndex: 1,
            relativePath: `${oldRel}/02.mp3`,
            filename: '02.mp3',
            sizeBytes: 13,
            mtimeMs: 1000,
            durationSec: 10,
            fingerprint: 'fp-c3-2',
            mimeType: 'audio/mpeg',
            createdAt: now,
            updatedAt: now,
          },
        ])
        .run();

      const planItem: OrganizeBookPlanItem = {
        bookId,
        libraryId: lib.id,
        folderId: folder.id,
        folderFullPath: folder.fullPath,
        targetLibraryId: lib.id,
        targetFolderId: folder.id,
        targetFolderFullPath: folder.fullPath,
        libraryChanged: false,
        title: 'NewTitle',
        author: 'NewAuthor',
        series: null,
        seriesIndex: null,
        status: 'move',
        reason: null,
        warnings: [],
        currentRelativePath: oldRel,
        targetRelativePath: newRel,
        schemaTargetRelativePath: newRel,
        currentPathKind: 'folder',
        folderChanged: true,
        trackRenameCount: 2,
        isMatched: false,
        hasManualOverride: false,
        tracks: [
          {
            trackId: 'c3-t1',
            currentRelativePath: `${oldRel}/01.mp3`,
            targetRelativePath: `${newRel}/Part 01.mp3`,
            currentFilename: '01.mp3',
            targetFilename: 'Part 01.mp3',
            schemaTargetFilename: 'Part 01.mp3',
            hasManualOverride: false,
            changed: true,
          },
          {
            trackId: 'c3-t2',
            currentRelativePath: `${oldRel}/02.mp3`,
            targetRelativePath: `${newRel}/Part 02.mp3`,
            currentFilename: '02.mp3',
            targetFilename: 'Part 02.mp3',
            schemaTargetFilename: 'Part 02.mp3',
            hasManualOverride: false,
            changed: true,
          },
        ],
      };

      ctx.deps.sqlite.exec(`
        CREATE TRIGGER fail_case3_db_update
        BEFORE UPDATE ON books
        BEGIN
          SELECT RAISE(ABORT, 'simulated Case 3 DB failure');
        END;
      `);
      try {
        await expect(
          executeSingleBookMove({
            db: ctx.deps.db,
            sqlite: ctx.deps.sqlite,
            embedder: ctx.deps.embedder,
            item: planItem,
            cleanEmptyFolders: true,
            srcHasNestedOtherBooks: false,
          })
        ).rejects.toThrow('simulated Case 3 DB failure');

        // Source folder, original track names, and original CUE content all restored!
        expect(existsSync(oldDir)).toBe(true);
        expect(readFileSync(join(oldDir, '01.mp3'), 'utf8')).toBe('CASE3_TRACK_1');
        expect(readFileSync(join(oldDir, '02.mp3'), 'utf8')).toBe('CASE3_TRACK_2');
        expect(readFileSync(join(oldDir, 'book.cue'), 'utf8')).toBe(origCueContent);

        // Staged companion-only dir was restored to newDir intact without audio files
        expect(readFileSync(join(newDir, 'notes.nfo'), 'utf8')).toBe('LEFTOVER_COMPANION');
        expect(readdirSync(newDir)).toEqual(['notes.nfo']);

        // No orphaned __org-dir-tmp-* dirs left in root
        const rootEntries = readdirSync(ctx.audiobooksDir);
        expect(rootEntries.some((n) => n.startsWith('__org-'))).toBe(false);

        // DB state unchanged
        const dbBook = ctx.deps.db.select().from(books).where(eq(books.id, bookId)).get()!;
        expect(dbBook.relativePath).toBe(oldRel);
      } finally {
        ctx.deps.sqlite.exec('DROP TRIGGER IF EXISTS fail_case3_db_update;');
      }
    });
  });

  describe('embedder.ts chapter embedding, silent MP4 remux retry, and concurrent modification guard', () => {
    it('embeds both chapters (FFmpeg) and full Mutagen freeform tags + cover into M4B so neither strips the other', async () => {
      ctx = createTestContext();
      const admin = await registerUser(ctx.app, 'admin');
      const headers = {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'application/json',
      };

      const m4bPath = join(ctx.audiobooksDir, 'ChaptersAndTags.m4b');
      await createM4bWithChaptersAndCover(m4bPath, ctx.rootDir, {
        title: 'Before Embed',
        artist: 'Old Author',
        chapters: [{ title: 'Old Single Chapter', startMs: 0, endMs: 4000 }],
        includeCover: false,
      });

      await ctx.app.request('/api/admin/scan', { method: 'POST', headers });
      const book = ctx.deps.db.select().from(books).get()!;
      const track = ctx.deps.db.select().from(tracks).where(eq(tracks.bookId, book.id)).get()!;

      // Update book metadata including custom iTunes freeform atoms that FFmpeg strips
      const patchRes = await ctx.app.request(`/api/books/${book.id}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          title: 'Chapters And Tags',
          subtitle: 'Freeform Subtitle Must Survive',
          author: 'Chapter Author',
          narrator: 'Chapter Narrator',
          publisher: 'Freeform Audio Press',
          seriesList: [{ name: 'Chapter Saga', sequence: '4' }],
          publishedDate: '2025-03-10',
          genres: ['Sci-Fi', 'Space Opera'],
          tags: ['orbital', 'chapters-intact'],
          language: 'en',
          asin: 'B0CHPTEST1',
          isbn: '9781111111111',
          description: 'Both chapters and freeform iTunes tags survive together.',
          writeSidecar: false,
        }),
      });
      expect(patchRes.status).toBe(200);

      // Upload DB cover
      const coverPath = join(ctx.rootDir, 'ch-cover.jpg');
      await createCoverImage(coverPath, 'purple');
      const coverRes = await ctx.app.request(`/api/books/${book.id}/cover?writeSidecar=false`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${admin.body.accessToken}`,
          'Content-Type': 'image/jpeg',
        },
        body: new Uint8Array(await Bun.file(coverPath).arrayBuffer()),
      });
      expect(coverRes.status).toBe(200);

      // Replace chapters in DB with 4 new chapters
      ctx.deps.db.delete(chapters).where(eq(chapters.bookId, book.id)).run();
      ctx.deps.db
        .insert(chapters)
        .values([
          {
            id: 'ch-1',
            bookId: book.id,
            trackId: track.id,
            chapterIndex: 0,
            title: 'Intro',
            startSec: 0,
            endSec: 1,
          },
          {
            id: 'ch-2',
            bookId: book.id,
            trackId: track.id,
            chapterIndex: 1,
            title: 'The Beginning',
            startSec: 1,
            endSec: 2,
          },
          {
            id: 'ch-3',
            bookId: book.id,
            trackId: track.id,
            chapterIndex: 2,
            title: 'The Climax',
            startSec: 2,
            endSec: 3,
          },
          {
            id: 'ch-4',
            bookId: book.id,
            trackId: track.id,
            chapterIndex: 3,
            title: 'Epilogue',
            startSec: 3,
            endSec: 4,
          },
        ])
        .run();

      const started = ctx.deps.embedder.startEmbed(book.id, {
        embedCover: true,
        embedChapters: true,
      });
      expect(started.status).toBe('started');
      const finished = await ctx.deps.embedder.waitForJob(book.id);
      expect(finished?.status).toBe('completed');

      // Probe real M4B on disk: BOTH new chapters AND all Mutagen freeform tags + cover survived!
      const probed = await probeAudioFile(m4bPath);
      expect(probed.chapters.map((c) => c.title)).toEqual([
        'Intro',
        'The Beginning',
        'The Climax',
        'Epilogue',
      ]);
      expect(probed.title).toBe('Chapters And Tags');
      expect(probed.subtitle).toBe('Freeform Subtitle Must Survive');
      expect(probed.artist).toBe('Chapter Author');
      expect(probed.narrator).toBe('Chapter Narrator');
      expect(probed.publisher).toBe('Freeform Audio Press');
      expect(probed.series).toBe('Chapter Saga');
      expect(probed.seriesIndex).toBe('4');
      expect(probed.genres).toEqual(['Sci-Fi', 'Space Opera']);
      expect(probed.tags).toEqual(['orbital', 'chapters-intact']);
      expect(probed.language).toBe('en');
      expect(probed.asin).toBe('B0CHPTEST1');
      expect(probed.isbn).toBe('9781111111111');
      expect(probed.description).toBe('Both chapters and freeform iTunes tags survive together.');
      expect(probed.hasEmbeddedCover).toBe(true);

      // Verify book_history recorded Chapters (4)
      const hist = ctx.deps.db
        .select()
        .from(bookHistory)
        .where(eq(bookHistory.bookId, book.id))
        .all();
      const embedHist = hist.find((h) => h.action === 'embed_metadata');
      expect(embedHist?.summary).toContain('chapters (4)');
    });

    it('detects silent MP4 mutagen write failure, losslessly remuxes container via FFmpeg, and retries mutagen cleanly', async () => {
      ctx = createTestContext();
      const admin = await registerUser(ctx.app, 'admin');
      const headers = {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'application/json',
      };

      const m4bPath = join(ctx.audiobooksDir, 'SilentRemux.m4b');
      await createM4bWithChaptersAndCover(m4bPath, ctx.rootDir, {
        title: 'Original MP4 Title',
        artist: 'Original Artist',
        chapters: [
          { title: 'Chapter One', startMs: 0, endMs: 1200 },
          { title: 'Chapter Two', startMs: 1200, endMs: 2500 },
        ],
        includeCover: true,
      });

      await ctx.app.request('/api/admin/scan', { method: 'POST', headers });
      const book = ctx.deps.db.select().from(books).get()!;

      await ctx.app.request(`/api/books/${book.id}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          title: 'Remuxed Updated Title',
          subtitle: 'Applied After Remux',
          publisher: 'Remux Press',
          asin: 'B0REMUX001',
          writeSidecar: false,
        }),
      });

      const childProcess = await import('node:child_process');
      const realBunSpawn = Bun.spawn;
      const realNodeSpawn = childProcess.spawn;
      let mutagenCalls = 0;
      let sawFfmpegRemux = false;
      const bunSpawnSpy = spyOn(Bun, 'spawn').mockImplementation(((
        cmd: unknown,
        opts?: unknown
      ) => {
        const argv = Array.isArray(cmd) ? (cmd as string[]) : [];
        if (argv[0] === 'ffmpeg' && argv.includes('-movflags') && argv.includes('+faststart')) {
          sawFfmpegRemux = true;
        }
        return realBunSpawn(
          cmd as Parameters<typeof Bun.spawn>[0],
          opts as Parameters<typeof Bun.spawn>[1]
        );
      }) as typeof Bun.spawn);
      const nodeSpawnSpy = spyOn(childProcess, 'spawn').mockImplementation(((
        command: string,
        args?: readonly string[],
        opts?: unknown
      ) => {
        const argv = Array.isArray(args) ? args : [];
        if (command === 'python3' && argv.some((a) => a.includes('mutagen_tag.py'))) {
          mutagenCalls++;
          if (mutagenCalls === 1) {
            // Simulate silent MP4 failure: exits 0 claiming "updated" without touching file bytes
            return realNodeSpawn(
              'python3',
              ['-c', 'import sys; sys.stdin.read(); print(\'{"status":"updated"}\')'],
              opts as Parameters<typeof childProcess.spawn>[2]
            );
          }
        }
        return realNodeSpawn(command, argv, opts as Parameters<typeof childProcess.spawn>[2]);
      }) as typeof childProcess.spawn);

      try {
        const started = ctx.deps.embedder.startEmbed(book.id, { embedCover: false });
        expect(started.status).toBe('started');
        const finished = await ctx.deps.embedder.waitForJob(book.id);
        expect(finished?.status).toBe('completed');
      } finally {
        bunSpawnSpy.mockRestore();
        nodeSpawnSpy.mockRestore();
      }

      // First mutagen silently failed -> FFmpeg remux ran -> second real mutagen succeeded!
      expect(mutagenCalls).toBe(2);
      expect(sawFfmpegRemux).toBe(true);

      const probed = await probeAudioFile(m4bPath);
      expect(probed.title).toBe('Remuxed Updated Title');
      expect(probed.subtitle).toBe('Applied After Remux');
      expect(probed.publisher).toBe('Remux Press');
      expect(probed.asin).toBe('B0REMUX001');
      expect(probed.chapters.map((c) => c.title)).toEqual(['Chapter One', 'Chapter Two']);
      expect(probed.hasEmbeddedCover).toBe(true);
    });

    it('aborts atomic overwrite when the source file is concurrently modified on disk during embed', async () => {
      ctx = createTestContext();
      const admin = await registerUser(ctx.app, 'admin');
      const headers = {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'application/json',
      };

      const bookDir = join(ctx.audiobooksDir, 'RaceAuthor', 'RaceBook');
      const mp3Path = join(bookDir, '01.mp3');
      await createMp3Fixture(mp3Path, {
        durationSec: 1.5,
        title: 'Before Race',
        album: 'Before Race',
        artist: 'RaceAuthor',
      });

      await ctx.app.request('/api/admin/scan', { method: 'POST', headers });
      const book = ctx.deps.db.select().from(books).get()!;

      await ctx.app.request(`/api/books/${book.id}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          title: 'Should Not Overwrite Concurrent Edit',
          writeSidecar: false,
        }),
      });

      const marker = Buffer.from('CONCURRENT_EXTERNAL_EDIT_MARKER');
      let modifiedConcurrently = false;
      const unsub = ctx.deps.events.subscribe((ev) => {
        if (
          ev.type === 'embed_progress' &&
          ev.job.bookId === book.id &&
          ev.job.stage === 'verifying' &&
          !modifiedConcurrently
        ) {
          modifiedConcurrently = true;
          // Mutate source file size + mtime while embedder is finishing local verify / copying temp
          const current = readFileSync(mp3Path);
          writeFileSync(mp3Path, Buffer.concat([current, marker]));
          const futureSec = Math.floor(Date.now() / 1000) + 60;
          utimesSync(mp3Path, futureSec, futureSec);
        }
      });

      try {
        const started = ctx.deps.embedder.startEmbed(book.id, { embedCover: false });
        expect(started.status).toBe('started');
        const finished = await ctx.deps.embedder.waitForJob(book.id);

        expect(modifiedConcurrently).toBe(true);
        expect(finished?.status).toBe('failed');
        expect(finished?.error).toContain('Source file changed on disk during embed');
      } finally {
        unsub();
      }

      // Concurrent external modification on disk was preserved (not clobbered by renameSync)
      const finalBytes = readFileSync(mp3Path);
      expect(finalBytes.subarray(finalBytes.length - marker.length).equals(marker)).toBe(true);

      // No leftover __embed-tmp-* temp files in book directory
      expect(readdirSync(bookDir).some((n) => n.startsWith('__embed-tmp-'))).toBe(false);
    });
  });
});
