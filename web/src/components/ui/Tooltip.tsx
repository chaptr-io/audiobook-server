import { Tooltip as BaseTooltip } from '@base-ui/react/tooltip';
import { type ReactElement, type ReactNode, useState } from 'react';
import { useFloatingViewportPadding } from '../../lib/floating-viewport';

export interface TooltipProps {
  /** Text or JSX shown inside the floating tooltip popup. */
  content: ReactNode;
  /** Interactive trigger element (must forward ref and spread props). */
  children: ReactElement;
  side?: 'top' | 'bottom' | 'left' | 'right';
  align?: 'start' | 'center' | 'end';
  sideOffset?: number;
  disabled?: boolean;
  className?: string;
}

export function Tooltip({
  content,
  children,
  side = 'top',
  align = 'center',
  sideOffset = 6,
  disabled = false,
  className = '',
}: TooltipProps) {
  const [open, setOpen] = useState(false);
  const collisionPadding = useFloatingViewportPadding(open, 8);

  if (disabled || content === null || content === undefined || content === '') {
    return children;
  }

  return (
    <BaseTooltip.Root open={open} onOpenChange={setOpen} disabled={disabled}>
      <BaseTooltip.Trigger render={children} />
      <BaseTooltip.Portal>
        <BaseTooltip.Positioner
          side={side}
          align={align}
          sideOffset={sideOffset}
          collisionPadding={collisionPadding}
          className="z-[64]"
        >
          <BaseTooltip.Popup
            className={`animate-popover-in pointer-events-none max-w-xs rounded-lg border border-stone-700/80 bg-stone-900/95 px-2.5 py-1 text-[11px] font-medium text-stone-100 theme-popover-shadow ${className}`.trim()}
          >
            {content}
          </BaseTooltip.Popup>
        </BaseTooltip.Positioner>
      </BaseTooltip.Portal>
    </BaseTooltip.Root>
  );
}
