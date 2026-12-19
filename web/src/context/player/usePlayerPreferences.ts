import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { api } from '../../lib/api';
import {
  DEFAULT_EQ_BANDS,
  type EqBands,
  type EqPresetId,
  getPresetBands,
  normalizeEqBands,
  normalizeEqPreset,
} from '../../lib/audio-eq';
import { type CoverAmbientPalette, extractCoverPaletteFromUrl } from '../../lib/cover-palette';
import {
  normalizeCustomSearchLinks,
  normalizeSearchLinksLayout,
  writeStoredCustomSearchLinks,
  writeStoredSearchLinksLayout,
} from '../../lib/external-links';
import { getNativeBridge, isNativeAndroid } from '../../lib/native-bridge';
import type { PlayerPreferencesPatch } from '../../lib/player-preferences';
import { clampSmartRewindMaxSec } from '../../lib/smart-rewind';
import {
  BORDER_PRESET_STRENGTH,
  normalizeThemeStyle,
  SHADOW_PRESET_STRENGTH,
} from '../../lib/theme-style';
import {
  applyVisualTheme,
  normalizeFavoriteVisualThemes,
  normalizeSavedCustomVisualThemes,
  normalizeVisualTheme,
  readStoredFavoriteVisualThemes,
  resolveCircadianThemeId,
  writeStoredFavoriteVisualThemes,
} from '../../lib/themes';
import {
  clampOptionalToneLoudness,
  clampShakeWindowSec,
  clampToneDuckPercent,
  clampWarningLeadSec,
  normalizeSingleTonePreset,
  normalizeTonePreset,
} from '../../lib/tones';
import { clampVolumeBoostDb } from '../../lib/volume-boost';
import type { PlayerPreferences } from '../../types/api';
import {
  type AppearanceSyncMode,
  clampLongSkipSeconds,
  clampPageTransitionMs,
  clampSkipSeconds,
  clampSleepMinutes,
  clampSleepTimerFadeOutSec,
  normalizePreferences,
  normalizeShakeIntensity,
  normalizeSleepTimerKind,
  RATE_STORAGE_KEY,
  readStoredAppearanceSyncMode,
  readStoredPreferences,
  resolveServerPreferencesForClient,
  type StoredPlayerPreferences,
  toNativeBridgePreferencesPayload,
  toNetworkPreferencesPatch,
  VOLUME_BOOST_STORAGE_KEY,
  writeStoredAppearanceSyncMode,
  writeStoredPreferences,
} from './preferences';

const FAVORITE_THEMES_MIGRATED_KEY = 'audiobook_favorite_themes_migrated';

export interface UsePlayerPreferencesParams {
  audioRef: MutableRefObject<HTMLAudioElement | null>;
  sleepWarningFiredKeyRef: MutableRefObject<string | null>;
  hasBookRateOverrideRef: MutableRefObject<boolean>;
  hasBookBoostOverrideRef: MutableRefObject<boolean>;
  hasBookEqOverrideRef: MutableRefObject<boolean>;
  applyActiveEqRef: MutableRefObject<(preset: EqPresetId, bands: EqBands) => void>;
  setDefaultPlaybackRateState: Dispatch<SetStateAction<number>>;
  setPlaybackRateState: Dispatch<SetStateAction<number>>;
  setDefaultVolumeBoostDbState: Dispatch<SetStateAction<number>>;
  setVolumeBoostDbState: Dispatch<SetStateAction<number>>;
  setDefaultEqPresetState: Dispatch<SetStateAction<EqPresetId>>;
  setDefaultEqBandsState: Dispatch<SetStateAction<EqBands>>;
  setEqPresetState: Dispatch<SetStateAction<EqPresetId>>;
  setEqBandsState: Dispatch<SetStateAction<EqBands>>;
  activeCoverUrl?: string | null;
  activeCoverPalette?: CoverAmbientPalette | null;
}

export function usePlayerPreferences({
  audioRef,
  sleepWarningFiredKeyRef,
  hasBookRateOverrideRef,
  hasBookBoostOverrideRef,
  hasBookEqOverrideRef,
  applyActiveEqRef,
  setDefaultPlaybackRateState,
  setPlaybackRateState,
  setDefaultVolumeBoostDbState,
  setVolumeBoostDbState,
  setDefaultEqPresetState,
  setDefaultEqBandsState,
  setEqPresetState,
  setEqBandsState,
  activeCoverUrl = null,
  activeCoverPalette = null,
}: UsePlayerPreferencesParams) {
  const [prefs, setPrefsState] = useState<StoredPlayerPreferences>(() => readStoredPreferences());
  const [appearanceSyncMode, setAppearanceSyncModeState] = useState<AppearanceSyncMode>(() => {
    const initial = readStoredAppearanceSyncMode();
    writeStoredAppearanceSyncMode(initial);
    return initial;
  });
  const [remotePreferencesSnapshot, setRemotePreferencesSnapshot] =
    useState<PlayerPreferences | null>(null);
  const prefsRef = useRef(prefs);
  const prefsVersionRef = useRef(0);
  const appearanceSyncModeRef = useRef(appearanceSyncMode);
  prefsRef.current = prefs;
  appearanceSyncModeRef.current = appearanceSyncMode;

  const hydrateDefaultEqFromServerPrefs = useCallback(
    (serverPrefs: {
      eqPreset?: string | null;
      eqBands?: unknown;
      defaultPlaybackRate?: number | null;
      defaultVolumeBoostDb?: number | null;
    }) => {
      if (
        typeof serverPrefs.defaultPlaybackRate === 'number' &&
        Number.isFinite(serverPrefs.defaultPlaybackRate)
      ) {
        const clampedRate = Math.max(0.5, Math.min(3, serverPrefs.defaultPlaybackRate));
        const snappedRate = Math.round(clampedRate * 40) / 40;
        setDefaultPlaybackRateState(snappedRate);
        try {
          localStorage.setItem(RATE_STORAGE_KEY, String(snappedRate));
        } catch {
          // ignore
        }
        if (!hasBookRateOverrideRef.current) {
          setPlaybackRateState(snappedRate);
          const nativeBridge = getNativeBridge();
          if (nativeBridge) {
            nativeBridge.setPlaybackRate(snappedRate);
          } else if (audioRef.current) {
            audioRef.current.playbackRate = snappedRate;
          }
        }
      }
      if (
        typeof serverPrefs.defaultVolumeBoostDb === 'number' &&
        Number.isFinite(serverPrefs.defaultVolumeBoostDb)
      ) {
        const clampedBoost = clampVolumeBoostDb(serverPrefs.defaultVolumeBoostDb);
        setDefaultVolumeBoostDbState(clampedBoost);
        try {
          localStorage.setItem(VOLUME_BOOST_STORAGE_KEY, String(clampedBoost));
        } catch {
          // ignore
        }
        if (!hasBookBoostOverrideRef.current) {
          setVolumeBoostDbState(clampedBoost);
          const nativeBridge = getNativeBridge();
          if (nativeBridge) {
            nativeBridge.setVolumeBoost?.(clampedBoost);
          }
        }
      }
      if (typeof serverPrefs.eqPreset !== 'string') return;
      const nextPreset = normalizeEqPreset(serverPrefs.eqPreset);
      const rawBands = Array.isArray(serverPrefs.eqBands)
        ? normalizeEqBands(serverPrefs.eqBands)
        : getPresetBands(nextPreset, [...DEFAULT_EQ_BANDS]);
      const nextBands = nextPreset === 'custom' ? rawBands : getPresetBands(nextPreset, rawBands);
      setDefaultEqPresetState(nextPreset);
      setDefaultEqBandsState(nextBands);
      try {
        localStorage.setItem('audiobook_eq_preset', nextPreset);
        localStorage.setItem('audiobook_eq_bands', JSON.stringify(nextBands));
      } catch {
        // ignore
      }
      getNativeBridge()?.updatePreferences(
        JSON.stringify({ eqPreset: nextPreset, eqBands: nextBands })
      );
      if (!hasBookEqOverrideRef.current) {
        setEqPresetState(nextPreset);
        setEqBandsState(nextBands);
        applyActiveEqRef.current(nextPreset, nextBands);
      }
    },
    [
      applyActiveEqRef,
      audioRef,
      hasBookBoostOverrideRef,
      hasBookEqOverrideRef,
      hasBookRateOverrideRef,
      setDefaultEqBandsState,
      setDefaultEqPresetState,
      setDefaultPlaybackRateState,
      setDefaultVolumeBoostDbState,
      setEqBandsState,
      setEqPresetState,
      setPlaybackRateState,
      setVolumeBoostDbState,
    ]
  );

  // Hydrate per-user player preferences from server on mount (deferred slightly so library books load first)
  useEffect(() => {
    let active = true;
    const versionAtStart = prefsVersionRef.current;
    const timer = window.setTimeout(() => {
      if (!active) return;
      api
        .getPreferences()
        .then((serverPrefs) => {
          if (!active || prefsVersionRef.current !== versionAtStart) return;
          setRemotePreferencesSnapshot(serverPrefs);
          let alreadyMigrated = false;
          try {
            alreadyMigrated = localStorage.getItem(FAVORITE_THEMES_MIGRATED_KEY) === '1';
          } catch {
            alreadyMigrated = true;
          }
          const legacyFavorites = alreadyMigrated ? [] : readStoredFavoriteVisualThemes();
          const shouldMigrateLegacyFavorites =
            !alreadyMigrated &&
            legacyFavorites.length > 0 &&
            Array.isArray(serverPrefs.favoriteThemes) &&
            serverPrefs.favoriteThemes.length === 0;
          const effectiveServerPrefs = shouldMigrateLegacyFavorites
            ? { ...serverPrefs, favoriteThemes: legacyFavorites }
            : serverPrefs;
          const normalized = resolveServerPreferencesForClient(
            effectiveServerPrefs,
            prefsRef.current,
            isNativeAndroid(),
            appearanceSyncModeRef.current
          );
          prefsRef.current = normalized;
          setPrefsState(normalized);
          writeStoredPreferences(normalized);
          getNativeBridge()?.updatePreferences(
            JSON.stringify(toNativeBridgePreferencesPayload(normalized))
          );
          hydrateDefaultEqFromServerPrefs(serverPrefs);
          try {
            localStorage.setItem(FAVORITE_THEMES_MIGRATED_KEY, '1');
          } catch {
            // ignore storage errors
          }
          if (shouldMigrateLegacyFavorites) {
            void api.updatePreferences({ favoriteThemes: legacyFavorites }).catch(() => {
              // Keep local favorites cached if offline
            });
          }
        })
        .catch(() => {
          // Keep cached localStorage preferences if offline or transient error
        });
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [hydrateDefaultEqFromServerPrefs]);

  const updatePreferences = useCallback(
    (patch: PlayerPreferencesPatch) => {
      const sanitizedPatch: PlayerPreferencesPatch = {};
      if (patch.useChapterTrack !== undefined) {
        sanitizedPatch.useChapterTrack = Boolean(patch.useChapterTrack);
      }
      if (patch.showChapterSkipButtons !== undefined) {
        sanitizedPatch.showChapterSkipButtons = Boolean(patch.showChapterSkipButtons);
      }
      if (patch.rewindSec !== undefined) {
        sanitizedPatch.rewindSec = clampSkipSeconds(patch.rewindSec, prefsRef.current.rewindSec);
      }
      if (patch.forwardSec !== undefined) {
        sanitizedPatch.forwardSec = clampSkipSeconds(patch.forwardSec, prefsRef.current.forwardSec);
      }
      if (patch.longRewindSec !== undefined) {
        sanitizedPatch.longRewindSec = clampLongSkipSeconds(
          patch.longRewindSec,
          prefsRef.current.longRewindSec
        );
      }
      if (patch.longForwardSec !== undefined) {
        sanitizedPatch.longForwardSec = clampLongSkipSeconds(
          patch.longForwardSec,
          prefsRef.current.longForwardSec
        );
      }
      if (patch.smartRewindEnabled !== undefined) {
        sanitizedPatch.smartRewindEnabled = Boolean(patch.smartRewindEnabled);
      }
      if (patch.defaultPlaybackRate !== undefined) {
        const rate = Number(patch.defaultPlaybackRate);
        if (Number.isFinite(rate)) {
          sanitizedPatch.defaultPlaybackRate = Math.max(
            0.5,
            Math.min(3, Math.round(rate * 40) / 40)
          );
        }
      }
      if (patch.defaultVolumeBoostDb !== undefined) {
        sanitizedPatch.defaultVolumeBoostDb = clampVolumeBoostDb(patch.defaultVolumeBoostDb);
      }
      if (patch.autoNormalizeEnabled !== undefined) {
        sanitizedPatch.autoNormalizeEnabled = Boolean(patch.autoNormalizeEnabled);
      }
      if (patch.drcEnabled !== undefined) {
        sanitizedPatch.drcEnabled = Boolean(patch.drcEnabled);
      }
      if (patch.smartRewindMaxSec !== undefined) {
        sanitizedPatch.smartRewindMaxSec = clampSmartRewindMaxSec(
          patch.smartRewindMaxSec,
          prefsRef.current.smartRewindMaxSec
        );
      }
      if (patch.sleepTimerKind !== undefined) {
        sanitizedPatch.sleepTimerKind = normalizeSleepTimerKind(patch.sleepTimerKind);
        if (sanitizedPatch.sleepTimerKind !== 'minutes') {
          sanitizedPatch.sleepTimerMinutes = null;
        }
      }
      if (patch.sleepTimerMinutes !== undefined) {
        sanitizedPatch.sleepTimerMinutes = clampSleepMinutes(patch.sleepTimerMinutes);
      }
      if (patch.shakeToResetSleepTimer !== undefined) {
        sanitizedPatch.shakeToResetSleepTimer = Boolean(patch.shakeToResetSleepTimer);
      }
      if (patch.shakeToResetIntensity !== undefined) {
        sanitizedPatch.shakeToResetIntensity = normalizeShakeIntensity(patch.shakeToResetIntensity);
      }
      if (patch.shakeToResetWindowSec !== undefined) {
        sanitizedPatch.shakeToResetWindowSec = clampShakeWindowSec(
          patch.shakeToResetWindowSec,
          prefsRef.current.shakeToResetWindowSec
        );
      }
      if (patch.sleepTimerResetToneEnabled !== undefined) {
        sanitizedPatch.sleepTimerResetToneEnabled = Boolean(patch.sleepTimerResetToneEnabled);
      }
      if (patch.sleepTimerResetTonePreset !== undefined) {
        sanitizedPatch.sleepTimerResetTonePreset = normalizeTonePreset(
          patch.sleepTimerResetTonePreset
        );
      }
      if (patch.sleepTimerResetToneLoudness !== undefined) {
        sanitizedPatch.sleepTimerResetToneLoudness = clampOptionalToneLoudness(
          patch.sleepTimerResetToneLoudness
        );
      }
      if (patch.sleepTimerResetToneDuckPercent !== undefined) {
        sanitizedPatch.sleepTimerResetToneDuckPercent = clampToneDuckPercent(
          patch.sleepTimerResetToneDuckPercent,
          prefsRef.current.sleepTimerResetToneDuckPercent
        );
      }
      if (patch.sleepTimerWarningToneEnabled !== undefined) {
        sanitizedPatch.sleepTimerWarningToneEnabled = Boolean(patch.sleepTimerWarningToneEnabled);
        sleepWarningFiredKeyRef.current = null;
      }
      if (patch.sleepTimerWarningLeadSec !== undefined) {
        sanitizedPatch.sleepTimerWarningLeadSec = clampWarningLeadSec(
          patch.sleepTimerWarningLeadSec,
          prefsRef.current.sleepTimerWarningLeadSec
        );
        sleepWarningFiredKeyRef.current = null;
      }
      if (patch.sleepTimerWarningTonePreset !== undefined) {
        sanitizedPatch.sleepTimerWarningTonePreset = normalizeTonePreset(
          patch.sleepTimerWarningTonePreset
        );
      }
      if (patch.sleepTimerWarningToneLoudness !== undefined) {
        sanitizedPatch.sleepTimerWarningToneLoudness = clampOptionalToneLoudness(
          patch.sleepTimerWarningToneLoudness
        );
      }
      if (patch.sleepTimerWarningToneDuckPercent !== undefined) {
        sanitizedPatch.sleepTimerWarningToneDuckPercent = clampToneDuckPercent(
          patch.sleepTimerWarningToneDuckPercent,
          prefsRef.current.sleepTimerWarningToneDuckPercent
        );
      }
      if (patch.sleepTimerFadeOutEnabled !== undefined) {
        sanitizedPatch.sleepTimerFadeOutEnabled = Boolean(patch.sleepTimerFadeOutEnabled);
      }
      if (patch.sleepTimerFadeOutSec !== undefined) {
        sanitizedPatch.sleepTimerFadeOutSec = clampSleepTimerFadeOutSec(
          patch.sleepTimerFadeOutSec,
          prefsRef.current.sleepTimerFadeOutSec
        );
      }
      if (patch.headsetRewindToneEnabled !== undefined) {
        sanitizedPatch.headsetRewindToneEnabled = Boolean(patch.headsetRewindToneEnabled);
      }
      if (patch.headsetRewindTonePreset !== undefined) {
        sanitizedPatch.headsetRewindTonePreset = normalizeSingleTonePreset(
          patch.headsetRewindTonePreset
        );
      }
      if (patch.headsetRewindToneLoudness !== undefined) {
        sanitizedPatch.headsetRewindToneLoudness = clampOptionalToneLoudness(
          patch.headsetRewindToneLoudness
        );
      }
      if (patch.headsetRewindToneDuckPercent !== undefined) {
        sanitizedPatch.headsetRewindToneDuckPercent = clampToneDuckPercent(
          patch.headsetRewindToneDuckPercent,
          prefsRef.current.headsetRewindToneDuckPercent
        );
      }
      if (patch.pageTransitionMs !== undefined) {
        sanitizedPatch.pageTransitionMs = clampPageTransitionMs(
          patch.pageTransitionMs,
          prefsRef.current.pageTransitionMs
        );
      }
      if (patch.theme !== undefined) {
        sanitizedPatch.theme = normalizeVisualTheme(patch.theme, prefsRef.current.theme);
      }
      if (patch.customThemes !== undefined) {
        sanitizedPatch.customThemes = normalizeSavedCustomVisualThemes(patch.customThemes);
      }
      if (patch.favoriteThemes !== undefined) {
        sanitizedPatch.favoriteThemes = normalizeFavoriteVisualThemes(patch.favoriteThemes);
      }
      if (patch.themeStyle !== undefined) {
        sanitizedPatch.themeStyle = normalizeThemeStyle({
          ...prefsRef.current.themeStyle,
          ...patch.themeStyle,
          ...(patch.themeStyle.borders !== undefined &&
          patch.themeStyle.borderStrength === undefined
            ? { borderStrength: BORDER_PRESET_STRENGTH[patch.themeStyle.borders] }
            : {}),
          ...(patch.themeStyle.shadows !== undefined &&
          patch.themeStyle.shadowStrength === undefined
            ? { shadowStrength: SHADOW_PRESET_STRENGTH[patch.themeStyle.shadows] }
            : {}),
        });
      }
      if (patch.customSearchLinks !== undefined) {
        sanitizedPatch.customSearchLinks = normalizeCustomSearchLinks(patch.customSearchLinks);
      }
      if (patch.searchLinksLayout !== undefined) {
        sanitizedPatch.searchLinksLayout =
          patch.searchLinksLayout === null
            ? null
            : normalizeSearchLinksLayout(patch.searchLinksLayout);
      }
      if (patch.searchAllLibraries !== undefined) {
        sanitizedPatch.searchAllLibraries = Boolean(patch.searchAllLibraries);
      }
      if (patch.homeLayout !== undefined) {
        sanitizedPatch.homeLayout = patch.homeLayout;
      }
      if (Object.keys(sanitizedPatch).length === 0) return;

      const next = normalizePreferences({
        ...prefsRef.current,
        ...sanitizedPatch,
      });
      const nextVersion = ++prefsVersionRef.current;
      prefsRef.current = next;
      setPrefsState(next);
      writeStoredPreferences(next);
      const networkPatch = toNetworkPreferencesPatch(
        sanitizedPatch,
        isNativeAndroid(),
        appearanceSyncModeRef.current
      );
      if (Object.keys(networkPatch).length === 0) return;
      getNativeBridge()?.updatePreferences(JSON.stringify(toNativeBridgePreferencesPayload(next)));

      void api
        .updatePreferences(networkPatch)
        .then((saved) => {
          setRemotePreferencesSnapshot(saved);
          if (prefsVersionRef.current !== nextVersion) return;
          const normalized = resolveServerPreferencesForClient(
            saved,
            prefsRef.current,
            isNativeAndroid(),
            appearanceSyncModeRef.current
          );
          prefsRef.current = normalized;
          setPrefsState(normalized);
          writeStoredPreferences(normalized);
        })
        .catch(() => {
          // Optimistic value remains stored locally even if offline
        });
    },
    [sleepWarningFiredKeyRef]
  );

  const [circadianTick, setCircadianTick] = useState(0);
  const [asyncChameleonPalette, setAsyncChameleonPalette] = useState<{
    src: string;
    palette: CoverAmbientPalette;
  } | null>(null);
  const chameleonPalette =
    prefs.themeStyle.chameleonMode === 'off' || !activeCoverUrl
      ? null
      : (activeCoverPalette ??
        (asyncChameleonPalette?.src === activeCoverUrl ? asyncChameleonPalette.palette : null));

  useEffect(() => {
    if (!prefs.themeStyle.circadianEnabled) return;
    const interval = window.setInterval(() => {
      setCircadianTick((t) => t + 1);
    }, 60_000);
    return () => window.clearInterval(interval);
  }, [prefs.themeStyle.circadianEnabled]);

  useEffect(() => {
    if (prefs.themeStyle.chameleonMode === 'off' || !activeCoverUrl || activeCoverPalette) {
      return;
    }
    let cancelled = false;
    extractCoverPaletteFromUrl(activeCoverUrl)
      .then((palette) => {
        if (!cancelled) {
          setAsyncChameleonPalette({ src: activeCoverUrl, palette });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setAsyncChameleonPalette(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [prefs.themeStyle.chameleonMode, activeCoverUrl, activeCoverPalette]);

  useLayoutEffect(() => {
    const effectiveThemeId = resolveCircadianThemeId(prefs.theme, prefs.themeStyle);
    applyVisualTheme(
      effectiveThemeId,
      undefined,
      undefined,
      prefs.customThemes,
      prefs.themeStyle,
      chameleonPalette
    );
  }, [prefs.theme, prefs.customThemes, prefs.themeStyle, circadianTick, chameleonPalette]);

  useEffect(() => {
    writeStoredCustomSearchLinks(prefs.customSearchLinks);
  }, [prefs.customSearchLinks]);

  useEffect(() => {
    writeStoredSearchLinksLayout(prefs.searchLinksLayout);
  }, [prefs.searchLinksLayout]);

  useEffect(() => {
    writeStoredFavoriteVisualThemes(prefs.favoriteThemes);
  }, [prefs.favoriteThemes]);

  const setUseChapterTrack = useCallback(
    (enabled: boolean) => {
      updatePreferences({ useChapterTrack: enabled });
    },
    [updatePreferences]
  );

  const setRewindSec = useCallback(
    (seconds: number) => {
      updatePreferences({ rewindSec: seconds });
    },
    [updatePreferences]
  );

  const setForwardSec = useCallback(
    (seconds: number) => {
      updatePreferences({ forwardSec: seconds });
    },
    [updatePreferences]
  );

  const applyRemotePreferences = useCallback(
    (remote: PlayerPreferences) => {
      setRemotePreferencesSnapshot(remote);
      const normalized = resolveServerPreferencesForClient(
        remote,
        prefsRef.current,
        isNativeAndroid(),
        appearanceSyncModeRef.current
      );
      prefsVersionRef.current += 1;
      prefsRef.current = normalized;
      setPrefsState(normalized);
      writeStoredPreferences(normalized);
      getNativeBridge()?.updatePreferences(
        JSON.stringify(toNativeBridgePreferencesPayload(normalized))
      );
      hydrateDefaultEqFromServerPrefs(remote);
    },
    [hydrateDefaultEqFromServerPrefs]
  );

  const setAppearanceSyncMode = useCallback(
    (mode: AppearanceSyncMode, strategy?: 'pull' | 'push') => {
      appearanceSyncModeRef.current = mode;
      setAppearanceSyncModeState(mode);
      writeStoredAppearanceSyncMode(mode);

      if (mode === 'local') return;

      const isAndroid = isNativeAndroid();
      if (strategy === 'push') {
        const nextVersion = ++prefsVersionRef.current;
        const networkPatch = toNetworkPreferencesPatch(
          {
            theme: prefsRef.current.theme,
            themeStyle: prefsRef.current.themeStyle,
          },
          isAndroid,
          mode
        );
        if (Object.keys(networkPatch).length === 0) return;
        void api
          .updatePreferences(networkPatch)
          .then((saved) => {
            setRemotePreferencesSnapshot(saved);
            if (prefsVersionRef.current !== nextVersion) return;
            const normalized = resolveServerPreferencesForClient(
              saved,
              prefsRef.current,
              isAndroid,
              mode
            );
            prefsRef.current = normalized;
            setPrefsState(normalized);
            writeStoredPreferences(normalized);
          })
          .catch(() => {
            // Keep local appearance cached if offline
          });
        return;
      }

      // Pull remote appearance for the selected mode
      const versionAtStart = prefsVersionRef.current;
      void api
        .getPreferences()
        .then((serverPrefs) => {
          setRemotePreferencesSnapshot(serverPrefs);
          if (prefsVersionRef.current !== versionAtStart) return;
          if (appearanceSyncModeRef.current !== mode) return;
          const normalized = resolveServerPreferencesForClient(
            serverPrefs,
            prefsRef.current,
            isAndroid,
            mode
          );
          prefsRef.current = normalized;
          setPrefsState(normalized);
          writeStoredPreferences(normalized);
          getNativeBridge()?.updatePreferences(
            JSON.stringify(toNativeBridgePreferencesPayload(normalized))
          );
        })
        .catch(() => {
          // Keep local appearance cached if offline
        });
    },
    []
  );

  return {
    prefs,
    setPrefsState,
    prefsRef,
    prefsVersionRef,
    appearanceSyncMode,
    appearanceSyncModeRef,
    remotePreferencesSnapshot,
    setRemotePreferencesSnapshot,
    setAppearanceSyncMode,
    hydrateDefaultEqFromServerPrefs,
    updatePreferences,
    setUseChapterTrack,
    setRewindSec,
    setForwardSec,
    applyRemotePreferences,
  };
}
