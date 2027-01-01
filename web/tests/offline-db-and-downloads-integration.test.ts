import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import React from 'react';
import { DownloadsProvider, useDownloads } from '../src/context/DownloadsContext';
import { SERVER_RECONNECTED_EVENT } from '../src/lib/events';
import {
  clearAllOfflineData,
  countPendingSyncItems,
  deleteOfflineBook,
  deleteOfflineEbook,
  deletePendingBookmarkOp,
  deletePendingNoteIfUnchanged,
  deletePendingPreferencesPatchIfUnchanged,
  deletePendingProgressIfUnchanged,
  deletePendingReadingProgressIfUnchanged,
  deletePendingSession,
  getOfflineBook,
  getOfflineEbook,
  getPendingPreferencesPatch,
  getPendingProgress,
  getTrackAudioBlob,
  hasTrackAudio,
  isUpdatedAtOlderOrEqual,
  listOfflineBooks,
  listPendingBookmarkOps,
  listPendingNotes,
  listPendingProgress,
  listPendingReadingProgress,
  listPendingSessions,
  type OfflineBookRecord,
  putOfflineBook,
  queuePendingReadingProgress,
  remapOfflineBookBookmarkId,
  remapPendingBookmarkOpIds,
  saveOfflineEbook,
  savePendingBookmarkOp,
  savePendingNote,
  savePendingPreferencesPatch,
  savePendingProgress,
  savePendingSession,
  saveTrackAudio,
  updateOfflineBookProgress,
} from '../src/lib/offline-db';
import {
  downloadBookToWeb,
  refreshOfflineBookMetadata,
  type WebDownloadProgress,
} from '../src/lib/web-downloads';
import type { BookDetail, Bookmark, Progress, Track } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

const OFFLINE_DB_NAME = 'audiobook_offline_v1';

async function deleteIdb(name: string): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  await new Promise<void>((resolve) => {
    try {
      const req = indexedDB.deleteDatabase(name);
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
      req.onblocked = () => resolve();
    } catch {
      resolve();
    }
  });
}

class InMemoryCache {
  private readonly entries = new Map<string, { body: Uint8Array; headers: [string, string][] }>();

  private keyOf(req: RequestInfo | URL): string {
    if (typeof req === 'string') return req;
    if (req instanceof URL) return req.pathname + req.search;
    return req.url.startsWith('http') ? new URL(req.url).pathname : req.url;
  }

  async put(req: RequestInfo | URL, res: Response): Promise<void> {
    const key = this.keyOf(req);
    const buf = new Uint8Array(await res.arrayBuffer());
    const headers: [string, string][] = [];
    res.headers.forEach((v, k) => {
      headers.push([k, v]);
    });
    this.entries.set(key, { body: buf, headers });
  }

  async match(req: RequestInfo | URL): Promise<Response | undefined> {
    const entry = this.entries.get(this.keyOf(req));
    if (!entry) return undefined;
    return new Response(new Uint8Array(entry.body), {
      status: 200,
      headers: entry.headers,
    });
  }

  async delete(req: RequestInfo | URL): Promise<boolean> {
    return this.entries.delete(this.keyOf(req));
  }

  async keys(): Promise<Request[]> {
    return Array.from(this.entries.keys()).map((k) => new Request(`http://localhost:5173${k}`));
  }

  hasKey(url: string): boolean {
    return this.entries.has(url);
  }
}

class InMemoryCacheStorage {
  readonly cachesMap = new Map<string, InMemoryCache>();
  readonly deletedNames: string[] = [];

  async open(name: string): Promise<InMemoryCache> {
    let cache = this.cachesMap.get(name);
    if (!cache) {
      cache = new InMemoryCache();
      this.cachesMap.set(name, cache);
    }
    return cache;
  }

  async delete(name: string): Promise<boolean> {
    this.deletedNames.push(name);
    return this.cachesMap.delete(name);
  }

  async keys(): Promise<string[]> {
    return Array.from(this.cachesMap.keys());
  }
}

function makeTrack(bookId: string, id: string, index: number, bytes: Uint8Array): Track {
  return {
    id,
    bookId,
    filename: `track-${index + 1}.m4b`,
    relativePath: `Book/track-${index + 1}.m4b`,
    fullPath: `/books/Book/track-${index + 1}.m4b`,
    title: `Track ${index + 1}`,
    trackIndex: index,
    discNumber: null,
    trackNumber: index + 1,
    durationSec: 300,
    sizeBytes: bytes.byteLength,
    mimeType: 'audio/mp4',
    codec: 'aac',
    bitrate: 128000,
    sampleRate: 44100,
    channels: 2,
    fingerprint: `fp-${id}-${bytes.byteLength}`,
    streamUrl: `/api/books/${bookId}/stream/${id}`,
    downloadUrl: `/api/books/${bookId}/download/${id}`,
  };
}

function makeBookDetail(
  bookId: string,
  tracks: Track[],
  overrides: Partial<BookDetail> = {}
): BookDetail {
  return {
    id: bookId,
    libraryId: 'lib-1',
    title: `Book ${bookId}`,
    subtitle: null,
    author: 'Brandon Sanderson',
    authors: [{ id: 'a1', name: 'Brandon Sanderson' }],
    narrator: 'Michael Kramer',
    narrators: [{ id: 'n1', name: 'Michael Kramer' }],
    series: 'Stormlight',
    seriesIndex: '1',
    seriesList: [{ id: 's1', name: 'Stormlight', sequence: '1' }],
    description: 'Epic fantasy',
    publisher: 'Tor',
    publishedYear: 2010,
    publishedDate: '2010-08-31',
    language: 'English',
    isbn: null,
    asin: 'B001TEST',
    genres: ['Fantasy'],
    tags: [],
    rating: 4.9,
    ratingCount: 1000,
    ratingSource: null,
    userRating: null,
    userReview: null,
    explicit: false,
    abridged: false,
    durationSec: tracks.reduce((s, t) => s + t.durationSec, 0),
    sizeBytes: tracks.reduce((s, t) => s + t.sizeBytes, 0),
    chapterCount: 0,
    audioCodec: 'aac',
    isSingleFile: tracks.length === 1,
    hasCover: true,
    coverUrl: `/api/books/${bookId}/cover?v=1`,
    loudness: null,
    isMatched: true,
    matchedSource: 'audible:us',
    matchedMethod: 'quick',
    matchedAt: '2026-01-01T00:00:00.000Z',
    isOrganized: true,
    organizedAt: null,
    fileMetadataSynced: true,
    fileMetadataDiffCount: 0,
    missingAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    progress: null,
    folderId: 'folder-1',
    folderFullPath: '/books',
    relativePath: `Book ${bookId}`,
    fullPath: `/books/Book ${bookId}`,
    pathKind: 'folder',
    tracks,
    chapters: [],
    bookmarks: [],
    ebooks: [],
    ...overrides,
  };
}

function makeStreamingResponse(bytes: Uint8Array, contentType = 'audio/mp4'): Response {
  const half = Math.max(1, Math.floor(bytes.byteLength / 2));
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes.slice(0, half));
      if (half < bytes.byteLength) {
        controller.enqueue(bytes.slice(half));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Content-Length': String(bytes.byteLength),
    },
  });
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('Real fake-indexeddb offline-db & web-downloads integration', () => {
  const origIndexedDB = (globalThis as { indexedDB?: unknown }).indexedDB;
  const origIDBKeyRange = (globalThis as { IDBKeyRange?: unknown }).IDBKeyRange;
  const origCaches = (globalThis as { caches?: unknown }).caches;
  const origEvent = (globalThis as { Event?: unknown }).Event;
  const origCustomEvent = (globalThis as { CustomEvent?: unknown }).CustomEvent;
  const origFetch = globalThis.fetch;
  let dom: DomTestEnvironment;
  let cacheStorage: InMemoryCacheStorage;

  beforeEach(async () => {
    dom = setupDomEnvironment();
    (globalThis as { Event?: unknown }).Event = dom.window.Event;
    (globalThis as { CustomEvent?: unknown }).CustomEvent = dom.window.CustomEvent;
    await deleteIdb(OFFLINE_DB_NAME);
    const factory = new IDBFactory();
    (globalThis as { indexedDB?: unknown }).indexedDB = factory;
    (globalThis as { IDBKeyRange?: unknown }).IDBKeyRange = IDBKeyRange;
    cacheStorage = new InMemoryCacheStorage();
    (globalThis as { caches?: unknown }).caches = cacheStorage;
    Object.defineProperty(window, 'caches', {
      configurable: true,
      writable: true,
      value: cacheStorage,
    });
  });

  afterEach(async () => {
    globalThis.fetch = origFetch;
    await deleteIdb(OFFLINE_DB_NAME);
    if (origEvent === undefined) {
      delete (globalThis as { Event?: unknown }).Event;
    } else {
      (globalThis as { Event?: unknown }).Event = origEvent;
    }
    if (origCustomEvent === undefined) {
      delete (globalThis as { CustomEvent?: unknown }).CustomEvent;
    } else {
      (globalThis as { CustomEvent?: unknown }).CustomEvent = origCustomEvent;
    }
    if (origIndexedDB === undefined) {
      delete (globalThis as { indexedDB?: unknown }).indexedDB;
    } else {
      (globalThis as { indexedDB?: unknown }).indexedDB = origIndexedDB;
    }
    if (origIDBKeyRange === undefined) {
      delete (globalThis as { IDBKeyRange?: unknown }).IDBKeyRange;
    } else {
      (globalThis as { IDBKeyRange?: unknown }).IDBKeyRange = origIDBKeyRange;
    }
    if (origCaches === undefined) {
      delete (globalThis as { caches?: unknown }).caches;
    } else {
      (globalThis as { caches?: unknown }).caches = origCaches;
    }
    await act(async () => {
      cleanup();
    });
    dom.cleanup();
  });

  describe('offline-db CRUD, ordering, and BUG-6 timestamp comparison', () => {
    it('persists, updates, lists, and clears offline books, progress, sessions, and bookmark ops', async () => {
      const t1 = makeTrack('b1', 't1', 0, new Uint8Array([1, 2, 3, 4]));
      const t2 = makeTrack('b2', 't2', 0, new Uint8Array([5, 6, 7, 8]));
      const rec1: OfflineBookRecord = {
        bookId: 'b1',
        detail: makeBookDetail('b1', [t1], {
          bookmarks: [
            {
              id: 'local-bm-1',
              bookId: 'b1',
              trackId: 't1',
              positionSec: 45,
              timeSec: 45,
              title: 'Offline note',
              createdAt: '2026-01-01T00:00:00.000Z',
              updatedAt: '2026-01-01T00:00:00.000Z',
            },
          ],
        }),
        downloadedAt: '2026-01-01T08:00:00.000Z',
        totalBytes: 4,
        trackIds: ['t1'],
        storageBackend: 'idb',
      };
      const rec2: OfflineBookRecord = {
        bookId: 'b2',
        detail: makeBookDetail('b2', [t2]),
        downloadedAt: '2026-01-02T08:00:00.000Z',
        totalBytes: 4,
        trackIds: ['t2'],
        storageBackend: 'idb',
      };

      await putOfflineBook(rec1);
      await putOfflineBook(rec2);

      // listOfflineBooks sorts descending by downloadedAt
      const books = await listOfflineBooks();
      expect(books.map((b) => b.bookId)).toEqual(['b2', 'b1']);

      // updateOfflineBookProgress updates the stored detail.progress
      const newProgress: Progress = {
        bookId: 'b1',
        trackId: 't1',
        positionSec: 180,
        overallPositionSec: 180,
        isFinished: false,
        finishedAt: null,
        clientUpdatedAt: '2026-01-03T10:00:00.000Z',
        serverUpdatedAt: '2026-01-03T10:00:01.000Z',
      };
      await updateOfflineBookProgress('b1', newProgress);
      const fetchedB1 = await getOfflineBook('b1');
      expect(fetchedB1?.detail.progress).toEqual(newProgress);

      // savePendingSession + listPendingSessions + deletePendingSession
      await savePendingSession({
        id: 'sess-1',
        bookId: 'b1',
        startedAt: '2026-01-03T09:00:00.000Z',
        endedAt: '2026-01-03T09:15:00.000Z',
        timeListeningSec: 900,
        startPositionSec: 0,
        endPositionSec: 900,
        playbackRate: 1.25,
      });
      expect(await listPendingSessions()).toHaveLength(1);

      // savePendingBookmarkOp + ordering + remapPendingBookmarkOpIds + remapOfflineBookBookmarkId
      await savePendingBookmarkOp({
        id: 'op-2',
        bookId: 'b1',
        op: 'update',
        bookmarkId: 'local-bm-1',
        title: 'Renamed note',
        createdAt: '2026-01-03T10:02:00.000Z',
      });
      await savePendingBookmarkOp({
        id: 'op-1',
        bookId: 'b1',
        op: 'create',
        bookmarkId: 'local-bm-1',
        timeSec: 45,
        title: 'Offline note',
        createdAt: '2026-01-03T10:01:00.000Z',
      });
      const opsBefore = await listPendingBookmarkOps();
      expect(opsBefore.map((o) => o.id)).toEqual(['op-1', 'op-2']);

      await remapPendingBookmarkOpIds('local-bm-1', 'server-bm-99');
      const opsAfter = await listPendingBookmarkOps();
      expect(opsAfter.every((o) => o.bookmarkId === 'server-bm-99')).toBe(true);

      const serverBookmark: Bookmark = {
        id: 'server-bm-99',
        bookId: 'b1',
        trackId: 't1',
        positionSec: 45,
        timeSec: 45,
        title: 'Offline note',
        createdAt: '2026-01-03T10:01:00.000Z',
        updatedAt: '2026-01-03T10:01:00.000Z',
      };
      await remapOfflineBookBookmarkId('b1', 'local-bm-1', serverBookmark);
      expect((await getOfflineBook('b1'))?.detail.bookmarks[0]?.id).toBe('server-bm-99');

      // savePendingProgress + countPendingSyncItems
      await savePendingProgress({
        bookId: 'b1',
        trackId: 't1',
        positionSec: 210,
        isFinished: false,
        updatedAt: '2026-01-03T10:05:00.000Z',
      });
      expect(await countPendingSyncItems()).toBe(4); // 1 progress + 1 session + 2 bookmark ops

      await deletePendingSession('sess-1');
      await deletePendingBookmarkOp('op-1');
      expect(await countPendingSyncItems()).toBe(2);

      // deleteOfflineBook removes the book and its track blobs
      await deleteOfflineBook('b2');
      expect(await getOfflineBook('b2')).toBeNull();

      // clearAllOfflineData wipes all IDB stores and Cache API caches
      await clearAllOfflineData();
      expect(await listOfflineBooks()).toEqual([]);
      expect(await listPendingProgress()).toEqual([]);
      expect(await listPendingSessions()).toEqual([]);
      expect(await listPendingBookmarkOps()).toEqual([]);
      expect(await countPendingSyncItems()).toBe(0);
      expect(cacheStorage.deletedNames).toContain('audiobook-offline-audio-v1');
      expect(cacheStorage.deletedNames).toContain('audiobook-cover-thumbs-v1');
    });

    it('BUG-6: compares fractional-second ISO timestamps chronologically against whole-second Z timestamps', async () => {
      const wholeSec = '2026-01-01T00:00:00Z';
      const halfSecLater = '2026-01-01T00:00:00.500Z';

      // Verify string comparison would have gotten this backwards ('.' < 'Z'), while Date.parse is right
      expect(halfSecLater < wholeSec).toBe(true);
      expect(isUpdatedAtOlderOrEqual(wholeSec, halfSecLater)).toBe(true);
      expect(isUpdatedAtOlderOrEqual(halfSecLater, wholeSec)).toBe(false);

      // Save whole-second progress first, then newer fractional-second progress -> newer MUST win
      await savePendingProgress({
        bookId: 'bug6-book',
        trackId: 't1',
        positionSec: 100,
        isFinished: false,
        updatedAt: wholeSec,
      });
      await savePendingProgress({
        bookId: 'bug6-book',
        trackId: 't1',
        positionSec: 250,
        isFinished: false,
        updatedAt: halfSecLater,
      });
      expect((await getPendingProgress('bug6-book'))?.positionSec).toBe(250);
      expect((await getPendingProgress('bug6-book'))?.updatedAt).toBe(halfSecLater);

      // Writing stale whole-second progress must NOT overwrite the newer fractional-second entry
      await savePendingProgress({
        bookId: 'bug6-book',
        trackId: 't1',
        positionSec: 90,
        isFinished: false,
        updatedAt: wholeSec,
      });
      expect((await getPendingProgress('bug6-book'))?.positionSec).toBe(250);

      // deletePendingProgressIfUnchanged with older whole-second timestamp must NOT delete .500Z entry
      const deletedStale = await deletePendingProgressIfUnchanged('bug6-book', wholeSec);
      expect(deletedStale).toBe(false);
      expect((await getPendingProgress('bug6-book'))?.positionSec).toBe(250);

      // deletePendingProgressIfUnchanged with matching .500Z timestamp deletes it
      const deletedExact = await deletePendingProgressIfUnchanged('bug6-book', halfSecLater);
      expect(deletedExact).toBe(true);
      expect(await getPendingProgress('bug6-book')).toBeNull();
    });
  });

  describe('downloadBookToWeb() and refreshOfflineBookMetadata()', () => {
    it('downloads a multi-track book into Cache API and persists record + coverBlob in IDB', async () => {
      const track1Bytes = new Uint8Array([10, 20, 30, 40, 50, 60]);
      const track2Bytes = new Uint8Array([70, 80, 90, 100]);
      const coverBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
      const tracks = [
        makeTrack('book-multi', 't1', 0, track1Bytes),
        makeTrack('book-multi', 't2', 1, track2Bytes),
      ];
      const detail = makeBookDetail('book-multi', tracks);

      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url === '/api/books/book-multi') return jsonResponse(detail);
        if (url === '/api/books/book-multi/download/t1') return makeStreamingResponse(track1Bytes);
        if (url === '/api/books/book-multi/download/t2') return makeStreamingResponse(track2Bytes);
        if (url.startsWith('/api/books/book-multi/cover')) {
          return new Response(coverBytes, {
            status: 200,
            headers: { 'Content-Type': 'image/jpeg' },
          });
        }
        return jsonResponse({ error: 'Not found' }, 404);
      }) as unknown as typeof fetch;

      const phases: WebDownloadProgress['phase'][] = [];
      const record = await downloadBookToWeb('book-multi', {
        onProgress: (p) => phases.push(p.phase),
      });

      expect(record.storageBackend).toBe('cache');
      expect(record.trackIds).toEqual(['t1', 't2']);
      expect(record.totalBytes).toBe(10);
      expect(record.coverBlob).toBeDefined();
      expect(record.coverBlob?.size).toBe(4);
      expect(phases).toContain('downloading');
      expect(phases).toContain('saving');

      // Both tracks stored in Cache API and readable via offline-db helpers
      expect(await hasTrackAudio('book-multi', 't1', 6)).toBe(true);
      expect(await hasTrackAudio('book-multi', 't2', 4)).toBe(true);
      const blob1 = await getTrackAudioBlob('book-multi', 't1');
      const blob2 = await getTrackAudioBlob('book-multi', 't2');
      expect(Array.from(new Uint8Array(await blob1!.arrayBuffer()))).toEqual([
        10, 20, 30, 40, 50, 60,
      ]);
      expect(Array.from(new Uint8Array(await blob2!.arrayBuffer()))).toEqual([70, 80, 90, 100]);

      const stored = await getOfflineBook('book-multi');
      expect(stored?.bookId).toBe('book-multi');
      expect(stored?.trackIds).toEqual(['t1', 't2']);
    });

    it('falls back to IndexedDB trackBlobs when Cache API is unavailable or throws', async () => {
      // Case 1: window.caches unavailable during downloadBookToWeb
      Object.defineProperty(window, 'caches', {
        configurable: true,
        writable: true,
        value: undefined,
      });

      const bytes = new Uint8Array([1, 3, 5, 7, 9]);
      const detail = makeBookDetail('book-idb', [makeTrack('book-idb', 't1', 0, bytes)]);

      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url === '/api/books/book-idb') return jsonResponse(detail);
        if (url === '/api/books/book-idb/download/t1') return makeStreamingResponse(bytes);
        return new Response('', { status: 404 });
      }) as unknown as typeof fetch;

      const record = await downloadBookToWeb('book-idb');
      expect(record.storageBackend).toBe('idb');
      expect(await hasTrackAudio('book-idb', 't1', 5)).toBe(true);
      const loaded = await getTrackAudioBlob('book-idb', 't1');
      expect(Array.from(new Uint8Array(await loaded!.arrayBuffer()))).toEqual([1, 3, 5, 7, 9]);

      // Case 2: window.caches throws during saveTrackAudio -> transparent fallback to IDB
      Object.defineProperty(window, 'caches', {
        configurable: true,
        writable: true,
        value: {
          open: async () => {
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
          },
        },
      });
      const fallbackBytes = new Uint8Array([11, 22, 33]);
      const backend = await saveTrackAudio(
        'book-throw',
        't-fallback',
        new Blob([fallbackBytes], { type: 'audio/mpeg' }),
        'audio/mpeg'
      );
      expect(backend).toBe('idb');
      expect(await hasTrackAudio('book-throw', 't-fallback', 3)).toBe(true);
      const loadedFallback = await getTrackAudioBlob('book-throw', 't-fallback');
      expect(Array.from(new Uint8Array(await loadedFallback!.arrayBuffer()))).toEqual([11, 22, 33]);
    });

    it('stages multi-track overwrites so a mid-download failure preserves the previous copy', async () => {
      const oldT1 = new Uint8Array([1, 1, 1, 1]);
      const oldT2 = new Uint8Array([2, 2, 2, 2]);
      const newT1 = new Uint8Array([9, 9, 9, 9]);
      const newT3 = new Uint8Array([3, 3, 3, 3]);

      const v1Detail = makeBookDetail(
        'book-overwrite',
        [makeTrack('book-overwrite', 't1', 0, oldT1), makeTrack('book-overwrite', 't2', 1, oldT2)],
        { title: 'Version 1' }
      );
      const v2FailDetail = makeBookDetail(
        'book-overwrite',
        [
          makeTrack('book-overwrite', 't1', 0, newT1),
          makeTrack('book-overwrite', 't2', 1, new Uint8Array([8, 8, 8, 8])),
        ],
        { title: 'Version 2 Broken' }
      );

      let mode: 'v1' | 'v2_fail' | 'v2_ok' = 'v1';
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url === '/api/books/book-overwrite') {
          if (mode === 'v1') return jsonResponse(v1Detail);
          if (mode === 'v2_fail') return jsonResponse(v2FailDetail);
          return jsonResponse(
            makeBookDetail(
              'book-overwrite',
              [
                makeTrack('book-overwrite', 't1', 0, newT1),
                makeTrack('book-overwrite', 't3', 1, newT3),
              ],
              { title: 'Version 2 Good' }
            )
          );
        }
        if (url === '/api/books/book-overwrite/download/t1') {
          return makeStreamingResponse(mode === 'v1' ? oldT1 : newT1);
        }
        if (url === '/api/books/book-overwrite/download/t2') {
          if (mode === 'v2_fail') {
            return jsonResponse({ error: 'Track missing' }, 404);
          }
          return makeStreamingResponse(oldT2);
        }
        if (url === '/api/books/book-overwrite/download/t3') {
          return makeStreamingResponse(newT3);
        }
        return new Response('', { status: 404 });
      }) as unknown as typeof fetch;

      // 1. Initial clean download
      await downloadBookToWeb('book-overwrite');
      expect((await getOfflineBook('book-overwrite'))?.detail.title).toBe('Version 1');

      // 2. Overwrite fails on track 2 -> old track 1, old track 2, and Version 1 metadata stay intact
      mode = 'v2_fail';
      await expect(downloadBookToWeb('book-overwrite')).rejects.toThrow(
        'Failed to download track (404)'
      );
      expect((await getOfflineBook('book-overwrite'))?.detail.title).toBe('Version 1');
      const preservedT1 = await getTrackAudioBlob('book-overwrite', 't1');
      const preservedT2 = await getTrackAudioBlob('book-overwrite', 't2');
      expect(Array.from(new Uint8Array(await preservedT1!.arrayBuffer()))).toEqual([1, 1, 1, 1]);
      expect(Array.from(new Uint8Array(await preservedT2!.arrayBuffer()))).toEqual([2, 2, 2, 2]);

      // 3. Subsequent clean overwrite replacing t2 with t3 updates t1, writes t3, and deletes obsolete t2
      mode = 'v2_ok';
      await downloadBookToWeb('book-overwrite');
      expect((await getOfflineBook('book-overwrite'))?.detail.title).toBe('Version 2 Good');
      const updatedT1 = await getTrackAudioBlob('book-overwrite', 't1');
      const addedT3 = await getTrackAudioBlob('book-overwrite', 't3');
      expect(Array.from(new Uint8Array(await updatedT1!.arrayBuffer()))).toEqual([9, 9, 9, 9]);
      expect(Array.from(new Uint8Array(await addedT3!.arrayBuffer()))).toEqual([3, 3, 3, 3]);
      expect(await hasTrackAudio('book-overwrite', 't2')).toBe(false);
    });

    it('retries track download once after 401 by refreshing auth cookie', async () => {
      const bytes = new Uint8Array([42, 43, 44, 45]);
      const detail = makeBookDetail('book-401', [makeTrack('book-401', 't1', 0, bytes)]);
      let trackAttempts = 0;
      let refreshCalls = 0;

      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url === '/api/books/book-401') return jsonResponse(detail);
        if (url === '/api/auth/refresh' && init?.method === 'POST') {
          refreshCalls += 1;
          return jsonResponse({ ok: true }, 200);
        }
        if (url === '/api/books/book-401/download/t1') {
          trackAttempts += 1;
          if (trackAttempts === 1) {
            return jsonResponse({ error: 'Expired' }, 401);
          }
          return makeStreamingResponse(bytes);
        }
        return new Response('', { status: 404 });
      }) as unknown as typeof fetch;

      const record = await downloadBookToWeb('book-401');
      expect(refreshCalls).toBe(1);
      expect(trackAttempts).toBe(2);
      expect(record.totalBytes).toBe(4);
      const blob = await getTrackAudioBlob('book-401', 't1');
      expect(Array.from(new Uint8Array(await blob!.arrayBuffer()))).toEqual([42, 43, 44, 45]);
    });

    it('retries track download across transient 502 and 503 responses before succeeding', async () => {
      const bytes = new Uint8Array([7, 8, 9]);
      const detail = makeBookDetail('book-50x', [makeTrack('book-50x', 't1', 0, bytes)]);
      let trackAttempts = 0;
      const recordedBackoffDelays: number[] = [];

      // Accelerate the [1000, 2500]ms retry sleeps while asserting the exact requested delays
      const origSetTimeout = globalThis.setTimeout;
      globalThis.setTimeout = ((
        fn: (...args: unknown[]) => void,
        delay?: number,
        ...args: unknown[]
      ) => {
        if (delay === 1000 || delay === 2500) {
          recordedBackoffDelays.push(delay);
          return origSetTimeout(fn, 1, ...args);
        }
        return origSetTimeout(fn, delay, ...args);
      }) as typeof setTimeout;

      try {
        globalThis.fetch = (async (input: RequestInfo | URL) => {
          const url = typeof input === 'string' ? input : input.toString();
          if (url === '/api/books/book-50x') return jsonResponse(detail);
          if (url === '/api/books/book-50x/download/t1') {
            trackAttempts += 1;
            if (trackAttempts === 1) return jsonResponse({ error: 'Bad Gateway' }, 502);
            if (trackAttempts === 2) return jsonResponse({ error: 'Service Unavailable' }, 503);
            return makeStreamingResponse(bytes);
          }
          return new Response('', { status: 404 });
        }) as unknown as typeof fetch;

        const record = await downloadBookToWeb('book-50x');
        expect(trackAttempts).toBe(3);
        expect(recordedBackoffDelays).toEqual([1000, 2500]);
        expect(record.totalBytes).toBe(3);
      } finally {
        globalThis.setTimeout = origSetTimeout;
      }
    });

    it('refreshOfflineBookMetadata updates changed metadata/cover when tracks match and skips when tracks changed', async () => {
      const track = makeTrack('book-meta', 't1', 0, new Uint8Array([1, 2, 3, 4]));
      const existingProgress: Progress = {
        bookId: 'book-meta',
        trackId: 't1',
        positionSec: 120,
        isFinished: false,
        finishedAt: null,
        clientUpdatedAt: '2026-01-01T12:00:00.000Z',
        serverUpdatedAt: '2026-01-01T12:00:00.000Z',
      };
      const initialDetail = makeBookDetail('book-meta', [track], {
        title: 'Old Title',
        coverUrl: '/api/books/book-meta/cover?v=1',
        updatedAt: '2026-01-01T00:00:00.000Z',
        progress: existingProgress,
      });

      await putOfflineBook({
        bookId: 'book-meta',
        detail: initialDetail,
        downloadedAt: '2026-01-01T00:00:00.000Z',
        totalBytes: 4,
        trackIds: ['t1'],
        storageBackend: 'cache',
      });

      // Missing book returns false
      expect(await refreshOfflineBookMetadata('non-existent', initialDetail)).toBe(false);

      // Identical metadata returns false
      expect(await refreshOfflineBookMetadata('book-meta', initialDetail)).toBe(false);

      // Changed title + coverUrl with matching tracks updates IDB & fetches new cover, preserving progress
      const newCoverBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d]);
      let coverFetchCount = 0;
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.startsWith('/api/books/book-meta/cover')) {
          coverFetchCount += 1;
          return new Response(newCoverBytes, {
            status: 200,
            headers: { 'Content-Type': 'image/png' },
          });
        }
        return new Response('', { status: 404 });
      }) as unknown as typeof fetch;

      const updatedDetail = makeBookDetail('book-meta', [track], {
        title: 'Refreshed Title',
        coverUrl: '/api/books/book-meta/cover?v=2',
        updatedAt: '2026-01-02T00:00:00.000Z',
        progress: null,
      });
      expect(await refreshOfflineBookMetadata('book-meta', updatedDetail)).toBe(true);
      expect(coverFetchCount).toBe(1);

      const refreshed = await getOfflineBook('book-meta');
      expect(refreshed?.detail.title).toBe('Refreshed Title');
      expect(refreshed?.detail.progress).toEqual(existingProgress);
      expect(refreshed?.coverBlob?.size).toBe(5);
      expect(refreshed?.coverUpdatedAt).toBeDefined();

      // Changed track fingerprint -> returns false and does not overwrite
      const differentTrackDetail = makeBookDetail(
        'book-meta',
        [{ ...track, fingerprint: 'fp-changed' }],
        {
          title: 'Should Not Apply',
          updatedAt: '2026-01-03T00:00:00.000Z',
        }
      );
      expect(await refreshOfflineBookMetadata('book-meta', differentTrackDetail)).toBe(false);
      expect((await getOfflineBook('book-meta'))?.detail.title).toBe('Refreshed Title');
    });
  });

  describe('DownloadsContext reconnect sync flow with real fake-indexeddb', () => {
    function DownloadsProbe() {
      const ctx = useDownloads();
      const entry = ctx.getDownload('book-sync');
      return React.createElement(
        'div',
        null,
        React.createElement('span', { 'data-testid': 'online' }, String(ctx.isOnline)),
        React.createElement('span', { 'data-testid': 'pending' }, String(ctx.pendingSyncCount)),
        React.createElement('span', { 'data-testid': 'syncing' }, String(ctx.syncing)),
        React.createElement(
          'span',
          { 'data-testid': 'pos' },
          String(entry?.progress?.positionSec ?? -1)
        )
      );
    }

    it('flushes real IDB queues and updates UI state on SERVER_RECONNECTED_EVENT and online events', async () => {
      // Seed real IDB with a downloaded book + 3 queued sync items while offline
      const track = makeTrack('book-sync', 't1', 0, new Uint8Array([1, 2, 3, 4]));
      await putOfflineBook({
        bookId: 'book-sync',
        detail: makeBookDetail('book-sync', [track], {
          progress: {
            bookId: 'book-sync',
            trackId: 't1',
            positionSec: 10,
            isFinished: false,
            finishedAt: null,
            clientUpdatedAt: '2026-01-01T00:00:00.000Z',
            serverUpdatedAt: '2026-01-01T00:00:00.000Z',
          },
        }),
        downloadedAt: '2026-01-01T00:00:00.000Z',
        totalBytes: 4,
        trackIds: ['t1'],
        storageBackend: 'cache',
      });
      await savePendingProgress({
        bookId: 'book-sync',
        trackId: 't1',
        positionSec: 222,
        isFinished: false,
        updatedAt: '2026-01-01T01:00:00.000Z',
      });
      await savePendingSession({
        id: 'sess-sync-1',
        bookId: 'book-sync',
        startedAt: '2026-01-01T00:50:00.000Z',
        endedAt: '2026-01-01T01:00:00.000Z',
        timeListeningSec: 600,
        startPositionSec: 10,
        endPositionSec: 222,
        playbackRate: 1,
      });
      await savePendingBookmarkOp({
        id: 'op-bm-1',
        bookId: 'book-sync',
        op: 'create',
        bookmarkId: 'local-bm-1',
        timeSec: 200,
        title: 'Sync bookmark',
        createdAt: '2026-01-01T00:55:00.000Z',
      });

      let onlineState = false;
      Object.defineProperty(navigator, 'onLine', {
        configurable: true,
        get: () => onlineState,
      });

      const apiCalls: Array<{ method: string; url: string }> = [];
      let serverPosition = 222;

      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input.toString();
        const method = (init?.method ?? 'GET').toUpperCase();
        apiCalls.push({ method, url });
        if (url === '/api/books/book-sync/progress' && method === 'PUT') {
          return jsonResponse({
            applied: true,
            progress: {
              bookId: 'book-sync',
              trackId: 't1',
              positionSec: serverPosition,
              isFinished: false,
              finishedAt: null,
              clientUpdatedAt: '2026-01-01T01:00:00.000Z',
              serverUpdatedAt: '2026-01-01T01:00:01.000Z',
            },
          });
        }
        if (url === '/api/stats/sessions/sess-sync-1' && method === 'PUT') {
          return jsonResponse({ session: { id: 'sess-sync-1' } });
        }
        if (url === '/api/books/book-sync/bookmarks' && method === 'POST') {
          return jsonResponse({
            bookmark: {
              id: 'server-bm-1',
              bookId: 'book-sync',
              trackId: 't1',
              positionSec: 200,
              timeSec: 200,
              title: 'Sync bookmark',
              createdAt: '2026-01-01T00:55:00.000Z',
              updatedAt: '2026-01-01T00:55:00.000Z',
            },
          });
        }
        if (url === '/api/books/download-check' && method === 'POST') {
          return jsonResponse({
            items: {
              'book-sync': {
                status: 'ok',
                updatedAt: '2026-01-01T00:00:00.000Z',
                coverUrl: '/api/books/book-sync/cover?v=1',
                title: 'Book book-sync',
                author: 'Brandon Sanderson',
                durationSec: 300,
                tracks: [
                  {
                    id: 't1',
                    fingerprint: track.fingerprint,
                    sizeBytes: track.sizeBytes,
                    durationSec: track.durationSec,
                  },
                ],
              },
            },
          });
        }
        return jsonResponse({});
      }) as unknown as typeof fetch;

      const { getByTestId } = render(
        React.createElement(DownloadsProvider, null, React.createElement(DownloadsProbe))
      );

      // Initial state while offline: 3 pending items, old position 10, no sync API calls yet
      await waitFor(() => {
        expect(getByTestId('pending').textContent).toBe('3');
        expect(getByTestId('pos').textContent).toBe('10');
      });
      expect(getByTestId('online').textContent).toBe('false');
      expect(apiCalls).toHaveLength(0);

      // 1. Trigger SERVER_RECONNECTED_EVENT -> flushes all 3 pending items & updates UI + IDB
      onlineState = true;
      await act(async () => {
        window.dispatchEvent(new CustomEvent(SERVER_RECONNECTED_EVENT));
      });

      await waitFor(() => {
        expect(getByTestId('online').textContent).toBe('true');
        expect(getByTestId('pending').textContent).toBe('0');
        expect(getByTestId('pos').textContent).toBe('222');
      });
      expect(
        apiCalls.some((c) => c.method === 'PUT' && c.url === '/api/books/book-sync/progress')
      ).toBe(true);
      expect(
        apiCalls.some((c) => c.method === 'PUT' && c.url === '/api/stats/sessions/sess-sync-1')
      ).toBe(true);
      expect(
        apiCalls.some((c) => c.method === 'POST' && c.url === '/api/books/book-sync/bookmarks')
      ).toBe(true);
      expect(await countPendingSyncItems()).toBe(0);
      expect((await getOfflineBook('book-sync'))?.detail.progress?.positionSec).toBe(222);

      // 2. Go offline, queue another progress update, then trigger browser `online` event
      await act(async () => {
        onlineState = false;
        window.dispatchEvent(new Event('offline'));
      });
      expect(getByTestId('online').textContent).toBe('false');

      serverPosition = 333;
      await savePendingProgress({
        bookId: 'book-sync',
        trackId: 't1',
        positionSec: 333,
        isFinished: false,
        updatedAt: '2026-01-01T02:00:00.000Z',
      });

      await act(async () => {
        onlineState = true;
        window.dispatchEvent(new Event('online'));
      });

      await waitFor(() => {
        expect(getByTestId('online').textContent).toBe('true');
        expect(getByTestId('pending').textContent).toBe('0');
        expect(getByTestId('pos').textContent).toBe('333');
      });
      expect((await getOfflineBook('book-sync'))?.detail.progress?.positionSec).toBe(333);
    });
  });

  describe('pendingPreferences & pendingNotes stores (IDB v5)', () => {
    it('merges sequential preference patches, guards deletions by version/content, and clears on clearAllOfflineData', async () => {
      const first = await savePendingPreferencesPatch({
        rewindSec: 30,
        themeStyle: { radius: 'sharp' },
      });
      expect(first?.version).toBe(1);

      const second = await savePendingPreferencesPatch({
        forwardSec: 45,
        themeStyle: { borders: 'subtle' },
      });
      expect(second?.version).toBe(2);
      expect(second?.patch).toEqual({
        rewindSec: 30,
        forwardSec: 45,
        themeStyle: { radius: 'sharp', borders: 'subtle' },
      });

      await savePendingNote('user-1', 'Draft v1');
      expect(await countPendingSyncItems()).toBe(2);

      // Stale version delete does not clear newer patch
      expect(await deletePendingPreferencesPatchIfUnchanged(1)).toBe(false);
      expect((await getPendingPreferencesPatch())?.version).toBe(2);

      // Stale content delete does not clear newer note
      await savePendingNote('user-1', 'Draft v2');
      expect(await deletePendingNoteIfUnchanged('user-1', 'Draft v1')).toBe(false);
      expect((await listPendingNotes())[0]?.content).toBe('Draft v2');

      // Matching version/content deletes cleanly
      expect(await deletePendingPreferencesPatchIfUnchanged(2)).toBe(true);
      expect(await deletePendingNoteIfUnchanged('user-1', 'Draft v2')).toBe(true);
      expect(await countPendingSyncItems()).toBe(0);

      // clearAllOfflineData wipes both stores
      await savePendingPreferencesPatch({ rewindSec: 10 });
      await savePendingNote('user-2', 'Secret note');
      expect(await countPendingSyncItems()).toBe(2);
      await clearAllOfflineData();
      expect(await countPendingSyncItems()).toBe(0);
    });
  });

  describe('multi-ebook offline storage & per-ebook reading progress (IDB v6)', () => {
    it('stores multiple ebooks per book, tracks independent pending reading progress, and downloads all ebooks', async () => {
      const epubBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2]);
      const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 3, 4, 5]);
      const detail = makeBookDetail('book-multi-ebk', [], {
        durationSec: 0,
        sizeBytes: 0,
        hasAudio: false,
        hasEbook: true,
        ebookCount: 2,
        ebookFormats: ['epub', 'pdf'],
        ebooks: [
          {
            id: 'ebk-1',
            bookId: 'book-multi-ebk',
            label: null,
            isPrimary: true,
            format: 'epub',
            filename: 'Novel.epub',
            mimeType: 'application/epub+zip',
            sizeBytes: epubBytes.byteLength,
            sha256: 'sha-epub-1',
            storageKind: 'library',
            source: 'scan',
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
            downloadUrl: '/api/books/book-multi-ebk/ebooks/ebk-1/file',
            alignment: null,
            readingProgress: null,
          },
          {
            id: 'ebk-2',
            bookId: 'book-multi-ebk',
            label: 'Maps PDF',
            isPrimary: false,
            format: 'pdf',
            filename: 'Maps.pdf',
            mimeType: 'application/pdf',
            sizeBytes: pdfBytes.byteLength,
            sha256: 'sha-pdf-2',
            storageKind: 'managed',
            source: 'upload',
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
            downloadUrl: '/api/books/book-multi-ebk/ebooks/ebk-2/file',
            alignment: null,
            readingProgress: null,
          },
        ],
      });

      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url === '/api/books/book-multi-ebk') return jsonResponse(detail);
        if (url === '/api/books/book-multi-ebk/ebooks/ebk-1/file') {
          return makeStreamingResponse(epubBytes, 'application/epub+zip');
        }
        if (url === '/api/books/book-multi-ebk/ebooks/ebk-2/file') {
          return makeStreamingResponse(pdfBytes, 'application/pdf');
        }
        return new Response('', { status: 404 });
      }) as unknown as typeof fetch;

      const record = await downloadBookToWeb('book-multi-ebk');
      expect(record.ebookIds).toEqual(['ebk-1', 'ebk-2']);
      expect(record.totalBytes).toBe(epubBytes.byteLength + pdfBytes.byteLength);

      const storedEpub = await getOfflineEbook('book-multi-ebk', 'ebk-1');
      const storedPdf = await getOfflineEbook('book-multi-ebk', 'ebk-2');
      expect(storedEpub?.record.sha256).toBe('sha-epub-1');
      expect(storedPdf?.record.sha256).toBe('sha-pdf-2');

      // Independent pending reading progress per ebook
      await queuePendingReadingProgress({
        bookId: 'book-multi-ebk',
        ebookId: 'ebk-1',
        cfi: 'epubcfi(/6/4)',
        fraction: 0.4,
        chapterIndex: 2,
        chapterTitle: 'Chapter 3',
        chapterFraction: 0.5,
        ebookSha256: 'sha-epub-1',
        updatedAt: '2026-01-02T10:00:00.000Z',
      });
      await queuePendingReadingProgress({
        bookId: 'book-multi-ebk',
        ebookId: 'ebk-2',
        cfi: 'page:7',
        fraction: 0.25,
        chapterIndex: null,
        chapterTitle: 'Page 7',
        chapterFraction: null,
        ebookSha256: 'sha-pdf-2',
        updatedAt: '2026-01-02T11:00:00.000Z',
      });

      const pendingRp = await listPendingReadingProgress();
      expect(pendingRp.map((r) => r.ebookId).sort()).toEqual(['ebk-1', 'ebk-2']);
      expect(pendingRp.find((r) => r.ebookId === 'ebk-1')?.fraction).toBe(0.4);
      expect(pendingRp.find((r) => r.ebookId === 'ebk-2')?.fraction).toBe(0.25);

      // Deleting one ebook removes only that ebook blob
      await saveOfflineEbook(
        'book-multi-ebk',
        'ebk-extra',
        { sha256: 'sha-extra', filename: 'Extra.epub', mimeType: 'application/epub+zip' },
        new Blob([new Uint8Array([9])])
      );
      await deleteOfflineEbook('book-multi-ebk', 'ebk-extra');
      expect(await getOfflineEbook('book-multi-ebk', 'ebk-extra')).toBeNull();
      expect(await getOfflineEbook('book-multi-ebk', 'ebk-1')).not.toBeNull();

      // Guarded delete of pending reading progress
      expect(
        await deletePendingReadingProgressIfUnchanged(
          'book-multi-ebk',
          'ebk-1',
          '2026-01-02T09:00:00.000Z'
        )
      ).toBe(false);
      expect(
        await deletePendingReadingProgressIfUnchanged(
          'book-multi-ebk',
          'ebk-1',
          '2026-01-02T10:00:00.000Z'
        )
      ).toBe(true);
      const remainingRp = await listPendingReadingProgress();
      expect(remainingRp.map((r) => r.ebookId)).toEqual(['ebk-2']);
    });
  });
});
