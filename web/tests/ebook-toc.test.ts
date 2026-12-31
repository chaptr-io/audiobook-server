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

  it('computes intra-section fractions from anchor text offsets when multiple TOC entries share a spine section', async () => {
    let createDocCalls = 0;
    const html = [
      '<html><head><style>.hidden { color: red; }</style></head><body>',
      '<div id="copy">',
      'a'.repeat(100),
      '</div>',
      '<h2 id="ch1">-1-</h2><p>',
      'b'.repeat(297),
      '</p>',
      '<a name="ch2"></a><p>',
      'c'.repeat(400),
      '</p>',
      '<h2 id="ch3">-3-</h2><p>',
      'd'.repeat(197),
      '</p>',
      '</body></html>',
    ].join('');

    const result = await buildEpubChapters({
      toc: [
        { label: 'Copyrights', href: 'OEBPS/book.xhtml#copy' },
        { label: '-1-', href: 'OEBPS/book.xhtml#ch1' },
        { label: '-2-', href: 'OEBPS/book.xhtml#ch2' },
        { label: '-3-', href: 'OEBPS/book.xhtml#ch3' },
      ],
      sections: [
        { id: 'OEBPS/cover.xhtml', size: 100, linear: 'no' },
        {
          id: 'OEBPS/book.xhtml',
          size: 500_000,
          createDocument: async () => {
            createDocCalls++;
            return parseHtml(html);
          },
        },
      ],
      resolveHref: (href) => {
        const [, hash] = href.split('#');
        return {
          index: 1,
          anchor: hash
            ? (doc) => doc.getElementById(hash) ?? doc.querySelector(`[name="${hash}"]`)
            : () => 0,
        };
      },
    });

    expect(result.synthesizedFromSpine).toBe(false);
    expect(createDocCalls).toBe(1);
    expect(result.chapters.map((c) => Math.round(c.startFraction * 100))).toEqual([0, 10, 40, 80]);
    expect(result.chapters.map((c) => Math.round(c.endFraction * 100))).toEqual([10, 40, 80, 100]);
  });

  it('falls back to even distribution across a shared spine section when document anchors cannot be resolved', async () => {
    const result = await buildEpubChapters({
      toc: [
        { label: 'Copyrights', href: 'book.xhtml#missing1' },
        { label: '-1-', href: 'book.xhtml#missing2' },
        { label: '-2-', href: 'book.xhtml#missing3' },
        { label: '-3-', href: 'book.xhtml#missing4' },
      ],
      sections: [{ id: 'book.xhtml', size: 400_000 }],
      resolveHref: () => ({ index: 0 }),
    });

    expect(result.synthesizedFromSpine).toBe(false);
    expect(result.chapters.map((c) => Math.round(c.startFraction * 100))).toEqual([0, 25, 50, 75]);
    expect(result.chapters.map((c) => Math.round(c.endFraction * 100))).toEqual([25, 50, 75, 100]);
  });

  it('interpolates missing anchors between resolved anchors in the same spine section', async () => {
    const html = [
      '<html><body>',
      '<div id="start">',
      'x'.repeat(200),
      '</div>',
      '<div id="mid">',
      'y'.repeat(600),
      '</div>',
      '<div id="end">',
      'z'.repeat(200),
      '</div>',
      '</body></html>',
    ].join('');

    const result = await buildEpubChapters({
      toc: [
        { label: 'Intro', href: 'book.xhtml#start' },
        { label: 'Chapter 1', href: 'book.xhtml#mid' },
        { label: 'Chapter 2', href: 'book.xhtml#broken' },
        { label: 'Epilogue', href: 'book.xhtml#end' },
      ],
      sections: [
        {
          id: 'book.xhtml',
          size: 100_000,
          createDocument: async () => parseHtml(html),
        },
      ],
      resolveHref: () => ({ index: 0 }),
    });

    expect(result.chapters.map((c) => Math.round(c.startFraction * 100))).toEqual([0, 20, 50, 80]);
    expect(result.chapters[2]!.href).toBe('');
    expect(result.chapters[2]!.spineIndex).toBeUndefined();
  });

  it('synthesizes TOC from spine when a multi-section EPUB has a broken TOC pointing all entries to dead anchors in section 0', async () => {
    const result = await buildEpubChapters({
      toc: [
        { label: 'Copyrights', href: 'part0000_split_000.html#dead0' },
        { label: '-1-', href: 'part0000_split_000.html#dead1' },
        { label: '-2-', href: 'part0000_split_000.html#dead2' },
        { label: 'Other Books', href: 'part0000_split_000.html#dead3' },
      ],
      sections: [
        {
          id: 'part0000_split_000.html',
          size: 100,
          createDocument: async () => parseHtml('<html><body><p>Copyrights</p></body></html>'),
        },
        {
          id: 'part0000_split_001.html',
          size: 300,
          createDocument: async () =>
            parseHtml('<html><body><p>-1-</p><p>Chapter one text.</p></body></html>'),
        },
        {
          id: 'part0000_split_002.html',
          size: 400,
          createDocument: async () =>
            parseHtml('<html><body><p>-2-</p><p>Chapter two text.</p></body></html>'),
        },
        {
          id: 'part0000_split_003.html',
          size: 200,
          createDocument: async () =>
            parseHtml('<html><body><p>Other Books</p><p>Series list.</p></body></html>'),
        },
      ],
      resolveHref: () => ({ index: 0, anchor: () => null }),
    });

    expect(result.synthesizedFromSpine).toBe(true);
    expect(result.chapters.map((c) => c.title)).toEqual([
      'Copyrights',
      '-1-',
      '-2-',
      'Other Books',
    ]);
    expect(result.chapters.map((c) => c.href)).toEqual([
      'part0000_split_000.html',
      'part0000_split_001.html',
      'part0000_split_002.html',
      'part0000_split_003.html',
    ]);
    expect(result.chapters.map((c) => Math.round(c.startFraction * 100))).toEqual([0, 10, 40, 80]);
  });

  it('synthesizes TOC from spine when all declared TOC hrefs fail to resolve on a multi-section EPUB', async () => {
    const result = await buildEpubChapters({
      toc: [
        { label: '-1-', href: 'missing_file_1.xhtml' },
        { label: '-2-', href: 'missing_file_2.xhtml' },
      ],
      sections: [
        {
          id: 'ch0.xhtml',
          size: 100,
          createDocument: async () => parseHtml('<html><body><p>Copyrights</p></body></html>'),
        },
        {
          id: 'ch1.xhtml',
          size: 450,
          createDocument: async () => parseHtml('<html><body><p>-1-</p></body></html>'),
        },
        {
          id: 'ch2.xhtml',
          size: 450,
          createDocument: async () => parseHtml('<html><body><p>-2-</p></body></html>'),
        },
      ],
      resolveHref: () => null,
    });

    expect(result.synthesizedFromSpine).toBe(true);
    expect(result.chapters.map((c) => c.title)).toEqual(['Copyrights', '-1-', '-2-']);
    expect(result.chapters.map((c) => Math.round(c.startFraction * 100))).toEqual([0, 10, 55]);
  });

  it('locates chapter headings by title and clears dead hrefs in a single-section EPUB with broken anchors', async () => {
    const html = [
      '<html><body>',
      '<p>Copyrights</p><p>',
      'a'.repeat(190),
      '</p>',
      '<p>-1-</p><p>',
      'b'.repeat(397),
      '</p>',
      '<p>-2-</p><p>',
      'c'.repeat(397),
      '</p>',
      '</body></html>',
    ].join('');

    const result = await buildEpubChapters({
      toc: [
        { label: 'Copyrights', href: 'book.xhtml#dead0' },
        { label: '-1-', href: 'book.xhtml#dead1' },
        { label: '-2-', href: 'book.xhtml#dead2' },
      ],
      sections: [
        {
          id: 'book.xhtml',
          size: 500_000,
          createDocument: async () => parseHtml(html),
        },
      ],
      resolveHref: () => ({ index: 0, anchor: () => null }),
    });

    expect(result.synthesizedFromSpine).toBe(true);
    expect(result.chapters.map((c) => Math.round(c.startFraction * 100))).toEqual([0, 20, 60]);
    expect(result.chapters[0]!.href).toBe('book.xhtml');
    expect(result.chapters[1]!.href).toBe('');
    expect(result.chapters[2]!.href).toBe('');
    expect(result.chapters[1]!.spineIndex).toBeUndefined();
    expect(result.chapters[2]!.spineIndex).toBeUndefined();
  });

  it('relocates TOC chapters across multiple split spine sections when all NCX entries point to split_000 without fragments', async () => {
    const split0 = [
      '<html><body>',
      '<p>SF Books by Author</p>',
      '<p>-1-</p><p>',
      'a'.repeat(400),
      '</p>',
      '<p>-2-</p><p>',
      'b'.repeat(580),
      '</p>',
      '</body></html>',
    ].join('');
    const split1 = [
      '<html><body>',
      '<p>-3-</p><p>',
      'c'.repeat(500),
      '</p>',
      '<p>-4-</p><p>',
      'd'.repeat(494),
      '</p>',
      '</body></html>',
    ].join('');

    const result = await buildEpubChapters({
      toc: [
        { label: 'Copyrights', href: 'text/part0000_split_000.html' },
        { label: '-1-', href: 'text/part0000_split_000.html' },
        { label: '-2-', href: 'text/part0000_split_000.html' },
        { label: '-3-', href: 'text/part0000_split_000.html' },
        { label: '-4-', href: 'text/part0000_split_000.html' },
        { label: 'Other Books', href: 'text/part0000_split_000.html' },
      ],
      sections: [
        {
          id: 'titlepage.xhtml',
          size: 500,
          createDocument: async () => parseHtml('<html><body><img src="cover.jpg"/></body></html>'),
        },
        {
          id: 'text/part0000_split_000.html',
          size: 250_000,
          createDocument: async () => parseHtml(split0),
        },
        {
          id: 'text/part0000_split_001.html',
          size: 250_000,
          createDocument: async () => parseHtml(split1),
        },
      ],
      resolveHref: () => ({ index: 1, anchor: () => 0 }),
    });

    expect(result.synthesizedFromSpine).toBe(true);
    expect(result.chapters.map((c) => c.title)).toEqual([
      'Copyrights',
      '-1-',
      '-2-',
      '-3-',
      '-4-',
      'Other Books',
    ]);
    expect(result.chapters.map((c) => Math.round(c.startFraction * 100))).toEqual([
      0, 1, 21, 50, 75, 88,
    ]);
    // Mid-section chapters clear the broken split_000 href so navigation uses fraction,
    // while a chapter at offset 0 of split_001 gets split_001's direct href.
    expect(result.chapters[1]!.href).toBe('');
    expect(result.chapters[2]!.href).toBe('');
    expect(result.chapters[3]!.href).toBe('text/part0000_split_001.html');
    expect(result.chapters[4]!.href).toBe('');
  });
});
