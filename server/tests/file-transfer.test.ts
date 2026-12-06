import { afterEach, describe, expect, it } from 'bun:test';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { copyPathRecursiveWithProgress, type FileTransferProgress } from '../src/lib/file-transfer';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'file-transfer-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('copyPathRecursiveWithProgress', () => {
  it('copies a single file asynchronously with byte and speed progress and preserves mtime', async () => {
    const dir = createTempDir();
    const src = join(dir, 'source.bin');
    const dst = join(dir, 'nested', 'dest.bin');

    const payload = Buffer.alloc(128 * 1024, 0x4a);
    writeFileSync(src, payload);
    const customTime = new Date('2024-05-01T12:34:56.000Z');
    utimesSync(src, customTime, customTime);

    const events: FileTransferProgress[] = [];
    await copyPathRecursiveWithProgress(src, dst, {
      chunkBytes: 16 * 1024,
      flushIntervalBytes: 32 * 1024,
      onProgress: (p) => events.push({ ...p }),
    });

    expect(existsSync(dst)).toBe(true);
    expect(readFileSync(dst).equals(payload)).toBe(true);
    expect(Math.abs(statSync(dst).mtimeMs - customTime.getTime())).toBeLessThan(2000);

    expect(events.length).toBeGreaterThanOrEqual(2);
    const last = events[events.length - 1]!;
    expect(last.transferredBytes).toBe(payload.length);
    expect(last.totalBytes).toBe(payload.length);
    expect(last.currentFile).toBe('source.bin');
    expect(last.currentFileIndex).toBe(1);
    expect(last.totalFiles).toBe(1);

    for (let i = 1; i < events.length; i++) {
      expect(events[i]!.transferredBytes).toBeGreaterThanOrEqual(events[i - 1]!.transferredBytes);
    }
  });

  it('copies a directory tree recursively with cumulative byte progress across files', async () => {
    const dir = createTempDir();
    const srcDir = join(dir, 'book-src');
    const subDir = join(srcDir, 'Disc 1');
    const emptySubDir = join(srcDir, 'Empty');
    const dstDir = join(dir, 'book-dst');

    mkdirSync(subDir, { recursive: true });
    mkdirSync(emptySubDir, { recursive: true });

    const bufA = Buffer.alloc(48 * 1024, 0x31);
    const bufB = Buffer.alloc(64 * 1024, 0x32);
    writeFileSync(join(srcDir, 'cover.jpg'), bufA);
    writeFileSync(join(subDir, 'track01.mp3'), bufB);

    const events: FileTransferProgress[] = [];
    await copyPathRecursiveWithProgress(srcDir, dstDir, {
      chunkBytes: 16 * 1024,
      flushIntervalBytes: 32 * 1024,
      onProgress: (p) => events.push({ ...p }),
    });

    expect(readFileSync(join(dstDir, 'cover.jpg')).equals(bufA)).toBe(true);
    expect(readFileSync(join(dstDir, 'Disc 1', 'track01.mp3')).equals(bufB)).toBe(true);
    expect(existsSync(join(dstDir, 'Empty'))).toBe(true);

    const totalBytes = bufA.length + bufB.length;
    const last = events[events.length - 1]!;
    expect(last.transferredBytes).toBe(totalBytes);
    expect(last.totalBytes).toBe(totalBytes);
    expect(last.totalFiles).toBe(2);
    expect(events.some((e) => e.currentFile === 'Disc 1/track01.mp3')).toBe(true);
  });

  it('aborts mid-copy, removes partial destination, and leaves source intact', async () => {
    const dir = createTempDir();
    const srcDir = join(dir, 'src-abort');
    const dstDir = join(dir, 'dst-abort');
    mkdirSync(srcDir, { recursive: true });

    const buf = Buffer.alloc(128 * 1024, 0x55);
    writeFileSync(join(srcDir, 'part1.m4b'), buf);
    writeFileSync(join(srcDir, 'part2.m4b'), buf);

    const controller = new AbortController();
    let seenBytes = 0;

    await expect(
      copyPathRecursiveWithProgress(srcDir, dstDir, {
        chunkBytes: 16 * 1024,
        flushIntervalBytes: 16 * 1024,
        signal: controller.signal,
        onProgress: (p) => {
          seenBytes = p.transferredBytes;
          if (p.transferredBytes > 0) {
            controller.abort();
          }
        },
      })
    ).rejects.toMatchObject({ name: 'AbortError' });

    expect(seenBytes).toBeGreaterThan(0);
    expect(existsSync(dstDir)).toBe(false);
    expect(existsSync(join(srcDir, 'part1.m4b'))).toBe(true);
    expect(existsSync(join(srcDir, 'part2.m4b'))).toBe(true);
  });
});
