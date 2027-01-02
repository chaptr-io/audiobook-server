import { type SyntheticEvent, useCallback, useEffect, useRef, useState } from 'react';
import { usePlayerShallow } from '../../../context/PlayerContext';
import type { BookDetail } from '../../../types/api';
import { resolveTrackForBookTimestamp } from './chapter-editor-utils';

export function useChapterPreviewAudio(isOpen: boolean, tracks: BookDetail['tracks']) {
  const { isPlaying: mainPlayerPlaying, togglePlay: toggleMainPlayer } = usePlayerShallow((s) => ({
    isPlaying: s.isPlaying,
    togglePlay: s.togglePlay,
  }));
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const previewTrackIdRef = useRef<string | null>(null);
  const previewTrackOffsetRef = useRef<number>(0);
  const previewPendingSeekRef = useRef<number | null>(null);
  const [previewActive, setPreviewActive] = useState(false);
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [previewTimeSec, setPreviewTimeSec] = useState(0);

  const stopPreview = useCallback(() => {
    const audio = previewAudioRef.current;
    if (audio) {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    }
    previewTrackIdRef.current = null;
    previewTrackOffsetRef.current = 0;
    previewPendingSeekRef.current = null;
    setPreviewActive(false);
    setPreviewPlaying(false);
  }, []);

  const startPreviewAt = useCallback(
    (bookStartSec: number) => {
      const target = resolveTrackForBookTimestamp(tracks, bookStartSec);
      if (!target?.track.streamUrl) return;
      if (mainPlayerPlaying) {
        void toggleMainPlayer();
      }
      const audio = previewAudioRef.current;
      if (!audio) return;
      const clampedBookSec = Math.max(0, bookStartSec);
      setPreviewActive(true);
      setPreviewTimeSec(clampedBookSec);

      if (previewTrackIdRef.current !== target.track.id) {
        previewTrackIdRef.current = target.track.id;
        previewTrackOffsetRef.current = target.trackOffsetSec;
        previewPendingSeekRef.current = target.localPosSec;
        audio.src = target.track.streamUrl;
        audio.load();
        void audio.play().catch(() => {
          setPreviewPlaying(false);
        });
      } else {
        previewPendingSeekRef.current = null;
        audio.currentTime = target.localPosSec;
        void audio.play().catch(() => {
          setPreviewPlaying(false);
        });
      }
    },
    [tracks, mainPlayerPlaying, toggleMainPlayer]
  );

  const togglePreviewPlay = useCallback(() => {
    const audio = previewAudioRef.current;
    if (!audio || !previewActive) return;
    if (audio.paused) {
      if (mainPlayerPlaying) {
        void toggleMainPlayer();
      }
      void audio.play().catch(() => {
        setPreviewPlaying(false);
      });
    } else {
      audio.pause();
    }
  }, [previewActive, mainPlayerPlaying, toggleMainPlayer]);

  const handleLoadedMetadata = useCallback((e: SyntheticEvent<HTMLAudioElement>) => {
    if (previewPendingSeekRef.current !== null) {
      e.currentTarget.currentTime = previewPendingSeekRef.current;
      previewPendingSeekRef.current = null;
    }
  }, []);

  const handleTimeUpdate = useCallback((e: SyntheticEvent<HTMLAudioElement>) => {
    setPreviewTimeSec(previewTrackOffsetRef.current + e.currentTarget.currentTime);
  }, []);

  const handlePlay = useCallback(() => setPreviewPlaying(true), []);
  const handlePauseOrEnded = useCallback(() => setPreviewPlaying(false), []);

  useEffect(() => {
    if (!isOpen) {
      stopPreview();
    }
  }, [isOpen, stopPreview]);

  useEffect(() => {
    return () => {
      stopPreview();
    };
  }, [stopPreview]);

  return {
    previewAudioRef,
    previewActive,
    previewPlaying,
    previewTimeSec,
    stopPreview,
    startPreviewAt,
    togglePreviewPlay,
    handleLoadedMetadata,
    handleTimeUpdate,
    handlePlay,
    handlePauseOrEnded,
  };
}
