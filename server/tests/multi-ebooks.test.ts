import { Database } from 'bun:sqlite';
import { afterEach, describe, expect, test } from 'bun:test';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { strToU8, zipSync } from 'fflate';
import { createDatabase, runMigrations } from '../src/db';
import {
  archivedReadingProgress,
  bookEbookAlignments,
  bookEbooks,
  books,
  libraries,
  readingProgress,
} from '../src/db/schema';
import { exportUserData, importUserData } from '../src/services/user-data-sync';
import { writeSyncBookEbookBytes } from '../src/services/user-data-sync-assets';
import {
  applyPendingRestoreIfPresent,
  createBackup,
  stageRestoreFromArchive,
} from '../src/services/backup';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

function createSampleEpub(meta: { title: string; author?: string; body?: string }): Uint8Array {
  const opf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>${meta.title}</dc:title>
    ${meta.author ? `<dc:creator>${meta.author}</dc:creator>` : ''}
  </metadata>
  <manifest><item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/></manifest>
  <spine><itemref idref="ch1"/></spine>
</package>`;
  return zipSync({
    mimetype: strToU8('application/epub+zip'),
    'META-INF/container.xml': strToU8(
      '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'
    ),
    'OEBPS/content.opf': strToU8(opf),
    'OEBPS/ch1.xhtml': strToU8(
      `<html xmlns="http://www.w3.org/1999/xhtml"><body><p>${meta.body ?? 'Hello chapter 1.'}</p></body></html>`
    ),
  });
}

function makeSamplePdf(title: string, author = 'Author'): Uint8Array {
  return strToU8(`%PDF-1.7\n1 0 obj\n<< /Title (${title}) /Author (${author}) >>\nendobj\n%%EOF\n`);
}

describe('Multi-ebook 1:N support & per-ebook reading progress', () => {
  let ctx: TestContext | null = null;
  let ctxB: TestContext | null = null;
  const tempDirs: string[] = [];

  afterEach(() => {
    ctx?.cleanup();
    ctx = null;
    ctxB?.cleanup();
    ctxB = null;
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
  });

  test('migration 0110 upgrades pre-0110 book_ebooks, alignments, valid + orphaned reading_progress cleanly', () => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'mig-0110-'));
    tempDirs.push(tmpDir);
    const dbPath = join(tmpDir, 'test.sqlite');
    const conn = createDatabase(dbPath);
    // Run migrations up through 0109 by checking after full migration:
    // Better: apply 0000..0109 manually via SQL, seed pre-0110 rows, then run full runMigrations()!
    conn.close();

    const journal = JSON.parse(
      readFileSync(join(import.meta.dir, '../drizzle/meta/_journal.json'), 'utf8')
    ) as { entries: Array<{ idx: number; tag: string; when: number }> };

    const sqlite = new Database(dbPath);
    sqlite.exec('PRAGMA foreign_keys = OFF;');
    sqlite.exec(
      'CREATE TABLE IF NOT EXISTS "__drizzle_migrations" (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at numeric);'
    );

    const cryptoMod = require('node:crypto') as typeof import('node:crypto');
    for (const entry of journal.entries) {
      if (entry.idx >= 110) continue;
      const sqlText = readFileSync(join(import.meta.dir, `../drizzle/${entry.tag}.sql`), 'utf8');
      for (const stmt of sqlText.split('--> statement-breakpoint')) {
        const trimmed = stmt.trim();
        if (trimmed) sqlite.exec(trimmed);
      }
      const hash = cryptoMod.createHash('sha256').update(sqlText).digest('hex');
      sqlite
        .prepare('INSERT INTO "__drizzle_migrations" (hash, created_at) VALUES (?, ?)')
        .run(hash, entry.when);
    }

    const now = new Date().toISOString();
    sqlite
      .prepare(
        `INSERT INTO users (id, username, username_lower, role, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run('user-1', 'admin', 'admin', 'admin', now, now);
    sqlite
      .prepare(`INSERT INTO libraries (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)`)
      .run('lib-1', 'Main', now, now);
    sqlite
      .prepare(
        `INSERT INTO books (id, library_id, title, relative_path, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run('book-with-ebook', 'lib-1', 'Dune', 'Frank Herbert/Dune', now, now);
    sqlite
      .prepare(
        `INSERT INTO books (id, library_id, title, relative_path, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run('book-orphan-rp', 'lib-1', 'Removed Ebook', 'Author/Removed', now, now);
    sqlite
      .prepare(
        `INSERT INTO book_ebooks (book_id, storage_kind, relative_path, filename, mime_type, size_bytes, mtime_ms, sha256, source, created_at, updated_at) VALUES (?, 'library', ?, ?, 'application/epub+zip', 100, 1000, 'sha-dune', 'scan', ?, ?)`
      )
      .run('book-with-ebook', 'Frank Herbert/Dune/Dune.epub', 'Dune.epub', now, now);
    sqlite
      .prepare(
        `INSERT INTO book_ebook_alignments (book_id, version_id, ebook_sha256, status, alignment_path, cue_count, matched_ratio, created_at, updated_at) VALUES (?, 'primary', 'sha-dune', 'ready', 'book-with-ebook/alignment-primary.json', 10, 0.9, ?, ?)`
      )
      .run('book-with-ebook', now, now);
    // Orphaned alignment row (no matching book_ebooks)
    sqlite
      .prepare(
        `INSERT INTO book_ebook_alignments (book_id, version_id, ebook_sha256, status, alignment_path, cue_count, matched_ratio, created_at, updated_at) VALUES (?, 'primary', 'sha-orphan', 'ready', 'orphan.json', 5, 0.5, ?, ?)`
      )
      .run('book-orphan-rp', now, now);
    // Valid reading_progress
    sqlite
      .prepare(
        `INSERT INTO reading_progress (user_id, book_id, cfi, fraction, client_updated_at, server_updated_at) VALUES (?, ?, 'epubcfi(/6/2)', 0.4, ?, ?)`
      )
      .run('user-1', 'book-with-ebook', now, now);
    // Orphaned reading_progress (no matching book_ebooks row)
    sqlite
      .prepare(
        `INSERT INTO reading_progress (user_id, book_id, cfi, fraction, ebook_sha256, client_updated_at, server_updated_at) VALUES (?, ?, 'epubcfi(/6/8)', 0.75, 'sha-lost', ?, ?)`
      )
      .run('user-1', 'book-orphan-rp', now, now);
    sqlite.close();

    // Now run full runMigrations() — executes 0110 + PRAGMA foreign_key_check!
    const reopened = createDatabase(dbPath);
    try {
      runMigrations(reopened.db);

      const ebooks = reopened.db.select().from(bookEbooks).all();
      expect(ebooks).toHaveLength(1);
      expect(ebooks[0]?.id).toBe('ebk-book-with-ebook');
      expect(ebooks[0]?.isPrimary).toBe(true);

      const aligns = reopened.db.select().from(bookEbookAlignments).all();
      expect(aligns).toHaveLength(1);
      expect(aligns[0]?.ebookId).toBe('ebk-book-with-ebook');

      const rps = reopened.db.select().from(readingProgress).all();
      expect(rps).toHaveLength(1);
      expect(rps[0]?.ebookId).toBe('ebk-book-with-ebook');
      expect(rps[0]?.ebookSha256).toBe('sha-dune');

      // Orphaned reading_progress was archived cleanly instead of causing FK violation
      const archived = reopened.db.select().from(archivedReadingProgress).all();
      expect(archived).toHaveLength(1);
      expect(archived[0]?.ebookSha256).toBe('sha-lost');
      expect(archived[0]?.fraction).toBe(0.75);
    } finally {
      reopened.close();
    }
  });

  test('supports uploading multiple ebooks, labels, primary promotion, independent per-ebook reading progress, and safe deletion', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const headers = { Authorization: `Bearer ${admin.body.accessToken}` };
    const lib = ctx.deps.db.select().from(libraries).get()!;

    const dir = join(ctx.audiobooksDir, 'Frank Herbert', 'Dune');
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, 'Dune.epub'),
      createSampleEpub({ title: 'Dune', author: 'Frank Herbert' })
    );

    await ctx.deps.scanner.scan({ libraryId: lib.id });
    const book = ctx.deps.db.select().from(books).get()!;

    // Upload a second ebook (PDF) with custom label via POST /api/books/:id/ebooks
    const form = new FormData();
    form.append(
      'file',
      new File([Buffer.from(makeSamplePdf('Dune Maps', 'Frank Herbert'))], 'Dune Maps.pdf', {
        type: 'application/pdf',
      })
    );
    form.append('label', 'Illustrated Maps PDF');

    const uploadRes = await ctx.app.request(`/api/books/${book.id}/ebooks`, {
      method: 'POST',
      headers,
      body: form,
    });
    expect(uploadRes.status).toBe(200);
    const uploadJson = (await uploadRes.json()) as {
      ebook: {
        id: string;
        label: string | null;
        isPrimary: boolean;
        format: string;
        filename: string;
      };
      ebooks: Array<{ id: string; isPrimary: boolean; format: string }>;
    };
    expect(uploadJson.ebook.format).toBe('pdf');
    expect(uploadJson.ebook.label).toBe('Illustrated Maps PDF');
    expect(uploadJson.ebook.isPrimary).toBe(false);
    expect(uploadJson.ebooks).toHaveLength(2);

    const epubId = uploadJson.ebooks.find((e) => e.format === 'epub')!.id;
    const pdfId = uploadJson.ebook.id;

    // Save independent reading progress on EPUB and PDF
    const putEpubRp = await ctx.app.request(
      `/api/books/${book.id}/ebooks/${epubId}/reading-progress`,
      {
        method: 'PUT',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cfi: 'epubcfi(/6/4!/4/2)',
          fraction: 0.35,
          chapterIndex: 3,
          chapterTitle: 'Chapter 3',
        }),
      }
    );
    expect(putEpubRp.status).toBe(200);

    const putPdfRp = await ctx.app.request(
      `/api/books/${book.id}/ebooks/${pdfId}/reading-progress`,
      {
        method: 'PUT',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cfi: 'pdf:page=12',
          fraction: 0.6,
          chapterTitle: 'Page 12',
        }),
      }
    );
    expect(putPdfRp.status).toBe(200);

    // Book detail returns both ebooks with independent embedded readingProgress
    const detailRes = await ctx.app.request(`/api/books/${book.id}`, { headers });
    expect(detailRes.status).toBe(200);
    const detail = (await detailRes.json()) as {
      ebookCount: number;
      ebookFormats: string[];
      readingProgressSummary: { ebookId: string; fraction: number } | null;
      ebooks: Array<{
        id: string;
        isPrimary: boolean;
        label: string | null;
        format: string;
        readingProgress: { ebookId: string; cfi: string | null; fraction: number } | null;
      }>;
    };
    expect(detail.ebookCount).toBe(2);
    expect(detail.ebookFormats).toEqual(['epub', 'pdf']);
    expect(detail.ebooks).toHaveLength(2);
    expect(detail.ebooks[0]?.id).toBe(epubId);
    expect(detail.ebooks[0]?.readingProgress?.cfi).toBe('epubcfi(/6/4!/4/2)');
    expect(detail.ebooks[0]?.readingProgress?.fraction).toBe(0.35);
    expect(detail.ebooks[1]?.id).toBe(pdfId);
    expect(detail.ebooks[1]?.readingProgress?.cfi).toBe('pdf:page=12');
    expect(detail.ebooks[1]?.readingProgress?.fraction).toBe(0.6);

    // Promote PDF to primary & update label
    const patchRes = await ctx.app.request(`/api/books/${book.id}/ebooks/${pdfId}`, {
      method: 'PATCH',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: 'Maps & Appendices', isPrimary: true }),
    });
    expect(patchRes.status).toBe(200);
    const patchJson = (await patchRes.json()) as {
      ebooks: Array<{ id: string; isPrimary: boolean; label: string | null }>;
    };
    expect(patchJson.ebooks[0]?.id).toBe(pdfId);
    expect(patchJson.ebooks[0]?.isPrimary).toBe(true);
    expect(patchJson.ebooks[0]?.label).toBe('Maps & Appendices');
    expect(patchJson.ebooks[1]?.isPrimary).toBe(false);

    // Deleting primary PDF on an ebook-only book SUCCEEDS because EPUB remains, and auto-promotes EPUB!
    const delPdfRes = await ctx.app.request(`/api/books/${book.id}/ebooks/${pdfId}`, {
      method: 'DELETE',
      headers,
    });
    expect(delPdfRes.status).toBe(200);
    const delPdfJson = (await delPdfRes.json()) as {
      deleted: boolean;
      newPrimaryEbookId: string | null;
      ebooks: Array<{ id: string; isPrimary: boolean }>;
    };
    expect(delPdfJson.deleted).toBe(true);
    expect(delPdfJson.newPrimaryEbookId).toBe(epubId);
    expect(delPdfJson.ebooks).toHaveLength(1);
    expect(delPdfJson.ebooks[0]?.isPrimary).toBe(true);

    // Deleting the sole remaining ebook on an ebook-only book is rejected with 400
    const delLastRes = await ctx.app.request(`/api/books/${book.id}/ebooks/${epubId}`, {
      method: 'DELETE',
      headers,
    });
    expect(delLastRes.status).toBe(400);
  });

  test('scanner groups same-stem multi-format ebooks in a shared directory and preserves ebook IDs + reading progress across folder moves', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const lib = ctx.deps.db.select().from(libraries).get()!;

    const authorDir = join(ctx.audiobooksDir, 'Frank Herbert');
    mkdirSync(authorDir, { recursive: true });
    writeFileSync(
      join(authorDir, 'Dune.epub'),
      createSampleEpub({ title: 'Dune', author: 'Frank Herbert' })
    );
    writeFileSync(join(authorDir, 'Dune.pdf'), makeSamplePdf('Dune', 'Frank Herbert'));
    writeFileSync(
      join(authorDir, 'Dune Messiah.epub'),
      createSampleEpub({ title: 'Dune Messiah', author: 'Frank Herbert' })
    );

    await ctx.deps.scanner.scan({ libraryId: lib.id });
    const allBooks = ctx.deps.db.select().from(books).all();
    expect(allBooks).toHaveLength(2);

    const dune = allBooks.find((b) => b.title === 'Dune')!;
    const duneEbooks = ctx.deps.db
      .select()
      .from(bookEbooks)
      .where(eq(bookEbooks.bookId, dune.id))
      .all();
    expect(duneEbooks).toHaveLength(2);
    const epubRow = duneEbooks.find((e) => e.filename === 'Dune.epub')!;
    const pdfRow = duneEbooks.find((e) => e.filename === 'Dune.pdf')!;
    expect(epubRow.isPrimary).toBe(true);
    expect(pdfRow.isPrimary).toBe(false);

    // Record progress on both, then move Dune into its own subfolder and rescan
    const now = new Date().toISOString();
    ctx.deps.db
      .insert(readingProgress)
      .values([
        {
          userId: admin.body.user.id,
          bookId: dune.id,
          ebookId: epubRow.id,
          cfi: 'epubcfi(/6/6)',
          fraction: 0.25,
          ebookSha256: epubRow.sha256,
          clientUpdatedAt: now,
          serverUpdatedAt: now,
        },
        {
          userId: admin.body.user.id,
          bookId: dune.id,
          ebookId: pdfRow.id,
          cfi: 'pdf:page=7',
          fraction: 0.7,
          ebookSha256: pdfRow.sha256,
          clientUpdatedAt: now,
          serverUpdatedAt: now,
        },
      ])
      .run();

    const subDir = join(authorDir, 'Dune');
    mkdirSync(subDir, { recursive: true });
    renameSync(join(authorDir, 'Dune.epub'), join(subDir, 'Dune.epub'));
    renameSync(join(authorDir, 'Dune.pdf'), join(subDir, 'Dune.pdf'));

    await ctx.deps.scanner.scan({ libraryId: lib.id });

    const rpsAfter = ctx.deps.db
      .select()
      .from(readingProgress)
      .where(eq(readingProgress.bookId, dune.id))
      .all();
    expect(rpsAfter).toHaveLength(2);
    expect(rpsAfter.find((r) => r.ebookId === epubRow.id)?.fraction).toBe(0.25);
    expect(rpsAfter.find((r) => r.ebookId === pdfRow.id)?.fraction).toBe(0.7);
  });

  test('server-to-server sync transfers multiple managed ebooks and restores deferred Phase 1 reading progress on Phase 2 arrival', async () => {
    ctx = createTestContext();
    ctxB = createTestContext();
    const adminA = await registerUser(ctx.app, 'syncuser');
    const adminB = await registerUser(ctxB.app, 'syncuser');
    const libA = ctx.deps.db.select().from(libraries).get()!;
    const libB = ctxB.deps.db.select().from(libraries).get()!;

    const now = new Date().toISOString();
    // Seed identical book on both servers (e.g. audiobook-only on B before managed ebooks sync)
    for (const [targetCtx, libId] of [
      [ctx, libA.id],
      [ctxB, libB.id],
    ] as const) {
      targetCtx.deps.db
        .insert(books)
        .values({
          id: 'book-sync-1',
          libraryId: libId,
          title: 'Project Hail Mary',
          author: 'Andy Weir',
          asin: 'B08G9PRS1K',
          relativePath: 'Andy Weir/Project Hail Mary',
          createdAt: now,
          updatedAt: now,
        })
        .run();
    }

    const epubBytes = createSampleEpub({ title: 'Project Hail Mary', author: 'Andy Weir' });
    const pdfBytes = makeSamplePdf('Project Hail Mary Diagrams', 'Andy Weir');
    const syncedEpub = await writeSyncBookEbookBytes(ctx.deps, 'book-sync-1', epubBytes, {
      filename: 'Project Hail Mary.epub',
      isPrimary: true,
    });
    const syncedPdf = await writeSyncBookEbookBytes(ctx.deps, 'book-sync-1', pdfBytes, {
      filename: 'Diagrams.pdf',
      label: 'Ship Diagrams',
      isPrimary: false,
    });
    expect(syncedEpub).not.toBeNull();
    expect(syncedPdf).not.toBeNull();

    // Save reading progress on BOTH managed ebooks on server A
    ctx.deps.db
      .insert(readingProgress)
      .values([
        {
          userId: adminA.body.user.id,
          bookId: 'book-sync-1',
          ebookId: syncedEpub!.ebookId,
          cfi: 'epubcfi(/6/10)',
          fraction: 0.45,
          ebookSha256: syncedEpub!.sha256,
          clientUpdatedAt: now,
          serverUpdatedAt: now,
        },
        {
          userId: adminA.body.user.id,
          bookId: 'book-sync-1',
          ebookId: syncedPdf!.ebookId,
          cfi: 'pdf:page=3',
          fraction: 0.8,
          ebookSha256: syncedPdf!.sha256,
          clientUpdatedAt: now,
          serverUpdatedAt: now,
        },
      ])
      .run();

    // Export from server A and run Phase 1 import into server B (before managed ebooks exist on B!)
    const snapshot = await exportUserData(ctx.deps, adminA.body.user.id, {
      categories: ['readingProgress', 'bookMetadata'],
    });
    expect(snapshot.readingProgress).toHaveLength(2);
    expect(snapshot.bookEbooks).toHaveLength(2);

    const importRes = await importUserData(ctxB.deps, adminB.body.user.id, snapshot, {
      mode: 'merge',
      categories: ['readingProgress', 'bookMetadata'],
    });
    expect(importRes.neededBookEbooks).toHaveLength(2);

    // Phase 2: write both managed ebooks to server B -> deferred reading progress auto-restores!
    await writeSyncBookEbookBytes(ctxB.deps, 'book-sync-1', epubBytes, {
      filename: 'Project Hail Mary.epub',
      isPrimary: true,
    });
    await writeSyncBookEbookBytes(ctxB.deps, 'book-sync-1', pdfBytes, {
      filename: 'Diagrams.pdf',
      label: 'Ship Diagrams',
      isPrimary: false,
    });

    const ebooksOnB = ctxB.deps.db
      .select()
      .from(bookEbooks)
      .where(eq(bookEbooks.bookId, 'book-sync-1'))
      .all();
    expect(ebooksOnB).toHaveLength(2);

    const rpsOnB = ctxB.deps.db
      .select()
      .from(readingProgress)
      .where(eq(readingProgress.bookId, 'book-sync-1'))
      .all();
    expect(rpsOnB).toHaveLength(2);
    const epubOnB = ebooksOnB.find((e) => e.sha256 === syncedEpub!.sha256)!;
    const pdfOnB = ebooksOnB.find((e) => e.sha256 === syncedPdf!.sha256)!;
    expect(rpsOnB.find((r) => r.ebookId === epubOnB.id)?.fraction).toBe(0.45);
    expect(rpsOnB.find((r) => r.ebookId === pdfOnB.id)?.fraction).toBe(0.8);
  });

  test('backup create and restore preserves multiple managed ebooks on one book', async () => {
    ctx = createTestContext();
    const lib = ctx.deps.db.select().from(libraries).get()!;
    const now = new Date().toISOString();
    ctx.deps.db
      .insert(books)
      .values({
        id: 'book-bak-1',
        libraryId: lib.id,
        title: 'Backup Multi Ebook',
        relativePath: 'Author/Backup Multi Ebook',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const epubBytes = createSampleEpub({ title: 'Backup Multi Ebook' });
    const pdfBytes = makeSamplePdf('Backup Multi Ebook PDF');
    const saved1 = await writeSyncBookEbookBytes(ctx.deps, 'book-bak-1', epubBytes, {
      filename: 'Main.epub',
      isPrimary: true,
    });
    const saved2 = await writeSyncBookEbookBytes(ctx.deps, 'book-bak-1', pdfBytes, {
      filename: 'Extras.pdf',
      isPrimary: false,
    });
    expect(saved1).not.toBeNull();
    expect(saved2).not.toBeNull();

    const created = await createBackup(ctx.deps, {
      trigger: 'manual',
      includeCovers: true,
    });

    // Stage restore into a fresh test context and apply pending restore
    ctxB = createTestContext();
    const archivePath = join(ctx.deps.config.backupsDir, created.backup.filename);
    await stageRestoreFromArchive(ctxB.deps, archivePath, {
      clearSessions: false,
      deferRestart: true,
    });
    const restoreConfig = { ...ctxB.deps.config };
    ctxB.deps.sqlite.close();
    const applied = applyPendingRestoreIfPresent(restoreConfig);
    expect(applied).toBe(true);

    const restoredConn = createDatabase(restoreConfig.databasePath);
    try {
      const restoredEbooks = restoredConn.db
        .select()
        .from(bookEbooks)
        .where(eq(bookEbooks.bookId, 'book-bak-1'))
        .all();
      expect(restoredEbooks).toHaveLength(2);
      for (const eb of restoredEbooks) {
        expect(existsSync(join(restoreConfig.ebooksDir, eb.relativePath))).toBe(true);
      }
    } finally {
      restoredConn.close();
    }
  });
});
