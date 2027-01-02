import { expect, test, type Page } from '@playwright/test';

interface ZipEntry {
  name: string;
  content: string | Uint8Array;
}

interface EbookSummary {
  id: string;
  label: string | null;
  isPrimary: boolean;
  filename: string;
  readingProgress: {
    cfi: string | null;
    fraction: number;
    chapterIndex: number | null;
    chapterTitle: string | null;
  } | null;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Builds a minimal stored (method 0, uncompressed) ZIP archive.
 * Keeping `mimetype` as the first entry with zero extra bytes satisfies the EPUB OCF spec.
 */
function buildStoredZip(entries: ZipEntry[]): Buffer {
  const encoder = new TextEncoder();
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const dataBytes =
      typeof entry.content === 'string' ? encoder.encode(entry.content) : entry.content;
    const checksum = crc32(dataBytes);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0); // local file header signature
    localHeader.writeUInt16LE(20, 4); // version needed to extract
    localHeader.writeUInt16LE(0, 6); // general purpose bit flag
    localHeader.writeUInt16LE(0, 8); // compression method: 0 = STORE
    localHeader.writeUInt16LE(0, 10); // last mod file time
    localHeader.writeUInt16LE(0, 12); // last mod file date
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(dataBytes.length, 18); // compressed size
    localHeader.writeUInt32LE(dataBytes.length, 22); // uncompressed size
    localHeader.writeUInt16LE(nameBytes.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra field length

    const nameBuf = Buffer.from(nameBytes);
    const dataBuf = Buffer.from(dataBytes);
    localParts.push(localHeader, nameBuf, dataBuf);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0); // central file header signature
    centralHeader.writeUInt16LE(20, 4); // version made by
    centralHeader.writeUInt16LE(20, 6); // version needed to extract
    centralHeader.writeUInt16LE(0, 8); // general purpose bit flag
    centralHeader.writeUInt16LE(0, 10); // compression method: 0 = STORE
    centralHeader.writeUInt16LE(0, 12); // last mod file time
    centralHeader.writeUInt16LE(0, 14); // last mod file date
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(dataBytes.length, 20);
    centralHeader.writeUInt32LE(dataBytes.length, 24);
    centralHeader.writeUInt16LE(nameBytes.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra field length
    centralHeader.writeUInt16LE(0, 32); // file comment length
    centralHeader.writeUInt16LE(0, 34); // disk number start
    centralHeader.writeUInt16LE(0, 36); // internal file attributes
    centralHeader.writeUInt32LE(0, 38); // external file attributes
    centralHeader.writeUInt32LE(offset, 42); // relative offset of local header
    centralParts.push(centralHeader, nameBuf);

    offset += localHeader.length + nameBuf.length + dataBuf.length;
  }

  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // end of central dir signature
  eocd.writeUInt16LE(0, 4); // disk number
  eocd.writeUInt16LE(0, 6); // disk with central directory
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20); // comment length

  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildTestEpub(options: {
  id: string;
  title: string;
  chapter1Title: string;
  chapter2Title: string;
  chapter1Body: string;
  chapter2Body: string;
}): Buffer {
  const { id, title, chapter1Title, chapter2Title, chapter1Body, chapter2Body } = options;

  const repeatParagraphs = (text: string, count: number) =>
    Array.from(
      { length: count },
      (_, idx) => `    <p>Paragraph ${idx + 1}. ${escapeXml(text)}</p>`
    ).join('\n');

  const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;

  const contentOpf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="bookid">${escapeXml(id)}</dc:identifier>
    <dc:title>${escapeXml(title)}</dc:title>
    <dc:creator>Brandon Tester</dc:creator>
    <dc:language>en</dc:language>
    <meta property="dcterms:modified">2027-01-01T00:00:00Z</meta>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="ch1" href="chapter1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="chapter2.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine toc="ncx">
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
  </spine>
</package>`;

  const navXhtml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="en">
  <head>
    <meta charset="utf-8"/>
    <title>Table of Contents</title>
  </head>
  <body>
    <nav epub:type="toc" id="toc">
      <h1>Contents</h1>
      <ol>
        <li><a href="chapter1.xhtml">${escapeXml(chapter1Title)}</a></li>
        <li><a href="chapter2.xhtml">${escapeXml(chapter2Title)}</a></li>
      </ol>
    </nav>
  </body>
</html>`;

  const tocNcx = `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head>
    <meta name="dtb:uid" content="${escapeXml(id)}"/>
    <meta name="dtb:depth" content="1"/>
  </head>
  <docTitle><text>${escapeXml(title)}</text></docTitle>
  <navMap>
    <navPoint id="navPoint-1" playOrder="1">
      <navLabel><text>${escapeXml(chapter1Title)}</text></navLabel>
      <content src="chapter1.xhtml"/>
    </navPoint>
    <navPoint id="navPoint-2" playOrder="2">
      <navLabel><text>${escapeXml(chapter2Title)}</text></navLabel>
      <content src="chapter2.xhtml"/>
    </navPoint>
  </navMap>
</ncx>`;

  const chapter1Xhtml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" lang="en">
  <head>
    <meta charset="utf-8"/>
    <title>${escapeXml(chapter1Title)}</title>
  </head>
  <body>
    <h1>${escapeXml(chapter1Title)}</h1>
${repeatParagraphs(chapter1Body, 12)}
  </body>
</html>`;

  const chapter2Xhtml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" lang="en">
  <head>
    <meta charset="utf-8"/>
    <title>${escapeXml(chapter2Title)}</title>
  </head>
  <body>
    <h1>${escapeXml(chapter2Title)}</h1>
${repeatParagraphs(chapter2Body, 12)}
  </body>
</html>`;

  return buildStoredZip([
    { name: 'mimetype', content: 'application/epub+zip' },
    { name: 'META-INF/container.xml', content: containerXml },
    { name: 'OEBPS/content.opf', content: contentOpf },
    { name: 'OEBPS/nav.xhtml', content: navXhtml },
    { name: 'OEBPS/toc.ncx', content: tocNcx },
    { name: 'OEBPS/chapter1.xhtml', content: chapter1Xhtml },
    { name: 'OEBPS/chapter2.xhtml', content: chapter2Xhtml },
  ]);
}

async function signInAsE2eAdmin(page: Page) {
  await page.goto('/');
  const libraryLink = page.getByRole('link', { name: /library/i }).first();
  if (await libraryLink.isVisible().catch(() => false)) return;

  await page.getByRole('textbox', { name: 'Username' }).fill('e2eadmin');
  await page.getByRole('textbox', { name: 'Password' }).fill('e2e-password-123');
  await page
    .locator('form')
    .getByRole('button', { name: /sign in|create account/i })
    .click();
  await expect(libraryLink).toBeVisible();
}

async function findSmokeTestBookId(page: Page): Promise<string> {
  const res = await page.request.get('/api/books?limit=50');
  expect(res.ok()).toBe(true);
  const data = (await res.json()) as { items?: Array<{ id: string; title: string }> };
  const target = (data.items ?? []).find((b) => /Smoke Test Audiobook/i.test(b.title));
  if (!target) {
    throw new Error('Could not find "Smoke Test Audiobook" in /api/books');
  }
  return target.id;
}

async function listBookEbooks(page: Page, bookId: string): Promise<EbookSummary[]> {
  const res = await page.request.get(`/api/books/${encodeURIComponent(bookId)}/ebooks`);
  expect(res.ok()).toBe(true);
  const data = (await res.json()) as { ebooks: EbookSummary[] };
  return data.ebooks;
}

async function uploadEpub(
  page: Page,
  bookId: string,
  options: { filename: string; label: string; isPrimary: boolean; buffer: Buffer }
): Promise<EbookSummary> {
  const result = await page.evaluate(
    async ({ targetBookId, filename, label, isPrimary, base64 }) => {
      const binary = atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      const form = new FormData();
      form.append(
        'file',
        new File([bytes], filename, { type: 'application/epub+zip' })
      );
      form.append('label', label);
      form.append('isPrimary', String(isPrimary));

      const res = await fetch(`/api/books/${encodeURIComponent(targetBookId)}/ebooks`, {
        method: 'POST',
        credentials: 'include',
        body: form,
      });
      const bodyText = await res.text();
      return { ok: res.ok, status: res.status, bodyText };
    },
    {
      targetBookId: bookId,
      filename: options.filename,
      label: options.label,
      isPrimary: options.isPrimary,
      base64: options.buffer.toString('base64'),
    }
  );
  expect(result.status, `Upload ${options.filename} failed: ${result.bodyText}`).toBe(200);
  return (JSON.parse(result.bodyText) as { ebook: EbookSummary }).ebook;
}

test.describe('Multi-Ebook Reader E2E', () => {
  test('uploads two EPUBs, reads/navigates chapters, updates reader theme, switches ebooks, and persists independent progress across reload', async ({
    page,
  }) => {
    await signInAsE2eAdmin(page);
    const appOrigin = new URL(page.url()).origin;

    const bookId = await findSmokeTestBookId(page);
    const prefsRes = await page.request.get('/api/preferences');
    expect(prefsRes.ok()).toBe(true);
    const initialPrefs = (await prefsRes.json()) as {
      readerSettings: Record<string, unknown> | null;
    };
    const originalReaderSettings = initialPrefs.readerSettings ?? null;
    const originalThemeMode =
      originalReaderSettings && typeof originalReaderSettings.themeMode === 'string'
        ? originalReaderSettings.themeMode
        : 'app';
    const targetThemeMode = originalThemeMode === 'sepia' ? 'light' : 'sepia';
    const targetThemeLabel = targetThemeMode === 'sepia' ? /^sepia$/i : /^light$/i;

    const standardEpub = buildTestEpub({
      id: 'urn:uuid:e2e-ebook-standard-edition',
      title: 'Smoke Test Standard Edition',
      chapter1Title: 'Chapter 1: Standard Opening',
      chapter2Title: 'Chapter 2: Standard Climax',
      chapter1Body:
        'The harbor lamps glowed steadily against the evening fog while the standard edition chronicle began with calm detail and clear prose.',
      chapter2Body:
        'By sunrise the lighthouse bell echoed across the bay, bringing the second chapter of the standard edition to a decisive turning point.',
    });

    const annotatedEpub = buildTestEpub({
      id: 'urn:uuid:e2e-ebook-annotated-edition',
      title: 'Smoke Test Annotated Edition',
      chapter1Title: 'Chapter 1: Annotated Preface',
      chapter2Title: 'Chapter 2: Annotated Notes',
      chapter1Body:
        'Marginal commentary introduces the annotated edition, highlighting archival sources and subtle differences in the opening narrative.',
      chapter2Body:
        'Footnotes expand every reference in the second chapter of the annotated edition so readers can verify provenance and historical context.',
    });

    const uploadedEbookIds: string[] = [];
    let readerSettingsModified = false;

    try {
      // 1. Upload both EPUBs to "Smoke Test Audiobook"
      const ebook1 = await uploadEpub(page, bookId, {
        filename: 'standard-edition.epub',
        label: 'Standard Edition',
        isPrimary: true,
        buffer: standardEpub,
      });
      uploadedEbookIds.push(ebook1.id);

      const ebook2 = await uploadEpub(page, bookId, {
        filename: 'annotated-edition.epub',
        label: 'Annotated Edition',
        isPrimary: false,
        buffer: annotatedEpub,
      });
      uploadedEbookIds.push(ebook2.id);

      // 2. Open /books/:id and confirm the ebook reading entry point is visible
      await page.goto(`/books/${encodeURIComponent(bookId)}`);
      await expect(page.getByRole('heading', { name: /Smoke Test Audiobook/i })).toBeVisible();
      await expect(page.getByRole('button', { name: /^read\b/i }).first()).toBeVisible();
      await expect(page.getByText('Standard Edition').first()).toBeVisible();
      await expect(page.getByText('Annotated Edition').first()).toBeVisible();

      // 3. Open /books/:id/read -> loads primary ebook 1 in EbookReaderPage without error
      await page.goto(`/books/${encodeURIComponent(bookId)}/read`);
      const loadingOverlay = page.getByText('Loading ebook…');
      await expect(loadingOverlay).toBeHidden({ timeout: 20_000 });
      await expect(page.getByRole('button', { name: 'Return to Book' })).toHaveCount(0);
      await expect(page.locator('foliate-view')).toBeAttached();
      await expect(page.locator('header').getByText(/Chapter 1: Standard Opening/i)).toBeVisible();

      // 4. Open TOC, jump to Chapter 2, verify chapter & persisted progress for ebook 1
      await page.getByRole('button', { name: 'Table of contents' }).click();
      const tocDialog = page.getByRole('dialog', { name: 'Table of Contents' });
      await expect(tocDialog).toBeVisible();
      await tocDialog.getByRole('button', { name: /Chapter 2: Standard Climax/i }).click();
      await expect(tocDialog).toBeHidden();
      await expect(page.locator('header').getByText(/Chapter 2: Standard Climax/i)).toBeVisible();

      let ebook1Progress: EbookSummary['readingProgress'] = null;
      await expect
        .poll(
          async () => {
            const list = await listBookEbooks(page, bookId);
            const found = list.find((e) => e.id === ebook1.id);
            ebook1Progress = found?.readingProgress ?? null;
            return ebook1Progress?.fraction ?? 0;
          },
          { timeout: 15_000, intervals: [300] }
        )
        .toBeGreaterThan(0);
      expect(ebook1Progress?.chapterTitle ?? '').toContain('Chapter 2: Standard Climax');

      // 5. Open Reader Settings, toggle theme (Sepia or Light), verify PATCH /api/preferences
      await page.getByRole('button', { name: 'Reader settings' }).click();
      const settingsDialog = page.getByRole('dialog', { name: 'Reader Settings' });
      await expect(settingsDialog).toBeVisible();

      const patchPrefsPromise = page.waitForResponse(
        (res) => res.url().includes('/api/preferences') && res.request().method() === 'PATCH'
      );
      readerSettingsModified = true;
      await settingsDialog.getByRole('button', { name: targetThemeLabel }).click();
      const patchPrefsRes = await patchPrefsPromise;
      expect(patchPrefsRes.ok()).toBe(true);
      const patchedPrefs = (await patchPrefsRes.json()) as {
        readerSettings?: { themeMode?: string } | null;
      };
      expect(patchedPrefs.readerSettings?.themeMode).toBe(targetThemeMode);

      await settingsDialog.getByRole('button', { name: 'Close reader settings' }).click();
      await expect(settingsDialog).toBeHidden();

      // 6. Open Switch Ebook modal and confirm both editions, Primary badge, and % read
      await page.getByRole('button', { name: 'Switch ebook file' }).click();
      const switcherDialog = page.getByRole('dialog', { name: 'Switch Ebook' });
      await expect(switcherDialog).toBeVisible();

      const standardBtn = switcherDialog.getByRole('button', { name: /Standard Edition/i });
      const annotatedBtn = switcherDialog.getByRole('button', { name: /Annotated Edition/i });
      await expect(standardBtn).toBeVisible();
      await expect(standardBtn).toContainText('Primary');
      await expect(standardBtn).toContainText(/\d+% read/);
      await expect(annotatedBtn).toBeVisible();

      // 7. Switch to Annotated Edition -> navigates to /books/:id/read/:ebook2Id
      await annotatedBtn.click();
      await expect(page).toHaveURL(
        new RegExp(`/books/${encodeURIComponent(bookId)}/read/${encodeURIComponent(ebook2.id)}$`)
      );
      await expect(loadingOverlay).toBeHidden({ timeout: 20_000 });
      await expect(page.getByRole('button', { name: 'Return to Book' })).toHaveCount(0);
      await expect(page.locator('foliate-view')).toBeAttached();
      await expect(page.locator('header').getByText(/Chapter 1: Annotated Preface/i)).toBeVisible();

      // Navigate to Chapter 2 in ebook 2 and wait for server persistence
      await page.getByRole('button', { name: 'Table of contents' }).click();
      await expect(tocDialog).toBeVisible();
      await tocDialog.getByRole('button', { name: /Chapter 2: Annotated Notes/i }).click();
      await expect(tocDialog).toBeHidden();
      await expect(page.locator('header').getByText(/Chapter 2: Annotated Notes/i)).toBeVisible();

      let ebook2Progress: EbookSummary['readingProgress'] = null;
      await expect
        .poll(
          async () => {
            const list = await listBookEbooks(page, bookId);
            const found = list.find((e) => e.id === ebook2.id);
            ebook2Progress = found?.readingProgress ?? null;
            return ebook2Progress?.fraction ?? 0;
          },
          { timeout: 15_000, intervals: [300] }
        )
        .toBeGreaterThan(0);
      expect(ebook2Progress?.chapterTitle ?? '').toContain('Chapter 2: Annotated Notes');

      // Reload page and confirm ebook 2 restores its position while ebook 1 retains its own
      await page.reload();
      await expect(page).toHaveURL(
        new RegExp(`/books/${encodeURIComponent(bookId)}/read/${encodeURIComponent(ebook2.id)}$`)
      );
      await expect(loadingOverlay).toBeHidden({ timeout: 20_000 });
      await expect(page.getByRole('button', { name: 'Return to Book' })).toHaveCount(0);
      await expect(page.locator('foliate-view')).toBeAttached();
      await expect(page.locator('header').getByText(/Chapter 2: Annotated Notes/i)).toBeVisible();

      const afterReload = await listBookEbooks(page, bookId);
      const reloadedEbook1 = afterReload.find((e) => e.id === ebook1.id);
      const reloadedEbook2 = afterReload.find((e) => e.id === ebook2.id);
      expect(reloadedEbook1?.readingProgress?.fraction ?? 0).toBeGreaterThan(0);
      expect(reloadedEbook1?.readingProgress?.chapterTitle ?? '').toContain(
        'Chapter 2: Standard Climax'
      );
      expect(reloadedEbook2?.readingProgress?.fraction ?? 0).toBeGreaterThan(0);
      expect(reloadedEbook2?.readingProgress?.chapterTitle ?? '').toContain(
        'Chapter 2: Annotated Notes'
      );
    } finally {
      for (const ebookId of uploadedEbookIds) {
        const delRes = await page.request.delete(
          `/api/books/${encodeURIComponent(bookId)}/ebooks/${encodeURIComponent(ebookId)}?deleteLibraryFile=true`,
          { headers: { Origin: appOrigin } }
        );
        if (!delRes.ok() && delRes.status() !== 404) {
          console.error(`Failed to clean up ebook ${ebookId}: HTTP ${delRes.status()}`);
        }
      }
      if (readerSettingsModified) {
        const restoreRes = await page.request.patch('/api/preferences', {
          headers: { Origin: appOrigin },
          data: { readerSettings: originalReaderSettings },
        });
        if (!restoreRes.ok()) {
          console.error(`Failed to restore readerSettings: HTTP ${restoreRes.status()}`);
        }
      }
    }
  });
});
