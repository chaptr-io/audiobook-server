import { describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createConcurrencyLimiter } from '../src/lib/concurrency';
import { computeFileFingerprint, sha256Hex } from '../src/lib/crypto';
import {
  readId3v2CoverBytesAsync,
  readId3v2MultiValueTags,
  readId3v2MultiValueTagsAsync,
} from '../src/lib/id3v2';
import { extractEmbeddedCoverBytes, inspectImageBytes } from '../src/lib/image-info';
import { extractCoverFromMetaPayload, readMp4CoverBytes } from '../src/lib/mp4';
import { createM4bWithChaptersAndCover } from './helpers/fixtures';

function encodeUint32BE(n: number): Uint8Array {
  const out = new Uint8Array(4);
  const view = new DataView(out.buffer);
  view.setUint32(0, n, false);
  return out;
}

function encodeUint64BE(n: number): Uint8Array {
  const out = new Uint8Array(8);
  const view = new DataView(out.buffer);
  view.setBigUint64(0, BigInt(n), false);
  return out;
}

function buildMp4Box(type: string, payload: Uint8Array, useLargeSize = false): Uint8Array {
  const typeBytes = Buffer.from(type, 'latin1');
  if (useLargeSize) {
    const totalSize = 16 + payload.byteLength;
    return new Uint8Array(
      Buffer.concat([encodeUint32BE(1), typeBytes, encodeUint64BE(totalSize), payload])
    );
  }
  const totalSize = 8 + payload.byteLength;
  return new Uint8Array(Buffer.concat([encodeUint32BE(totalSize), typeBytes, payload]));
}

function buildItunesCoverMeta(
  imageBytes: Uint8Array,
  opts: { dataType?: number; fullBox?: boolean } = {}
): Uint8Array {
  const dataType = opts.dataType ?? 13; // JPEG
  const dataPayload = new Uint8Array(
    Buffer.concat([encodeUint32BE(dataType), encodeUint32BE(0), imageBytes])
  );
  const dataBox = buildMp4Box('data', dataPayload);
  const covrBox = buildMp4Box('covr', dataBox);
  const ilstBox = buildMp4Box('ilst', covrBox);
  const hdlrPayload = new Uint8Array(25);
  hdlrPayload.set(Buffer.from('mdirappl', 'latin1'), 8);
  const hdlrBox = buildMp4Box('hdlr', hdlrPayload);
  const metaBody =
    opts.fullBox === false
      ? new Uint8Array(Buffer.concat([hdlrBox, ilstBox]))
      : new Uint8Array(Buffer.concat([new Uint8Array(4), hdlrBox, ilstBox]));
  return buildMp4Box('meta', metaBody);
}

describe('Native MP4/M4B covr extractor', () => {
  it('extracts byte-identical cover art directly from real ffmpeg-generated .m4b fixtures', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mp4-cover-real-'));
    try {
      const m4bPath = join(dir, 'sample.m4b');
      await createM4bWithChaptersAndCover(m4bPath, dir, {
        title: 'MP4 Cover Test',
        artist: 'Test Author',
        chapters: [{ title: 'Chapter 1', startMs: 0, endMs: 1500 }],
        includeCover: true,
      });

      const direct = await readMp4CoverBytes(m4bPath);
      expect(direct.status).toBe('found');
      if (direct.status !== 'found') return;

      const meta = inspectImageBytes(direct.bytes);
      expect(meta.mimeType).toBe('image/jpeg');
      expect(meta.width).toBe(300);
      expect(meta.height).toBe(300);

      // Compare against ffmpeg stream-copy output for byte-level parity
      const proc = Bun.spawn(
        [
          'ffmpeg',
          '-v',
          'error',
          '-i',
          m4bPath,
          '-map',
          '0:v:0',
          '-an',
          '-frames:v',
          '1',
          '-c:v',
          'copy',
          '-f',
          'image2pipe',
          'pipe:1',
        ],
        { stdout: 'pipe', stderr: 'pipe' }
      );
      const [ffmpegBuf, code] = await Promise.all([
        new Response(proc.stdout).arrayBuffer(),
        proc.exited,
      ]);
      expect(code).toBe(0);
      expect(sha256Hex(direct.bytes)).toBe(sha256Hex(new Uint8Array(ffmpegBuf)));

      // extractEmbeddedCoverBytes uses the native MP4 fast path and returns identical bytes
      const viaHelper = await extractEmbeddedCoverBytes(m4bPath);
      expect(viaHelper).not.toBeNull();
      expect(sha256Hex(viaHelper!)).toBe(sha256Hex(direct.bytes));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('handles moov before mdat, moov after 64-bit largesize mdat, PNG covers, legacy non-FullBox meta, and invalid files', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mp4-cover-synth-'));
    try {
      const fakeJpeg = Uint8Array.from([
        0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
      ]);
      const fakePng = Uint8Array.from([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
      ]);

      const ftyp = buildMp4Box('ftyp', Buffer.from('M4B \x00\x00\x00\x00M4B mp42isom', 'latin1'));
      const fakeTrak = buildMp4Box('trak', new Uint8Array(2048));
      const mdatPayload = new Uint8Array(4096);

      // 1. Trailing `moov` after 64-bit largesize `mdat` with FullBox `meta` + JPEG `covr`
      const trailingFile = join(dir, 'trailing-64bit.m4b');
      const udtaJpeg = buildMp4Box(
        'udta',
        buildItunesCoverMeta(fakeJpeg, { dataType: 13, fullBox: true })
      );
      const moovTrailing = buildMp4Box('moov', new Uint8Array(Buffer.concat([fakeTrak, udtaJpeg])));
      const mdat64 = buildMp4Box('mdat', mdatPayload, true);
      writeFileSync(trailingFile, Buffer.concat([ftyp, mdat64, moovTrailing]));

      const res1 = await readMp4CoverBytes(trailingFile);
      expect(res1.status).toBe('found');
      if (res1.status === 'found') {
        expect(Array.from(res1.bytes)).toEqual(Array.from(fakeJpeg));
      }

      // 2. Faststart `moov` before `mdat` with legacy non-FullBox `meta` directly under `moov` + PNG `covr`
      const faststartFile = join(dir, 'faststart-png.m4a');
      const directMetaPng = buildItunesCoverMeta(fakePng, { dataType: 14, fullBox: false });
      const moovFast = buildMp4Box(
        'moov',
        new Uint8Array(Buffer.concat([fakeTrak, directMetaPng]))
      );
      const mdat32 = buildMp4Box('mdat', mdatPayload, false);
      writeFileSync(faststartFile, Buffer.concat([ftyp, moovFast, mdat32]));

      const res2 = await readMp4CoverBytes(faststartFile);
      expect(res2.status).toBe('found');
      if (res2.status === 'found') {
        expect(Array.from(res2.bytes)).toEqual(Array.from(fakePng));
      }

      // 3. MP4 without `covr` returns `fallback` cleanly
      const noCoverFile = join(dir, 'nocover.m4b');
      const moovNoCover = buildMp4Box('moov', fakeTrak);
      writeFileSync(noCoverFile, Buffer.concat([ftyp, moovNoCover, mdat32]));
      expect(await readMp4CoverBytes(noCoverFile)).toEqual({ status: 'fallback' });

      // 4. Truncated / non-MP4 file returns `fallback` cleanly
      const invalidFile = join(dir, 'invalid.m4b');
      writeFileSync(invalidFile, new Uint8Array([0x00, 0x01, 0x02, 0x03]));
      expect(await readMp4CoverBytes(invalidFile)).toEqual({ status: 'fallback' });

      // 5. Direct meta payload helper rejects empty buffers
      expect(extractCoverFromMetaPayload(new Uint8Array(0))).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('Single-open partial fingerprint parity', () => {
  it('matches legacy v1 SHA-256 fingerprint for empty, small (<=192KB), and large (>192KB) files', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'fp-parity-'));
    try {
      const legacyFingerprint = async (path: string): Promise<string> => {
        const chunk = 64 * 1024;
        const f = Bun.file(path);
        const size = f.size;
        const h = new Bun.CryptoHasher('sha256');
        h.update(`v1:${size}:`);
        if (size <= chunk * 3) {
          h.update(new Uint8Array(await f.arrayBuffer()));
        } else {
          const mid = Math.floor((size - chunk) / 2);
          h.update(new Uint8Array(await f.slice(0, chunk).arrayBuffer()));
          h.update(new Uint8Array(await f.slice(mid, mid + chunk).arrayBuffer()));
          h.update(new Uint8Array(await f.slice(size - chunk, size).arrayBuffer()));
        }
        return h.digest('hex');
      };

      // Empty file
      const emptyPath = join(dir, 'empty.bin');
      writeFileSync(emptyPath, new Uint8Array(0));
      expect(await computeFileFingerprint(emptyPath)).toBe(await legacyFingerprint(emptyPath));

      // Small file (100 KB)
      const smallPath = join(dir, 'small.bin');
      const smallBuf = new Uint8Array(100 * 1024);
      for (let i = 0; i < smallBuf.length; i++) smallBuf[i] = (i * 31) & 0xff;
      writeFileSync(smallPath, smallBuf);
      expect(await computeFileFingerprint(smallPath)).toBe(await legacyFingerprint(smallPath));

      // Large file (512 KB -> exercises 3 parallel 64 KB positional reads)
      const largePath = join(dir, 'large.bin');
      const largeBuf = new Uint8Array(512 * 1024);
      for (let i = 0; i < largeBuf.length; i++) largeBuf[i] = ((i * 17) ^ (i >> 8)) & 0xff;
      writeFileSync(largePath, largeBuf);
      expect(await computeFileFingerprint(largePath)).toBe(await legacyFingerprint(largePath));
      expect(await computeFileFingerprint(largePath, largeBuf.byteLength)).toBe(
        await legacyFingerprint(largePath)
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('Buffered sync & async ID3v2 multi-value tag reader', () => {
  it('skips large APIC frame (>64KB) and still recovers multi-value frames after it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'id3-buf-'));
    try {
      const encodeSynchsafe = (n: number) => [
        (n >> 21) & 0x7f,
        (n >> 14) & 0x7f,
        (n >> 7) & 0x7f,
        n & 0x7f,
      ];
      const makeV24Frame = (id: string, payload: Uint8Array) =>
        Buffer.concat([
          Buffer.from(id, 'latin1'),
          Buffer.from(encodeSynchsafe(payload.length)),
          Buffer.from([0x00, 0x00]),
          payload,
        ]);

      // Create a 100 KB APIC frame so frames after it lie beyond the initial 64 KB read window
      const bigImg = new Uint8Array(100 * 1024);
      bigImg.set([0xff, 0xd8, 0xff, 0xe0], 0);
      const apic = makeV24Frame(
        'APIC',
        Buffer.concat([
          Buffer.from([0x00]),
          Buffer.from('image/jpeg\0', 'latin1'),
          Buffer.from([0x03, 0x00]),
          bigImg,
        ])
      );
      const txxx = makeV24Frame(
        'TXXX',
        Buffer.concat([
          Buffer.from([0x03]),
          Buffer.from('TAGS\0Fantasy\0Progression\0LitRPG', 'utf8'),
        ])
      );

      const body = Buffer.concat([apic, txxx]);
      const header = Buffer.from([
        0x49,
        0x44,
        0x33,
        0x04,
        0x00,
        0x00,
        ...encodeSynchsafe(body.length),
      ]);
      const mp3Path = join(dir, 'big-apic.mp3');
      writeFileSync(mp3Path, Buffer.concat([header, body]));

      const syncTags = readId3v2MultiValueTags(mp3Path);
      const asyncTags = await readId3v2MultiValueTagsAsync(mp3Path);
      expect(syncTags).toEqual(asyncTags);
      expect(asyncTags).toHaveLength(1);
      expect(asyncTags[0]!.values).toEqual(['Fantasy', 'Progression', 'LitRPG']);

      const asyncCover = await readId3v2CoverBytesAsync(mp3Path);
      expect(asyncCover.status).toBe('found');
      if (asyncCover.status === 'found') {
        expect(asyncCover.bytes.byteLength).toBe(bigImg.byteLength);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('Concurrency limiter', () => {
  it('enforces max concurrency and immediately rejects queued waiters on abort', async () => {
    const limiter = createConcurrencyLimiter(2);
    let inFlight = 0;
    let maxInFlight = 0;

    const tasks = Array.from({ length: 6 }, (_, i) =>
      limiter.run(async () => {
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((r) => setTimeout(r, 15));
        inFlight--;
        return i * 2;
      })
    );

    const results = await Promise.all(tasks);
    expect(results).toEqual([0, 2, 4, 6, 8, 10]);
    expect(maxInFlight).toBeLessThanOrEqual(2);

    // Abort a queued waiter while slots are occupied
    const controller = new AbortController();
    let releaseHolder!: () => void;
    const holderDone = new Promise<void>((resolve) => {
      releaseHolder = resolve;
    });

    const slot1 = limiter.run(() => holderDone);
    const slot2 = limiter.run(() => holderDone);
    const queued = limiter.run(async () => 'should-not-run', controller.signal);

    controller.abort();
    await expect(queued).rejects.toThrow();

    releaseHolder();
    await Promise.all([slot1, slot2]);
  });

  it('preserves moov->meta when trailing udta has no meta, rejects corrupt covr data, and allows trailing zero padding', async () => {
    const validJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
    const dir = mkdtempSync(join(tmpdir(), 'mp4-edge-'));
    try {
      // 1. moov with [meta(covr), udta(chpl only)]
      const metaBox = buildItunesCoverMeta(validJpeg);
      const chplBox = buildMp4Box('chpl', new Uint8Array(12));
      const udtaNoMeta = buildMp4Box('udta', chplBox);
      const moovBox = buildMp4Box('moov', new Uint8Array(Buffer.concat([metaBox, udtaNoMeta])));
      const filePath = join(dir, 'meta-before-udta.m4b');
      writeFileSync(filePath, moovBox);
      const res = await readMp4CoverBytes(filePath);
      expect(res.status).toBe('found');
      if (res.status === 'found') {
        expect(res.bytes).toEqual(validJpeg);
      }

      // 2. corrupt 1-byte data atom (type=13) skipped in favor of valid JPEG atom
      const badData = buildMp4Box(
        'data',
        new Uint8Array(
          Buffer.concat([encodeUint32BE(13), encodeUint32BE(0), new Uint8Array([0x42])])
        )
      );
      const goodData = buildMp4Box(
        'data',
        new Uint8Array(Buffer.concat([encodeUint32BE(13), encodeUint32BE(0), validJpeg]))
      );
      const covr = buildMp4Box('covr', new Uint8Array(Buffer.concat([badData, goodData])));
      const ilst = buildMp4Box('ilst', covr);
      const paddedMetaPayload = new Uint8Array(
        Buffer.concat([new Uint8Array(4), ilst, new Uint8Array(4)])
      );
      expect(extractCoverFromMetaPayload(paddedMetaPayload)).toEqual(validJpeg);

      // Corrupt-only atom returns null so caller falls back to ffmpeg
      const badOnlyCovr = buildMp4Box('covr', badData);
      const badOnlyMetaPayload = new Uint8Array(
        Buffer.concat([new Uint8Array(4), buildMp4Box('ilst', badOnlyCovr)])
      );
      expect(extractCoverFromMetaPayload(badOnlyMetaPayload)).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
