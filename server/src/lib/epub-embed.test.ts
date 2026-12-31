import { afterEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { embedEpubMetadataBuffer, embedEpubMetadataFile } from './epub-embed';
import { extractEpubMetadataFromBuffer } from './epub-metadata';

const TINY_JPEG = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9,
]);
const TINY_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x00,
]);
const CHAPTER_XHTML =
  '<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Chapter 1</h1><p>Hello Steel World.</p></body></html>';

function makeTestEpub(options?: { withCover?: boolean }): Uint8Array {
  const manifestCover = options?.withCover
    ? '    <item id="cover-img" href="images/cover.jpg" media-type="image/jpeg" properties="cover-image"/>\n'
    : '';
  const metaCover = options?.withCover ? '    <meta name="cover" content="cover-img"/>\n' : '';
  const opf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="BookId">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="BookId">urn:uuid:12345678-1234-1234-1234-123456789abc</dc:identifier>
    <dc:title>Old Title</dc:title>
    <dc:creator>Old Author</dc:creator>
    <dc:language>en</dc:language>
${metaCover}  </metadata>
  <manifest>
    <item id="ch1" href="Text/ch1.xhtml" media-type="application/xhtml+xml"/>
${manifestCover}  </manifest>
  <spine>
    <itemref idref="ch1"/>
  </spine>
</package>`;

  const entries: Record<string, Uint8Array | [Uint8Array, { level: 0 | 6 }]> = {
    mimetype: [strToU8('application/epub+zip'), { level: 0 }],
    'META-INF/container.xml': strToU8(
      '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'
    ),
    'OEBPS/content.opf': strToU8(opf),
    'OEBPS/Text/ch1.xhtml': strToU8(CHAPTER_XHTML),
  };
  if (options?.withCover) {
    entries['OEBPS/images/cover.jpg'] = [TINY_JPEG, { level: 0 }];
  }
  return zipSync(entries);
}

describe('epub-embed', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('round-trips updated OPF metadata while preserving mimetype, unique-identifier, and chapter XHTML', () => {
    const orig = makeTestEpub({ withCover: false });
    const { bytes, coverEmbedded } = embedEpubMetadataBuffer(orig, {
      title: 'Steel World',
      subtitle: 'Undying Mercenaries, Book 1',
      authors: ['B. V. Larson'],
      description: 'Earth was invited to join the Galactics.',
      publisher: 'B. V. Larson Books',
      publishedYear: 2013,
      publishedDate: '2013-07-04',
      language: 'en',
      genres: ['Science Fiction', 'Military Sci-Fi'],
      tags: ['Space Opera'],
      isbn: '9781490935911',
      asin: 'B00DU76926',
      series: 'Undying Mercenaries',
      seriesIndex: '1',
    });

    expect(coverEmbedded).toBe(false);

    // Verify EPUB OCF ZIP spec: first entry must be uncompressed `mimetype`
    expect(bytes[0]).toBe(0x50); // P
    expect(bytes[1]).toBe(0x4b); // K
    expect(bytes[2]).toBe(0x03);
    expect(bytes[3]).toBe(0x04);
    const compressionMethod = bytes[8]! | (bytes[9]! << 8);
    expect(compressionMethod).toBe(0);
    const filenameLen = bytes[26]! | (bytes[27]! << 8);
    const firstFilename = new TextDecoder().decode(bytes.slice(30, 30 + filenameLen));
    expect(firstFilename).toBe('mimetype');

    // Verify chapter XHTML and unique-identifier are preserved verbatim
    const unzipped = unzipSync(bytes);
    expect(strFromU8(unzipped['OEBPS/Text/ch1.xhtml']!)).toBe(CHAPTER_XHTML);
    expect(strFromU8(unzipped['OEBPS/content.opf']!)).toContain(
      'urn:uuid:12345678-1234-1234-1234-123456789abc'
    );

    // Verify round-trip extraction matches every embedded field
    const parsed = extractEpubMetadataFromBuffer(bytes, { includeCover: true });
    expect(parsed).not.toBeNull();
    expect(parsed?.title).toBe('Steel World');
    expect(parsed?.subtitle).toBe('Undying Mercenaries, Book 1');
    expect(parsed?.authors).toEqual(['B. V. Larson']);
    expect(parsed?.description).toBe('Earth was invited to join the Galactics.');
    expect(parsed?.publisher).toBe('B. V. Larson Books');
    expect(parsed?.publishedYear).toBe(2013);
    expect(parsed?.publishedDate).toBe('2013-07-04');
    expect(parsed?.language).toBe('en');
    expect(parsed?.genres).toEqual(['Science Fiction', 'Military Sci-Fi', 'Space Opera']);
    expect(parsed?.isbn).toBe('9781490935911');
    expect(parsed?.asin).toBe('B00DU76926');
    expect(parsed?.series).toBe('Undying Mercenaries');
    expect(parsed?.seriesIndex).toBe('1');
  });

  it('inserts a new cover when the EPUB had none and replaces an existing cover cleanly', () => {
    // 1. Insert cover into coverless EPUB
    const noCover = makeTestEpub({ withCover: false });
    const inserted = embedEpubMetadataBuffer(noCover, {
      title: 'Steel World',
      authors: ['B. V. Larson'],
      cover: { bytes: TINY_PNG, mimeType: 'image/png' },
    });
    expect(inserted.coverEmbedded).toBe(true);
    const parsedInserted = extractEpubMetadataFromBuffer(inserted.bytes, { includeCover: true });
    expect(parsedInserted?.cover?.mimeType).toBe('image/png');
    expect(Array.from(parsedInserted?.cover?.bytes ?? [])).toEqual(Array.from(TINY_PNG));

    // 2. Replace existing JPEG cover with PNG bytes (updates media-type in manifest)
    const withCover = makeTestEpub({ withCover: true });
    const replaced = embedEpubMetadataBuffer(withCover, {
      title: 'Steel World',
      authors: ['B. V. Larson'],
      cover: { bytes: TINY_PNG, mimeType: 'image/png' },
    });
    expect(replaced.coverEmbedded).toBe(true);
    const parsedReplaced = extractEpubMetadataFromBuffer(replaced.bytes, { includeCover: true });
    expect(parsedReplaced?.cover?.mimeType).toBe('image/png');
    expect(Array.from(parsedReplaced?.cover?.bytes ?? [])).toEqual(Array.from(TINY_PNG));
  });

  it('atomically updates an .epub file on disk via embedEpubMetadataFile', () => {
    const dir = mkdtempSync(join(tmpdir(), 'epub-embed-test-'));
    tempDirs.push(dir);
    const epubPath = join(dir, 'steel-world.epub');
    writeFileSync(epubPath, makeTestEpub({ withCover: false }));

    const result = embedEpubMetadataFile(epubPath, {
      title: 'Steel World',
      authors: ['B. V. Larson'],
      isbn: '9781490935911',
      cover: { bytes: TINY_JPEG, mimeType: 'image/jpeg' },
    });
    expect(result.coverEmbedded).toBe(true);
    expect(result.sizeBytes).toBeGreaterThan(30);

    const parsed = extractEpubMetadataFromBuffer(readFileSync(epubPath), { includeCover: true });
    expect(parsed?.title).toBe('Steel World');
    expect(parsed?.isbn).toBe('9781490935911');
    expect(Array.from(parsed?.cover?.bytes ?? [])).toEqual(Array.from(TINY_JPEG));
  });
});
