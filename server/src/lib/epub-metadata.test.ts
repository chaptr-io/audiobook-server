import { describe, expect, test } from 'bun:test';
import { strToU8, zipSync } from 'fflate';
import { extractEpubMetadataFromBuffer, parseOpfMetadataXml } from './epub-metadata';

function buildTestEpub(options: {
  opfXml: string;
  opfPath?: string;
  extraFiles?: Record<string, Uint8Array>;
}): Uint8Array {
  const opfPath = options.opfPath ?? 'OEBPS/content.opf';
  const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="${opfPath}" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;

  const files: Record<string, Uint8Array> = {
    mimetype: strToU8('application/epub+zip'),
    'META-INF/container.xml': strToU8(containerXml),
    [opfPath]: strToU8(options.opfXml),
    ...options.extraFiles,
  };

  return zipSync(files, { level: 0 });
}

describe('epub-metadata', () => {
  test('extracts EPUB3 metadata, collections, ISBN-13, and cover-image bytes', () => {
    const fakeJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
    const opfXml = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title id="t1">The Way of Kings</dc:title>
    <meta refines="#t1" property="title-type">main</meta>
    <dc:title id="t2">Book One of the Stormlight Archive</dc:title>
    <meta refines="#t2" property="title-type">subtitle</meta>
    <dc:creator id="c1">Brandon Sanderson</dc:creator>
    <meta refines="#c1" property="role">aut</meta>
    <dc:creator id="c2">Michael Whelan</dc:creator>
    <meta refines="#c2" property="role">ill</meta>
    <dc:publisher>Tor Books</dc:publisher>
    <dc:date>2010-08-31</dc:date>
    <dc:language>en</dc:language>
    <dc:description>&lt;p&gt;Roshar is a world of stone and storms.&lt;/p&gt;</dc:description>
    <dc:subject>Fantasy</dc:subject>
    <dc:subject>Epic Fantasy</dc:subject>
    <dc:identifier>urn:isbn:978-0-7653-2635-5</dc:identifier>
    <dc:identifier>0765326353</dc:identifier>
    <meta property="belongs-to-collection" id="col1">The Stormlight Archive</meta>
    <meta refines="#col1" property="collection-type">series</meta>
    <meta refines="#col1" property="group-position">1.0</meta>
  </metadata>
  <manifest>
    <item id="cover-img" href="images/cover.jpg" media-type="image/jpeg" properties="cover-image"/>
    <item id="ch1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
</package>`;

    const epub = buildTestEpub({
      opfXml,
      extraFiles: {
        'OEBPS/images/cover.jpg': fakeJpeg,
        'OEBPS/text/ch1.xhtml': strToU8('<html><body>Chapter 1</body></html>'),
      },
    });

    const meta = extractEpubMetadataFromBuffer(epub, { includeCover: true });
    expect(meta).not.toBeNull();
    expect(meta?.title).toBe('The Way of Kings');
    expect(meta?.subtitle).toBe('Book One of the Stormlight Archive');
    expect(meta?.authors).toEqual(['Brandon Sanderson']);
    expect(meta?.publisher).toBe('Tor Books');
    expect(meta?.publishedYear).toBe(2010);
    expect(meta?.publishedDate).toBe('2010-08-31');
    expect(meta?.language).toBe('en');
    expect(meta?.description).toBe('Roshar is a world of stone and storms.');
    expect(meta?.genres).toEqual(['Fantasy', 'Epic Fantasy']);
    expect(meta?.isbn).toBe('9780765326355');
    expect(meta?.series).toBe('The Stormlight Archive');
    expect(meta?.seriesIndex).toBe('1');
    expect(meta?.cover?.mimeType).toBe('image/jpeg');
    expect(Array.from(meta?.cover?.bytes ?? [])).toEqual(Array.from(fakeJpeg));
    expect(meta?.rawTags?.['dc:title']).toBe(
      'The Way of Kings, Book One of the Stormlight Archive'
    );
    expect(meta?.rawTags?.['dc:subject']).toBe('Fantasy, Epic Fantasy');
    expect(meta?.rawTags?.['meta:belongs-to-collection']).toBe('The Stormlight Archive');
    expect(meta?.rawTags?.['meta:group-position (#col1)']).toBe('1.0');
  });

  test('extracts EPUB2 Calibre series, ASIN, and meta cover', () => {
    const fakePng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const opfXml = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf">
    <dc:title>Dune</dc:title>
    <dc:creator opf:role="aut">Frank Herbert</dc:creator>
    <dc:identifier opf:scheme="MOBI-ASIN">B00B7NPRY8</dc:identifier>
    <dc:date opf:event="publication">1965</dc:date>
    <meta name="calibre:series" content="Dune Chronicles"/>
    <meta name="calibre:series_index" content="1.5"/>
    <meta name="cover" content="img-cover"/>
  </metadata>
  <manifest>
    <item id="img-cover" href="cover.png" media-type="image/png"/>
  </manifest>
</package>`;

    const epub = buildTestEpub({
      opfXml,
      opfPath: 'content.opf',
      extraFiles: { 'cover.png': fakePng },
    });

    const meta = extractEpubMetadataFromBuffer(epub, { includeCover: true });
    expect(meta?.title).toBe('Dune');
    expect(meta?.authors).toEqual(['Frank Herbert']);
    expect(meta?.asin).toBe('B00B7NPRY8');
    expect(meta?.publishedYear).toBe(1965);
    expect(meta?.series).toBe('Dune Chronicles');
    expect(meta?.seriesIndex).toBe('1.5');
    expect(meta?.cover?.mimeType).toBe('image/png');
    expect(Array.from(meta?.cover?.bytes ?? [])).toEqual(Array.from(fakePng));
    expect(meta?.rawTags?.['dc:creator[aut]']).toBe('Frank Herbert');
    expect(meta?.rawTags?.['dc:identifier[MOBI-ASIN]']).toBe('B00B7NPRY8');
    expect(meta?.rawTags?.['dc:date[publication]']).toBe('1965');
    expect(meta?.rawTags?.['meta:calibre:series']).toBe('Dune Chronicles');
    expect(meta?.rawTags?.['meta:calibre:series_index']).toBe('1.5');
  });

  test('returns null on invalid or non-EPUB buffers', () => {
    expect(extractEpubMetadataFromBuffer(new Uint8Array([1, 2, 3]))).toBeNull();
    expect(extractEpubMetadataFromBuffer(strToU8('not a zip file at all'))).toBeNull();
  });

  test('parseOpfMetadataXml handles minimal OPF without cover', () => {
    const parsed = parseOpfMetadataXml(
      `<package><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Solo</dc:title></metadata></package>`,
      'content.opf'
    );
    expect(parsed.title).toBe('Solo');
    expect(parsed.authors).toEqual([]);
    expect(parsed.coverZipPath).toBeNull();
  });
});
