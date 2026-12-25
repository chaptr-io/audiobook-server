import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { getInboxPreviewTrackPath } from '../../lib/inbox-helpers';
import type { InboxStagedItem } from '../../types/api';

interface UseInboxAudioPreviewOptions {
  items: InboxStagedItem[];
  isMainPlayerPlaying: boolean;
  toggleMainPlayerPlay: () => void;
}

export function useInboxAudioPreview({
  items,
  isMainPlayerPlaying,
  toggleMainPlayerPlay,
}: UseInboxAudioPreviewOptions) {
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const activePreviewItemIdRef = useRef<string | null>(null);
  const playGenRef = useRef(0);
  const [previewItemId, setPreviewItemId] = useState<string | null>(null);
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewTimeSec, setPreviewTimeSec] = useState(0);
  const [previewError, setPreviewError] = useState<{ itemId: string; message: string } | null>(
    null
  );

  const stopItemPreview = useCallback(() => {
    playGenRef.current += 1;
    activePreviewItemIdRef.current = null;
    const audio = previewAudioRef.current;
    if (audio) {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    }
    setPreviewItemId(null);
    setPreviewPlaying(false);
    setPreviewLoading(false);
    setPreviewTimeSec(0);
    setPreviewError(null);
  }, []);

  useEffect(() => {
    return () => {
      stopItemPreview();
    };
  }, [stopItemPreview]);

  useEffect(() => {
    if (previewItemId && !items.some((it) => it.id === previewItemId)) {
      stopItemPreview();
    }
  }, [items, previewItemId, stopItemPreview]);

  const handleToggleItemPreview = useCallback(
    async (item: InboxStagedItem) => {
      const trackPath = getInboxPreviewTrackPath(item);
      if (!trackPath) return;

      let audio = previewAudioRef.current;
      if (!audio) {
        audio = new Audio();
        audio.preload = 'metadata';
        audio.addEventListener('playing', () => {
          setPreviewPlaying(true);
          setPreviewLoading(false);
        });
        audio.addEventListener('pause', () => {
          setPreviewPlaying(false);
          setPreviewLoading(false);
        });
        audio.addEventListener('waiting', () => {
          setPreviewLoading(true);
        });
        audio.addEventListener('timeupdate', () => {
          const nextSec = Math.floor(audio?.currentTime ?? 0);
          setPreviewTimeSec((prev) => (prev === nextSec ? prev : nextSec));
        });
        audio.addEventListener('ended', () => {
          setPreviewPlaying(false);
          setPreviewLoading(false);
          setPreviewTimeSec(0);
        });
        audio.addEventListener('error', () => {
          const currentItemId = activePreviewItemIdRef.current;
          if (!currentItemId || !audio?.getAttribute('src')) return;
          setPreviewPlaying(false);
          setPreviewLoading(false);
          setPreviewError({
            itemId: currentItemId,
            message: 'Unable to play audio preview',
          });
        });
        previewAudioRef.current = audio;
      }

      if (previewItemId === item.id) {
        if (!audio.paused) {
          audio.pause();
          return;
        }
        if (isMainPlayerPlaying) {
          toggleMainPlayerPlay();
        }
        const gen = ++playGenRef.current;
        activePreviewItemIdRef.current = item.id;
        setPreviewError(null);
        setPreviewLoading(true);
        try {
          await audio.play();
        } catch (err) {
          if (playGenRef.current !== gen || (err instanceof Error && err.name === 'AbortError')) {
            return;
          }
          setPreviewLoading(false);
          setPreviewPlaying(false);
          setPreviewError({ itemId: item.id, message: 'Unable to play audio preview' });
        }
        return;
      }

      if (isMainPlayerPlaying) {
        toggleMainPlayerPlay();
      }
      const gen = ++playGenRef.current;
      activePreviewItemIdRef.current = item.id;
      audio.pause();
      setPreviewError(null);
      setPreviewItemId(item.id);
      setPreviewTimeSec(0);
      setPreviewLoading(true);
      audio.src = api.getInboxStreamUrl(trackPath);
      try {
        await audio.play();
      } catch (err) {
        if (playGenRef.current !== gen || (err instanceof Error && err.name === 'AbortError')) {
          return;
        }
        setPreviewLoading(false);
        setPreviewPlaying(false);
        setPreviewError({ itemId: item.id, message: 'Unable to play audio preview' });
      }
    },
    [isMainPlayerPlaying, previewItemId, toggleMainPlayerPlay]
  );

  const handleSeekItemPreview = useCallback(
    (item: InboxStagedItem, deltaSec: number) => {
      const audio = previewAudioRef.current;
      if (!audio || previewItemId !== item.id) return;
      const current = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
      const maxTime =
        Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : Infinity;
      const nextTime = Math.max(0, Math.min(maxTime, current + deltaSec));
      audio.currentTime = nextTime;
      setPreviewTimeSec(Math.floor(nextTime));
    },
    [previewItemId]
  );

  return {
    previewItemId,
    previewPlaying,
    previewLoading,
    previewTimeSec,
    previewError,
    stopItemPreview,
    handleToggleItemPreview,
    handleSeekItemPreview,
  };
}
