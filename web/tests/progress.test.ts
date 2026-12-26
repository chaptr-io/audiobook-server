import { describe, expect, it } from 'bun:test';
import {
  enrichProgressWithOverallPosition,
  getBookProgressMetrics,
  getBookProgressPct,
  getSelectionProgressState,
  isBookFinished,
  isBookInProgress,
  isBookUnread,
  resolveResumeProgressDecision,
  resolveSyncableProgressPosition,
} from '../src/lib/progress';
import { getBookLastPlayedKey } from '../src/lib/sort';
import type { BookSummary, Progress } from '../src/types/api';

function makeProgress(overrides: Partial<Progress> = {}): Progress {
  return {
    bookId: 'book-1',
    trackId: null,
    positionSec: 0,
    isFinished: false,
    finishedAt: null,
    clientUpdatedAt: '2026-11-23T20:00:00.000Z',
    serverUpdatedAt: '2026-11-23T20:00:00.000Z',
    ...overrides,
  };
}

function makeBook(overrides: Partial<BookSummary> = {}): BookSummary {
  return {
    id: 'book-1',
    libraryId: 'lib-1',
    title: 'Sample Book',
    subtitle: null,
    author: 'Author Name',
    narrator: null,
    series: null,
    seriesIndex: null,
    authors: [],
    narrators: [],
    seriesList: [],
    publisher: null,
    description: null,
    publishedYear: null,
    publishedDate: null,
    genres: [],
    tags: [],
    language: null,
    asin: null,
    isbn: null,
    explicit: false,
    abridged: false,
    durationSec: 36000,
    sizeBytes: 0,
    chapterCount: 0,
    isSingleFile: true,
    isOrganized: null,
    organizedAt: null,
    fileMetadataSynced: null,
    fileMetadataDiffCount: null,
    hasCover: false,
    coverUrl: null,
    loudness: null,
    rating: null,
    ratingCount: null,
    ratingSource: null,
    isMatched: false,
    matchedSource: null,
    matchedMethod: null,
    matchedAt: null,
    missingAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    progress: null,
    ...overrides,
  };
}

describe('progress helpers', () => {
  it('treats books without progress as unread', () => {
    const book = makeBook({ progress: null });
    expect(isBookFinished(book)).toBe(false);
    expect(isBookInProgress(book)).toBe(false);
    expect(isBookUnread(book)).toBe(true);
    expect(getBookProgressPct(book)).toBe(0);
    expect(getBookProgressMetrics(book)).toEqual({
      durationSec: 36000,
      posSec: 0,
      isFinished: false,
      isInProgress: false,
      pct: 0,
      remainingSec: 36000,
    });
    expect(getBookLastPlayedKey(book)).toBeNull();
  });

  it('treats single-file books at 0s with a legacy leftover trackId as unread, not 1% in progress', () => {
    const book = makeBook({
      isSingleFile: true,
      progress: makeProgress({ trackId: 'track-0', positionSec: 0, isFinished: false }),
    });
    expect(isBookFinished(book)).toBe(false);
    expect(isBookInProgress(book)).toBe(false);
    expect(isBookUnread(book)).toBe(true);
    expect(getBookProgressPct(book)).toBe(0);
    expect(getBookProgressMetrics(book).pct).toBe(0);
    expect(getBookLastPlayedKey(book)).toBeNull();
  });

  it('treats multi-track books with cleared trackId at 0s as unread', () => {
    const book = makeBook({
      isSingleFile: false,
      progress: makeProgress({ trackId: null, positionSec: 0, isFinished: false }),
    });
    expect(isBookInProgress(book)).toBe(false);
    expect(isBookUnread(book)).toBe(true);
    expect(getBookProgressPct(book)).toBe(0);
    expect(getBookLastPlayedKey(book)).toBeNull();
  });

  it('treats multi-track books at 0s on a subsequent track (non-null trackId) as in progress without forcing 1%', () => {
    const book = makeBook({
      isSingleFile: false,
      progress: makeProgress({ trackId: 'track-2', positionSec: 0, isFinished: false }),
    });
    expect(isBookFinished(book)).toBe(false);
    expect(isBookInProgress(book)).toBe(true);
    expect(isBookUnread(book)).toBe(false);
    expect(getBookProgressPct(book)).toBe(0);
    expect(getBookProgressMetrics(book)).toEqual({
      durationSec: 36000,
      posSec: 0,
      isFinished: false,
      isInProgress: true,
      pct: 0,
      remainingSec: 36000,
    });
    expect(getBookLastPlayedKey(book)).toBe('2026-11-23T20:00:00.000Z');
  });

  it('computes in-progress metrics accurately when positionSec > 0', () => {
    const earlyBook = makeBook({
      isSingleFile: true,
      durationSec: 60000,
      progress: makeProgress({ trackId: 'track-0', positionSec: 30, isFinished: false }),
    });
    expect(isBookInProgress(earlyBook)).toBe(true);
    expect(isBookUnread(earlyBook)).toBe(false);
    expect(getBookProgressPct(earlyBook)).toBe(1);
    expect(getBookProgressMetrics(earlyBook)).toEqual({
      durationSec: 60000,
      posSec: 30,
      isFinished: false,
      isInProgress: true,
      pct: 1,
      remainingSec: 59970,
    });
    expect(getBookLastPlayedKey(earlyBook)).toBe('2026-11-23T20:00:00.000Z');
  });

  it('treats finished books as finished with 100% progress and non-null last played key', () => {
    const book = makeBook({
      progress: makeProgress({
        trackId: 'track-last',
        positionSec: 36000,
        isFinished: true,
        finishedAt: '2026-11-23T20:00:00.000Z',
      }),
    });
    expect(isBookFinished(book)).toBe(true);
    expect(isBookInProgress(book)).toBe(false);
    expect(isBookUnread(book)).toBe(false);
    expect(getBookProgressPct(book)).toBe(100);
    expect(getBookProgressMetrics(book)).toEqual({
      durationSec: 36000,
      posSec: 36000,
      isFinished: true,
      isInProgress: false,
      pct: 100,
      remainingSec: 0,
    });
    expect(getBookLastPlayedKey(book)).toBe('2026-11-23T20:00:00.000Z');
  });
});

describe('getSelectionProgressState', () => {
  it('handles empty selection', () => {
    expect(getSelectionProgressState([])).toEqual({
      allFinished: false,
      anyHasProgress: false,
      unfinishedIds: [],
      resettableIds: [],
    });
  });

  it('enables only Mark Finished when all selected books are unread', () => {
    const unreadNull = makeBook({ id: 'u1', progress: null });
    const unreadReset = makeBook({
      id: 'u2',
      isSingleFile: true,
      progress: makeProgress({ bookId: 'u2', trackId: null, positionSec: 0, isFinished: false }),
    });
    expect(getSelectionProgressState([unreadNull, unreadReset])).toEqual({
      allFinished: false,
      anyHasProgress: false,
      unfinishedIds: ['u1', 'u2'],
      resettableIds: [],
    });
  });

  it('enables both Mark Finished and Reset Progress when selected books are in progress', () => {
    const inProg1 = makeBook({
      id: 'p1',
      progress: makeProgress({ bookId: 'p1', trackId: 't1', positionSec: 60, isFinished: false }),
    });
    const inProgMulti = makeBook({
      id: 'p2',
      isSingleFile: false,
      progress: makeProgress({ bookId: 'p2', trackId: 't2', positionSec: 0, isFinished: false }),
    });
    expect(getSelectionProgressState([inProg1, inProgMulti])).toEqual({
      allFinished: false,
      anyHasProgress: true,
      unfinishedIds: ['p1', 'p2'],
      resettableIds: ['p1', 'p2'],
    });
  });

  it('enables only Reset Progress when all selected books are finished', () => {
    const fin1 = makeBook({
      id: 'f1',
      progress: makeProgress({ bookId: 'f1', positionSec: 36000, isFinished: true }),
    });
    const fin2 = makeBook({
      id: 'f2',
      progress: makeProgress({ bookId: 'f2', positionSec: 36000, isFinished: true }),
    });
    expect(getSelectionProgressState([fin1, fin2])).toEqual({
      allFinished: true,
      anyHasProgress: true,
      unfinishedIds: [],
      resettableIds: ['f1', 'f2'],
    });
  });

  it('filters unfinishedIds and resettableIds accurately for mixed selections', () => {
    const unread = makeBook({ id: 'u1', progress: null });
    const inProg = makeBook({
      id: 'p1',
      progress: makeProgress({ bookId: 'p1', trackId: 't1', positionSec: 120, isFinished: false }),
    });
    const finished = makeBook({
      id: 'f1',
      progress: makeProgress({ bookId: 'f1', positionSec: 36000, isFinished: true }),
    });
    expect(getSelectionProgressState([unread, inProg, finished])).toEqual({
      allFinished: false,
      anyHasProgress: true,
      unfinishedIds: ['u1', 'p1'],
      resettableIds: ['p1', 'f1'],
    });
  });
});

describe('resolveSyncableProgressPosition', () => {
  it('returns null when in standby mode even if audioCurrentTime or overridePosition is set', () => {
    expect(
      resolveSyncableProgressPosition({
        isNativeAndroid: false,
        isStandby: true,
        hasAudioSrc: false,
        audioCurrentTime: 0,
        pendingSeekSec: null,
      })
    ).toBeNull();
    expect(
      resolveSyncableProgressPosition({
        isNativeAndroid: false,
        isStandby: true,
        hasAudioSrc: true,
        audioCurrentTime: 120,
        pendingSeekSec: null,
        overridePosition: 120,
      })
    ).toBeNull();
  });

  it('returns null on native Android', () => {
    expect(
      resolveSyncableProgressPosition({
        isNativeAndroid: true,
        isStandby: false,
        hasAudioSrc: true,
        audioCurrentTime: 120,
        pendingSeekSec: null,
      })
    ).toBeNull();
  });

  it('returns null when audio has no src and no overridePosition is given', () => {
    expect(
      resolveSyncableProgressPosition({
        isNativeAndroid: false,
        isStandby: false,
        hasAudioSrc: false,
        audioCurrentTime: 0,
        pendingSeekSec: null,
      })
    ).toBeNull();
  });

  it('prefers pendingSeekSec over audioCurrentTime while track metadata is still loading', () => {
    expect(
      resolveSyncableProgressPosition({
        isNativeAndroid: false,
        isStandby: false,
        hasAudioSrc: true,
        audioCurrentTime: 0,
        pendingSeekSec: 452.5,
      })
    ).toBe(452.5);
  });

  it('uses audioCurrentTime when audio has src and no pendingSeekSec', () => {
    expect(
      resolveSyncableProgressPosition({
        isNativeAndroid: false,
        isStandby: false,
        hasAudioSrc: true,
        audioCurrentTime: 318.25,
        pendingSeekSec: null,
      })
    ).toBe(318.25);
  });

  it('respects explicit overridePosition (including 0) and clamps negative values to 0', () => {
    expect(
      resolveSyncableProgressPosition({
        isNativeAndroid: false,
        isStandby: false,
        hasAudioSrc: false,
        audioCurrentTime: 50,
        pendingSeekSec: 20,
        overridePosition: 0,
      })
    ).toBe(0);
    expect(
      resolveSyncableProgressPosition({
        isNativeAndroid: false,
        isStandby: false,
        hasAudioSrc: true,
        audioCurrentTime: 50,
        pendingSeekSec: null,
        overridePosition: -10,
      })
    ).toBe(0);
  });

  it('returns null when audio is unloaded (readyState 0) without pendingSeekSec or has error', () => {
    expect(
      resolveSyncableProgressPosition({
        isNativeAndroid: false,
        isStandby: false,
        hasAudioSrc: true,
        audioCurrentTime: 0,
        pendingSeekSec: null,
        audioReadyState: 0,
      })
    ).toBeNull();

    expect(
      resolveSyncableProgressPosition({
        isNativeAndroid: false,
        isStandby: false,
        hasAudioSrc: true,
        audioCurrentTime: 0,
        pendingSeekSec: 452.5,
        audioReadyState: 0,
      })
    ).toBe(452.5);

    expect(
      resolveSyncableProgressPosition({
        isNativeAndroid: false,
        isStandby: false,
        hasAudioSrc: true,
        audioCurrentTime: 120,
        pendingSeekSec: null,
        audioReadyState: 4,
        hasAudioError: true,
      })
    ).toBeNull();
  });

  it('skips idle paused syncs when requireActiveOrDirty is true and nothing local changed', () => {
    expect(
      resolveSyncableProgressPosition({
        isNativeAndroid: false,
        isStandby: false,
        hasAudioSrc: true,
        audioCurrentTime: 120,
        pendingSeekSec: null,
        audioReadyState: 4,
        isAudioPaused: true,
        hasUnsyncedLocalChange: false,
        requireActiveOrDirty: true,
      })
    ).toBeNull();

    expect(
      resolveSyncableProgressPosition({
        isNativeAndroid: false,
        isStandby: false,
        hasAudioSrc: true,
        audioCurrentTime: 120,
        pendingSeekSec: null,
        audioReadyState: 4,
        isAudioPaused: true,
        hasUnsyncedLocalChange: true,
        requireActiveOrDirty: true,
      })
    ).toBe(120);

    expect(
      resolveSyncableProgressPosition({
        isNativeAndroid: false,
        isStandby: false,
        hasAudioSrc: true,
        audioCurrentTime: 120,
        pendingSeekSec: null,
        audioReadyState: 4,
        isAudioPaused: false,
        hasUnsyncedLocalChange: false,
        requireActiveOrDirty: true,
      })
    ).toBe(120);
  });
});

describe('resolveResumeProgressDecision', () => {
  it('adopts server progress when phone is ahead of paused computer', () => {
    const server = makeProgress({
      trackId: 'track-1',
      positionSec: 1250,
      clientUpdatedAt: '2026-11-25T10:15:00.000Z',
    });
    expect(
      resolveResumeProgressDecision({
        localTrackId: 'track-1',
        localPositionSec: 0,
        hasUnsyncedLocalChange: false,
        localUpdatedAtMs: Date.parse('2026-11-25T10:00:00.000Z'),
        serverProgress: server,
      })
    ).toEqual({
      action: 'adopt_server',
      trackId: 'track-1',
      positionSec: 1250,
    });

    expect(
      resolveResumeProgressDecision({
        localTrackId: 'track-1',
        localPositionSec: 300,
        hasUnsyncedLocalChange: false,
        localUpdatedAtMs: Date.parse('2026-11-25T10:00:00.000Z'),
        serverProgress: makeProgress({
          trackId: 'track-2',
          positionSec: 300,
          clientUpdatedAt: '2026-11-25T10:15:00.000Z',
        }),
      })
    ).toEqual({
      action: 'adopt_server',
      trackId: 'track-2',
      positionSec: 300,
    });
  });

  it('keeps local progress when local unsynced changes or timestamp are newer', () => {
    const server = makeProgress({
      trackId: 'track-1',
      positionSec: 600,
      clientUpdatedAt: '2026-11-25T10:00:00.000Z',
    });
    expect(
      resolveResumeProgressDecision({
        localTrackId: 'track-1',
        localPositionSec: 900,
        hasUnsyncedLocalChange: true,
        localUpdatedAtMs: Date.parse('2026-11-25T10:05:00.000Z'),
        serverProgress: server,
      })
    ).toEqual({ action: 'keep_local' });

    expect(
      resolveResumeProgressDecision({
        localTrackId: 'track-1',
        localPositionSec: 900,
        hasUnsyncedLocalChange: false,
        localUpdatedAtMs: Date.parse('2026-11-25T10:05:00.000Z'),
        serverProgress: server,
      })
    ).toEqual({ action: 'keep_local' });
  });

  it('restarts from Track 0 at 0:00 if book was remotely finished or reset to unread', () => {
    expect(
      resolveResumeProgressDecision({
        localTrackId: 'track-2',
        localPositionSec: 500,
        hasUnsyncedLocalChange: false,
        localUpdatedAtMs: Date.parse('2026-11-25T10:00:00.000Z'),
        serverProgress: makeProgress({
          trackId: 'track-2',
          positionSec: 1200,
          isFinished: true,
          clientUpdatedAt: '2026-11-25T10:15:00.000Z',
        }),
      })
    ).toEqual({ action: 'adopt_server', trackId: null, positionSec: 0 });

    expect(
      resolveResumeProgressDecision({
        localTrackId: 'track-1',
        localPositionSec: 500,
        hasUnsyncedLocalChange: false,
        localUpdatedAtMs: Date.parse('2026-11-25T10:00:00.000Z'),
        serverProgress: makeProgress({
          trackId: null,
          positionSec: 0,
          isFinished: false,
          clientUpdatedAt: '2026-11-25T10:15:00.000Z',
        }),
      })
    ).toEqual({ action: 'adopt_server', trackId: null, positionSec: 0 });
  });

  it('keeps local when same-track position difference is within tolerance', () => {
    expect(
      resolveResumeProgressDecision({
        localTrackId: 'track-1',
        localPositionSec: 100,
        hasUnsyncedLocalChange: false,
        localUpdatedAtMs: Date.parse('2026-11-25T10:00:00.000Z'),
        serverProgress: makeProgress({
          trackId: 'track-1',
          positionSec: 101.5,
          clientUpdatedAt: '2026-11-25T10:05:00.000Z',
        }),
      })
    ).toEqual({ action: 'keep_local' });
  });
});

describe('enrichProgressWithOverallPosition', () => {
  it('computes cumulative overallPositionSec for multi-track progress missing it', () => {
    const progress = makeProgress({
      trackId: 'track-2',
      positionSec: 21_240, // 5h 54m into track 2
    });
    const tracks = [
      { id: 'track-1', durationSec: 23_030 }, // ~6h 23m 50s
      { id: 'track-2', durationSec: 22_618 },
    ];
    const enriched = enrichProgressWithOverallPosition(progress, tracks);
    expect(enriched.overallPositionSec).toBe(44_270);
  });

  it('preserves existing finite overallPositionSec', () => {
    const progress = makeProgress({
      trackId: 'track-2',
      positionSec: 100,
      overallPositionSec: 5000,
    });
    const enriched = enrichProgressWithOverallPosition(progress, [
      { id: 'track-1', durationSec: 1000 },
      { id: 'track-2', durationSec: 1000 },
    ]);
    expect(enriched).toBe(progress);
    expect(enriched.overallPositionSec).toBe(5000);
  });

  it('falls back to fallbackOverallSec when tracks are unavailable', () => {
    const progress = makeProgress({
      trackId: 'track-2',
      positionSec: 21_240,
    });
    const enriched = enrichProgressWithOverallPosition(progress, null, 44_270);
    expect(enriched.overallPositionSec).toBe(44_270);
  });
});
