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
