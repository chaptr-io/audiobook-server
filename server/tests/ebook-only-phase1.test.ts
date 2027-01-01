import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { strToU8, zipSync } from 'fflate';
import { bookEbooks, books, libraries, libraryFolders, readingProgress } from '../src/db/schema';
import { moveBooksToRecycleBin, restoreRecycledBooks } from '../src/services/recycle-bin';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

function createSampleEpub(options: {
  title: string;
  author: string;
  isbn?: string;
  series?: string;
  seriesIndex?: string;
}): Uint8Array {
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
    ${options.series ? `<meta name="calibre:series" content="${options.series}"/>` : ''}
    ${options.seriesIndex ? `<meta name="calibre:series_index" content="${options.seriesIndex}"/>` : ''}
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
      'OEBPS/ch1.xhtml': strToU8(`<html><body><p>Hello from ${options.title}</p></body></html>`),
    },
    { level: 0 }
  );
}

describe('Phase 1: Ebook-only books (scanner, lifecycle, recycle bin, API)', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  test('full scan indexes folder and standalone ebook-only EPUBs with OPF metadata and sha256 move recovery', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const lib = ctx.deps.db.select().from(libraries).get()!;

    const duneDir = join(ctx.audiobooksDir, 'Frank Herbert', 'Dune');
    mkdirSync(duneDir, { recursive: true });
    writeFileSync(
      join(duneDir, 'Dune.epub'),
      createSampleEpub({
        title: 'Dune',
        author: 'Frank Herbert',
        isbn: '9780441172719',
        series: 'Dune Chronicles',
        seriesIndex: '1',
      })
    );
    writeFileSync(
      join(ctx.audiobooksDir, 'Solo Read.epub'),
      createSampleEpub({
        title: 'Solo Read',
        author: 'Jane Doe',
      })
    );

    const run1 = await ctx.deps.scanner.scan({ libraryId: lib.id });
    expect(run1.alreadyRunning).toBe(false);
    expect(run1.run?.status).toBe('completed');
    expect(run1.run?.booksAdded).toBe(2);

    const allBooks = ctx.deps.db.select().from(books).all();
    expect(allBooks.length).toBe(2);

    const dune = allBooks.find((b) => b.title === 'Dune');
    const solo = allBooks.find((b) => b.title === 'Solo Read');
    expect(dune).toBeDefined();
    expect(dune?.author).toBe('Frank Herbert');
    expect(dune?.isbn).toBe('9780441172719');
    expect(dune?.series).toBe('Dune Chronicles');
    expect(dune?.seriesIndex).toBe('1');
    expect(dune?.relativePath).toBe('Frank Herbert/Dune');
    expect(solo?.relativePath).toBe('Solo Read.epub');

    const duneEbook = ctx.deps.db
      .select()
      .from(bookEbooks)
      .where(eq(bookEbooks.bookId, dune!.id))
      .get();
    expect(duneEbook?.storageKind).toBe('library');
    expect(duneEbook?.relativePath).toBe('Frank Herbert/Dune/Dune.epub');

    // Save reading progress on Dune, then move its folder on disk
    const now = new Date().toISOString();
    ctx.deps.db
      .insert(readingProgress)
      .values({
        userId: admin.body.user.id,
        bookId: dune!.id,
        ebookId: duneEbook!.id,
        cfi: 'epubcfi(/6/4!/4/2)',
        fraction: 0.42,
        chapterIndex: 2,
        chapterTitle: 'Chapter 2',
        chapterFraction: 0.5,
        ebookSha256: duneEbook!.sha256,
        clientUpdatedAt: now,
        serverUpdatedAt: now,
      })
      .run();

    const movedDir = join(ctx.audiobooksDir, 'Frank Herbert', 'Dune Chronicles', 'Dune');
    mkdirSync(join(ctx.audiobooksDir, 'Frank Herbert', 'Dune Chronicles'), { recursive: true });
    renameSync(duneDir, movedDir);

    const run2 = await ctx.deps.scanner.scan({ libraryId: lib.id });
    expect(run2.alreadyRunning).toBe(false);
    expect(run2.run?.status).toBe('completed');

    const duneAfter = ctx.deps.db.select().from(books).where(eq(books.id, dune!.id)).get();
    expect(duneAfter?.missingAt).toBeNull();
    expect(duneAfter?.relativePath).toBe('Frank Herbert/Dune Chronicles/Dune');

    const duneEbookAfter = ctx.deps.db
      .select()
      .from(bookEbooks)
      .where(eq(bookEbooks.bookId, dune!.id))
      .get();
    expect(duneEbookAfter?.relativePath).toBe('Frank Herbert/Dune Chronicles/Dune/Dune.epub');
  });

  test('indexBookFolder indexes an ebook-only folder directly', async () => {
    ctx = createTestContext();
    const lib = ctx.deps.db.select().from(libraries).get()!;
    const folder = ctx.deps.db.select().from(libraryFolders).get()!;

    const folderRel = 'Brandon Sanderson/Mistborn';
    const absDir = join(ctx.audiobooksDir, folderRel);
    mkdirSync(absDir, { recursive: true });
    writeFileSync(
      join(absDir, 'Mistborn.epub'),
      createSampleEpub({ title: 'The Final Empire', author: 'Brandon Sanderson' })
    );

    const result = await ctx.deps.scanner.indexBookFolder({
      libraryId: lib.id,
      folderId: folder.id,
      relativePath: folderRel,
    });
    expect(result.ok).toBe(true);
    expect(result.bookId).toBeTruthy();

    const eb = ctx.deps.db
      .select()
      .from(bookEbooks)
      .where(eq(bookEbooks.bookId, result.bookId!))
      .get();
    expect(eb?.filename).toBe('Mistborn.epub');
  });

  test('recycle bin trash and restore preserves book_ebooks.relativePath for ebook-only books', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const lib = ctx.deps.db.select().from(libraries).get()!;
    const folder = ctx.deps.db.select().from(libraryFolders).get()!;

    const folderRel = 'Author/My Ebook';
    const absDir = join(ctx.audiobooksDir, folderRel);
    mkdirSync(absDir, { recursive: true });
    writeFileSync(
      join(absDir, 'My Ebook.epub'),
      createSampleEpub({ title: 'My Ebook', author: 'Author' })
    );

    const indexed = await ctx.deps.scanner.indexBookFolder({
      libraryId: lib.id,
      folderId: folder.id,
      relativePath: folderRel,
    });
    expect(indexed.ok).toBe(true);
    const bookId = indexed.bookId!;

    const trashRes = await moveBooksToRecycleBin(
      {
        db: ctx.deps.db,
        sqlite: ctx.deps.sqlite,
        config: ctx.deps.config,
        events: ctx.deps.events,
      },
      [bookId],
      admin.body.user.id,
      'admin'
    );
    expect(trashRes.trashedCount).toBe(1);
    expect(existsSync(absDir)).toBe(false);

    const trashedEbook = ctx.deps.db
      .select()
      .from(bookEbooks)
      .where(eq(bookEbooks.bookId, bookId))
      .get();
    expect(trashedEbook?.relativePath).toContain('.recycle-bin/');

    const restoreRes = await restoreRecycledBooks(
      {
        db: ctx.deps.db,
        sqlite: ctx.deps.sqlite,
        config: ctx.deps.config,
        events: ctx.deps.events,
      },
      [bookId],
      { userId: admin.body.user.id, username: 'admin' }
    );
    expect(restoreRes.restoredCount).toBe(1);
    expect(existsSync(join(absDir, 'My Ebook.epub'))).toBe(true);

    const restoredEbook = ctx.deps.db
      .select()
      .from(bookEbooks)
      .where(eq(bookEbooks.bookId, bookId))
      .get();
    expect(restoredEbook?.relativePath).toBe('Author/My Ebook/My Ebook.epub');
  });

  test('API routes enforce ebook-only guards, format filter, and reading-progress reset', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const headers = { Authorization: `Bearer ${admin.body.accessToken}` };
    const lib = ctx.deps.db.select().from(libraries).get()!;

    const folderRel = 'Ursula K. Le Guin/Earthsea';
    const absDir = join(ctx.audiobooksDir, folderRel);
    mkdirSync(absDir, { recursive: true });
    writeFileSync(
      join(absDir, 'Earthsea.epub'),
      createSampleEpub({ title: 'A Wizard of Earthsea', author: 'Ursula K. Le Guin' })
    );

    await ctx.deps.scanner.scan({ libraryId: lib.id });
    const book = ctx.deps.db.select().from(books).get()!;
    const ebook = ctx.deps.db
      .select()
      .from(bookEbooks)
      .where(eq(bookEbooks.bookId, book.id))
      .get()!;

    // Format filter + BookSummary fields
    const listRes = await ctx.app.request('/api/books?format=ebook_only', { headers });
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as {
      total: number;
      items: Array<{
        id: string;
        hasAudio: boolean;
        hasEbook: boolean;
        ebookCount: number;
        ebookFormats: string[];
        trackCount: number;
        sizeBytes: number;
      }>;
    };
    expect(listJson.total).toBe(1);
    expect(listJson.items[0]?.id).toBe(book.id);
    expect(listJson.items[0]?.hasAudio).toBe(false);
    expect(listJson.items[0]?.hasEbook).toBe(true);
    expect(listJson.items[0]?.ebookCount).toBe(1);
    expect(listJson.items[0]?.ebookFormats).toEqual(['epub']);
    expect(listJson.items[0]?.trackCount).toBe(0);
    expect(listJson.items[0]?.sizeBytes).toBeGreaterThan(0);

    const audioListRes = await ctx.app.request('/api/books?format=audio', { headers });
    expect(audioListRes.status).toBe(200);
    const audioJson = (await audioListRes.json()) as { total: number };
    expect(audioJson.total).toBe(0);

    // Guard DELETE /ebooks/:ebookId on ebook-only book when it is the sole ebook
    const delEbookRes = await ctx.app.request(`/api/books/${book.id}/ebooks/${ebook.id}`, {
      method: 'DELETE',
      headers,
    });
    expect(delEbookRes.status).toBe(400);

    // Guard POST /ebooks/:ebookId/align on ebook-only book
    const alignRes = await ctx.app.request(`/api/books/${book.id}/ebooks/${ebook.id}/align`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(alignRes.status).toBe(400);

    // PUT + inProgress + DELETE per-ebook reading progress
    const putProgRes = await ctx.app.request(
      `/api/books/${book.id}/ebooks/${ebook.id}/reading-progress`,
      {
        method: 'PUT',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ fraction: 0.35, cfi: 'epubcfi(/6/2)' }),
      }
    );
    expect(putProgRes.status).toBe(200);

    const inProgRes = await ctx.app.request('/api/books?inProgress=true', { headers });
    expect(inProgRes.status).toBe(200);
    const inProgJson = (await inProgRes.json()) as { total: number; items: Array<{ id: string }> };
    expect(inProgJson.total).toBe(1);
    expect(inProgJson.items[0]?.id).toBe(book.id);

    const delProgRes = await ctx.app.request(
      `/api/books/${book.id}/ebooks/${ebook.id}/reading-progress`,
      {
        method: 'DELETE',
        headers,
      }
    );
    expect(delProgRes.status).toBe(200);
    const delProgJson = (await delProgRes.json()) as { deleted: boolean };
    expect(delProgJson.deleted).toBe(true);
  });
});
