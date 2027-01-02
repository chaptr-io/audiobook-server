import { describe, expect, test } from 'bun:test';
import { parseXmlAttributes, resolveOpfRelativePath, resolveZipEntry } from './epub-xml';

describe('epub-xml', () => {
  test('parseXmlAttributes handles double/single quotes, namespaces, lowercasing, and entities without double-decoding', () => {
    const attrs = parseXmlAttributes(
      `<item ID="ch1" opf:Role='aut' full-path="OEBPS/content.opf" title="Tom &amp; Jerry &amp;lt;1&amp;gt;"/>`
    );
    expect(attrs).toEqual({
      id: 'ch1',
      'opf:role': 'aut',
      'full-path': 'OEBPS/content.opf',
      title: 'Tom & Jerry &lt;1&gt;',
    });
  });

  test('resolveOpfRelativePath resolves relative paths, strips fragments/queries, and removes leading slashes', () => {
    expect(resolveOpfRelativePath('OEBPS', 'Text/ch1.xhtml#sec-2?foo=bar')).toBe(
      'OEBPS/Text/ch1.xhtml'
    );
    expect(resolveOpfRelativePath('OEBPS/pkg', '../Images/cover.jpg')).toBe(
      'OEBPS/Images/cover.jpg'
    );
    expect(resolveOpfRelativePath('', '/content.opf#top')).toBe('content.opf');
    expect(resolveOpfRelativePath('', 'chapter1.xhtml?v=1')).toBe('chapter1.xhtml');
  });

  test('resolveZipEntry matches exact, stripped-slash, percent-decoded, and case-insensitive keys', () => {
    const exact = new Uint8Array([1]);
    const encoded = new Uint8Array([2]);
    const mixedCase = new Uint8Array([3]);
    const files: Record<string, Uint8Array> = {
      'META-INF/container.xml': exact,
      'OEBPS/My Chapter.xhtml': encoded,
      'OEBPS/Images/Cover.JPG': mixedCase,
    };

    expect(resolveZipEntry(files, 'META-INF/container.xml')).toBe(exact);
    expect(resolveZipEntry(files, '/META-INF/container.xml')).toBe(exact);
    expect(resolveZipEntry(files, 'OEBPS/My%20Chapter.xhtml')).toBe(encoded);
    expect(resolveZipEntry(files, 'oebps/images/cover.jpg')).toBe(mixedCase);
    expect(resolveZipEntry(files, 'OEBPS/bad%ZZname.xhtml')).toBeNull();
    expect(resolveZipEntry(files, 'missing.xml')).toBeNull();
  });
});
