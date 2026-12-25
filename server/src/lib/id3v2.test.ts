import { describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  readId3v2CoverBytesAsync,
  readId3v2MetadataAsync,
  readId3v2MultiValueTagsAsync,
} from './id3v2';

function encodeSynchsafe32(n: number): Uint8Array {
  return new Uint8Array([(n >> 21) & 0x7f, (n >> 14) & 0x7f, (n >> 7) & 0x7f, n & 0x7f]);
}

function encodeUint32BE(n: number): Uint8Array {
  const buf = new Uint8Array(4);
  new DataView(buf.buffer).setUint32(0, n >>> 0, false);
  return buf;
}

function buildId3File(
  major: 3 | 4,
  flags: number,
  frames: Uint8Array[],
  opts: { declareSize?: Uint8Array } = {}
): Uint8Array {
  const body = new Uint8Array(Buffer.concat(frames));
  const sizeBytes = opts.declareSize ?? encodeSynchsafe32(body.byteLength);
  return new Uint8Array(
    Buffer.concat([new Uint8Array([0x49, 0x44, 0x33, major, 0, flags]), sizeBytes, body])
  );
}

function buildFrame(
  major: 3 | 4,
  id: string,
  payload: Uint8Array,
  opts: { flagByte1?: number; rawSize?: boolean } = {}
): Uint8Array {
  const sizeBytes =
    major === 4 && !opts.rawSize
      ? encodeSynchsafe32(payload.byteLength)
      : encodeUint32BE(payload.byteLength);
  return new Uint8Array(
    Buffer.concat([
      Buffer.from(id, 'latin1'),
      sizeBytes,
      new Uint8Array([0, opts.flagByte1 ?? 0]),
      payload,
    ])
  );
}

function withTempFile(bytes: Uint8Array, fn: (path: string) => void | Promise<void>) {
  const dir = mkdtempSync(join(tmpdir(), 'id3v2-test-'));
  const filePath = join(dir, 'sample.mp3');
  writeFileSync(filePath, bytes);
  return Promise.resolve(fn(filePath)).finally(() => {
    rmSync(dir, { recursive: true, force: true });
  });
}

function applyUnsync(bytes: Uint8Array): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i]!;
    out.push(b);
    if (
      b === 0xff &&
      i + 1 < bytes.length &&
      (bytes[i + 1] === 0x00 || (bytes[i + 1]! & 0xe0) === 0xe0)
    ) {
      out.push(0x00);
    }
  }
  return new Uint8Array(out);
}

describe('id3v2 parser hardening', () => {
  it('rejects tiny MP3 claiming 32 MB synchsafe tag without allocating tag buffer', async () => {
    // 20-byte file declaring tagSize = 0x0F7F7F7F (32 MB - 1)
    const header = new Uint8Array([
      0x49, 0x44, 0x33, 0x04, 0x00, 0x00, 0x0f, 0x7f, 0x7f, 0x7f, 0x00, 0x00, 0x00, 0x00, 0x00,
      0x00, 0x00, 0x00, 0x00, 0x00,
    ]);
    await withTempFile(header, async (path) => {
      expect(await readId3v2MetadataAsync(path)).toBeNull();
      expect(await readId3v2MultiValueTagsAsync(path)).toEqual([]);
      expect(await readId3v2CoverBytesAsync(path)).toEqual({ status: 'fallback' });
    });
  });

  it('validates synchsafe header size bytes and skips 0-byte frames without suppressing APIC/TIT2', async () => {
    // MSB set in header size byte -> invalid -> fallback
    const badHeader = buildId3File(4, 0, [buildFrame(4, 'TIT2', new Uint8Array([0x03, 0x41]))], {
      declareSize: new Uint8Array([0x00, 0x00, 0x80, 0x0c]),
    });
    await withTempFile(badHeader, async (path) => {
      expect(await readId3v2MetadataAsync(path)).toBeNull();
      expect(await readId3v2CoverBytesAsync(path)).toEqual({ status: 'fallback' });
    });

    // 0-byte TIT3 followed by valid TIT2 and APIC
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const apicPayload = new Uint8Array(
      Buffer.concat([
        new Uint8Array([0x00]),
        Buffer.from('image/jpeg', 'latin1'),
        new Uint8Array([0x00, 0x03, 0x00]),
        jpeg,
      ])
    );
    const withZeroFrame = buildId3File(4, 0, [
      buildFrame(4, 'TIT3', new Uint8Array(0)),
      buildFrame(
        4,
        'TIT2',
        new Uint8Array(Buffer.concat([new Uint8Array([3]), Buffer.from('Hello')]))
      ),
      buildFrame(4, 'APIC', apicPayload),
    ]);
    await withTempFile(withZeroFrame, async (path) => {
      const parsed = await readId3v2MetadataAsync(path);
      expect(parsed?.rawTags.title).toBe('Hello');
      expect(parsed?.hasEmbeddedCover).toBe(true);
      expect(parsed?.coverBytes).toEqual(jpeg);
    });
  });

  it('marks truncated/corrupt frames as hasUnsupportedFrame so cover extraction falls back to ffmpeg', async () => {
    const validTit2 = buildFrame(
      4,
      'TIT2',
      new Uint8Array(Buffer.concat([new Uint8Array([3]), Buffer.from('Book')]))
    );
    const truncated = new Uint8Array(
      Buffer.concat([
        Buffer.from('APIC', 'latin1'),
        encodeSynchsafe32(500),
        new Uint8Array([0, 0, 1, 2]),
      ])
    );
    const bytes = buildId3File(4, 0, [validTit2, truncated]);
    await withTempFile(bytes, async (path) => {
      const parsed = await readId3v2MetadataAsync(path);
      expect(parsed?.hasUnsupportedFrame).toBe(true);
      expect(await readId3v2CoverBytesAsync(path)).toEqual({ status: 'fallback' });
    });
  });

  it('avoids double-unsyncing ID3v2.4 CHAP sub-frames, clamps invalid endMs, and sorts chapters', async () => {
    // UTF-16LE "ÿ Chapter" contains 0xFF 0x00 which unsync encodes to 0xFF 0x00 0x00
    const titleStr = 'ÿ Chapter';
    const utf16LeTitle = Buffer.from(titleStr, 'utf16le');
    const tit2Payload = new Uint8Array(
      Buffer.concat([new Uint8Array([1, 0xff, 0xfe]), utf16LeTitle])
    );
    const subTit2 = buildFrame(4, 'TIT2', tit2Payload);

    const buildChap = (id: string, startMs: number, endMs: number, sub?: Uint8Array) =>
      buildFrame(
        4,
        'CHAP',
        new Uint8Array(
          Buffer.concat([
            Buffer.from(id, 'latin1'),
            new Uint8Array([0]),
            encodeUint32BE(startMs),
            encodeUint32BE(endMs),
            encodeUint32BE(0xffffffff),
            encodeUint32BE(0xffffffff),
            ...(sub ? [sub] : []),
          ])
        ),
        { flagByte1: 0x02 }
      );

    // Build chap2 first (unsorted) with inverted endMs, then chap1 with unsynced UTF-16LE "ÿ Chapter"
    const chap1Raw = new Uint8Array(
      Buffer.concat([
        Buffer.from('ch1', 'latin1'),
        new Uint8Array([0]),
        encodeUint32BE(0),
        encodeUint32BE(5000),
        encodeUint32BE(0xffffffff),
        encodeUint32BE(0xffffffff),
        subTit2,
      ])
    );
    const chap1Unsynced = buildFrame(4, 'CHAP', applyUnsync(chap1Raw), { flagByte1: 0x02 });
    const chap2Inverted = buildChap('ch2', 10000, 5000);

    const file = buildId3File(4, 0, [chap2Inverted, chap1Unsynced]);
    await withTempFile(file, async (path) => {
      const parsed = await readId3v2MetadataAsync(path);
      expect(parsed?.chapters).toEqual([
        { index: 0, title: 'ÿ Chapter', startSec: 0, endSec: 5 },
        { index: 1, title: 'Chapter 1', startSec: 10, endSec: 10 },
      ]);
    });
  });

  it('recovers multi-value TXXX tags after a non-synchsafe iTunes v2.4 APIC containing 0x00 at syncSize offset', async () => {
    // 200,000 = 0x00030D40 (all bytes < 0x80!). Synchsafe interpretation yields 50,880.
    const apicLen = 200_000;
    const apicPayload = new Uint8Array(apicLen);
    apicPayload.fill(0xaa);
    apicPayload.set([0x00], 0);
    apicPayload.set(Buffer.from('image/jpeg', 'latin1'), 1);
    apicPayload[11] = 0x00;
    apicPayload[12] = 0x03; // front cover
    apicPayload[13] = 0x00; // empty desc
    apicPayload.set([0xff, 0xd8, 0xff, 0xe0], 14);
    // Place a decoy 0x00 byte right at syncSize offset (50880) so naive weak boundary fails
    apicPayload[50_880] = 0x00;
    apicPayload[50_881] = 0x55; // non-zero next byte

    const tagsPayload = new Uint8Array(
      Buffer.concat([new Uint8Array([3]), Buffer.from('TAGS\0Sci-Fi\0LitRPG', 'utf8')])
    );

    const file = buildId3File(4, 0, [
      buildFrame(4, 'APIC', apicPayload, { rawSize: true }),
      buildFrame(4, 'TXXX', tagsPayload),
    ]);

    await withTempFile(file, async (path) => {
      const parsed = await readId3v2MetadataAsync(path);
      expect(parsed?.rawTags.TAGS).toBe('Sci-Fi; LitRPG');
      expect(parsed?.coverBytes?.byteLength).toBe(apicLen - 14);

      const parsedNoCover = await readId3v2MetadataAsync(path, { includeCover: false });
      expect(parsedNoCover?.rawTags.TAGS).toBe('Sci-Fi; LitRPG');
      expect(parsedNoCover?.hasEmbeddedCover).toBe(true);
      expect(parsedNoCover?.coverBytes).toBeNull();

      const multiAsync = await readId3v2MultiValueTagsAsync(path);
      expect(multiAsync.find((t) => t.defaultKey === 'TAGS')?.values).toEqual(['Sci-Fi', 'LitRPG']);
    });
  });

  it('inherits UTF-16BE BOM across null-separated TXXX segments, parses multi-paren TCON, and skips grouping before de-unsync', async () => {
    const toUtf16Be = (s: string) => {
      const le = Buffer.from(s, 'utf16le');
      const be = Buffer.alloc(le.length);
      for (let i = 0; i + 1 < le.length; i += 2) {
        be[i] = le[i + 1]!;
        be[i + 1] = le[i]!;
      }
      return be;
    };

    const txxxBe = new Uint8Array(
      Buffer.concat([
        new Uint8Array([1, 0xfe, 0xff]),
        toUtf16Be('SERIES'),
        new Uint8Array([0x00, 0x00]),
        toUtf16Be('Dune'),
      ])
    );

    const tcon = new Uint8Array(Buffer.concat([new Uint8Array([3]), Buffer.from('(101)(183)')]));

    // Grouped + unsynced TIT2 with group byte 0xFF and encoding 0x00 (Latin-1) "Hi"
    const groupedTit2 = buildFrame(4, 'TIT2', new Uint8Array([0xff, 0x00, 0x48, 0x69]), {
      flagByte1: 0x42,
    });

    const file = buildId3File(4, 0, [
      buildFrame(4, 'TXXX', txxxBe),
      buildFrame(4, 'TCON', tcon),
      groupedTit2,
    ]);

    await withTempFile(file, async (path) => {
      const parsed = await readId3v2MetadataAsync(path);
      expect(parsed?.rawTags.SERIES).toBe('Dune');
      expect(parsed?.rawTags.genre).toBe('Speech; Audiobook');
      expect(parsed?.rawTags.title).toBe('Hi');
    });
  });

  it('resolves numeric ID3 genres in readId3v2MultiValueTagsAsync', async () => {
    const tcon = new Uint8Array(
      Buffer.concat([new Uint8Array([3]), Buffer.from('(101)\0(183)', 'utf8')])
    );
    const file = buildId3File(4, 0, [buildFrame(4, 'TCON', tcon)]);
    await withTempFile(file, async (path) => {
      const multi = await readId3v2MultiValueTagsAsync(path);
      expect(multi.find((t) => t.defaultKey === 'genre')?.values).toEqual(['Speech', 'Audiobook']);
    });
  });
});
