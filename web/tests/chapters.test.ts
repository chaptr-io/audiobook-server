import { describe, expect, it } from 'bun:test';
import {
  buildBookTimeline,
  computeScrubberBookmarkMarkers,
  computeScrubberState,
  findActiveTimelineChapter,
  findChapterAtOverallTime,
  formatChapterDuration,
  getNextChapterTarget,
  getPrevChapterTarget,
  remapProgressToTracks,
  resolveBookPosition,
  resolveFallbackTrackTitles,
  resolveProgressForTracks,
} from '../src/lib/chapters';
import type { Bookmark, Chapter, Progress, Track } from '../src/types/api';

function makeTrack(
  id: string,
  trackIndex: number,
  durationSec: number,
  title: string | null = null,
  filename = `track-${trackIndex + 1}.mp3`
): Track {
  return {
    id,
    bookId: 'book-1',
    filename,
    relativePath: filename,
    fullPath: `/audiobooks/${filename}`,
    title,
    trackIndex,
    discNumber: null,
    trackNumber: trackIndex + 1,
    durationSec,
    sizeBytes: 1024,
    mimeType: 'audio/mpeg',
    codec: 'mp3',
    bitrate: 128000,
    sampleRate: 44100,
    channels: 2,
    fingerprint: `fp-${id}`,
    streamUrl: `/api/tracks/${id}/stream`,
    downloadUrl: `/api/tracks/${id}/download`,
  };
}

function makeChapter(
  id: string,
  trackId: string,
  chapterIndex: number,
  title: string,
  startSec: number,
  endSec: number
): Chapter {
  return {
    id,
    bookId: 'book-1',
    trackId,
    chapterIndex,
    title,
    startSec,
    endSec,
  };
}

function makeBookmark(id: string, timeSec: number, title = 'Note'): Bookmark {
  return {
    id,
    bookId: 'book-1',
    trackId: 't1',
    positionSec: timeSec,
    timeSec,
    title,
    createdAt: '2026-11-24T00:00:00.000Z',
    updatedAt: '2026-11-24T00:00:00.000Z',
  };
}

describe('chapter timeline & scrubber helpers', () => {
  it('builds timeline from embedded chapters on a single-file M4B', () => {
    const t1 = makeTrack('t1', 0, 1200, null, 'book.m4b');
    const chapters = [
      makeChapter('c1', 't1', 0, '001', 0, 19),
      makeChapter('c2', 't1', 1, '002', 19, 884),
      makeChapter('c3', 't1', 2, '003', 884, 1200),
    ];

    const timeline = buildBookTimeline({ tracks: [t1], chapters, durationSec: 1200 });
    expect(timeline.chapterSource).toBe('chapter');
    expect(timeline.hasSelectableChapters).toBe(true);
    expect(timeline.totalDurationSec).toBe(1200);
    expect(timeline.chapters.map((c) => [c.title, c.bookStartSec, c.durationSec])).toEqual([
      ['001', 0, 19],
      ['002', 19, 865],
      ['003', 884, 316],
    ]);
  });

  it('converts multi-track embedded chapters to book-global offsets', () => {
    const t1 = makeTrack('t1', 0, 300);
    const t2 = makeTrack('t2', 1, 500);
    const chapters = [
      makeChapter('c1', 't1', 0, 'Part 1 - Intro', 0, 100),
      makeChapter('c2', 't1', 1, 'Part 1 - Main', 100, 300),
      makeChapter('c3', 't2', 0, 'Part 2 - Start', 0, 250),
      makeChapter('c4', 't2', 1, 'Part 2 - End', 250, 500),
    ];

    const timeline = buildBookTimeline({ tracks: [t1, t2], chapters, durationSec: 800 });
    expect(timeline.chapterSource).toBe('chapter');
    expect(timeline.chapters[2]!.bookStartSec).toBe(300);
    expect(timeline.chapters[3]!.bookStartSec).toBe(550);
    expect(timeline.chapters[3]!.bookEndSec).toBe(800);
  });

  it('falls back to treating audio tracks as chapters on multi-track books without embedded chapters', () => {
    const tracks = [
      makeTrack('t1', 0, 600, 'Chapter One', '01.mp3'),
      makeTrack('t2', 1, 900, null, '02 - The Journey.mp3'),
    ];

    const timeline = buildBookTimeline({ tracks, chapters: [], durationSec: 1500 });
    expect(timeline.chapterSource).toBe('track');
    expect(timeline.hasSelectableChapters).toBe(true);
    expect(
      timeline.chapters.map((c) => ({ title: c.title, start: c.bookStartSec, dur: c.durationSec }))
    ).toEqual([
      { title: 'Chapter One', start: 0, dur: 600 },
      { title: '02 - The Journey', start: 600, dur: 900 },
    ]);
  });

  it('reports no selectable chapters for a single-file book with no embedded chapters', () => {
    const t1 = makeTrack('t1', 0, 600, null, 'single.mp3');
    const timeline = buildBookTimeline({ tracks: [t1], chapters: [], durationSec: 600 });
    expect(timeline.chapterSource).toBe('none');
    expect(timeline.hasSelectableChapters).toBe(false);
    expect(timeline.chapters).toEqual([]);
  });

  it('finds active chapter accurately without switching half a second early', () => {
    const t1 = makeTrack('t1', 0, 120);
    const timeline = buildBookTimeline({
      tracks: [t1],
      chapters: [
        makeChapter('c1', 't1', 0, 'Ch 1', 0, 20),
        makeChapter('c2', 't1', 1, 'Ch 2', 20, 60),
      ],
      durationSec: 120,
    });

    // At 19.6s we are still inside Ch 1 (previously -0.5 switched early to Ch 2)
    expect(findActiveTimelineChapter(timeline, 't1', 19.6).chapter?.id).toBe('c1');
    // At 19.95s (frame-snapping tolerance) or 20.0s we are in Ch 2
    expect(findActiveTimelineChapter(timeline, 't1', 19.95).chapter?.id).toBe('c2');
    expect(findActiveTimelineChapter(timeline, 't1', 20.0).chapter?.id).toBe('c2');
    expect(findChapterAtOverallTime(timeline, 35)?.id).toBe('c2');
  });

  it('resolves book-global positions seamlessly across track boundaries', () => {
    const tracks = [makeTrack('t1', 0, 100), makeTrack('t2', 1, 200), makeTrack('t3', 2, 150)];

    expect(resolveBookPosition(tracks, -10)).toEqual({
      trackIndex: 0,
      trackId: 't1',
      trackPositionSec: 0,
      overallSec: 0,
    });

    expect(resolveBookPosition(tracks, 95)).toEqual({
      trackIndex: 0,
      trackId: 't1',
      trackPositionSec: 95,
      overallSec: 95,
    });

    expect(resolveBookPosition(tracks, 125)).toEqual({
      trackIndex: 1,
      trackId: 't2',
      trackPositionSec: 25,
      overallSec: 125,
    });

    expect(resolveBookPosition(tracks, 999)).toEqual({
      trackIndex: 2,
      trackId: 't3',
      trackPositionSec: 150,
      overallSec: 450,
    });
  });

  it('computes scrubber state for book mode (with ticks) and chapter track mode', () => {
    const t1 = makeTrack('t1', 0, 1000);
    const timeline = buildBookTimeline({
      tracks: [t1],
      chapters: [
        makeChapter('c1', 't1', 0, 'Ch 1', 0, 200),
        makeChapter('c2', 't1', 1, 'Ch 2', 200, 600),
        makeChapter('c3', 't1', 2, 'Ch 3', 600, 1000),
      ],
      durationSec: 1000,
    });

    const active = findActiveTimelineChapter(timeline, 't1', 300).chapter;

    const bookScrubber = computeScrubberState({
      useChapterTrack: false,
      timeline,
      activeChapter: active,
      currentTrackIndex: 0,
      currentTime: 300,
      trackDuration: 1000,
    });
    expect(bookScrubber.mode).toBe('book');
    expect(bookScrubber.max).toBe(1000);
    expect(bookScrubber.value).toBe(300);
    expect(bookScrubber.remaining).toBe(700);
    expect(bookScrubber.percent).toBe(30);
    expect(bookScrubber.chapterTicks.map((tk) => tk.pct)).toEqual([20, 60]);
    expect(bookScrubber.toTargetOverallSec(450)).toBe(450);

    const chapterScrubber = computeScrubberState({
      useChapterTrack: true,
      timeline,
      activeChapter: active,
      currentTrackIndex: 0,
      currentTime: 300,
      trackDuration: 1000,
    });
    expect(chapterScrubber.mode).toBe('chapter');
    expect(chapterScrubber.max).toBe(400);
    expect(chapterScrubber.value).toBe(100);
    expect(chapterScrubber.remaining).toBe(300);
    expect(chapterScrubber.percent).toBe(25);
    expect(chapterScrubber.chapterTicks).toEqual([]);
    expect(chapterScrubber.toTargetOverallSec(150)).toBe(350);

    // Bookmark markers filter to active chapter in chapter track mode
    const bms = [makeBookmark('b1', 50), makeBookmark('b2', 300), makeBookmark('b3', 700)];
    expect(computeScrubberBookmarkMarkers(bms, bookScrubber).map((m) => m.pct)).toEqual([
      5, 30, 70,
    ]);
    expect(
      computeScrubberBookmarkMarkers(bms, chapterScrubber).map((m) => [m.bookmark.id, m.pct])
    ).toEqual([['b2', 25]]);
  });

  it('computes prev/next chapter targets with 5s restart threshold', () => {
    const t1 = makeTrack('t1', 0, 600);
    const timeline = buildBookTimeline({
      tracks: [t1],
      chapters: [
        makeChapter('c1', 't1', 0, 'Ch 1', 0, 200),
        makeChapter('c2', 't1', 1, 'Ch 2', 200, 400),
        makeChapter('c3', 't1', 2, 'Ch 3', 400, 600),
      ],
      durationSec: 600,
    });

    // At 203s (3s into Ch 2) -> jumps to previous chapter (Ch 1)
    expect(getPrevChapterTarget(timeline, 1, 203)).toEqual({
      kind: 'previous',
      chapter: timeline.chapters[0]!,
    });

    // At 208s (8s into Ch 2) -> restarts current chapter (Ch 2)
    expect(getPrevChapterTarget(timeline, 1, 208)).toEqual({
      kind: 'restart',
      chapter: timeline.chapters[1]!,
    });

    // Next chapter on Ch 2 -> Ch 3; on Ch 3 -> null
    expect(getNextChapterTarget(timeline, 1)?.id).toBe('c3');
    expect(getNextChapterTarget(timeline, 2)).toBeNull();
  });

  it('formats chapter durations cleanly like Audiobookshelf', () => {
    expect(formatChapterDuration(19)).toBe('19s');
    expect(formatChapterDuration(865)).toBe('14m 25s');
    expect(formatChapterDuration(600)).toBe('10m');
    expect(formatChapterDuration(3900)).toBe('1h 5m');
    expect(formatChapterDuration(3600)).toBe('1h');
  });

  it('preserves full duration and active chapter across track boundaries when a chapter starts near the end of a track', () => {
    const timeline = buildBookTimeline({
      durationSec: 600,
      tracks: [makeTrack('t1', 0, 300), makeTrack('t2', 1, 300)],
      chapters: [
        // Chapter 1 starts at 0 on Track 1, ends at 297s (3s before Track 1 ends)
        makeChapter('c1', 't1', 1, 'Chapter 1', 0, 297),
        // Chapter 2 shifted -3s into Track 1: track-local endSec clamped to 300s (only 3s on Track 1)
        makeChapter('c2', 't1', 2, 'Chapter 2', 297, 300),
        // Chapter 3 starts at 297s on Track 2 (597s overall)
        makeChapter('c3', 't2', 3, 'Chapter 3', 297, 300),
      ],
    });

    // Chapter 2 should span from 297s to 597s (300s), not 3s
    expect(timeline.chapters[1]?.bookStartSec).toBe(297);
    expect(timeline.chapters[1]?.bookEndSec).toBe(597);
    expect(timeline.chapters[1]?.durationSec).toBe(300);

    // Chapter 2 stays active both at 298s on Track 1 and at 50s on Track 2
    expect(findActiveTimelineChapter(timeline, 't1', 298).chapter?.id).toBe('c2');
    expect(findActiveTimelineChapter(timeline, 't2', 0).chapter?.id).toBe('c2');
    expect(findActiveTimelineChapter(timeline, 't2', 50).chapter?.id).toBe('c2');
    expect(findActiveTimelineChapter(timeline, 't2', 298).chapter?.id).toBe('c3');
  });

  it('falls back to book scrubber mode when stub chapter metadata ends before current playback time', () => {
    const timeline = buildBookTimeline({
      durationSec: 46_440,
      tracks: [makeTrack('t1', 0, 46_440)],
      chapters: [makeChapter('c0', 't1', 0, 'Intro Stub', 0, 0.4)],
    });
    const active = findActiveTimelineChapter(timeline, 't1', 1_500).chapter;
    const scrubber = computeScrubberState({
      useChapterTrack: true,
      timeline,
      activeChapter: active,
      currentTrackIndex: 0,
      currentTime: 1_500,
      trackDuration: 46_440,
    });

    expect(scrubber.mode).toBe('book');
    expect(scrubber.value).toBe(1_500);
    expect(scrubber.max).toBe(46_440);
    expect(scrubber.percent).toBeCloseTo((1_500 / 46_440) * 100, 3);
  });

  it('ignores repeated book-title ID3 tags and strips shared filename prefixes on multi-track books', () => {
    const repeatedTag = 'Death World Undying Mercenaries, Book 5 (Unabridged)';
    const tracks = [
      makeTrack('t1', 0, 653, repeatedTag, 'Undying Mercenaries 05 - Death World - Part 01.mp3'),
      makeTrack('t2', 1, 1214, repeatedTag, 'Undying Mercenaries 05 - Death World - Part 02.mp3'),
      makeTrack('t3', 2, 778, repeatedTag, 'Undying Mercenaries 05 - Death World - Part 03.mp3'),
    ];

    const timeline = buildBookTimeline({
      title: 'Death World',
      tracks,
      chapters: [],
      durationSec: 2645,
    });

    expect(timeline.chapters.map((c) => c.title)).toEqual(['Part 1', 'Part 2', 'Part 3']);
  });

  it('normalizes shared prefix/suffix and bare track numbers to Chapter N', () => {
    expect(
      resolveFallbackTrackTitles(
        [
          { title: null, filename: 'Death World 01.mp3' },
          { title: null, filename: 'Death World 02.mp3' },
          { title: null, filename: 'Death World 10.mp3' },
        ],
        'Death World'
      )
    ).toEqual(['Chapter 1', 'Chapter 2', 'Chapter 10']);

    expect(
      resolveFallbackTrackTitles(
        [
          { title: null, filename: '01 - Undying Mercenaries 05 - Death World.mp3' },
          { title: null, filename: '02 - Undying Mercenaries 05 - Death World.mp3' },
        ],
        'Death World'
      )
    ).toEqual(['Chapter 1', 'Chapter 2']);
  });

  it('preserves distinct meaningful track titles and simple Part N filenames', () => {
    expect(
      resolveFallbackTrackTitles([
        { title: 'Prologue', filename: '01.mp3' },
        { title: 'Chapter 1: Arrival', filename: '02.mp3' },
        { title: 'Chapter 2: Escape', filename: '03.mp3' },
      ])
    ).toEqual(['Prologue', 'Chapter 1: Arrival', 'Chapter 2: Escape']);

    expect(
      resolveFallbackTrackTitles([
        { title: null, filename: 'Part 1.mp3' },
        { title: null, filename: 'Part 2.mp3' },
      ])
    ).toEqual(['Part 1', 'Part 2']);

    expect(
      resolveFallbackTrackTitles([
        { title: 'Dune - Chapter 01', filename: '01.mp3' },
        { title: 'Dune - Chapter 02', filename: '02.mp3' },
      ])
    ).toEqual(['Chapter 1', 'Chapter 2']);
  });
});

describe('cross-version progress resolution (resolveProgressForTracks / remapProgressToTracks)', () => {
  const multiTracks = [
    makeTrack('mp3-1', 0, 653.58),
    makeTrack('mp3-2', 1, 1214.56),
    makeTrack('mp3-3', 2, 778.03),
  ];
  const singleM4bTrack = [makeTrack('m4b-1', 0, 2646.17)];

  it('maps single-file M4B progress onto an older multi-track MP3 download instead of dumping onto track 0', () => {
    const resolved = resolveProgressForTracks(multiTracks, {
      trackId: 'm4b-1',
      positionSec: 2000,
      overallPositionSec: 2000,
    });
    expect(resolved.wasRemapped).toBe(true);
    expect(resolved.trackIndex).toBe(2);
    expect(resolved.trackId).toBe('mp3-3');
    expect(resolved.positionSec).toBeCloseTo(2000 - (653.58 + 1214.56), 2);
  });

  it('maps single-file M4B progress onto multi-track MP3 even when overallPositionSec is absent', () => {
    const resolved = resolveProgressForTracks(multiTracks, {
      trackId: 'm4b-1',
      positionSec: 1000,
    });
    expect(resolved.wasRemapped).toBe(true);
    expect(resolved.trackIndex).toBe(1);
    expect(resolved.trackId).toBe('mp3-2');
    expect(resolved.positionSec).toBeCloseTo(1000 - 653.58, 2);
  });

  it('maps multi-track MP3 progress onto a single-file M4B using overallPositionSec', () => {
    const resolved = resolveProgressForTracks(singleM4bTrack, {
      trackId: 'mp3-3',
      positionSec: 131.86,
      overallPositionSec: 2000,
    });
    expect(resolved.wasRemapped).toBe(true);
    expect(resolved.trackIndex).toBe(0);
    expect(resolved.trackId).toBe('m4b-1');
    expect(resolved.positionSec).toBeCloseTo(2000, 2);
  });

  it('preserves matching trackId without remapping', () => {
    const prog: Progress = {
      bookId: 'book-1',
      trackId: 'mp3-2',
      positionSec: 400,
      overallPositionSec: 1053.58,
      isFinished: false,
      finishedAt: null,
      clientUpdatedAt: '2026-12-19T00:00:00.000Z',
      serverUpdatedAt: '2026-12-19T00:00:00.000Z',
    };
    const remapped = remapProgressToTracks(multiTracks, prog);
    expect(remapped).toBe(prog);
  });

  it('preserves unread reset (trackId null, positionSec 0) without remapping', () => {
    const unread: Progress = {
      bookId: 'book-1',
      trackId: null,
      positionSec: 0,
      isFinished: false,
      finishedAt: null,
      clientUpdatedAt: '2026-12-19T00:00:00.000Z',
      serverUpdatedAt: '2026-12-19T00:00:00.000Z',
    };
    expect(remapProgressToTracks(multiTracks, unread)).toBe(unread);
  });
});
