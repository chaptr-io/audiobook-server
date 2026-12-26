import { describe, expect, it } from 'bun:test';
import { fetchServerBookWithTimeout, resolvePlaybackBookDetail } from '../src/lib/download-sync';
import type { BookDetail, Track } from '../src/types/api';

function makeBookDetail(id: string, positionSec: number): BookDetail {
  return {
    id,
    title: 'Test Book',
    progress: {
      bookId: id,
      trackId: 't1',
      positionSec,
      isFinished: false,
      clientUpdatedAt: '2026-11-30T12:00:00.000Z',
      serverUpdatedAt: '2026-11-30T12:00:00.000Z',
    },
    tracks: [],
    chapters: [],
    bookmarks: [],
  } as unknown as BookDetail;
}

describe('fetchServerBookWithTimeout', () => {
  it('returns null immediately without calling fetchBook when offline', async () => {
    let called = false;
    const result = await fetchServerBookWithTimeout({
      isOnline: false,
      timeoutMs: 50,
      fetchBook: async () => {
        called = true;
        return makeBookDetail('b1', 2100);
      },
    });
    expect(result).toBeNull();
    expect(called).toBe(false);
  });

  it('returns the fresh server book when fetch resolves before timeout', async () => {
    const fresh = makeBookDetail('b1', 2100);
    let lateCalled = false;
    const result = await fetchServerBookWithTimeout({
      isOnline: true,
      timeoutMs: 200,
      fetchBook: async () => fresh,
      onLateSuccess: () => {
        lateCalled = true;
      },
    });
    expect(result).toBe(fresh);
    expect(lateCalled).toBe(false);
  });

  it('returns null on timeout and invokes onLateSuccess when fetch resolves later', async () => {
    const fresh = makeBookDetail('b1', 2100);
    let resolveFetch!: (book: BookDetail) => void;
    const fetchPromise = new Promise<BookDetail>((resolve) => {
      resolveFetch = resolve;
    });

    const lateRef: { book: BookDetail | null } = { book: null };
    const result = await fetchServerBookWithTimeout({
      isOnline: true,
      timeoutMs: 15,
      fetchBook: () => fetchPromise,
      onLateSuccess: (book) => {
        lateRef.book = book;
      },
    });

    expect(result).toBeNull();
    expect(lateRef.book).toBeNull();

    resolveFetch(fresh);
    await new Promise((r) => setTimeout(r, 10));
    expect(lateRef.book).toBe(fresh);
  });

  it('returns null without throwing when fetch rejects', async () => {
    const result = await fetchServerBookWithTimeout({
      isOnline: true,
      timeoutMs: 100,
      fetchBook: async () => {
        throw new Error('network error');
      },
    });
    expect(result).toBeNull();
  });
});

describe('resolvePlaybackBookDetail cross-version progress remapping', () => {
  const makeTrack = (id: string, trackIndex: number, durationSec: number): Track => ({
    id,
    bookId: 'b1',
    filename: `${id}.mp3`,
    relativePath: `book/${id}.mp3`,
    fullPath: `/books/book/${id}.mp3`,
    title: null,
    trackIndex,
    discNumber: null,
    trackNumber: trackIndex + 1,
    durationSec,
    sizeBytes: 1000,
    mimeType: 'audio/mpeg',
    codec: 'mp3',
    bitrate: 128000,
    sampleRate: 44100,
    channels: 2,
    fingerprint: `fp-${id}`,
    streamUrl: `/api/books/b1/stream/${id}`,
    downloadUrl: `/api/books/b1/download/${id}`,
  });

  it('remaps single-file server M4B progress onto locally downloaded multi-track MP3s', () => {
    const serverBook = {
      ...makeBookDetail('b1', 2000),
      durationSec: 2646.17,
      tracks: [makeTrack('m4b-1', 0, 2646.17)],
      progress: {
        bookId: 'b1',
        trackId: 'm4b-1',
        positionSec: 2000,
        overallPositionSec: 2000,
        isFinished: false,
        finishedAt: null,
        clientUpdatedAt: '2026-12-19T00:00:00.000Z',
        serverUpdatedAt: '2026-12-19T00:00:00.000Z',
      },
    } as unknown as BookDetail;

    const offlineBook = {
      ...makeBookDetail('b1', 0),
      durationSec: 2646.17,
      tracks: [
        makeTrack('mp3-1', 0, 653.58),
        makeTrack('mp3-2', 1, 1214.56),
        makeTrack('mp3-3', 2, 778.03),
      ],
    } as unknown as BookDetail;

    const { detail, usingOfflineTimeline } = resolvePlaybackBookDetail(serverBook, offlineBook);
    expect(usingOfflineTimeline).toBe(true);
    expect(detail?.tracks.map((t) => t.id)).toEqual(['mp3-1', 'mp3-2', 'mp3-3']);
    expect(detail?.progress?.trackId).toBe('mp3-3');
    expect(detail?.progress?.positionSec).toBeCloseTo(2000 - (653.58 + 1214.56), 2);
  });
});
