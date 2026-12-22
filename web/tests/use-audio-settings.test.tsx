import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { act, cleanup, renderHook } from '@testing-library/react';
import { DEFAULT_PREFS } from '../src/context/player/preferences';
import { useAudioSettings } from '../src/context/player/useAudioSettings';
import { usePlayerPreferences } from '../src/context/player/usePlayerPreferences';
import { DEFAULT_EQ_BANDS, type EqBands, type EqPresetId } from '../src/lib/audio-eq';
import type { BookDetail } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

function makeBook(id: string): BookDetail {
  return {
    id,
    title: `Book ${id}`,
    author: 'Author',
    authors: [],
    narrator: null,
    narrators: [],
    description: null,
    publishedYear: null,
    isbn: null,
    asin: null,
    language: null,
    publisher: null,
    series: null,
    seriesSequence: null,
    seriesList: [],
    genres: [],
    tags: [],
    durationSec: 3600,
    coverUrl: null,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    tracks: [],
    chapters: [],
    progress: null,
    bookmarks: [],
    loudness: {
      integratedLufs: -19.6,
      truePeakDb: -1.5,
      loudnessRangeLu: 6,
      analyzedAt: '2026-01-01T00:00:00Z',
    },
  } as unknown as BookDetail;
}

function installNativeBridgeMock() {
  const bridge = {
    isAndroid: () => true,
    setPlaybackRate: mock(),
    setVolumeBoost: mock(),
    setAudioLeveling: mock(),
    setDrcEnabled: mock(),
    setAudioEq: mock(),
    updatePreferences: mock(),
  };
  (window as unknown as { AudiobookNative?: typeof bridge }).AudiobookNative = bridge;
  return bridge;
}

describe('useAudioSettings & usePlayerPreferences native Android preservation', () => {
  let dom: DomTestEnvironment;

  beforeEach(() => {
    dom = setupDomEnvironment();
    localStorage.clear();
  });

  afterEach(() => {
    delete (window as unknown as { AudiobookNative?: unknown }).AudiobookNative;
    cleanup();
    dom.cleanup();
  });

  it('does not push default/stale audio settings to nativeBridge when a book loads on Android', () => {
    const bridge = installNativeBridgeMock();
    const book = makeBook('book-1');
    const bookRef = { current: book as BookDetail | null };

    const { result } = renderHook(() =>
      useAudioSettings({
        audioRef: { current: null },
        book,
        bookRef,
        isPlaying: false,
        prefsRef: { current: { ...DEFAULT_PREFS } },
        updatePreferences: mock(),
        defaultPlaybackRate: 1,
        setDefaultPlaybackRateState: mock(),
        setPlaybackRateState: mock(),
        hasBookRateOverride: false,
        setHasBookRateOverride: mock(),
        volume: 1,
        setVolumeState: mock(),
        setMuted: mock(),
        defaultVolumeBoostDb: 0,
        setDefaultVolumeBoostDbState: mock(),
        volumeBoostDb: 0,
        setVolumeBoostDbState: mock(),
        hasBookBoostOverride: false,
        setHasBookBoostOverride: mock(),
        autoNormalizeEnabled: true,
        autoNormalizeEnabledRef: { current: true },
        setAutoNormalizeEnabledState: mock(),
        hasBookAutoNormalizeOverride: false,
        setHasBookAutoNormalizeOverride: mock(),
        drcEnabled: true,
        drcEnabledRef: { current: true },
        setDrcEnabledState: mock(),
        hasBookDrcOverride: false,
        setHasBookDrcOverride: mock(),
        defaultEqPreset: 'vocal_clarity',
        defaultEqBands: [...DEFAULT_EQ_BANDS],
        setDefaultEqPresetState: mock(),
        setDefaultEqBandsState: mock(),
        eqPreset: 'vocal_clarity',
        eqBands: [...DEFAULT_EQ_BANDS],
        setEqPresetState: mock(),
        setEqBandsState: mock(),
        hasBookEqOverride: false,
        setHasBookEqOverride: mock(),
        applyActiveEqRef: { current: mock() },
        eqDiffersFromDefaultRef: { current: () => false },
        ensureWebAudioReadyForGestureRef: { current: null },
        lastNativeEqRef: { current: null },
      })
    );

    // Book load on Android must NOT clobber native BookAudioOverrideStore.
    expect(bridge.setVolumeBoost).not.toHaveBeenCalled();
    expect(bridge.setPlaybackRate).not.toHaveBeenCalled();
    expect(bridge.setAudioLeveling).not.toHaveBeenCalled();
    expect(bridge.setDrcEnabled).not.toHaveBeenCalled();
    expect(bridge.setAudioEq).not.toHaveBeenCalled();

    // Explicit user action still forwards to nativeBridge.
    act(() => {
      result.current.setVolumeBoostDb(6);
    });
    expect(bridge.setVolumeBoost).toHaveBeenCalledTimes(1);
    expect(bridge.setVolumeBoost).toHaveBeenCalledWith(6);
  });

  it('does not push server default boost/rate/EQ over nativeBridge when hydrating server prefs on Android', () => {
    const bridge = installNativeBridgeMock();
    const applyActiveEq = mock();

    const { result } = renderHook(() =>
      usePlayerPreferences({
        audioRef: { current: null },
        sleepWarningFiredKeyRef: { current: null },
        hasBookRateOverrideRef: { current: false },
        hasBookBoostOverrideRef: { current: false },
        hasBookEqOverrideRef: { current: false },
        applyActiveEqRef: { current: applyActiveEq },
        setDefaultPlaybackRateState: mock(),
        setPlaybackRateState: mock(),
        setDefaultVolumeBoostDbState: mock(),
        setVolumeBoostDbState: mock(),
        setDefaultEqPresetState: mock(),
        setDefaultEqBandsState: mock(),
        setEqPresetState: mock(),
        setEqBandsState: mock(),
      })
    );

    act(() => {
      result.current.hydrateDefaultEqFromServerPrefs({
        defaultPlaybackRate: 1.25,
        defaultVolumeBoostDb: 0,
        eqPreset: 'vocal_clarity' as EqPresetId,
        eqBands: [...DEFAULT_EQ_BANDS] as EqBands,
      });
    });

    expect(bridge.setVolumeBoost).not.toHaveBeenCalled();
    expect(bridge.setPlaybackRate).not.toHaveBeenCalled();
    expect(applyActiveEq).not.toHaveBeenCalled();
  });
});
