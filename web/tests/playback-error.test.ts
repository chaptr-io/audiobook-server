import { describe, expect, it } from 'bun:test';
import { classifyPlaybackError, isBenignPlayRejection } from '../src/lib/playback-error';

describe('classifyPlaybackError', () => {
  it('returns missing-on-disk message for HTTP 404', () => {
    expect(
      classifyPlaybackError({ mediaErrorCode: 4, httpStatus: 404, isOfflineBlob: false })
    ).toBe('Audio file not found on disk. It may have been moved or removed.');
  });

  it('returns session expired message for HTTP 401 and 403', () => {
    expect(classifyPlaybackError({ mediaErrorCode: 4, httpStatus: 401 })).toBe(
      'Your session expired. Refresh or sign in again to play.'
    );
    expect(classifyPlaybackError({ mediaErrorCode: 4, httpStatus: 403 })).toBe(
      'Your session expired. Refresh or sign in again to play.'
    );
  });

  it('returns server error message for HTTP 5xx', () => {
    expect(classifyPlaybackError({ mediaErrorCode: 2, httpStatus: 500 })).toBe(
      'Server error while loading audio. Please try again.'
    );
    expect(classifyPlaybackError({ mediaErrorCode: 2, httpStatus: 503 })).toBe(
      'Server error while loading audio. Please try again.'
    );
  });

  it('returns downloaded audio message when playing an offline blob fails', () => {
    expect(classifyPlaybackError({ mediaErrorCode: 3, isOfflineBlob: true })).toBe(
      'Downloaded audio file could not be played.'
    );
  });

  it('maps MediaError codes 2, 3, and 4 when no HTTP status is available', () => {
    expect(classifyPlaybackError({ mediaErrorCode: 2 })).toBe(
      'Network error while loading audio.'
    );
    expect(classifyPlaybackError({ mediaErrorCode: 3 })).toBe(
      'Unable to decode this audio file.'
    );
    expect(classifyPlaybackError({ mediaErrorCode: 4 })).toBe(
      'Audio file could not be loaded or is not supported.'
    );
  });

  it('returns generic fallback for unknown errors', () => {
    expect(classifyPlaybackError({ mediaErrorCode: null })).toBe('Failed to load audio.');
    expect(classifyPlaybackError({ mediaErrorCode: 99 })).toBe('Failed to load audio.');
  });
});

describe('isBenignPlayRejection', () => {
  it('treats AbortError and NotAllowedError as benign', () => {
    const abortErr = new DOMException('Aborted', 'AbortError');
    const notAllowedErr = new DOMException('Blocked by autoplay policy', 'NotAllowedError');
    const namedErr = Object.assign(new Error('Aborted'), { name: 'AbortError' });

    expect(isBenignPlayRejection(abortErr)).toBe(true);
    expect(isBenignPlayRejection(notAllowedErr)).toBe(true);
    expect(isBenignPlayRejection(namedErr)).toBe(true);
  });

  it('treats NotSupportedError, generic errors, and non-objects as real failures', () => {
    const notSupported = new DOMException('No supported source', 'NotSupportedError');
    expect(isBenignPlayRejection(notSupported)).toBe(false);
    expect(isBenignPlayRejection(new Error('Failed'))).toBe(false);
    expect(isBenignPlayRejection(null)).toBe(false);
    expect(isBenignPlayRejection('AbortError')).toBe(false);
  });
});
