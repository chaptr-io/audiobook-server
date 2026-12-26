import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  detectSilenceChapters,
  generateFfmetadataChapters,
  mapBookChaptersToTracks,
  parseFfmpegTimeSec,
  parsePlainTextChapters,
  parseSilenceDetectLine,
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

  test('parsePlainTextChapters parses common formats', () => {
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
  });

  test('generateFfmetadataChapters escapes special characters and produces valid metadata', () => {
    const chs = [
      { title: 'Intro = #1', startSec: 0, endSec: 60 },
      { title: 'Part 2', startSec: 60, endSec: 120 },
    ];
    const ffmeta = generateFfmetadataChapters(chs);
    expect(ffmeta).toContain(';FFMETADATA1');
    expect(ffmeta).toContain('START=0');
    expect(ffmeta).toContain('END=60000');
    expect(ffmeta).toContain('title=Intro \\= \\#1');
  });

  test('parseSilenceDetectLine extracts standard and scientific-notation silence intervals', () => {
    const lines = [
      '[silencedetect @ 0x1] silence_start: 1.5e-05',
      '[silencedetect @ 0x1] silence_end: 2.5e-05 | silence_duration: 1.0e-05',
      '[silencedetect @ 0x1] silence_start: 10.5',
      '[silencedetect @ 0x1] silence_end: 13.0 | silence_duration: 2.5',
    ];
    let pending: number | null = null;
    const intervals = [];
    for (const line of lines) {
      const res = parseSilenceDetectLine(line, pending);
      pending = res.pendingStart;
      if (res.interval) intervals.push(res.interval);
    }
    expect(intervals).toEqual([
      { startSec: 0, endSec: 0, durationSec: 0 },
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

  test('parsePlainTextChapters and mapBookChaptersToTracks handle NaN and sub-ms boundaries', () => {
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

  test('mapBookChaptersToTracks snaps ms-rounded boundary timestamps onto the next track', () => {
    const res = mapBookChaptersToTracks(
      [
        { title: 'Ch 1', startSec: 0 },
        { title: 'Ch 2', startSec: 100 },
      ],
      [
        { id: 't1', durationSec: 100.0004 },
        { id: 't2', durationSec: 100 },
      ]
    );
    expect(res.mapped).toEqual([
      { trackId: 't1', chapterIndex: 1, title: 'Ch 1', startSec: 0, endSec: 100 },
      { trackId: 't2', chapterIndex: 2, title: 'Ch 2', startSec: 0, endSec: 100 },
    ]);
    expect(res.byTrackId.get('t1')).toEqual([
      { index: 1, title: 'Ch 1', startSec: 0, endSec: 100 },
    ]);
    expect(res.byTrackId.get('t2')).toEqual([
      { index: 1, title: 'Ch 2', startSec: 0, endSec: 100 },
    ]);
  });

  test('mapBookChaptersToTracks snaps 5-50ms MP3-frame drift only when chapter crosses into next track', () => {
    const crossing = mapBookChaptersToTracks(
      [
        { title: 'Ch 1', startSec: 0 },
        { title: 'Ch 2', startSec: 99.98 },
      ],
      [
        { id: 't1', durationSec: 100 },
        { id: 't2', durationSec: 100 },
      ]
    );
    expect(crossing.mapped).toEqual([
      { trackId: 't1', chapterIndex: 1, title: 'Ch 1', startSec: 0, endSec: 99.98 },
      { trackId: 't2', chapterIndex: 2, title: 'Ch 2', startSec: 0, endSec: 100 },
    ]);

    const contained = mapBookChaptersToTracks(
      [
        { title: 'Ch 1', startSec: 0 },
        { title: 'Short Marker', startSec: 99.98 },
        { title: 'Ch 2', startSec: 99.99 },
      ],
      [
        { id: 't1', durationSec: 100 },
        { id: 't2', durationSec: 100 },
      ]
    );
    expect(contained.mapped[1]!.trackId).toBe('t1');
    expect(contained.mapped[1]!.startSec).toBe(99.98);
    expect(contained.mapped[2]!.trackId).toBe('t2');
    expect(contained.mapped[2]!.startSec).toBe(0);
  });

  test('mapBookChaptersToTracks drops out-of-range chapters instead of clamping to 0s ghosts', () => {
    const res = mapBookChaptersToTracks(
      [
        { title: 'Ch 1', startSec: 0 },
        { title: 'Ch 2', startSec: 60 },
        { title: 'Exact End Ghost', startSec: 119.999 },
        { title: 'Past End 1', startSec: 120 },
        { title: 'Past End 2', startSec: 500 },
      ],
      [{ id: 't1', durationSec: 120 }]
    );
    expect(res.normalizedBookChapters).toEqual([
      { title: 'Ch 1', startSec: 0, endSec: 60 },
      { title: 'Ch 2', startSec: 60, endSec: 120 },
    ]);
    expect(res.mapped).toHaveLength(2);
  });

  test('generateFfmetadataChapters sorts unsorted chapters by startSec ascending', () => {
    const ffmeta = generateFfmetadataChapters([
      { title: 'Third', startSec: 120, endSec: 180 },
      { title: 'First', startSec: 0, endSec: 60 },
      { title: 'Second', startSec: 60, endSec: 120 },
    ]);
    const titles = [...ffmeta.matchAll(/^title=(.+)$/gm)].map((m) => m[1]);
    expect(titles).toEqual(['First', 'Second', 'Third']);
  });
});
