import { type MutableRefObject, useCallback, useEffect, useRef, useState } from 'react';
import { getNativeBridge, isNativeAndroid } from '../../lib/native-bridge';
import type { PlayerPreferencesPatch } from '../../lib/player-preferences';
import type { SleepTimerMode, TimeUpdateGate } from '../../lib/player-time-gate';
import {
  formatSleepTimerLabel,
  SLEEP_TIMER_MAX_SECONDS,
  SLEEP_TIMER_MIN_SECONDS,
} from '../../lib/sleep-timer';
import {
  computeSleepTimerFadeMultiplier,
  duckAudioElement,
  duckPercentToVolumeRatio,
  getToneDurationMs,
  playTone,
  resolveToneLoudness,
  setAudioFadeMultiplier,
  shouldTriggerSleepWarning,
} from '../../lib/tones';
import {
  clampSleepMinutes,
  type StoredPlayerPreferences,
  sleepTimerModeFromPrefs,
} from './preferences';

interface UseSleepTimerParams {
  initialPrefs: StoredPlayerPreferences;
  prefsRef: MutableRefObject<StoredPlayerPreferences>;
  audioRef: MutableRefObject<HTMLAudioElement | null>;
  volumeRef: MutableRefObject<number>;
  mutedRef: MutableRefObject<boolean>;
  isPlayingRef: MutableRefObject<boolean>;
  timeGateRef: MutableRefObject<TimeUpdateGate | null>;
  sleepWarningFiredKeyRef: MutableRefObject<string | null>;
  sleepTimerExpiredJustNowRef: MutableRefObject<boolean>;
  actionsRef: MutableRefObject<{
    updatePreferences: (patch: PlayerPreferencesPatch) => void;
    emitPlaybackActivity: (
      event:
        | 'play_started'
        | 'play_paused'
        | 'sleep_timer_set'
        | 'sleep_timer_cancelled'
        | 'sleep_timer_expired'
        | 'sleep_timer_shake_reset'
        | 'sleep_timer_warning',
      extra?: { sleepTimerLabel?: string | null; remainingSecBeforeReset?: number | null }
    ) => void;
  }>;
}

export function useSleepTimer({
  initialPrefs,
  prefsRef,
  audioRef,
  volumeRef,
  mutedRef,
  isPlayingRef,
  timeGateRef,
  sleepWarningFiredKeyRef,
  sleepTimerExpiredJustNowRef,
  actionsRef,
}: UseSleepTimerParams) {
  const [sleepTimer, setSleepTimer] = useState<SleepTimerMode>(() =>
    sleepTimerModeFromPrefs(initialPrefs, false)
  );
  const [sleepRemainingSec, setSleepRemainingSec] = useState<number | null>(() =>
    initialPrefs.sleepTimerKind === 'minutes' && initialPrefs.sleepTimerMinutes !== null
      ? initialPrefs.sleepTimerMinutes * 60
      : null
  );

  const sleepTimerRef = useRef<SleepTimerMode>({ kind: 'off' });
  sleepTimerRef.current = sleepTimer;

  const syncSleepTimerFromPrefs = useCallback(
    (nextPrefs: StoredPlayerPreferences) => {
      if (isNativeAndroid()) return;
      const current = sleepTimerRef.current;
      if (nextPrefs.sleepTimerKind === 'off') {
        if (current.kind !== 'off') {
          setSleepTimer({ kind: 'off' });
          timeGateRef.current!.clearPendingSleepRemaining();
          setSleepRemainingSec(null);
        }
        return;
      }
      if (nextPrefs.sleepTimerKind === 'end_of_chapter') {
        if (current.kind !== 'end_of_chapter') {
          setSleepTimer({ kind: 'end_of_chapter' });
          timeGateRef.current!.clearPendingSleepRemaining();
          setSleepRemainingSec(null);
        }
        return;
      }
      if (nextPrefs.sleepTimerMinutes !== null) {
        const targetDurationSec = nextPrefs.sleepTimerMinutes * 60;
        const currentlyPlaying = Boolean(audioRef.current && !audioRef.current.paused);
        if (current.kind !== 'minutes' || current.durationSec !== targetDurationSec) {
          setSleepTimer({
            kind: 'minutes',
            durationSec: targetDurationSec,
            endsAtMs: currentlyPlaying ? Date.now() + targetDurationSec * 1000 : null,
          });
          timeGateRef.current!.clearPendingSleepRemaining();
          setSleepRemainingSec(targetDurationSec);
        }
      }
    },
    [audioRef, timeGateRef]
  );

  const setSleepDurationSec = useCallback(
    (seconds: number | null) => {
      sleepWarningFiredKeyRef.current = null;
      const clampedSec =
        seconds === null || !Number.isFinite(seconds) || seconds < SLEEP_TIMER_MIN_SECONDS
          ? null
          : Math.min(SLEEP_TIMER_MAX_SECONDS, Math.round(seconds));
      const nativeBridge = getNativeBridge();
      if (clampedSec === null) {
        actionsRef.current.updatePreferences({ sleepTimerKind: 'off', sleepTimerMinutes: null });
        if (nativeBridge) {
          if (typeof nativeBridge.setSleepSeconds === 'function') {
            nativeBridge.setSleepSeconds(0);
          } else {
            nativeBridge.setSleepMinutes(0);
          }
          return;
        }
        setSleepTimer({ kind: 'off' });
        timeGateRef.current!.clearPendingSleepRemaining();
        setSleepRemainingSec(null);
        actionsRef.current.emitPlaybackActivity('sleep_timer_cancelled');
        return;
      }

      const prefMinutes = clampSleepMinutes(Math.max(1, Math.round(clampedSec / 60)));
      actionsRef.current.updatePreferences({
        sleepTimerKind: 'minutes',
        sleepTimerMinutes: prefMinutes,
      });
      if (nativeBridge) {
        if (typeof nativeBridge.setSleepSeconds === 'function') {
          nativeBridge.setSleepSeconds(clampedSec);
        } else {
          nativeBridge.setSleepMinutes(prefMinutes ?? 1);
        }
        return;
      }
      const currentlyPlaying = Boolean(audioRef.current && !audioRef.current.paused);
      setSleepTimer({
        kind: 'minutes',
        durationSec: clampedSec,
        endsAtMs: currentlyPlaying ? Date.now() + clampedSec * 1000 : null,
      });
      timeGateRef.current!.clearPendingSleepRemaining();
      setSleepRemainingSec(clampedSec);
      actionsRef.current.emitPlaybackActivity('sleep_timer_set', {
        sleepTimerLabel: formatSleepTimerLabel(clampedSec),
      });
    },
    [actionsRef, audioRef, sleepWarningFiredKeyRef, timeGateRef]
  );

  const setSleepMinutes = useCallback(
    (minutes: number | null) => {
      const clamped = clampSleepMinutes(minutes);
      setSleepDurationSec(clamped === null ? null : clamped * 60);
    },
    [setSleepDurationSec]
  );

  const setSleepEndOfChapter = useCallback(() => {
    sleepWarningFiredKeyRef.current = null;
    actionsRef.current.updatePreferences({
      sleepTimerKind: 'end_of_chapter',
      sleepTimerMinutes: null,
    });
    const nativeBridge = getNativeBridge();
    if (nativeBridge) {
      nativeBridge.setSleepEndOfChapter();
      return;
    }
    setSleepTimer({ kind: 'end_of_chapter' });
    timeGateRef.current!.clearPendingSleepRemaining();
    setSleepRemainingSec(null);
    actionsRef.current.emitPlaybackActivity('sleep_timer_set', {
      sleepTimerLabel: 'End of chapter',
    });
  }, [actionsRef, sleepWarningFiredKeyRef, timeGateRef]);

  // Sleep timer countdown ticker (resets on pause, restarts when playing again)
  useEffect(() => {
    if (isNativeAndroid()) return;
    const getBaseVolume = () => (mutedRef.current ? 0 : volumeRef.current);
    if (sleepTimer.kind !== 'minutes') {
      timeGateRef.current!.clearPendingSleepRemaining();
      setSleepRemainingSec(null);
      if (sleepTimer.kind === 'off') {
        setAudioFadeMultiplier(audioRef.current, 1, getBaseVolume());
      }
      return;
    }
    if (sleepTimer.endsAtMs === null) {
      timeGateRef.current!.clearPendingSleepRemaining();
      setSleepRemainingSec(sleepTimer.durationSec);
      setAudioFadeMultiplier(audioRef.current, 1, getBaseVolume());
      return;
    }
    const endsAtMs = sleepTimer.endsAtMs;
    const durationSec = sleepTimer.durationSec;
    const sessionKey = `minutes:${endsAtMs}`;
    const tick = () => {
      const exactRemSec = Math.max(0, (endsAtMs - Date.now()) / 1000);
      const rem = Math.max(0, Math.ceil(exactRemSec));
      timeGateRef.current!.pushSleepRemaining(rem);
      const currentPrefs = prefsRef.current;
      const fadeMult = computeSleepTimerFadeMultiplier({
        enabled: currentPrefs.sleepTimerFadeOutEnabled,
        isPlaying: isPlayingRef.current,
        remainingSec: exactRemSec,
        fadeDurationSec: currentPrefs.sleepTimerFadeOutSec,
      });
      setAudioFadeMultiplier(audioRef.current, fadeMult, getBaseVolume());
      if (
        rem > currentPrefs.sleepTimerWarningLeadSec &&
        sleepWarningFiredKeyRef.current === sessionKey
      ) {
        sleepWarningFiredKeyRef.current = null;
      }
      if (
        shouldTriggerSleepWarning({
          enabled: currentPrefs.sleepTimerWarningToneEnabled,
          isPlaying: isPlayingRef.current,
          remainingSec: rem,
          leadSec: currentPrefs.sleepTimerWarningLeadSec,
          sessionKey,
          lastFiredKey: sleepWarningFiredKeyRef.current,
        })
      ) {
        sleepWarningFiredKeyRef.current = sessionKey;
        const loudness = resolveToneLoudness(currentPrefs.sleepTimerWarningToneLoudness);
        const duckPercent = currentPrefs.sleepTimerWarningToneDuckPercent;
        if (loudness > 0 && duckPercent > 0) {
          duckAudioElement(
            audioRef.current,
            getToneDurationMs('sleep_timer_warning', currentPrefs.sleepTimerWarningTonePreset),
            { duckRatio: duckPercentToVolumeRatio(duckPercent) }
          );
        }
        playTone(
          'sleep_timer_warning',
          currentPrefs.sleepTimerWarningTonePreset,
          loudness,
          duckPercent
        );
        actionsRef.current.emitPlaybackActivity('sleep_timer_warning');
      }
      if (rem <= 0) {
        sleepWarningFiredKeyRef.current = null;
        sleepTimerExpiredJustNowRef.current = true;
        actionsRef.current.emitPlaybackActivity('sleep_timer_expired');
        audioRef.current?.pause();
        setAudioFadeMultiplier(audioRef.current, 1, getBaseVolume());
        setSleepTimer({
          kind: 'minutes',
          durationSec,
          endsAtMs: null,
        });
      }
    };
    tick();
    const id = window.setInterval(tick, 500);
    return () => {
      window.clearInterval(id);
      setAudioFadeMultiplier(audioRef.current, 1, getBaseVolume());
    };
  }, [
    actionsRef,
    audioRef,
    isPlayingRef,
    mutedRef,
    prefsRef,
    sleepTimer,
    sleepTimerExpiredJustNowRef,
    sleepWarningFiredKeyRef,
    timeGateRef,
    volumeRef,
  ]);

  return {
    sleepTimer,
    setSleepTimer,
    sleepRemainingSec,
    setSleepRemainingSec,
    sleepTimerRef,
    syncSleepTimerFromPrefs,
    setSleepMinutes,
    setSleepDurationSec,
    setSleepEndOfChapter,
  };
}
