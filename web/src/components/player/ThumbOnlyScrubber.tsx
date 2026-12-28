import { useCallback, useEffect, useRef, useState } from 'react';

export const DEFAULT_SCRUB_CANCEL_DISTANCE_PX = 72;

export function clampScrubValue(value: number, max: number, step = 0.5): number {
  const safeMax = Number.isFinite(max) && max > 0 ? max : 0;
  if (safeMax <= 0 || !Number.isFinite(value)) return 0;
  const clamped = Math.max(0, Math.min(safeMax, value));
  if (!Number.isFinite(step) || step <= 0) return clamped;
  const snapped = Math.round(clamped / step) * step;
  return Math.max(0, Math.min(safeMax, snapped));
}

export function computeScrubValueFromClientX(
  clientX: number,
  rectLeft: number,
  rectWidth: number,
  max: number,
  step = 0.5
): number {
  if (!Number.isFinite(rectWidth) || rectWidth <= 0) return 0;
  const ratio = (clientX - rectLeft) / rectWidth;
  const clampedRatio = Math.max(0, Math.min(1, ratio));
  return clampScrubValue(clampedRatio * max, max, step);
}

export function isVerticalDragCancelled(
  clientY: number,
  rectTop: number,
  rectHeight: number,
  thresholdPx = DEFAULT_SCRUB_CANCEL_DISTANCE_PX
): boolean {
  const centerY = rectTop + rectHeight / 2;
  return Math.abs(clientY - centerY) > thresholdPx;
}

export function shouldShowWavyTrack(isPlaying: boolean, locked: boolean, percent: number): boolean {
  return isPlaying && !locked && Number.isFinite(percent) && percent > 0;
}

export interface ThumbOnlyScrubberProps {
  id?: string;
  value: number;
  max: number;
  step?: number;
  locked?: boolean;
  isPlaying?: boolean;
  skipBadgeLabel?: string | null;
  ariaLabel: string;
  ariaValueText?: string;
  onCommit: (value: number) => void;
  onPreviewChange?: (value: number | null) => void;
  className?: string;
}

export function ThumbOnlyScrubber({
  id,
  value,
  max,
  step = 0.5,
  locked = false,
  isPlaying = false,
  skipBadgeLabel = null,
  ariaLabel,
  ariaValueText,
  onCommit,
  onPreviewChange,
  className = '',
}: ThumbOnlyScrubberProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const dragTrackRectRef = useRef<DOMRect | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const draftValueRef = useRef<number | null>(null);
  const isCancelledRef = useRef(false);

  const [isDragging, setIsDragging] = useState(false);
  const [isCancelled, setIsCancelled] = useState(false);
  const [draftValue, setDraftValue] = useState<number | null>(null);
  const lastSkipBadgeLabelRef = useRef<string | null>(null);
  if (skipBadgeLabel) {
    lastSkipBadgeLabelRef.current = skipBadgeLabel;
  }
  const showSkipBadge = Boolean(skipBadgeLabel) && !isDragging;
  const renderedSkipBadgeLabel = skipBadgeLabel ?? lastSkipBadgeLabelRef.current;

  const safeMax = Number.isFinite(max) && max > 0 ? max : 1;
  const clampedLiveValue = Math.max(0, Math.min(safeMax, Number.isFinite(value) ? value : 0));
  const displayValue =
    isDragging && !isCancelled && draftValue !== null ? draftValue : clampedLiveValue;
  const percent = safeMax > 0 ? Math.max(0, Math.min(100, (displayValue / safeMax) * 100)) : 0;

  useEffect(() => {
    return () => {
      if (activePointerIdRef.current !== null) {
        onPreviewChange?.(null);
      }
    };
  }, [onPreviewChange]);

  const handleThumbPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (locked) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.stopPropagation();
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);

      const initial = clampScrubValue(clampedLiveValue, safeMax, step);
      dragTrackRectRef.current = trackRef.current?.getBoundingClientRect() ?? null;
      activePointerIdRef.current = e.pointerId;
      draftValueRef.current = initial;
      isCancelledRef.current = false;

      setIsDragging(true);
      setIsCancelled(false);
      setDraftValue(initial);
      onPreviewChange?.(initial);
    },
    [locked, clampedLiveValue, safeMax, step, onPreviewChange]
  );

  const handleThumbPointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (activePointerIdRef.current !== e.pointerId) return;
      e.stopPropagation();

      const track = trackRef.current;
      if (!track) return;
      const rect = dragTrackRectRef.current ?? track.getBoundingClientRect();
      dragTrackRectRef.current = rect;

      if (isVerticalDragCancelled(e.clientY, rect.top, rect.height)) {
        if (!isCancelledRef.current) {
          isCancelledRef.current = true;
          setIsCancelled(true);
          onPreviewChange?.(null);
        }
        return;
      }

      const nextVal = computeScrubValueFromClientX(e.clientX, rect.left, rect.width, safeMax, step);
      isCancelledRef.current = false;
      draftValueRef.current = nextVal;
      setIsCancelled(false);
      setDraftValue(nextVal);
      onPreviewChange?.(nextVal);
    },
    [safeMax, step, onPreviewChange]
  );

  const finishDrag = useCallback(
    (e: React.PointerEvent<HTMLDivElement>, shouldCommit: boolean) => {
      if (activePointerIdRef.current !== e.pointerId) return;
      e.stopPropagation();

      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }

      const finalValue = draftValueRef.current;
      const wasCancelled = isCancelledRef.current;

      activePointerIdRef.current = null;
      dragTrackRectRef.current = null;
      draftValueRef.current = null;
      isCancelledRef.current = false;

      setIsDragging(false);
      setIsCancelled(false);
      setDraftValue(null);
      onPreviewChange?.(null);

      if (shouldCommit && !wasCancelled && finalValue !== null) {
        onCommit(finalValue);
      }
    },
    [onCommit, onPreviewChange]
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (locked) return;
      let nextVal: number | null = null;
      const smallStep = 5;
      const largeStep = 30;

      switch (e.key) {
        case 'ArrowLeft':
        case 'ArrowDown':
          nextVal = clampScrubValue(clampedLiveValue - smallStep, safeMax, step);
          break;
        case 'ArrowRight':
        case 'ArrowUp':
          nextVal = clampScrubValue(clampedLiveValue + smallStep, safeMax, step);
          break;
        case 'PageDown':
          nextVal = clampScrubValue(clampedLiveValue - largeStep, safeMax, step);
          break;
        case 'PageUp':
          nextVal = clampScrubValue(clampedLiveValue + largeStep, safeMax, step);
          break;
        case 'Home':
          nextVal = 0;
          break;
        case 'End':
          nextVal = safeMax;
          break;
        default:
          return;
      }

      e.preventDefault();
      e.stopPropagation();
      onCommit(nextVal);
    },
    [locked, clampedLiveValue, safeMax, step, onCommit]
  );

  const showWave = shouldShowWavyTrack(isPlaying, locked, percent);

  return (
    <div
      id={id}
      ref={trackRef}
      role="slider"
      tabIndex={locked ? -1 : 0}
      aria-label={ariaLabel}
      aria-disabled={locked || undefined}
      aria-valuemin={0}
      aria-valuemax={safeMax}
      aria-valuenow={Math.round(displayValue)}
      aria-valuetext={ariaValueText}
      data-wavy={showWave ? 'true' : 'false'}
      onKeyDown={handleKeyDown}
      className={`relative z-10 flex h-5 w-full select-none items-center focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70 focus-visible:ring-offset-2 focus-visible:ring-offset-stone-950 ${className}`}
    >
      {/* Track (intentionally non-interactive so stray taps never scrub) */}
      <div className="pointer-events-none relative flex h-3 w-full items-center">
        {/* Active left segment (wavy when playing & unlocked, flat pill when paused/locked) */}
        <div
          className="relative flex h-3 items-center overflow-hidden"
          style={{ width: `max(0px, calc(${percent}% - 5px))` }}
        >
          <div
            aria-hidden="true"
            className={`h-[5px] w-full rounded-full transition-opacity duration-200 ${
              locked ? 'bg-amber-500/50' : 'bg-amber-500'
            } ${showWave ? 'opacity-0' : 'opacity-100'}`}
          />
          <div
            aria-hidden="true"
            className={`m3-wavy-line pointer-events-none absolute left-0 top-1/2 -translate-y-1/2 transition-opacity duration-200 ${
              showWave ? 'opacity-100' : 'opacity-0'
            }`}
            style={{ animationPlayState: showWave ? 'running' : 'paused' }}
          />
        </div>

        {/* Inactive right segment with M3E gap after the vertical handle */}
        <div
          aria-hidden="true"
          className="absolute right-0 top-1/2 h-[5px] -translate-y-1/2 rounded-full bg-stone-800"
          style={{ left: `min(100%, calc(${percent}% + 5px))` }}
        />
      </div>

      {/* Vertical-bar M3E handle with generous invisible hit target for easy intentional dragging */}
      <div
        role="presentation"
        onPointerDown={handleThumbPointerDown}
        onPointerMove={handleThumbPointerMove}
        onPointerUp={(e) => finishDrag(e, true)}
        onPointerCancel={(e) => finishDrag(e, false)}
        onTouchStart={(e) => e.stopPropagation()}
        className={`group absolute top-1/2 flex h-10 w-10 -translate-x-1/2 -translate-y-1/2 touch-none items-center justify-center ${
          locked ? 'cursor-not-allowed' : 'cursor-grab active:cursor-grabbing'
        }`}
        style={{ left: `${percent}%` }}
      >
        <span
          className={`block rounded-full bg-amber-500 transition-[width,height,opacity,transform] duration-150 ${
            showSkipBadge
              ? 'h-[18px] w-[4px] scale-75 opacity-0'
              : locked
                ? 'h-3 w-[3.5px] opacity-60'
                : isDragging && !isCancelled
                  ? 'h-[22px] w-[5px]'
                  : 'h-[18px] w-[4px] group-hover:h-[20px] group-hover:w-[4.5px]'
          }`}
          style={{
            backgroundColor: 'var(--theme-accent, var(--color-amber-500))',
          }}
        />
      </div>

      {/* YouTube-style skip delta pill anchored to the thumb and clamped within track bounds */}
      {renderedSkipBadgeLabel && (
        <span
          aria-live="polite"
          aria-hidden={!showSkipBadge || undefined}
          data-skip-badge={showSkipBadge ? 'visible' : 'hidden'}
          style={{
            left: `clamp(28px, ${percent}%, calc(100% - 28px))`,
          }}
          className={`pointer-events-none absolute top-1/2 z-20 inline-flex h-[22px] min-w-[44px] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-amber-500 px-2 font-mono text-[11px] font-bold leading-none tabular-nums text-stone-950 shadow-md shadow-amber-500/25 transition-[opacity,transform] duration-150 ${
            showSkipBadge ? 'scale-100 opacity-100' : 'scale-75 opacity-0'
          }`}
        >
          {renderedSkipBadgeLabel}
        </span>
      )}
    </div>
  );
}
