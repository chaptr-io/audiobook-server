import { useMemo } from 'react';
import { usePlayerState, usePlayerTime } from '../../context/PlayerContext';
import { computeScrubberState, getNextChapterTarget } from '../../lib/chapters';

export function usePlayerScrubber() {
  const { book, currentTrack, currentTrackIndex, timeline, useChapterTrack } = usePlayerState();
  const {
    activeTimelineChapter,
    activeTimelineChapterIndex,
    currentTime,
    duration,
    sleepRemainingSec,
  } = usePlayerTime();

  const scrubber = useMemo(
    () =>
      computeScrubberState({
        useChapterTrack,
        timeline,
        activeChapter: activeTimelineChapter,
        currentTrackIndex,
        currentTime,
        trackDuration: duration,
      }),
    [activeTimelineChapter, currentTime, currentTrackIndex, duration, timeline, useChapterTrack]
  );

  const nextChapterTarget = useMemo(
    () => getNextChapterTarget(timeline, activeTimelineChapterIndex),
    [activeTimelineChapterIndex, timeline]
  );

  const centerLabel = activeTimelineChapter?.title ?? currentTrack?.title ?? book?.title ?? '';

  return {
    scrubber,
    nextChapterTarget,
    centerLabel,
    activeTimelineChapter,
    sleepRemainingSec,
  };
}
