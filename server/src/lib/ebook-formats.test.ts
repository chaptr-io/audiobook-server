import { describe, expect, test } from 'bun:test';
import { zipSync } from 'fflate';
import {
  detectEbookFormat,
  detectEbookFormatFromFilename,
  getEbookExtension,
  getEbookFormatPriority,
  getEbookMimeType,
  isEbookFilename,
  isEpubFormat,
  stripEbookExtension,
  validateEbookBuffer,
} from './ebook-formats';
import { pickPrimaryEpubFile, sanitizeEbookFilename } from './ebook-files';

function makeMinimalEpub(): Uint8Array {
  return zipSync({
    mimetype: new TextEncoder().encode('application/epub+zip'),
    'META-INF/container.xml': new TextEncoder().encode(
      '<?xml version="1.0"?><container><rootfiles><rootfile full-path="content.opf"/></rootfiles></container>'
    ),
  });
}

function makeMinimalCbz(): Uint8Array {
  // Minimal JPEG magic bytes
  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
  return zipSync({ '001.jpg': jpg });
}

function makeMinimalFb2Xml(): Uint8Array {
  return new TextEncoder().encode(
    '<?xml version="1.0" encoding="utf-8"?><FictionBook><description><title-info><book-title>Test</book-title></title-info></description></FictionBook>'
  );
}

function makeMinimalFb2Zip(): Uint8Array {
  return zipSync({ 'book.fb2': makeMinimalFb2Xml() });
}

function makeMinimalPdf(): Uint8Array {
  return new TextEncoder().encode('%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n');
}

function makeMinimalMobi(options: { encrypted?: boolean } = {}): Uint8Array {
  const buf = Buffer.alloc(128, 0);
  buf.write('Test_Book', 0, 'ascii');
  buf.write('BOOKMOBI', 60, 'ascii');
  buf.writeUInt16BE(1, 76); // numRecords = 1
  buf.writeUInt32BE(90, 78); // rec0 offset = 90
  // PalmDOC header at rec0 (offset 90): encryption type at +12
  buf.writeUInt16BE(options.encrypted ? 2 : 0, 90 + 12);
  return new Uint8Array(buf);
}

describe('ebook-formats helpers', () => {
  test('handles standard and compound .fb2.zip extensions', () => {
    expect(getEbookExtension('Dune.epub')).toBe('.epub');
    expect(getEbookExtension('Dune.PDF')).toBe('.pdf');
    expect(getEbookExtension('Dune.AZW3')).toBe('.azw3');
    expect(getEbookExtension('Dune.mobi')).toBe('.mobi');
    expect(getEbookExtension('Dune.azw')).toBe('.azw');
    expect(getEbookExtension('Dune.fb2')).toBe('.fb2');
    expect(getEbookExtension('Dune.fb2.zip')).toBe('.fb2.zip');
    expect(getEbookExtension('Dune.FB2.ZIP')).toBe('.fb2.zip');
    expect(getEbookExtension('Dune.fbz')).toBe('.fbz');
    expect(getEbookExtension('Dune.cbz')).toBe('.cbz');
    expect(getEbookExtension('archive.zip')).toBeNull();
    expect(getEbookExtension('audio.m4b')).toBeNull();

    expect(isEbookFilename('books/Dune.fb2.zip')).toBe(true);
    expect(isEbookFilename('books/random.zip')).toBe(false);
    expect(stripEbookExtension('books/Dune.fb2.zip')).toBe('Dune');
    expect(stripEbookExtension('books/Dune.pdf')).toBe('Dune');
  });

  test('detects format and MIME types accurately', () => {
    expect(detectEbookFormatFromFilename('a.epub')).toBe('epub');
    expect(detectEbookFormatFromFilename('a.azw3')).toBe('azw3');
    expect(detectEbookFormatFromFilename('a.azw')).toBe('mobi');
    expect(detectEbookFormatFromFilename('a.fb2.zip')).toBe('fb2');
    expect(detectEbookFormatFromFilename('a.cbz')).toBe('cbz');
    expect(detectEbookFormatFromFilename('a.pdf')).toBe('pdf');

    expect(getEbookMimeType('a.pdf')).toBe('application/pdf');
    expect(getEbookMimeType('a.cbz')).toBe('application/vnd.comicbook+zip');
    expect(getEbookMimeType('a.fb2')).toBe('application/x-fictionbook+xml');
    expect(getEbookMimeType('a.fb2.zip')).toBe('application/x-zip-compressed-fb2');
    expect(getEbookMimeType('a.azw3')).toBe('application/vnd.amazon.ebook');
    expect(getEbookMimeType('a.mobi')).toBe('application/x-mobipocket-ebook');

    expect(isEpubFormat({ filename: 'a.epub' })).toBe(true);
    expect(isEpubFormat({ filename: 'a.pdf' })).toBe(false);
    expect(detectEbookFormat({ mimeType: 'application/pdf' })).toBe('pdf');
  });

  test('sanitizeEbookFilename preserves actual ebook extension including .fb2.zip', () => {
    expect(sanitizeEbookFilename('My Book.pdf', 'fallback')).toBe('My Book.pdf');
    expect(sanitizeEbookFilename('My Book.fb2.zip', 'fallback')).toBe('My Book.fb2.zip');
    expect(sanitizeEbookFilename('My Book.azw3', 'fallback')).toBe('My Book.azw3');
    expect(sanitizeEbookFilename('My Book', 'fallback', '.cbz')).toBe('My Book.cbz');
  });

  test('pickPrimaryEpubFile ranks by format priority before alphabetical order', () => {
    expect(getEbookFormatPriority('a.epub')).toBeLessThan(getEbookFormatPriority('a.azw3'));
    expect(getEbookFormatPriority('a.azw3')).toBeLessThan(getEbookFormatPriority('a.pdf'));

    const picked = pickPrimaryEpubFile(
      ['/books/Dune/Dune.azw3', '/books/Dune/Dune.pdf', '/books/Dune/Dune.epub'],
      'Dune',
      'Dune'
    );
    expect(picked).toBe('/books/Dune/Dune.epub');

    const pickedNoEpub = pickPrimaryEpubFile(
      ['/books/Dune/Dune.pdf', '/books/Dune/Dune.azw3'],
      'Dune',
      'Dune'
    );
    expect(pickedNoEpub).toBe('/books/Dune/Dune.azw3');
  });
});

describe('validateEbookBuffer', () => {
  test('validates EPUB, PDF, AZW3/MOBI, FB2, FB2.ZIP, and CBZ buffers', () => {
    expect(validateEbookBuffer(makeMinimalEpub(), 'book.epub').ok).toBe(true);
    expect(validateEbookBuffer(makeMinimalPdf(), 'book.pdf').ok).toBe(true);
    expect(validateEbookBuffer(makeMinimalMobi(), 'book.azw3').ok).toBe(true);
    expect(validateEbookBuffer(makeMinimalMobi(), 'book.mobi').ok).toBe(true);
    expect(validateEbookBuffer(makeMinimalFb2Xml(), 'book.fb2').ok).toBe(true);
    expect(validateEbookBuffer(makeMinimalFb2Zip(), 'book.fb2.zip').ok).toBe(true);
    expect(validateEbookBuffer(makeMinimalCbz(), 'book.cbz').ok).toBe(true);
  });

  test('sniffs format when filename is omitted', () => {
    const pdfRes = validateEbookBuffer(makeMinimalPdf());
    expect(pdfRes.ok && pdfRes.format).toBe('pdf');
    const cbzRes = validateEbookBuffer(makeMinimalCbz());
    expect(cbzRes.ok && cbzRes.format).toBe('cbz');
    const fb2ZipRes = validateEbookBuffer(makeMinimalFb2Zip());
    expect(fb2ZipRes.ok && fb2ZipRes.format).toBe('fb2');
  });

  test('rejects DRM-protected Kindle files with a clear message', () => {
    const res = validateEbookBuffer(makeMinimalMobi({ encrypted: true }), 'drm.azw3');
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toMatch(/DRM/i);
    }
  });

  test('rejects mismatched or unsupported files', () => {
    expect(validateEbookBuffer(makeMinimalPdf(), 'book.epub').ok).toBe(false);
    expect(validateEbookBuffer(makeMinimalPdf(), 'book.kfx').ok).toBe(false);
    expect(
      validateEbookBuffer(new TextEncoder().encode('hello world not an ebook'), 'book.pdf').ok
    ).toBe(false);
    expect(
      validateEbookBuffer(zipSync({ 'readme.txt': new TextEncoder().encode('hi') }), 'book.cbz').ok
    ).toBe(false);
  });
});
