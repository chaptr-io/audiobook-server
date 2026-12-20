import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  detectSilenceChapters,
  formatChaptersAsCue,
  formatChaptersAsText,
  formatSecToTimestamp,
  generateFfmetadataChapters,
  mapBookChaptersToTracks,
  parseFfmpegTimeSec,
  parsePlainTextChapters,
  parseSilenceDetectStderr,
  parseTimestampToSec,
} from './chapters';

describe('chapters helpers', () => {
  test('parseTimestampToSec parses HH:MM:SS, MM:SS, and plain seconds', () => {
    expect(parseTimestampToSec('01:02:03')).toBe(3723);
    expect(parseTimestampToSec('12:34.5')).toBe(754.5);
    expect(parseTimestampToSec('90')).toBe(90);
    expect(parseTimestampToSec('invalid')).toBeNull();
    expect(parseTimestampToSec('12:75')).toBeNull();
  });

  test('mapBookChaptersToTracks maps multi-track book timestamps to track-local offsets', () => {
    const tracks = [
      { id: 't1', durationSec: 100 },
      { id: 't2', durationSec: 150 },
    ];
    const { mapped, normalizedBookChapters, byTrackId } = mapBookChaptersToTracks(
      [
        { title: 'Ch 2', startSec: 120 },
        { title: 'Ch 1', startSec: 0 },
        { title: 'Ch 3', startSec: 200 },
      ],
      tracks
    );

    expect(normalizedBookChapters).toEqual([
      { title: 'Ch 1', startSec: 0, endSec: 120 },
      { title: 'Ch 2', startSec: 120, endSec: 200 },
      { title: 'Ch 3', startSec: 200, endSec: 250 },
    ]);

    expect(mapped).toEqual([
      { trackId: 't1', chapterIndex: 1, title: 'Ch 1', startSec: 0, endSec: 100 },
      { trackId: 't2', chapterIndex: 2, title: 'Ch 2', startSec: 20, endSec: 100 },
      { trackId: 't2', chapterIndex: 3, title: 'Ch 3', startSec: 100, endSec: 150 },
    ]);

    expect(byTrackId.get('t1')?.length).toBe(1);
    expect(byTrackId.get('t2')?.length).toBe(2);
  });

  test('parsePlainTextChapters and formatChaptersAsText round-trip', () => {
    const raw = `
      # Comment line
      00:00:00 Prologue
      00:05:30 - Chapter 1
      [00:12:00] Chapter 2
    `;
    const parsed = parsePlainTextChapters(raw, 1200);
    expect(parsed).toEqual([
      { title: 'Prologue', startSec: 0, endSec: 330 },
      { title: 'Chapter 1', startSec: 330, endSec: 720 },
      { title: 'Chapter 2', startSec: 720, endSec: 1200 },
    ]);
    expect(formatChaptersAsText(parsed)).toBe(
      '00:00:00 Prologue\n00:05:30 Chapter 1\n00:12:00 Chapter 2'
    );
  });

  test('formatChaptersAsCue and generateFfmetadataChapters produce valid formats', () => {
    const chs = [
      { title: 'Intro = #1', startSec: 0, endSec: 60 },
      { title: 'Part 2', startSec: 60, endSec: 120 },
    ];
    const cue = formatChaptersAsCue(chs, 'book.m4b', 'My Book');
    expect(cue).toContain('FILE "book.m4b" WAVE');
    expect(cue).toContain('TRACK 01 AUDIO');
    expect(cue).toContain('INDEX 01 01:00:00');

    const ffmeta = generateFfmetadataChapters(chs);
    expect(ffmeta).toContain(';FFMETADATA1');
    expect(ffmeta).toContain('START=0');
    expect(ffmeta).toContain('END=60000');
    expect(ffmeta).toContain('title=Intro \\= \\#1');
  });

  test('parseSilenceDetectStderr extracts silence intervals', () => {
    const stderr = [
      '[silencedetect @ 0x1] silence_start: 10.5',
      '[silencedetect @ 0x1] silence_end: 13.0 | silence_duration: 2.5',
    ].join('\n');
    expect(parseSilenceDetectStderr(stderr)).toEqual([
      { startSec: 10.5, endSec: 13.0, durationSec: 2.5 },
    ]);
  });

  test('detectSilenceChapters detects synthetic silence gap via ffmpeg', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ch-silence-'));
    const outFile = join(dir, 'test.mp3');
    try {
      // 3s tone + 2s silence + 3s tone = 8s total
      const proc = Bun.spawn(
        [
          'ffmpeg',
          '-y',
          '-v',
          'error',
          '-f',
          'lavfi',
          '-i',
          'sine=frequency=440:duration=3',
          '-f',
          'lavfi',
          '-i',
          'anullsrc=r=44100:cl=mono:d=2',
          '-f',
          'lavfi',
          '-i',
          'sine=frequency=440:duration=3',
          '-filter_complex',
          '[0:a][1:a][2:a]concat=n=3:v=0:a=1[out]',
          '-map',
          '[out]',
          '-c:a',
          'libmp3lame',
          '-b:a',
          '64k',
          outFile,
        ],
        { stdout: 'ignore', stderr: 'pipe' }
      );
      const exitCode = await proc.exited;
      expect(exitCode).toBe(0);

      const progressEvents: Array<{ percent: number; silenceCount: number }> = [];
      const res = await detectSilenceChapters([{ absPath: outFile, durationSec: 8 }], {
        noiseDb: -35,
        minSilenceSec: 1.5,
        minChapterSec: 2,
        onProgress: (p) =>
          progressEvents.push({ percent: p.percent, silenceCount: p.silenceCount }),
      });

      expect(res.silenceCount).toBeGreaterThanOrEqual(1);
      expect(res.chapters.length).toBe(2);
      expect(res.chapters[0]!.startSec).toBe(0);
      expect(res.chapters[1]!.startSec).toBeGreaterThan(3);
      expect(res.chapters[1]!.startSec).toBeLessThan(5);
      expect(progressEvents.length).toBeGreaterThanOrEqual(2);
      expect(progressEvents[progressEvents.length - 1]!.percent).toBeGreaterThanOrEqual(99);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('parseFfmpegTimeSec extracts latest timestamp from stderr chunk', () => {
    expect(parseFfmpegTimeSec('size=N/A time=00:01:23.45 bitrate=N/A')).toBeCloseTo(83.45, 2);
    expect(
      parseFfmpegTimeSec('time=00:00:10.00 speed=12x\rtime=01:02:03.50 speed=15x')
    ).toBeCloseTo(3723.5, 2);
    expect(parseFfmpegTimeSec('no time here')).toBeNull();
  });

  test('parsePlainTextChapters avoids quadratic backtracking on long spaced lines', () => {
    const start = performance.now();
    const res = parsePlainTextChapters(`a${' '.repeat(50_000)}1:23x`, 600);
    expect(res).toEqual([]);
    expect(performance.now() - start).toBeLessThan(20);
  });

  test('formatSecToTimestamp rolls over 59.9999 cleanly and parsePlainTextChapters/mapBookChaptersToTracks handle NaN and sub-ms boundaries', () => {
    expect(formatSecToTimestamp(59.9999)).toBe('00:01:00');
    expect(formatSecToTimestamp(1.9995)).toBe('00:00:02');

    expect(parsePlainTextChapters('00:00:00 Start\n05:00:00 Past', 60)).toEqual([
      { title: 'Start', startSec: 0, endSec: 60 },
    ]);
    expect(parsePlainTextChapters('00:00:00 Start', Number.NaN)).toEqual([
      { title: 'Start', startSec: 0, endSec: 0 },
    ]);

    const nanMapped = mapBookChaptersToTracks(
      [{ title: 'Ch 1', startSec: 0 }],
      [{ id: 't1', durationSec: Number.NaN }]
    );
    expect(Number.isFinite(nanMapped.mapped[0]!.endSec)).toBe(true);

    const subMs = mapBookChaptersToTracks(
      [
        { title: 'Ch 1', startSec: 0 },
        { title: 'Ch 2', startSec: 100.0004 },
      ],
      [
        { id: 't1', durationSec: 100.0004 },
        { id: 't2', durationSec: 100 },
      ]
    );
    expect(subMs.mapped[1]!.trackId).toBe('t2');
    expect(subMs.mapped[1]!.startSec).toBe(0);
  });

  test('formatChaptersAsCue collapses newlines to prevent directive injection', async () => {
    const cue = formatChaptersAsCue(
      [{ title: 'Line1\nFILE "evil.mp3" MP3\r\nLine2', startSec: 0, endSec: 60 }],
      'safe.mp3',
      'My\nBook'
    );
    const { parseCueSheet } = await import('./cue');
    const parsed = parseCueSheet(cue);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]!.filename).toBe('safe.mp3');
    expect(parsed[0]!.tracks[0]!.title).toBe('Line1 FILE "evil.mp3" MP3 Line2');
  });
});
