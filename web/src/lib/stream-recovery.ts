export interface WebStreamRecoveryTarget {
  bookId: string;
  trackIndex: number;
  positionSec: number;
  shouldPlay: boolean;
}

export const DEFAULT_WEB_RECOVERY_BACKOFF_MS = [1500, 3000, 6000, 12000, 20000, 30000] as const;

/**
 * Appends a per-load cache-busting query parameter to a track stream URL so
 * Chromium's <audio> HTTP disk cache never stalls contending on a stale range
 * lock when switching back to a previously played book or retrying after a stall.
 */
export function buildStreamLoadUrl(streamUrl: string, loadGen: number): string {
  const separator = streamUrl.includes('?') ? '&' : '?';
  return `${streamUrl}${separator}_s=${loadGen}`;
}

/**
 * Classifies whether a Web <audio> playback error or stalled stream should
 * trigger automatic connection recovery rather than stopping permanently.
 */
export function isRecoverableWebStreamError(opts: {
  mediaErrorCode: number | null;
  httpStatus?: number | null;
  isOfflineBlob: boolean;
}): boolean {
  if (opts.isOfflineBlob) return false;
  if (opts.mediaErrorCode === 1) return false; // MEDIA_ERR_ABORTED
  if (typeof opts.httpStatus === 'number') {
    return opts.httpStatus >= 500 || opts.httpStatus === 408 || opts.httpStatus === 429;
  }
  if (opts.httpStatus === null) {
    return true;
  }
  return opts.mediaErrorCode === 2 || opts.mediaErrorCode === null;
}

/**
 * Tracks stream recovery state and exponential backoff delays for Web <audio> playback,
 * preserving the interrupted position and resuming automatically when connectivity returns.
 */
export class WebStreamRecoveryManager {
  savedTarget: WebStreamRecoveryTarget | null = null;
  attemptCount = 0;
  waitingForReconnect = false;

  constructor(
    private readonly backoffMs: ReadonlyArray<number> = DEFAULT_WEB_RECOVERY_BACKOFF_MS
  ) {}

  onRecoverableError(target: WebStreamRecoveryTarget): number | null {
    const existing = this.savedTarget;
    const sameBook = existing !== null && existing.bookId === target.bookId;
    const preservedShouldPlay = sameBook ? existing.shouldPlay : target.shouldPlay;
    const safePositionSec =
      sameBook && target.positionSec <= 0 ? existing.positionSec : Math.max(0, target.positionSec);
    const safeTrackIndex =
      sameBook && target.positionSec <= 0 ? existing.trackIndex : Math.max(0, target.trackIndex);

    this.savedTarget = {
      bookId: target.bookId,
      trackIndex: safeTrackIndex,
      positionSec: safePositionSec,
      shouldPlay: preservedShouldPlay,
    };
    this.waitingForReconnect = true;

    if (this.attemptCount < this.backoffMs.length) {
      const delay = this.backoffMs[this.attemptCount]!;
      this.attemptCount += 1;
      return delay;
    }
    return null;
  }

  consumeReconnectTarget(): WebStreamRecoveryTarget | null {
    if (!this.waitingForReconnect || !this.savedTarget) return null;
    this.attemptCount = 0;
    return this.savedTarget;
  }

  reset(): void {
    this.savedTarget = null;
    this.attemptCount = 0;
    this.waitingForReconnect = false;
  }
}
