import { Loader2, Moon, Pause, Play, RotateCcw } from 'lucide-react';
import type { CSSProperties, MutableRefObject, RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { usePlayerShallow } from '../../context/PlayerContext';
import { formatSkipDurationShort } from '../../context/player/preferences';
import type { PlayerStateContextValue } from '../../context/player/types';
import { formatClock } from '../../lib/format';
import type { useLongPress } from '../../lib/useLongPress';
import { BookCover } from '../library/BookCover';
import { usePlayerScrubber } from './usePlayerScrubber';

function MobileMiniPlayerProgressFillLive() {
  const { scrubber } = usePlayerScrubber();
  return (
    <div
      className="h-full w-full origin-left bg-amber-500 transition-transform duration-150"
      style={{
        transform: `scaleX(${Math.min(1, Math.max(0, scrubber.percent / 100))})`,
      }}
    />
  );
}

function MobileMiniPlayerMetaLive({
  hasChapters,
  author,
  sleepTimer,
}: {
  hasChapters: boolean;
  author: string | null;
  sleepTimer: PlayerStateContextValue['sleepTimer'];
}) {
  const { scrubber, centerLabel, sleepRemainingSec } = usePlayerScrubber();
  const sleepLabel =
    sleepTimer.kind === 'end_of_chapter'
      ? 'EoC'
      : sleepTimer.kind === 'minutes' && sleepRemainingSec !== null
        ? formatClock(sleepRemainingSec)
        : null;
  return (
    <>
      <p className="mt-0.5 truncate text-xs leading-tight text-stone-400">
        {hasChapters ? centerLabel : (author ?? centerLabel)}
      </p>
      <div className="mt-0.5 flex items-center gap-1.5 font-mono text-[11px] leading-tight tabular-nums">
        <span className="text-stone-400">{formatClock(scrubber.value)}</span>
        <span aria-hidden="true" className="text-stone-600">
          /
        </span>
        <span className="text-stone-500">-{formatClock(scrubber.remaining)}</span>
        {sleepLabel && (
          <span className="inline-flex items-center gap-0.5 text-amber-400">
            <span aria-hidden="true" className="text-stone-600">
              •
            </span>
            <Moon className="h-2.5 w-2.5 shrink-0" />
            <span>{sleepLabel}</span>
          </span>
        )}
      </div>
    </>
  );
}

export interface MobileMiniPlayerProps {
  miniBarRef: RefObject<HTMLDivElement | null>;
  miniCoverRef: RefObject<HTMLDivElement | null>;
  suppressMiniClickUntilRef: MutableRefObject<number>;
  mobileExpanded: boolean;
  title: string;
  author: string | null;
  coverUrl: string | null;
  coverVersion: number;
  hasChapters: boolean;
  rewindSec: number;
  longRewindSec?: number;
  isPlaying: boolean;
  isBuffering: boolean;
  rewindLongPress: ReturnType<typeof useLongPress>;
  onExpand: () => void;
  onRewind: () => void;
  onTogglePlay: () => void;
}

export function MobileMiniPlayer({
  miniBarRef,
  miniCoverRef,
  suppressMiniClickUntilRef,
  mobileExpanded,
  title,
  author,
  coverUrl,
  coverVersion,
  hasChapters,
  rewindSec,
  longRewindSec = 300,
  isPlaying,
  isBuffering,
  rewindLongPress,
  onExpand,
  onRewind,
  onTogglePlay,
}: MobileMiniPlayerProps) {
  const { t } = useTranslation('player');
  const { sleepTimer, isPreviewOnly } = usePlayerShallow((s) => ({
    sleepTimer: s.sleepTimer,
    isPreviewOnly: s.isPreviewOnly,
  }));
  return (
    <div
      ref={miniBarRef}
      onClickCapture={(e) => {
        if (Date.now() <= suppressMiniClickUntilRef.current) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
      data-mobile-mini-player-surface="true"
      className="relative md:hidden"
    >
      <div
        data-mobile-mini-player-progress="true"
        className="h-[2.5px] w-full overflow-hidden bg-stone-500/20"
      >
        {mobileExpanded ? (
          <div
            className="h-full w-full origin-left bg-amber-500"
            style={{ transform: 'scaleX(0)' }}
          />
        ) : (
          <MobileMiniPlayerProgressFillLive />
        )}
      </div>
      <div className="flex items-stretch">
        <button
          type="button"
          onClick={onExpand}
          aria-label={t('controls.expandPlayer')}
          data-mobile-mini-player-expand="true"
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 py-2 pl-3 pr-2 text-left"
        >
          <div
            ref={miniCoverRef}
            data-mobile-mini-player-cover="true"
            className="h-10 w-10 shrink-0 overflow-hidden rounded-lg border border-stone-800 bg-stone-900"
          >
            <BookCover
              title={title}
              author={author}
              coverUrl={coverUrl}
              coverVersion={coverVersion}
              priority
            />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-center gap-1.5">
              <p className="truncate text-sm font-semibold leading-tight text-stone-100">{title}</p>
              {isPreviewOnly && (
                <span className="shrink-0 rounded-full border border-amber-500/30 bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-medium text-amber-300">
                  Inbox
                </span>
              )}
            </div>
            {mobileExpanded ? (
              <>
                <p className="mt-0.5 truncate text-xs leading-tight text-stone-400">
                  {author ?? '\u00A0'}
                </p>
                <div className="mt-0.5 flex items-center gap-1.5 font-mono text-[11px] leading-tight tabular-nums text-stone-500">
                  &nbsp;
                </div>
              </>
            ) : (
              <MobileMiniPlayerMetaLive
                hasChapters={hasChapters}
                author={author}
                sleepTimer={sleepTimer}
              />
            )}
          </div>
        </button>

        <div
          data-ambient-chrome="true"
          data-mobile-mini-player-controls="true"
          className="flex shrink-0 items-center gap-1.5 py-2 pr-3"
        >
          <button
            type="button"
            {...rewindLongPress}
            onClick={onRewind}
            title={t('controls.rewindHold', {
              seconds: rewindSec,
              longDuration: formatSkipDurationShort(longRewindSec),
            })}
            aria-label={t('controls.rewindHold', {
              seconds: rewindSec,
              longDuration: formatSkipDurationShort(longRewindSec),
            })}
            className="m3-btn-morph flex select-none items-center gap-0.5 rounded-full border border-stone-800 bg-stone-900 px-2.5 py-1.5 text-xs font-medium text-stone-200 hover:bg-stone-800 hover:text-stone-100"
          >
            <RotateCcw className="h-4 w-4" />
            <span className="font-mono text-[11px]">{rewindSec}</span>
          </button>

          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={isPlaying ? t('controls.pause') : t('controls.play')}
            data-playing={isPlaying ? 'true' : 'false'}
            style={{ '--m3-play-active-radius': '13px' } as CSSProperties}
            className="m3-play-toggle flex h-10 w-10 items-center justify-center rounded-full bg-amber-500 text-stone-950 shadow-md shadow-amber-500/20 hover:bg-amber-400 active:scale-95"
          >
            {isBuffering ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : isPlaying ? (
              <Pause className="h-4 w-4 fill-current" />
            ) : (
              <Play className="ml-0.5 h-4 w-4 fill-current" />
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
