import { describe, expect, test } from 'bun:test';
import { zipSync } from 'fflate';
import { extractEbookMetadataFromBuffer } from './ebook-metadata';

const TINY_JPEG = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
]);

describe('extractEbookMetadataFromBuffer', () => {
  test('extracts FB2 and FB2.ZIP metadata and base64 cover', () => {
    const coverB64 = Buffer.from(TINY_JPEG).toString('base64');
    const xml = `<?xml version="1.0" encoding="utf-8"?>
<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink">
  <description>
    <title-info>
      <genre>sf_space</genre>
      <author><first-name>Frank</first-name><last-name>Herbert</last-name></author>
      <book-title>Dune</book-title>
      <annotation><p>Desert planet Arrakis.</p></annotation>
      <date value="1965-08-01">1965</date>
      <coverpage><image l:href="#cover.jpg"/></coverpage>
      <lang>en</lang>
      <sequence name="Dune Chronicles" number="1"/>
    </title-info>
    <publish-info>
      <publisher>Chilton Books</publisher>
      <isbn>978-0441172719</isbn>
    </publish-info>
  </description>
  <binary id="cover.jpg" content-type="image/jpeg">${coverB64}</binary>
</FictionBook>`;

    const fb2Bytes = new TextEncoder().encode(xml);
    const meta = extractEbookMetadataFromBuffer(fb2Bytes, 'Dune.fb2', { includeCover: true });
    expect(meta?.title).toBe('Dune');
    expect(meta?.authors).toEqual(['Frank Herbert']);
    expect(meta?.series).toBe('Dune Chronicles');
    expect(meta?.seriesIndex).toBe('1');
    expect(meta?.publisher).toBe('Chilton Books');
    expect(meta?.isbn).toBe('9780441172719');
    expect(meta?.publishedYear).toBe(1965);
    expect(meta?.cover?.mimeType).toBe('image/jpeg');
    expect(meta?.cover?.bytes.byteLength).toBe(TINY_JPEG.byteLength);

    const zipped = zipSync({ 'dune.fb2': fb2Bytes });
    const zipMeta = extractEbookMetadataFromBuffer(zipped, 'Dune.fb2.zip', { includeCover: true });
    expect(zipMeta?.title).toBe('Dune');
    expect(zipMeta?.cover?.mimeType).toBe('image/jpeg');
  });

  test('extracts CBZ ComicInfo.xml and first image cover', () => {
    const comicInfo = `<?xml version="1.0"?>
<ComicInfo>
  <Title>Sandman Vol. 1</Title>
  <Series>The Sandman</Series>
  <Number>1</Number>
  <Writer>Neil Gaiman</Writer>
  <Publisher>Vertigo</Publisher>
  <Year>1989</Year>
  <Genre>Fantasy, Horror</Genre>
  <Summary>Preludes &amp; Nocturnes</Summary>
</ComicInfo>`;
    const cbz = zipSync({
      'ComicInfo.xml': new TextEncoder().encode(comicInfo),
      '002.jpg': TINY_JPEG,
      '001.jpg': TINY_JPEG,
    });

    const meta = extractEbookMetadataFromBuffer(cbz, 'sandman.cbz', { includeCover: true });
    expect(meta?.title).toBe('Sandman Vol. 1');
    expect(meta?.series).toBe('The Sandman');
    expect(meta?.seriesIndex).toBe('1');
    expect(meta?.authors).toEqual(['Neil Gaiman']);
    expect(meta?.publisher).toBe('Vertigo');
    expect(meta?.publishedYear).toBe(1989);
    expect(meta?.genres).toEqual(['Fantasy', 'Horror']);
    expect(meta?.description).toBe('Preludes & Nocturnes');
    expect(meta?.coverHref).toBe('001.jpg');
    expect(meta?.cover?.mimeType).toBe('image/jpeg');
  });

  test('extracts PDF Info dictionary metadata', () => {
    const pdf = new TextEncoder().encode(
      '%PDF-1.7\n1 0 obj\n<< /Title (Designing Data-Intensive Applications) /Author (Martin Kleppmann) /Subject (Distributed systems) /CreationDate (D:20170316000000Z) >>\nendobj\n%%EOF\n'
    );
    const meta = extractEbookMetadataFromBuffer(pdf, 'ddia.pdf');
    expect(meta?.title).toBe('Designing Data-Intensive Applications');
    expect(meta?.authors).toEqual(['Martin Kleppmann']);
    expect(meta?.description).toBe('Distributed systems');
    expect(meta?.publishedYear).toBe(2017);
  });

  test('extracts MOBI/AZW3 PalmDB + EXTH metadata and cover record', () => {
    // Build minimal PalmDB with 2 records: rec0 (PalmDOC + MOBI + EXTH) and rec1 (JPEG cover)
    const authorVal = Buffer.from('Andy Weir', 'utf8');
    const titleVal = Buffer.from('Project Hail Mary', 'utf8');
    const coverOffsetVal = Buffer.alloc(4);
    coverOffsetVal.writeUInt32BE(0, 0);

    const makeExthRec = (type: number, val: Buffer) => {
      const r = Buffer.alloc(8 + val.length);
      r.writeUInt32BE(type, 0);
      r.writeUInt32BE(8 + val.length, 4);
      val.copy(r, 8);
      return r;
    };

    const exthBody = Buffer.concat([
      makeExthRec(100, authorVal),
      makeExthRec(503, titleVal),
      makeExthRec(201, coverOffsetVal),
    ]);
    const exth = Buffer.alloc(12 + exthBody.length);
    exth.write('EXTH', 0, 'ascii');
    exth.writeUInt32BE(exth.length, 4);
    exth.writeUInt32BE(3, 8);
    exthBody.copy(exth, 12);

    const mobiHeaderLen = 232;
    const rec0 = Buffer.alloc(16 + mobiHeaderLen + exth.length, 0);
    rec0.write('MOBI', 16, 'ascii');
    rec0.writeUInt32BE(mobiHeaderLen, 20);
    rec0.writeUInt32BE(65001, 28); // UTF-8
    rec0.writeUInt32BE(1, 108); // firstImageIndex = record 1
    rec0.writeUInt32BE(0x40, 128); // exthFlags = has EXTH
    exth.copy(rec0, 16 + mobiHeaderLen);

    const rec1 = Buffer.from(TINY_JPEG);
    const headerLen = 78 + 2 * 8;
    const rec0Offset = headerLen;
    const rec1Offset = rec0Offset + rec0.length;

    const pdb = Buffer.alloc(headerLen, 0);
    pdb.write('Project_Hail_Mary', 0, 'ascii');
    pdb.write('BOOKMOBI', 60, 'ascii');
    pdb.writeUInt16BE(2, 76);
    pdb.writeUInt32BE(rec0Offset, 78);
    pdb.writeUInt32BE(rec1Offset, 86);

    const full = new Uint8Array(Buffer.concat([pdb, rec0, rec1]));
    const meta = extractEbookMetadataFromBuffer(full, 'phm.azw3', { includeCover: true });
    expect(meta?.title).toBe('Project Hail Mary');
    expect(meta?.authors).toEqual(['Andy Weir']);
    expect(meta?.cover?.mimeType).toBe('image/jpeg');
  });
});
