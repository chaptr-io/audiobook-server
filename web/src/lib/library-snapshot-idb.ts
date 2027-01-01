import type { BookSummary, SeriesSummary, TrackedBookSummary } from '../types/api';

const DB_NAME = 'audiobook_library_cache_v1';
const DB_VERSION = 1;
const STORE_SNAPSHOTS = 'snapshots';
export const ALL_LIBRARIES_SNAPSHOT_ID = '__all__';

export interface FullLibrarySnapshotRecord {
  libraryId: string;
  books: BookSummary[];
  seriesList: SeriesSummary[];
  trackedBooks?: TrackedBookSummary[];
  savedAt: number;
  fingerprint?: string;
}

let dbPromise: Promise<IDBDatabase> | null = null;
let memoryAllLibrariesSnapshot: FullLibrarySnapshotRecord | null = null;
const knownSnapshotFingerprints = new Map<string, string>();

function hashMixStr(h1: number, h2: number, str: string): [number, number] {
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ 0x1f, 2654435761);
  h2 = Math.imul(h2 ^ 0x1f, 1597334677);
  return [h1, h2];
}

export function computeFullLibrarySnapshotFingerprint(
  books: readonly BookSummary[],
  seriesList: readonly SeriesSummary[],
  trackedBooks?: readonly TrackedBookSummary[]
): string {
  let h1 = 0xdeadbeef ^ books.length;
  let h2 = 0x41c6ce57 ^ seriesList.length;

  for (const b of books) {
    const p = b.progress;
    const overallPos = p
      ? Number.isFinite(p.overallPositionSec)
        ? Math.round(p.overallPositionSec!)
        : Number.isFinite(p.positionSec)
          ? Math.round(p.positionSec)
          : -1
      : -1;
    const pos = p && Number.isFinite(p.positionSec) ? Math.round(p.positionSec) : -1;
    const row = `${b.id}|${b.libraryId ?? ''}|${b.updatedAt}|${b.userRating ?? ''}|${b.userReview?.length ?? 0}|${b.rating ?? ''}|${b.ratingCount ?? ''}|${b.coverUrl ?? ''}|${b.isOrganized === null ? 'n' : b.isOrganized ? '1' : '0'}|${b.fileMetadataSynced === null ? 'n' : b.fileMetadataSynced ? '1' : '0'}|${p?.serverUpdatedAt ?? ''}|${overallPos}|${pos}|${p?.isFinished ? '1' : '0'}`;
    [h1, h2] = hashMixStr(h1, h2, row);
  }

  for (const s of seriesList) {
    const missingLen = Array.isArray(s.audibleMissingBooks) ? s.audibleMissingBooks.length : 0;
    const row = `S|${s.id}|${s.updatedAt}|${s.bookCount}|${s.completedCount}|${s.tracked ? '1' : '0'}|${missingLen}`;
    [h1, h2] = hashMixStr(h1, h2, row);
  }

  if (trackedBooks) {
    for (const tb of trackedBooks) {
      const row = `T|${tb.id}|${tb.updatedAt}|${tb.libraryId ?? ''}`;
      [h1, h2] = hashMixStr(h1, h2, row);
    }
  } else {
    [h1, h2] = hashMixStr(h1, h2, 'T|none');
  }

  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const hash53 = 4294967296 * (2097151 & h2) + (h1 >>> 0);
  return `${books.length}:${seriesList.length}:${trackedBooks ? trackedBooks.length : 'n'}:${hash53.toString(36)}`;
}

export function getMemoryAllLibrariesSnapshot(): FullLibrarySnapshotRecord | null {
  return memoryAllLibrariesSnapshot;
}

export function setMemoryAllLibrariesSnapshot(snapshot: FullLibrarySnapshotRecord | null): void {
  memoryAllLibrariesSnapshot = snapshot;
}

function openCacheDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB unavailable'));
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_SNAPSHOTS)) {
        db.createObjectStore(STORE_SNAPSHOTS, { keyPath: 'libraryId' });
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
      reject(new Error('Library cache database open blocked by another tab'));
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error ?? new Error('Failed to open library cache database'));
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

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

export async function readCachedFullLibrarySnapshot(
  libraryId: string | null
): Promise<FullLibrarySnapshotRecord | null> {
  if (!libraryId || typeof indexedDB === 'undefined') return null;
  try {
    const db = await openCacheDb();
    const tx = db.transaction(STORE_SNAPSHOTS, 'readonly');
    const result = await idbRequest(
      tx.objectStore(STORE_SNAPSHOTS).get(libraryId) as IDBRequest<
        Partial<FullLibrarySnapshotRecord> | undefined
      >
    );
    if (
      !result ||
      result.libraryId !== libraryId ||
      !Array.isArray(result.books) ||
      !Array.isArray(result.seriesList)
    ) {
      return null;
    }
    const tracked = Array.isArray(result.trackedBooks) ? result.trackedBooks : undefined;
    const fingerprint =
      typeof result.fingerprint === 'string'
        ? result.fingerprint
        : computeFullLibrarySnapshotFingerprint(result.books, result.seriesList, tracked);
    knownSnapshotFingerprints.set(libraryId, fingerprint);
    return {
      libraryId,
      books: result.books,
      seriesList: result.seriesList,
      ...(tracked ? { trackedBooks: tracked } : {}),
      savedAt: typeof result.savedAt === 'number' ? result.savedAt : 0,
      fingerprint,
    };
  } catch {
    return null;
  }
}

export async function writeCachedFullLibrarySnapshot(
  libraryId: string,
  books: BookSummary[],
  seriesList: SeriesSummary[],
  trackedBooks?: TrackedBookSummary[]
): Promise<boolean> {
  if (!libraryId || typeof indexedDB === 'undefined') return false;
  const fingerprint = computeFullLibrarySnapshotFingerprint(books, seriesList, trackedBooks);
  if (knownSnapshotFingerprints.get(libraryId) === fingerprint) {
    return false;
  }
  try {
    const db = await openCacheDb();
    const tx = db.transaction(STORE_SNAPSHOTS, 'readwrite');
    const record: FullLibrarySnapshotRecord = {
      libraryId,
      books: books.map((book) => ({ ...book, description: null })),
      seriesList: seriesList.map((series) => ({
        ...series,
        description: null,
        fallbackDescription: null,
      })),
      ...(trackedBooks
        ? {
            trackedBooks: trackedBooks.map((tb) => ({
              ...tb,
              description: null,
            })),
          }
        : {}),
      savedAt: Date.now(),
      fingerprint,
    };
    tx.objectStore(STORE_SNAPSHOTS).put(record);
    await txDone(tx);
    knownSnapshotFingerprints.set(libraryId, fingerprint);
    return true;
  } catch {
    // Ignore storage quota or IndexedDB errors
    return false;
  }
}

export async function clearCachedFullLibrarySnapshots(): Promise<void> {
  memoryAllLibrariesSnapshot = null;
  knownSnapshotFingerprints.clear();
  if (typeof indexedDB === 'undefined') return;
  try {
    const db = await openCacheDb();
    const tx = db.transaction(STORE_SNAPSHOTS, 'readwrite');
    tx.objectStore(STORE_SNAPSHOTS).clear();
    await txDone(tx);
  } catch {
    // Ignore IndexedDB errors
  }
}
