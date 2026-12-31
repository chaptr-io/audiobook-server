import { describe, expect, test } from 'bun:test';
import {
  detectEbookFormat,
  getEbookExtension,
  getEbookFormatLabel,
  getEbookMimeType,
  isEbookFilename,
  isEpubEbook,
  isFixedLayoutFormat,
  isPdfEbook,
  normalizeFilenameForFoliate,
} from '../src/lib/ebook-formats';
import { parsePdfPageFromCfi } from '../src/components/reader/PdfReaderView';

describe('web ebook-formats helpers', () => {
  test('recognizes all supported extensions including compound .fb2.zip', () => {
    expect(getEbookExtension('Dune.epub')).toBe('.epub');
    expect(getEbookExtension('Dune.PDF')).toBe('.pdf');
    expect(getEbookExtension('Dune.azw3')).toBe('.azw3');
    expect(getEbookExtension('Dune.mobi')).toBe('.mobi');
    expect(getEbookExtension('Dune.azw')).toBe('.azw');
    expect(getEbookExtension('Dune.fb2')).toBe('.fb2');
    expect(getEbookExtension('Dune.FB2.ZIP')).toBe('.fb2.zip');
    expect(getEbookExtension('Dune.fbz')).toBe('.fbz');
    expect(getEbookExtension('Dune.cbz')).toBe('.cbz');
    expect(getEbookExtension('archive.zip')).toBeNull();

    expect(isEbookFilename('folder/Dune.fb2.zip')).toBe(true);
    expect(isEbookFilename('folder/book.m4b')).toBe(false);
  });

  test('detects formats, labels, MIME types, and layout flags', () => {
    expect(detectEbookFormat({ filename: 'book.pdf' })).toBe('pdf');
    expect(getEbookFormatLabel({ filename: 'book.azw3' })).toBe('AZW3');
    expect(getEbookMimeType({ filename: 'book.fb2.zip' })).toBe('application/x-zip-compressed-fb2');
    expect(getEbookMimeType({ filename: 'book.pdf' })).toBe('application/pdf');

    expect(isPdfEbook({ filename: 'book.pdf' })).toBe(true);
    expect(isPdfEbook({ filename: 'book.epub' })).toBe(false);
    expect(isEpubEbook({ filename: 'book.epub' })).toBe(true);
    expect(isEpubEbook({ filename: 'book.pdf' })).toBe(false);
    expect(isEpubEbook(null)).toBe(false);

    expect(isFixedLayoutFormat({ filename: 'book.cbz' })).toBe(true);
    expect(isFixedLayoutFormat({ filename: 'book.pdf' })).toBe(true);
    expect(isFixedLayoutFormat({ filename: 'book.azw3' })).toBe(false);
  });

  test('normalizes uppercase extensions for foliate-js case-sensitive checks', () => {
    expect(normalizeFilenameForFoliate('Comic.CBZ')).toBe('Comic.cbz');
    expect(normalizeFilenameForFoliate('Solaris.FB2.ZIP')).toBe('Solaris.fb2.zip');
    expect(normalizeFilenameForFoliate('Dune.EPUB')).toBe('Dune.epub');
  });

  test('parses pdf:page=N CFI locators safely', () => {
    expect(parsePdfPageFromCfi('pdf:page=12')).toBe(12);
    expect(parsePdfPageFromCfi('pdf:page=1')).toBe(1);
    expect(parsePdfPageFromCfi('pdf:page=0')).toBeNull();
    expect(parsePdfPageFromCfi('epubcfi(/6/2)')).toBeNull();
    expect(parsePdfPageFromCfi(null)).toBeNull();
  });
});
