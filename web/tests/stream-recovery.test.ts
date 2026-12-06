import { describe, expect, it } from 'bun:test';
import {
  buildStreamLoadUrl,
  isRecoverableWebStreamError,
  WebStreamRecoveryManager,
} from '../src/lib/stream-recovery';

describe('isRecoverableWebStreamError', () => {
  it('treats offline blobs, aborted loads, and permanent 4xx statuses as non-recoverable', () => {
    expect(
      isRecoverableWebStreamError({ mediaErrorCode: 2, isOfflineBlob: true })
    ).toBe(false);
    expect(
      isRecoverableWebStreamError({ mediaErrorCode: 1, isOfflineBlob: false })
    ).toBe(false);
    expect(
      isRecoverableWebStreamError({ mediaErrorCode: 2, httpStatus: 404, isOfflineBlob: false })
    ).toBe(false);
    expect(
      isRecoverableWebStreamError({ mediaErrorCode: 2, httpStatus: 401, isOfflineBlob: false })
    ).toBe(false);
    expect(
      isRecoverableWebStreamError({ mediaErrorCode: 2, httpStatus: 403, isOfflineBlob: false })
    ).toBe(false);
  });

  it('treats network errors, stalled timeouts, and transient HTTP statuses as recoverable', () => {
    expect(
      isRecoverableWebStreamError({ mediaErrorCode: 2, isOfflineBlob: false })
    ).toBe(true);
    expect(
      isRecoverableWebStreamError({ mediaErrorCode: null, isOfflineBlob: false })
    ).toBe(true);
    expect(
      isRecoverableWebStreamError({ mediaErrorCode: 4, httpStatus: 503, isOfflineBlob: false })
    ).toBe(true);
    expect(
      isRecoverableWebStreamError({ mediaErrorCode: 4, httpStatus: 429, isOfflineBlob: false })
    ).toBe(true);
    expect(
      isRecoverableWebStreamError({ mediaErrorCode: 4, httpStatus: null, isOfflineBlob: false })
    ).toBe(true);
  });
});

describe('WebStreamRecoveryManager', () => {
  it('backs off exponentially, preserves non-zero position, and resumes on reconnect', () => {
    const mgr = new WebStreamRecoveryManager([1000, 2000]);

    expect(
      mgr.onRecoverableError({
        bookId: 'book-1',
        trackIndex: 2,
        positionSec: 412.5,
        shouldPlay: true,
      })
    ).toBe(1000);
    expect(mgr.waitingForReconnect).toBe(true);
    expect(mgr.attemptCount).toBe(1);

    // Subsequent error with position 0 preserves the earlier valid timestamp
    expect(
      mgr.onRecoverableError({
        bookId: 'book-1',
        trackIndex: 0,
        positionSec: 0,
        shouldPlay: false,
      })
    ).toBe(2000);
    expect(mgr.savedTarget).toEqual({
      bookId: 'book-1',
      trackIndex: 2,
      positionSec: 412.5,
      shouldPlay: true,
    });

    // Exhausted backoff returns null while keeping waitingForReconnect = true
    expect(
      mgr.onRecoverableError({
        bookId: 'book-1',
        trackIndex: 2,
        positionSec: 412.5,
        shouldPlay: true,
      })
    ).toBeNull();
    expect(mgr.waitingForReconnect).toBe(true);

    const consumed = mgr.consumeReconnectTarget();
    expect(consumed).toEqual({
      bookId: 'book-1',
      trackIndex: 2,
      positionSec: 412.5,
      shouldPlay: true,
    });
    expect(mgr.attemptCount).toBe(0);

    mgr.reset();
    expect(mgr.waitingForReconnect).toBe(false);
    expect(mgr.savedTarget).toBeNull();
    expect(mgr.consumeReconnectTarget()).toBeNull();
  });
});

describe('buildStreamLoadUrl', () => {
  it('appends a per-load cache-busting query parameter to plain and parameterized URLs', () => {
    expect(buildStreamLoadUrl('/api/tracks/abc/stream', 1)).toBe('/api/tracks/abc/stream?_s=1');
    expect(buildStreamLoadUrl('/api/tracks/abc/stream', 2)).toBe('/api/tracks/abc/stream?_s=2');
    expect(buildStreamLoadUrl('/api/tracks/abc/stream?token=xyz', 5)).toBe(
      '/api/tracks/abc/stream?token=xyz&_s=5'
    );
  });
});
