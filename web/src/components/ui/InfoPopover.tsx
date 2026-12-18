import { Info, X } from 'lucide-react';
import { type ReactNode, useCallback, useId, useRef, useState } from 'react';
import { usePopoverDismiss } from '../../lib/usePopoverDismiss';
import { usePopoverPosition } from '../../lib/usePopoverPosition';

export interface InfoPopoverProps {
  /** Accessible label and tooltip for the info icon trigger button. */
  label: string;
  /** Heading displayed at the top of the popover. */
  title: string;
  /** Body content rendered inside the popover. */
  children: ReactNode;
  align?: 'left' | 'right';
  side?: 'bottom' | 'top';
  className?: string;
  buttonClassName?: string;
}

export function InfoPopover({
  label,
  title,
  children,
  align = 'left',
  side = 'bottom',
  className = '',
  buttonClassName = '',
}: InfoPopoverProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLSpanElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const panelId = useId();
  const titleId = useId();

  const close = useCallback(() => setOpen(false), []);

  const popoverStyle = usePopoverPosition({
    open,
    anchorRef: containerRef,
    panelRef,
    align,
    side,
    offset: 6,
    topLayer: true,
  });

  usePopoverDismiss({
    open,
    containerRef,
    extraRefs: [panelRef],
    onClose: close,
    returnFocusRef: triggerRef,
  });

  return (
    <span ref={containerRef} className={`relative inline-flex items-center ${className}`.trim()}>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        aria-haspopup="dialog"
        title={label}
        className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60 ${
          open ? 'text-amber-400' : 'text-stone-500 hover:text-stone-300'
        } ${buttonClassName}`.trim()}
      >
        <Info className="h-3.5 w-3.5" aria-hidden="true" />
      </button>

      {open && (
        <div
          ref={panelRef}
          id={panelId}
          role="dialog"
          aria-labelledby={titleId}
          style={popoverStyle}
          className="theme-popover-shadow z-50 w-72 max-w-[calc(100vw-1rem)] overflow-y-auto rounded-xl border border-stone-800 bg-stone-900 p-3 text-left font-normal normal-case tracking-normal text-stone-300"
        >
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Info className="h-3.5 w-3.5 shrink-0 text-amber-400" aria-hidden="true" />
              <p id={titleId} className="text-xs font-semibold text-stone-100">
                {title}
              </p>
            </div>
            <button
              type="button"
              onClick={close}
              aria-label={`Close ${title} info`}
              className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-stone-400 transition hover:bg-stone-800 hover:text-stone-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
          <div className="space-y-1.5 text-xs leading-relaxed text-stone-300">{children}</div>
        </div>
      )}
    </span>
  );
}
