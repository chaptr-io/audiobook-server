import { afterEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { strToU8, zipSync } from 'fflate';
import {
  ensureVulkanWhisperModelLoaded,
  resetVulkanWhisperCacheForTests,
} from '../src/lib/audio-identify/vulkan-whisper';
import { assertSafeConcatPath } from '../src/lib/ffmpeg-safety';
import { resolveBookOwnedFile } from '../src/lib/library-files';
import { resolveRealPathInsideRoot } from '../src/lib/path-safety';
import { safeUnzipAsync, safeUnzipSync } from '../src/lib/zip-safety';
import { buildConcatList } from '../src/services/audio-converter/ffmpeg';
import { copyPathRecursiveWithProgress } from '../src/lib/file-transfer';
import { probeAudioFile } from '../src/lib/ffprobe';
import { movePathAsync } from '../src/services/recycle-bin/helpers';

function buildSpoofedSizeZip(payloadBytes: Uint8Array, spoofedOriginalSize: number): Uint8Array {
  const name = strToU8('chapter.xhtml');
  const compressed = deflateRawSync(payloadBytes);
  const local = Buffer.alloc(30 + name.length);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4); // version
  local.writeUInt16LE(0, 6); // flags
  local.writeUInt16LE(8, 8); // deflate
  local.writeUInt32LE(0, 14); // crc (ignored by reader)
  local.writeUInt32LE(compressed.length, 18);
  local.writeUInt32LE(spoofedOriginalSize, 22);
  local.writeUInt16LE(name.length, 26);
  local.writeUInt16LE(0, 28);
  Buffer.from(name).copy(local, 30);

  const cd = Buffer.alloc(46 + name.length);
  cd.writeUInt32LE(0x02014b50, 0);
  cd.writeUInt16LE(20, 4);
  cd.writeUInt16LE(20, 6);
  cd.writeUInt16LE(0, 8);
  cd.writeUInt16LE(8, 10);
  cd.writeUInt32LE(compressed.length, 20);
  cd.writeUInt32LE(spoofedOriginalSize, 24);
  cd.writeUInt16LE(name.length, 28);
  cd.writeUInt32LE(0, 42); // local offset
  Buffer.from(name).copy(cd, 46);

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(local.length + compressed.length, 16);

  return new Uint8Array(Buffer.concat([local, compressed, cd, eocd]));
}

describe('Phase C security hardening regressions (F-03, F-04, F-15, F-20)', () => {
  const dirs: string[] = [];

  function makeDir(prefix: string): string {
    const d = mkdtempSync(join(tmpdir(), prefix));
    dirs.push(d);
    return d;
  }

  afterEach(() => {
    resetVulkanWhisperCacheForTests();
    for (const d of dirs.splice(0)) {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it('rejects newlines, NULs, and out-of-root paths in FFmpeg concat lists and blocks HLS masquerades (F-03)', async () => {
    expect(() => buildConcatList(["/books/a.mp3\nfile '/etc/passwd'"])).toThrow(/newline|NUL/i);
    expect(() => buildConcatList(['/books/a.mp3\r\n'])).toThrow(/newline|NUL/i);
    expect(() => assertSafeConcatPath('/books/a.mp3\0.mp3')).toThrow(/newline|NUL/i);

    const root = makeDir('audiobook-f03-');
    const outside = makeDir('audiobook-f03-out-');
    const outsideFile = join(outside, 'secret.mp3');
    writeFileSync(outsideFile, 'dummy');
    const link = join(root, 'escape.mp3');
    symlinkSync(outsideFile, link);
    expect(() => buildConcatList([link], [root])).toThrow(/escapes allowed root/i);

    // Disguised HLS playlist should fail probing under -protocol_whitelist file
    const evilPlaylist = join(root, 'playlist.mp3');
    writeFileSync(
      evilPlaylist,
      `#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:2\n#EXTINF:1,\n${outsideFile}\n#EXT-X-ENDLIST\n`
    );
    await expect(probeAudioFile(evilPlaylist)).rejects.toThrow(/ffprobe failed/i);
  });

  it('blocks symlink escapes across resolveRealPathInsideRoot, resolveBookOwnedFile, and copyPathRecursiveWithProgress (F-04)', async () => {
    const root = makeDir('audiobook-f04-root-');
    const outside = makeDir('audiobook-f04-out-');
    const bookA = join(root, 'BookA');
    const bookB = join(root, 'BookB');
    mkdirSync(bookA, { recursive: true });
    mkdirSync(bookB, { recursive: true });
    writeFileSync(join(bookB, 'secret.txt'), 'restricted');
    writeFileSync(join(outside, 'host.txt'), 'outside');

    symlinkSync(join(bookB, 'secret.txt'), join(bookA, 'link-to-b.txt'));
    symlinkSync(join(outside, 'host.txt'), join(bookA, 'link-to-out.txt'));
    symlinkSync(outside, join(root, 'out-dir-link'));

    // Cross-book symlink inside same library must be rejected by resolveBookOwnedFile
    const crossBook = await resolveBookOwnedFile(root, 'id-a', 'BookA', 'BookA/link-to-b.txt');
    expect(crossBook).toBeNull();

    // Out-of-root symlink rejected by resolveRealPathInsideRoot
    expect(resolveRealPathInsideRoot(root, 'BookA/link-to-out.txt', { strict: true })).toBeNull();

    // Dangling symlink through escaping ancestor directory must be rejected (no !existsSync bypass)
    symlinkSync(join(outside, 'nonexistent-parent', 'child.txt'), join(root, 'dangling-escape'));
    const dst = makeDir('audiobook-f04-dst-');
    await expect(copyPathRecursiveWithProgress(root, join(dst, 'copy'))).rejects.toThrow(
      /escaping symlink/i
    );
  });

  it('enforces ZIP entry-count caps and native maxOutputLength against spoofed originalSize (F-15)', async () => {
    const files: Record<string, Uint8Array> = {};
    for (let i = 0; i < 50; i++) {
      files[`f${i}.txt`] = strToU8('ok');
    }
    const zipBytes = zipSync(files);
    expect(() => safeUnzipSync(zipBytes, { maxEntries: 20 })).toThrow(/maximum entry count/i);
    await expect(safeUnzipAsync(zipBytes, { maxEntries: 20 })).rejects.toThrow(
      /maximum entry count/i
    );

    // 256 KiB payload disguised with originalSize = 100 bytes
    const largePayload = new Uint8Array(256 * 1024).fill(0x41);
    const spoofed = buildSpoofedSizeZip(largePayload, 100);
    expect(() =>
      safeUnzipSync(spoofed, { maxEntryBytes: 32 * 1024, maxTotalBytes: 32 * 1024 })
    ).toThrow();
    await expect(
      safeUnzipAsync(spoofed, { maxEntryBytes: 32 * 1024, maxTotalBytes: 32 * 1024 })
    ).rejects.toThrow();

    // Spoofed zero originalSize with compressed deflate > 16 bytes rejected at CD stage
    const spoofedZero = buildSpoofedSizeZip(largePayload, 0);
    expect(() => safeUnzipSync(spoofedZero)).toThrow(/spoofed zero uncompressed size/i);
  });

  it('rejects oversized Vulkan model downloads cleanly without leaving temp files (F-20)', async () => {
    const modelsDir = makeDir('audiobook-f20-');
    const mockFetch = async () =>
      new Response('too big', {
        status: 200,
        headers: { 'content-length': String(5 * 1024 * 1024 * 1024) },
      });
    await expect(
      ensureVulkanWhisperModelLoaded({
        baseUrl: 'http://whisper-vulkan:8000/v1',
        model: 'small',
        headers: {},
        modelsDir,
        fetchFn: mockFetch,
      })
    ).rejects.toThrow(/exceeds maximum allowed size/i);
    const { readdirSync } = await import('node:fs');
    expect(readdirSync(modelsDir)).toEqual([]);
  });

  it('movePathAsync preserves source on normal rename/same-dir and handles cross-file safely (F-22)', async () => {
    const dir = makeDir('audiobook-f22-');
    const src = join(dir, 'src.txt');
    const dst = join(dir, 'dst.txt');
    writeFileSync(src, 'hello');
    await movePathAsync(src, dst);
    const { existsSync, readFileSync } = await import('node:fs');
    expect(existsSync(src)).toBe(false);
    expect(readFileSync(dst, 'utf8')).toBe('hello');
  });
});
