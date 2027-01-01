import {
  AlertCircle,
  Loader2,
  Lock,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  SkipBack,
  SkipForward,
  Undo2,
  Unlock,
  X,
} from 'lucide-react';
import { type CSSProperties, memo, useMemo, useState } from 'react';
import { usePlayerState } from '../../context/PlayerContext';
import { formatSkipDurationShort } from '../../context/player/preferences';
import type { BookTimeline } from '../../lib/chapters';
import { formatClock, formatDuration } from '../../lib/format';
import { useLongPress } from '../../lib/useLongPress';
import { useScrubberLock, useUndoSeek } from '../../lib/useScrubberGuard';
import { useSkipFeedback } from './skip-feedback';
import { ThumbOnlyScrubber } from './ThumbOnlyScrubber';
import { usePlayerScrubber } from './usePlayerScrubber';

const MobileChapterTicks = memo(function MobileChapterTicks({
  timeline,
  overallDuration,
  mode,
}: {
  timeline: BookTimeline;
  overallDuration: number;
  mode: 'book' | 'chapter';
}) {
  const ticks = useMemo(() => {
    if (mode !== 'book' || overallDuration <= 0 || timeline.chapters.length <= 1) {
      return [];
    }
    return timeline.chapters
      .filter((ch) => ch.bookStartSec > 0 && ch.bookStartSec < overallDuration)
      .map((ch) => ({
        id: ch.id,
        pct: Math.min(100, Math.max(0, (ch.bookStartSec / overallDuration) * 100)),
      }));
  }, [mode, overallDuration, timeline.chapters]);

  if (ticks.length === 0) return null;
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 top-full -mt-0.5 h-1.5 overflow-hidden"
    >
      {ticks.map((tick) => (
        <span
          key={tick.id}
          style={{ left: `${tick.pct}%` }}
          className="absolute top-0 h-1.5 w-px bg-stone-600/70"
        />
      ))}
    </div>
  );
});

export interface MobileSheetTransportProps {
  active?: boolean;
  hasChapters: boolean;
  hasChaptersOrTracks?: boolean;
  chapterHeading: string;
  prevLabel: string;
  nextLabel: string;
  isCompact: boolean;
  onOpenChapters: () => void;
}

export function MobileSheetTransport({ active = true, ...props }: MobileSheetTransportProps) {
  if (!active) {
    // Keep layout height reserved for morph measurements without subscribing to 4-10Hz timeupdate ticks while hidden.
    return (
      <div
        aria-hidden="true"
        className={`pointer-events-none select-none opacity-0 ${props.isCompact ? 'h-[158px]' : 'h-[186px]'}`}
      />
    );
  }
  return <MobileSheetTransportLive {...props} />;
}

function MobileSheetTransportLive({
  hasChapters,
  hasChaptersOrTracks = hasChapters,
  chapterHeading,
  prevLabel,
  nextLabel,
  isCompact,
  onOpenChapters,
}: Omit<MobileSheetTransportProps, 'active'>) {
  const player = usePlayerState();
  const { scrubber, nextChapterTarget, centerLabel } = usePlayerScrubber();
  const { skipBadgeLabel, clearSkipFeedback } = useSkipFeedback(player.book?.id);
  const [scrubPreviewValue, setScrubPreviewValue] = useState<number | null>(null);
  const { locked: scrubberLocked, toggleLocked: toggleScrubberLocked } = useScrubberLock();
  const {
    undoState: undoSeekState,
    recordSeek: recordUndoSeek,
    undo: handleUndoSeek,
    dismiss: dismissUndoSeek,
  } = useUndoSeek(player.book?.id);

  const rewindLongPress = useLongPress({
    enabled: true,
    allowMouse: true,
    ignoreButtons: false,
    onLongPress: () => player.skip(-player.longRewindSec),
  });

  const forwardLongPress = useLongPress({
    enabled: true,
    allowMouse: true,
    ignoreButtons: false,
    onLongPress: () => player.skip(player.longForwardSec),
  });

  return (
    <>
      <div className="px-5 pb-2">
        {/* Chapter navigation row above progress bar */}
        <div
          className={`flex items-center gap-2 ${isCompact ? 'mb-3' : 'mb-6'} ${
            hasChapters && player.showChapterSkipButtons ? 'justify-between' : 'justify-center'
          }`}
        >
          {hasChaptersOrTracks ? (
            <>
              {hasChapters && player.showChapterSkipButtons && (
                <button
                  type="button"
                  onClick={() => void player.prevChapter()}
                  title={prevLabel}
                  aria-label={prevLabel}
                  className="m3-btn-morph -ml-2.5 inline-flex shrink-0 rounded-full p-2.5 text-stone-300 hover:bg-stone-800/70 hover:text-stone-100"
                >
                  <SkipBack className="h-5 w-5" />
                </button>
              )}

              <button
                type="button"
                onClick={onOpenChapters}
                title={`Open ${chapterHeading.toLowerCase()} list`}
                className="m3-btn-morph inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-full border border-stone-700/70 bg-stone-900/75 px-3.5 py-1 text-xs text-stone-200 hover:bg-stone-800/85 hover:text-amber-300"
              >
                <span className="truncate font-medium">{centerLabel}</span>
                {scrubber.mode === 'chapter' && (
                  <span className="shrink-0 rounded-full bg-amber-500/20 px-1.5 py-px text-[10px] font-semibold text-amber-300">
                    Ch
                  </span>
                )}
              </button>

              {hasChapters && player.showChapterSkipButtons && (
                <button
                  type="button"
                  onClick={() => void player.nextChapter()}
                  disabled={nextChapterTarget === null}
                  title={nextLabel}
                  aria-label={nextLabel}
                  className="m3-btn-morph -mr-2.5 inline-flex shrink-0 rounded-full p-2.5 text-stone-300 hover:bg-stone-800/70 hover:text-stone-100 disabled:opacity-30"
                >
                  <SkipForward className="h-5 w-5" />
                </button>
              )}
            </>
          ) : (
            <div className="flex w-full justify-center">
              <span className="max-w-full truncate text-xs text-stone-300/80">{centerLabel}</span>
            </div>
          )}
        </div>

        {player.bookmarkReturnPosition &&
          player.book &&
          player.bookmarkReturnPosition.bookId === player.book.id && (
            <div
              role="status"
              className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-950/55 px-3 py-2 text-xs text-amber-100"
            >
              <button
                type="button"
                onClick={() => void player.returnFromBookmark()}
                className="inline-flex min-w-0 items-center gap-1.5 rounded-lg bg-amber-500 px-2.5 py-1.5 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 active:scale-[0.98]"
              >
                <Undo2 className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate font-mono tabular-nums">
                  Return to {formatClock(player.bookmarkReturnPosition.overallTimeSec)}
                </span>
              </button>
              <button
                type="button"
                onClick={() => void player.stayAtBookmarkPosition()}
                className="shrink-0 rounded-lg border border-amber-500/35 bg-stone-950/50 px-2.5 py-1.5 text-xs font-medium text-amber-200 transition hover:bg-amber-500/15 active:scale-[0.98]"
              >
                Stay here
              </button>
            </div>
          )}

        {undoSeekState && (
          <div className="mb-2 flex items-center justify-center">
            <div className="inline-flex items-center gap-2 rounded-full border border-amber-500/35 bg-stone-900/95 px-3 py-1 text-xs text-stone-200 shadow-lg">
              <span className="font-mono tabular-nums text-stone-300">
                Jumped from {formatClock(undoSeekState.previousOverallSec)}
              </span>
              <button
                type="button"
                onClick={() => handleUndoSeek(player.seekOverall)}
                className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-2.5 py-0.5 font-semibold text-amber-300 transition hover:bg-amber-500/30"
              >
                <Undo2 className="h-3 w-3" />
                Undo
              </button>
              <button
                type="button"
                onClick={dismissUndoSeek}
                aria-label="Dismiss undo seek"
                className="text-stone-400 transition hover:text-stone-200"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        <div className="flex w-full items-center gap-2 py-1.5">
          <div className="relative min-w-0 flex-1">
            <MobileChapterTicks
              timeline={player.timeline}
              overallDuration={scrubber.overallDuration}
              mode={scrubber.mode}
            />

            <ThumbOnlyScrubber
              id="mobile-player-scrubber"
              value={Math.min(scrubber.value, scrubber.max || 1)}
              max={scrubber.max || 1}
              step={0.5}
              locked={scrubberLocked}
              isPlaying={player.isPlaying && !player.isBuffering}
              skipBadgeLabel={skipBadgeLabel}
              ariaLabel={
                scrubber.mode === 'chapter'
                  ? 'Seek within current chapter'
                  : 'Seek within audiobook'
              }
              ariaValueText={formatClock(scrubPreviewValue ?? scrubber.value)}
              onPreviewChange={(val) => {
                if (val !== null) {
                  clearSkipFeedback();
                }
                setScrubPreviewValue(val);
              }}
              onCommit={(sliderVal) => {
                const prevOverall = scrubber.toTargetOverallSec(scrubber.value);
                const targetOverall = scrubber.toTargetOverallSec(sliderVal);
                recordUndoSeek(prevOverall, targetOverall);
                player.seekOverall(targetOverall);
              }}
            />
          </div>
          <button
            type="button"
            onClick={toggleScrubberLocked}
            aria-label={scrubberLocked ? 'Unlock scrubber' : 'Lock scrubber'}
            aria-pressed={scrubberLocked}
            title={scrubberLocked ? 'Scrubber locked (tap to unlock)' : 'Lock scrubber'}
            className={`m3-btn-morph shrink-0 p-1.5 ${
              scrubberLocked
                ? 'rounded-xl bg-amber-500/20 text-amber-300 hover:bg-amber-500/30'
                : 'rounded-full text-stone-500 hover:bg-stone-800/80 hover:text-stone-300'
            }`}
          >
            {scrubberLocked ? <Lock className="h-4 w-4" /> : <Unlock className="h-4 w-4" />}
          </button>
        </div>

        <div className="mt-1 flex items-center justify-between gap-2 font-mono text-xs tabular-nums text-stone-400">
          <span className="shrink-0">{formatClock(scrubPreviewValue ?? scrubber.value)}</span>
          {scrubber.overallDuration > 0 &&
            (() => {
              const displayedOverallSec =
                scrubPreviewValue !== null
                  ? scrubber.toTargetOverallSec(scrubPreviewValue)
                  : scrubber.overallTime;
              const overallRemainingSec = Math.max(
                0,
                scrubber.overallDuration - displayedOverallSec
              );
              const bookPct = Math.min(
                100,
                Math.max(0, Math.round((displayedOverallSec / scrubber.overallDuration) * 100))
              );
              return (
                <span className="min-w-0 truncate font-sans text-[11px] tabular-nums text-stone-400/90">
                  {scrubber.mode === 'chapter'
                    ? `${formatDuration(overallRemainingSec)} left · ${bookPct}%`
                    : `${bookPct}% of book`}
                </span>
              );
            })()}
          <span className="shrink-0">
            -{formatClock(Math.max(0, (scrubber.max || 0) - (scrubPreviewValue ?? scrubber.value)))}
          </span>
        </div>
      </div>

      {player.playbackError && (
        <div
          role="alert"
          className="mx-4 mb-2 flex items-center justify-between gap-2 rounded-xl border border-rose-500/35 bg-rose-950/80 px-3 py-2 text-xs text-rose-100"
        >
          <div className="flex min-w-0 items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
            <span className="line-clamp-2">{player.playbackError}</span>
          </div>
          <button
            type="button"
            onClick={player.clearPlaybackError}
            aria-label="Dismiss playback error"
            className="shrink-0 rounded-lg p-1 text-rose-300 transition hover:bg-rose-900/60 hover:text-rose-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Primary transport controls */}
      <div
        className={`flex items-center justify-center gap-5 px-4 pt-2 ${
          isCompact ? 'pb-4' : 'pb-8'
        }`}
      >
        <button
          type="button"
          {...rewindLongPress}
          onClick={() => player.skip(-player.rewindSec)}
          title={`Back ${player.rewindSec} seconds (hold for ${formatSkipDurationShort(player.longRewindSec)})`}
          aria-label={`Rewind ${player.rewindSec} seconds, hold for ${formatSkipDurationShort(player.longRewindSec)}`}
          className="m3-btn-morph flex select-none items-center gap-1.5 rounded-full px-3.5 py-2.5 text-xs font-medium text-stone-200 hover:bg-stone-800/70 hover:text-stone-100"
        >
          <RotateCcw className="h-5 w-5" />
          <span className="font-mono text-xs">{player.rewindSec}</span>
        </button>

        <div className="relative flex items-center justify-center">
          <button
            type="button"
            onClick={() => void player.togglePlay()}
            aria-label={player.isPlaying ? 'Pause' : 'Play'}
            data-playing={player.isPlaying ? 'true' : 'false'}
            style={{ '--m3-play-active-radius': '18px' } as CSSProperties}
            className="m3-play-toggle flex h-14 w-14 items-center justify-center rounded-full bg-amber-500 text-stone-950 shadow-lg shadow-amber-500/20 hover:bg-amber-400 active:scale-95"
          >
            {player.isBuffering ? (
              <Loader2 className="h-6 w-6 animate-spin" />
            ) : player.isPlaying ? (
              <Pause className="h-6 w-6 fill-current" />
            ) : (
              <Play className="ml-0.5 h-6 w-6 fill-current" />
            )}
          </button>
        </div>

        <button
          type="button"
          {...forwardLongPress}
          onClick={() => player.skip(player.forwardSec)}
          title={`Forward ${player.forwardSec} seconds (hold for ${formatSkipDurationShort(player.longForwardSec)})`}
          aria-label={`Fast forward ${player.forwardSec} seconds, hold for ${formatSkipDurationShort(player.longForwardSec)}`}
          className="m3-btn-morph flex select-none items-center gap-1.5 rounded-full px-3.5 py-2.5 text-xs font-medium text-stone-200 hover:bg-stone-800/70 hover:text-stone-100"
        >
          <RotateCw className="h-5 w-5" />
          <span className="font-mono text-xs">{player.forwardSec}</span>
        </button>
      </div>
    </>
  );
}
