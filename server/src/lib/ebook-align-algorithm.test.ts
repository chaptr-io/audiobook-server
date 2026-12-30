import { describe, expect, it } from 'bun:test';
import { alignTranscriptToEpubSentences } from './ebook-align-algorithm';
import type { EpubExtractedSentence } from './epub-text-extract';

describe('ebook-align-algorithm', () => {
  it('aligns Whisper segments to EPUB sentences while ignoring opening credits', () => {
    const sentences: EpubExtractedSentence[] = [
      {
        spineIndex: 0,
        href: 'ch1.xhtml',
        charStart: 0,
        charEnd: 38,
        text: 'We all live on balls of dirt today.',
      },
      {
        spineIndex: 0,
        href: 'ch1.xhtml',
        charStart: 39,
        charEnd: 88,
        text: 'Rocky planets form around relatively stable stars.',
      },
      {
        spineIndex: 0,
        href: 'ch1.xhtml',
        charStart: 89,
        charEnd: 141,
        text: 'Gazing out into the evening sky made him think.',
      },
    ];

    const segments = [
      { startSec: 0, endSec: 5, text: 'Audible presents Rogue World narrated by Mark Boyett.' },
      { startSec: 6, endSec: 10, text: 'We all live on balls of dirt today.' },
      { startSec: 10.5, endSec: 16, text: 'Rocky planets form around relatively stable stars.' },
      { startSec: 16.5, endSec: 21, text: 'Gazing out into the evening sky made him think.' },
      { startSec: 22, endSec: 25, text: 'This has been an Audible production.' },
    ];

    const map = alignTranscriptToEpubSentences({
      bookId: 'book-1',
      versionId: 'v-1',
      ebookSha256: 'abc123',
      sentences,
      segments,
    });

    expect(map.version).toBe(1);
    expect(map.cues.length).toBe(3);
    expect(map.matchedRatio).toBe(1);
    expect(map.cues[0]!.startSec).toBeGreaterThanOrEqual(5.5);
    expect(map.cues[0]!.startSec).toBeLessThan(7);
    expect(map.cues[1]!.startSec).toBeGreaterThanOrEqual(10);
    expect(map.cues[2]!.startSec).toBeGreaterThanOrEqual(16);
    expect(map.cues[0]!.endSec).toBeLessThanOrEqual(map.cues[1]!.startSec + 0.01);
  });

  it('interpolates intervening sentences smoothly in fast anchor-sampled mode', () => {
    const sentences: EpubExtractedSentence[] = [
      {
        spineIndex: 0,
        href: 'ch1.xhtml',
        charStart: 0,
        charEnd: 40,
        text: 'The fleet jumped into the dark system.',
      },
      {
        spineIndex: 0,
        href: 'ch1.xhtml',
        charStart: 41,
        charEnd: 90,
        text: 'Silence stretched across the bridge for a moment.',
      },
      {
        spineIndex: 0,
        href: 'ch1.xhtml',
        charStart: 91,
        charEnd: 140,
        text: 'Sensors began painting dozens of enemy cruisers.',
      },
      {
        spineIndex: 0,
        href: 'ch1.xhtml',
        charStart: 141,
        charEnd: 190,
        text: 'Captain Riggs ordered all batteries to fire now.',
      },
    ];
    // Only first and last sentences were sampled by fast anchor mode
    const segments = [
      { startSec: 10, endSec: 15, text: 'The fleet jumped into the dark system.' },
      { startSec: 35, endSec: 40, text: 'Captain Riggs ordered all batteries to fire now.' },
    ];
    const map = alignTranscriptToEpubSentences({
      bookId: 'book-2',
      versionId: 'v-1',
      ebookSha256: 'def456',
      sentences,
      segments,
      interpolateBetweenAnchors: true,
    });
    expect(map.cues.length).toBe(4);
    expect(map.matchedRatio).toBe(1);
    expect(map.cues[1]!.startSec).toBeGreaterThanOrEqual(15);
    expect(map.cues[1]!.endSec).toBeLessThanOrEqual(map.cues[2]!.startSec + 0.01);
    expect(map.cues[2]!.endSec).toBeLessThanOrEqual(35.01);
  });
});
