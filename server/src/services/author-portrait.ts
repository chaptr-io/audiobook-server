import { rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { extractAndResizeCover } from '../lib/ffprobe';
import { inspectImageFile } from '../lib/image-info';
import { toCoverHashToken } from '../lib/serializers';

export async function saveAuthorPortraitBytes(
  coversDir: string,
  authorId: string,
  bytes: Uint8Array,
  ext: '.jpg' | '.png' | '.webp',
  signal?: AbortSignal
): Promise<{ relImagePath: string; imageHash: string | null }> {
  const tempPath = join(tmpdir(), `author-portrait-${authorId}-${Date.now()}${ext}`);
  try {
    writeFileSync(tempPath, bytes);
    const relImagePath = `authors/${authorId}.jpg`;
    const destPath = join(coversDir, relImagePath);
    const ok = await extractAndResizeCover(tempPath, destPath, signal);
    if (!ok) {
      throw new Error('Uploaded file is not a valid image');
    }
    const meta = inspectImageFile(destPath);
    const imageHash = meta ? toCoverHashToken(meta.sha256) : null;
    return { relImagePath, imageHash };
  } finally {
    rmSync(tempPath, { force: true });
  }
}
