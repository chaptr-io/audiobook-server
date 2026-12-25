import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { act, cleanup, renderHook } from '@testing-library/react';
import { DEFAULT_PREFS } from '../src/context/player/preferences';
import { useAudioSettings } from '../src/context/player/useAudioSettings';
import { usePlayerPreferences } from '../src/context/player/usePlayerPreferences';
import {
  DEFAULT_EQ_BANDS,
  type EqBands,
  type EqPresetId,
  getPresetBands,
} from '../src/lib/audio-eq';
import {
  getBookPlaybackOverride,
  setBookPlaybackOverride,
} from '../src/lib/book-playback-overrides';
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
      lra: 6,
      analyzedAt: '2026-01-01T00:00:00Z',
    },
  } as unknown as BookDetail;
}

function installNativeBridgeMock(options?: { withResetBookAudioOverride?: boolean }) {
  const resetBookAudioOverride = options?.withResetBookAudioOverride ? mock() : undefined;
  const bridge = {
    isAndroid: () => true,
    setPlaybackRate: mock(),
    setVolumeBoost: mock(),
    setAudioLeveling: mock(),
    setDrcEnabled: mock(),
    setAudioEq: mock(),
    updatePreferences: mock(),
    ...(resetBookAudioOverride ? { resetBookAudioOverride } : {}),
  };
  (window as unknown as { AudiobookNative?: typeof bridge }).AudiobookNative = bridge;
  return { bridge, resetBookAudioOverride };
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
    const { bridge } = installNativeBridgeMock();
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
    const { bridge } = installNativeBridgeMock();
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

  it('exercises all 5 COMPAT(android < 1.16.11) reset fallbacks when resetBookAudioOverride is absent', () => {
    const { bridge } = installNativeBridgeMock({ withResetBookAudioOverride: false });
    const book = makeBook('book-compat-1');
    const bookRef = { current: book as BookDetail | null };

    setBookPlaybackOverride(book.id, {
      playbackRate: 1.75,
      volumeBoostDb: 9,
      autoNormalizeEnabled: false,
      drcEnabled: true,
      eqPreset: 'warm',
      eqBands: getPresetBands('warm', DEFAULT_EQ_BANDS),
    });

    const defaultEqPreset: EqPresetId = 'vocal_clarity';
    const defaultEqBands = getPresetBands(defaultEqPreset, DEFAULT_EQ_BANDS);
    const setPlaybackRateState = mock();
    const setHasBookRateOverride = mock();
    const setAutoNormalizeEnabledState = mock();
    const setHasBookAutoNormalizeOverride = mock();
    const setDrcEnabledState = mock();
    const setHasBookDrcOverride = mock();
    const setVolumeBoostDbState = mock();
    const setHasBookBoostOverride = mock();
    const setEqPresetState = mock();
    const setEqBandsState = mock();
    const setHasBookEqOverride = mock();
    const lastNativeEqRef = {
      current: null as { bookId: string; eqPreset: EqPresetId; eqBands: EqBands } | null,
    };

    const { result } = renderHook(() =>
      useAudioSettings({
        audioRef: { current: null },
        book,
        bookRef,
        isPlaying: false,
        prefsRef: {
          current: {
            ...DEFAULT_PREFS,
            autoNormalizeEnabled: true,
            drcEnabled: false,
          },
        },
        updatePreferences: mock(),
        defaultPlaybackRate: 1.25,
        setDefaultPlaybackRateState: mock(),
        setPlaybackRateState,
        hasBookRateOverride: true,
        setHasBookRateOverride,
        volume: 1,
        setVolumeState: mock(),
        setMuted: mock(),
        defaultVolumeBoostDb: 3,
        setDefaultVolumeBoostDbState: mock(),
        volumeBoostDb: 9,
        setVolumeBoostDbState,
        hasBookBoostOverride: true,
        setHasBookBoostOverride,
        autoNormalizeEnabled: false,
        autoNormalizeEnabledRef: { current: false },
        setAutoNormalizeEnabledState,
        hasBookAutoNormalizeOverride: true,
        setHasBookAutoNormalizeOverride,
        drcEnabled: true,
        drcEnabledRef: { current: true },
        setDrcEnabledState,
        hasBookDrcOverride: true,
        setHasBookDrcOverride,
        defaultEqPreset,
        defaultEqBands,
        setDefaultEqPresetState: mock(),
        setDefaultEqBandsState: mock(),
        eqPreset: 'warm',
        eqBands: getPresetBands('warm', DEFAULT_EQ_BANDS),
        setEqPresetState,
        setEqBandsState,
        hasBookEqOverride: true,
        setHasBookEqOverride,
        applyActiveEqRef: { current: mock() },
        eqDiffersFromDefaultRef: { current: () => true },
        ensureWebAudioReadyForGestureRef: { current: null },
        lastNativeEqRef,
      })
    );

    // 1. resetBookRateToDefault -> falls back to setPlaybackRate(defaultPlaybackRate)
    act(() => {
      result.current.resetBookRateToDefault();
    });
    expect(bridge.setPlaybackRate).toHaveBeenCalledTimes(1);
    expect(bridge.setPlaybackRate).toHaveBeenCalledWith(1.25);
    expect(setPlaybackRateState).toHaveBeenLastCalledWith(1.25);
    expect(setHasBookRateOverride).toHaveBeenLastCalledWith(false);
    expect(getBookPlaybackOverride(book.id).playbackRate).toBeNull();

    // 2. resetBookAutoNormalizeToDefault -> falls back to setAudioLeveling(def, lufs, truePeak)
    act(() => {
      result.current.resetBookAutoNormalizeToDefault();
    });
    expect(bridge.setAudioLeveling).toHaveBeenCalledTimes(1);
    expect(bridge.setAudioLeveling).toHaveBeenCalledWith(true, -19.6, -1.5);
    expect(setAutoNormalizeEnabledState).toHaveBeenLastCalledWith(true);
    expect(setHasBookAutoNormalizeOverride).toHaveBeenLastCalledWith(false);
    expect(getBookPlaybackOverride(book.id).autoNormalizeEnabled).toBeNull();

    // 3. resetBookDrcToDefault -> falls back to setDrcEnabled(def)
    act(() => {
      result.current.resetBookDrcToDefault();
    });
    expect(bridge.setDrcEnabled).toHaveBeenCalledTimes(1);
    expect(bridge.setDrcEnabled).toHaveBeenCalledWith(false);
    expect(setDrcEnabledState).toHaveBeenLastCalledWith(false);
    expect(setHasBookDrcOverride).toHaveBeenLastCalledWith(false);
    expect(getBookPlaybackOverride(book.id).drcEnabled).toBeNull();

    // 4. resetBookBoostToDefault -> falls back to setVolumeBoost(defaultVolumeBoostDb)
    act(() => {
      result.current.resetBookBoostToDefault();
    });
    expect(bridge.setVolumeBoost).toHaveBeenCalledTimes(1);
    expect(bridge.setVolumeBoost).toHaveBeenCalledWith(3);
    expect(setVolumeBoostDbState).toHaveBeenLastCalledWith(3);
    expect(setHasBookBoostOverride).toHaveBeenLastCalledWith(false);
    expect(getBookPlaybackOverride(book.id).volumeBoostDb).toBeNull();

    // 5. resetBookEqToDefault -> falls back to setAudioEq(defaultEqPreset, JSON.stringify(defaultEqBands))
    act(() => {
      result.current.resetBookEqToDefault();
    });
    expect(bridge.setAudioEq).toHaveBeenCalledTimes(1);
    expect(bridge.setAudioEq).toHaveBeenCalledWith(defaultEqPreset, JSON.stringify(defaultEqBands));
    expect(setEqPresetState).toHaveBeenLastCalledWith(defaultEqPreset);
    expect(setEqBandsState).toHaveBeenLastCalledWith(defaultEqBands);
    expect(setHasBookEqOverride).toHaveBeenLastCalledWith(false);
    expect(lastNativeEqRef.current).toEqual({
      bookId: book.id,
      eqPreset: defaultEqPreset,
      eqBands: defaultEqBands,
    });
    expect(getBookPlaybackOverride(book.id).eqPreset).toBeNull();
    expect(getBookPlaybackOverride(book.id).eqBands).toBeNull();
  });

  it('calls resetBookAudioOverride instead of legacy setters on modern Android APKs', () => {
    const { bridge, resetBookAudioOverride } = installNativeBridgeMock({
      withResetBookAudioOverride: true,
    });
    const book = makeBook('book-modern-1');
    const bookRef = { current: book as BookDetail | null };

    setBookPlaybackOverride(book.id, {
      playbackRate: 2.0,
      volumeBoostDb: 6,
      autoNormalizeEnabled: false,
      drcEnabled: true,
      eqPreset: 'warm',
      eqBands: getPresetBands('warm', DEFAULT_EQ_BANDS),
    });

    const defaultEqPreset: EqPresetId = 'vocal_clarity';
    const defaultEqBands = getPresetBands(defaultEqPreset, DEFAULT_EQ_BANDS);

    const { result } = renderHook(() =>
      useAudioSettings({
        audioRef: { current: null },
        book,
        bookRef,
        isPlaying: false,
        prefsRef: {
          current: {
            ...DEFAULT_PREFS,
            autoNormalizeEnabled: true,
            drcEnabled: false,
          },
        },
        updatePreferences: mock(),
        defaultPlaybackRate: 1.25,
        setDefaultPlaybackRateState: mock(),
        setPlaybackRateState: mock(),
        hasBookRateOverride: true,
        setHasBookRateOverride: mock(),
        volume: 1,
        setVolumeState: mock(),
        setMuted: mock(),
        defaultVolumeBoostDb: 3,
        setDefaultVolumeBoostDbState: mock(),
        volumeBoostDb: 6,
        setVolumeBoostDbState: mock(),
        hasBookBoostOverride: true,
        setHasBookBoostOverride: mock(),
        autoNormalizeEnabled: false,
        autoNormalizeEnabledRef: { current: false },
        setAutoNormalizeEnabledState: mock(),
        hasBookAutoNormalizeOverride: true,
        setHasBookAutoNormalizeOverride: mock(),
        drcEnabled: true,
        drcEnabledRef: { current: true },
        setDrcEnabledState: mock(),
        hasBookDrcOverride: true,
        setHasBookDrcOverride: mock(),
        defaultEqPreset,
        defaultEqBands,
        setDefaultEqPresetState: mock(),
        setDefaultEqBandsState: mock(),
        eqPreset: 'warm',
        eqBands: getPresetBands('warm', DEFAULT_EQ_BANDS),
        setEqPresetState: mock(),
        setEqBandsState: mock(),
        hasBookEqOverride: true,
        setHasBookEqOverride: mock(),
        applyActiveEqRef: { current: mock() },
        eqDiffersFromDefaultRef: { current: () => true },
        ensureWebAudioReadyForGestureRef: { current: null },
        lastNativeEqRef: { current: null },
      })
    );

    act(() => {
      result.current.resetBookRateToDefault();
      result.current.resetBookAutoNormalizeToDefault();
      result.current.resetBookDrcToDefault();
      result.current.resetBookBoostToDefault();
      result.current.resetBookEqToDefault();
    });

    expect(resetBookAudioOverride).toHaveBeenCalledTimes(5);
    expect(resetBookAudioOverride!.mock.calls).toEqual([
      ['rate'],
      ['auto_normalize'],
      ['drc'],
      ['boost'],
      ['eq'],
    ]);

    // Legacy fallback setters must NOT be called when resetBookAudioOverride is available
    expect(bridge.setPlaybackRate).not.toHaveBeenCalled();
    expect(bridge.setAudioLeveling).not.toHaveBeenCalled();
    expect(bridge.setDrcEnabled).not.toHaveBeenCalled();
    expect(bridge.setVolumeBoost).not.toHaveBeenCalled();
    expect(bridge.setAudioEq).not.toHaveBeenCalled();

    // All local overrides should be cleared
    expect(getBookPlaybackOverride(book.id)).toEqual({
      playbackRate: null,
      volumeBoostDb: null,
      autoNormalizeEnabled: null,
      drcEnabled: null,
      eqPreset: null,
      eqBands: null,
    });
  });
});
