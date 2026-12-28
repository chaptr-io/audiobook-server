import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  sanitizePathSegment,
  validateAndNormalizeManualFolderPath,
  validateAndNormalizeManualTrackFilename,
} from '../lib/organizer-template';
import { writeSidecarCover, writeSidecarMetadata } from '../lib/sidecar';

describe('media pipeline — organizer UTF-8 byte cap & atomic sidecars', () => {
  let rootDir: string;

  beforeEach(() => {
    rootDir = mkdtempSync(join(tmpdir(), 'abs-wave5-media-'));
  });

  afterEach(() => {
    rmSync(rootDir, { recursive: true, force: true });
  });

  test('organizer-template enforces UTF-8 byte-length cap for multi-byte CJK/Cyrillic titles', () => {
    // 100 CJK chars = 300 UTF-8 bytes (> Linux 255-byte NAME_MAX)
    const longCjk = '本'.repeat(100);
    const sanitized = sanitizePathSegment(longCjk);
    expect(Buffer.byteLength(sanitized, 'utf8')).toBeLessThanOrEqual(240);

    const folderCheck = validateAndNormalizeManualFolderPath(`Author/${longCjk}`);
    expect(folderCheck.error).toMatch(/maximum filesystem length/i);

    const trackCheck = validateAndNormalizeManualTrackFilename(`${longCjk}.m4b`, '01.m4b');
    expect(trackCheck.error).toMatch(/maximum filesystem length/i);
  });

  test('writeSidecarMetadata and writeSidecarCover write atomically without leaving temp files', () => {
    const bookDir = join(rootDir, 'Author/Book');
    mkdirSync(bookDir, { recursive: true });
    const metaPath = join(bookDir, 'metadata.json');

    expect(
      writeSidecarMetadata(metaPath, {
        title: 'Atomic Book',
        subtitle: null,
        author: 'Test Author',
        narrator: null,
        series: null,
        seriesIndex: null,
        publisher: null,
        description: null,
        publishedYear: null,
        publishedDate: null,
        genres: [],
        tags: [],
        language: null,
        asin: null,
        isbn: null,
        explicit: false,
        abridged: false,
      })
    ).toBe(true);
    expect(JSON.parse(readFileSync(metaPath, 'utf8')).title).toBe('Atomic Book');

    // Create an old .png cover, then write a new .jpg cover — old .png is removed only after new .jpg succeeds
    writeFileSync(join(bookDir, 'cover.png'), 'OLD-PNG');
    const coverPath = writeSidecarCover(
      rootDir,
      'Author/Book',
      '.jpg',
      new Uint8Array([0xff, 0xd8, 0xff, 0xe0])
    );
    expect(coverPath).toBe(join(bookDir, 'cover.jpg'));
    expect(existsSync(join(bookDir, 'cover.jpg'))).toBe(true);
    expect(existsSync(join(bookDir, 'cover.png'))).toBe(false);
  });
});
