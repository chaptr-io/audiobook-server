import { Popover } from '@base-ui/react/popover';
import { Info, X } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import {
  getFloatingViewportPadding,
  mapHorizontalAlign,
  usePopoverScrollMask,
} from '../../lib/floating-viewport';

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
  const [popupEl, setPopupEl] = useState<HTMLDivElement | null>(null);
  const scrollMaskStyle = usePopoverScrollMask(open, popupEl);

  return (
    <span className={`relative inline-flex items-center ${className}`.trim()}>
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger
          aria-label={label}
          title={label}
          className={`inline-flex h-6 w-6 -m-1 shrink-0 cursor-pointer items-center justify-center rounded-full transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60 ${
            open ? 'text-amber-400' : 'text-stone-400 hover:text-stone-200'
          } ${buttonClassName}`.trim()}
        >
          <Info className="h-3.5 w-3.5" aria-hidden="true" />
        </Popover.Trigger>

        {open && (
          <Popover.Portal>
            <Popover.Positioner
              side={side}
              align={mapHorizontalAlign(align)}
              sideOffset={6}
              collisionPadding={getFloatingViewportPadding(8)}
              className="z-[64]"
            >
              <Popover.Popup
                ref={setPopupEl}
                style={scrollMaskStyle}
                className="animate-popover-in theme-popover-shadow m-0 max-h-[var(--available-height)] w-72 max-w-[calc(100vw-1rem)] overflow-y-auto rounded-xl border border-stone-800 bg-stone-900 p-3 text-left font-normal normal-case tracking-normal text-stone-300 outline-none"
              >
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Info className="h-3.5 w-3.5 shrink-0 text-amber-400" aria-hidden="true" />
                    <Popover.Title className="text-xs font-semibold text-stone-100">
                      {title}
                    </Popover.Title>
                  </div>
                  <Popover.Close
                    aria-label={`Close ${title} info`}
                    className="inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-stone-400 transition hover:bg-stone-800 hover:text-stone-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </Popover.Close>
                </div>
                <div className="space-y-1.5 text-xs leading-relaxed text-stone-300">{children}</div>
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        )}
      </Popover.Root>
    </span>
  );
}
