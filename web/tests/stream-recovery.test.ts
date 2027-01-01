import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  awaitWithTimeoutBound,
  buildStreamLoadUrl,
  isOfflineBlobAudioSource,
  isRecoverableWebStreamError,
  WebStreamRecoveryManager,
} from '../src/lib/stream-recovery';

describe('isRecoverableWebStreamError', () => {
  it('treats offline blobs, aborted loads, and permanent 4xx statuses as non-recoverable', () => {
    expect(isRecoverableWebStreamError({ mediaErrorCode: 2, isOfflineBlob: true })).toBe(false);
    expect(isRecoverableWebStreamError({ mediaErrorCode: 1, isOfflineBlob: false })).toBe(false);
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
    expect(isRecoverableWebStreamError({ mediaErrorCode: 2, isOfflineBlob: false })).toBe(true);
    expect(isRecoverableWebStreamError({ mediaErrorCode: null, isOfflineBlob: false })).toBe(true);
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

describe('isOfflineBlobAudioSource', () => {
  it('detects offline blobs from either the tracked object URL ref or the audio src attribute', () => {
    expect(isOfflineBlobAudioSource('blob:http://localhost/123', null)).toBe(true);
    expect(isOfflineBlobAudioSource(null, 'blob:http://localhost/123')).toBe(true);
    expect(isOfflineBlobAudioSource(null, '/api/tracks/abc/stream?_s=1')).toBe(false);
    expect(isOfflineBlobAudioSource(null, '')).toBe(false);
    expect(isOfflineBlobAudioSource(null, null)).toBe(false);
  });
});

describe('awaitWithTimeoutBound', () => {
  it('returns true when the task completes before the timeout', async () => {
    const completed = await awaitWithTimeoutBound(Promise.resolve('ok'), 200);
    expect(completed).toBe(true);
  });

  it('swallows task rejections and still resolves cleanly', async () => {
    const completed = await awaitWithTimeoutBound(Promise.reject(new Error('offline')), 200);
    expect(completed).toBe(true);
  });

  it('returns false once the timeout elapses for a slow task', async () => {
    let release!: () => void;
    const slowTask = new Promise<void>((resolve) => {
      release = resolve;
    });
    const completed = await awaitWithTimeoutBound(slowTask, 15);
    expect(completed).toBe(false);
    release();
  });
});

describe('PlayerContext offline blob lifecycle regression guards', () => {
  const trackLoaderSource = readFileSync(
    resolve(import.meta.dir, '../src/context/player/useAudioTrackLoader.ts'),
    'utf8'
  );

  it('keeps loadTrackIntoAudio decoupled from playbackRate, volume, and muted state deps', () => {
    const match = trackLoaderSource.match(
      /const loadTrackIntoAudio = useCallback\([\s\S]*?,\s*\[([^\]]*)\]\s*\);/
    );
    expect(match).not.toBeNull();
    const deps = match![1]!;
    expect(deps).not.toMatch(/\bplaybackRate\b/);
    expect(deps).not.toMatch(/\bvolume\b/);
    expect(deps).not.toMatch(/\bmuted\b/);
  });

  it('does not revoke active object URLs in the download-event effect cleanup', () => {
    const match = trackLoaderSource.match(
      /window\.addEventListener\(DOWNLOAD_DELETED_EVENT[\s\S]*?window\.removeEventListener\(DOWNLOAD_COMPLETED_EVENT[\s\S]*?\}\s*,\s*\[([^\]]*)\]\);/
    );
    expect(match).not.toBeNull();
    expect(match![0]).not.toContain('revokeActiveObjectUrl');
  });
});
