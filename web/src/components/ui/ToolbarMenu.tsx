import { useMergeRefs } from '@floating-ui/react';
import { ChevronDown, Loader2, Settings2 } from 'lucide-react';
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useRef,
} from 'react';
import { focusMenuItemByEdge, handleMenuPanelKeyDown } from '../../lib/menu-keyboard';
import { useFloatingPopover } from '../../lib/useFloatingPopover';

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
      {!first && <div role="separator" className="my-1 border-t border-stone-800/90" />}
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
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const pendingFocusEdgeRef = useRef<'first' | 'last' | null>(null);
  const menuId = useId();

  const { refs, floatingStyles, getReferenceProps, getFloatingProps } = useFloatingPopover({
    open,
    onOpenChange,
    align: 'right',
    side: 'bottom',
    offset: 8,
    returnFocusRef: triggerRef,
  });
  const mergedMenuRef = useMergeRefs([refs.setFloating, menuRef]);

  useEffect(() => {
    if (!open || !pendingFocusEdgeRef.current) return;
    const edge = pendingFocusEdgeRef.current;
    pendingFocusEdgeRef.current = null;
    window.requestAnimationFrame(() => focusMenuItemByEdge(menuRef.current, edge));
  }, [open]);

  const handleTriggerKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const edge = e.key === 'ArrowUp' ? 'last' : 'first';
      if (open) {
        focusMenuItemByEdge(menuRef.current, edge);
      } else {
        pendingFocusEdgeRef.current = edge;
        onOpenChange(true);
      }
    }
  };

  const isHighlighted = open || busy || active;
  const resolvedAriaLabel = ariaLabel ?? title ?? label;
  const resolvedMenuLabel = menuAriaLabel ?? title ?? label;

  return (
    <div ref={refs.setReference} {...getReferenceProps()} className="relative shrink-0">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={resolvedAriaLabel}
        title={title ?? label}
        onClick={() => onOpenChange(!open)}
        onKeyDown={handleTriggerKeyDown}
        className={`inline-flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border text-xs font-medium transition ${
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
      </button>

      {open && (
        <div
          id={menuId}
          ref={mergedMenuRef}
          role="menu"
          aria-label={resolvedMenuLabel}
          style={floatingStyles}
          {...getFloatingProps({
            onKeyDown: (e) => handleMenuPanelKeyDown(e, menuRef.current),
          })}
          className={`animate-popover-in z-40 overflow-y-auto rounded-xl border border-stone-700/80 bg-stone-900/95 py-1.5 theme-popover-shadow backdrop-blur-xl ${panelClassName}`}
        >
          {children}
        </div>
      )}
    </div>
  );
}
