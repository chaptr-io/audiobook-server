import { beforeEach, describe, expect, it } from 'bun:test';
import {
  getBookPlaybackOverride,
  setBookPlaybackOverride,
} from '../src/lib/book-playback-overrides';

const STORAGE_KEY = 'audiobook_per_book_playback_overrides_v1';

describe('book-playback-overrides', () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => {
          store.set(key, value);
        },
        removeItem: (key: string) => {
          store.delete(key);
        },
        clear: () => {
          store.clear();
        },
      },
    });
  });

  it('returns all-null defaults when a book has no local override', () => {
    expect(getBookPlaybackOverride('book-1')).toEqual({
      playbackRate: null,
      volumeBoostDb: null,
      autoNormalizeEnabled: null,
      drcEnabled: null,
      eqPreset: null,
      eqBands: null,
    });
  });

  it('stores and isolates overrides per book with clamping and normalization', () => {
    setBookPlaybackOverride('book-1', {
      playbackRate: 1.51,
      volumeBoostDb: 15,
      autoNormalizeEnabled: false,
      drcEnabled: true,
      eqPreset: 'vocal_clarity',
      eqBands: [-2, 0, 3, 2, -1],
    });
    setBookPlaybackOverride('book-2', {
      playbackRate: 0.25,
      volumeBoostDb: -4,
    });

    expect(getBookPlaybackOverride('book-1')).toEqual({
      playbackRate: 1.5,
      volumeBoostDb: 12,
      autoNormalizeEnabled: false,
      drcEnabled: true,
      eqPreset: 'vocal_clarity',
      eqBands: [-2, 0, 3, 2, -1],
    });

    expect(getBookPlaybackOverride('book-2')).toEqual({
      playbackRate: 0.5,
      volumeBoostDb: 0,
      autoNormalizeEnabled: null,
      drcEnabled: null,
      eqPreset: null,
      eqBands: null,
    });
  });

  it('removes a book entry from storage once all override fields are cleared', () => {
    setBookPlaybackOverride('book-1', {
      playbackRate: 1.25,
      volumeBoostDb: 6,
    });
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}')).toHaveProperty('book-1');

    setBookPlaybackOverride('book-1', {
      playbackRate: null,
      volumeBoostDb: null,
    });
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}')).not.toHaveProperty('book-1');
  });
});
