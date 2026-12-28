import { Menu } from '@base-ui/react/menu';
import { ChevronDown, Loader2, Settings2 } from 'lucide-react';
import { type ReactNode, useRef, useState } from 'react';
import {
  getFloatingViewportPadding,
  handleMenuItemsKeyDown,
  usePopoverScrollMask,
} from '../../lib/floating-viewport';

export interface ToolbarMenuProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Visible trigger label (defaults to "Manage"). */
  label?: string;
  /** Accessible label for the trigger button. */
  ariaLabel?: string;
  /** Accessible label for the dropdown menu panel. */
  menuAriaLabel?: string;
  /** Tooltip title for the trigger button. */
  title?: string;
  /** Shows a spinning loader icon and highlighted state. */
  busy?: boolean;
  /** Shows highlighted state even when closed and not busy. */
  active?: boolean;
  /** Keep label & chevron visible on mobile viewports (default false: icon-only below sm). */
  alwaysShowLabel?: boolean;
  /** Optional width/max-width classes for the menu panel. */
  panelClassName?: string;
  children: ReactNode;
}

export interface ToolbarMenuSectionProps {
  label: string;
  /** Omit the top separator when this is the first visible section in the menu. */
  first?: boolean;
  /** Use rose accent styling for destructive sections (e.g. "Danger Zone"). */
  danger?: boolean;
}

export function ToolbarMenuSection({
  label,
  first = false,
  danger = false,
}: ToolbarMenuSectionProps) {
  return (
    <>
      {!first && <Menu.Separator className="my-1 border-t border-stone-800/90" />}
      <div
        role="presentation"
        className={`px-3 pb-1 pt-1.5 text-[10px] font-semibold uppercase tracking-wider ${
          danger ? 'text-rose-400/80' : 'text-stone-400'
        }`}
      >
        {label}
      </div>
    </>
  );
}

export function ToolbarMenu({
  open,
  onOpenChange,
  label = 'Manage',
  ariaLabel,
  menuAriaLabel,
  title,
  busy = false,
  active = false,
  alwaysShowLabel = false,
  panelClassName = 'w-72 max-w-[90vw]',
  children,
}: ToolbarMenuProps) {
  const popupRef = useRef<HTMLDivElement | null>(null);
  const [popupEl, setPopupEl] = useState<HTMLDivElement | null>(null);
  const scrollMaskStyle = usePopoverScrollMask(open, popupEl);

  const isHighlighted = open || busy || active;
  const resolvedAriaLabel = ariaLabel ?? title ?? label;
  const resolvedMenuLabel = menuAriaLabel ?? title ?? label;

  return (
    <div className="relative shrink-0">
      <Menu.Root open={open} onOpenChange={onOpenChange} modal={false}>
        <Menu.Trigger
          aria-label={resolvedAriaLabel}
          title={title ?? label}
          className={`inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60 ${
            alwaysShowLabel ? 'px-3' : 'w-9 sm:w-auto sm:px-3'
          } ${
            isHighlighted
              ? 'border-amber-500/40 bg-amber-500/15 text-amber-200'
              : 'border-stone-800 bg-stone-900 text-stone-300 hover:border-stone-700 hover:bg-stone-800/80 hover:text-stone-100'
          }`}
        >
          {busy ? (
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-amber-400 sm:h-3.5 sm:w-3.5" />
          ) : (
            <Settings2
              className={`h-4 w-4 shrink-0 sm:h-3.5 sm:w-3.5 ${
                isHighlighted ? 'text-amber-300' : 'text-stone-400'
              }`}
            />
          )}
          <span className={alwaysShowLabel ? undefined : 'hidden sm:inline'}>{label}</span>
          <ChevronDown
            className={`${alwaysShowLabel ? '' : 'hidden sm:inline '}h-3.5 w-3.5 shrink-0 transition-transform ${
              open
                ? 'rotate-180 text-amber-300'
                : busy || active
                  ? 'text-amber-300/80'
                  : 'text-stone-400'
            }`}
          />
        </Menu.Trigger>

        {open && (
          <Menu.Portal>
            <Menu.Positioner
              side="bottom"
              align="end"
              sideOffset={8}
              collisionPadding={getFloatingViewportPadding(8)}
              className="z-[64]"
            >
              <Menu.Popup
                ref={(el) => {
                  popupRef.current = el;
                  setPopupEl(el);
                }}
                style={scrollMaskStyle}
                onKeyDown={(e) => handleMenuItemsKeyDown(e, popupRef.current)}
                className={`animate-popover-in max-h-[var(--available-height)] overflow-y-auto rounded-xl border border-stone-700/80 bg-stone-900/95 py-1.5 theme-popover-shadow backdrop-blur-xl outline-none ${panelClassName}`}
              >
                <Menu.List aria-label={resolvedMenuLabel} className="outline-none">
                  {children}
                </Menu.List>
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        )}
      </Menu.Root>
    </div>
  );
}
