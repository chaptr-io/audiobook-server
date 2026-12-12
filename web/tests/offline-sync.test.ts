import { describe, expect, it } from 'bun:test';
import { ApiError } from '../src/lib/api';
import {
  compareTracksForUpdate,
  reconcileNativeSyncStatuses,
  resolvePlaybackBookDetail,
  type TrackDigest,
  toTrackDigests,
} from '../src/lib/download-sync';
import { getActiveNavKey, getNavPages } from '../src/lib/library-routes';
import {
  type PendingListeningSessionRecord,
  type PendingProgressRecord,
  reconcileBookProgress,
} from '../src/lib/offline-db';
import { flushWebOfflineSyncQueueWithDeps } from '../src/lib/web-downloads';
import type { BookDetail, Progress } from '../src/types/api';

describe('reconcileBookProgress', () => {
  const serverProgress: Progress = {
    bookId: 'book-1',
    trackId: 'track-1',
    positionSec: 120,
    isFinished: false,
    finishedAt: null,
    clientUpdatedAt: '2026-11-25T10:00:00.000Z',
    serverUpdatedAt: '2026-11-25T10:00:01.000Z',
  };

  it('returns server progress when no pending local progress exists', () => {
    expect(reconcileBookProgress(serverProgress, null)).toEqual(serverProgress);
    expect(reconcileBookProgress(null, null)).toBeNull();
  });

  it('prefers newer pending offline progress over older server progress', () => {
    const pending: PendingProgressRecord = {
      bookId: 'book-1',
      trackId: 'track-2',
      positionSec: 345,
      isFinished: false,
      updatedAt: '2026-11-25T10:05:00.000Z',
    };
    const result = reconcileBookProgress(serverProgress, pending);
    expect(result?.trackId).toBe('track-2');
    expect(result?.positionSec).toBe(345);
    expect(result?.clientUpdatedAt).toBe('2026-11-25T10:05:00.000Z');
  });

  it('keeps newer server progress when pending local progress is stale', () => {
    const stalePending: PendingProgressRecord = {
      bookId: 'book-1',
      trackId: 'track-1',
      positionSec: 30,
      isFinished: false,
      updatedAt: '2026-11-25T09:50:00.000Z',
    };
    expect(reconcileBookProgress(serverProgress, stalePending)).toEqual(serverProgress);
  });

  it('synthesizes progress from pending record when server has no progress', () => {
    const pending: PendingProgressRecord = {
      bookId: 'book-1',
      trackId: 'track-1',
      positionSec: 90,
      isFinished: true,
      updatedAt: '2026-11-25T10:05:00.000Z',
    };
    const result = reconcileBookProgress(null, pending);
    expect(result?.positionSec).toBe(90);
    expect(result?.isFinished).toBe(true);
    expect(result?.finishedAt).toBe('2026-11-25T10:05:00.000Z');
  });
});

describe('downloads route navigation', () => {
  it('includes downloads in nav pages and detects /downloads as active', () => {
    const pages = getNavPages('lib-1', false);
    expect(pages.some((p) => p.key === 'downloads' && p.to === '/downloads')).toBe(true);
    expect(getActiveNavKey('/downloads', false)).toBe('downloads');
    expect(getActiveNavKey('/downloads/', true)).toBe('downloads');
  });
});

describe('compareTracksForUpdate', () => {
  const baseTracks: TrackDigest[] = [
    { id: 't1', fingerprint: 'fp-1', sizeBytes: 1000, durationSec: 120 },
    { id: 't2', fingerprint: 'fp-2', sizeBytes: 2000, durationSec: 240 },
  ];

  it('returns current when track IDs and fingerprints match', () => {
    expect(compareTracksForUpdate(baseTracks, [...baseTracks])).toBe('current');
  });

  it('detects update_available when fingerprint, track ID, or track count changes', () => {
    expect(
      compareTracksForUpdate(baseTracks, [
        { id: 't1', fingerprint: 'fp-1-changed', sizeBytes: 1000, durationSec: 120 },
        baseTracks[1]!,
      ])
    ).toBe('update_available');

    expect(
      compareTracksForUpdate(baseTracks, [
        baseTracks[0]!,
        { id: 't3', fingerprint: 'fp-2', sizeBytes: 2000, durationSec: 240 },
      ])
    ).toBe('update_available');

    expect(compareTracksForUpdate(baseTracks, [baseTracks[0]!])).toBe('update_available');
  });

  it('falls back to sizeBytes and durationSec for legacy downloads lacking fingerprints', () => {
    const legacy: TrackDigest[] = [
      { id: 't1', sizeBytes: 1000, durationSec: 120 },
      { id: 't2', sizeBytes: 2000, durationSec: 240 },
    ];
    expect(compareTracksForUpdate(legacy, baseTracks)).toBe('current');
    expect(
      compareTracksForUpdate(legacy, [
        { id: 't1', fingerprint: 'fp-1', sizeBytes: 1050, durationSec: 120 },
        baseTracks[1]!,
      ])
    ).toBe('update_available');
    expect(
      compareTracksForUpdate(legacy, [
        { id: 't1', fingerprint: 'fp-1', sizeBytes: 1000, durationSec: 125 },
        baseTracks[1]!,
      ])
    ).toBe('update_available');
  });

  it('preserves file metadata in toTrackDigests without affecting compareTracksForUpdate', () => {
    const digests = toTrackDigests([
      {
        id: 't1',
        fingerprint: 'fp-1',
        sizeBytes: 1000,
        durationSec: 120,
        filename: 'Part 01.m4b',
        title: 'Part 1',
        codec: 'aac',
        mimeType: 'audio/mp4',
      },
      {
        id: 't2',
        fingerprint: 'fp-2',
        sizeBytes: 2000,
        durationSec: 240,
        filename: 'Part 02.m4b',
        title: null,
        codec: null,
        mimeType: 'audio/mp4',
      },
    ]);

    expect(digests).toEqual([
      {
        id: 't1',
        fingerprint: 'fp-1',
        sizeBytes: 1000,
        durationSec: 120,
        filename: 'Part 01.m4b',
        title: 'Part 1',
        codec: 'aac',
        mimeType: 'audio/mp4',
      },
      {
        id: 't2',
        fingerprint: 'fp-2',
        sizeBytes: 2000,
        durationSec: 240,
        filename: 'Part 02.m4b',
        title: null,
        codec: null,
        mimeType: 'audio/mp4',
      },
    ]);
    expect(compareTracksForUpdate(digests, baseTracks)).toBe('current');
  });
});

function makeBookDetail(overrides: Partial<BookDetail> = {}): BookDetail {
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
    durationSec: 100,
    sizeBytes: 1000,
    isSingleFile: true,
    organizePathPinned: false,
    isOrganized: true,
    fileMetadataSynced: true,
    fileMetadataDiffCount: 0,
    hasCover: false,
    coverUrl: null,
    isMatched: false,
    matchedSource: null,
    matchedMethod: null,
    matchedAt: null,
    missingAt: null,
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
    progress: null,
    folderId: 'folder-1',
    folderFullPath: '/audiobooks',
    relativePath: 'Sample.m4b',
    fullPath: '/audiobooks/Sample.m4b',
    pathKind: 'file',
    tracks: [
      {
        id: 't1',
        bookId: 'book-1',
        filename: 'Sample.m4b',
        relativePath: 'Sample.m4b',
        fullPath: '/audiobooks/Sample.m4b',
        title: 'Sample',
        trackIndex: 0,
        discNumber: null,
        trackNumber: null,
        durationSec: 100,
        sizeBytes: 1000,
        mimeType: 'audio/mp4',
        codec: 'aac',
        bitrate: 64000,
        fingerprint: 'fp-old',
        streamUrl: '/api/tracks/t1/stream',
        downloadUrl: '/api/tracks/t1/download',
      },
    ],
    chapters: [
      {
        id: 'ch-old',
        bookId: 'book-1',
        trackId: 't1',
        chapterIndex: 0,
        title: 'Old Chapter',
        startSec: 0,
        endSec: 100,
      },
    ],
    bookmarks: [],
    ...overrides,
  };
}

describe('resolvePlaybackBookDetail', () => {
  it('falls back to offline detail when server returns empty tracks (admin soft-deleted book)', () => {
    const offline = makeBookDetail();
    const serverEmpty = makeBookDetail({
      missingAt: '2026-11-26T00:00:00.000Z',
      tracks: [],
      chapters: [],
    });

    const resolved = resolvePlaybackBookDetail(serverEmpty, offline);
    expect(resolved.usingOfflineTimeline).toBe(true);
    expect(resolved.detail?.tracks.length).toBe(1);
    expect(resolved.detail?.tracks[0]?.id).toBe('t1');
  });

  it('protects local tracks and chapters when server audio changed after download', () => {
    const offline = makeBookDetail();
    const serverUpdated = makeBookDetail({
      title: 'Renamed Title',
      durationSec: 250,
      tracks: [
        {
          ...offline.tracks[0]!,
          fingerprint: 'fp-new',
          durationSec: 250,
        },
      ],
      chapters: [
        {
          id: 'ch-new',
          bookId: 'book-1',
          trackId: 't1',
          chapterIndex: 0,
          title: 'New Chapter',
          startSec: 0,
          endSec: 250,
        },
      ],
    });

    const resolved = resolvePlaybackBookDetail(serverUpdated, offline);
    expect(resolved.usingOfflineTimeline).toBe(true);
    expect(resolved.detail?.title).toBe('Renamed Title');
    expect(resolved.detail?.durationSec).toBe(100);
    expect(resolved.detail?.chapters[0]?.title).toBe('Old Chapter');
  });
});

describe('flushWebOfflineSyncQueueWithDeps', () => {
  it('drops permanent 404 items, retries 400 invalid trackId with null, and retains transient 500 items', async () => {
    let pendingProgress: PendingProgressRecord[] = [
      {
        bookId: 'pruned-book',
        trackId: 't-pruned',
        positionSec: 30,
        isFinished: false,
        updatedAt: '2026-11-26T01:00:00.000Z',
      },
      {
        bookId: 'replaced-track-book',
        trackId: 't-old',
        positionSec: 45,
        isFinished: true,
        updatedAt: '2026-11-26T01:00:00.000Z',
      },
      {
        bookId: 'transient-book',
        trackId: 't-ok',
        positionSec: 60,
        isFinished: false,
        updatedAt: '2026-11-26T01:00:00.000Z',
      },
    ];
    let pendingSessions: PendingListeningSessionRecord[] = [
      {
        id: 'sess-404',
        bookId: 'pruned-book',
        startedAt: '2026-11-26T00:50:00.000Z',
        endedAt: '2026-11-26T01:00:00.000Z',
        timeListeningSec: 600,
        startPositionSec: 0,
        endPositionSec: 30,
        playbackRate: 1,
      },
      {
        id: 'sess-500',
        bookId: 'transient-book',
        startedAt: '2026-11-26T00:50:00.000Z',
        endedAt: '2026-11-26T01:00:00.000Z',
        timeListeningSec: 600,
        startPositionSec: 0,
        endPositionSec: 60,
        playbackRate: 1,
      },
    ];

    const result = await flushWebOfflineSyncQueueWithDeps({
      listPendingProgress: async () => [...pendingProgress],
      putProgress: async (bookId, payload) => {
        if (bookId === 'pruned-book') {
          throw new ApiError(404, 'Book not found');
        }
        if (bookId === 'replaced-track-book') {
          if (payload.trackId !== null) {
            throw new ApiError(400, 'trackId does not belong to this book');
          }
          return {
            applied: true,
            progress: {
              bookId,
              trackId: null,
              positionSec: payload.positionSec,
              isFinished: payload.isFinished ?? false,
              finishedAt: '2026-11-26T01:00:00.000Z',
              clientUpdatedAt: payload.updatedAt ?? '2026-11-26T01:00:00.000Z',
              serverUpdatedAt: '2026-11-26T01:00:01.000Z',
            },
          };
        }
        throw new ApiError(500, 'Server error');
      },
      deletePendingProgressIfUnchanged: async (bookId) => {
        pendingProgress = pendingProgress.filter((p) => p.bookId !== bookId);
        return true;
      },
      updateOfflineBookProgress: async () => {},
      listPendingSessions: async () => [...pendingSessions],
      upsertListeningSession: async (id) => {
        if (id === 'sess-404') throw new ApiError(404, 'Book not found');
        throw new ApiError(500, 'Server error');
      },
      deletePendingSession: async (id) => {
        pendingSessions = pendingSessions.filter((s) => s.id !== id);
      },
      countPendingSyncItems: async () => pendingProgress.length + pendingSessions.length,
    });

    expect(result.syncedProgress.length).toBe(1);
    expect(result.syncedProgress[0]?.bookId).toBe('replaced-track-book');
    expect(result.remainingCount).toBe(2);
    expect(pendingProgress.map((p) => p.bookId)).toEqual(['transient-book']);
    expect(pendingSessions.map((s) => s.id)).toEqual(['sess-500']);
  });

  it('forwards queued audio override fields (rate/boost/EQ) and skips offline overwrite when 400 retry detects newer local progress (M9)', async () => {
    const sentPayloads: Array<Record<string, unknown>> = [];
    let updatedOfflineCalls = 0;

    await flushWebOfflineSyncQueueWithDeps({
      listPendingProgress: async () => [
        {
          bookId: 'book-eq',
          trackId: 'stale-track',
          positionSec: 120,
          isFinished: false,
          playbackRate: 1.5,
          volumeBoostDb: 6,
          eqPreset: 'voice_clarity',
          eqBands: [0, 1, 2, 1, 0],
          updatedAt: '2026-12-01T00:00:00.000Z',
        },
      ],
      putProgress: async (_bookId, data) => {
        sentPayloads.push(data as Record<string, unknown>);
        if (data.trackId !== null) {
          throw new ApiError(400, 'Stale track');
        }
        return {
          progress: {
            bookId: 'book-eq',
            trackId: null,
            positionSec: 120,
            isFinished: false,
            finishedAt: null,
            playbackRate: 1.5,
            volumeBoostDb: 6,
            eqPreset: 'voice_clarity',
            eqBands: [0, 1, 2, 1, 0],
            clientUpdatedAt: '2026-12-01T00:00:00.000Z',
            serverUpdatedAt: '2026-12-01T00:00:01.000Z',
          },
        };
      },
      // Simulate newer local write during flight
      deletePendingProgressIfUnchanged: async () => false,
      updateOfflineBookProgress: async () => {
        updatedOfflineCalls += 1;
      },
      listPendingSessions: async () => [],
      upsertListeningSession: async () => ({
        session: {
          id: 'noop',
          bookId: 'book-eq',
          startedAt: '',
          endedAt: '',
          timeListeningSec: 0,
          startPositionSec: 0,
          endPositionSec: 0,
          playbackRate: 1,
        },
      }),
      deletePendingSession: async () => {},
      countPendingSyncItems: async () => 1,
    });

    expect(sentPayloads).toHaveLength(2);
    expect(sentPayloads[0]?.playbackRate).toBe(1.5);
    expect(sentPayloads[0]?.volumeBoostDb).toBe(6);
    expect(sentPayloads[0]?.eqPreset).toBe('voice_clarity');
    expect(sentPayloads[0]?.eqBands).toEqual([0, 1, 2, 1, 0]);
    expect(sentPayloads[1]?.trackId).toBeNull();
    expect(sentPayloads[1]?.playbackRate).toBe(1.5);
    expect(sentPayloads[1]?.eqPreset).toBe('voice_clarity');
    expect(updatedOfflineCalls).toBe(0);
  });
});

describe('reconcileNativeSyncStatuses', () => {
  it('preserves update_available while updating and after canceling back to the prior download', () => {
    const initial = reconcileNativeSyncStatuses({ 'book-1': 'update_available' }, {}, [
      { bookId: 'book-1', status: 'downloaded', downloadedAt: '2026-11-25T10:00:00Z' },
    ]);
    expect(initial.nextSyncStatusMap).toEqual({ 'book-1': 'update_available' });
    expect(initial.nextDownloadedAtMap).toEqual({ 'book-1': '2026-11-25T10:00:00Z' });

    const downloading = reconcileNativeSyncStatuses(
      initial.nextSyncStatusMap,
      initial.nextDownloadedAtMap,
      [{ bookId: 'book-1', status: 'downloading', downloadedAt: null }]
    );
    expect(downloading.nextSyncStatusMap).toEqual({ 'book-1': 'update_available' });
    expect(downloading.nextDownloadedAtMap).toEqual({ 'book-1': '2026-11-25T10:00:00Z' });

    const canceled = reconcileNativeSyncStatuses(
      downloading.nextSyncStatusMap,
      downloading.nextDownloadedAtMap,
      [{ bookId: 'book-1', status: 'downloaded', downloadedAt: '2026-11-25T10:00:00Z' }]
    );
    expect(canceled.nextSyncStatusMap).toEqual({ 'book-1': 'update_available' });
    expect(canceled.nextDownloadedAtMap).toEqual({ 'book-1': '2026-11-25T10:00:00Z' });
  });

  it('transitions update_available to current when an update completes with a new downloadedAt', () => {
    const completed = reconcileNativeSyncStatuses(
      { 'book-1': 'update_available' },
      { 'book-1': '2026-11-25T10:00:00Z' },
      [{ bookId: 'book-1', status: 'downloaded', downloadedAt: '2026-11-26T23:30:00Z' }]
    );
    expect(completed.nextSyncStatusMap).toEqual({ 'book-1': 'current' });
    expect(completed.nextDownloadedAtMap).toEqual({ 'book-1': '2026-11-26T23:30:00Z' });
  });

  it('removes sync status and downloadedAt entries when a book is removed from the snapshot', () => {
    const removed = reconcileNativeSyncStatuses(
      { 'book-1': 'update_available', 'book-2': 'current' },
      { 'book-1': '2026-11-25T10:00:00Z', 'book-2': '2026-11-25T11:00:00Z' },
      [{ bookId: 'book-2', status: 'downloaded', downloadedAt: '2026-11-25T11:00:00Z' }]
    );
    expect(removed.nextSyncStatusMap).toEqual({ 'book-2': 'current' });
    expect(removed.nextDownloadedAtMap).toEqual({ 'book-2': '2026-11-25T11:00:00Z' });
  });
});
