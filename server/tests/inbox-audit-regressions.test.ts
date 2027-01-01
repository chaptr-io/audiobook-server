import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { eq } from 'drizzle-orm';
import { strToU8, zipSync } from 'fflate';
import { activityLog, bookEbooks, books, libraries, libraryFolders } from '../src/db/schema';
import { setInboxConfig } from '../src/lib/app-settings';
import {
  executeInboxImportItem,
  loadPersistedInboxScanCache,
  previewInboxItems,
  prunePersistedInboxScanCache,
  scanInbox,
  splitInboxFolderItem,
  updatePersistedInboxScanItems,
} from '../src/services/inbox';
import { collectCompanionFilesRecursive } from '../src/services/inbox/import-executor';
import { createMp3Fixture } from './helpers/fixtures';
import { createTestContext, type TestContext } from './helpers/test-app';

function createSampleEpub(title: string, author: string): Uint8Array {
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
    <dc:creator>${author}</dc:creator>
  </metadata>
  <manifest><item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/></manifest>
  <spine><itemref idref="ch1"/></spine>
</package>`;
  return zipSync(
    {
      mimetype: strToU8('application/epub+zip'),
      'META-INF/container.xml': strToU8(containerXml),
      'OEBPS/content.opf': strToU8(opfXml),
      'OEBPS/ch1.xhtml': strToU8(`<html><body><p>${title}</p></body></html>`),
    },
    { level: 0 }
  );
}

describe('Inbox audit regressions', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  test('#1: rejects .recycle-bin ebook paths, invalid magic bytes, and missing ebooks upfront', async () => {
    ctx = createTestContext();
    const inboxDir = join(dirname(ctx.audiobooksDir), 'inbox');
    mkdirSync(join(inboxDir, '.recycle-bin', 'abc'), { recursive: true });
    setInboxConfig(ctx.deps.db, ctx.deps.config, { inboxPath: inboxDir, autoQuickMatch: false });

    const lib = ctx.deps.db.select().from(libraries).get()!;
    const folder = ctx.deps.db.select().from(libraryFolders).get()!;

    // 1. Valid EPUB in inbox, then craft ebook-only item pointing into .recycle-bin
    writeFileSync(
      join(inboxDir, '.recycle-bin', 'abc', 'Secret.epub'),
      createSampleEpub('Secret', 'Anon')
    );
    writeFileSync(join(inboxDir, 'Fake.epub'), 'NOT A ZIP OR EPUB');

    const scanned = await scanInbox(ctx.deps, { autoQuickMatch: false });
    const fakeItem = scanned.items.find((it) => it.sourceRelativePath === 'Fake.epub')!;
    expect(fakeItem).toBeDefined();

    // Invalid magic bytes fails upfront without creating target directory
    const badMagic = await executeInboxImportItem(ctx.deps, {
      inboxPath: inboxDir,
      item: { ...fakeItem, targetLibraryId: lib.id, targetFolderId: folder.id },
    });
    expect(badMagic.status).toBe('failed');
    expect(existsSync(join(ctx.audiobooksDir, fakeItem.targetRelativePath))).toBe(false);

    // Crafted .recycle-bin sourceRelativePath fails upfront
    const recycleAttempt = await executeInboxImportItem(ctx.deps, {
      inboxPath: inboxDir,
      item: {
        ...fakeItem,
        targetLibraryId: lib.id,
        targetFolderId: folder.id,
        ebook: {
          ...fakeItem.ebook!,
          sourceRelativePath: '.recycle-bin/abc/Secret.epub',
        },
      },
    });
    expect(recycleAttempt.status).toBe('failed');
    expect(existsSync(join(inboxDir, '.recycle-bin', 'abc', 'Secret.epub'))).toBe(true);
  });

  test('#2: merge_audio rollback restores pre-existing metadata.json and cover.jpg instead of deleting them', async () => {
    ctx = createTestContext();
    const inboxDir = join(dirname(ctx.audiobooksDir), 'inbox');
    mkdirSync(join(inboxDir, 'Dune'), { recursive: true });
    setInboxConfig(ctx.deps.db, ctx.deps.config, { inboxPath: inboxDir, autoQuickMatch: false });

    const lib = ctx.deps.db.select().from(libraries).get()!;
    const folder = ctx.deps.db.select().from(libraryFolders).get()!;

    // Existing folder-backed ebook book with metadata.json and cover.jpg
    const bookRel = 'Frank Herbert/Dune';
    const bookDir = join(ctx.audiobooksDir, bookRel);
    mkdirSync(bookDir, { recursive: true });
    const origMeta = JSON.stringify({ title: 'Original Dune', author: 'Frank Herbert' });
    const origCover = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
    writeFileSync(join(bookDir, 'Dune.epub'), createSampleEpub('Dune', 'Frank Herbert'));
    writeFileSync(join(bookDir, 'metadata.json'), origMeta);
    writeFileSync(join(bookDir, 'cover.jpg'), origCover);

    const nowIso = new Date().toISOString();
    const bookId = '11111111-1111-4111-8111-111111111111';
    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        libraryId: lib.id,
        folderId: folder.id,
        relativePath: bookRel,
        title: 'Dune',
        author: 'Frank Herbert',
        isSingleFile: false,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();
    ctx.deps.db
      .insert(bookEbooks)
      .values({
        id: `ebk-${bookId}`,
        bookId,
        isPrimary: true,
        storageKind: 'library',
        folderId: folder.id,
        relativePath: `${bookRel}/Dune.epub`,
        filename: 'Dune.epub',
        mimeType: 'application/epub+zip',
        sizeBytes: 128,
        mtimeMs: Date.now(),
        sha256: 'abc',
        source: 'scan',
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();

    await createMp3Fixture(join(inboxDir, 'Dune', '01.mp3'), {
      title: 'Dune',
      artist: 'Frank Herbert',
      album: 'Dune',
    });

    const scanned = await scanInbox(ctx.deps, { autoQuickMatch: false });
    const audioItem = scanned.items[0]!;
    expect(audioItem.importAction).toBe('merge_audio');
    expect(audioItem.targetBookId).toBe(bookId);

    // Force rollback via onAfterMove throwing
    let threw = false;
    try {
      await executeInboxImportItem(ctx.deps, {
        inboxPath: inboxDir,
        item: audioItem,
        onAfterMove: async () => {
          throw new Error('Simulated index failure');
        },
      });
    } catch {
      threw = true;
    }
    expect(threw).toBe(true);
    expect(existsSync(join(bookDir, 'metadata.json'))).toBe(true);
    expect(readFileSync(join(bookDir, 'metadata.json'), 'utf8')).toBe(origMeta);
    expect(existsSync(join(bookDir, 'cover.jpg'))).toBe(true);
    expect(readFileSync(join(bookDir, 'cover.jpg')).equals(origCover)).toBe(true);
  });

  test('#3: previewInboxItems transitions default create -> attach_ebook after edit, while forceCreateNew stays create', async () => {
    ctx = createTestContext();
    const inboxDir = join(dirname(ctx.audiobooksDir), 'inbox');
    mkdirSync(inboxDir, { recursive: true });
    setInboxConfig(ctx.deps.db, ctx.deps.config, { inboxPath: inboxDir, autoQuickMatch: false });

    const lib = ctx.deps.db.select().from(libraries).get()!;
    const folder = ctx.deps.db.select().from(libraryFolders).get()!;
    const nowIso = new Date().toISOString();
    const existingBookId = '22222222-2222-4222-8222-222222222222';
    ctx.deps.db
      .insert(books)
      .values({
        id: existingBookId,
        libraryId: lib.id,
        folderId: folder.id,
        relativePath: 'Susanna Clarke/Piranesi',
        title: 'Piranesi',
        author: 'Susanna Clarke',
        asin: 'B084123456',
        isSingleFile: false,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();

    writeFileSync(
      join(inboxDir, 'UnknownBook.epub'),
      createSampleEpub('Unknown Title', 'Unknown Author')
    );
    const scanned = await scanInbox(ctx.deps, { autoQuickMatch: false });
    const staged = scanned.items[0]!;
    expect(staged.importAction).toBe('create');
    expect(staged.forceCreateNew).toBe(false);

    // Editing title/author/asin to match existing book transitions to attach_ebook even though importAction was 'create'
    const [retargeted] = previewInboxItems(ctx.deps, [
      {
        ...staged,
        title: 'Piranesi',
        authors: ['Susanna Clarke'],
        asin: 'B084123456',
      },
    ]);
    expect(retargeted!.importAction).toBe('attach_ebook');
    expect(retargeted!.targetBookId).toBe(existingBookId);

    // Explicit forceCreateNew: true keeps importAction === 'create'
    const [forced] = previewInboxItems(ctx.deps, [
      {
        ...retargeted!,
        forceCreateNew: true,
        targetBookId: null,
      },
    ]);
    expect(forced!.importAction).toBe('create');
    expect(forced!.targetBookId).toBeNull();
  });

  test('#4, #5, #16: persisted scan cache pruning, split-folder persistence, and sidecar fingerprinting', async () => {
    ctx = createTestContext();
    const inboxDir = join(dirname(ctx.audiobooksDir), 'inbox');
    mkdirSync(join(inboxDir, 'Pack'), { recursive: true });
    mkdirSync(join(inboxDir, 'Solo'), { recursive: true });
    setInboxConfig(ctx.deps.db, ctx.deps.config, { inboxPath: inboxDir, autoQuickMatch: false });

    await createMp3Fixture(join(inboxDir, 'Pack', 'Book1.mp3'), {
      title: 'Book 1',
      artist: 'Auth',
    });
    await createMp3Fixture(join(inboxDir, 'Pack', 'Book2.mp3'), {
      title: 'Book 2',
      artist: 'Auth',
    });
    await createMp3Fixture(join(inboxDir, 'Solo', '01.mp3'), {
      title: 'Solo Book',
      artist: 'Auth',
    });

    const initial = await scanInbox(ctx.deps, { autoQuickMatch: false });
    expect(initial.items.length).toBe(2);

    // #16: adding metadata.json changes fingerprint so incremental scan picks up the new title
    writeFileSync(
      join(inboxDir, 'Solo', 'metadata.json'),
      JSON.stringify({ title: 'Sidecar Updated Title', author: 'Auth' })
    );
    const rescanned = await scanInbox(ctx.deps, { autoQuickMatch: false, force: false });
    const soloAfterSidecar = rescanned.items.find((it) => it.sourceRelativePath === 'Solo');
    expect(soloAfterSidecar?.title).toBe('Sidecar Updated Title');

    // #5: split folder persists splitFolders in cache and survives incremental rescan
    const packItem = rescanned.items.find((it) => it.sourceRelativePath === 'Pack')!;
    const splitItems = await splitInboxFolderItem(ctx.deps, {
      sourceRelativePath: packItem.sourceRelativePath,
      trackRelativePaths: packItem.tracks.map((t) => t.sourceRelativePath),
      autoQuickMatch: false,
    });
    expect(splitItems.length).toBe(2);
    const cacheAfterSplit = loadPersistedInboxScanCache(ctx.deps.db);
    expect(cacheAfterSplit?.splitFolders?.Pack?.trackRelPaths.length).toBe(2);

    const rescannedAfterSplit = await scanInbox(ctx.deps, { autoQuickMatch: false, force: false });
    expect(rescannedAfterSplit.items.length).toBe(3);
    expect(rescannedAfterSplit.items.some((it) => it.sourceRelativePath === 'Pack')).toBe(false);

    // #4: case-insensitive pruning removes item and lets subsequent updatePersistedInboxScanItems succeed
    prunePersistedInboxScanCache(ctx.deps.db, ['solo']);
    const afterPrune = loadPersistedInboxScanCache(ctx.deps.db)!;
    expect(afterPrune.items.length).toBe(2);
    const edited = afterPrune.items.map((it, idx) =>
      idx === 0 ? { ...it, title: 'Manually Edited Split Book' } : it
    );
    updatePersistedInboxScanItems(ctx.deps.db, edited);
    expect(loadPersistedInboxScanCache(ctx.deps.db)?.items[0]?.title).toBe(
      'Manually Edited Split Book'
    );
  });

  test('#6, #7, #8, #9, #10: preview 409 on stale IDs, upload cache invalidation + batch activity, sync lock, and .recycle-bin guards', async () => {
    ctx = createTestContext();
    const inboxDir = join(dirname(ctx.audiobooksDir), 'inbox');
    mkdirSync(join(inboxDir, '.recycle-bin', 'r1'), { recursive: true });
    setInboxConfig(ctx.deps.db, ctx.deps.config, { inboxPath: inboxDir, autoQuickMatch: false });
    const regRes = await ctx.app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'Password123!' }),
    });
    expect(regRes.status).toBe(201);
    const adminCookie = (regRes.headers.get('set-cookie') ?? '')
      .split(',')
      .map((part) => part.split(';')[0]?.trim())
      .filter(Boolean)
      .join('; ');
    const authHeaders = { Cookie: adminCookie, Origin: 'http://localhost' };

    // #8 & #7: prime count cache to 0, then upload with skipActivityLog=true -> count immediately becomes 1
    const countBefore = await ctx.app.request('/api/inbox/count', {
      headers: authHeaders,
    });
    expect((await countBefore.json()).count).toBe(0);

    const sampleMp3Path = join(dirname(ctx.audiobooksDir), 'upload-src.mp3');
    await createMp3Fixture(sampleMp3Path, { title: 'Uploaded Book', artist: 'Author' });
    const mp3Bytes = readFileSync(sampleMp3Path);

    const uploadRes = await ctx.app.request(
      '/api/inbox/upload?relativePath=BatchDir%2F01.mp3&skipActivityLog=true',
      {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'audio/mpeg' },
        body: mp3Bytes,
      }
    );
    expect(uploadRes.status).toBe(201);

    const countAfter = await ctx.app.request('/api/inbox/count', {
      headers: authHeaders,
    });
    expect((await countAfter.json()).count).toBe(1);

    // No per-file transfer activity_log row was written when skipActivityLog=true
    const logsBeforeComplete = ctx.deps.db
      .select()
      .from(activityLog)
      .where(eq(activityLog.action, 'inbox_uploaded'))
      .all();
    expect(logsBeforeComplete.length).toBe(0);

    // Consolidated upload completion writes one activity_log row
    const completeRes = await ctx.app.request('/api/inbox/upload/complete', {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        uploadedCount: 2,
        failedCount: 0,
        totalBytes: mp3Bytes.length * 2,
        targetFolder: 'BatchDir',
        files: ['BatchDir/01.mp3', 'BatchDir/02.mp3'],
      }),
    });
    expect(completeRes.status).toBe(200);
    const batchLogs = ctx.deps.db
      .select()
      .from(activityLog)
      .where(eq(activityLog.action, 'inbox_uploaded_batch'))
      .all();
    expect(batchLogs.length).toBe(1);

    // #6: prime scan cache, then send delta patch with unknown UUID -> 409
    await scanInbox(ctx.deps, { autoQuickMatch: false });
    const stalePatchRes = await ctx.app.request('/api/inbox/preview', {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        patches: [{ id: '99999999-9999-4999-8999-999999999999', title: 'Stale' }],
        expectedItemCount: 1,
      }),
    });
    expect(stalePatchRes.status).toBe(409);

    // #9: tryAcquireSyncMutation allows concurrent inbox_upload + inbox_upload, blocks inbox_delete
    const uploadLock1 = ctx.deps.batchJobs.tryAcquireSyncMutation({
      kind: 'inbox_upload',
      inbox: true,
    });
    const uploadLock2 = ctx.deps.batchJobs.tryAcquireSyncMutation({
      kind: 'inbox_upload',
      inbox: true,
    });
    const deleteLock = ctx.deps.batchJobs.tryAcquireSyncMutation({
      kind: 'inbox_delete',
      inbox: true,
    });
    expect(uploadLock1.ok).toBe(true);
    expect(uploadLock2.ok).toBe(true);
    expect(deleteLock.ok).toBe(false);
    if (uploadLock1.ok) uploadLock1.release();
    if (uploadLock2.ok) uploadLock2.release();

    // #10: /cover rejects .recycle-bin trackRelativePath
    await createMp3Fixture(join(inboxDir, '.recycle-bin', 'r1', 'secret.mp3'), { title: 'Secret' });
    const coverRes = await ctx.app.request(
      '/api/inbox/cover?sourceRelativePath=BatchDir&trackRelativePath=.recycle-bin%2Fr1%2Fsecret.mp3',
      { headers: authHeaders }
    );
    expect(coverRes.status).toBe(404);
  });

  test('#13: collectCompanionFilesRecursive only collects allowlisted companion extensions', () => {
    ctx = createTestContext();
    const bookDir = join(dirname(ctx.audiobooksDir), 'companion-test');
    mkdirSync(bookDir, { recursive: true });
    writeFileSync(join(bookDir, 'cover.jpg'), 'img');
    writeFileSync(join(bookDir, 'book.cue'), 'cue');
    writeFileSync(join(bookDir, 'notes.txt'), 'txt');
    writeFileSync(join(bookDir, 'malware.exe'), 'exe');
    writeFileSync(join(bookDir, 'download.torrent'), 'torrent');
    writeFileSync(join(bookDir, 'archive.zip'), 'zip');

    const out: Array<{ absPath: string; relFromBook: string; ext: string }> = [];
    collectCompanionFilesRecursive(bookDir, bookDir, out);
    const names = out.map((c) => c.relFromBook).sort();
    expect(names).toEqual(['book.cue', 'cover.jpg', 'notes.txt']);
  });
});
