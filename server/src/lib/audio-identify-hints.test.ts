import { describe, expect, it } from 'bun:test';
import {
  buildWhisperHintsPrompt,
  canonicalizePersonName,
  canonicalizePersonNames,
  phoneticKey,
} from './audio-identify-hints';

describe('audio-identify-hints', () => {
  describe('phoneticKey', () => {
    it('maps common Whisper phonetic surname spellings to the same skeleton', () => {
      expect(phoneticKey('Bouldry')).toBe(phoneticKey('Baldree'));
      expect(phoneticKey('Baldry')).toBe(phoneticKey('Baldree'));
      expect(phoneticKey('Hayes')).toBe(phoneticKey('Hays'));
      expect(phoneticKey('Parsno')).toBe(phoneticKey('Parsneau'));
      expect(phoneticKey('Beers')).toBe(phoneticKey('Bierce'));
      expect(phoneticKey('Oswold')).toBe(phoneticKey('Oswald'));
    });

    it('keeps genuinely distinct surnames separate', () => {
      expect(phoneticKey('Kramer')).not.toBe(phoneticKey('Carter'));
      expect(phoneticKey('Mills')).not.toBe(phoneticKey('Baldree'));
      expect(phoneticKey('Smith')).not.toBe(phoneticKey('Jones'));
    });
  });

  describe('canonicalizePersonName & canonicalizePersonNames', () => {
    const libraryNarrators = [
      'Travis Baldree',
      'Jeff Hays',
      'Andrea Parsneau',
      'R.C. Bray',
      'Michael Kramer',
      'Kate Reading',
      'John Bierce',
    ];

    it('resolves exact case/punctuation-insensitive matches', () => {
      expect(canonicalizePersonName('r c bray', libraryNarrators)).toBe('R.C. Bray');
      expect(canonicalizePersonName('travis baldree', libraryNarrators)).toBe('Travis Baldree');
    });

    it('snaps Whisper phonetic misspellings to canonical library names', () => {
      expect(canonicalizePersonName('Travis Bouldry', libraryNarrators)).toBe('Travis Baldree');
      expect(canonicalizePersonName('Travis Baldry', libraryNarrators)).toBe('Travis Baldree');
      expect(canonicalizePersonName('Jeff Hayes', libraryNarrators)).toBe('Jeff Hays');
      expect(canonicalizePersonName('Andrea Parsno', libraryNarrators)).toBe('Andrea Parsneau');
      expect(canonicalizePersonName('John Beers', libraryNarrators)).toBe('John Bierce');
    });

    it('rejects false positives, generic labels, and ambiguous ties', () => {
      expect(canonicalizePersonName('Michael Carter', libraryNarrators)).toBe('Michael Carter');
      expect(canonicalizePersonName('Travis Mills', libraryNarrators)).toBe('Travis Mills');
      expect(canonicalizePersonName('Full Cast', libraryNarrators)).toBe('Full Cast');
      expect(canonicalizePersonName('Alex', libraryNarrators)).toBe('Alex');

      // Ambiguous tie: both candidates have identical distance (1) and phonetic key
      expect(canonicalizePersonName('Travis Baldro', ['Travis Baldre', 'Travis Baldry'])).toBe(
        'Travis Baldro'
      );
    });

    it('deduplicates canonicalized arrays', () => {
      expect(
        canonicalizePersonNames(['Travis Bouldry', 'Travis Baldree', 'Full Cast'], libraryNarrators)
      ).toEqual(['Travis Baldree', 'Full Cast']);
    });
  });

  describe('buildWhisperHintsPrompt', () => {
    it('returns null when no hints exist', () => {
      expect(buildWhisperHintsPrompt({})).toBeNull();
    });

    it('includes top narrators and book context within the 650-char budget', () => {
      const prompt = buildWhisperHintsPrompt({
        topNarrators: Array.from({ length: 60 }, (_, i) => `Narrator Name ${i}`),
        topAuthors: ['Sean Oswald', 'Brandon Sanderson'],
        bookContext: {
          title: 'Unique',
          series: 'Welcome to the Multiverse',
          authors: ['Sean Oswald'],
        },
      });
      expect(prompt).not.toBeNull();
      expect(prompt!.length).toBeLessThanOrEqual(650);
      expect(prompt).toContain('Podium Audio');
      expect(prompt).toContain('Narrator Name 0');
      expect(prompt).toContain('Book context: Unique, Welcome to the Multiverse, Sean Oswald.');
    });
  });
});
