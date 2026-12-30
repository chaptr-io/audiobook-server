import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import {
  buildEpubChapters,
  extractChapterTitleFromDocument,
  flattenFoliateToc,
} from '../src/lib/ebook-toc';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

let dom: DomTestEnvironment;

beforeEach(() => {
  dom = setupDomEnvironment();
});

afterEach(() => {
  dom.cleanup();
});

function parseHtml(html: string): Document {
  const titleMatch = html.match(/<title>([\s\S]*?)<\/title>/i);
  const bodyMatch = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  const doc = document.implementation.createHTMLDocument(titleMatch?.[1] ?? '');
  doc.body.innerHTML = bodyMatch?.[1] ?? html;
  return doc;
}

describe('ebook-toc', () => {
  it('flattens nested TOC items and skips blank labels or missing hrefs', () => {
    const flat = flattenFoliateToc([
      {
        label: '  Part One  ',
        href: 'part1.xhtml',
        subitems: [
          { label: 'Chapter 1', href: 'ch1.xhtml' },
          { label: '   ', href: 'blank.xhtml' },
          { label: 'No Href' },
        ],
      },
      { label: 'Chapter 2', href: 'ch2.xhtml', subitems: null },
    ]);

    expect(flat).toEqual([
      { title: 'Part One', href: 'part1.xhtml' },
      { title: 'Chapter 1', href: 'ch1.xhtml' },
      { title: 'Chapter 2', href: 'ch2.xhtml' },
    ]);
  });

  it('preserves declared multi-entry TOC with resolved spineIndex and fractions', async () => {
    const result = await buildEpubChapters({
      toc: [
        { label: 'Prologue', href: 'OEBPS/ch0.xhtml' },
        { label: 'Chapter 1', href: 'OEBPS/ch1.xhtml' },
        { label: 'Chapter 2', href: 'OEBPS/ch2.xhtml' },
      ],
      sections: [
        { id: 'OEBPS/ch0.xhtml', size: 100 },
        { id: 'OEBPS/ch1.xhtml', size: 200 },
        { id: 'OEBPS/ch2.xhtml', size: 200 },
      ],
      resolveHref: (href) => {
        const map: Record<string, number> = {
          'OEBPS/ch0.xhtml': 0,
          'OEBPS/ch1.xhtml': 1,
          'OEBPS/ch2.xhtml': 2,
        };
        return href in map ? { index: map[href]! } : null;
      },
    });

    expect(result.synthesizedFromSpine).toBe(false);
    expect(result.chapters).toEqual([
      {
        index: 0,
        spineIndex: 0,
        title: 'Prologue',
        href: 'OEBPS/ch0.xhtml',
        startFraction: 0,
        endFraction: 0.2,
      },
      {
        index: 1,
        spineIndex: 1,
        title: 'Chapter 1',
        href: 'OEBPS/ch1.xhtml',
        startFraction: 0.2,
        endFraction: 0.6,
      },
      {
        index: 2,
        spineIndex: 2,
        title: 'Chapter 2',
        href: 'OEBPS/ch2.xhtml',
        startFraction: 0.6,
        endFraction: 1,
      },
    ]);
  });

  it('synthesizes TOC from spine sections when declared TOC is a 1-entry stub', async () => {
    const result = await buildEpubChapters({
      toc: [{ label: 'Start', href: 'titlepage.xhtml' }],
      sections: [
        {
          id: 'titlepage.xhtml',
          size: 50,
          createDocument: async () => parseHtml('<html><body><img src="cover.jpg"/></body></html>'),
        },
        {
          id: 'text/part0000_split_001.html',
          size: 100,
          createDocument: async () =>
            parseHtml(
              '<html><head><title>Unknown</title></head><body><p>ROGUE WORLD</p></body></html>'
            ),
        },
        {
          id: 'text/part0000_split_003.html',
          size: 250,
          createDocument: async () =>
            parseHtml(
              '<html><head><title>Unknown</title></head><body><p>“Great empires are not maintained by timidity.”</p><p>– Tacitus, 101 AD</p><p>-1-</p><p>First paragraph of the story.</p></body></html>'
            ),
        },
        {
          id: 'text/part0000_split_004.html',
          size: 200,
          createDocument: async () =>
            parseHtml(
              '<html><body><p>-2-</p><p>Later that day, I contacted the Sector Office.</p></body></html>'
            ),
        },
        {
          id: 'text/part0000_split_005.html',
          size: 200,
          createDocument: async () =>
            parseHtml('<html><body><h2>Chapter 3: Orbit</h2><p>Body text...</p></body></html>'),
        },
        {
          id: 'text/part0000_split_006.html',
          size: 200,
          createDocument: async () =>
            parseHtml(
              '<html><head><title>Unknown</title></head><body><p>This is a very long opening paragraph without any heading or short title line so it should fall back cleanly to Section 6.</p></body></html>'
            ),
        },
      ],
    });

    expect(result.synthesizedFromSpine).toBe(true);
    expect(
      result.chapters.map((c) => ({ title: c.title, href: c.href, spineIndex: c.spineIndex }))
    ).toEqual([
      { title: 'Cover', href: 'titlepage.xhtml', spineIndex: 0 },
      { title: 'ROGUE WORLD', href: 'text/part0000_split_001.html', spineIndex: 1 },
      { title: '-1-', href: 'text/part0000_split_003.html', spineIndex: 2 },
      { title: '-2-', href: 'text/part0000_split_004.html', spineIndex: 3 },
      { title: 'Chapter 3: Orbit', href: 'text/part0000_split_005.html', spineIndex: 4 },
      { title: 'Section 6', href: 'text/part0000_split_006.html', spineIndex: 5 },
    ]);
    expect(result.chapters[0]!.startFraction).toBe(0);
    expect(result.chapters[result.chapters.length - 1]!.endFraction).toBe(1);
  });

  it('extractChapterTitleFromDocument falls back cleanly on null doc', () => {
    expect(extractChapterTitleFromDocument(null, 'Section 4')).toBe('Section 4');
    expect(extractChapterTitleFromDocument(null, 'Section 1', 'OEBPS/cover.xhtml')).toBe('Cover');
  });
});
