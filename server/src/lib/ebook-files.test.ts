import { describe, expect, it } from 'bun:test';
import { pickPrimaryEpubFile, sanitizeEbookFilename, validateEpubBuffer } from './ebook-files';

function makeMinimalValidEpubBytes(): Uint8Array {
  const header = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]);
  const body = Buffer.from('META-INF/container.xml dummy content for epub validation', 'utf8');
  return new Uint8Array(Buffer.concat([header, body]));
}

describe('ebook-files helpers', () => {
  it('validates valid EPUB ZIP headers containing META-INF/container.xml', () => {
    expect(validateEpubBuffer(makeMinimalValidEpubBytes())).toEqual({ ok: true });
  });

  it('rejects empty, non-ZIP, or non-EPUB ZIP buffers', () => {
    expect(validateEpubBuffer(new Uint8Array(10)).ok).toBe(false);
    expect(
      validateEpubBuffer(new TextEncoder().encode('not a zip file at all 1234567890')).ok
    ).toBe(false);
    const nonEpubZip = Buffer.concat([
      Buffer.from([0x50, 0x4b, 0x03, 0x04]),
      Buffer.from('some/other/file.txt padding padding padding', 'utf8'),
    ]);
    expect(validateEpubBuffer(new Uint8Array(nonEpubZip)).ok).toBe(false);
  });

  it('sanitizes filenames and preserves .epub extension', () => {
    expect(sanitizeEbookFilename('../../Dune: Messiah?.epub', 'Fallback')).toBe(
      'Dune Messiah.epub'
    );
    expect(sanitizeEbookFilename('', 'Project Hail Mary')).toBe('Project Hail Mary.epub');
  });

  it('picks the best matching EPUB file deterministically', () => {
    const picked = pickPrimaryEpubFile(
      ['/books/Author/Dune/extras.epub', '/books/Author/Dune/Dune.epub'],
      'Dune',
      'Dune'
    );
    expect(picked).toBe('/books/Author/Dune/Dune.epub');
  });
});
