import { afterEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildCueChaptersForTrack,
  cueReferencesAnyFilename,
  parseCueSheet,
  resolveCueChaptersForTracks,
  rewriteCueFileReferences,
} from '../src/lib/cue';

describe('CUE Sheet Parser & Rewriter', () => {
  const tempDirs: string[] = [];

  function makeTempDir(): string {
    const dir = mkdtempSync(join(tmpdir(), 'cue-test-'));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) rmSync(dir, { recursive: true, force: true });
    }
  });

  it('parses single-file CUE with BOM, CRLF, escaped quotes, MM>=100, 75fps, INDEX 00 fallback, and ignores non-AUDIO tracks & book metadata', () => {
    const cueText =
      '\uFEFF' +
      [
        'REM GENRE Audiobook',
        'REM DATE 2024',
        'PERFORMER "Book Author"',
        'TITLE "Ignored Book Title"',
        'FILE "My \\"Book\\".mp3" MP3',
        '  TRACK 01 DATA',
        '    TITLE "Data Track"',
        '    INDEX 01 00:00:00',
        '  TRACK 02 AUDIO',
        '    TITLE "Prologue: \\"Awakening\\""',
        '    INDEX 00 00:00:00',
        '    INDEX 01 00:02:00',
        '  TRACK 03 AUDIO',
        '    INDEX 00 125:30:37',
        '  TRACK 04 AUDIO',
        '    TITLE Unquoted Chapter Title',
        '    INDEX 01 130:00:00',
      ].join('\r\n');

    const parsed = parseCueSheet(cueText);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]!.filename).toBe('My "Book".mp3');
    expect(parsed[0]!.tracks).toEqual([
      {
        trackNumber: 2,
        title: 'Prologue: "Awakening"',
        startSec: 2,
      },
      {
        trackNumber: 3,
        title: 'Chapter 2',
        startSec: 7530.493, // 125*60 + 30 + 37/75
      },
      {
        trackNumber: 4,
        title: 'Unquoted Chapter Title',
        startSec: 7800,
      },
    ]);
  });

  it('parses multi-file CUE sheets', () => {
    const cueText = [
      'FILE "01 - Part 1.mp3" MP3',
      '  TRACK 01 AUDIO',
      '    TITLE "Chapter 1"',
      '    INDEX 01 00:00:00',
      '  TRACK 02 AUDIO',
      '    TITLE "Chapter 2"',
      '    INDEX 01 05:00:00',
      'FILE "02 - Part 2.mp3" MP3',
      '  TRACK 03 AUDIO',
      '    TITLE "Chapter 3"',
      '    INDEX 01 00:00:00',
    ].join('\n');

    const parsed = parseCueSheet(cueText);
    expect(parsed).toHaveLength(2);
    expect(parsed[0]!.filename).toBe('01 - Part 1.mp3');
    expect(parsed[0]!.tracks).toHaveLength(2);
    expect(parsed[1]!.filename).toBe('02 - Part 2.mp3');
    expect(parsed[1]!.tracks).toHaveLength(1);
  });

  it('builds chapters bounded by trackDurationSec and drops out-of-range tracks', () => {
    const chapters = buildCueChaptersForTrack(
      [
        { trackNumber: 1, title: 'Intro', startSec: 0 },
        { trackNumber: 2, title: 'Ch 1', startSec: 12.5 },
        { trackNumber: 3, title: 'Out of bounds', startSec: 60 },
      ],
      45.2
    );

    expect(chapters).toEqual([
      { index: 0, title: 'Intro', startSec: 0, endSec: 12.5 },
      { index: 1, title: 'Ch 1', startSec: 12.5, endSec: 45.2 },
    ]);
  });

  it('resolves chapters by exact basename and single-FILE stem fallback', async () => {
    const dir = makeTempDir();
    const cueExact = join(dir, 'album.cue');
    writeFileSync(
      cueExact,
      [
        'FILE "Track 01.mp3" MP3',
        '  TRACK 01 AUDIO',
        '    TITLE "Exact 1"',
        '    INDEX 01 00:00:00',
        'FILE "Track 02.mp3" MP3',
        '  TRACK 02 AUDIO',
        '    TITLE "Exact 2"',
        '    INDEX 01 00:00:00',
      ].join('\n')
    );

    const dir2 = makeTempDir();
    const cueConverted = join(dir2, 'ConvertedBook.cue');
    writeFileSync(
      cueConverted,
      [
        'FILE "ConvertedBook.wav" WAVE',
        '  TRACK 01 AUDIO',
        '    TITLE "Opening"',
        '    INDEX 01 00:00:00',
        '  TRACK 02 AUDIO',
        '    TITLE "Middle"',
        '    INDEX 01 00:10:00',
      ].join('\n')
    );

    const resolved = await resolveCueChaptersForTracks(
      [cueExact, cueConverted],
      [
        { id: 't1', absPath: join(dir, 'Track 01.mp3'), filename: 'Track 01.mp3', durationSec: 30 },
        { id: 't2', absPath: join(dir, 'Track 02.mp3'), filename: 'Track 02.mp3', durationSec: 40 },
        {
          id: 't3',
          absPath: join(dir2, 'ConvertedBook.m4b'),
          filename: 'ConvertedBook.m4b',
          durationSec: 25,
        },
      ]
    );

    expect(resolved.get('t1')).toEqual([{ index: 0, title: 'Exact 1', startSec: 0, endSec: 30 }]);
    expect(resolved.get('t2')).toEqual([{ index: 0, title: 'Exact 2', startSec: 0, endSec: 40 }]);
    expect(resolved.get('t3')).toEqual([
      { index: 0, title: 'Opening', startSec: 0, endSec: 10 },
      { index: 1, title: 'Middle', startSec: 10, endSec: 25 },
    ]);
  });

  it('rewrites FILE references while preserving BOM, CRLF, format tokens, and returns false when unchanged', () => {
    const dir = makeTempDir();
    const cuePath = join(dir, 'Book.cue');
    const original =
      '\uFEFF' +
      [
        'TITLE "Test"',
        'FILE "Old Name.mp3" MP3',
        '  TRACK 01 AUDIO',
        '    TITLE "Ch 1"',
        '    INDEX 01 00:00:00',
        'FILE Unchanged.mp3 MP3',
        '  TRACK 02 AUDIO',
        '    TITLE "Ch 2"',
        '    INDEX 01 00:00:00',
      ].join('\r\n');
    writeFileSync(cuePath, original, 'utf8');

    expect(cueReferencesAnyFilename(cuePath, new Set(['old name.mp3']))).toBe(true);
    expect(cueReferencesAnyFilename(cuePath, new Set(['other.mp3']))).toBe(false);

    const changed = rewriteCueFileReferences(
      cuePath,
      new Map([['old name.mp3', '01 - New Name.mp3']])
    );
    expect(changed).toBe(true);

    const updated = readFileSync(cuePath, 'utf8');
    expect(updated.startsWith('\uFEFF')).toBe(true);
    expect(updated.includes('\r\n')).toBe(true);
    expect(updated).toContain('FILE "01 - New Name.mp3" MP3');
    expect(updated).toContain('FILE Unchanged.mp3 MP3');

    const secondPass = rewriteCueFileReferences(
      cuePath,
      new Map([['old name.mp3', '01 - New Name.mp3']])
    );
    expect(secondPass).toBe(false);
  });

  it('handles unterminated quoted FILE and TITLE lines with many backslashes without ReDoS', () => {
    const evilCue = `FILE "${'\\'.repeat(1000)}\nTITLE "${'\\'.repeat(1000)}`;
    const start = performance.now();
    const parsed = parseCueSheet(evilCue);
    const elapsedMs = performance.now() - start;
    expect(parsed).toEqual([]);
    expect(elapsedMs).toBeLessThan(50);
  });

  it('decodes UTF-16LE BOM and Windows-1252 CUE files and preserves Windows backslashes on rewrite', async () => {
    const dir = makeTempDir();
    const winCue = join(dir, 'Win.cue');
    const winContent = [
      'FILE "CD1\\old.mp3" MP3',
      '  TRACK 01 AUDIO',
      '    TITLE "Café"',
      '    INDEX 01 00:00:00',
    ].join('\r\n');
    // UTF-16LE BOM + payload
    const leBytes = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(winContent, 'utf16le')]);
    writeFileSync(winCue, leBytes);

    const resolved = await resolveCueChaptersForTracks(
      [winCue],
      [{ id: 't1', absPath: join(dir, 'old.mp3'), filename: 'old.mp3', durationSec: 100 }]
    );
    expect(resolved.get('t1')?.[0]?.title).toBe('Café');

    const changed = rewriteCueFileReferences(winCue, new Map([['old.mp3', 'new.mp3']]));
    expect(changed).toBe(true);
    const rewritten = readFileSync(winCue, 'utf8');
    expect(rewritten).toContain('FILE "CD1\\new.mp3" MP3');
    expect(rewritten).not.toContain('CD1\\\\new.mp3');
  });
});
