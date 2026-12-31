import { describe, expect, it } from 'bun:test';
import {
  hasDetectedAudioDetails,
  parseSavedAudioTranscript,
  repairWhisperMidWordBreaks,
} from '../src/lib/audio-transcript-parser';

describe('parseSavedAudioTranscript', () => {
  it('extracts title, author, narrator, publisher, and unabridged from saved Audible intro', () => {
    const parsed = parseSavedAudioTranscript(
      'This is Audible. Warbreaker by Brandon Sanderson. This unabridged recording is narrated by James Yaegashi and directed by David Millon.'
    );
    expect(parsed.title).toBe('Warbreaker');
    expect(parsed.authors).toEqual(['Brandon Sanderson']);
    expect(parsed.narrators).toEqual(['James Yaegashi']);
    expect(parsed.publisher).toBe('Audible');
    expect(parsed.abridged).toBe(false);
    expect(hasDetectedAudioDetails(parsed)).toBe(true);
  });

  it('strips series clauses from title, normalizes lowercase fields to title case, and stops narrator before unpunctuated Whisper headings or prose', () => {
    const parsed = parseSavedAudioTranscript(
      'podium audio presents the city that would eat the world book one of more gods than stars written by John Beers performed by Robin Miles act one the map devours the territory chapter one the murdered god Thea was chiseling a particularly bitey mimic'
    );
    expect(parsed.publisher).toBe('Podium Audio');
    expect(parsed.title).toBe('The City That Would Eat the World');
    expect(parsed.authors).toEqual(['John Beers']);
    expect(parsed.narrators).toEqual(['Robin Miles']);
    expect(parsed.series).toBe('More Gods Than Stars');
    expect(parsed.seriesIndex).toBe('1');

    const capitalizedHeading = parseSavedAudioTranscript(
      'Podium Audio presents The City That Would Eat the World Book One of More Gods Than Stars written by John Bierce performed by Robin Miles Act One The Map Devours The Territory'
    );
    expect(capitalizedHeading.title).toBe('The City That Would Eat the World');
    expect(capitalizedHeading.narrators).toEqual(['Robin Miles']);

    const proseAfterNarrator = parseSavedAudioTranscript(
      'Tantor Audio presents Mistborn written by Brandon Sanderson narrated by Michael Kramer and Kate Reading she walked quietly across the courtyard'
    );
    expect(proseAfterNarrator.narrators).toEqual(['Michael Kramer', 'Kate Reading']);
  });

  it('strips outro lead-in phrases from title and extracts sign-off narrator and production copyright publisher', () => {
    const parsed = parseSavedAudioTranscript(
      "Lies of the Beholder. A Stephen Leed story. CHAPTER I So, JC said, hands on hips. This is Oliver Wyman. We hope you've enjoyed Legion, the many lives of Stephen Leeds by Brandon Sanderson, a Macmillan audio production from Tor Books, post-production by John Marshall Media, text copyright 2018 by Dragonsteel Entertainment LLC, production copyright 2018 by Macmillan Audio. All rights reserved. Audible hopes you've enjoyed this program."
    );
    expect(parsed.title).toBe('Legion, the many lives of Stephen Leeds');
    expect(parsed.authors).toEqual(['Brandon Sanderson']);
    expect(parsed.narrators).toEqual(['Oliver Wyman']);
    expect(parsed.publisher).toBe('Macmillan Audio');
    expect(parsed.publishedYear).toBe(2018);

    const thankYouOutro = parseSavedAudioTranscript(
      'Thank you for listening to the unabridged audiobook of Warbreaker by Brandon Sanderson, a Recorded Books production.'
    );
    expect(thankYouOutro.title).toBe('Warbreaker');
    expect(thankYouOutro.authors).toEqual(['Brandon Sanderson']);
    expect(thankYouOutro.publisher).toBe('Recorded Books');
    expect(thankYouOutro.abridged).toBe(false);
  });

  it('rejoins whisper.cpp mid-word line breaks in saved transcripts without merging ordinary line breaks', () => {
    const savedWhisperTranscript =
      'Podium Audio presents Unique, Book 12 of Welcome to the\n' +
      ' Multiverse, written by Sean Oswald, performed by Travis B\n' +
      'ouldry.\n' +
      ' The story so far.';
    const parsed = parseSavedAudioTranscript(savedWhisperTranscript);
    expect(parsed.title).toBe('Unique');
    expect(parsed.authors).toEqual(['Sean Oswald']);
    expect(parsed.narrators).toEqual(['Travis Bouldry']);
    expect(parsed.series).toBe('Welcome to the Multiverse');
    expect(parsed.seriesIndex).toBe('12');
    expect(parsed.publisher).toBe('Podium Audio');

    const plainLines =
      'Podium Audio presents Unique\nwritten by Sean Oswald\nnarrated by Travis Baldree.';
    expect(repairWhisperMidWordBreaks(plainLines)).toBe(plainLines);
    const parsedPlain = parseSavedAudioTranscript(plainLines);
    expect(parsedPlain.authors).toEqual(['Sean Oswald']);
    expect(parsedPlain.narrators).toEqual(['Travis Baldree']);

    const canonicalized = parseSavedAudioTranscript(savedWhisperTranscript, {
      knownNarrators: ['Travis Baldree', 'Jeff Hays', 'Andrea Parsneau'],
      knownAuthors: ['Sean Oswald'],
    });
    expect(canonicalized.narrators).toEqual(['Travis Baldree']);
    expect(canonicalized.authors).toEqual(['Sean Oswald']);
  });

  it('preserves author/narrator initials and does not bleed "This is Audible." into "<Publisher> presents"', () => {
    const steelWorldTranscript =
      'This is Audible.\n Audible Frontiers presents Steel World. Written by B.V.\nLarson.\n Narrated by Mark Boyett.\n Only the dead have seen the end of war. Plato. Chapter\nOne.';
    const parsed = parseSavedAudioTranscript(steelWorldTranscript);
    expect(parsed.title).toBe('Steel World');
    expect(parsed.authors).toEqual(['B.V. Larson']);
    expect(parsed.narrators).toEqual(['Mark Boyett']);
    expect(parsed.publisher).toBe('Audible Frontiers');

    const canonicalized = parseSavedAudioTranscript(steelWorldTranscript, {
      knownAuthors: ['B. V. Larson'],
      knownNarrators: ['Mark Boyett'],
    });
    expect(canonicalized.authors).toEqual(['B. V. Larson']);

    const spacedInitials = parseSavedAudioTranscript(
      'This is Audible. W.F. Howes presents The Hobbit. Written by J. R. R. Tolkien. Narrated by R.C. Bray. Chapter One.'
    );
    expect(spacedInitials.publisher).toBe('W.F. Howes');
    expect(spacedInitials.title).toBe('The Hobbit');
    expect(spacedInitials.authors).toEqual(['J. R. R. Tolkien']);
    expect(spacedInitials.narrators).toEqual(['R.C. Bray']);
  });

  it('returns false from hasDetectedAudioDetails when no credits were detected', () => {
    expect(hasDetectedAudioDetails(null)).toBe(false);
    expect(
      hasDetectedAudioDetails({
        transcript: 'Just music',
        title: null,
        subtitle: null,
        authors: [],
        narrators: [],
        series: null,
        seriesIndex: null,
        publisher: null,
        publishedYear: null,
        dramatized: null,
        abridged: null,
        provider: 'openai_compatible',
        model: 'whisper-1',
        elapsedMs: 0,
      })
    ).toBe(false);
  });
});
