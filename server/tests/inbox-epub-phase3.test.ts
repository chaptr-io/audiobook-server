import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { eq } from 'drizzle-orm';
import { strToU8, zipSync } from 'fflate';
import { bookEbooks, books, libraries, libraryFolders, tracks } from '../src/db/schema';
import { setInboxConfig } from '../src/lib/app-settings';
import {
  countInboxBooks,
  executeInboxImportItem,
  listInboxBookRelativePaths,
  previewInboxItems,
  scanInbox,
} from '../src/services/inbox';
import { createMp3Fixture } from './helpers/fixtures';
import { createTestContext, type TestContext } from './helpers/test-app';

function createSampleEpub(options: { title: string; author: string; isbn?: string }): Uint8Array {
  const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;
  const opfXml = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>${options.title}</dc:title>
    <dc:creator>${options.author}</dc:creator>
    ${options.isbn ? `<dc:identifier>urn:isbn:${options.isbn}</dc:identifier>` : ''}
  </metadata>
  <manifest>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine><itemref idref="ch1"/></spine>
</package>`;
  return zipSync(
    {
      mimetype: strToU8('application/epub+zip'),
      'META-INF/container.xml': strToU8(containerXml),
      'OEBPS/content.opf': strToU8(opfXml),
      'OEBPS/ch1.xhtml': strToU8(`<html><body><p>${options.title}</p></body></html>`),
    },
    { level: 0 }
  );
}

describe('Phase 3: Inbox EPUB retrofit (attach, create, merge)', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  test('creates a new ebook-only entry from a standalone inbox EPUB', async () => {
    ctx = createTestContext();
    const inboxDir = join(dirname(ctx.audiobooksDir), 'inbox');
    mkdirSync(inboxDir, { recursive: true });
    setInboxConfig(ctx.deps.db, ctx.deps.config, { inboxPath: inboxDir, autoQuickMatch: false });

    const lib = ctx.deps.db.select().from(libraries).get()!;
    const folder = ctx.deps.db.select().from(libraryFolders).get()!;

    writeFileSync(
      join(inboxDir, 'Piranesi.epub'),
      createSampleEpub({ title: 'Piranesi', author: 'Susanna Clarke', isbn: '9781635575637' })
    );

    const scanRes = await scanInbox({ config: ctx.deps.config, db: ctx.deps.db });
    expect(scanRes.items.length).toBe(1);
    const staged = scanRes.items[0]!;
    expect(staged.mediaKind).toBe('ebook');
    expect(staged.importAction).toBe('create');
    expect(staged.status).toBe('ready');
    expect(staged.title).toBe('Piranesi');
    expect(staged.authors).toEqual(['Susanna Clarke']);
    expect(staged.ebook?.targetFilename).toBe('Piranesi.epub');

    let indexedBookId: string | null = null;
    const outcome = await executeInboxImportItem(
      { config: ctx.deps.config, db: ctx.deps.db },
      {
        inboxPath: inboxDir,
        item: { ...staged, selected: true },
        onAfterMove: async (movedInfo) => {
          const idx = await ctx.deps.scanner.indexBookFolder({
            libraryId: movedInfo.libraryId,
            folderId: folder.id,
            relativePath: movedInfo.targetRelativePath,
          });
          expect(idx.ok).toBe(true);
          indexedBookId = idx.bookId;
        },
      }
    );

    expect(outcome.status).toBe('succeeded');
    expect(indexedBookId).toBeTruthy();
    expect(existsSync(join(inboxDir, 'Piranesi.epub'))).toBe(false);
    expect(existsSync(join(ctx.audiobooksDir, 'Susanna Clarke', 'Piranesi', 'Piranesi.epub'))).toBe(
      true
    );

    const eb = ctx.deps.db
      .select()
      .from(bookEbooks)
      .where(eq(bookEbooks.bookId, indexedBookId!))
      .get();
    expect(eb?.storageKind).toBe('library');
    expect(eb?.filename).toBe('Piranesi.epub');
    expect(lib.id).toBeTruthy();
  });

  test('attaches an inbox EPUB to an existing audiobook folder automatically', async () => {
    ctx = createTestContext();
    const inboxDir = join(dirname(ctx.audiobooksDir), 'inbox');
    mkdirSync(inboxDir, { recursive: true });
    setInboxConfig(ctx.deps.db, ctx.deps.config, { inboxPath: inboxDir, autoQuickMatch: false });

    const lib = ctx.deps.db.select().from(libraries).get()!;
    const existingDir = join(ctx.audiobooksDir, 'Frank Herbert', 'Dune');
    await createMp3Fixture(join(existingDir, 'Dune.mp3'), {
      durationSec: 1.0,
      title: 'Dune',
      album: 'Dune',
      artist: 'Frank Herbert',
    });
    await ctx.deps.scanner.scan({ libraryId: lib.id });
    const existingBook = ctx.deps.db.select().from(books).get()!;

    // Drop matching EPUB in Inbox
    writeFileSync(
      join(inboxDir, 'Dune.epub'),
      createSampleEpub({ title: 'Dune', author: 'Frank Herbert' })
    );

    const scanRes = await scanInbox({ config: ctx.deps.config, db: ctx.deps.db });
    expect(scanRes.items.length).toBe(1);
    const staged = scanRes.items[0]!;
    expect(staged.mediaKind).toBe('ebook');
    expect(staged.importAction).toBe('attach_ebook');
    expect(staged.targetBookId).toBe(existingBook.id);
    expect(staged.status).toBe('ready');

    const outcome = await executeInboxImportItem(
      { config: ctx.deps.config, db: ctx.deps.db },
      {
        inboxPath: inboxDir,
        item: { ...staged, selected: true },
      }
    );
    expect(outcome.status).toBe('succeeded');
    expect(existsSync(join(existingDir, 'Dune.epub'))).toBe(true);
    expect(existsSync(join(inboxDir, 'Dune.epub'))).toBe(false);

    const eb = ctx.deps.db
      .select()
      .from(bookEbooks)
      .where(eq(bookEbooks.bookId, existingBook.id))
      .get();
    expect(eb?.storageKind).toBe('library');
    expect(eb?.relativePath).toBe('Frank Herbert/Dune/Dune.epub');
  });

  test('merges an incoming inbox audiobook into an existing ebook-only entry', async () => {
    ctx = createTestContext();
    const inboxDir = join(dirname(ctx.audiobooksDir), 'inbox');
    mkdirSync(inboxDir, { recursive: true });
    setInboxConfig(ctx.deps.db, ctx.deps.config, { inboxPath: inboxDir, autoQuickMatch: false });

    const lib = ctx.deps.db.select().from(libraries).get()!;
    const folder = ctx.deps.db.select().from(libraryFolders).get()!;

    // Existing ebook-only book in library
    const bookDir = join(ctx.audiobooksDir, 'Andy Weir', 'Project Hail Mary');
    mkdirSync(bookDir, { recursive: true });
    writeFileSync(
      join(bookDir, 'Project Hail Mary.epub'),
      createSampleEpub({ title: 'Project Hail Mary', author: 'Andy Weir' })
    );
    await ctx.deps.scanner.scan({ libraryId: lib.id });
    const existingEbookBook = ctx.deps.db.select().from(books).get()!;

    // Incoming audiobook in inbox
    await createMp3Fixture(join(inboxDir, 'Project Hail Mary', '01.mp3'), {
      durationSec: 1.5,
      title: 'Project Hail Mary',
      album: 'Project Hail Mary',
      artist: 'Andy Weir',
    });

    const scanRes = await scanInbox({ config: ctx.deps.config, db: ctx.deps.db });
    expect(scanRes.items.length).toBe(1);
    const staged = scanRes.items[0]!;
    expect(staged.mediaKind).toBe('audiobook');
    expect(staged.importAction).toBe('merge_audio');
    expect(staged.targetBookId).toBe(existingEbookBook.id);
    expect(staged.status).toBe('ready');

    const outcome = await executeInboxImportItem(
      { config: ctx.deps.config, db: ctx.deps.db },
      {
        inboxPath: inboxDir,
        item: { ...staged, selected: true },
        onAfterMove: async (movedInfo) => {
          const idx = await ctx.deps.scanner.indexBookFolder({
            libraryId: movedInfo.libraryId,
            folderId: folder.id,
            relativePath: movedInfo.targetRelativePath,
          });
          expect(idx.ok).toBe(true);
          expect(idx.bookId).toBe(existingEbookBook.id);
        },
      }
    );

    expect(outcome.status).toBe('succeeded');
    const mergedTracks = ctx.deps.db
      .select()
      .from(tracks)
      .where(eq(tracks.bookId, existingEbookBook.id))
      .all();
    expect(mergedTracks.length).toBe(1);
    const mergedEbook = ctx.deps.db
      .select()
      .from(bookEbooks)
      .where(eq(bookEbooks.bookId, existingEbookBook.id))
      .get();
    expect(mergedEbook?.filename).toBe('Project Hail Mary.epub');

    // In 1:N multi-ebook mode, attaching an additional ebook to a book that already has one is ready (additive by default)
    const secondPreview = previewInboxItems({ config: ctx.deps.config, db: ctx.deps.db }, [
      {
        id: crypto.randomUUID(),
        sourceRelativePath: 'Project Hail Mary.epub',
        sourceKind: 'file',
        mediaKind: 'ebook',
        targetBookId: existingEbookBook.id,
        title: 'Project Hail Mary',
        authors: ['Andy Weir'],
        narrators: [],
        targetLibraryId: lib.id,
        targetFolderId: folder.id,
        ebook: {
          filename: 'Project Hail Mary.epub',
          sourceRelativePath: 'Project Hail Mary.epub',
          sizeBytes: 1024,
        },
        tracks: [],
      },
    ]);
    expect(secondPreview[0]?.status).toBe('ready');
    expect(secondPreview[0]?.importAction).toBe('attach_ebook');
    expect(secondPreview[0]?.targetBookSummary?.hasEbook).toBe(true);
    expect(secondPreview[0]?.replaceExistingEbook).toBe(false);
  });

  test('skips loudness analysis when attaching an inbox EPUB to an existing audiobook', async () => {
    ctx = createTestContext();
    const inboxDir = join(dirname(ctx.audiobooksDir), 'inbox');
    mkdirSync(inboxDir, { recursive: true });
    setInboxConfig(ctx.deps.db, ctx.deps.config, {
      inboxPath: inboxDir,
      autoQuickMatch: false,
      analyzeLoudness: true,
    });

    const lib = ctx.deps.db.select().from(libraries).get()!;
    const existingDir = join(ctx.audiobooksDir, 'Frank Herbert', 'Dune');
    await createMp3Fixture(join(existingDir, 'Dune.mp3'), {
      durationSec: 1.0,
      title: 'Dune',
      album: 'Dune',
      artist: 'Frank Herbert',
    });
    await ctx.deps.scanner.scan({ libraryId: lib.id });
    const existingBook = ctx.deps.db.select().from(books).get()!;
    expect(existingBook.loudnessAnalyzedAt).toBeNull();

    writeFileSync(
      join(inboxDir, 'Dune.epub'),
      createSampleEpub({ title: 'Dune', author: 'Frank Herbert' })
    );

    const scanRes = await scanInbox({ config: ctx.deps.config, db: ctx.deps.db });
    expect(scanRes.items.length).toBe(1);
    const staged = scanRes.items[0]!;
    expect(staged.mediaKind).toBe('ebook');
    expect(staged.importAction).toBe('attach_ebook');
    expect(staged.targetBookId).toBe(existingBook.id);

    const job = ctx.deps.batchJobs.startInboxImportJob([staged], {
      inboxPath: inboxDir,
      analyzeLoudness: true,
    });

    const deadline = Date.now() + 10_000;
    let finalJob = ctx.deps.batchJobs.getJob(job.jobId);
    while (
      finalJob &&
      (finalJob.status === 'queued' || finalJob.status === 'running') &&
      Date.now() < deadline
    ) {
      await new Promise((r) => setTimeout(r, 25));
      finalJob = ctx.deps.batchJobs.getJob(job.jobId);
    }

    expect(finalJob?.status).toBe('completed');
    expect(finalJob?.succeededCount).toBe(1);
    const updatedBook = ctx.deps.db
      .select()
      .from(books)
      .where(eq(books.id, existingBook.id))
      .get()!;
    expect(updatedBook.loudnessAnalyzedAt).toBeNull();
  });

  test('keeps audiobook and ebook in the same inbox folder as separate import cards', async () => {
    ctx = createTestContext();
    const inboxDir = join(dirname(ctx.audiobooksDir), 'inbox');
    mkdirSync(inboxDir, { recursive: true });
    setInboxConfig(ctx.deps.db, ctx.deps.config, { inboxPath: inboxDir, autoQuickMatch: false });

    const folder = ctx.deps.db.select().from(libraryFolders).get()!;
    const sharedDir = join(inboxDir, 'Undying Mercenaries 01 - Steel World');
    await createMp3Fixture(join(sharedDir, 'Steel World.mp3'), {
      durationSec: 2.0,
      title: 'Steel World',
      album: 'Steel World',
      artist: 'B. V. Larson',
    });
    writeFileSync(
      join(sharedDir, 'Steel World.epub'),
      createSampleEpub({ title: 'Steel World', author: 'B. V. Larson' })
    );

    const listed = await listInboxBookRelativePaths(
      { config: ctx.deps.config, db: ctx.deps.db },
      { bypassCache: true }
    );
    expect(listed.bookPaths.sort()).toEqual([
      'Undying Mercenaries 01 - Steel World',
      'Undying Mercenaries 01 - Steel World/Steel World.epub',
    ]);
    const counted = await countInboxBooks({ config: ctx.deps.config, db: ctx.deps.db });
    expect(counted.count).toBe(2);

    const scanRes = await scanInbox({ config: ctx.deps.config, db: ctx.deps.db });
    expect(scanRes.items.length).toBe(2);

    const audioCard = scanRes.items.find((it) => it.mediaKind === 'audiobook');
    const ebookCard = scanRes.items.find((it) => it.mediaKind === 'ebook');
    expect(audioCard).toBeTruthy();
    expect(ebookCard).toBeTruthy();
    expect(audioCard!.sourceKind).toBe('folder');
    expect(audioCard!.sourceRelativePath).toBe('Undying Mercenaries 01 - Steel World');
    expect(audioCard!.ebook).toBeNull();
    expect(audioCard!.tracks.length).toBe(1);
    expect(ebookCard!.sourceKind).toBe('file');
    expect(ebookCard!.sourceRelativePath).toBe(
      'Undying Mercenaries 01 - Steel World/Steel World.epub'
    );
    expect(ebookCard!.tracks.length).toBe(0);
    expect(ebookCard!.ebook?.filename).toBe('Steel World.epub');

    // Importing the audiobook card must leave the sibling EPUB untouched in the inbox
    let importedAudioBookId: string | null = null;
    const audioOutcome = await executeInboxImportItem(
      { config: ctx.deps.config, db: ctx.deps.db },
      {
        inboxPath: inboxDir,
        item: { ...audioCard!, selected: true },
        onAfterMove: async (movedInfo) => {
          const idx = await ctx.deps.scanner.indexBookFolder({
            libraryId: movedInfo.libraryId,
            folderId: folder.id,
            relativePath: movedInfo.targetRelativePath,
          });
          expect(idx.ok).toBe(true);
          importedAudioBookId = idx.bookId;
        },
      }
    );
    expect(audioOutcome.status).toBe('succeeded');
    expect(importedAudioBookId).toBeTruthy();
    expect(existsSync(join(sharedDir, 'Steel World.mp3'))).toBe(false);
    expect(existsSync(join(sharedDir, 'Steel World.epub'))).toBe(true);

    // Re-previewing (without a forced 'create' override) auto-attaches the remaining ebook to the newly imported audiobook
    const [repreviewedEbook] = previewInboxItems({ config: ctx.deps.config, db: ctx.deps.db }, [
      { ...ebookCard!, importAction: undefined },
    ]);
    expect(repreviewedEbook?.importAction).toBe('attach_ebook');
    expect(repreviewedEbook?.targetBookId).toBe(importedAudioBookId);

    const ebookOutcome = await executeInboxImportItem(
      { config: ctx.deps.config, db: ctx.deps.db },
      {
        inboxPath: inboxDir,
        item: { ...repreviewedEbook!, selected: true },
      }
    );
    expect(ebookOutcome.status).toBe('succeeded');
    expect(existsSync(join(sharedDir, 'Steel World.epub'))).toBe(false);
    expect(existsSync(sharedDir)).toBe(false);
  });

  test('keeps same-stem standalone audiobook and ebook files separate in inbox', async () => {
    ctx = createTestContext();
    const inboxDir = join(dirname(ctx.audiobooksDir), 'inbox');
    mkdirSync(inboxDir, { recursive: true });
    setInboxConfig(ctx.deps.db, ctx.deps.config, { inboxPath: inboxDir, autoQuickMatch: false });

    await createMp3Fixture(join(inboxDir, 'Steel World.mp3'), {
      durationSec: 2.0,
      title: 'Steel World',
      album: 'Steel World',
      artist: 'B. V. Larson',
    });
    writeFileSync(
      join(inboxDir, 'Steel World.epub'),
      createSampleEpub({ title: 'Steel World', author: 'B. V. Larson' })
    );

    const scanRes = await scanInbox({ config: ctx.deps.config, db: ctx.deps.db });
    expect(scanRes.items.length).toBe(2);
    const audioCard = scanRes.items.find((it) => it.mediaKind === 'audiobook');
    const ebookCard = scanRes.items.find((it) => it.mediaKind === 'ebook');
    expect(audioCard?.sourceKind).toBe('file');
    expect(audioCard?.sourceRelativePath).toBe('Steel World.mp3');
    expect(audioCard?.ebook).toBeNull();
    expect(ebookCard?.sourceKind).toBe('file');
    expect(ebookCard?.sourceRelativePath).toBe('Steel World.epub');
    expect(ebookCard?.tracks.length).toBe(0);
  });

  test('does not flag selected audiobook and ebook of the same title as intra-batch duplicates', () => {
    ctx = createTestContext();
    const lib1 = ctx.deps.db.select().from(libraries).get()!;
    const folder1 = ctx.deps.db.select().from(libraryFolders).get()!;
    const ebooksDir = join(dirname(ctx.audiobooksDir), 'ebooks-lib');
    mkdirSync(ebooksDir, { recursive: true });
    const nowIso = new Date().toISOString();
    ctx.deps.db
      .insert(libraries)
      .values({
        id: 'lib-ebooks',
        name: 'Ebooks',
        icon: 'book',
        displayOrder: 1,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();
    ctx.deps.db
      .insert(libraryFolders)
      .values({
        id: 'folder-ebooks',
        libraryId: 'lib-ebooks',
        fullPath: ebooksDir,
        createdAt: nowIso,
      })
      .run();

    const previewed = previewInboxItems({ config: ctx.deps.config, db: ctx.deps.db }, [
      {
        id: 'audio-1',
        sourceRelativePath: 'Steel World',
        sourceKind: 'folder',
        mediaKind: 'audiobook',
        selected: true,
        title: 'Steel World',
        authors: ['B. V. Larson'],
        narrators: ['Mark Boyett'],
        targetLibraryId: lib1.id,
        targetFolderId: folder1.id,
        tracks: [
          {
            filename: 'Steel World.m4b',
            sourceRelativePath: 'Steel World/Steel World.m4b',
            durationSec: 100,
            sizeBytes: 1024,
          },
        ],
      },
      {
        id: 'ebook-1',
        sourceRelativePath: 'Steel World/Steel World.epub',
        sourceKind: 'file',
        mediaKind: 'ebook',
        selected: true,
        title: 'Steel World',
        authors: ['B. V. Larson'],
        narrators: [],
        targetLibraryId: 'lib-ebooks',
        targetFolderId: 'folder-ebooks',
        ebook: {
          filename: 'Steel World.epub',
          sourceRelativePath: 'Steel World/Steel World.epub',
          sizeBytes: 512,
        },
        tracks: [],
      },
    ]);

    expect(previewed[0]?.duplicate).toBeNull();
    expect(previewed[1]?.duplicate).toBeNull();
    expect(previewed[0]?.status).toBe('ready');
    expect(previewed[1]?.status).toBe('ready');
  });

  test('allows complementary audiobook and ebook cards targeting the same destination folder without conflict and imports both in one batch', async () => {
    ctx = createTestContext();
    const inboxDir = join(dirname(ctx.audiobooksDir), 'inbox');
    mkdirSync(inboxDir, { recursive: true });
    setInboxConfig(ctx.deps.db, ctx.deps.config, { inboxPath: inboxDir, autoQuickMatch: false });

    const sharedDir = join(inboxDir, 'Undying Mercenaries 01 - Steel World');
    await createMp3Fixture(join(sharedDir, 'Steel World.mp3'), {
      durationSec: 2.0,
      title: 'Steel World',
      album: 'Steel World',
      artist: 'B. V. Larson',
    });
    writeFileSync(
      join(sharedDir, 'Steel World.epub'),
      createSampleEpub({ title: 'Steel World', author: 'B. V. Larson' })
    );

    const scanRes = await scanInbox({ config: ctx.deps.config, db: ctx.deps.db });
    expect(scanRes.items.length).toBe(2);
    // Neither card should show a potential conflict warning when targeting the same destination
    for (const it of scanRes.items) {
      expect(it.status).toBe('ready');
      expect(it.conflictReason).toBeNull();
      expect(it.warnings.some((w) => w.includes('Potential conflict'))).toBe(false);
    }

    // Selecting both cards at once should also remain ready without conflict
    const selectedBoth = previewInboxItems(
      { config: ctx.deps.config, db: ctx.deps.db },
      scanRes.items.map((it) => ({ ...it, selected: true }))
    );
    expect(selectedBoth.every((it) => it.status === 'ready')).toBe(true);
    expect(selectedBoth.every((it) => it.conflictReason === null)).toBe(true);

    // Put ebook first in the batch to prove the job orders audio before ebook and attaches cleanly
    const ebookFirst = [
      selectedBoth.find((it) => it.mediaKind === 'ebook')!,
      selectedBoth.find((it) => it.mediaKind === 'audiobook')!,
    ];
    const job = ctx.deps.batchJobs.startInboxImportJob(ebookFirst, {
      inboxPath: inboxDir,
      analyzeLoudness: false,
    });

    const deadline = Date.now() + 10_000;
    let finalJob = ctx.deps.batchJobs.getJob(job.jobId);
    while (
      finalJob &&
      (finalJob.status === 'queued' || finalJob.status === 'running') &&
      Date.now() < deadline
    ) {
      await new Promise((r) => setTimeout(r, 25));
      finalJob = ctx.deps.batchJobs.getJob(job.jobId);
    }

    expect(finalJob?.status).toBe('completed');
    expect(finalJob?.succeededCount).toBe(2);
    expect(finalJob?.failedCount).toBe(0);

    const allBooks = ctx.deps.db.select().from(books).all();
    expect(allBooks.length).toBe(1);
    const attachedEbook = ctx.deps.db
      .select()
      .from(bookEbooks)
      .where(eq(bookEbooks.bookId, allBooks[0]!.id))
      .get();
    expect(attachedEbook?.filename).toBe('Steel World.epub');
    expect(existsSync(sharedDir)).toBe(false);
  });
});
