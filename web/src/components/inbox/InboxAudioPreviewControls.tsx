import { FastForward, Loader2, Pause, Play, Rewind } from 'lucide-react';
import { formatClock } from '../../lib/format';

export interface InboxAudioPreviewControlsProps {
  displayTitle: string;
  hasPreviewTrack: boolean;
  isThisPreview: boolean;
  isThisPlaying: boolean;
  isThisLoading: boolean;
  previewTimeSec: number;
  errorMessage?: string | null;
  disabled?: boolean;
  onToggle: () => void;
  onSeek?: (deltaSec: number) => void;
}

export function InboxAudioPreviewControls({
  displayTitle,
  hasPreviewTrack,
  isThisPreview,
  isThisPlaying,
  isThisLoading,
  previewTimeSec,
  errorMessage,
  disabled = false,
  onToggle,
  onSeek,
}: InboxAudioPreviewControlsProps) {
  const hasThisError = Boolean(errorMessage);
  const hoverClass = isThisPlaying
    ? 'hover:bg-amber-500/25'
    : hasThisError
      ? 'hover:bg-rose-500/20'
      : 'hover:bg-stone-800';

  return (
    <div
      className={`inline-flex items-stretch divide-x overflow-hidden rounded-lg border transition ${
        isThisPlaying
          ? 'divide-amber-500/30 border-amber-500/50 bg-amber-500/15 text-amber-300'
          : hasThisError
            ? 'divide-rose-500/25 border-rose-500/40 bg-rose-500/10 text-rose-300'
            : 'divide-stone-800 border-stone-700 bg-stone-950 text-stone-200'
      }`}
    >
      <button
        type="button"
        onClick={() => onSeek?.(-5)}
        disabled={!isThisPreview || !hasPreviewTrack || disabled || !onSeek}
        title="Rewind 5 seconds"
        aria-label={`Rewind preview of ${displayTitle} 5 seconds`}
        className={`inline-flex items-center justify-center px-1.5 py-1 transition disabled:cursor-not-allowed disabled:opacity-40 ${hoverClass}`}
      >
        <Rewind className="h-3 w-3 fill-current sm:h-3.5 sm:w-3.5" />
      </button>

      <button
        type="button"
        onClick={onToggle}
        disabled={!hasPreviewTrack || disabled}
        title={
          errorMessage
            ? errorMessage
            : !hasPreviewTrack
              ? 'No audio track available to preview'
              : isThisPlaying
                ? 'Pause audio preview'
                : 'Play audio preview'
        }
        aria-label={
          isThisPlaying ? `Pause preview of ${displayTitle}` : `Play preview of ${displayTitle}`
        }
        className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium whitespace-nowrap transition disabled:cursor-not-allowed disabled:opacity-40 sm:gap-1.5 sm:px-2.5 sm:text-xs ${hoverClass}`}
      >
        {isThisLoading ? (
          <Loader2 className="h-3 w-3 animate-spin text-amber-400 sm:h-3.5 sm:w-3.5" />
        ) : isThisPlaying ? (
          <Pause className="h-3 w-3 fill-current sm:h-3.5 sm:w-3.5" />
        ) : (
          <Play className="h-3 w-3 fill-current sm:h-3.5 sm:w-3.5" />
        )}
        <span>{isThisPlaying ? 'Pause' : 'Play'}</span>
        {isThisPreview && previewTimeSec > 0 && (
          <span className="font-mono text-[11px] tabular-nums opacity-80">
            {formatClock(previewTimeSec)}
          </span>
        )}
      </button>

      <button
        type="button"
        onClick={() => onSeek?.(5)}
        disabled={!isThisPreview || !hasPreviewTrack || disabled || !onSeek}
        title="Fast forward 5 seconds"
        aria-label={`Fast forward preview of ${displayTitle} 5 seconds`}
        className={`inline-flex items-center justify-center px-1.5 py-1 transition disabled:cursor-not-allowed disabled:opacity-40 ${hoverClass}`}
      >
        <FastForward className="h-3 w-3 fill-current sm:h-3.5 sm:w-3.5" />
      </button>
    </div>
  );
}
