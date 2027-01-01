import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { strToU8, zipSync } from 'fflate';
import { bookEbooks, books, libraries } from '../src/db/schema';
import { writeSyncBookEbookBytes } from '../src/services/user-data-sync-assets';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

const TINY_JPEG = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
]);

function makeSamplePdf(title: string, author: string): Uint8Array {
  return strToU8(
    `%PDF-1.7\n1 0 obj\n<< /Title (${title}) /Author (${author}) /CreationDate (D:20220501000000Z) >>\nendobj\n%%EOF\n`
  );
}

function makeSampleFb2(title: string, author: string): Uint8Array {
  const [first, ...rest] = author.split(' ');
  const last = rest.join(' ') || 'Author';
  return strToU8(
    `<?xml version="1.0" encoding="utf-8"?><FictionBook><description><title-info><author><first-name>${first}</first-name><last-name>${last}</last-name></author><book-title>${title}</book-title></title-info></description></FictionBook>`
  );
}

function makeSampleCbz(title: string): Uint8Array {
  return zipSync({
    'ComicInfo.xml': strToU8(`<?xml version="1.0"?><ComicInfo><Title>${title}</Title></ComicInfo>`),
    '001.jpg': TINY_JPEG,
  });
}

describe('Multi-format ebooks (PDF, FB2, FB2.ZIP, CBZ)', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  test('scans PDF, FB2.ZIP, and CBZ books, serves proper MIME types, and gates alignment & OPF embed', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const lib = ctx.deps.db.select().from(libraries).get()!;

    const pdfDir = join(ctx.audiobooksDir, 'Martin Kleppmann', 'DDIA');
    mkdirSync(pdfDir, { recursive: true });
    writeFileSync(
      join(pdfDir, 'DDIA.pdf'),
      makeSamplePdf('Designing Data-Intensive Applications', 'Martin Kleppmann')
    );

    writeFileSync(
      join(ctx.audiobooksDir, 'Solaris.fb2.zip'),
      zipSync({ 'solaris.fb2': makeSampleFb2('Solaris', 'Stanislaw Lem') })
    );

    const cbzDir = join(ctx.audiobooksDir, 'Neil Gaiman', 'Sandman');
    mkdirSync(cbzDir, { recursive: true });
    writeFileSync(join(cbzDir, 'Sandman.cbz'), makeSampleCbz('Sandman Vol. 1'));

    const run = await ctx.deps.scanner.scan({ libraryId: lib.id });
    expect(run.run?.status).toBe('completed');
    expect(run.run?.booksAdded).toBe(3);

    const allBooks = ctx.deps.db.select().from(books).all();
    const pdfBook = allBooks.find((b) => b.title === 'Designing Data-Intensive Applications');
    const fb2Book = allBooks.find((b) => b.title === 'Solaris');
    const cbzBook = allBooks.find((b) => b.title === 'Sandman Vol. 1');
    expect(pdfBook).toBeDefined();
    expect(fb2Book).toBeDefined();
    expect(cbzBook).toBeDefined();

    const pdfEbook = ctx.deps.db
      .select()
      .from(bookEbooks)
      .where(eq(bookEbooks.bookId, pdfBook!.id))
      .get();
    expect(pdfEbook?.mimeType).toBe('application/pdf');
    expect(pdfEbook?.filename).toBe('DDIA.pdf');

    const fb2Ebook = ctx.deps.db
      .select()
      .from(bookEbooks)
      .where(eq(bookEbooks.bookId, fb2Book!.id))
      .get();
    expect(fb2Ebook?.mimeType).toBe('application/x-zip-compressed-fb2');
    expect(fb2Ebook?.filename).toBe('Solaris.fb2.zip');

    const cbzEbook = ctx.deps.db
      .select()
      .from(bookEbooks)
      .where(eq(bookEbooks.bookId, cbzBook!.id))
      .get();
    expect(cbzEbook?.mimeType).toBe('application/vnd.comicbook+zip');

    // GET /api/books/:id/ebooks/:ebookId returns format='pdf'
    const metaRes = await ctx.app.request(`/api/books/${pdfBook!.id}/ebooks/${pdfEbook!.id}`, {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(metaRes.status).toBe(200);
    const metaJson = (await metaRes.json()) as { format: string; mimeType: string };
    expect(metaJson.format).toBe('pdf');
    expect(metaJson.mimeType).toBe('application/pdf');

    // GET /api/books/:id/ebooks/:ebookId/file serves application/pdf
    const fileRes = await ctx.app.request(`/api/books/${pdfBook!.id}/ebooks/${pdfEbook!.id}/file`, {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(fileRes.status).toBe(200);
    expect(fileRes.headers.get('content-type')).toBe('application/pdf');

    // POST /api/books/:id/ebooks/:ebookId/align rejects non-EPUB with 400
    const alignRes = await ctx.app.request(
      `/api/books/${pdfBook!.id}/ebooks/${pdfEbook!.id}/align`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${admin.body.accessToken}` },
      }
    );
    expect(alignRes.status).toBe(400);

    // POST /api/books/:id/embed rejects PDF-only book with 400 instead of attempting OPF embed
    const embedRes = await ctx.app.request(`/api/books/${pdfBook!.id}/embed`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ embedCover: true }),
    });
    expect(embedRes.status).toBe(400);

    // Server-to-server sync accepts PDF and preserves .pdf extension
    const syncPdf = makeSamplePdf('Updated PDF', 'Martin Kleppmann');
    const synced = await writeSyncBookEbookBytes(ctx.deps, pdfBook!.id, syncPdf, {
      filename: 'DDIA-v2.pdf',
    });
    expect(synced).not.toBeNull();
    expect(synced?.filename.endsWith('.pdf')).toBe(true);
  });
});
