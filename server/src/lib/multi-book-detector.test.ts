import { describe, expect, test } from 'bun:test';
import { detectMultiBookFolderAnomaly } from './multi-book-detector';

describe('detectMultiBookFolderAnomaly', () => {
  test('flags duplicate encodes with matching duration and chapter count', () => {
    const chapters = Array.from({ length: 73 }, (_, i) => ({
      title: i === 0 ? '1. Difficult Decisions' : `Chapter ${i + 1}`,
    }));
    const result = detectMultiBookFolderAnomaly([
      {
        filename: 'Ultimate Level 1 09 - Ultimate Dreams - Part 01.m4b',
        durationSec: 52_235,
        title: 'Ultimate Dreams: Ultimate Level 1, Book 9',
        chapters,
      },
      {
        filename: 'Ultimate Level 1 09 - Ultimate Dreams - Part 02.m4b',
        durationSec: 52_228,
        title: 'Ultimate Dreams: Ultimate Level 1, Book 9',
        chapters,
      },
    ]);

    expect(result).not.toBeNull();
    expect(result?.kind).toBe('duplicate_encodes');
    expect(result?.trackCount).toBe(2);
  });

  test('flags multiple books in one folder with distinct embedded titles and restarting chapters', () => {
    const result = detectMultiBookFolderAnomaly([
      {
        filename: 'Me and My Demons 01 - Part 01.m4b',
        durationSec: 34_502,
        title: 'Me and My Demons #1',
        chapters: [{ title: 'Opening Credits' }, { title: 'Chapter 1' }],
      },
      {
        filename: 'Me and My Demons 01 - Part 02.m4b',
        durationSec: 35_294,
        title: 'Me and My Demons #2',
        chapters: [{ title: 'Opening Credits' }, { title: 'Chapter 1' }],
      },
      {
        filename: 'Me and My Demons 01 - Part 03.m4b',
        durationSec: 33_645,
        title: 'Me and My Demons #3',
        chapters: [{ title: 'Opening Credits' }, { title: 'Chapter 1' }],
      },
    ]);

    expect(result).not.toBeNull();
    expect(result?.kind).toBe('multiple_books');
    expect(result?.trackCount).toBe(3);
  });

  test('classifies distinct series books with similar durations as multiple_books, not duplicate_encodes', () => {
    const result = detectMultiBookFolderAnomaly([
      {
        filename: 'Starship Bandits 01 - Part 01.m4b',
        durationSec: 33_960,
        title: 'Starship Bandits: Starship Bandits, Book 1',
        chapters: Array.from({ length: 42 }, (_, i) => ({ title: `Chapter ${i + 1}` })),
      },
      {
        filename: 'Starship Bandits 01 - Part 03.m4b',
        durationSec: 33_660,
        title: 'War Tide: Starship Bandits, Book 4',
        chapters: Array.from({ length: 42 }, (_, i) => ({ title: `Chapter ${i + 1}` })),
      },
    ]);

    expect(result).not.toBeNull();
    expect(result?.kind).toBe('multiple_books');
  });

  test('does NOT flag legitimate GraphicAudio multi-part single books', () => {
    const result = detectMultiBookFolderAnomaly([
      {
        filename: 'The Hero of Ages - Part 01.m4b',
        durationSec: 27_060,
        title: 'MISTBORN0301',
        chapters: [{ title: 'Chapter 1' }],
      },
      {
        filename: 'The Hero of Ages - Part 02.m4b',
        durationSec: 25_560,
        title: 'MISTBORN0302',
        chapters: [{ title: 'Chapter 1' }],
      },
      {
        filename: 'The Hero of Ages - Part 03.m4b',
        durationSec: 26_280,
        title: 'MISTBORN0303',
        chapters: [{ title: 'Chapter 1' }],
      },
    ]);

    expect(result).toBeNull();
  });

  test('does NOT flag legitimate Part 1 / Part 2 single books', () => {
    const result = detectMultiBookFolderAnomaly([
      {
        filename: 'Worth the Candle 02 - Part 01.m4a',
        durationSec: 33_840,
        title: 'Worth the Candle: Trust and Consequences Part 1: Worth the Candle, Book 2',
        chapters: [{ title: 'Chapter 1' }],
      },
      {
        filename: 'Worth the Candle 02 - Part 02.m4a',
        durationSec: 31_260,
        title: 'Worth the Candle: Trust and Consequences Part 2: Worth the Candle, Book 2',
        chapters: [{ title: 'Chapter 1' }],
      },
    ]);

    expect(result).toBeNull();
  });

  test('does NOT flag multi-chapter MP3 audiobooks', () => {
    const tracks = Array.from({ length: 30 }, (_, i) => ({
      filename: `Chapter ${String(i + 1).padStart(2, '0')}.mp3`,
      durationSec: 1_800,
      title: `Chapter ${i + 1}`,
      chapters: [],
    }));
    expect(detectMultiBookFolderAnomaly(tracks)).toBeNull();
  });

  test('does NOT flag single-track books', () => {
    expect(
      detectMultiBookFolderAnomaly([
        {
          filename: 'Book 1.m4b',
          durationSec: 40_000,
          title: 'Book 1',
          chapters: [{ title: 'Chapter 1' }],
        },
      ])
    ).toBeNull();
  });

  test('flags shorter works (e.g. short stories) in one folder when embedded album tags are distinct', () => {
    const result = detectMultiBookFolderAnomaly([
      {
        filename: 'Alien Animal Encounters.mp3',
        durationSec: 780,
        title: 'Alien Animal Encounters',
        album: 'Escape Pod EP 032',
        chapters: [],
      },
      {
        filename: 'Judge Sn Goes Golfing.mp3',
        durationSec: 2_100,
        title: 'Judge Sn Goes Golfing',
        album: 'Judge Sn Goes Golfing',
        chapters: [],
      },
      {
        filename: 'Muse of Fire.mp3',
        durationSec: 3_300,
        title: 'Muse of Fire',
        album: 'Muse of Fire',
        chapters: [],
      },
    ]);

    expect(result).not.toBeNull();
    expect(result?.kind).toBe('multiple_books');
    expect(result?.trackCount).toBe(3);
  });

  test('does NOT flag multi-disc shorter MP3 book whose album tags only differ by Disc/Part suffix', () => {
    const result = detectMultiBookFolderAnomaly([
      {
        filename: 'Track A.mp3',
        durationSec: 2_400,
        title: 'Chapter 1',
        album: 'The Martian - Disc 1',
        chapters: [],
      },
      {
        filename: 'Track B.mp3',
        durationSec: 2_400,
        title: 'Chapter 2',
        album: 'The Martian - Disc 2',
        chapters: [],
      },
    ]);

    expect(result).toBeNull();
  });
});
