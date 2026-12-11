import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AUDIO_EXTENSIONS, getMimeTypeForExt, isAudioExtension } from '../lib/audio-formats';
import { probeAudioFile } from '../lib/ffprobe';
import {
  buildAudioCodecArgs,
  buildConcatList,
  buildFfmetadata,
  canStreamCopyToM4b,
  parseFfmpegProgressLine,
} from './audio-converter';

describe('audio-formats', () => {
  test('supports mp3, m4b, m4a, ogg, and opus', () => {
    for (const ext of ['.mp3', '.m4b', '.m4a', '.ogg', '.opus']) {
      expect(AUDIO_EXTENSIONS.has(ext)).toBe(true);
      expect(isAudioExtension(ext)).toBe(true);
      expect(isAudioExtension(ext.toUpperCase())).toBe(true);
    }
    expect(isAudioExtension('.txt')).toBe(false);
  });

  test('maps extensions to expected MIME types', () => {
    expect(getMimeTypeForExt('.mp3')).toBe('audio/mpeg');
    expect(getMimeTypeForExt('.m4b')).toBe('audio/mp4');
    expect(getMimeTypeForExt('.m4a')).toBe('audio/mp4');
    expect(getMimeTypeForExt('.ogg')).toBe('audio/ogg');
    expect(getMimeTypeForExt('.opus')).toBe('audio/opus');
    expect(getMimeTypeForExt('.unknown')).toBe('application/octet-stream');
  });
});

describe('audio-converter helpers', () => {
  test('buildFfmetadata escapes special characters and writes chapters', () => {
    const out = buildFfmetadata({ title: 'Book=1; Test', author: 'Jane #Doe', album: 'Series' }, [
      { title: 'Chapter 1', startSec: 0, endSec: 60.5 },
      { title: 'Chapter 2', startSec: 60.5, endSec: 120 },
    ]);
    expect(out).toContain(';FFMETADATA1');
    expect(out).toContain('title=Book\\=1\\; Test');
    expect(out).toContain('artist=Jane \\#Doe');
    expect(out).toContain('[CHAPTER]');
    expect(out).toContain('START=0');
    expect(out).toContain('END=60500');
    expect(out).toContain('title=Chapter 1');
    expect(out).toContain('START=60500');
    expect(out).toContain('END=120000');
  });

  test('buildConcatList escapes single quotes', () => {
    const list = buildConcatList(["/audiobooks/Ender's Game/01.mp3", '/audiobooks/02.mp3']);
    expect(list).toContain("file '/audiobooks/Ender'\\''s Game/01.mp3'");
    expect(list).toContain("file '/audiobooks/02.mp3'");
  });

  test('parseFfmpegProgressLine computes 0..0.99 fraction', () => {
    expect(parseFfmpegProgressLine('out_time_us=30000000', 60)).toBeCloseTo(0.5, 4);
    expect(parseFfmpegProgressLine('out_time_us=999000000', 60)).toBe(0.99);
    expect(parseFfmpegProgressLine('bitrate=64kbits/s', 60)).toBeNull();
  });

  test('canStreamCopyToM4b detects uniform AAC inputs', () => {
    expect(canStreamCopyToM4b([{ codec: 'aac', filename: '01.m4b' }])).toBe(true);
    expect(canStreamCopyToM4b([{ codec: 'mp3', filename: '01.mp3' }])).toBe(false);
    expect(
      canStreamCopyToM4b([
        { codec: 'aac', filename: '01.m4a' },
        { codec: 'mp3', filename: '02.mp3' },
      ])
    ).toBe(false);
  });

  test('buildAudioCodecArgs produces expected FFmpeg flags', () => {
    expect(buildAudioCodecArgs({ format: 'm4b', bitrate: 'auto', allowStreamCopy: true })).toEqual([
      '-c:a',
      'copy',
      '-movflags',
      '+faststart',
      '-f',
      'mp4',
    ]);

    expect(buildAudioCodecArgs({ format: 'm4b', bitrate: '96k', allowStreamCopy: false })).toEqual([
      '-c:a',
      'aac',
      '-b:a',
      '96k',
      '-movflags',
      '+faststart',
      '-f',
      'mp4',
    ]);

    expect(buildAudioCodecArgs({ format: 'opus', bitrate: '32k', mono: true })).toEqual([
      '-c:a',
      'libopus',
      '-b:a',
      '32k',
      '-vbr',
      'on',
      '-application',
      'audio',
      '-ac',
      '1',
      '-f',
      'ogg',
    ]);
  });

  test('probeAudioFile extracts channels, channelLayout, and sampleRate for mono and stereo', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'audiobook-probe-ch-'));
    try {
      const monoPath = join(dir, 'mono.m4a');
      const stereoPath = join(dir, 'stereo.m4a');

      const makeClip = (outPath: string, channels: number) =>
        Bun.spawnSync([
          'ffmpeg',
          '-y',
          '-f',
          'lavfi',
          '-i',
          `sine=frequency=440:duration=0.5`,
          '-ac',
          String(channels),
          '-ar',
          '44100',
          '-c:a',
          'aac',
          '-b:a',
          '64k',
          outPath,
        ]);

      const r1 = makeClip(monoPath, 1);
      const r2 = makeClip(stereoPath, 2);
      if (r1.exitCode !== 0 || r2.exitCode !== 0) {
        return; // ffmpeg unavailable in environment
      }

      const monoProbe = await probeAudioFile(monoPath);
      expect(monoProbe.channels).toBe(1);
      expect(monoProbe.channelLayout).toBe('mono');
      expect(monoProbe.sampleRate).toBe(44100);

      const stereoProbe = await probeAudioFile(stereoPath);
      expect(stereoProbe.channels).toBe(2);
      expect(stereoProbe.channelLayout).toBe('stereo');
      expect(stereoProbe.sampleRate).toBe(44100);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
