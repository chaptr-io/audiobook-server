import { afterEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getCoverThumbsDir, warmCoverThumbnails } from './cover-thumbs';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'cover-thumbs-test-'));
  tempDirs.push(dir);
  return dir;
}

async function createLargeTestJpeg(outputPath: string): Promise<void> {
  const proc = Bun.spawn(
    [
      'ffmpeg',
      '-y',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=c=blue:s=800x800:d=1',
      '-frames:v',
      '1',
      outputPath,
    ],
    { stdout: 'ignore', stderr: 'ignore' }
  );
  const code = await proc.exited;
  if (code !== 0) {
    throw new Error(`ffmpeg failed to create test cover (exit ${code})`);
  }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('warmCoverThumbnails', () => {
  it('generates missing thumbnails and skips fresh cached ones on subsequent runs', async () => {
    const coversDir = createTempDir();
    const bookId = '11111111-1111-4111-8111-111111111111';
    const coverPath = `${bookId}.jpg`;
    await createLargeTestJpeg(join(coversDir, coverPath));

    const first = await warmCoverThumbnails(coversDir, [{ bookId, coverPath }], {
      concurrency: 2,
    });
    expect(first).toEqual({ checked: 1, generated: 1, skipped: 0 });

    const thumbsDir = getCoverThumbsDir(coversDir);
    const hasThumb =
      existsSync(join(thumbsDir, `${bookId}.webp`)) ||
      existsSync(join(thumbsDir, `${bookId}.jpg`));
    expect(hasThumb).toBe(true);

    const second = await warmCoverThumbnails(coversDir, [{ bookId, coverPath }], {
      concurrency: 2,
    });
    expect(second).toEqual({ checked: 1, generated: 0, skipped: 1 });
  });

  it('skips missing files and respects AbortSignal', async () => {
    const coversDir = createTempDir();
    mkdirSync(coversDir, { recursive: true });
    writeFileSync(join(coversDir, 'empty.jpg'), '');

    const controller = new AbortController();
    controller.abort();

    const aborted = await warmCoverThumbnails(
      coversDir,
      [
        { bookId: '22222222-2222-4222-8222-222222222222', coverPath: 'missing.jpg' },
        { bookId: '33333333-3333-4333-8333-333333333333', coverPath: 'empty.jpg' },
      ],
      { signal: controller.signal }
    );
    expect(aborted).toEqual({ checked: 0, generated: 0, skipped: 0 });

    const skippedRes = await warmCoverThumbnails(coversDir, [
      { bookId: '22222222-2222-4222-8222-222222222222', coverPath: 'missing.jpg' },
      { bookId: '33333333-3333-4333-8333-333333333333', coverPath: 'empty.jpg' },
    ]);
    expect(skippedRes).toEqual({ checked: 2, generated: 0, skipped: 2 });
  });
});
