import { afterEach, describe, expect, it } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Book, Track } from '../../db/schema';
import {
  ensureIosOpusM4b,
  isIosAbsClient,
  isOggOpusTrack,
  toRemuxedM4bFilename,
} from './ios-remux';
import { mapAbsAudioFiles } from './mappers';

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('isIosAbsClient', () => {
  it('detects Apple/iOS ABS clients via User-Agent', () => {
    expect(isIosAbsClient('Audiobookshelf/0.9.76 (iPhone; iOS 18.2)')).toBe(true);
    expect(isIosAbsClient('Plappa/1.4.2 CFNetwork/1496.0.7 Darwin/23.5.0')).toBe(true);
    expect(isIosAbsClient('ShelfPlayer/2.1 CFNetwork/1568.100.1 Darwin/24.0.0')).toBe(true);
    expect(isIosAbsClient('Prologue/3.0 (iPad; CPU OS 17_5 like Mac OS X)')).toBe(true);
    expect(isIosAbsClient('SoundLeaf/1.0')).toBe(true);
    expect(isIosAbsClient('AudioBooth/1.0')).toBe(true);
  });

  it('detects iOS clients via deviceInfo', () => {
    expect(isIosAbsClient(undefined, { osName: 'iOS', manufacturer: 'Apple' })).toBe(true);
    expect(isIosAbsClient('', { clientName: 'Plappa' })).toBe(true);
    expect(isIosAbsClient('', { osName: 'iPadOS' })).toBe(true);
  });

  it('returns false for Android, desktop, and unknown clients', () => {
    expect(isIosAbsClient('Audiobookshelf/0.9.76 (Linux; Android 14)')).toBe(false);
    expect(isIosAbsClient('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe(false);
    expect(isIosAbsClient('okhttp/4.12.0', { osName: 'Android', manufacturer: 'Google' })).toBe(
      false
    );
    expect(isIosAbsClient(undefined, undefined)).toBe(false);
  });
});

describe('isOggOpusTrack and toRemuxedM4bFilename', () => {
  it('identifies .opus and .ogg tracks but not .m4b or .mp3', () => {
    expect(isOggOpusTrack({ filename: 'book.opus', mimeType: 'audio/opus', codec: 'opus' })).toBe(
      true
    );
    expect(isOggOpusTrack({ filename: 'book.ogg', mimeType: 'audio/ogg', codec: 'opus' })).toBe(
      true
    );
    expect(isOggOpusTrack({ filename: 'book.m4b', mimeType: 'audio/mp4', codec: 'opus' })).toBe(
      false
    );
    expect(isOggOpusTrack({ filename: 'book.mp3', mimeType: 'audio/mpeg', codec: 'mp3' })).toBe(
      false
    );
  });

  it('rewrites .opus and .ogg filenames to .m4b', () => {
    expect(toRemuxedM4bFilename('Dune.opus')).toBe('Dune.m4b');
    expect(toRemuxedM4bFilename('Dune.OGG')).toBe('Dune.m4b');
    expect(toRemuxedM4bFilename('Dune.m4b')).toBe('Dune.m4b');
  });
});

describe('mapAbsAudioFiles with remuxOpusForIos', () => {
  const book = {
    id: 'book-1',
    title: 'Dune',
    author: 'Frank Herbert',
    language: 'en',
  } as unknown as Book;

  const opusTrack = {
    id: 'track-1',
    bookId: 'book-1',
    trackIndex: 0,
    filename: 'Dune.opus',
    relativePath: 'Dune/Dune.opus',
    mimeType: 'audio/opus',
    codec: 'opus',
    sizeBytes: 12345,
    durationSec: 600,
    bitrate: 48000,
    mtimeMs: 1700000000000,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  } as unknown as Track;

  it('rewrites mimeType, ext, and filename to .m4b when remuxOpusForIos is true', () => {
    const mapped = mapAbsAudioFiles(book, [opusTrack], { remuxOpusForIos: true });
    expect(mapped[0]?.mimeType).toBe('audio/mp4');
    expect(mapped[0]?.metadata.ext).toBe('.m4b');
    expect(mapped[0]?.metadata.filename).toBe('Dune.m4b');
  });

  it('preserves original .opus metadata when remuxOpusForIos is false', () => {
    const mapped = mapAbsAudioFiles(book, [opusTrack], { remuxOpusForIos: false });
    expect(mapped[0]?.mimeType).toBe('audio/opus');
    expect(mapped[0]?.metadata.ext).toBe('.opus');
    expect(mapped[0]?.metadata.filename).toBe('Dune.opus');
  });
});

describe('ensureIosOpusM4b', () => {
  it('remuxes an .opus file into a valid MP4/M4B container and reuses cache', async () => {
    const workDir = mkdtempSync(join(tmpdir(), 'abs-ios-remux-test-'));
    tempDirs.push(workDir);

    const inputOpus = join(workDir, 'sample.opus');
    execFileSync(
      'ffmpeg',
      [
        '-y',
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:duration=1',
        '-c:a',
        'libopus',
        '-b:a',
        '32k',
        inputOpus,
      ],
      { stdio: 'ignore' }
    );

    // Concurrent calls should deduplicate and resolve to the same cached .m4b file
    const [out1, out2] = await Promise.all([
      ensureIosOpusM4b({ inputPath: inputOpus, fingerprint: 'fp-sample-1', dataDir: workDir }),
      ensureIosOpusM4b({ inputPath: inputOpus, fingerprint: 'fp-sample-1', dataDir: workDir }),
    ]);

    expect(out1).toBe(out2);
    expect(existsSync(out1)).toBe(true);
    expect(out1.endsWith('.m4b')).toBe(true);

    const probeJson = execFileSync(
      'ffprobe',
      ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', out1],
      { encoding: 'utf8' }
    );
    const probe = JSON.parse(probeJson) as {
      format?: { format_name?: string };
      streams?: Array<{ codec_name?: string }>;
    };
    expect(probe.format?.format_name).toContain('mp4');
    expect(probe.streams?.[0]?.codec_name).toBe('opus');
  });
});
