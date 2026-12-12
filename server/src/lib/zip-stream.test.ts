import { afterEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStoreZipStream } from './zip-stream';

function parseStoreZip(buf: Uint8Array): Array<{ name: string; data: Uint8Array }> {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let eocdPos = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 1024); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdPos = i;
      break;
    }
  }
  expect(eocdPos).toBeGreaterThanOrEqual(0);

  const totalEntries = view.getUint16(eocdPos + 10, true);
  const cdOffset = view.getUint32(eocdPos + 16, true);
  const files: Array<{ name: string; data: Uint8Array }> = [];
  const decoder = new TextDecoder();
  let pos = cdOffset;

  for (let i = 0; i < totalEntries; i++) {
    expect(view.getUint32(pos, true)).toBe(0x02014b50);
    const uncompSize = view.getUint32(pos + 24, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localOffset = view.getUint32(pos + 42, true);
    const name = decoder.decode(buf.subarray(pos + 46, pos + 46 + nameLen));

    expect(view.getUint32(localOffset, true)).toBe(0x04034b50);
    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    files.push({ name, data: buf.subarray(dataStart, dataStart + uncompSize) });

    pos += 46 + nameLen + extraLen + commentLen;
  }

  return files;
}

describe('createStoreZipStream', () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs) {
      rmSync(dir, { recursive: true, force: true });
    }
    dirs.length = 0;
  });

  function makeTempFile(name: string, content: Uint8Array): string {
    const dir = mkdtempSync(join(tmpdir(), 'zip-stream-test-'));
    dirs.push(dir);
    const p = join(dir, name);
    writeFileSync(p, content);
    return p;
  }

  it('streams valid multi-file store-mode ZIP archives', async () => {
    const f1 = makeTempFile('a.txt', new TextEncoder().encode('Hello Audiobook'));
    const f2 = makeTempFile('b.bin', new Uint8Array([1, 2, 3, 4, 5, 6]));

    const stream = createStoreZipStream([
      { archivePath: 'Book One/a.txt', absPath: f1 },
      { archivePath: 'Book One/b.bin', absPath: f2 },
    ]);

    const buf = new Uint8Array(await new Response(stream).arrayBuffer());
    const parsed = parseStoreZip(buf);
    expect(parsed).toHaveLength(2);
    expect(parsed[0]!.name).toBe('Book One/a.txt');
    expect(new TextDecoder().decode(parsed[0]!.data)).toBe('Hello Audiobook');
    expect(parsed[1]!.name).toBe('Book One/b.bin');
    expect(Array.from(parsed[1]!.data)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('supports pull-based backpressure and cleanly tears down on reader.cancel()', async () => {
    const large = new Uint8Array(1024 * 1024).fill(0x41); // 1 MiB (> 256 KiB chunk)
    const f1 = makeTempFile('large.bin', large);
    const f2 = makeTempFile('second.bin', new Uint8Array(512 * 1024).fill(0x42));

    const stream = createStoreZipStream([
      { archivePath: 'large.bin', absPath: f1 },
      { archivePath: 'second.bin', absPath: f2 },
    ]);

    const reader = stream.getReader();
    const first = await reader.read();
    expect(first.done).toBe(false);
    expect(first.value?.byteLength).toBeGreaterThan(0);

    // Cancelling early must resolve without hanging or leaking file descriptors
    await reader.cancel('client aborted');
    const afterCancel = await reader.read();
    expect(afterCancel.done).toBe(true);
  });

  it('stops cleanly when external AbortSignal aborts before or during streaming', async () => {
    const f1 = makeTempFile('abort.bin', new Uint8Array(512 * 1024).fill(0x55));
    const ac = new AbortController();
    const stream = createStoreZipStream([{ archivePath: 'abort.bin', absPath: f1 }], {
      signal: ac.signal,
    });

    const reader = stream.getReader();
    const first = await reader.read();
    expect(first.done).toBe(false);
    ac.abort();

    const chunks: Uint8Array[] = [];
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      chunks.push(next.value);
    }
    const remainingBytes = chunks.reduce((sum, c) => sum + c.byteLength, 0);
    expect(remainingBytes).toBeLessThan(512 * 1024);
  });
});
