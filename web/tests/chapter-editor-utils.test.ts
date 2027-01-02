import { describe, expect, it } from 'bun:test';
import {
  buildCueExport,
  findPlayingChapterLocalId,
  formatSecInput,
  parseTimeInput,
  resolveTrackForBookTimestamp,
  serializeChapterRows,
} from '../src/components/book-detail/chapter-editor/chapter-editor-utils';
import type { BookDetail } from '../src/types/api';

describe('chapter-editor-utils', () => {
  it('formats and parses HH:MM:SS, MM:SS, and raw seconds accurately', () => {
    expect(formatSecInput(0)).toBe('00:00:00');
    expect(formatSecInput(3661.9)).toBe('01:01:01');
    expect(formatSecInput(-5)).toBe('00:00:00');
    expect(formatSecInput(Number.NaN)).toBe('00:00:00');

    expect(parseTimeInput('01:02:03')).toBe(3723);
    expect(parseTimeInput('01:02:03.5')).toBe(3723.5);
    expect(parseTimeInput('12:30')).toBe(750);
    expect(parseTimeInput('95.25')).toBe(95.25);
    expect(parseTimeInput('')).toBeNull();
    expect(parseTimeInput('01:60:00')).toBeNull();
    expect(parseTimeInput('01:59:60')).toBeNull();
    expect(parseTimeInput('abc')).toBeNull();
  });

  it('builds escaped CUE sheet exports for MP3 and non-MP3 files', () => {
    const cue = buildCueExport(
      [
        { localId: '1', title: 'Intro "Part 1"', startSec: 0, startText: '00:00:00' },
        { localId: '2', title: '', startSec: 65.5, startText: '00:01:05.5' },
      ],
      'book.mp3',
      'My \\ Book'
    );
    expect(cue).toContain('TITLE "My \\\\ Book"');
    expect(cue).toContain('FILE "book.mp3" MP3');
    expect(cue).toContain('TITLE "Intro \\"Part 1\\""');
    expect(cue).toContain('INDEX 01 00:00:00');
    expect(cue).toContain('TITLE "Chapter 2"');
    expect(cue).toContain('INDEX 01 01:05:38');

    expect(buildCueExport([], 'book.m4b', 'Test')).toContain('FILE "book.m4b" WAVE');
  });

  it('resolves playing chapter ID and track offsets for multi-track books', () => {
    const rows = [
      { localId: 'a', title: 'Ch 1', startSec: 0, startText: '00:00:00' },
      { localId: 'b', title: 'Ch 2', startSec: 120, startText: '00:02:00' },
    ];
    expect(findPlayingChapterLocalId(rows, 50)).toBe('a');
    expect(findPlayingChapterLocalId(rows, 119.95)).toBe('b');
    expect(findPlayingChapterLocalId(rows, -1)).toBeNull();

    const tracks = [
      { id: 't1', durationSec: 100, streamUrl: '/s/1' },
      { id: 't2', durationSec: 200, streamUrl: '/s/2' },
    ] as BookDetail['tracks'];

    expect(resolveTrackForBookTimestamp([], 10)).toBeNull();
    expect(resolveTrackForBookTimestamp(tracks, 40)).toEqual({
      track: tracks[0]!,
      trackOffsetSec: 0,
      localPosSec: 40,
    });
    expect(resolveTrackForBookTimestamp(tracks, 150)).toEqual({
      track: tracks[1]!,
      trackOffsetSec: 100,
      localPosSec: 50,
    });
    expect(resolveTrackForBookTimestamp(tracks, 999)).toEqual({
      track: tracks[1]!,
      trackOffsetSec: 100,
      localPosSec: 200,
    });
  });

  it('serializes trimmed chapter titles and start timestamps for dirty comparison', () => {
    expect(
      serializeChapterRows([
        { localId: '1', title: ' Ch 1 ', startSec: 0, startText: ' 00:00:00 ' },
      ])
    ).toBe(
      serializeChapterRows([{ localId: '2', title: 'Ch 1', startSec: 0, startText: '00:00:00' }])
    );
  });
});
