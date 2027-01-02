import { useRef } from 'react';
import type { PlaybackActivityPauseReason } from '../../lib/api/activity';
import type { EqBands, EqPresetId } from '../../lib/audio-eq';
import { type BookTimeline, buildBookTimeline } from '../../lib/chapters';
import { readPlayerClosed } from '../../lib/player-closed';
import type { ActiveListeningSession, PlayerPreferencesPatch } from '../../lib/player-preferences';
import { type CachedPlayerStandby, readCachedPlayerStandby } from '../../lib/player-standby-cache';
import { WebStreamRecoveryManager } from '../../lib/stream-recovery';
import type { BookDetail, PlaybackPositionHistoryReason, Progress } from '../../types/api';
import type { StoredPlayerPreferences } from './preferences';

export function usePlayerRefs() {
  const ownerTokenRef = useRef<symbol | null>(null);
  if (!ownerTokenRef.current) {
    ownerTokenRef.current = Symbol('PlayerProvider');
  }
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUnlockedRef = useRef(false);
  if (!audioRef.current && typeof Audio !== 'undefined') {
    const el = new Audio();
    el.preload = 'metadata';
    audioRef.current = el;
  }

  const initialUserClosedRef = useRef<boolean | null>(null);
  if (initialUserClosedRef.current === null) {
    initialUserClosedRef.current = readPlayerClosed();
  }
  const initialStandbyRef = useRef<CachedPlayerStandby | null | undefined>(undefined);
  if (initialStandbyRef.current === undefined) {
    initialStandbyRef.current = initialUserClosedRef.current ? null : readCachedPlayerStandby();
  }
  const initialStandby = initialStandbyRef.current;

  const hasBookRateOverrideRef = useRef(false);
  const hasBookBoostOverrideRef = useRef(false);
  const hasBookEqOverrideRef = useRef(false);
  const hasBookAutoNormalizeOverrideRef = useRef(false);
  const autoNormalizeEnabledRef = useRef(false);
  const hasBookDrcOverrideRef = useRef(false);
  const drcEnabledRef = useRef(false);

  const applyActiveEqRef = useRef<(preset: EqPresetId, bands: EqBands) => void>(() => {});
  const eqDiffersFromDefaultRef = useRef<(preset: EqPresetId, bands: EqBands) => boolean>(
    () => false
  );
  const lastNativeEqRef = useRef<{
    bookId: string;
    eqPreset: EqPresetId;
    eqBands: EqBands;
  } | null>(null);
  const lastNativeAudioRef = useRef<{
    bookId: string;
    playbackRate: number;
    volumeBoostDb: number;
    autoNormalizeEnabled: boolean;
    drcEnabled: boolean;
  } | null>(null);
  const defaultPlaybackRateRef = useRef(1);
  const defaultVolumeBoostDbRef = useRef(0);
  const ensureWebAudioReadyForGestureRef = useRef<(() => void) | null>(null);
  const recordPositionHistoryRef = useRef<(reason: PlaybackPositionHistoryReason) => void>(
    () => {}
  );
  const suppressNextPlayHistoryRef = useRef(false);
  const suppressNextPauseHistoryRef = useRef(false);
  const pendingPlayReasonRef = useRef<PlaybackPositionHistoryReason | null>(null);
  const pendingPauseReasonRef = useRef<PlaybackActivityPauseReason | null>(null);
  const sleepWarningFiredKeyRef = useRef<string | null>(null);
  const onServerPrefsHydratedRef = useRef<(normalized: StoredPlayerPreferences) => void>(() => {});

  // Refs for event handlers to avoid stale closures
  const bookRef = useRef<BookDetail | null>(initialStandby?.book ?? null);
  const trackIndexRef = useRef(initialStandby?.trackIndex ?? 0);
  const currentTimeRef = useRef(initialStandby?.currentTime ?? 0);
  const isPlayingRef = useRef(false);
  const isStandbyBookRef = useRef(Boolean(initialStandby));
  const isCachedStandbyRef = useRef(Boolean(initialStandby));
  const isPreviewOnlyRef = useRef(false);
  const previewNativePausePendingRef = useRef<{ untilMs: number } | null>(null);
  const userClosedRef = useRef(Boolean(initialUserClosedRef.current));
  const nativeHadActiveBookRef = useRef(false);
  const pendingNativeBookRef = useRef<{ bookId: string; untilMs: number } | null>(null);
  const pendingSeekRef = useRef<number | null>(null);
  const hasUnsyncedLocalChangeRef = useRef(false);
  const finishedBookIdRef = useRef<string | null>(null);
  const suppressInternalPauseRef = useRef(false);
  const initialProgressMs = initialStandby?.book.progress
    ? Date.parse(
        initialStandby.book.progress.clientUpdatedAt || initialStandby.book.progress.serverUpdatedAt
      )
    : Number.NaN;
  const lastLocalProgressMsRef = useRef<number | null>(
    Number.isFinite(initialProgressMs) ? initialProgressMs : null
  );
  const applyRemoteProgressRef = useRef<(remote: Progress) => void>(() => {});
  const sleepTimerExpiredJustNowRef = useRef(false);
  const lastChapterIdRef = useRef<string | null>(null);
  const listenersRef = useRef<Set<(p: Progress) => void>>(new Set());
  const listeningSessionRef = useRef<ActiveListeningSession | null>(null);
  const playbackRateRef = useRef(1);
  const volumeRef = useRef(1);
  const mutedRef = useRef(false);
  const timelineRef = useRef<BookTimeline>(buildBookTimeline(null));
  const lastPausedAtMsRef = useRef<number | null>(null);
  const manualSeekSincePauseRef = useRef(false);
  const activeObjectUrlRef = useRef<string | null>(null);
  const loadedStreamUrlRef = useRef<string | null>(null);
  const audioLoadGenRef = useRef(0);
  const playBookGenRef = useRef(0);
  const metadataRefreshReqIdRef = useRef(0);
  const streamRecoveryRef = useRef(new WebStreamRecoveryManager());
  const recoveryTimerRef = useRef<number | null>(null);
  const stallTimerRef = useRef<number | null>(null);
  const scheduleRecoverableFailureRef = useRef<(mediaErrorCode: number | null) => boolean>(
    () => false
  );

  const bookmarkActionsRef = useRef<{
    getCurrentOverallPos: () => number;
    selectTrack: (trackIndex: number, startSec?: number, autoplay?: boolean) => Promise<void>;
    syncProgressNow: (opts?: { requireActiveOrDirty?: boolean }) => Promise<void>;
  }>({
    getCurrentOverallPos: () => 0,
    selectTrack: async () => {},
    syncProgressNow: async () => {},
  });

  const sleepTimerActionsRef = useRef<{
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
      extra?: {
        sleepTimerLabel?: string | null;
        remainingSecBeforeReset?: number | null;
        pauseReason?: PlaybackActivityPauseReason | null;
      }
    ) => void;
  }>({
    updatePreferences: () => {},
    emitPlaybackActivity: () => {},
  });

  return {
    initialStandby,
    ownerTokenRef,
    audioRef,
    audioUnlockedRef,
    hasBookRateOverrideRef,
    hasBookBoostOverrideRef,
    hasBookEqOverrideRef,
    hasBookAutoNormalizeOverrideRef,
    autoNormalizeEnabledRef,
    hasBookDrcOverrideRef,
    drcEnabledRef,
    applyActiveEqRef,
    eqDiffersFromDefaultRef,
    lastNativeEqRef,
    lastNativeAudioRef,
    defaultPlaybackRateRef,
    defaultVolumeBoostDbRef,
    ensureWebAudioReadyForGestureRef,
    recordPositionHistoryRef,
    suppressNextPlayHistoryRef,
    suppressNextPauseHistoryRef,
    pendingPlayReasonRef,
    pendingPauseReasonRef,
    sleepWarningFiredKeyRef,
    onServerPrefsHydratedRef,
    bookRef,
    trackIndexRef,
    currentTimeRef,
    isPlayingRef,
    isStandbyBookRef,
    isCachedStandbyRef,
    isPreviewOnlyRef,
    previewNativePausePendingRef,
    userClosedRef,
    nativeHadActiveBookRef,
    pendingNativeBookRef,
    pendingSeekRef,
    hasUnsyncedLocalChangeRef,
    finishedBookIdRef,
    suppressInternalPauseRef,
    lastLocalProgressMsRef,
    applyRemoteProgressRef,
    sleepTimerExpiredJustNowRef,
    lastChapterIdRef,
    listenersRef,
    listeningSessionRef,
    playbackRateRef,
    volumeRef,
    mutedRef,
    timelineRef,
    lastPausedAtMsRef,
    manualSeekSincePauseRef,
    activeObjectUrlRef,
    loadedStreamUrlRef,
    audioLoadGenRef,
    playBookGenRef,
    metadataRefreshReqIdRef,
    streamRecoveryRef,
    recoveryTimerRef,
    stallTimerRef,
    scheduleRecoverableFailureRef,
    bookmarkActionsRef,
    sleepTimerActionsRef,
  };
}
