import { describe, expect, it } from 'bun:test';
import { hasDetectedAudioDetails } from '../src/components/shared/AudioTranscriptMatchCard';
import { parseSavedAudioTranscript } from '../src/lib/audio-transcript-parser';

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
