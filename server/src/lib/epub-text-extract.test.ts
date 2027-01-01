import { describe, expect, it } from 'bun:test';
import { strToU8, zipSync } from 'fflate';
import { extractEpubSentences } from './epub-text-extract';

function createSyntheticEpub(): Uint8Array {
  return zipSync({
    'META-INF/container.xml': strToU8(`<?xml version="1.0"?>
      <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
        <rootfiles>
          <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
        </rootfiles>
      </container>`),
    'OEBPS/content.opf': strToU8(`<?xml version="1.0"?>
      <package xmlns="http://www.idpf.org/2007/opf" version="3.0">
        <manifest>
          <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
          <item id="ch2" href="ch2.xhtml" media-type="application/xhtml+xml"/>
        </manifest>
        <spine>
          <itemref idref="ch1"/>
          <itemref idref="ch2"/>
        </spine>
      </package>`),
    'OEBPS/ch1.xhtml': strToU8(`<?xml version="1.0"?>
      <html xmlns="http://www.w3.org/1999/xhtml">
        <head><style>body { color: red; }</style></head>
        <body>
          <p>We all live on balls of dirt. Rocky planets orbit stable stars.</p>
        </body>
      </html>`),
    'OEBPS/ch2.xhtml': strToU8(`<?xml version="1.0"?>
      <html xmlns="http://www.w3.org/1999/xhtml">
        <body><p>Chapter Two begins &ldquo;here&rdquo;.</p></body>
      </html>`),
  });
}

describe('epub-text-extract', () => {
  it('extracts linear spine sentences with accurate offsets and entity decoding', async () => {
    const extracted = await extractEpubSentences(createSyntheticEpub());
    expect(extracted.spineCount).toBe(2);
    expect(extracted.sentences.length).toBe(3);
    expect(extracted.sentences[0]).toMatchObject({
      spineIndex: 0,
      href: 'ch1.xhtml',
      text: 'We all live on balls of dirt.',
      charStart: 0,
    });
    expect(extracted.sentences[1]).toMatchObject({
      spineIndex: 0,
      href: 'ch1.xhtml',
      text: 'Rocky planets orbit stable stars.',
    });
    expect(extracted.sentences[2]).toMatchObject({
      spineIndex: 1,
      href: 'ch2.xhtml',
      text: 'Chapter Two begins “here”.',
    });
  });
});
