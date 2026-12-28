import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import {
  type CachedCoverObjectUrl,
  reconcileCoverObjectUrls,
} from '../src/context/DownloadsContext';
import {
  buildPageHideProgressPayload,
  resolvePlaybackActivityPosition,
} from '../src/context/player/preferences';
import { PlayerProvider, usePlayerState } from '../src/context/PlayerContext';
import { booksApi } from '../src/lib/api/books';
import { playerApi } from '../src/lib/api/player';
import * as offlineDb from '../src/lib/offline-db';
import type { BookDetail, PlaybackPositionHistoryEntry } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

function makeMultiTrackBook(overrides: Partial<BookDetail> = {}): BookDetail {
  return {
    id: 'book-mt',
    libraryId: 'lib-1',
    title: 'Multi-Track Epic',
    subtitle: null,
    author: 'Author',
    authors: [],
    narrator: null,
    narrators: [],
    series: null,
    seriesSequence: null,
    seriesList: [],
    description: null,
    publisher: null,
    publishedYear: null,
    publishedDate: null,
    language: null,
    isbn: null,
    asin: null,
    genres: [],
    tags: [],
    rating: null,
    ratingCount: null,
    userRating: null,
    userReview: null,
    isExplicit: false,
    isAbridged: false,
    durationSec: 1100,
    sizeBytes: 2000,
    trackCount: 2,
    chapterCount: 3,
    audioCodec: 'mp3',
    hasCover: false,
    coverUrl: null,
    isMatched: false,
    isOrganized: null,
    fileMetadataSynced: null,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    progress: {
      bookId: 'book-mt',
      trackId: 'track-2',
      positionSec: 150,
      overallPositionSec: 750,
      isFinished: true,
      finishedAt: '2026-01-02T00:00:00Z',
      clientUpdatedAt: '2026-01-02T00:00:00Z',
      serverUpdatedAt: '2026-01-02T00:00:00Z',
    },
    tracks: [
      {
        id: 'track-1',
        index: 0,
        title: 'Part 1',
        durationSec: 600,
        sizeBytes: 1000,
        mimeType: 'audio/mpeg',
        filename: 'part1.mp3',
        streamUrl: '/api/books/book-mt/stream/track-1',
      },
      {
        id: 'track-2',
        index: 1,
        title: 'Part 2',
        durationSec: 500,
        sizeBytes: 1000,
        mimeType: 'audio/mpeg',
        filename: 'part2.mp3',
        streamUrl: '/api/books/book-mt/stream/track-2',
      },
    ],
    chapters: [
      {
        id: 'ch-1',
        bookId: 'book-mt',
        trackId: 'track-1',
        index: 0,
        title: 'Track 1 Chapter',
        startSec: 0,
        endSec: 600,
      },
      {
        id: 'ch-2',
        bookId: 'book-mt',
        trackId: 'track-2',
        index: 1,
        title: 'Track 2 Intro',
        startSec: 0,
        endSec: 100,
      },
      {
        id: 'ch-3',
        bookId: 'book-mt',
        trackId: 'track-2',
        index: 2,
        title: 'Track 2 Mid Chapter',
        startSec: 100,
        endSec: 250,
      },
    ],
    bookmarks: [],
    ...overrides,
  } as unknown as BookDetail;
}

describe('multi-track player progress, history jumps, and offline cover URLs', () => {
  let dom: DomTestEnvironment;
  const spies: Array<{ mockRestore: () => void }> = [];
  const originalAudio = (globalThis as { Audio?: unknown }).Audio;
  const originalCustomEvent = globalThis.CustomEvent;

  beforeEach(() => {
    dom = setupDomEnvironment();
    localStorage.clear();
    globalThis.CustomEvent = dom.window.CustomEvent as unknown as typeof CustomEvent;
    (globalThis as { Audio?: unknown }).Audio = class FakeAudioElement {
      preload = 'metadata';
      src = '';
      currentSrc = '';
      currentTime = 0;
      duration = 600;
      readyState = 4;
      error: MediaError | null = null;
      paused = true;
      playbackRate = 1;
      volume = 1;
      muted = false;
      private attrs = new Map<string, string>();
      addEventListener() {}
      removeEventListener() {}
      setAttribute(name: string, val: string) {
        this.attrs.set(name, val);
        if (name === 'src') {
          this.src = val;
          this.currentSrc = val;
        }
      }
      getAttribute(name: string) {
        return this.attrs.get(name) ?? (name === 'src' && this.src ? this.src : null);
      }
      removeAttribute(name: string) {
        this.attrs.delete(name);
        if (name === 'src') {
          this.src = '';
          this.currentSrc = '';
        }
      }
      load() {}
      play() {
        this.paused = false;
        return Promise.resolve();
      }
      pause() {
        this.paused = true;
      }
    };
  });

  afterEach(async () => {
    cleanup();
    await new Promise((r) => setTimeout(r, 0));
    for (const spy of spies.splice(0)) {
      spy.mockRestore();
    }
    dom.cleanup();
    globalThis.CustomEvent = originalCustomEvent;
    if (originalAudio === undefined) {
      delete (globalThis as { Audio?: unknown }).Audio;
    } else {
      (globalThis as { Audio?: unknown }).Audio = originalAudio;
    }
  });

  it('resolvePlaybackActivityPosition resolves track-relative chapters on track 2+', () => {
    const book = makeMultiTrackBook();
    const res = resolvePlaybackActivityPosition({
      book,
      trackIndex: 1,
      audio: { readyState: 4, error: null, currentTime: 150 },
      pendingSeekSec: null,
      fallbackCurrentTime: 150,
    });

    expect(res).toEqual({
      trackId: 'track-2',
      positionSec: 150,
      overallPositionSec: 750,
      chapterTitle: 'Track 2 Mid Chapter',
    });
  });

  it('buildPageHideProgressPayload computes overallPositionSec and preserves isFinished', () => {
    const finishedBook = makeMultiTrackBook();
    const payloadFinished = buildPageHideProgressPayload({
      book: finishedBook,
      trackIndex: 1,
      positionSec: 123.456,
      updatedAt: '2026-01-03T00:00:00.000Z',
    });

    expect(payloadFinished).toEqual({
      trackId: 'track-2',
      positionSec: 123.46,
      overallPositionSec: 723.46,
      isFinished: true,
      updatedAt: '2026-01-03T00:00:00.000Z',
    });

    const unfinishedBook = makeMultiTrackBook({ progress: null });
    const payloadUnfinished = buildPageHideProgressPayload({
      book: unfinishedBook,
      trackIndex: 1,
      positionSec: 50,
      updatedAt: '2026-01-03T00:00:00.000Z',
    });
    expect(payloadUnfinished.isFinished).toBe(false);
    expect(payloadUnfinished.overallPositionSec).toBe(650);
  });

  it('jumpToHistoryEntry records only history_jump without a duplicate seek entry', async () => {
    const book = makeMultiTrackBook({
      progress: {
        bookId: 'book-mt',
        trackId: 'track-1',
        positionSec: 200,
        overallPositionSec: 200,
        isFinished: false,
        finishedAt: null,
        clientUpdatedAt: '2026-01-02T00:00:00Z',
        serverUpdatedAt: '2026-01-02T00:00:00Z',
      },
    });

    spies.push(spyOn(booksApi, 'getBook').mockResolvedValue(book));
    spies.push(spyOn(offlineDb, 'getOfflineBook').mockResolvedValue(null));
    spies.push(spyOn(offlineDb, 'getPendingProgress').mockResolvedValue(null));
    spies.push(spyOn(offlineDb, 'getTrackAudioBlob').mockResolvedValue(null));
    spies.push(spyOn(offlineDb, 'updateOfflineBookProgress').mockResolvedValue(undefined));
    spies.push(spyOn(offlineDb, 'savePendingProgress').mockResolvedValue(undefined));
    spies.push(spyOn(playerApi, 'getPreferences').mockRejectedValue(new Error('offline')));
    spies.push(
      spyOn(playerApi, 'getProgressDelta').mockResolvedValue({
        serverTime: '2026-01-02T00:00:00Z',
        items: [],
      })
    );
    spies.push(spyOn(playerApi, 'listPlaybackHistory').mockResolvedValue({ items: [] }));
    spies.push(
      spyOn(playerApi, 'putProgress').mockResolvedValue({
        applied: true,
        progress: book.progress!,
      })
    );

    const recordedReasons: string[] = [];
    spies.push(
      spyOn(playerApi, 'recordPlaybackHistory').mockImplementation(async (_bookId, input) => {
        const reason = input.reason ?? 'seek';
        recordedReasons.push(reason);
        return {
          deduplicated: false,
          entry: {
            id: `h-${recordedReasons.length}`,
            bookId: book.id,
            trackId: input.trackId ?? null,
            positionSec: input.positionSec,
            chapterTitle: input.chapterTitle ?? null,
            reason,
            createdAt: input.createdAt ?? new Date().toISOString(),
          },
        };
      })
    );

    let player!: ReturnType<typeof usePlayerState>;
    function Probe() {
      player = usePlayerState();
      return null;
    }

    render(
      <PlayerProvider>
        <Probe />
      </PlayerProvider>
    );

    await act(async () => {
      await player.playBook('book-mt', { trackId: 'track-1', positionSec: 200, autoplay: false });
    });

    await waitFor(() => {
      expect(player.book?.id).toBe('book-mt');
    });

    recordedReasons.length = 0;

    const historyEntry: PlaybackPositionHistoryEntry = {
      id: 'hist-1',
      bookId: 'book-mt',
      trackId: 'track-1',
      positionSec: 50,
      chapterTitle: 'Track 1 Chapter',
      reason: 'pause',
      createdAt: '2026-01-02T00:00:00.000Z',
    };

    await act(async () => {
      await player.jumpToHistoryEntry(historyEntry);
    });

    expect(recordedReasons).toEqual(['history_jump']);
  });

  it('reconcileCoverObjectUrls revokes and recreates ObjectURL on cover refresh while retaining unchanged covers', () => {
    let urlCounter = 0;
    const revoked: string[] = [];
    const fakeUrlApi = {
      createObjectURL: mock(() => `blob:cover-${++urlCounter}`),
      revokeObjectURL: mock((url: string) => {
        revoked.push(url);
      }),
    };

    const makeRecord = (overrides?: {
      downloadedAt?: string;
      coverUpdatedAt?: string;
      coverUrl?: string | null;
      updatedAt?: string;
      blobContent?: string;
      omitBlob?: boolean;
    }) => ({
      bookId: 'book-1',
      downloadedAt: overrides?.downloadedAt ?? '2026-01-01T00:00:00.000Z',
      coverUpdatedAt: overrides?.coverUpdatedAt,
      coverBlob: overrides?.omitBlob
        ? undefined
        : new Blob([overrides?.blobContent ?? 'img-v1'], { type: 'image/jpeg' }),
      detail: {
        coverUrl: overrides?.coverUrl ?? '/api/books/book-1/cover?v=1',
        updatedAt: overrides?.updatedAt ?? '2026-01-01T00:00:00.000Z',
      },
    });

    // 1. Initial load creates URL #1
    const map1: Map<string, CachedCoverObjectUrl> = reconcileCoverObjectUrls(
      new Map(),
      [makeRecord()],
      fakeUrlApi
    );
    expect(map1.get('book-1')?.url).toBe('blob:cover-1');
    expect(revoked).toEqual([]);

    // 2. Routine refresh with newly cloned Blob of identical metadata retains URL #1 (no flicker/revoke)
    const map2 = reconcileCoverObjectUrls(map1, [makeRecord()], fakeUrlApi);
    expect(map2.get('book-1')?.url).toBe('blob:cover-1');
    expect(fakeUrlApi.createObjectURL).toHaveBeenCalledTimes(1);
    expect(revoked).toEqual([]);

    // 3. Metadata refresh stamps coverUpdatedAt -> revokes URL #1 and creates URL #2
    const map3 = reconcileCoverObjectUrls(
      map2,
      [makeRecord({ coverUpdatedAt: '2026-01-02T00:00:00.000Z', blobContent: 'img-v2-bytes' })],
      fakeUrlApi
    );
    expect(map3.get('book-1')?.url).toBe('blob:cover-2');
    expect(revoked).toEqual(['blob:cover-1']);

    // 4. Redownload updates downloadedAt -> revokes URL #2 and creates URL #3
    const map4 = reconcileCoverObjectUrls(
      map3,
      [
        makeRecord({
          downloadedAt: '2026-01-03T00:00:00.000Z',
          coverUpdatedAt: '2026-01-02T00:00:00.000Z',
          blobContent: 'img-v2-bytes',
        }),
      ],
      fakeUrlApi
    );
    expect(map4.get('book-1')?.url).toBe('blob:cover-3');
    expect(revoked).toEqual(['blob:cover-1', 'blob:cover-2']);

    // 5. Removing book revokes URL #3
    const map5 = reconcileCoverObjectUrls(map4, [], fakeUrlApi);
    expect(map5.size).toBe(0);
    expect(revoked).toEqual(['blob:cover-1', 'blob:cover-2', 'blob:cover-3']);
  });
});
