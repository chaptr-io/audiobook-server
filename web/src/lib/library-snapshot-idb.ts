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

export function computeFullLibrarySnapshotFingerprint(
  books: readonly BookSummary[],
  seriesList: readonly SeriesSummary[],
  trackedBooks?: readonly TrackedBookSummary[]
): string {
  let maxBookUpdatedAt = '';
  let maxProgressUpdatedAt = '';
  let finishedCount = 0;
  let organizedCount = 0;
  let syncedMetaCount = 0;
  let progressTimeSum = 0;
  for (const b of books) {
    if (b.updatedAt > maxBookUpdatedAt) maxBookUpdatedAt = b.updatedAt;
    if (b.isOrganized === true) organizedCount++;
    if (b.fileMetadataSynced === true) syncedMetaCount++;
    const p = b.progress;
    if (p) {
      if (p.isFinished) finishedCount++;
      if (p.serverUpdatedAt && p.serverUpdatedAt > maxProgressUpdatedAt) {
        maxProgressUpdatedAt = p.serverUpdatedAt;
      }
      if (Number.isFinite(p.positionSec)) {
        progressTimeSum += Math.round(p.positionSec);
      }
    }
  }

  let maxSeriesUpdatedAt = '';
  let missingCount = 0;
  let trackedSeriesCount = 0;
  for (const s of seriesList) {
    if (s.updatedAt > maxSeriesUpdatedAt) maxSeriesUpdatedAt = s.updatedAt;
    if (s.tracked) trackedSeriesCount++;
    if (Array.isArray(s.audibleMissingBooks)) missingCount += s.audibleMissingBooks.length;
  }

  let trackedPart = 'none';
  if (trackedBooks) {
    let maxTrackedUpdatedAt = '';
    for (const tb of trackedBooks) {
      if (tb.updatedAt > maxTrackedUpdatedAt) maxTrackedUpdatedAt = tb.updatedAt;
    }
    trackedPart = `${trackedBooks.length}:${maxTrackedUpdatedAt}`;
  }

  return `${books.length}:${maxBookUpdatedAt}:${maxProgressUpdatedAt}:${finishedCount}:${organizedCount}:${syncedMetaCount}:${progressTimeSum}|${seriesList.length}:${maxSeriesUpdatedAt}:${trackedSeriesCount}:${missingCount}|${trackedPart}`;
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
