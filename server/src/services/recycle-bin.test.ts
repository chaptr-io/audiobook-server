import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, isNull } from 'drizzle-orm';
import { strToU8, zipSync } from 'fflate';
import { createConfig } from '../config';
import { createDatabase, type DatabaseConnection, runMigrations } from '../db';
import {
  bookEbooks,
  books,
  bookVersions,
  chapters,
  libraries,
  libraryFolders,
  progress,
  recycledInboxItems,
  tracks,
  users,
} from '../db/schema';
import { setInboxConfig, setRecycleBinRetentionDays } from '../lib/app-settings';
import { ensurePrimaryVersionForBook, listBookVersions, trashBookVersion } from './book-versions';
import { EventBus } from './events';
import { deleteInboxItemsAsync } from './inbox';
import {
  emptyRecycleBin,
  getRecycledInboxPlaybackDetail,
  getRecycledVersionPlaybackDetail,
  listRecycledBooks,
  listRecycledInboxAudioFiles,
  moveBooksToRecycleBin,
  permanentlyDeleteRecycledBooks,
  purgeExpiredRecycledBooks,
  RECYCLE_BIN_DIR_NAME,
  resolveRecycleBatchItemIds,
  resolveRecycledInboxCover,
  resolveRecycledInboxEbookFile,
  resolveRecycledInboxPreviewFile,
  resolveRecycledVersionPreviewFile,
  restoreRecycledBooks,
} from './recycle-bin';

describe('recycle-bin service', () => {
  let tmpRoot: string;
  let audioDir: string;
  let dataDir: string;
  let conn: DatabaseConnection;
  let events: EventBus;
  let libId: string;
  let folderId: string;
  let userId: string;

  beforeEach(() => {
    tmpRoot = mkdtempSync(join(tmpdir(), 'audiobook-recycle-bin-'));
    audioDir = join(tmpRoot, 'audiobooks');
    dataDir = join(tmpRoot, 'data');
    mkdirSync(audioDir, { recursive: true });
    mkdirSync(join(dataDir, 'covers', 'thumbs'), { recursive: true });

    conn = createDatabase(':memory:');
    runMigrations(conn.db);
    events = new EventBus();

    const now = new Date().toISOString();
    libId = crypto.randomUUID();
    folderId = crypto.randomUUID();
    userId = crypto.randomUUID();

    conn.db
      .insert(users)
      .values({
        id: userId,
        username: 'admin',
        usernameLower: 'admin',
        passwordHash: 'hash',
        role: 'admin',
        isActive: true,
        canAccessAllLibraries: true,
        canDownload: true,
        canAccessExplicit: true,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    conn.db
      .insert(libraries)
      .values({
        id: libId,
        name: 'Main Library',
        icon: 'headphones',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    conn.db
      .insert(libraryFolders)
      .values({
        id: folderId,
        libraryId: libId,
        fullPath: audioDir,
        createdAt: now,
      })
      .run();
  });

  afterEach(() => {
    conn.close();
    rmSync(tmpRoot, { recursive: true, force: true });
  });

  function makeDeps() {
    const config = createConfig({
      JWT_SECRET: 'test-secret-key-at-least-16-chars',
      DATA_DIR: dataDir,
      AUDIOBOOKS_DIR: audioDir,
    });
    return {
      db: conn.db,
      sqlite: conn.sqlite,
      config,
      events,
    };
  }

  function seedFolderBook(title: string, relDir: string, filename = '01.mp3') {
    const now = new Date().toISOString();
    const bookId = crypto.randomUUID();
    const trackId = crypto.randomUUID();
    const absDir = join(audioDir, relDir);
    mkdirSync(absDir, { recursive: true });
    writeFileSync(join(absDir, filename), Buffer.alloc(1024, 1));

    conn.db
      .insert(books)
      .values({
        id: bookId,
        libraryId: libId,
        folderId,
        title,
        author: 'Test Author',
        durationSec: 3600,
        relativePath: relDir,
        isSingleFile: false,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    conn.db
      .insert(tracks)
      .values({
        id: trackId,
        bookId,
        folderId,
        relativePath: `${relDir}/${filename}`,
        filename,
        trackIndex: 0,
        durationSec: 3600,
        sizeBytes: 1024,
        mtimeMs: Date.now(),
        fingerprint: `fp-${trackId}`,
        mimeType: 'audio/mpeg',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    conn.db
      .insert(progress)
      .values({
        userId,
        bookId,
        trackId,
        positionSec: 420,
        isFinished: false,
        clientUpdatedAt: now,
        serverUpdatedAt: now,
      })
      .run();

    return { bookId, trackId };
  }

  test('moves folder book to .recycle-bin, preserves progress, and restores cleanly', async () => {
    const deps = makeDeps();
    const { bookId } = seedFolderBook('Dune', 'Frank Herbert/Dune');

    const moveRes = await moveBooksToRecycleBin(deps, [bookId], userId);
    expect(moveRes.trashedCount).toBe(1);
    expect(moveRes.filesMovedCount).toBe(1);
    expect(existsSync(join(audioDir, 'Frank Herbert/Dune'))).toBe(false);
    expect(existsSync(join(audioDir, RECYCLE_BIN_DIR_NAME, bookId, 'Dune', '01.mp3'))).toBe(true);

    // Active books query excludes trashed book
    const activeBooks = conn.db.select().from(books).where(isNull(books.missingAt)).all();
    expect(activeBooks.length).toBe(0);

    // Recycle Bin lists it with metadata and size
    const listed = await listRecycledBooks(deps);
    expect(listed.total).toBe(1);
    expect(listed.items[0]?.id).toBe(bookId);
    expect(listed.items[0]?.originalRelativePath).toBe('Frank Herbert/Dune');
    expect(listed.items[0]?.sizeBytes).toBe(1024);
    expect(listed.items[0]?.trashedByUsername).toBe('admin');

    // Progress is still intact in DB
    const prog = conn.db.select().from(progress).where(eq(progress.bookId, bookId)).get();
    expect(prog?.positionSec).toBe(420);

    // Restore back to original path
    const restoreRes = await restoreRecycledBooks(deps, [bookId]);
    expect(restoreRes.restoredCount).toBe(1);
    expect(restoreRes.conflicts.length).toBe(0);
    expect(existsSync(join(audioDir, 'Frank Herbert/Dune/01.mp3'))).toBe(true);
    expect(existsSync(join(audioDir, RECYCLE_BIN_DIR_NAME, bookId))).toBe(false);

    const activeAfter = conn.db.select().from(books).where(isNull(books.missingAt)).all();
    expect(activeAfter.length).toBe(1);
    expect(activeAfter[0]?.relativePath).toBe('Frank Herbert/Dune');
    expect(activeAfter[0]?.trashedAt).toBeNull();
  });

  test('detects destination conflict on restore when original path is occupied', async () => {
    const deps = makeDeps();
    const { bookId } = seedFolderBook('Dune', 'Frank Herbert/Dune');
    await moveBooksToRecycleBin(deps, [bookId], userId);

    // Recreate a new file at the original path
    mkdirSync(join(audioDir, 'Frank Herbert/Dune'), { recursive: true });
    writeFileSync(join(audioDir, 'Frank Herbert/Dune/new.mp3'), Buffer.alloc(64));

    const restoreRes = await restoreRecycledBooks(deps, [bookId]);
    expect(restoreRes.restoredCount).toBe(0);
    expect(restoreRes.conflicts.length).toBe(1);
    expect(restoreRes.conflicts[0]?.bookId).toBe(bookId);
  });

  test('permanently deletes individual recycled books and empties bin', async () => {
    const deps = makeDeps();
    const b1 = seedFolderBook('Book One', 'Author/Book One');
    const b2 = seedFolderBook('Book Two', 'Author/Book Two');
    await moveBooksToRecycleBin(deps, [b1.bookId, b2.bookId], userId);

    const delOne = await permanentlyDeleteRecycledBooks(deps, [b1.bookId]);
    expect(delOne.deletedCount).toBe(1);
    expect(existsSync(join(audioDir, RECYCLE_BIN_DIR_NAME, b1.bookId))).toBe(false);
    expect((await listRecycledBooks(deps)).total).toBe(1);

    const emptyRes = await emptyRecycleBin(deps);
    expect(emptyRes.deletedCount).toBe(1);
    expect((await listRecycledBooks(deps)).total).toBe(0);
    expect(existsSync(join(audioDir, RECYCLE_BIN_DIR_NAME, b2.bookId))).toBe(false);
  });

  test('auto-purge removes expired books and respects disabled (0 days) setting', async () => {
    const deps = makeDeps();
    const oldBook = seedFolderBook('Old Book', 'Author/Old Book');
    const newBook = seedFolderBook('New Book', 'Author/New Book');
    await moveBooksToRecycleBin(deps, [oldBook.bookId, newBook.bookId], userId);

    // Backdate oldBook to 40 days ago
    const fortyDaysAgo = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString();
    conn.db
      .update(books)
      .set({ trashedAt: fortyDaysAgo })
      .where(eq(books.id, oldBook.bookId))
      .run();

    // When retention is 0 (disabled), nothing is purged
    setRecycleBinRetentionDays(conn.db, 0);
    expect((await purgeExpiredRecycledBooks(deps)).deletedCount).toBe(0);

    // When retention is 30 days, only oldBook is purged
    setRecycleBinRetentionDays(conn.db, 30);
    const purged = await purgeExpiredRecycledBooks(deps);
    expect(purged.deletedCount).toBe(1);
    expect(purged.deletedBookIds).toEqual([oldBook.bookId]);
    expect((await listRecycledBooks(deps)).total).toBe(1);
  });

  test('lists, previews, restores, and purges recycled inbox folder and file items', async () => {
    const deps = makeDeps();
    const inboxDir = join(tmpRoot, 'inbox');
    mkdirSync(inboxDir, { recursive: true });
    setInboxConfig(conn.db, deps.config, { inboxPath: inboxDir });

    // Create a folder item and a standalone file (+ sidecar) in inbox
    const folderPath = join(inboxDir, 'Author A', 'Inbox Folder Book');
    mkdirSync(folderPath, { recursive: true });
    writeFileSync(join(folderPath, '02.mp3'), Buffer.alloc(128));
    writeFileSync(join(folderPath, '01.mp3'), Buffer.alloc(256));

    const filePath = join(inboxDir, 'Inbox Standalone.m4b');
    const sidecarMetaPath = join(inboxDir, 'Inbox Standalone.metadata.json');
    writeFileSync(filePath, Buffer.alloc(512));
    writeFileSync(sidecarMetaPath, '{"title":"Inbox Standalone"}');

    const delRes = await deleteInboxItemsAsync(
      { db: conn.db, config: deps.config },
      [
        {
          sourceRelativePath: 'Author A/Inbox Folder Book',
          sourceKind: 'folder',
          title: 'Inbox Folder Book',
          author: 'Author A',
          durationSec: 600,
        },
        {
          sourceRelativePath: 'Inbox Standalone.m4b',
          sourceKind: 'file',
          title: 'Inbox Standalone',
          author: 'Author B',
          durationSec: 900,
        },
      ],
      { mode: 'recycle_bin', actorUserId: userId }
    );

    expect(delRes.recycledIds.length).toBe(2);
    const [folderRecycledId, fileRecycledId] = delRes.recycledIds;

    // Seed a library book into Recycle Bin as well to test unified listing & filtering
    const libBook = seedFolderBook('Library Book', 'Lib Author/Library Book');
    await moveBooksToRecycleBin(deps, [libBook.bookId], userId);

    const allListed = await listRecycledBooks(deps);
    expect(allListed.total).toBe(3);

    const inboxOnly = await listRecycledBooks(deps, { source: 'inbox' });
    expect(inboxOnly.total).toBe(2);
    expect(inboxOnly.items.every((i) => i.source === 'inbox' && i.libraryName === 'Inbox')).toBe(
      true
    );

    const libraryOnly = await listRecycledBooks(deps, { libraryId: libId });
    expect(libraryOnly.total).toBe(1);
    expect(libraryOnly.items[0]?.id).toBe(libBook.bookId);

    // Preview resolution picks naturally sorted audio files by trackIndex
    const folderFiles = listRecycledInboxAudioFiles(deps, folderRecycledId!);
    expect(folderFiles.map((f) => f.filename)).toEqual(['01.mp3', '02.mp3']);

    const folderPreview0 = resolveRecycledInboxPreviewFile(deps, folderRecycledId!, 0);
    expect(folderPreview0?.filePath.endsWith('01.mp3')).toBe(true);
    expect(folderPreview0?.mimeType).toBe('audio/mpeg');

    const folderPreview1 = resolveRecycledInboxPreviewFile(deps, folderRecycledId!, 1);
    expect(folderPreview1?.filePath.endsWith('02.mp3')).toBe(true);
    expect(resolveRecycledInboxPreviewFile(deps, folderRecycledId!, 2)).toBeNull();

    const filePreview = resolveRecycledInboxPreviewFile(deps, fileRecycledId!);
    expect(filePreview?.filePath.endsWith('Inbox Standalone.m4b')).toBe(true);
    expect(filePreview?.mimeType).toBe('audio/mp4');

    // Playback detail returns BookDetail-shaped metadata with per-track stream URLs and cover URL
    const playback = await getRecycledInboxPlaybackDetail(deps, folderRecycledId!);
    expect(playback).not.toBeNull();
    expect(playback?.title).toBe('Inbox Folder Book');
    expect(playback?.coverUrl).toBe(`/api/admin/recycle-bin/inbox/${folderRecycledId}/cover`);
    const playbackTracks =
      (playback?.tracks as Array<{ streamUrl: string; filename: string }>) ?? [];
    expect(playbackTracks.length).toBe(2);
    expect(playbackTracks[0]?.streamUrl).toBe(
      `/api/admin/recycle-bin/inbox/${folderRecycledId}/stream?track=0`
    );
    expect(playbackTracks[1]?.streamUrl).toBe(
      `/api/admin/recycle-bin/inbox/${folderRecycledId}/stream?track=1`
    );

    // Restore standalone file back to inbox (with sidecar)
    const restoreFile = await restoreRecycledBooks(deps, [fileRecycledId!]);
    expect(restoreFile.restoredCount).toBe(1);
    expect(existsSync(filePath)).toBe(true);
    expect(existsSync(sidecarMetaPath)).toBe(true);
    expect(existsSync(join(inboxDir, RECYCLE_BIN_DIR_NAME, fileRecycledId!))).toBe(false);

    // Conflict when restoring folder if destination already exists
    mkdirSync(folderPath, { recursive: true });
    writeFileSync(join(folderPath, 'existing.mp3'), 'x');
    const conflictRestore = await restoreRecycledBooks(deps, [folderRecycledId!]);
    expect(conflictRestore.restoredCount).toBe(0);
    expect(conflictRestore.conflicts.length).toBe(1);
    expect(conflictRestore.conflicts[0]?.bookId).toBe(folderRecycledId);

    // Remove conflict and restore folder cleanly
    rmSync(folderPath, { recursive: true, force: true });
    const restoreFolder = await restoreRecycledBooks(deps, [folderRecycledId!]);
    expect(restoreFolder.restoredCount).toBe(1);
    expect(existsSync(join(folderPath, '01.mp3'))).toBe(true);
    expect(existsSync(join(folderPath, '02.mp3'))).toBe(true);
    expect((await listRecycledBooks(deps, { source: 'inbox' })).total).toBe(0);

    // Delete again and test await emptyRecycleBin({ source: 'inbox' }) without touching library bin
    const reTrash = await deleteInboxItemsAsync(
      { db: conn.db, config: deps.config },
      [
        {
          sourceRelativePath: 'Inbox Standalone.m4b',
          sourceKind: 'file',
          title: 'Inbox Standalone',
        },
      ],
      { mode: 'recycle_bin', actorUserId: userId }
    );
    expect(reTrash.recycledIds.length).toBe(1);

    const emptyInbox = await emptyRecycleBin(deps, { source: 'inbox' });
    expect(emptyInbox.deletedCount).toBe(1);
    expect((await listRecycledBooks(deps, { source: 'inbox' })).total).toBe(0);
    expect((await listRecycledBooks(deps)).total).toBe(1);

    // Test auto-purge of expired inbox item
    const reTrash2 = await deleteInboxItemsAsync(
      { db: conn.db, config: deps.config },
      [
        {
          sourceRelativePath: 'Author A/Inbox Folder Book',
          sourceKind: 'folder',
          title: 'Inbox Folder Book',
        },
      ],
      { mode: 'recycle_bin', actorUserId: userId }
    );
    const expiredId = reTrash2.recycledIds[0]!;
    const fortyDaysAgo = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString();
    conn.db
      .update(recycledInboxItems)
      .set({ trashedAt: fortyDaysAgo })
      .where(eq(recycledInboxItems.id, expiredId))
      .run();

    setRecycleBinRetentionDays(conn.db, 30);
    const purged = await purgeExpiredRecycledBooks(deps);
    expect(purged.deletedBookIds).toContain(expiredId);
    expect(existsSync(join(inboxDir, RECYCLE_BIN_DIR_NAME, expiredId))).toBe(false);
  });

  test('resolves sidecar cover image for recycled inbox items', async () => {
    const deps = makeDeps();
    const inboxDir = join(tmpRoot, 'inbox');
    mkdirSync(inboxDir, { recursive: true });
    setInboxConfig(conn.db, deps.config, { inboxPath: inboxDir });

    // Minimal valid 1x1 PNG header
    const pngBytes = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44,
      0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
    ]);

    const filePath = join(inboxDir, 'WithCover.m4b');
    const coverPath = join(inboxDir, 'WithCover.png');
    writeFileSync(filePath, Buffer.alloc(64));
    writeFileSync(coverPath, pngBytes);

    const delRes = await deleteInboxItemsAsync(
      { db: conn.db, config: deps.config },
      [{ sourceRelativePath: 'WithCover.m4b', sourceKind: 'file', title: 'With Cover' }],
      { mode: 'recycle_bin', actorUserId: userId }
    );
    const recycledId = delRes.recycledIds[0]!;

    const cover = await resolveRecycledInboxCover(deps, recycledId);
    expect(cover).not.toBeNull();
    expect(cover?.mimeType).toBe('image/png');
    expect(cover?.bytes.byteLength).toBe(pngBytes.byteLength);
  });

  test('extracts embedded EPUB cover art and reports mediaKind=ebook for recycled inbox and library EPUBs', async () => {
    const deps = makeDeps();
    const inboxDir = join(tmpRoot, 'inbox-epub');
    mkdirSync(inboxDir, { recursive: true });
    setInboxConfig(conn.db, deps.config, { inboxPath: inboxDir });

    // Minimal valid 1x1 PNG header
    const pngBytes = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44,
      0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
    ]);
    const buildMiniEpub = (title: string): Uint8Array => {
      const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;
      const opfXml = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>${title}</dc:title>
  </metadata>
  <manifest>
    <item id="cover-img" href="images/cover.png" media-type="image/png" properties="cover-image"/>
  </manifest>
</package>`;
      return zipSync(
        {
          mimetype: strToU8('application/epub+zip'),
          'META-INF/container.xml': strToU8(containerXml),
          'OEBPS/content.opf': strToU8(opfXml),
          'OEBPS/images/cover.png': pngBytes,
        },
        { level: 0 }
      );
    };

    // 1. Single-file inbox EPUB
    writeFileSync(join(inboxDir, 'Blood World.epub'), buildMiniEpub('Blood World'));
    // 2. Folder-based inbox EPUB
    mkdirSync(join(inboxDir, 'EpubFolder'), { recursive: true });
    writeFileSync(join(inboxDir, 'EpubFolder', 'Book.epub'), buildMiniEpub('Folder Book'));
    // 3. Single-file inbox audiobook
    writeFileSync(join(inboxDir, 'AudioBook.m4b'), Buffer.alloc(64));

    const delRes = await deleteInboxItemsAsync(
      { db: conn.db, config: deps.config },
      [
        { sourceRelativePath: 'Blood World.epub', sourceKind: 'file', title: 'Blood World' },
        { sourceRelativePath: 'EpubFolder', sourceKind: 'folder', title: 'Folder Book' },
        { sourceRelativePath: 'AudioBook.m4b', sourceKind: 'file', title: 'Audio Book' },
      ],
      { mode: 'recycle_bin', actorUserId: userId }
    );
    expect(delRes.recycledIds.length).toBe(3);
    const [singleEpubId, folderEpubId, audioInboxId] = delRes.recycledIds;

    // 4. Library ebook-only book (has bookEbooks row, no tracks)
    const now = new Date().toISOString();
    const libEbookId = crypto.randomUUID();
    const libEbookDir = join(audioDir, 'Author E', 'Ebook Only');
    mkdirSync(libEbookDir, { recursive: true });
    writeFileSync(join(libEbookDir, 'Ebook Only.epub'), buildMiniEpub('Ebook Only'));
    conn.db
      .insert(books)
      .values({
        id: libEbookId,
        libraryId: libId,
        folderId,
        relativePath: 'Author E/Ebook Only',
        isSingleFile: false,
        title: 'Ebook Only',
        author: 'Author E',
        durationSec: 0,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    conn.db
      .insert(bookEbooks)
      .values({
        id: `ebk-${libEbookId}`,
        bookId: libEbookId,
        isPrimary: true,
        storageKind: 'library',
        relativePath: 'Author E/Ebook Only/Ebook Only.epub',
        filename: 'Ebook Only.epub',
        sizeBytes: 256,
        sha256: 'test-sha256',
        mtimeMs: Date.now(),
        createdAt: now,
        updatedAt: now,
      })
      .run();
    await moveBooksToRecycleBin(deps, [libEbookId], userId, 'admin');

    // Cover extraction works for both single-file and folder inbox EPUBs
    const singleCover = await resolveRecycledInboxCover(deps, singleEpubId!);
    expect(singleCover).not.toBeNull();
    expect(singleCover?.mimeType).toBe('image/png');
    expect(singleCover?.bytes.byteLength).toBe(pngBytes.byteLength);

    const folderCover = await resolveRecycledInboxCover(deps, folderEpubId!);
    expect(folderCover).not.toBeNull();
    expect(folderCover?.mimeType).toBe('image/png');
    expect(folderCover?.bytes.byteLength).toBe(pngBytes.byteLength);

    // listRecycledBooks reports mediaKind accurately for all 4 items
    const listed = await listRecycledBooks(deps);
    const byId = new Map(listed.items.map((i) => [i.id, i]));
    expect(byId.get(singleEpubId!)?.mediaKind).toBe('ebook');
    expect(byId.get(folderEpubId!)?.mediaKind).toBe('ebook');
    expect(byId.get(audioInboxId!)?.mediaKind).toBe('audiobook');
    expect(byId.get(libEbookId)?.mediaKind).toBe('ebook');
  });

  async function seedBookWithTrashedVersion(relDir: string, title: string) {
    const { bookId } = seedFolderBook(title, relDir, 'main.m4b');
    const primaryVersionId = ensurePrimaryVersionForBook(conn.db, bookId);
    if (!primaryVersionId) {
      throw new Error('Expected primary version ID');
    }

    const now = new Date().toISOString();
    const altVersionId = crypto.randomUUID();
    const altSubdir = `${relDir}/.versions/${altVersionId}`;
    mkdirSync(join(audioDir, altSubdir), { recursive: true });
    writeFileSync(join(audioDir, altSubdir, 'original.mp3'), Buffer.alloc(2048, 2));

    conn.db
      .insert(bookVersions)
      .values({
        id: altVersionId,
        bookId,
        label: 'Original MP3',
        format: 'mp3',
        codec: 'mp3',
        bitrate: 128000,
        mono: false,
        isPrimary: false,
        storageSubdir: altSubdir,
        trackCount: 1,
        totalSizeBytes: 2048,
        durationSec: 3600,
        sourceVersionId: primaryVersionId,
        createdFrom: 'scan',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const altTrackId = crypto.randomUUID();
    conn.db
      .insert(tracks)
      .values({
        id: altTrackId,
        bookId,
        folderId,
        versionId: altVersionId,
        relativePath: `${altSubdir}/original.mp3`,
        filename: 'original.mp3',
        trackIndex: 0,
        durationSec: 3600,
        sizeBytes: 2048,
        mtimeMs: Date.now(),
        fingerprint: `fp-${altTrackId}`,
        mimeType: 'audio/mpeg',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const trashed = await trashBookVersion(conn.db, bookId, altVersionId, {
      userId,
      username: 'admin',
    });

    return { bookId, primaryVersionId, versionId: altVersionId, trashed };
  }

  test('lists, filters, restores, and deletes recycled audio versions in the Recycle Bin', async () => {
    const deps = makeDeps();
    setRecycleBinRetentionDays(conn.db, 30);

    const { bookId, versionId, trashed } = await seedBookWithTrashedVersion(
      'Author V/Book With Version',
      'Book With Version'
    );
    expect(trashed.trashedAt).not.toBeNull();
    expect(trashed.trashedRecycleDir).not.toBeNull();
    const recycleDirAbs = join(audioDir, trashed.trashedRecycleDir!);
    expect(existsSync(recycleDirAbs)).toBe(true);

    // Book detail listBookVersions(includeTrashed) includes expiresAt only on trashed versions
    const bookVersionsList = listBookVersions(conn.db, bookId, { includeTrashed: true });
    const activeRow = bookVersionsList.find((v) => v.id !== versionId);
    const trashedRow = bookVersionsList.find((v) => v.id === versionId);
    expect(activeRow?.expiresAt).toBeNull();
    expect(trashedRow?.expiresAt).not.toBeNull();

    // listRecycledBooks surfaces recycled version with source='version' and filters cleanly
    const allBin = await listRecycledBooks(deps);
    expect(allBin.total).toBe(1);
    expect(allBin.totalSizeBytes).toBe(2048);
    expect(allBin.items[0]).toMatchObject({
      id: versionId,
      source: 'version',
      bookId,
      bookTrashed: false,
      libraryId: libId,
      libraryName: 'Main Library',
      versionLabel: 'Original MP3',
      versionFormat: 'mp3',
      versionTrackCount: 1,
      filesMoved: true,
      sizeBytes: 2048,
    });
    expect(allBin.items[0]?.expiresAt).not.toBeNull();

    expect((await listRecycledBooks(deps, { source: 'version' })).total).toBe(1);
    expect((await listRecycledBooks(deps, { libraryId: libId })).total).toBe(1);
    expect((await listRecycledBooks(deps, { source: 'library' })).total).toBe(0);
    expect((await listRecycledBooks(deps, { source: 'inbox' })).total).toBe(0);

    // Restore through unified restoreRecycledBooks
    const restored = await restoreRecycledBooks(deps, [versionId], { userId, username: 'admin' });
    expect(restored.restoredCount).toBe(1);
    expect(restored.restoredBookIds).toEqual([versionId]);
    expect(existsSync(recycleDirAbs)).toBe(false);
    expect(
      existsSync(join(audioDir, 'Author V/Book With Version/.versions', versionId, 'original.mp3'))
    ).toBe(true);
    expect((await listRecycledBooks(deps)).total).toBe(0);

    // Trash again, then await emptyRecycleBin({ source: 'version' }) purges only versions
    const { bookId: otherBookId } = seedFolderBook('Other Deleted Book', 'Author O/Other Book');
    await moveBooksToRecycleBin(deps, [otherBookId], userId, 'admin');
    const trashedAgain = await trashBookVersion(conn.db, bookId, versionId, {
      userId,
      username: 'admin',
    });
    const recycleDirAgain = join(audioDir, trashedAgain.trashedRecycleDir!);
    expect(existsSync(recycleDirAgain)).toBe(true);
    expect((await listRecycledBooks(deps)).total).toBe(2);

    const emptiedVersions = await emptyRecycleBin(deps, { source: 'version' });
    expect(emptiedVersions.deletedCount).toBe(1);
    expect(emptiedVersions.deletedBookIds).toEqual([versionId]);
    expect(existsSync(recycleDirAgain)).toBe(false);
    expect((await listRecycledBooks(deps)).total).toBe(1);
    expect((await listRecycledBooks(deps, { source: 'library' })).total).toBe(1);
  });

  test('guards restoring version while parent book is trashed, cleans up files on parent purge, and expires versions', async () => {
    const deps = makeDeps();
    setRecycleBinRetentionDays(conn.db, 14);

    // 1. Parent book trashed after version was trashed
    const { bookId, versionId } = await seedBookWithTrashedVersion(
      'Author P/Parent Book',
      'Parent Book'
    );
    await moveBooksToRecycleBin(deps, [bookId], userId, 'admin');

    const blockedRestore = await restoreRecycledBooks(deps, [versionId], {
      userId,
      username: 'admin',
    });
    expect(blockedRestore.restoredCount).toBe(0);
    expect(blockedRestore.conflicts).toHaveLength(1);
    expect(blockedRestore.conflicts[0]?.reason).toContain('Restore the parent audiobook');

    // Joint restore of both parent book and version succeeds in one call
    const jointRestore = await restoreRecycledBooks(deps, [versionId, bookId], {
      userId,
      username: 'admin',
    });
    expect(jointRestore.restoredCount).toBe(2);
    expect(jointRestore.conflicts).toHaveLength(0);
    expect((await listRecycledBooks(deps)).total).toBe(0);

    // 2. Permanently deleting a trashed parent book also removes its trashed version files on disk
    const reTrashedVersion = await trashBookVersion(conn.db, bookId, versionId, {
      userId,
      username: 'admin',
    });
    const versionBinDir = join(audioDir, reTrashedVersion.trashedRecycleDir!);
    expect(existsSync(versionBinDir)).toBe(true);
    await moveBooksToRecycleBin(deps, [bookId], userId, 'admin');

    const purgedParent = await permanentlyDeleteRecycledBooks(deps, [bookId]);
    expect(purgedParent.deletedCount).toBe(1);
    expect(existsSync(versionBinDir)).toBe(false);
    expect((await listRecycledBooks(deps)).total).toBe(0);

    // 3. Auto-purge deletes expired recycled versions
    const { versionId: expVersionId, trashed: expTrashed } = await seedBookWithTrashedVersion(
      'Author E/Expiring Book',
      'Expiring Book'
    );
    const expBinDir = join(audioDir, expTrashed.trashedRecycleDir!);
    expect(existsSync(expBinDir)).toBe(true);

    const twentyDaysAgo = new Date(Date.now() - 20 * 24 * 60 * 60 * 1000).toISOString();
    conn.db
      .update(bookVersions)
      .set({ trashedAt: twentyDaysAgo })
      .where(eq(bookVersions.id, expVersionId))
      .run();

    const expiredRes = await purgeExpiredRecycledBooks(deps);
    expect(expiredRes.deletedCount).toBe(1);
    expect(expiredRes.deletedBookIds).toContain(expVersionId);
    expect(existsSync(expBinDir)).toBe(false);
    expect((await listRecycledBooks(deps)).total).toBe(0);
  });

  test('resolves preview stream file and ephemeral playback detail for recycled audio versions', async () => {
    const deps = makeDeps();
    const { bookId, primaryVersionId, versionId } = await seedBookWithTrashedVersion(
      'Author S/Streamable Book',
      'Streamable Book'
    );

    const altTrack = conn.db.select().from(tracks).where(eq(tracks.versionId, versionId)).get()!;
    conn.db
      .insert(chapters)
      .values({
        id: crypto.randomUUID(),
        bookId,
        trackId: altTrack.id,
        chapterIndex: 0,
        title: 'Opening Chapter',
        startSec: 0,
        endSec: 1800,
      })
      .run();

    // Non-trashed primary version cannot be previewed via recycled endpoint
    expect(resolveRecycledVersionPreviewFile(deps, primaryVersionId, 0)).toBeNull();
    expect(getRecycledVersionPlaybackDetail(deps, primaryVersionId)).toBeNull();

    // Valid trashed version resolves file and rejects out-of-range trackIndex
    const resolved = resolveRecycledVersionPreviewFile(deps, versionId, 0);
    expect(resolved).not.toBeNull();
    expect(resolved?.mimeType).toBe('audio/mpeg');
    expect(existsSync(resolved!.filePath)).toBe(true);
    expect(resolveRecycledVersionPreviewFile(deps, versionId, 1)).toBeNull();
    expect(resolveRecycledVersionPreviewFile(deps, versionId, -1)).toBeNull();

    // Ephemeral BookDetail is keyed by versionId (not bookId) so book progress is untouched
    const detail = getRecycledVersionPlaybackDetail(deps, versionId) as {
      id: string;
      title: string;
      progress: unknown;
      tracks: Array<{ streamUrl: string; bookId: string }>;
      chapters: Array<{ bookId: string; title: string }>;
    } | null;
    expect(detail).not.toBeNull();
    expect(detail?.id).toBe(versionId);
    expect(detail?.title).toBe('Streamable Book (Original MP3)');
    expect(detail?.progress).toBeNull();
    expect(detail?.tracks).toHaveLength(1);
    expect(detail?.tracks[0]?.bookId).toBe(versionId);
    expect(detail?.tracks[0]?.streamUrl).toBe(
      `/api/admin/recycle-bin/versions/${versionId}/stream?track=0`
    );
    expect(detail?.chapters).toHaveLength(1);
    expect(detail?.chapters[0]?.bookId).toBe(versionId);
    expect(detail?.chapters[0]?.title).toBe('Opening Chapter');

    // After restoring, recycled preview returns null
    await restoreRecycledBooks(deps, [versionId], { userId, username: 'admin' });
    expect(resolveRecycledVersionPreviewFile(deps, versionId, 0)).toBeNull();
    expect(getRecycledVersionPlaybackDetail(deps, versionId)).toBeNull();
  });

  test('rolls back already-moved tracks when a later track fails during shared-folder trash', async () => {
    const deps = makeDeps();
    const sharedDir = join(audioDir, 'SharedAuthor');
    mkdirSync(join(sharedDir, 'OtherBook'), { recursive: true });
    writeFileSync(join(sharedDir, 'OtherBook', 'other.mp3'), 'other-bytes');
    const realTrack1 = join(sharedDir, 'part1.mp3');
    writeFileSync(realTrack1, 'track-1-bytes');

    const now = new Date().toISOString();
    const bookId = crypto.randomUUID();
    const otherBookId = crypto.randomUUID();

    deps.db
      .insert(books)
      .values([
        {
          id: bookId,
          libraryId: libId,
          folderId,
          title: 'Rollback Book',
          relativePath: 'SharedAuthor',
          durationSec: 200,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: otherBookId,
          libraryId: libId,
          folderId,
          title: 'Nested Other Book',
          relativePath: 'SharedAuthor/OtherBook',
          durationSec: 100,
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    deps.db
      .insert(tracks)
      .values([
        {
          id: crypto.randomUUID(),
          bookId,
          trackIndex: 0,
          filename: 'part1.mp3',
          relativePath: 'SharedAuthor/part1.mp3',
          mimeType: 'audio/mpeg',
          durationSec: 100,
          sizeBytes: 13,
          mtimeMs: Date.now(),
          fingerprint: 'fp-rb-1',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: crypto.randomUUID(),
          bookId,
          trackIndex: 1,
          filename: 'part1.mp3',
          relativePath: 'OtherRoot/part1.mp3',
          mimeType: 'audio/mpeg',
          durationSec: 100,
          sizeBytes: 13,
          mtimeMs: Date.now(),
          fingerprint: 'fp-rb-2',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    const res = await moveBooksToRecycleBin(deps, [bookId], userId, 'admin');
    expect(res.trashedCount).toBe(0);
    expect(res.filesMovedCount).toBe(0);
    expect(res.warnings.some((w) => w.includes('Failed to move files'))).toBe(true);
    // Track 1 must have been rolled back to its original path
    expect(existsSync(realTrack1)).toBe(true);
    const dbBook = deps.db.select().from(books).where(eq(books.id, bookId)).get();
    expect(dbBook?.trashedAt).toBeNull();
  });

  test('trashes, restores, and purges a standalone single-file book with an alternate version sharing the same basename', async () => {
    const deps = makeDeps();
    const now = new Date().toISOString();
    const bookId = crypto.randomUUID();
    const primaryVerId = crypto.randomUUID();
    const altVerId = crypto.randomUUID();

    const primaryFile = join(audioDir, 'Standalone.m4b');
    const altDir = join(audioDir, '.versions', bookId, altVerId);
    const altFile = join(altDir, 'Standalone.m4b');
    mkdirSync(altDir, { recursive: true });
    writeFileSync(primaryFile, 'primary-audio');
    writeFileSync(altFile, 'alternate-audio');

    deps.db
      .insert(books)
      .values({
        id: bookId,
        libraryId: libId,
        folderId,
        title: 'Standalone Multi-Version',
        relativePath: 'Standalone.m4b',
        durationSec: 200,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    deps.db
      .insert(bookVersions)
      .values([
        {
          id: primaryVerId,
          bookId,
          label: 'Opus',
          format: 'm4b',
          isPrimary: true,
          storageSubdir: null,
          durationSec: 200,
          totalSizeBytes: 13,
          trackCount: 1,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: altVerId,
          bookId,
          label: 'Original',
          format: 'm4b',
          isPrimary: false,
          storageSubdir: `.versions/${bookId}/${altVerId}`,
          durationSec: 200,
          totalSizeBytes: 15,
          trackCount: 1,
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    deps.db
      .insert(tracks)
      .values([
        {
          id: crypto.randomUUID(),
          bookId,
          folderId,
          versionId: primaryVerId,
          trackIndex: 0,
          filename: 'Standalone.m4b',
          relativePath: 'Standalone.m4b',
          mimeType: 'audio/mp4',
          durationSec: 200,
          sizeBytes: 13,
          mtimeMs: Date.now(),
          fingerprint: 'fp-standalone-primary',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: crypto.randomUUID(),
          bookId,
          folderId,
          versionId: altVerId,
          trackIndex: 0,
          filename: 'Standalone.m4b',
          relativePath: `.versions/${bookId}/${altVerId}/Standalone.m4b`,
          mimeType: 'audio/mp4',
          durationSec: 200,
          sizeBytes: 15,
          mtimeMs: Date.now(),
          fingerprint: 'fp-standalone-alt',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    // 1. Trash succeeds without UNIQUE constraint collision on matching basenames
    const trashRes = await moveBooksToRecycleBin(deps, [bookId], userId, 'admin');
    expect(trashRes.trashedCount).toBe(1);
    expect(trashRes.warnings).toHaveLength(0);
    expect(existsSync(primaryFile)).toBe(false);
    expect(existsSync(altFile)).toBe(false);
    const trashedAltVer = deps.db
      .select()
      .from(bookVersions)
      .where(eq(bookVersions.id, altVerId))
      .get();
    expect(trashedAltVer?.storageSubdir).toBe(`.recycle-bin/${bookId}/.versions/${altVerId}`);

    // 2. Restore moves both primary and alternate version back to their original paths
    const restoreRes = await restoreRecycledBooks(deps, [bookId]);
    expect(restoreRes.restoredCount).toBe(1);
    expect(restoreRes.conflicts).toHaveLength(0);
    expect(existsSync(primaryFile)).toBe(true);
    expect(existsSync(altFile)).toBe(true);
    const restoredAltVer = deps.db
      .select()
      .from(bookVersions)
      .where(eq(bookVersions.id, altVerId))
      .get();
    expect(restoredAltVer?.storageSubdir).toBe(`.versions/${bookId}/${altVerId}`);

    // 3. Re-trash and purge removes both recycled primary and alternate version files cleanly
    await moveBooksToRecycleBin(deps, [bookId], userId, 'admin');
    const purgeRes = await permanentlyDeleteRecycledBooks(deps, [bookId]);
    expect(purgeRes.deletedCount).toBe(1);
    expect(existsSync(join(audioDir, '.recycle-bin', bookId))).toBe(false);
    expect(existsSync(altFile)).toBe(false);
  });

  test('persists trashedBatchId and trashedBatchLabel for library and inbox batch deletes, resolves by batchId, and clears on restore', async () => {
    const deps = makeDeps();
    const now = new Date().toISOString();
    const bookBatchId = crypto.randomUUID();

    // Seed two library books
    const b1Id = crypto.randomUUID();
    const b2Id = crypto.randomUUID();
    for (const [id, title, rel] of [
      [b1Id, 'Mistborn 1', 'Brandon Sanderson/Mistborn 1'],
      [b2Id, 'Mistborn 2', 'Brandon Sanderson/Mistborn 2'],
    ] as const) {
      const dir = join(audioDir, rel);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'part1.mp3'), 'audio');
      deps.db
        .insert(books)
        .values({
          id,
          libraryId: libId,
          folderId,
          title,
          author: 'Brandon Sanderson',
          relativePath: rel,
          durationSec: 120,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      deps.db
        .insert(tracks)
        .values({
          id: crypto.randomUUID(),
          bookId: id,
          folderId,
          trackIndex: 0,
          filename: 'part1.mp3',
          relativePath: `${rel}/part1.mp3`,
          mimeType: 'audio/mpeg',
          durationSec: 120,
          sizeBytes: 5,
          mtimeMs: Date.now(),
          fingerprint: `fp-${id}`,
          createdAt: now,
          updatedAt: now,
        })
        .run();
    }

    const trashRes = await moveBooksToRecycleBin(deps, [b1Id, b2Id], userId, 'admin', {
      trashedBatchId: bookBatchId,
      trashedBatchLabel: 'Author: Brandon Sanderson',
    });
    expect(trashRes.trashedCount).toBe(2);

    const listedBooks = await listRecycledBooks(deps, { source: 'library' });
    expect(listedBooks.items).toHaveLength(2);
    expect(listedBooks.items.every((i) => i.trashedBatchId === bookBatchId)).toBe(true);
    expect(
      listedBooks.items.every((i) => i.trashedBatchLabel === 'Author: Brandon Sanderson')
    ).toBe(true);
    expect(resolveRecycleBatchItemIds(deps, bookBatchId).sort()).toEqual([b1Id, b2Id].sort());

    // Restore one book -> batch shrinks to 1 remaining, restored book clears batch columns
    const partialRestore = await restoreRecycledBooks(deps, [b1Id]);
    expect(partialRestore.restoredCount).toBe(1);
    const restoredRow = deps.db.select().from(books).where(eq(books.id, b1Id)).get();
    expect(restoredRow?.trashedBatchId).toBeNull();
    expect(restoredRow?.trashedBatchLabel).toBeNull();
    expect(resolveRecycleBatchItemIds(deps, bookBatchId)).toEqual([b2Id]);

    // Inbox batch delete
    const inboxDir = join(tmpRoot, 'inbox');
    mkdirSync(join(inboxDir, 'Inbox Book A'), { recursive: true });
    mkdirSync(join(inboxDir, 'Inbox Book B'), { recursive: true });
    writeFileSync(join(inboxDir, 'Inbox Book A', 'a.mp3'), 'a');
    writeFileSync(join(inboxDir, 'Inbox Book B', 'b.mp3'), 'b');
    setInboxConfig(deps.db, deps.config, { inboxPath: inboxDir });

    const inboxBatchId = crypto.randomUUID();
    const inboxDel = await deleteInboxItemsAsync(
      { config: deps.config, db: deps.db },
      [
        { sourceRelativePath: 'Inbox Book A', sourceKind: 'folder', title: 'Inbox Book A' },
        { sourceRelativePath: 'Inbox Book B', sourceKind: 'folder', title: 'Inbox Book B' },
      ],
      {
        mode: 'recycle_bin',
        actorUserId: userId,
        trashedBatchId: inboxBatchId,
        trashedBatchLabel: 'Inbox batch',
      }
    );
    expect(inboxDel.recycledIds).toHaveLength(2);
    const listedInbox = await listRecycledBooks(deps, { source: 'inbox' });
    expect(listedInbox.items).toHaveLength(2);
    expect(listedInbox.items.every((i) => i.trashedBatchId === inboxBatchId)).toBe(true);
    expect(listedInbox.items.every((i) => i.trashedBatchLabel === 'Inbox batch')).toBe(true);
    expect(resolveRecycleBatchItemIds(deps, inboxBatchId).sort()).toEqual(
      [...inboxDel.recycledIds].sort()
    );
  });

  test('resolves recycled inbox EPUB files and reports hasEbook for library and inbox items', async () => {
    const deps = makeDeps();
    const now = new Date().toISOString();

    // 1. Recycled library book with companion EPUB
    const bookDir = join(audioDir, 'Author', 'EbookNovel');
    mkdirSync(bookDir, { recursive: true });
    writeFileSync(join(bookDir, 'novel.epub'), Buffer.from('PK\x03\x04library-epub'));
    const libBookId = crypto.randomUUID();
    deps.db
      .insert(books)
      .values({
        id: libBookId,
        libraryId: libId,
        folderId,
        relativePath: 'Author/EbookNovel/novel.epub',
        title: 'Ebook Novel',
        author: 'Author',
        durationSec: 0,
        isSingleFile: true,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    deps.db
      .insert(bookEbooks)
      .values({
        id: `ebk-${libBookId}`,
        bookId: libBookId,
        isPrimary: true,
        storageKind: 'library',
        folderId,
        relativePath: 'Author/EbookNovel/novel.epub',
        filename: 'novel.epub',
        mimeType: 'application/epub+zip',
        sizeBytes: 16,
        mtimeMs: Date.now(),
        sha256: 'deadbeef1234',
        source: 'scan',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const trashRes = await moveBooksToRecycleBin(deps, [libBookId], userId, 'admin');
    expect(trashRes.trashedCount).toBe(1);

    const listedLibrary = await listRecycledBooks(deps, { source: 'library' });
    const libItem = listedLibrary.items.find((i) => i.id === libBookId);
    expect(libItem?.mediaKind).toBe('ebook');
    expect(libItem?.hasEbook).toBe(true);

    // 2. Recycled inbox single EPUB + audio-only item
    const inboxDir = join(tmpRoot, 'inbox-ebook-preview');
    mkdirSync(inboxDir, { recursive: true });
    writeFileSync(join(inboxDir, 'sample.epub'), Buffer.from('PK\x03\x04inbox-epub'));
    writeFileSync(join(inboxDir, 'audio.mp3'), Buffer.from('fake-mp3'));
    setInboxConfig(deps.db, deps.config, { inboxPath: inboxDir });

    const inboxDel = await deleteInboxItemsAsync(
      { config: deps.config, db: deps.db },
      [
        { sourceRelativePath: 'sample.epub', sourceKind: 'file', title: 'Sample EPUB' },
        { sourceRelativePath: 'audio.mp3', sourceKind: 'file', title: 'Audio Only' },
      ],
      { mode: 'recycle_bin', actorUserId: userId }
    );
    expect(inboxDel.recycledIds).toHaveLength(2);

    const listedInbox = await listRecycledBooks(deps, { source: 'inbox' });
    const epubInboxItem = listedInbox.items.find((i) => i.title === 'Sample EPUB');
    const audioInboxItem = listedInbox.items.find((i) => i.title === 'Audio Only');
    expect(epubInboxItem?.mediaKind).toBe('ebook');
    expect(epubInboxItem?.hasEbook).toBe(true);
    expect(audioInboxItem?.mediaKind).toBe('audiobook');
    expect(audioInboxItem?.hasEbook).toBe(false);

    const resolvedEpub = resolveRecycledInboxEbookFile(deps, epubInboxItem!.id);
    expect(resolvedEpub).not.toBeNull();
    expect(resolvedEpub?.filename).toBe('sample.epub');
    expect(resolveRecycledInboxEbookFile(deps, audioInboxItem!.id)).toBeNull();
  });

  test('moves and restores standalone single-file book .jpeg sidecar cover without leaving orphans', async () => {
    const deps = makeDeps();
    const now = new Date().toISOString();
    const authorDir = join(audioDir, 'JpegAuthor');
    mkdirSync(authorDir, { recursive: true });
    const audioPath = join(authorDir, 'SoloBook.m4b');
    const jpegCoverPath = join(authorDir, 'SoloBook.jpeg');
    writeFileSync(audioPath, 'fake-m4b-data');
    writeFileSync(jpegCoverPath, 'fake-jpeg-cover');

    const bookId = crypto.randomUUID();
    deps.db
      .insert(books)
      .values({
        id: bookId,
        libraryId: libId,
        folderId,
        relativePath: 'JpegAuthor/SoloBook.m4b',
        title: 'Solo Book',
        author: 'JpegAuthor',
        durationSec: 600,
        isSingleFile: true,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    deps.db
      .insert(tracks)
      .values({
        id: crypto.randomUUID(),
        bookId,
        folderId,
        trackIndex: 0,
        filename: 'SoloBook.m4b',
        relativePath: 'JpegAuthor/SoloBook.m4b',
        mimeType: 'audio/mp4',
        sizeBytes: 13,
        durationSec: 600,
        mtimeMs: Date.now(),
        fingerprint: 'fp-jpeg-solo',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const trashRes = await moveBooksToRecycleBin(deps, [bookId], userId, 'admin');
    expect(trashRes.trashedCount).toBe(1);
    expect(existsSync(audioPath)).toBe(false);
    expect(existsSync(jpegCoverPath)).toBe(false);
    expect(existsSync(join(audioDir, '.recycle-bin', bookId, 'SoloBook.m4b'))).toBe(true);
    expect(existsSync(join(audioDir, '.recycle-bin', bookId, 'SoloBook.jpeg'))).toBe(true);

    const restoreRes = await restoreRecycledBooks(deps, [bookId], { userId, username: 'admin' });
    expect(restoreRes.restoredCount).toBe(1);
    expect(existsSync(audioPath)).toBe(true);
    expect(existsSync(jpegCoverPath)).toBe(true);
    expect(existsSync(join(audioDir, '.recycle-bin', bookId))).toBe(false);
  });
});
