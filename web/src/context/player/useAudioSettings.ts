import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useCallback,
  useEffect,
} from 'react';
import { api } from '../../lib/api';
import {
  clampEqDb,
  DEFAULT_EQ_BANDS,
  type EqBands,
  type EqPresetId,
  getPresetBands,
  normalizeEqPreset,
} from '../../lib/audio-eq';
import {
  getBookPlaybackOverride,
  setBookPlaybackOverride,
} from '../../lib/book-playback-overrides';
import { getNativeBridge, syncNativeAudioLeveling } from '../../lib/native-bridge';
import type { PlayerPreferencesPatch } from '../../lib/player-preferences';
import { clampVolumeBoostDb } from '../../lib/volume-boost';
import type { BookDetail } from '../../types/api';
import {
  RATE_STORAGE_KEY,
  type StoredPlayerPreferences,
  VOL_STORAGE_KEY,
  VOLUME_BOOST_STORAGE_KEY,
} from './preferences';
import { useWebAudioPipeline } from './useWebAudioPipeline';

export interface UseAudioSettingsParams {
  audioRef: MutableRefObject<HTMLAudioElement | null>;
  book: BookDetail | null;
  bookRef: MutableRefObject<BookDetail | null>;
  isPlaying: boolean;
  prefsRef: MutableRefObject<StoredPlayerPreferences>;
  updatePreferences: (patch: PlayerPreferencesPatch) => void;
  defaultPlaybackRate: number;
  setDefaultPlaybackRateState: Dispatch<SetStateAction<number>>;
  playbackRateRef: MutableRefObject<number>;
  setPlaybackRateState: Dispatch<SetStateAction<number>>;
  hasBookRateOverride: boolean;
  setHasBookRateOverride: Dispatch<SetStateAction<boolean>>;
  volume: number;
  setVolumeState: Dispatch<SetStateAction<number>>;
  setMuted: Dispatch<SetStateAction<boolean>>;
  defaultVolumeBoostDb: number;
  setDefaultVolumeBoostDbState: Dispatch<SetStateAction<number>>;
  volumeBoostDb: number;
  setVolumeBoostDbState: Dispatch<SetStateAction<number>>;
  hasBookBoostOverride: boolean;
  setHasBookBoostOverride: Dispatch<SetStateAction<boolean>>;
  autoNormalizeEnabled: boolean;
  autoNormalizeEnabledRef: MutableRefObject<boolean>;
  setAutoNormalizeEnabledState: Dispatch<SetStateAction<boolean>>;
  hasBookAutoNormalizeOverride: boolean;
  setHasBookAutoNormalizeOverride: Dispatch<SetStateAction<boolean>>;
  drcEnabled: boolean;
  drcEnabledRef: MutableRefObject<boolean>;
  setDrcEnabledState: Dispatch<SetStateAction<boolean>>;
  hasBookDrcOverride: boolean;
  setHasBookDrcOverride: Dispatch<SetStateAction<boolean>>;
  defaultEqPreset: EqPresetId;
  defaultEqBands: EqBands;
  setDefaultEqPresetState: Dispatch<SetStateAction<EqPresetId>>;
  setDefaultEqBandsState: Dispatch<SetStateAction<EqBands>>;
  eqPreset: EqPresetId;
  eqBands: EqBands;
  setEqPresetState: Dispatch<SetStateAction<EqPresetId>>;
  setEqBandsState: Dispatch<SetStateAction<EqBands>>;
  hasBookEqOverride: boolean;
  setHasBookEqOverride: Dispatch<SetStateAction<boolean>>;
  applyActiveEqRef: MutableRefObject<(preset: EqPresetId, bands: EqBands) => void>;
  eqDiffersFromDefaultRef: MutableRefObject<(preset: EqPresetId, bands: EqBands) => boolean>;
  ensureWebAudioReadyForGestureRef: MutableRefObject<(() => void) | null>;
  lastNativeAudioRef: MutableRefObject<{
    bookId: string;
    playbackRate: number;
    volumeBoostDb: number;
    autoNormalizeEnabled: boolean;
    drcEnabled: boolean;
  } | null>;
  lastNativeEqRef: MutableRefObject<{
    bookId: string;
    eqPreset: EqPresetId;
    eqBands: EqBands;
  } | null>;
}

export function useAudioSettings({
  audioRef,
  book,
  bookRef,
  isPlaying,
  prefsRef,
  updatePreferences,
  defaultPlaybackRate,
  setDefaultPlaybackRateState,
  playbackRateRef,
  setPlaybackRateState,
  hasBookRateOverride,
  setHasBookRateOverride,
  volume,
  setVolumeState,
  setMuted,
  defaultVolumeBoostDb,
  setDefaultVolumeBoostDbState,
  volumeBoostDb,
  setVolumeBoostDbState,
  hasBookBoostOverride,
  setHasBookBoostOverride,
  autoNormalizeEnabled,
  autoNormalizeEnabledRef,
  setAutoNormalizeEnabledState,
  hasBookAutoNormalizeOverride,
  setHasBookAutoNormalizeOverride,
  drcEnabled,
  drcEnabledRef,
  setDrcEnabledState,
  hasBookDrcOverride,
  setHasBookDrcOverride,
  defaultEqPreset,
  defaultEqBands,
  setDefaultEqPresetState,
  setDefaultEqBandsState,
  eqPreset,
  eqBands,
  setEqPresetState,
  setEqBandsState,
  hasBookEqOverride,
  setHasBookEqOverride,
  applyActiveEqRef,
  eqDiffersFromDefaultRef,
  ensureWebAudioReadyForGestureRef,
  lastNativeAudioRef,
  lastNativeEqRef,
}: UseAudioSettingsParams) {
  const setPlaybackRate = useCallback(
    (rate: number) => {
      const clamped = Math.max(0.5, Math.min(3, rate));
      const snapped = Math.round(clamped * 40) / 40;
      setPlaybackRateState(snapped);
      const nativeBridge = getNativeBridge();
      if (nativeBridge) {
        nativeBridge.setPlaybackRate(snapped);
      } else if (audioRef.current) {
        audioRef.current.playbackRate = snapped;
      }
      const activeBookId = bookRef.current?.id;
      if (activeBookId) {
        setBookPlaybackOverride(activeBookId, { playbackRate: snapped });
        setHasBookRateOverride(snapped !== defaultPlaybackRate);
      } else {
        setDefaultPlaybackRateState(snapped);
        try {
          localStorage.setItem(RATE_STORAGE_KEY, String(snapped));
        } catch {
          // ignore
        }
      }
    },
    [defaultPlaybackRate]
  );

  const setDefaultPlaybackRate = useCallback(
    (rate: number) => {
      const clamped = Math.max(0.5, Math.min(3, rate));
      const snapped = Math.round(clamped * 40) / 40;
      setDefaultPlaybackRateState(snapped);
      try {
        localStorage.setItem(RATE_STORAGE_KEY, String(snapped));
      } catch {
        // ignore
      }
      getNativeBridge()?.updatePreferences(JSON.stringify({ defaultPlaybackRate: snapped }));
      updatePreferences({ defaultPlaybackRate: snapped });
      if (!hasBookRateOverride) {
        setPlaybackRateState(snapped);
        const nativeBridge = getNativeBridge();
        if (nativeBridge) {
          nativeBridge.setPlaybackRate(snapped);
        } else if (audioRef.current) {
          audioRef.current.playbackRate = snapped;
        }
      }
    },
    [hasBookRateOverride, updatePreferences]
  );

  const applyCurrentRateAsDefault = useCallback(() => {
    const rate = playbackRateRef.current;
    setDefaultPlaybackRateState(rate);
    try {
      localStorage.setItem(RATE_STORAGE_KEY, String(rate));
    } catch {
      // ignore
    }
    updatePreferences({ defaultPlaybackRate: rate });
    const activeBookId = bookRef.current?.id;
    if (activeBookId) {
      setBookPlaybackOverride(activeBookId, { playbackRate: null });
      setHasBookRateOverride(false);
    }
  }, [updatePreferences]);

  const resetBookRateToDefault = useCallback(() => {
    const rate = defaultPlaybackRate;
    setPlaybackRateState(rate);
    const nativeBridge = getNativeBridge();
    if (nativeBridge) {
      nativeBridge.setPlaybackRate(rate);
    } else if (audioRef.current) {
      audioRef.current.playbackRate = rate;
    }
    const activeBookId = bookRef.current?.id;
    if (activeBookId) {
      setBookPlaybackOverride(activeBookId, { playbackRate: null });
      setHasBookRateOverride(false);
    }
  }, [defaultPlaybackRate]);

  const setVolume = useCallback((vol: number) => {
    const clamped = Math.max(0, Math.min(1, vol));
    setVolumeState(clamped);
    setMuted(clamped === 0);
    if (audioRef.current) {
      audioRef.current.volume = clamped;
    }
    try {
      localStorage.setItem(VOL_STORAGE_KEY, String(clamped));
    } catch {
      // ignore
    }
  }, []);

  const {
    autoNormalizeGainDb,
    ensureAudioContext,
    applyWebAudioEffects,
    resumeAudioContextIfCreated,
  } = useWebAudioPipeline({
    audioRef,
    book,
    bookRef,
    autoNormalizeEnabled,
    autoNormalizeEnabledRef,
    drcEnabled,
    drcEnabledRef,
    isPlaying,
    volumeBoostDb,
    eqPreset,
    eqBands,
  });

  ensureWebAudioReadyForGestureRef.current = () => {
    if (getNativeBridge()) return;
    // Only unlock/resume AudioContext during the user gesture; do NOT attach
    // createMediaElementSource(audio) until audio.src is set and ctx is running.
    ensureAudioContext();
  };

  const setAutoNormalizeEnabled = useCallback(
    (enabled: boolean) => {
      const next = Boolean(enabled);
      setAutoNormalizeEnabledState(next);
      const activeBookId = bookRef.current?.id;
      if (activeBookId) {
        setBookPlaybackOverride(activeBookId, { autoNormalizeEnabled: next });
        setHasBookAutoNormalizeOverride(next !== prefsRef.current.autoNormalizeEnabled);
      } else {
        updatePreferences({ autoNormalizeEnabled: next });
      }
    },
    [updatePreferences]
  );

  const setDefaultAutoNormalizeEnabled = useCallback(
    (enabled: boolean) => {
      const next = Boolean(enabled);
      updatePreferences({ autoNormalizeEnabled: next });
      if (!hasBookAutoNormalizeOverride) {
        setAutoNormalizeEnabledState(next);
      }
    },
    [hasBookAutoNormalizeOverride, updatePreferences]
  );

  const resetBookAutoNormalizeToDefault = useCallback(() => {
    const def = prefsRef.current.autoNormalizeEnabled;
    setAutoNormalizeEnabledState(def);
    const activeBookId = bookRef.current?.id;
    if (activeBookId) {
      setBookPlaybackOverride(activeBookId, { autoNormalizeEnabled: null });
      setHasBookAutoNormalizeOverride(false);
    }
  }, []);

  const setDrcEnabled = useCallback(
    (enabled: boolean) => {
      const next = Boolean(enabled);
      setDrcEnabledState(next);
      const activeBookId = bookRef.current?.id;
      if (activeBookId) {
        setBookPlaybackOverride(activeBookId, { drcEnabled: next });
        setHasBookDrcOverride(next !== prefsRef.current.drcEnabled);
      } else {
        updatePreferences({ drcEnabled: next });
      }
    },
    [updatePreferences]
  );

  const setDefaultDrcEnabled = useCallback(
    (enabled: boolean) => {
      const next = Boolean(enabled);
      updatePreferences({ drcEnabled: next });
      if (!hasBookDrcOverride) {
        setDrcEnabledState(next);
      }
    },
    [hasBookDrcOverride, updatePreferences]
  );

  const resetBookDrcToDefault = useCallback(() => {
    const def = prefsRef.current.drcEnabled;
    setDrcEnabledState(def);
    const activeBookId = bookRef.current?.id;
    if (activeBookId) {
      setBookPlaybackOverride(activeBookId, { drcEnabled: null });
      setHasBookDrcOverride(false);
    }
  }, []);

  const setVolumeBoostDb = useCallback(
    (db: number) => {
      const clamped = clampVolumeBoostDb(db);
      setVolumeBoostDbState(clamped);
      const nativeBridge = getNativeBridge();
      if (nativeBridge) {
        nativeBridge.setVolumeBoost?.(clamped);
      } else {
        applyWebAudioEffects(clamped, eqPreset, eqBands);
      }
      const activeBookId = bookRef.current?.id;
      if (activeBookId) {
        setBookPlaybackOverride(activeBookId, { volumeBoostDb: clamped });
        setHasBookBoostOverride(clamped !== defaultVolumeBoostDb);
      } else {
        setDefaultVolumeBoostDbState(clamped);
        try {
          localStorage.setItem(VOLUME_BOOST_STORAGE_KEY, String(clamped));
        } catch {
          // ignore
        }
      }
    },
    [applyWebAudioEffects, defaultVolumeBoostDb, eqBands, eqPreset]
  );

  const applyCurrentBoostAsDefault = useCallback(() => {
    const db = volumeBoostDb;
    setDefaultVolumeBoostDbState(db);
    try {
      localStorage.setItem(VOLUME_BOOST_STORAGE_KEY, String(db));
    } catch {
      // ignore
    }
    updatePreferences({ defaultVolumeBoostDb: db });
    const activeBookId = bookRef.current?.id;
    if (activeBookId) {
      setBookPlaybackOverride(activeBookId, { volumeBoostDb: null });
      setHasBookBoostOverride(false);
    }
  }, [updatePreferences, volumeBoostDb]);

  const resetBookBoostToDefault = useCallback(() => {
    const db = defaultVolumeBoostDb;
    setVolumeBoostDbState(db);
    const nativeBridge = getNativeBridge();
    if (nativeBridge) {
      nativeBridge.setVolumeBoost?.(db);
    } else {
      applyWebAudioEffects(db, eqPreset, eqBands);
    }
    const activeBookId = bookRef.current?.id;
    if (activeBookId) {
      setBookPlaybackOverride(activeBookId, { volumeBoostDb: null });
      setHasBookBoostOverride(false);
    }
  }, [applyWebAudioEffects, defaultVolumeBoostDb, eqBands, eqPreset]);

  const setDefaultVolumeBoostDb = useCallback(
    (db: number) => {
      const clamped = clampVolumeBoostDb(db);
      setDefaultVolumeBoostDbState(clamped);
      try {
        localStorage.setItem(VOLUME_BOOST_STORAGE_KEY, String(clamped));
      } catch {
        // ignore
      }
      getNativeBridge()?.updatePreferences(JSON.stringify({ defaultVolumeBoostDb: clamped }));
      updatePreferences({ defaultVolumeBoostDb: clamped });
      if (!hasBookBoostOverride) {
        setVolumeBoostDbState(clamped);
        const nativeBridge = getNativeBridge();
        if (nativeBridge) {
          nativeBridge.setVolumeBoost?.(clamped);
        } else {
          applyWebAudioEffects(clamped, eqPreset, eqBands);
        }
      }
    },
    [applyWebAudioEffects, eqBands, eqPreset, hasBookBoostOverride, updatePreferences]
  );

  const syncDefaultEqToServer = useCallback((nextPreset: EqPresetId, nextBands: EqBands) => {
    try {
      localStorage.setItem('audiobook_eq_preset', nextPreset);
      localStorage.setItem('audiobook_eq_bands', JSON.stringify(nextBands));
    } catch {
      // ignore
    }
    void api.updatePreferences({ eqPreset: nextPreset, eqBands: nextBands }).catch(() => {});
    getNativeBridge()?.updatePreferences(
      JSON.stringify({ eqPreset: nextPreset, eqBands: nextBands })
    );
  }, []);

  const applyActiveEq = useCallback(
    (nextPreset: EqPresetId, nextBands: EqBands) => {
      const nativeBridge = getNativeBridge();
      if (nativeBridge) {
        const effectiveBands = getPresetBands(nextPreset, nextBands);
        const activeBookId = bookRef.current?.id;
        if (activeBookId) {
          lastNativeEqRef.current = {
            bookId: activeBookId,
            eqPreset: nextPreset,
            eqBands: effectiveBands,
          };
        }
        nativeBridge.setAudioEq?.(nextPreset, JSON.stringify(effectiveBands));
      } else {
        applyWebAudioEffects(volumeBoostDb, nextPreset, nextBands);
      }
    },
    [applyWebAudioEffects, volumeBoostDb]
  );
  applyActiveEqRef.current = applyActiveEq;

  const setDefaultEqPreset = useCallback(
    (preset: EqPresetId) => {
      const normalized = normalizeEqPreset(preset);
      const nextBands =
        normalized === 'custom' ? defaultEqBands : getPresetBands(normalized, defaultEqBands);
      setDefaultEqPresetState(normalized);
      if (normalized !== 'custom') {
        setDefaultEqBandsState(nextBands);
      }
      syncDefaultEqToServer(normalized, nextBands);
      if (!hasBookEqOverride) {
        setEqPresetState(normalized);
        setEqBandsState(nextBands);
        applyActiveEq(normalized, nextBands);
      }
    },
    [applyActiveEq, defaultEqBands, hasBookEqOverride, syncDefaultEqToServer]
  );

  const setDefaultEqBand = useCallback(
    (index: number, db: number) => {
      if (index < 0 || index > 4) return;
      const nextBands: EqBands = [...defaultEqBands] as EqBands;
      nextBands[index] = clampEqDb(db);
      setDefaultEqPresetState('custom');
      setDefaultEqBandsState(nextBands);
      syncDefaultEqToServer('custom', nextBands);
      if (!hasBookEqOverride) {
        setEqPresetState('custom');
        setEqBandsState(nextBands);
        applyActiveEq('custom', nextBands);
      }
    },
    [applyActiveEq, defaultEqBands, hasBookEqOverride, syncDefaultEqToServer]
  );

  const resetDefaultEq = useCallback(() => {
    const flat: EqBands = [...DEFAULT_EQ_BANDS];
    setDefaultEqPresetState('off');
    setDefaultEqBandsState(flat);
    syncDefaultEqToServer('off', flat);
    if (!hasBookEqOverride) {
      setEqPresetState('off');
      setEqBandsState(flat);
      applyActiveEq('off', flat);
    }
  }, [applyActiveEq, hasBookEqOverride, syncDefaultEqToServer]);

  const eqDiffersFromDefault = useCallback(
    (preset: EqPresetId, bands: EqBands) => {
      if (preset !== defaultEqPreset) return true;
      const a = getPresetBands(preset, bands);
      const b = getPresetBands(defaultEqPreset, defaultEqBands);
      return a.some((v, idx) => Math.abs(v - (b[idx] ?? 0)) > 0.01);
    },
    [defaultEqBands, defaultEqPreset]
  );
  eqDiffersFromDefaultRef.current = eqDiffersFromDefault;

  const setEqPreset = useCallback(
    (preset: EqPresetId) => {
      const normalized = normalizeEqPreset(preset);
      const nextBands = normalized === 'custom' ? eqBands : getPresetBands(normalized, eqBands);
      setEqPresetState(normalized);
      if (normalized !== 'custom') {
        setEqBandsState(nextBands);
      }
      applyActiveEq(normalized, nextBands);
      const activeBookId = bookRef.current?.id;
      if (activeBookId) {
        setBookPlaybackOverride(activeBookId, { eqPreset: normalized, eqBands: nextBands });
        setHasBookEqOverride(eqDiffersFromDefault(normalized, nextBands));
      } else {
        setDefaultEqPresetState(normalized);
        setDefaultEqBandsState(nextBands);
        syncDefaultEqToServer(normalized, nextBands);
      }
    },
    [applyActiveEq, eqBands, eqDiffersFromDefault, syncDefaultEqToServer]
  );

  const setEqBand = useCallback(
    (index: number, db: number) => {
      if (index < 0 || index > 4) return;
      const nextBands: EqBands = [...eqBands] as EqBands;
      nextBands[index] = clampEqDb(db);
      setEqPresetState('custom');
      setEqBandsState(nextBands);
      applyActiveEq('custom', nextBands);
      const activeBookId = bookRef.current?.id;
      if (activeBookId) {
        setBookPlaybackOverride(activeBookId, { eqPreset: 'custom', eqBands: nextBands });
        setHasBookEqOverride(eqDiffersFromDefault('custom', nextBands));
      } else {
        setDefaultEqPresetState('custom');
        setDefaultEqBandsState(nextBands);
        syncDefaultEqToServer('custom', nextBands);
      }
    },
    [applyActiveEq, eqBands, eqDiffersFromDefault, syncDefaultEqToServer]
  );

  const resetEq = useCallback(() => {
    const flat: EqBands = [...DEFAULT_EQ_BANDS];
    setEqPresetState('off');
    setEqBandsState(flat);
    applyActiveEq('off', flat);
    const activeBookId = bookRef.current?.id;
    if (activeBookId) {
      setBookPlaybackOverride(activeBookId, { eqPreset: 'off', eqBands: flat });
      setHasBookEqOverride(eqDiffersFromDefault('off', flat));
    } else {
      setDefaultEqPresetState('off');
      setDefaultEqBandsState(flat);
      syncDefaultEqToServer('off', flat);
    }
  }, [applyActiveEq, eqDiffersFromDefault, syncDefaultEqToServer]);

  const applyCurrentEqAsDefault = useCallback(() => {
    const nextPreset = eqPreset;
    const nextBands = getPresetBands(eqPreset, eqBands);
    setDefaultEqPresetState(nextPreset);
    setDefaultEqBandsState(nextBands);
    syncDefaultEqToServer(nextPreset, nextBands);
    const activeBookId = bookRef.current?.id;
    if (activeBookId) {
      setBookPlaybackOverride(activeBookId, { eqPreset: null, eqBands: null });
      setHasBookEqOverride(false);
    }
  }, [eqBands, eqPreset, syncDefaultEqToServer]);

  const resetBookEqToDefault = useCallback(() => {
    const nextPreset = defaultEqPreset;
    const nextBands = getPresetBands(defaultEqPreset, defaultEqBands);
    setEqPresetState(nextPreset);
    setEqBandsState(nextBands);
    applyActiveEq(nextPreset, nextBands);
    const activeBookId = bookRef.current?.id;
    if (activeBookId) {
      setBookPlaybackOverride(activeBookId, { eqPreset: null, eqBands: null });
      setHasBookEqOverride(false);
    }
  }, [applyActiveEq, defaultEqBands, defaultEqPreset]);

  // Load per-book, per-client overrides whenever the active book changes;
  // books without saved local audio settings fall back to /settings defaults.
  useEffect(() => {
    const activeBook = book;
    if (!activeBook) {
      setHasBookRateOverride(false);
      setHasBookBoostOverride(false);
      setHasBookAutoNormalizeOverride(false);
      setHasBookDrcOverride(false);
      setHasBookEqOverride(false);
      return;
    }

    const localOverride = getBookPlaybackOverride(activeBook.id);
    const resolvedRate = localOverride.playbackRate;
    const resolvedBoost = localOverride.volumeBoostDb;
    const resolvedAutoNormalize = localOverride.autoNormalizeEnabled;
    const resolvedDrc = localOverride.drcEnabled;
    const resolvedEqPreset = localOverride.eqPreset;
    const resolvedEqBands = localOverride.eqBands;

    const defaultAutoNorm = prefsRef.current.autoNormalizeEnabled;
    const defaultDrc = prefsRef.current.drcEnabled;

    const effectiveRate = resolvedRate ?? defaultPlaybackRate;
    const effectiveBoost = resolvedBoost ?? defaultVolumeBoostDb;
    const effectiveAutoNormalize = resolvedAutoNormalize ?? defaultAutoNorm;
    const effectiveDrc = resolvedDrc ?? defaultDrc;
    const effectiveEqPreset = resolvedEqPreset ?? defaultEqPreset;
    const effectiveEqBands = resolvedEqBands ?? defaultEqBands;

    setPlaybackRateState(effectiveRate);
    setHasBookRateOverride(resolvedRate !== null && resolvedRate !== defaultPlaybackRate);
    setVolumeBoostDbState(effectiveBoost);
    setHasBookBoostOverride(resolvedBoost !== null && resolvedBoost !== defaultVolumeBoostDb);
    setAutoNormalizeEnabledState(effectiveAutoNormalize);
    setHasBookAutoNormalizeOverride(
      resolvedAutoNormalize !== null && resolvedAutoNormalize !== defaultAutoNorm
    );
    setDrcEnabledState(effectiveDrc);
    setHasBookDrcOverride(resolvedDrc !== null && resolvedDrc !== defaultDrc);
    setEqPresetState(effectiveEqPreset);
    setEqBandsState(effectiveEqBands);
    setHasBookEqOverride(
      resolvedEqPreset !== null && eqDiffersFromDefault(effectiveEqPreset, effectiveEqBands)
    );

    const nativeBridge = getNativeBridge();
    if (nativeBridge) {
      lastNativeAudioRef.current = {
        bookId: activeBook.id,
        playbackRate: effectiveRate,
        volumeBoostDb: effectiveBoost,
        autoNormalizeEnabled: effectiveAutoNormalize,
        drcEnabled: effectiveDrc,
      };
      nativeBridge.setPlaybackRate(effectiveRate);
      nativeBridge.setVolumeBoost?.(effectiveBoost);
      syncNativeAudioLeveling(
        effectiveAutoNormalize,
        activeBook.loudness?.integratedLufs ?? null,
        activeBook.loudness?.truePeakDb ?? null
      );
      nativeBridge.setDrcEnabled?.(effectiveDrc);
      const effectiveNativeBands = getPresetBands(effectiveEqPreset, effectiveEqBands);
      lastNativeEqRef.current = {
        bookId: activeBook.id,
        eqPreset: effectiveEqPreset,
        eqBands: effectiveNativeBands,
      };
      nativeBridge.setAudioEq?.(effectiveEqPreset, JSON.stringify(effectiveNativeBands));
    } else {
      if (audioRef.current) {
        audioRef.current.playbackRate = effectiveRate;
      }
      applyWebAudioEffects(
        effectiveBoost,
        effectiveEqPreset,
        effectiveEqBands,
        effectiveAutoNormalize,
        activeBook.loudness,
        false,
        effectiveDrc
      );
    }
  }, [book?.id]);

  const toggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      if (audioRef.current) {
        audioRef.current.volume = next ? 0 : volume;
      }
      return next;
    });
  }, [volume]);

  return {
    autoNormalizeGainDb,
    resumeAudioContextIfCreated,
    setPlaybackRate,
    setDefaultPlaybackRate,
    applyCurrentRateAsDefault,
    resetBookRateToDefault,
    setVolume,
    toggleMute,
    setAutoNormalizeEnabled,
    setDefaultAutoNormalizeEnabled,
    resetBookAutoNormalizeToDefault,
    setDrcEnabled,
    setDefaultDrcEnabled,
    resetBookDrcToDefault,
    setVolumeBoostDb,
    applyCurrentBoostAsDefault,
    resetBookBoostToDefault,
    setDefaultVolumeBoostDb,
    setDefaultEqPreset,
    setDefaultEqBand,
    resetDefaultEq,
    setEqPreset,
    setEqBand,
    resetEq,
    applyCurrentEqAsDefault,
    resetBookEqToDefault,
  };
}
