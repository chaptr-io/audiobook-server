import { describe, expect, it } from 'bun:test';
import type { BookTimeline } from '../src/lib/chapters';
import {
  audioPositionToEbookTarget,
  ebookPositionToAudioTarget,
  type EpubStructure,
  hasMeaningfulSyncDrift,
  isFrontOrBackMatter,
  matchEbookAndAudioChapters,
  parseChapterOrdinalKey,
} from '../src/lib/ebook-sync';

function makeTimeline(
  chapters: Array<{ title: string; startSec: number; endSec: number }>
): BookTimeline {
  const totalDurationSec = chapters.length > 0 ? chapters[chapters.length - 1]!.endSec : 0;
  return {
    totalDurationSec,
    tracks: [],
    chapters: chapters.map((c, idx) => ({
      id: `ch-${idx}`,
      index: idx,
      title: c.title,
      trackId: 't-1',
      trackIndex: 0,
      trackStartSec: c.startSec,
      trackEndSec: c.endSec,
      bookStartSec: c.startSec,
      bookEndSec: c.endSec,
      durationSec: c.endSec - c.startSec,
      source: 'chapter',
    })),
  } as unknown as BookTimeline;
}

describe('ebook-sync', () => {
  it('parses Arabic, Roman, word ordinals, prologue, and epilogue', () => {
    expect(parseChapterOrdinalKey('Chapter 1')).toBe('ch:1');
    expect(parseChapterOrdinalKey('Ch. 04: The Storm')).toBe('ch:4');
    expect(parseChapterOrdinalKey('Chapter IV')).toBe('ch:4');
    expect(parseChapterOrdinalKey('Chapter Twelve')).toBe('ch:12');
    expect(parseChapterOrdinalKey('Prologue')).toBe('prologue');
    expect(parseChapterOrdinalKey('Epilogue: Aftermath')).toBe('epilogue');
  });

  it('identifies front/back matter titles', () => {
    expect(isFrontOrBackMatter('Opening Credits')).toBe(true);
    expect(isFrontOrBackMatter('Copyright')).toBe(true);
    expect(isFrontOrBackMatter('Chapter 1')).toBe(false);
  });

  it('matches audio and EPUB chapters monotonically across front matter', () => {
    const { audioToEpub, epubToAudio } = matchEbookAndAudioChapters(
      [
        { title: 'Opening Credits' },
        { title: 'Prologue' },
        { title: 'Chapter 1' },
        { title: 'Chapter 2' },
      ],
      [
        { title: 'Cover' },
        { title: 'Copyright' },
        { title: 'Prologue' },
        { title: 'Chapter I' },
        { title: 'Chapter Two' },
      ]
    );
    expect(audioToEpub.get(1)).toBe(2);
    expect(audioToEpub.get(2)).toBe(3);
    expect(audioToEpub.get(3)).toBe(4);
    expect(epubToAudio.get(3)).toBe(2);
  });

  it('translates audio position to matched EPUB chapter and back', () => {
    const timeline = makeTimeline([
      { title: 'Opening Credits', startSec: 0, endSec: 60 },
      { title: 'Chapter 1', startSec: 60, endSec: 660 },
      { title: 'Chapter 2', startSec: 660, endSec: 1260 },
    ]);
    const epub: EpubStructure = {
      chapters: [
        { index: 0, title: 'Cover', href: 'cover.xhtml', startFraction: 0, endFraction: 0.02 },
        { index: 1, title: 'Chapter 1', href: 'ch1.xhtml', startFraction: 0.02, endFraction: 0.5 },
        { index: 2, title: 'Chapter 2', href: 'ch2.xhtml', startFraction: 0.5, endFraction: 1.0 },
      ],
    };

    const ebookTarget = audioPositionToEbookTarget(360, timeline, epub);
    expect(ebookTarget.method).toBe('chapter');
    expect(ebookTarget.epubChapterIndex).toBe(1);
    expect(ebookTarget.chapterFraction).toBeCloseTo(0.5, 2);

    const audioTarget = ebookPositionToAudioTarget(
      {
        cfi: null,
        fraction: 0.75,
        chapterIndex: 2,
        chapterTitle: 'Chapter 2',
        chapterFraction: 0.5,
      },
      timeline,
      epub
    );
    expect(audioTarget.method).toBe('chapter');
    expect(audioTarget.overallPositionSec).toBeCloseTo(960, 1);

    expect(
      hasMeaningfulSyncDrift(
        {
          cfi: null,
          fraction: 0.1,
          chapterIndex: 1,
          chapterTitle: 'Chapter 1',
          chapterFraction: 0.1,
        },
        960,
        timeline,
        epub
      )
    ).toBe(true);
  });
});
