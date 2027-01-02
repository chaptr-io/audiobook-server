import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { strToU8 } from 'fflate';
import { bookEbooks, books, libraries, users } from '../src/db/schema';
import { setInboxConfig } from '../src/lib/app-settings';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

function makeSamplePdf(title: string): Uint8Array {
  return strToU8(`%PDF-1.7\n1 0 obj\n<< /Title (${title}) >>\nendobj\n%%EOF\n`);
}

function makeSampleFb2(title: string): Uint8Array {
  return strToU8(
    `<?xml version="1.0" encoding="utf-8"?><FictionBook><description><title-info><author><first-name>Ada</first-name><last-name>Lovelace</last-name></author><book-title>${title}</book-title></title-info></description></FictionBook>`
  );
}

describe('Ebook download permissions and CSP sandbox headers (F-13, F-14)', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  test('blocks ?download=1 when canDownload is false while allowing inline read with CSP sandbox', async () => {
    ctx = createTestContext();
    await registerUser(ctx.app, 'admin');
    const reader = await registerUser(ctx.app, 'nodownload');
    ctx.deps.db
      .update(users)
      .set({ canDownload: false })
      .where(eq(users.username, 'nodownload'))
      .run();

    const lib = ctx.deps.db.select().from(libraries).get()!;
    const pdfDir = join(ctx.audiobooksDir, 'Author', 'Pdf Book');
    mkdirSync(pdfDir, { recursive: true });
    writeFileSync(join(pdfDir, 'book.pdf'), makeSamplePdf('Pdf Book'));

    const fb2Dir = join(ctx.audiobooksDir, 'Ada Lovelace', 'Notes');
    mkdirSync(fb2Dir, { recursive: true });
    writeFileSync(join(fb2Dir, 'notes.fb2'), makeSampleFb2('Notes'));

    await ctx.deps.scanner.scan({ libraryId: lib.id });

    const allBooks = ctx.deps.db.select().from(books).all();
    const pdfBook = allBooks.find((b) => b.title === 'Pdf Book')!;
    const fb2Book = allBooks.find((b) => b.title === 'Notes')!;
    const pdfEbook = ctx.deps.db
      .select()
      .from(bookEbooks)
      .where(eq(bookEbooks.bookId, pdfBook.id))
      .get()!;
    const fb2Ebook = ctx.deps.db
      .select()
      .from(bookEbooks)
      .where(eq(bookEbooks.bookId, fb2Book.id))
      .get()!;

    const readerHeaders = { Authorization: `Bearer ${reader.body.accessToken}` };

    const dlRes = await ctx.app.request(
      `/api/books/${pdfBook.id}/ebooks/${pdfEbook.id}/file?download=1`,
      { headers: readerHeaders }
    );
    expect(dlRes.status).toBe(403);

    const inlinePdfRes = await ctx.app.request(
      `/api/books/${pdfBook.id}/ebooks/${pdfEbook.id}/file`,
      { headers: readerHeaders }
    );
    expect(inlinePdfRes.status).toBe(200);
    expect(inlinePdfRes.headers.get('content-security-policy')).toBe('sandbox');

    const fb2Res = await ctx.app.request(`/api/books/${fb2Book.id}/ebooks/${fb2Ebook.id}/file`, {
      headers: readerHeaders,
    });
    expect(fb2Res.status).toBe(200);
    expect(fb2Res.headers.get('content-security-policy')).toBe('sandbox');
    expect(fb2Res.headers.get('content-disposition')?.toLowerCase()).toContain('attachment');
  });

  test('sets CSP sandbox and attachment disposition on inbox .fb2 ebook preview', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const inboxDir = mkdtempSync(join(tmpdir(), 'audiobook-inbox-sec-'));
    try {
      writeFileSync(join(inboxDir, 'sample.fb2'), makeSampleFb2('Inbox FB2'));
      setInboxConfig(ctx.deps.db, ctx.deps.config, { inboxPath: inboxDir, autoQuickMatch: false });

      const res = await ctx.app.request('/api/inbox/ebook?path=sample.fb2', {
        headers: { Authorization: `Bearer ${admin.body.accessToken}` },
      });
      expect(res.status).toBe(200);
      expect(res.headers.get('content-security-policy')).toBe('sandbox');
      expect(res.headers.get('content-disposition')?.toLowerCase()).toContain('attachment');
    } finally {
      rmSync(inboxDir, { recursive: true, force: true });
    }
  });
});
