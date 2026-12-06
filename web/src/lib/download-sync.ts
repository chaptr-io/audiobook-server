import type { BookDetail } from '../types/api';

export type DownloadSyncStatus = 'current' | 'update_available' | 'removed' | 'unknown';

export interface TrackDigest {
  id: string;
  fingerprint?: string;
  sizeBytes: number;
  durationSec: number;
  filename?: string;
  title?: string | null;
  codec?: string | null;
  mimeType?: string;
}

/**
 * Extracts a lightweight track digest list for staleness comparison and local file breakdown.
 */
export function toTrackDigests(
  tracks: ReadonlyArray<{
    id: string;
    fingerprint?: string;
    sizeBytes: number;
    durationSec: number;
    filename?: string;
    title?: string | null;
    codec?: string | null;
    mimeType?: string;
  }>
): TrackDigest[] {
  return tracks.map((t) => ({
    id: t.id,
    ...(t.fingerprint ? { fingerprint: t.fingerprint } : {}),
    sizeBytes: t.sizeBytes,
    durationSec: t.durationSec,
    ...(t.filename ? { filename: t.filename } : {}),
    ...(t.title !== undefined ? { title: t.title } : {}),
    ...(t.codec !== undefined ? { codec: t.codec } : {}),
    ...(t.mimeType ? { mimeType: t.mimeType } : {}),
  }));
}

/**
 * Compares locally downloaded track digests against the current server tracks.
 * Falls back to sizeBytes + durationSec for legacy downloads created before
 * track fingerprints were exposed in BookDetail.
 */
export function compareTracksForUpdate(
  localTracks: ReadonlyArray<TrackDigest>,
  serverTracks: ReadonlyArray<TrackDigest>
): 'current' | 'update_available' {
  if (localTracks.length !== serverTracks.length) {
    return 'update_available';
  }
  for (let i = 0; i < localTracks.length; i++) {
    const local = localTracks[i]!;
    const server = serverTracks[i]!;
    if (local.id !== server.id) {
      return 'update_available';
    }
    if (local.fingerprint && server.fingerprint) {
      if (local.fingerprint !== server.fingerprint) {
        return 'update_available';
      }
    } else {
      if (local.sizeBytes > 0 && server.sizeBytes > 0 && local.sizeBytes !== server.sizeBytes) {
        return 'update_available';
      }
      if (Math.abs(local.durationSec - server.durationSec) > 0.5) {
        return 'update_available';
      }
    }
  }
  return 'current';
}

/**
 * Resolves the BookDetail to load into the player when both online and offline
 * book records may exist:
 * - Falls back to offlineBook if serverBook is missing or has zero active tracks
 *   (e.g., an admin viewing a soft-deleted book).
 * - Protects playback chapters and duration from drifting if local audio files
 *   belong to an older version of the book than what's on the server.
 */
export function resolvePlaybackBookDetail(
  serverBook: BookDetail | null,
  offlineBook: BookDetail | null
): { detail: BookDetail | null; usingOfflineTimeline: boolean } {
  if (!serverBook || serverBook.tracks.length === 0) {
    if (!offlineBook || offlineBook.tracks.length === 0) {
      return { detail: serverBook ?? offlineBook, usingOfflineTimeline: false };
    }
    return {
      detail: {
        ...offlineBook,
        progress: serverBook?.progress ?? offlineBook.progress,
      },
      usingOfflineTimeline: true,
    };
  }

  if (
    offlineBook &&
    offlineBook.tracks.length > 0 &&
    compareTracksForUpdate(offlineBook.tracks, serverBook.tracks) === 'update_available'
  ) {
    return {
      detail: {
        ...serverBook,
        tracks: offlineBook.tracks,
        chapters: offlineBook.chapters,
        durationSec: offlineBook.durationSec,
      },
      usingOfflineTimeline: true,
    };
  }

  return { detail: serverBook, usingOfflineTimeline: false };
}

/**
 * Returns true for HTTP status codes representing permanent client/resource
 * failures (not transient connectivity, auth, rate-limit, or server errors).
 */
export function isPermanentSyncHttpStatus(status: number): boolean {
  return status === 400 || status === 404 || status === 410 || status === 422;
}

/**
 * Extracts an HTTP status code from an ApiError-shaped error, or null otherwise.
 */
export function getSyncErrorStatus(err: unknown): number | null {
  if (typeof err === 'object' && err !== null && 'status' in err) {
    const status = (err as { status?: unknown }).status;
    if (typeof status === 'number' && Number.isFinite(status)) {
      return status;
    }
  }
  return null;
}

/**
 * Reconciles client-side download sync statuses against a fresh native Android
 * downloads snapshot. Only marks a book as 'current' once a re-download
 * completes with a new downloadedAt timestamp, preserving 'update_available'
 * during active updates and when canceled back to the prior local copy.
 */
export function reconcileNativeSyncStatuses(
  prevSyncStatusMap: Readonly<Record<string, DownloadSyncStatus>>,
  prevDownloadedAtMap: Readonly<Record<string, string>>,
  items: ReadonlyArray<{ bookId: string; status: string; downloadedAt?: string | null }>
): {
  nextSyncStatusMap: Record<string, DownloadSyncStatus>;
  nextDownloadedAtMap: Record<string, string>;
} {
  const nextSyncStatusMap: Record<string, DownloadSyncStatus> = {};
  const nextDownloadedAtMap: Record<string, string> = {};

  for (const item of items) {
    const prevAt = prevDownloadedAtMap[item.bookId];
    const prevStatus = prevSyncStatusMap[item.bookId];

    if (item.status === 'downloaded') {
      const currAt = item.downloadedAt ?? '';
      if (currAt) {
        nextDownloadedAtMap[item.bookId] = currAt;
      }
      if (prevAt && currAt && currAt !== prevAt) {
        nextSyncStatusMap[item.bookId] = 'current';
      } else if (prevStatus) {
        nextSyncStatusMap[item.bookId] = prevStatus;
      }
    } else {
      if (prevAt) {
        nextDownloadedAtMap[item.bookId] = prevAt;
      }
      if (prevStatus) {
        nextSyncStatusMap[item.bookId] = prevStatus;
      }
    }
  }

  return { nextSyncStatusMap, nextDownloadedAtMap };
}

/**
 * Fetches fresh book detail/progress from the server with a short timeout
 * before starting playback of a locally downloaded book.
 *
 * - Returns null immediately when offline so local playback never stalls.
 * - On normal connections, resolves with the server BookDetail so playback
 *   starts at the newest cross-device progress.
 * - On lie-fi / slow networks, resolves null after `timeoutMs` and invokes
 *   `onLateSuccess` if the in-flight request completes later.
 */
export async function fetchServerBookWithTimeout(options: {
  isOnline: boolean;
  timeoutMs?: number;
  fetchBook: () => Promise<BookDetail>;
  onLateSuccess?: (book: BookDetail) => void;
}): Promise<BookDetail | null> {
  if (!options.isOnline) {
    return null;
  }

  const timeoutMs = options.timeoutMs ?? 1500;
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const fetchPromise = options
    .fetchBook()
    .then((fresh) => {
      if (timedOut) {
        options.onLateSuccess?.(fresh);
        return null;
      }
      return fresh;
    })
    .catch(() => null);

  const timeoutPromise = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      timedOut = true;
      resolve(null);
    }, timeoutMs);
  });

  try {
    return await Promise.race([fetchPromise, timeoutPromise]);
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
  }
}
