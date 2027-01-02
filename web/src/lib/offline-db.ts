import type { BookDetail, Bookmark, EqPreset, Progress } from '../types/api';
import {
  clearStoredPendingPreferencesPatch,
  mergePreferencePatches,
  type PendingPreferencesPatchPayload,
  writeStoredPendingPreferencesPatch,
} from './pending-preferences-cache';

const DB_NAME = 'audiobook_offline_v1';
const DB_VERSION = 7;
const STORE_META = 'meta';
const STORE_BOOKS = 'books';
const STORE_TRACK_BLOBS = 'trackBlobs';
const STORE_PENDING_PROGRESS = 'pendingProgress';
const STORE_PENDING_SESSIONS = 'pendingSessions';
const STORE_PENDING_BOOKMARKS = 'pendingBookmarks';
const STORE_EBOOKS = 'ebooks';
const STORE_PENDING_READING_PROGRESS = 'pendingReadingProgress';
const STORE_EBOOK_ALIGNMENTS = 'ebookAlignments';
const STORE_PENDING_PREFERENCES = 'pendingPreferences';
const STORE_PENDING_NOTES = 'pendingNotes';
const AUDIO_CACHE_NAME = 'audiobook-offline-audio-v1';
const EBOOK_CACHE_NAME = 'audiobook-offline-ebooks-v1';

export interface OfflineBookRecord {
  bookId: string;
  detail: BookDetail;
  downloadedAt: string;
  coverUpdatedAt?: string;
  totalBytes: number;
  trackIds: string[];
  ebookIds?: string[];
  storageBackend: 'cache' | 'idb';
  coverBlob?: Blob;
}

export interface PendingProgressRecord {
  bookId: string;
  trackId: string | null;
  preferredVersionId?: string | null;
  positionSec: number;
  overallPositionSec?: number | null;
  isFinished: boolean;
  creditDuration?: boolean;
  playbackRate?: number | null;
  volumeBoostDb?: number | null;
  autoNormalizeEnabled?: boolean | null;
  drcEnabled?: boolean | null;
  eqPreset?: EqPreset | null;
  eqBands?: number[] | null;
  updatedAt: string;
}

const OFFLINE_DATA_EPOCH_KEY = 'audiobook_offline_data_epoch_v1';
let offlineDataEpoch = 0;

export function getOfflineDataEpoch(): number {
  try {
    if (typeof localStorage !== 'undefined') {
      const stored = Number(localStorage.getItem(OFFLINE_DATA_EPOCH_KEY) ?? '0');
      if (Number.isFinite(stored) && stored > offlineDataEpoch) {
        offlineDataEpoch = stored;
      }
    }
  } catch {
    // ignore storage errors
  }
  return offlineDataEpoch;
}

export function bumpOfflineDataEpoch(): number {
  const next = getOfflineDataEpoch() + 1;
  offlineDataEpoch = next;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(OFFLINE_DATA_EPOCH_KEY, String(next));
    }
  } catch {
    // ignore storage errors
  }
  void setOfflineMeta('offlineEpoch', String(next));
  return next;
}

export async function setOfflineMeta(key: string, value: string | null): Promise<void> {
  try {
    const db = await openDb();
    if (!db.objectStoreNames.contains(STORE_META)) return;
    const tx = db.transaction(STORE_META, 'readwrite');
    const store = tx.objectStore(STORE_META);
    if (value === null) {
      store.delete(key);
    } else {
      store.put({ key, value });
    }
    await idbTxDone(tx);
  } catch {
    // ignore IDB errors
  }
}

export async function getOfflineMeta(key: string): Promise<string | null> {
  try {
    const db = await openDb();
    if (!db.objectStoreNames.contains(STORE_META)) return null;
    const tx = db.transaction(STORE_META, 'readonly');
    const rec = (await idbRequest(tx.objectStore(STORE_META).get(key))) as
      | { key: string; value?: unknown }
      | undefined;
    return typeof rec?.value === 'string' ? rec.value : null;
  } catch {
    return null;
  }
}

export interface PendingListeningSessionRecord {
  id: string;
  bookId: string;
  startedAt: string;
  endedAt: string;
  timeListeningSec: number;
  startPositionSec: number;
  endPositionSec: number;
  playbackRate: number;
}

export interface PendingBookmarkOpRecord {
  id: string;
  bookId: string;
  op: 'create' | 'update' | 'delete';
  bookmarkId: string;
  timeSec?: number;
  title?: string;
  createdAt: string;
}

export interface OfflineEbookRecord {
  key: string;
  bookId: string;
  ebookId: string;
  sha256: string;
  filename: string;
  mimeType?: string;
  sizeBytes: number;
  cachedAt: string;
  storageBackend: 'cache' | 'idb';
  blob?: Blob;
}

export interface PendingReadingProgressRecord {
  key: string;
  bookId: string;
  ebookId: string;
  cfi: string | null;
  fraction: number;
  chapterIndex: number | null;
  chapterTitle: string | null;
  chapterFraction: number | null;
  ebookSha256: string | null;
  updatedAt: string;
}

export interface PendingPreferencesPatchRecord {
  id: 'current';
  patch: PendingPreferencesPatchPayload;
  updatedAt: string;
  version: number;
}

export interface PendingNoteRecord {
  userId: string;
  content: string;
  updatedAt: string;
}

interface TrackBlobRecord {
  key: string;
  bookId: string;
  trackId: string;
  blob: Blob;
  sizeBytes: number;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB unavailable'));
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (event) => {
      const db = req.result;
      const oldVersion = event.oldVersion;
      if (!db.objectStoreNames.contains(STORE_BOOKS)) {
        db.createObjectStore(STORE_BOOKS, { keyPath: 'bookId' });
      }
      if (!db.objectStoreNames.contains(STORE_TRACK_BLOBS)) {
        const store = db.createObjectStore(STORE_TRACK_BLOBS, { keyPath: 'key' });
        store.createIndex('byBookId', 'bookId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_PENDING_PROGRESS)) {
        db.createObjectStore(STORE_PENDING_PROGRESS, { keyPath: 'bookId' });
      }
      if (!db.objectStoreNames.contains(STORE_PENDING_SESSIONS)) {
        db.createObjectStore(STORE_PENDING_SESSIONS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_PENDING_BOOKMARKS)) {
        db.createObjectStore(STORE_PENDING_BOOKMARKS, { keyPath: 'id' });
      }
      if (oldVersion < 6) {
        if (db.objectStoreNames.contains(STORE_EBOOKS)) {
          db.deleteObjectStore(STORE_EBOOKS);
        }
        if (db.objectStoreNames.contains(STORE_PENDING_READING_PROGRESS)) {
          db.deleteObjectStore(STORE_PENDING_READING_PROGRESS);
        }
        if (db.objectStoreNames.contains(STORE_EBOOK_ALIGNMENTS)) {
          db.deleteObjectStore(STORE_EBOOK_ALIGNMENTS);
        }
      }
      if (!db.objectStoreNames.contains(STORE_EBOOKS)) {
        const store = db.createObjectStore(STORE_EBOOKS, { keyPath: 'key' });
        store.createIndex('byBookId', 'bookId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_PENDING_READING_PROGRESS)) {
        const store = db.createObjectStore(STORE_PENDING_READING_PROGRESS, { keyPath: 'key' });
        store.createIndex('byBookId', 'bookId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_EBOOK_ALIGNMENTS)) {
        db.createObjectStore(STORE_EBOOK_ALIGNMENTS, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(STORE_PENDING_PREFERENCES)) {
        db.createObjectStore(STORE_PENDING_PREFERENCES, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_PENDING_NOTES)) {
        db.createObjectStore(STORE_PENDING_NOTES, { keyPath: 'userId' });
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => {
        dbPromise = null;
      };
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    req.onblocked = () => {
      dbPromise = null;
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error ?? new Error('Failed to open offline database'));
    };
  });

  return dbPromise;
}

function idbRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

function idbTxDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

function offlineAudioCacheUrl(bookId: string, trackId: string): string {
  return `/__offline_audio__/${encodeURIComponent(bookId)}/${encodeURIComponent(trackId)}`;
}

function hasCacheApi(): boolean {
  return typeof window !== 'undefined' && typeof window.caches !== 'undefined';
}

export function canStreamToAudioCache(): boolean {
  return hasCacheApi() && typeof ReadableStream !== 'undefined' && typeof Response !== 'undefined';
}

export async function hasTrackAudio(
  bookId: string,
  trackId: string,
  expectedSizeBytes?: number
): Promise<boolean> {
  if (hasCacheApi()) {
    try {
      const cache = await window.caches.open(AUDIO_CACHE_NAME);
      const match = await cache.match(offlineAudioCacheUrl(bookId, trackId));
      if (match) {
        if (expectedSizeBytes && expectedSizeBytes > 0) {
          const len = Number(match.headers.get('Content-Length') ?? 0);
          if (len > 0 && len !== expectedSizeBytes) {
            return false;
          }
        }
        return true;
      }
    } catch {
      // Fall through to IndexedDB check
    }
  }
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_TRACK_BLOBS, 'readonly');
    const rec = (await idbRequest(
      tx.objectStore(STORE_TRACK_BLOBS).get(`${bookId}:${trackId}`)
    )) as TrackBlobRecord | undefined;
    if (!rec?.blob) return false;
    if (expectedSizeBytes && expectedSizeBytes > 0 && rec.blob.size !== expectedSizeBytes) {
      return false;
    }
    return rec.blob.size > 0;
  } catch {
    return false;
  }
}

export async function saveTrackAudioStream(
  bookId: string,
  trackId: string,
  stream: ReadableStream<Uint8Array>,
  mimeType: string,
  contentLength?: number
): Promise<boolean> {
  if (!canStreamToAudioCache()) {
    return false;
  }
  const cache = await window.caches.open(AUDIO_CACHE_NAME);
  const headers: Record<string, string> = {
    'Content-Type': mimeType || 'audio/mpeg',
  };
  if (contentLength && Number.isFinite(contentLength) && contentLength > 0) {
    headers['Content-Length'] = String(Math.floor(contentLength));
  }
  const res = new Response(stream, {
    status: 200,
    headers,
  });
  await cache.put(offlineAudioCacheUrl(bookId, trackId), res);
  return true;
}

export async function saveTrackAudio(
  bookId: string,
  trackId: string,
  blob: Blob,
  mimeType: string
): Promise<'cache' | 'idb'> {
  if (hasCacheApi()) {
    try {
      const cache = await window.caches.open(AUDIO_CACHE_NAME);
      const res = new Response(blob, {
        status: 200,
        headers: {
          'Content-Type': mimeType || blob.type || 'audio/mpeg',
          'Content-Length': String(blob.size),
        },
      });
      await cache.put(offlineAudioCacheUrl(bookId, trackId), res);
      return 'cache';
    } catch {
      // Fall through to IndexedDB blob storage
    }
  }

  const db = await openDb();
  const tx = db.transaction(STORE_TRACK_BLOBS, 'readwrite');
  const store = tx.objectStore(STORE_TRACK_BLOBS);
  const record: TrackBlobRecord = {
    key: `${bookId}:${trackId}`,
    bookId,
    trackId,
    blob,
    sizeBytes: blob.size,
  };
  store.put(record);
  await idbTxDone(tx);
  return 'idb';
}

export async function getTrackAudioBlob(bookId: string, trackId: string): Promise<Blob | null> {
  if (hasCacheApi()) {
    try {
      const cache = await window.caches.open(AUDIO_CACHE_NAME);
      const match = await cache.match(offlineAudioCacheUrl(bookId, trackId));
      if (match) {
        return await match.blob();
      }
    } catch {
      // Fall back to IndexedDB
    }
  }

  try {
    const db = await openDb();
    const tx = db.transaction(STORE_TRACK_BLOBS, 'readonly');
    const record = (await idbRequest(
      tx.objectStore(STORE_TRACK_BLOBS).get(`${bookId}:${trackId}`)
    )) as TrackBlobRecord | undefined;
    return record?.blob ?? null;
  } catch {
    return null;
  }
}

export async function deleteBookAudio(bookId: string, trackIds: string[]): Promise<void> {
  if (hasCacheApi()) {
    try {
      const cache = await window.caches.open(AUDIO_CACHE_NAME);
      if (trackIds.length > 0) {
        await Promise.all(trackIds.map((tid) => cache.delete(offlineAudioCacheUrl(bookId, tid))));
      } else if (typeof cache.keys === 'function') {
        const prefix = `/__offline_audio__/${encodeURIComponent(bookId)}/`;
        const keys = await cache.keys();
        const matching = keys.filter((req) => {
          try {
            return new URL(req.url).pathname.startsWith(prefix);
          } catch {
            return req.url.includes(prefix);
          }
        });
        await Promise.all(matching.map((req) => cache.delete(req)));
      }
    } catch {
      // ignore
    }
  }

  try {
    const db = await openDb();
    const tx = db.transaction(STORE_TRACK_BLOBS, 'readwrite');
    const store = tx.objectStore(STORE_TRACK_BLOBS);
    if (trackIds.length > 0) {
      for (const tid of trackIds) {
        store.delete(`${bookId}:${tid}`);
      }
    } else {
      const index = store.index('byBookId');
      const keys = await idbRequest(index.getAllKeys(bookId));
      for (const k of keys) {
        store.delete(k);
      }
    }
    await idbTxDone(tx);
  } catch {
    // ignore
  }
}

export async function listOfflineBooks(): Promise<OfflineBookRecord[]> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_BOOKS, 'readonly');
    const items = (await idbRequest(tx.objectStore(STORE_BOOKS).getAll())) as OfflineBookRecord[];
    return items.sort((a, b) => b.downloadedAt.localeCompare(a.downloadedAt));
  } catch {
    return [];
  }
}

export async function getOfflineBook(bookId: string): Promise<OfflineBookRecord | null> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_BOOKS, 'readonly');
    const item = (await idbRequest(tx.objectStore(STORE_BOOKS).get(bookId))) as
      | OfflineBookRecord
      | undefined;
    return item ?? null;
  } catch {
    return null;
  }
}

export async function putOfflineBook(record: OfflineBookRecord): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(STORE_BOOKS, 'readwrite');
  tx.objectStore(STORE_BOOKS).put(record);
  await idbTxDone(tx);
}

export async function updateOfflineBookProgress(bookId: string, progress: Progress): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_BOOKS, 'readwrite');
    const store = tx.objectStore(STORE_BOOKS);
    const existing = (await idbRequest(store.get(bookId))) as OfflineBookRecord | undefined;
    if (existing) {
      store.put({
        ...existing,
        detail: {
          ...existing.detail,
          progress,
        },
      });
    }
    await idbTxDone(tx);
  } catch {
    // ignore
  }
}

export async function updateOfflineBookDetail(
  bookId: string,
  detail: BookDetail,
  coverBlob?: Blob
): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_BOOKS, 'readwrite');
    const store = tx.objectStore(STORE_BOOKS);
    const existing = (await idbRequest(store.get(bookId))) as OfflineBookRecord | undefined;
    if (existing) {
      store.put({
        ...existing,
        detail: {
          ...detail,
          progress: detail.progress ?? existing.detail.progress,
        },
        ...(coverBlob !== undefined ? { coverBlob, coverUpdatedAt: new Date().toISOString() } : {}),
      });
    }
    await idbTxDone(tx);
  } catch {
    // ignore
  }
}

export async function deleteOfflineBook(bookId: string): Promise<void> {
  const existing = await getOfflineBook(bookId);
  const trackIds = existing?.trackIds ?? existing?.detail.tracks.map((t) => t.id) ?? [];
  await deleteBookAudio(bookId, trackIds);
  await deleteOfflineBookEbooks(bookId);

  try {
    const db = await openDb();
    const tx = db.transaction([STORE_BOOKS, STORE_EBOOK_ALIGNMENTS], 'readwrite');
    tx.objectStore(STORE_BOOKS).delete(bookId);
    const alignStore = tx.objectStore(STORE_EBOOK_ALIGNMENTS);
    const req = alignStore.getAllKeys();
    req.onsuccess = () => {
      const prefix = `${bookId}:`;
      for (const key of (req.result as IDBValidKey[]) ?? []) {
        if (typeof key === 'string' && key.startsWith(prefix)) {
          alignStore.delete(key);
        }
      }
    };
    await idbTxDone(tx);
  } catch {
    // ignore
  }
}

const OFFLINE_BG_SYNC_TAG = 'audiobook-offline-sync';

export async function registerOfflineBackgroundSync(): Promise<void> {
  if (
    typeof navigator === 'undefined' ||
    !('serviceWorker' in navigator) ||
    typeof window === 'undefined' ||
    !('SyncManager' in window)
  ) {
    return;
  }
  try {
    const reg = (await navigator.serviceWorker.ready) as ServiceWorkerRegistration & {
      sync?: { register: (tag: string) => Promise<void> };
    };
    await reg.sync?.register(OFFLINE_BG_SYNC_TAG);
  } catch {
    // Ignore on browsers/contexts where Background Sync is unavailable or denied
  }
}

export function isUpdatedAtOlderOrEqual(a: string, b: string): boolean {
  const aMs = Date.parse(a);
  const bMs = Date.parse(b);
  if (Number.isFinite(aMs) && Number.isFinite(bMs)) {
    return aMs <= bMs;
  }
  return a <= b;
}

export async function savePendingProgress(entry: PendingProgressRecord): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_PENDING_PROGRESS, 'readwrite');
    const store = tx.objectStore(STORE_PENDING_PROGRESS);
    const existing = (await idbRequest(store.get(entry.bookId))) as
      | PendingProgressRecord
      | undefined;
    if (!existing || isUpdatedAtOlderOrEqual(existing.updatedAt, entry.updatedAt)) {
      store.put(entry);
    }
    await idbTxDone(tx);
    void registerOfflineBackgroundSync();
  } catch {
    // ignore
  }
}

export async function getPendingProgress(bookId: string): Promise<PendingProgressRecord | null> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_PENDING_PROGRESS, 'readonly');
    const item = (await idbRequest(tx.objectStore(STORE_PENDING_PROGRESS).get(bookId))) as
      | PendingProgressRecord
      | undefined;
    return item ?? null;
  } catch {
    return null;
  }
}

export async function listPendingProgress(): Promise<PendingProgressRecord[]> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_PENDING_PROGRESS, 'readonly');
    return (await idbRequest(
      tx.objectStore(STORE_PENDING_PROGRESS).getAll()
    )) as PendingProgressRecord[];
  } catch {
    return [];
  }
}

export async function deletePendingProgressIfUnchanged(
  bookId: string,
  expectedUpdatedAt: string
): Promise<boolean> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_PENDING_PROGRESS, 'readwrite');
    const store = tx.objectStore(STORE_PENDING_PROGRESS);
    const current = (await idbRequest(store.get(bookId))) as PendingProgressRecord | undefined;
    let deleted = false;
    if (current && isUpdatedAtOlderOrEqual(current.updatedAt, expectedUpdatedAt)) {
      store.delete(bookId);
      deleted = true;
    } else if (!current) {
      deleted = true;
    }
    await idbTxDone(tx);
    return deleted;
  } catch {
    return false;
  }
}

export async function savePendingSession(entry: PendingListeningSessionRecord): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_PENDING_SESSIONS, 'readwrite');
    tx.objectStore(STORE_PENDING_SESSIONS).put(entry);
    await idbTxDone(tx);
    void registerOfflineBackgroundSync();
  } catch {
    // ignore
  }
}

export async function listPendingSessions(): Promise<PendingListeningSessionRecord[]> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_PENDING_SESSIONS, 'readonly');
    return (await idbRequest(
      tx.objectStore(STORE_PENDING_SESSIONS).getAll()
    )) as PendingListeningSessionRecord[];
  } catch {
    return [];
  }
}

export async function deletePendingSession(id: string): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_PENDING_SESSIONS, 'readwrite');
    tx.objectStore(STORE_PENDING_SESSIONS).delete(id);
    await idbTxDone(tx);
  } catch {
    // ignore
  }
}

export async function updateOfflineBookBookmarks(
  bookId: string,
  bookmarks: Bookmark[]
): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_BOOKS, 'readwrite');
    const store = tx.objectStore(STORE_BOOKS);
    const existing = (await idbRequest(store.get(bookId))) as OfflineBookRecord | undefined;
    if (existing) {
      store.put({
        ...existing,
        detail: {
          ...existing.detail,
          bookmarks,
        },
      });
    }
    await idbTxDone(tx);
  } catch {
    // ignore
  }
}

export async function savePendingBookmarkOp(entry: PendingBookmarkOpRecord): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_PENDING_BOOKMARKS, 'readwrite');
    tx.objectStore(STORE_PENDING_BOOKMARKS).put(entry);
    await idbTxDone(tx);
    void registerOfflineBackgroundSync();
  } catch {
    // ignore
  }
}

export async function listPendingBookmarkOps(): Promise<PendingBookmarkOpRecord[]> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_PENDING_BOOKMARKS, 'readonly');
    const items = (await idbRequest(
      tx.objectStore(STORE_PENDING_BOOKMARKS).getAll()
    )) as PendingBookmarkOpRecord[];
    return items.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  } catch {
    return [];
  }
}

export async function deletePendingBookmarkOp(id: string): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_PENDING_BOOKMARKS, 'readwrite');
    tx.objectStore(STORE_PENDING_BOOKMARKS).delete(id);
    await idbTxDone(tx);
  } catch {
    // ignore
  }
}

export async function remapPendingBookmarkOpIds(
  localBookmarkId: string,
  serverBookmarkId: string
): Promise<void> {
  if (!localBookmarkId || !serverBookmarkId || localBookmarkId === serverBookmarkId) return;
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_PENDING_BOOKMARKS, 'readwrite');
    const store = tx.objectStore(STORE_PENDING_BOOKMARKS);
    const items = (await idbRequest(store.getAll())) as PendingBookmarkOpRecord[];
    for (const item of items) {
      if (item.bookmarkId === localBookmarkId) {
        store.put({ ...item, bookmarkId: serverBookmarkId });
      }
    }
    await idbTxDone(tx);
  } catch {
    // ignore
  }
}

export async function remapOfflineBookBookmarkId(
  bookId: string,
  localBookmarkId: string,
  serverBookmark: Bookmark
): Promise<void> {
  if (!bookId || !localBookmarkId || !serverBookmark?.id || localBookmarkId === serverBookmark.id) {
    return;
  }
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_BOOKS, 'readwrite');
    const store = tx.objectStore(STORE_BOOKS);
    const existing = (await idbRequest(store.get(bookId))) as OfflineBookRecord | undefined;
    if (existing && Array.isArray(existing.detail.bookmarks)) {
      let changed = false;
      const nextBookmarks = existing.detail.bookmarks.map((bm) => {
        if (bm.id === localBookmarkId) {
          changed = true;
          return { ...bm, ...serverBookmark, id: serverBookmark.id };
        }
        return bm;
      });
      if (changed) {
        store.put({
          ...existing,
          detail: {
            ...existing.detail,
            bookmarks: nextBookmarks,
          },
        });
      }
    }
    await idbTxDone(tx);
  } catch {
    // ignore
  }
}

export async function countPendingSyncItems(): Promise<number> {
  try {
    const db = await openDb();
    const tx = db.transaction(
      [
        STORE_PENDING_PROGRESS,
        STORE_PENDING_SESSIONS,
        STORE_PENDING_BOOKMARKS,
        STORE_PENDING_READING_PROGRESS,
        STORE_PENDING_PREFERENCES,
        STORE_PENDING_NOTES,
      ],
      'readonly'
    );
    const [progressCount, sessionCount, bookmarkCount, readingCount, pendingPrefRec, notesCount] =
      await Promise.all([
        idbRequest(tx.objectStore(STORE_PENDING_PROGRESS).count()),
        idbRequest(tx.objectStore(STORE_PENDING_SESSIONS).count()),
        idbRequest(tx.objectStore(STORE_PENDING_BOOKMARKS).count()),
        idbRequest(tx.objectStore(STORE_PENDING_READING_PROGRESS).count()),
        idbRequest(tx.objectStore(STORE_PENDING_PREFERENCES).get('current')) as Promise<
          PendingPreferencesPatchRecord | undefined
        >,
        idbRequest(tx.objectStore(STORE_PENDING_NOTES).count()),
      ]);
    const hasPendingPref =
      pendingPrefRec && pendingPrefRec.patch && Object.keys(pendingPrefRec.patch).length > 0
        ? 1
        : 0;
    return (
      (progressCount || 0) +
      (sessionCount || 0) +
      (bookmarkCount || 0) +
      (readingCount || 0) +
      hasPendingPref +
      (notesCount || 0)
    );
  } catch {
    return 0;
  }
}

export type StorageUnavailableReason = 'insecure_context' | 'unsupported';

export interface StorageEstimate {
  quotaBytes: number | null;
  usageBytes: number | null;
  availableBytes: number | null;
  unavailableReason: StorageUnavailableReason | null;
}

export interface StorageEstimateEnv {
  isSecureContext?: boolean;
  estimate?: (() => Promise<{ quota?: number; usage?: number }>) | null;
}

/**
 * Queries the browser's per-origin storage quota estimate and surfaces why it
 * may be unavailable (e.g. non-HTTPS/non-localhost insecure contexts).
 */
export async function getStorageEstimate(env?: StorageEstimateEnv): Promise<StorageEstimate> {
  const isSecureContext =
    env?.isSecureContext ?? (typeof window !== 'undefined' ? window.isSecureContext : undefined);

  if (isSecureContext === false) {
    return {
      quotaBytes: null,
      usageBytes: null,
      availableBytes: null,
      unavailableReason: 'insecure_context',
    };
  }

  const estimateFn =
    env && 'estimate' in env
      ? env.estimate
      : typeof navigator !== 'undefined' && navigator.storage?.estimate
        ? () => navigator.storage.estimate()
        : null;

  if (!estimateFn) {
    return {
      quotaBytes: null,
      usageBytes: null,
      availableBytes: null,
      unavailableReason: 'unsupported',
    };
  }

  try {
    const est = await estimateFn();
    const quota = typeof est.quota === 'number' ? est.quota : null;
    const usage = typeof est.usage === 'number' ? est.usage : null;
    const available = quota !== null && usage !== null ? Math.max(0, quota - usage) : null;
    return {
      quotaBytes: quota,
      usageBytes: usage,
      availableBytes: available,
      unavailableReason: available !== null ? null : 'unsupported',
    };
  } catch {
    return {
      quotaBytes: null,
      usageBytes: null,
      availableBytes: null,
      unavailableReason: 'unsupported',
    };
  }
}

function mergeProgressAudioOverrides(
  pending: PendingProgressRecord,
  serverProgress: Progress | null | undefined
): Partial<Progress> {
  const playbackRate =
    pending.playbackRate !== undefined ? pending.playbackRate : serverProgress?.playbackRate;
  const volumeBoostDb =
    pending.volumeBoostDb !== undefined ? pending.volumeBoostDb : serverProgress?.volumeBoostDb;
  const autoNormalizeEnabled =
    pending.autoNormalizeEnabled !== undefined
      ? pending.autoNormalizeEnabled
      : serverProgress?.autoNormalizeEnabled;
  const drcEnabled =
    pending.drcEnabled !== undefined ? pending.drcEnabled : serverProgress?.drcEnabled;
  const eqPreset = pending.eqPreset !== undefined ? pending.eqPreset : serverProgress?.eqPreset;
  const eqBands = pending.eqBands !== undefined ? pending.eqBands : serverProgress?.eqBands;

  return {
    ...(playbackRate !== undefined ? { playbackRate } : {}),
    ...(volumeBoostDb !== undefined ? { volumeBoostDb } : {}),
    ...(autoNormalizeEnabled !== undefined ? { autoNormalizeEnabled } : {}),
    ...(drcEnabled !== undefined ? { drcEnabled } : {}),
    ...(eqPreset !== undefined ? { eqPreset } : {}),
    ...(eqBands !== undefined ? { eqBands } : {}),
  };
}

/**
 * Reconciles server progress with any queued offline progress using LWW timestamps.
 * Returns whichever progress is newer.
 */
export function reconcileBookProgress(
  serverProgress: Progress | null | undefined,
  pending: PendingProgressRecord | null | undefined
): Progress | null {
  if (!pending) return serverProgress ?? null;
  if (!serverProgress) {
    return {
      bookId: pending.bookId,
      trackId: pending.trackId,
      positionSec: pending.positionSec,
      ...(typeof pending.overallPositionSec === 'number' &&
      Number.isFinite(pending.overallPositionSec)
        ? { overallPositionSec: pending.overallPositionSec }
        : {}),
      isFinished: pending.isFinished,
      finishedAt: pending.isFinished ? pending.updatedAt : null,
      ...mergeProgressAudioOverrides(pending, null),
      clientUpdatedAt: pending.updatedAt,
      serverUpdatedAt: pending.updatedAt,
    };
  }

  const pendingMs = Date.parse(pending.updatedAt);
  const serverMs = Date.parse(serverProgress.clientUpdatedAt || serverProgress.serverUpdatedAt);
  if (Number.isFinite(pendingMs) && (!Number.isFinite(serverMs) || pendingMs >= serverMs)) {
    return {
      ...serverProgress,
      bookId: pending.bookId,
      trackId: pending.trackId,
      positionSec: pending.positionSec,
      ...(typeof pending.overallPositionSec === 'number' &&
      Number.isFinite(pending.overallPositionSec)
        ? { overallPositionSec: pending.overallPositionSec }
        : {}),
      isFinished: pending.isFinished,
      finishedAt: pending.isFinished ? (serverProgress.finishedAt ?? pending.updatedAt) : null,
      ...mergeProgressAudioOverrides(pending, serverProgress),
      clientUpdatedAt: pending.updatedAt,
      serverUpdatedAt: serverProgress.serverUpdatedAt,
    };
  }

  return serverProgress;
}

export function offlineEbookKey(bookId: string, ebookId: string): string {
  return `${bookId}:${ebookId}`;
}

function ebookCacheUrl(bookId: string, ebookId: string): string {
  return `/__offline_ebook__/${encodeURIComponent(bookId)}/${encodeURIComponent(ebookId)}`;
}

export async function saveOfflineEbook(
  bookId: string,
  ebookId: string,
  meta: { sha256: string; filename: string; mimeType?: string },
  blob: Blob
): Promise<OfflineEbookRecord> {
  const db = await openDb();
  const contentType = meta.mimeType || blob.type || 'application/epub+zip';
  let storageBackend: 'cache' | 'idb' = 'idb';
  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(EBOOK_CACHE_NAME);
      await cache.put(
        ebookCacheUrl(bookId, ebookId),
        new Response(blob, {
          headers: {
            'Content-Type': contentType,
            'Content-Length': String(blob.size),
          },
        })
      );
      storageBackend = 'cache';
    } catch {
      storageBackend = 'idb';
    }
  }

  const record: OfflineEbookRecord = {
    key: offlineEbookKey(bookId, ebookId),
    bookId,
    ebookId,
    sha256: meta.sha256,
    filename: meta.filename,
    mimeType: contentType,
    sizeBytes: blob.size,
    cachedAt: new Date().toISOString(),
    storageBackend,
    ...(storageBackend === 'idb' ? { blob } : {}),
  };

  const tx = db.transaction([STORE_EBOOKS], 'readwrite');
  tx.objectStore(STORE_EBOOKS).put(record);
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
  return record;
}

export async function getOfflineEbook(
  bookId: string,
  ebookId: string
): Promise<{ record: OfflineEbookRecord; blob: Blob } | null> {
  try {
    const db = await openDb();
    const tx = db.transaction([STORE_EBOOKS], 'readonly');
    const record = await new Promise<OfflineEbookRecord | undefined>((resolve, reject) => {
      const req = tx.objectStore(STORE_EBOOKS).get(offlineEbookKey(bookId, ebookId));
      req.onsuccess = () => resolve(req.result as OfflineEbookRecord | undefined);
      req.onerror = () => reject(req.error);
    });
    if (!record) return null;

    if (record.storageBackend === 'cache' && typeof caches !== 'undefined') {
      try {
        const cache = await caches.open(EBOOK_CACHE_NAME);
        const res = await cache.match(ebookCacheUrl(bookId, ebookId));
        if (res) {
          return { record, blob: await res.blob() };
        }
      } catch {
        // fallback below
      }
    }
    if (record.blob instanceof Blob) {
      return { record, blob: record.blob };
    }
    return null;
  } catch {
    return null;
  }
}

export async function deleteOfflineEbook(bookId: string, ebookId: string): Promise<void> {
  const key = offlineEbookKey(bookId, ebookId);
  try {
    const db = await openDb();
    const tx = db.transaction([STORE_EBOOKS, STORE_EBOOK_ALIGNMENTS], 'readwrite');
    tx.objectStore(STORE_EBOOKS).delete(key);
    const alignStore = tx.objectStore(STORE_EBOOK_ALIGNMENTS);
    const req = alignStore.getAllKeys();
    req.onsuccess = () => {
      const prefix = `${bookId}:${ebookId}:`;
      for (const alignKey of (req.result as IDBValidKey[]) ?? []) {
        if (typeof alignKey === 'string' && alignKey.startsWith(prefix)) {
          alignStore.delete(alignKey);
        }
      }
    };
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(EBOOK_CACHE_NAME);
      await cache.delete(ebookCacheUrl(bookId, ebookId));
    } catch {
      // ignore
    }
  }
}

export async function deleteOfflineBookEbooks(bookId: string): Promise<void> {
  let ebookIds: string[] = [];
  try {
    const db = await openDb();
    const tx = db.transaction([STORE_EBOOKS], 'readwrite');
    const store = tx.objectStore(STORE_EBOOKS);
    const records = (await idbRequest(
      store.index('byBookId').getAll(IDBKeyRange.only(bookId))
    )) as OfflineEbookRecord[];
    ebookIds = records.map((r) => r.ebookId);
    for (const r of records) {
      store.delete(r.key);
    }
    await idbTxDone(tx);
  } catch {
    // ignore
  }
  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(EBOOK_CACHE_NAME);
      for (const ebookId of ebookIds) {
        await cache.delete(ebookCacheUrl(bookId, ebookId));
      }
      // Also sweep any leftover cache entries under this book prefix
      const keys = await cache.keys();
      const prefix = `/__offline_ebook__/${encodeURIComponent(bookId)}/`;
      for (const req of keys) {
        if (new URL(req.url).pathname.startsWith(prefix)) {
          await cache.delete(req);
        }
      }
    } catch {
      // ignore
    }
  }
}

export async function queuePendingReadingProgress(
  record: Omit<PendingReadingProgressRecord, 'key'> & { key?: string }
): Promise<void> {
  const key = record.key ?? offlineEbookKey(record.bookId, record.ebookId);
  const fullRecord: PendingReadingProgressRecord = { ...record, key };
  const db = await openDb();
  const tx = db.transaction([STORE_PENDING_READING_PROGRESS], 'readwrite');
  const store = tx.objectStore(STORE_PENDING_READING_PROGRESS);
  const existing = (await idbRequest(store.get(key))) as PendingReadingProgressRecord | undefined;
  if (!existing || isUpdatedAtOlderOrEqual(existing.updatedAt, fullRecord.updatedAt)) {
    store.put(fullRecord);
  }
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
  void registerOfflineBackgroundSync();
}

export async function listPendingReadingProgress(): Promise<PendingReadingProgressRecord[]> {
  try {
    const db = await openDb();
    const tx = db.transaction([STORE_PENDING_READING_PROGRESS], 'readonly');
    return await new Promise<PendingReadingProgressRecord[]>((resolve, reject) => {
      const req = tx.objectStore(STORE_PENDING_READING_PROGRESS).getAll();
      req.onsuccess = () => resolve((req.result as PendingReadingProgressRecord[]) ?? []);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function deletePendingReadingProgress(bookId: string, ebookId: string): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction([STORE_PENDING_READING_PROGRESS], 'readwrite');
    tx.objectStore(STORE_PENDING_READING_PROGRESS).delete(offlineEbookKey(bookId, ebookId));
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}

export async function deletePendingReadingProgressIfUnchanged(
  bookId: string,
  ebookId: string,
  expectedUpdatedAt: string
): Promise<boolean> {
  const key = offlineEbookKey(bookId, ebookId);
  try {
    const db = await openDb();
    const tx = db.transaction([STORE_PENDING_READING_PROGRESS], 'readwrite');
    const store = tx.objectStore(STORE_PENDING_READING_PROGRESS);
    const current = (await idbRequest(store.get(key))) as PendingReadingProgressRecord | undefined;
    let deleted = false;
    if (current && isUpdatedAtOlderOrEqual(current.updatedAt, expectedUpdatedAt)) {
      store.delete(key);
      deleted = true;
    }
    await idbTxDone(tx);
    return deleted;
  } catch {
    return false;
  }
}

export interface OfflineEbookAlignmentRecord {
  key: string;
  bookId: string;
  ebookId: string;
  versionId: string;
  ebookSha256: string;
  alignmentUpdatedAt?: string;
  alignmentJson: string;
  cachedAt: string;
}

export async function saveOfflineEbookAlignment(
  bookId: string,
  ebookId: string,
  versionId: string,
  ebookSha256: string,
  alignmentJson: string,
  alignmentUpdatedAt?: string
): Promise<void> {
  try {
    const db = await openDb();
    const record: OfflineEbookAlignmentRecord = {
      key: `${bookId}:${ebookId}:${versionId}`,
      bookId,
      ebookId,
      versionId,
      ebookSha256,
      ...(alignmentUpdatedAt ? { alignmentUpdatedAt } : {}),
      alignmentJson,
      cachedAt: new Date().toISOString(),
    };
    const tx = db.transaction([STORE_EBOOK_ALIGNMENTS], 'readwrite');
    tx.objectStore(STORE_EBOOK_ALIGNMENTS).put(record);
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } catch {
    // ignore cache failure
  }
}

export async function getOfflineEbookAlignment(
  bookId: string,
  ebookId: string,
  versionId: string
): Promise<OfflineEbookAlignmentRecord | null> {
  try {
    const db = await openDb();
    const tx = db.transaction([STORE_EBOOK_ALIGNMENTS], 'readonly');
    const result = await new Promise<OfflineEbookAlignmentRecord | undefined>((resolve, reject) => {
      const req = tx.objectStore(STORE_EBOOK_ALIGNMENTS).get(`${bookId}:${ebookId}:${versionId}`);
      req.onsuccess = () => resolve(req.result as OfflineEbookAlignmentRecord | undefined);
      req.onerror = () => reject(req.error);
    });
    return result ?? null;
  } catch {
    return null;
  }
}

export async function savePendingPreferencesPatch(
  patch: PendingPreferencesPatchPayload
): Promise<PendingPreferencesPatchRecord | null> {
  if (!patch || Object.keys(patch).length === 0) return null;
  const nowIso = new Date().toISOString();
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_PENDING_PREFERENCES, 'readwrite');
    const store = tx.objectStore(STORE_PENDING_PREFERENCES);
    const existing = (await idbRequest(store.get('current'))) as
      | PendingPreferencesPatchRecord
      | undefined;
    const next: PendingPreferencesPatchRecord = {
      id: 'current',
      patch: mergePreferencePatches(existing?.patch, patch),
      updatedAt: nowIso,
      version: (existing?.version ?? 0) + 1,
    };
    store.put(next);
    await idbTxDone(tx);
    writeStoredPendingPreferencesPatch({
      patch: next.patch,
      updatedAt: next.updatedAt,
      version: next.version,
    });
    void registerOfflineBackgroundSync();
    return next;
  } catch {
    return null;
  }
}

export async function getPendingPreferencesPatch(): Promise<PendingPreferencesPatchRecord | null> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_PENDING_PREFERENCES, 'readonly');
    const rec = (await idbRequest(tx.objectStore(STORE_PENDING_PREFERENCES).get('current'))) as
      | PendingPreferencesPatchRecord
      | undefined;
    if (!rec || !rec.patch || Object.keys(rec.patch).length === 0) return null;
    return rec;
  } catch {
    return null;
  }
}

export async function deletePendingPreferencesPatchIfUnchanged(
  expectedVersion: number
): Promise<boolean> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_PENDING_PREFERENCES, 'readwrite');
    const store = tx.objectStore(STORE_PENDING_PREFERENCES);
    const current = (await idbRequest(store.get('current'))) as
      | PendingPreferencesPatchRecord
      | undefined;
    if (!current) {
      clearStoredPendingPreferencesPatch();
      return true;
    }
    if (current.version <= expectedVersion) {
      store.delete('current');
      await idbTxDone(tx);
      clearStoredPendingPreferencesPatch();
      return true;
    }
    await idbTxDone(tx);
    return false;
  } catch {
    return false;
  }
}

export async function savePendingNote(userId: string, content: string): Promise<void> {
  if (!userId) return;
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_PENDING_NOTES, 'readwrite');
    const record: PendingNoteRecord = {
      userId,
      content,
      updatedAt: new Date().toISOString(),
    };
    tx.objectStore(STORE_PENDING_NOTES).put(record);
    await idbTxDone(tx);
    void registerOfflineBackgroundSync();
  } catch {
    // ignore
  }
}

export async function listPendingNotes(): Promise<PendingNoteRecord[]> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_PENDING_NOTES, 'readonly');
    return ((await idbRequest(tx.objectStore(STORE_PENDING_NOTES).getAll())) ??
      []) as PendingNoteRecord[];
  } catch {
    return [];
  }
}

export async function deletePendingNoteIfUnchanged(
  userId: string,
  expectedContent: string
): Promise<boolean> {
  if (!userId) return true;
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_PENDING_NOTES, 'readwrite');
    const store = tx.objectStore(STORE_PENDING_NOTES);
    const current = (await idbRequest(store.get(userId))) as PendingNoteRecord | undefined;
    if (!current) return true;
    if (current.content === expectedContent) {
      store.delete(userId);
      await idbTxDone(tx);
      return true;
    }
    await idbTxDone(tx);
    return false;
  } catch {
    return false;
  }
}

async function clearAllOfflineDataUnlocked(): Promise<void> {
  clearStoredPendingPreferencesPatch();
  try {
    const db = await openDb();
    const tx = db.transaction(
      [
        STORE_BOOKS,
        STORE_TRACK_BLOBS,
        STORE_PENDING_PROGRESS,
        STORE_PENDING_SESSIONS,
        STORE_PENDING_BOOKMARKS,
        STORE_EBOOKS,
        STORE_PENDING_READING_PROGRESS,
        STORE_EBOOK_ALIGNMENTS,
        STORE_PENDING_PREFERENCES,
        STORE_PENDING_NOTES,
      ],
      'readwrite'
    );
    tx.objectStore(STORE_BOOKS).clear();
    tx.objectStore(STORE_TRACK_BLOBS).clear();
    tx.objectStore(STORE_PENDING_PROGRESS).clear();
    tx.objectStore(STORE_PENDING_SESSIONS).clear();
    tx.objectStore(STORE_PENDING_BOOKMARKS).clear();
    tx.objectStore(STORE_EBOOKS).clear();
    tx.objectStore(STORE_PENDING_READING_PROGRESS).clear();
    tx.objectStore(STORE_EBOOK_ALIGNMENTS).clear();
    tx.objectStore(STORE_PENDING_PREFERENCES).clear();
    tx.objectStore(STORE_PENDING_NOTES).clear();
    if (db.objectStoreNames.contains(STORE_META)) {
      tx.objectStore(STORE_META).delete('ownerUserId');
    }
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
  if (typeof caches !== 'undefined') {
    try {
      await caches.delete(AUDIO_CACHE_NAME);
      await caches.delete(EBOOK_CACHE_NAME);
      await caches.delete('audiobook-cover-thumbs-v1');
    } catch {
      // ignore
    }
  }
}

export async function clearAllOfflineData(): Promise<void> {
  // Immediately invalidate any in-flight foreground offline sync replay before awaiting the lock.
  bumpOfflineDataEpoch();
  if (
    typeof navigator !== 'undefined' &&
    navigator.locks &&
    typeof navigator.locks.request === 'function'
  ) {
    try {
      await navigator.locks.request(OFFLINE_BG_SYNC_TAG, async () => {
        await clearAllOfflineDataUnlocked();
      });
      return;
    } catch {
      // Fall through to unlocked clear on environments with non-standard lock implementations
    }
  }
  await clearAllOfflineDataUnlocked();
}
