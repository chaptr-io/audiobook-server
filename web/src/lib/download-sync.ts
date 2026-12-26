import type { BookDetail } from '../types/api';
import { remapProgressToTracks } from './chapters';
import { formatBytes, formatClock } from './format';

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
    const mergedProgress = serverBook?.progress ?? offlineBook.progress;
    return {
      detail: {
        ...offlineBook,
        progress: remapProgressToTracks(
          offlineBook.tracks,
          mergedProgress,
          offlineBook.durationSec
        ),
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
        sizeBytes: offlineBook.sizeBytes,
        activeVersionId: offlineBook.activeVersionId ?? null,
        versions: offlineBook.versions,
        progress: remapProgressToTracks(
          offlineBook.tracks,
          serverBook.progress,
          offlineBook.durationSec
        ),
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

  const prevKeys = Object.keys(prevSyncStatusMap);
  const nextKeys = Object.keys(nextSyncStatusMap);
  const sameSyncStatuses =
    prevKeys.length === nextKeys.length &&
    nextKeys.every((key) => prevSyncStatusMap[key] === nextSyncStatusMap[key]);

  return {
    nextSyncStatusMap: sameSyncStatuses
      ? (prevSyncStatusMap as Record<string, DownloadSyncStatus>)
      : nextSyncStatusMap,
    nextDownloadedAtMap,
  };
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

export type DownloadUpdateReasonKind =
  | 'track_count'
  | 'format'
  | 'replaced'
  | 'duration'
  | 'size'
  | 'content_in_place';

export interface DownloadUpdateReason {
  kind: DownloadUpdateReasonKind;
  label: string;
}

export interface DownloadUpdateSummary {
  localTrackCount: number;
  serverTrackCount: number;
  localTotalBytes: number;
  serverTotalBytes: number;
  sizeDeltaBytes: number;
  localDurationSec: number;
  serverDurationSec: number;
  localFormat: string | null;
  serverFormat: string | null;
  serverVersionLabel: string | null;
  localDownloadedAt: string | null;
  serverUpdatedAt: string | null;
}

export interface DownloadUpdateDetails {
  reasons: DownloadUpdateReason[];
  likelyCause: string | null;
  isLikelyMetadataOnly: boolean;
  summary: DownloadUpdateSummary;
}

function formatTrackCollectionFormat(tracks: ReadonlyArray<TrackDigest>): string | null {
  const first = tracks[0];
  if (!first) return null;
  const codec = first.codec?.trim().toUpperCase() || null;
  const extMatch = first.filename?.match(/\.([a-z0-9]+)$/i);
  const ext = extMatch?.[1]?.toUpperCase() || null;
  if (codec && ext && codec !== ext) {
    return `${codec} (${ext})`;
  }
  return codec ?? ext ?? null;
}

/**
 * Produces a human-readable explanation of why a locally downloaded copy is
 * flagged as `update_available` compared to the current server tracks.
 */
export function describeDownloadUpdate(
  localTracks: ReadonlyArray<TrackDigest>,
  serverTracks: ReadonlyArray<TrackDigest>,
  options?: {
    localDownloadedAt?: string | null;
    serverDetail?: BookDetail | null;
  }
): DownloadUpdateDetails {
  const serverDetail = options?.serverDetail ?? null;
  const localTrackCount = localTracks.length;
  const serverTrackCount = serverTracks.length;
  const localTotalBytes = localTracks.reduce((sum, t) => sum + Math.max(0, t.sizeBytes), 0);
  const serverTotalBytes = serverTracks.reduce((sum, t) => sum + Math.max(0, t.sizeBytes), 0);
  const sizeDeltaBytes = serverTotalBytes - localTotalBytes;
  const localDurationSec = localTracks.reduce((sum, t) => sum + Math.max(0, t.durationSec), 0);
  const serverDurationSec = serverTracks.reduce((sum, t) => sum + Math.max(0, t.durationSec), 0);
  const localFormat = formatTrackCollectionFormat(localTracks);
  const serverFormat = formatTrackCollectionFormat(serverTracks);

  const activeVersion =
    serverDetail?.versions?.find((v) => v.id === serverDetail.activeVersionId) ??
    serverDetail?.versions?.find((v) => v.isPrimary) ??
    null;
  const serverVersionLabel = activeVersion?.label ?? null;

  const sameCount = localTrackCount === serverTrackCount;
  let trackIdsChanged = !sameCount;
  let fingerprintChanged = false;
  if (sameCount) {
    for (let i = 0; i < localTrackCount; i++) {
      const local = localTracks[i]!;
      const server = serverTracks[i]!;
      if (local.id !== server.id) {
        trackIdsChanged = true;
      } else if (
        local.fingerprint &&
        server.fingerprint &&
        local.fingerprint !== server.fingerprint
      ) {
        fingerprintChanged = true;
      }
    }
  }

  const formatChanged = Boolean(localFormat && serverFormat && localFormat !== serverFormat);
  const durationChanged =
    localDurationSec > 0 &&
    serverDurationSec > 0 &&
    Math.abs(localDurationSec - serverDurationSec) > 0.5;
  const sizeChanged =
    localTotalBytes > 0 && serverTotalBytes > 0 && localTotalBytes !== serverTotalBytes;

  const reasons: DownloadUpdateReason[] = [];

  if (!sameCount) {
    reasons.push({
      kind: 'track_count',
      label: `Track count changed (${localTrackCount} ${localTrackCount === 1 ? 'file' : 'files'} → ${serverTrackCount} ${serverTrackCount === 1 ? 'file' : 'files'})`,
    });
  } else if (trackIdsChanged) {
    reasons.push({
      kind: 'replaced',
      label: serverVersionLabel
        ? `Audio tracks were replaced on the server (active version: ${serverVersionLabel})`
        : 'Audio tracks were replaced on the server',
    });
  }

  if (formatChanged) {
    reasons.push({
      kind: 'format',
      label: `Audio format changed (${localFormat} → ${serverFormat})`,
    });
  }

  if (durationChanged) {
    reasons.push({
      kind: 'duration',
      label: `Duration changed (${formatClock(localDurationSec)} → ${formatClock(serverDurationSec)})`,
    });
  }

  if (sizeChanged) {
    const sign = sizeDeltaBytes > 0 ? '+' : '−';
    const deltaText = `${sign}${formatBytes(Math.abs(sizeDeltaBytes))}`;
    const localSizeText = formatBytes(localTotalBytes);
    const serverSizeText = formatBytes(serverTotalBytes);
    reasons.push({
      kind: 'size',
      label:
        localSizeText === serverSizeText
          ? `File size changed by ${deltaText} (still ~${serverSizeText})`
          : `File size changed by ${deltaText} (${localSizeText} → ${serverSizeText})`,
    });
  }

  if (sameCount && !trackIdsChanged && fingerprintChanged) {
    reasons.push({
      kind: 'content_in_place',
      label:
        !formatChanged && !durationChanged
          ? 'File content changed in place on the server (same track, format, and duration)'
          : 'File content fingerprint changed on the server',
    });
  }

  if (reasons.length === 0) {
    reasons.push({
      kind: 'content_in_place',
      label: 'Server audio files differ from the copy stored on this device',
    });
  }

  const smallSizeChange =
    !sizeChanged ||
    Math.abs(sizeDeltaBytes) < Math.max(5 * 1024 * 1024, Math.round(localTotalBytes * 0.05));
  const isLikelyMetadataOnly =
    sameCount &&
    !trackIdsChanged &&
    !formatChanged &&
    !durationChanged &&
    (fingerprintChanged || sizeChanged) &&
    smallSizeChange;

  let likelyCause: string | null = null;
  if (isLikelyMetadataOnly) {
    likelyCause = serverDetail?.fileMetadataSynced
      ? 'This book’s file metadata is synced on the server. Embedding tags, cover art, or chapters rewrites the file header and changes its fingerprint even though the audio itself is unchanged. Your local copy will continue to play normally, or you can re-download to match the server.'
      : 'This usually happens when metadata, cover art, or chapters are embedded into the file on the server. Your local copy will continue to play normally, or you can re-download to match the server.';
  } else if (!sameCount || trackIdsChanged || formatChanged) {
    likelyCause =
      'The server is serving a different audio file or version than the copy downloaded on this device (for example, after converting formats, switching the active version, or replacing the source files).';
  } else if (durationChanged) {
    likelyCause =
      'The audio length on the server differs from your downloaded copy. Re-downloading keeps chapters and playback timestamps aligned.';
  }

  return {
    reasons,
    likelyCause,
    isLikelyMetadataOnly,
    summary: {
      localTrackCount,
      serverTrackCount,
      localTotalBytes,
      serverTotalBytes,
      sizeDeltaBytes,
      localDurationSec,
      serverDurationSec,
      localFormat,
      serverFormat,
      serverVersionLabel,
      localDownloadedAt: options?.localDownloadedAt ?? null,
      serverUpdatedAt: serverDetail?.updatedAt ?? null,
    },
  };
}
