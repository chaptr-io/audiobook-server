import { AlertCircle, ListChecks, Loader2 } from 'lucide-react';
import { type ReactNode, useEffect, useId, useRef } from 'react';
import type { ToastTraySummary } from '../../lib/toast-stack';
import { useModalBackHandler } from '../../lib/useModalBackHandler';
import { usePopoverPosition } from '../../lib/usePopoverPosition';
import { useSwipeUpToDismiss } from '../../lib/useSwipeUpToDismiss';

export interface HeaderTasksButtonProps {
  summary: ToastTraySummary;
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
  children: ReactNode;
}

const RING_RADIUS = 7;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
const TASKS_POPOVER_MAX_HEIGHT_PX = 560;

export function HeaderTasksButton({
  summary,
  open,
  onToggle,
  onClose,
  children,
}: HeaderTasksButtonProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const panelId = useId();

  useModalBackHandler(onClose, { enabled: open });
  useSwipeUpToDismiss({ enabled: open, panelRef, anchorRef: triggerRef, onDismiss: onClose });

  const popoverStyle = usePopoverPosition({
    open,
    anchorRef: containerRef,
    panelRef,
    align: 'right',
    side: 'bottom',
    offset: 6,
    maxHeightCap: TASKS_POPOVER_MAX_HEIGHT_PX,
    recomputeKey: `${summary.totalCount}:${summary.badgeCount}:${summary.runningCount}:${summary.queuedCount}:${summary.pausedCount}:${summary.errorCount}`,
  });

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (e: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        onCloseRef.current();
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onCloseRef.current();
        triggerRef.current?.focus();
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const isRunning = summary.runningCount > 0 || summary.queuedCount > 0;
  const hasErrors = summary.errorCount > 0;

  const buttonTone = open
    ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
    : hasErrors
      ? 'border-rose-500/40 bg-rose-500/10 text-rose-300 hover:border-rose-400/60 hover:text-rose-200'
      : isRunning
        ? 'border-amber-500/40 bg-amber-500/10 text-amber-300 hover:border-amber-400/60 hover:text-amber-200'
        : 'theme-accent-2-button hover:brightness-110';

  const statusParts: string[] = [];
  if (summary.runningCount > 0) {
    statusParts.push(
      summary.aggregatePercent !== null
        ? `${summary.runningCount} running (${summary.aggregatePercent}%)`
        : `${summary.runningCount} running`
    );
  }
  if (summary.queuedCount > 0) {
    statusParts.push(`${summary.queuedCount} queued`);
  }
  if (summary.pausedCount > 0) {
    statusParts.push(`${summary.pausedCount} paused`);
  }
  if (summary.finishedCount > 0) {
    statusParts.push(`${summary.finishedCount} finished`);
  }
  if (hasErrors) {
    statusParts.push(`${summary.errorCount} with errors`);
  }
  const titleText = `Tasks — ${statusParts.join(', ')}`;

  const desktopLabel = isRunning
    ? summary.aggregatePercent !== null
      ? summary.badgeCount > 1
        ? `${summary.aggregatePercent}% (${summary.badgeCount})`
        : `${summary.aggregatePercent}%`
      : summary.runningCount > 0
        ? `${summary.runningCount} running`
        : `${summary.queuedCount} queued`
    : summary.badgeCount > 0
      ? `${summary.badgeCount} ${summary.badgeCount === 1 ? 'task' : 'tasks'}`
      : 'Tasks';

  const ringOffset =
    summary.aggregatePercent !== null
      ? RING_CIRCUMFERENCE * (1 - summary.aggregatePercent / 100)
      : RING_CIRCUMFERENCE;

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        aria-label={titleText}
        title={titleText}
        className={`relative inline-flex h-9 w-9 items-center justify-center gap-1.5 rounded-xl border text-xs font-medium transition sm:w-auto sm:px-3 ${buttonTone}`}
      >
        {isRunning && (
          <span
            className="animate-tasks-border-breathe pointer-events-none absolute -inset-px rounded-[inherit] border border-current"
            aria-hidden="true"
          />
        )}
        {isRunning ? (
          summary.aggregatePercent !== null ? (
            <svg
              viewBox="0 0 20 20"
              className="h-4 w-4 shrink-0 -rotate-90 sm:h-3.5 sm:w-3.5"
              aria-hidden="true"
            >
              <circle
                cx="10"
                cy="10"
                r={RING_RADIUS}
                fill="none"
                stroke="currentColor"
                strokeOpacity="0.25"
                strokeWidth="2.5"
              />
              <circle
                cx="10"
                cy="10"
                r={RING_RADIUS}
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeDasharray={RING_CIRCUMFERENCE}
                strokeDashoffset={ringOffset}
                className="animate-tasks-arc-pulse transition-[stroke-dashoffset] duration-300"
              />
              <circle
                cx="10"
                cy="10"
                r="2.1"
                fill="currentColor"
                className="animate-tasks-dot-pulse"
              />
            </svg>
          ) : (
            <Loader2 className="h-4 w-4 shrink-0 motion-safe:animate-spin sm:h-3.5 sm:w-3.5" />
          )
        ) : hasErrors ? (
          <AlertCircle className="h-4 w-4 shrink-0 sm:h-3.5 sm:w-3.5" />
        ) : (
          <ListChecks className="h-4 w-4 shrink-0 sm:h-3.5 sm:w-3.5" />
        )}

        <span className="hidden tabular-nums sm:inline">{desktopLabel}</span>

        {isRunning && hasErrors && (
          <span
            className="hidden h-1.5 w-1.5 rounded-full bg-rose-400 sm:inline-block"
            aria-hidden="true"
          />
        )}

        {summary.badgeCount > 0 && (
          <span
            className={`absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold tabular-nums text-stone-950 sm:hidden ${
              hasErrors ? 'bg-rose-400' : isRunning ? 'bg-amber-400' : 'theme-accent-2-solid'
            }`}
            aria-hidden="true"
          >
            {summary.badgeCount > 9 ? '9+' : summary.badgeCount}
          </span>
        )}
      </button>

      {open && (
        <div
          id={panelId}
          ref={panelRef}
          role="region"
          aria-label="Background tasks"
          style={popoverStyle}
          className={`${popoverStyle.visibility === 'hidden' ? '' : 'animate-popover-in '}absolute z-40 flex w-[min(24rem,calc(100vw-1rem))] flex-col overflow-hidden overscroll-contain rounded-2xl border border-stone-800/90 bg-stone-950/95 theme-popover-shadow backdrop-blur-md`}
        >
          {children}
          <div
            data-swipe-dismiss-handle
            aria-hidden="true"
            className="flex shrink-0 touch-none items-center justify-center border-t border-stone-800/60 py-1.5 sm:hidden"
          >
            <span className="h-1 w-9 rounded-full bg-stone-600/70" />
          </div>
        </div>
      )}
    </div>
  );
}
