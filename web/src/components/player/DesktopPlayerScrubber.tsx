import { Lock, Undo2, Unlock, X } from 'lucide-react';
import { type MouseEvent as ReactMouseEvent, useState } from 'react';
import {
  type BookTimeline,
  type computeScrubberState,
  findChapterAtOverallTime,
} from '../../lib/chapters';
import { formatClock } from '../../lib/format';
import { useScrubberLock, useUndoSeek } from '../../lib/useScrubberGuard';
import { ThumbOnlyScrubber } from './ThumbOnlyScrubber';

export interface DesktopPlayerScrubberProps {
  bookId: string;
  timeline: BookTimeline;
  scrubber: ReturnType<typeof computeScrubberState>;
  hasChaptersOrTracks: boolean;
  chapterHeading: string;
  centerLabel: string;
  onSeekOverall: (overallSec: number) => void;
  onOpenChapters: () => void;
}

export function DesktopPlayerScrubber({
  bookId,
  timeline,
  scrubber,
  hasChaptersOrTracks,
  chapterHeading,
  centerLabel,
  onSeekOverall,
  onOpenChapters,
}: DesktopPlayerScrubberProps) {
  const [hoverPreview, setHoverPreview] = useState<{
    pct: number;
    displaySec: number;
    chapterTitle: string | null;
  } | null>(null);
  const [scrubPreviewValue, setScrubPreviewValue] = useState<number | null>(null);
  const { locked: scrubberLocked, toggleLocked: toggleScrubberLocked } = useScrubberLock();
  const {
    undoState: undoSeekState,
    recordSeek: recordUndoSeek,
    undo: handleUndoSeek,
    dismiss: dismissUndoSeek,
  } = useUndoSeek(bookId);

  const handleScrubberMouseMove = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (scrubber.max <= 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const displaySec = ratio * scrubber.max;
    const overallSec = scrubber.toTargetOverallSec(displaySec);
    const hoveredCh = findChapterAtOverallTime(timeline, overallSec);
    setHoverPreview({
      pct: ratio * 100,
      displaySec,
      chapterTitle: scrubber.mode === 'book' ? (hoveredCh?.title ?? null) : null,
    });
  };

  return (
    <div className="mx-auto max-w-7xl px-3.5 pb-2.5 pt-0.5 sm:px-6">
      <div
        className="relative flex items-center py-1"
        onMouseMove={handleScrubberMouseMove}
        onMouseLeave={() => setHoverPreview(null)}
      >
        {/* Hover timestamp + chapter tooltip (desktop) */}
        {hoverPreview && (
          <div
            style={{
              left: `clamp(3.5rem, ${hoverPreview.pct}%, calc(100% - 3.5rem))`,
            }}
            className="pointer-events-none absolute -top-7 z-20 hidden -translate-x-1/2 items-center gap-1.5 whitespace-nowrap rounded-md border border-stone-700/80 bg-stone-900/95 px-2 py-0.5 text-[11px] text-stone-200 shadow-lg md:inline-flex"
          >
            <span className="font-mono font-medium text-amber-300">
              {formatClock(hoverPreview.displaySec)}
            </span>
            {hoverPreview.chapterTitle && (
              <span className="max-w-[180px] truncate text-stone-400">
                • {hoverPreview.chapterTitle}
              </span>
            )}
          </div>
        )}

        {/* Chapter boundary tick marks (book mode) */}
        <div className="flex w-full items-center gap-2">
          <div className="relative min-w-0 flex-1">
            {scrubber.chapterTicks.length > 0 && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-full -mt-0.5 h-1.5 overflow-hidden"
              >
                {scrubber.chapterTicks.map((tick) => (
                  <span
                    key={tick.id}
                    style={{ left: `${tick.pct}%` }}
                    className="absolute top-0 h-1.5 w-px bg-stone-600/70"
                  />
                ))}
              </div>
            )}

            <ThumbOnlyScrubber
              id="player-scrubber"
              value={Math.min(scrubber.value, scrubber.max || 1)}
              max={scrubber.max || 1}
              step={0.5}
              locked={scrubberLocked}
              ariaLabel={
                scrubber.mode === 'chapter'
                  ? 'Seek within current chapter'
                  : 'Seek within audiobook'
              }
              ariaValueText={formatClock(scrubPreviewValue ?? scrubber.value)}
              onPreviewChange={setScrubPreviewValue}
              onCommit={(sliderVal) => {
                const prevOverall = scrubber.toTargetOverallSec(scrubber.value);
                const targetOverall = scrubber.toTargetOverallSec(sliderVal);
                recordUndoSeek(prevOverall, targetOverall);
                onSeekOverall(targetOverall);
              }}
            />
          </div>
          <button
            type="button"
            onClick={toggleScrubberLocked}
            aria-label={scrubberLocked ? 'Unlock scrubber' : 'Lock scrubber'}
            aria-pressed={scrubberLocked}
            title={
              scrubberLocked
                ? 'Scrubber locked (click to unlock)'
                : 'Lock scrubber to prevent scrubbing'
            }
            className={`shrink-0 rounded-md p-1 transition ${
              scrubberLocked
                ? 'bg-amber-500/20 text-amber-300 hover:bg-amber-500/30'
                : 'text-stone-500 hover:bg-stone-800/80 hover:text-stone-300'
            }`}
          >
            {scrubberLocked ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      {undoSeekState && (
        <div className="mt-1 flex items-center justify-center">
          <div className="inline-flex items-center gap-2 rounded-full border border-amber-500/35 bg-stone-900/95 px-2.5 py-0.5 text-[11px] text-stone-200 shadow-lg">
            <span className="font-mono tabular-nums text-stone-300">
              Jumped from {formatClock(undoSeekState.previousOverallSec)}
            </span>
            <button
              type="button"
              onClick={() => handleUndoSeek(onSeekOverall)}
              className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-2 py-0.5 font-semibold text-amber-300 transition hover:bg-amber-500/30"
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
              <X className="h-3 w-3" />
            </button>
          </div>
        </div>
      )}

      <div className="mt-1 flex items-center justify-between gap-2 text-[11px]">
        <span className="shrink-0 font-mono tabular-nums text-stone-400">
          {formatClock(scrubPreviewValue ?? scrubber.value)}
        </span>

        {hasChaptersOrTracks ? (
          <button
            type="button"
            onClick={onOpenChapters}
            title={`Open ${chapterHeading.toLowerCase()} list`}
            className="inline-flex min-w-0 items-center gap-1.5 rounded-lg border border-stone-700/70 bg-stone-900/75 px-2.5 py-0.5 text-stone-200 transition hover:bg-stone-800/85 hover:text-amber-300"
          >
            <span className="truncate font-medium">{centerLabel}</span>
            {scrubber.mode === 'chapter' && (
              <span className="shrink-0 rounded bg-amber-500/20 px-1.5 py-px text-[10px] font-semibold text-amber-300">
                Ch
              </span>
            )}
          </button>
        ) : (
          <span className="truncate text-stone-400">{centerLabel}</span>
        )}

        <span className="shrink-0 font-mono tabular-nums text-stone-400">
          -{formatClock(Math.max(0, (scrubber.max || 0) - (scrubPreviewValue ?? scrubber.value)))}
        </span>
      </div>
    </div>
  );
}
