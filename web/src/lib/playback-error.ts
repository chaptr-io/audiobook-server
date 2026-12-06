export interface PlaybackErrorInput {
  mediaErrorCode: number | null;
  httpStatus?: number | null;
  isOfflineBlob?: boolean;
}

export function classifyPlaybackError({
  mediaErrorCode,
  httpStatus,
  isOfflineBlob,
}: PlaybackErrorInput): string {
  if (httpStatus === 404) {
    return 'Audio file not found on disk. It may have been moved or removed.';
  }
  if (httpStatus === 401 || httpStatus === 403) {
    return 'Your session expired. Refresh or sign in again to play.';
  }
  if (httpStatus !== null && httpStatus !== undefined && httpStatus >= 500) {
    return 'Server error while loading audio. Please try again.';
  }
  if (isOfflineBlob) {
    return 'Downloaded audio file could not be played.';
  }
  if (mediaErrorCode === 2) {
    return 'Network error while loading audio.';
  }
  if (mediaErrorCode === 3) {
    return 'Unable to decode this audio file.';
  }
  if (mediaErrorCode === 4) {
    return 'Audio file could not be loaded or is not supported.';
  }
  return 'Failed to load audio.';
}

export function isBenignPlayRejection(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = (err as { name?: unknown }).name;
  return name === 'AbortError' || name === 'NotAllowedError';
}
