import type { KeyboardEvent as ReactKeyboardEvent } from 'react';

const MENU_ITEM_SELECTOR =
  '[role="menuitem"]:not([disabled]):not([aria-disabled="true"]), [role="menuitemcheckbox"]:not([disabled]):not([aria-disabled="true"]), [role="menuitemradio"]:not([disabled]):not([aria-disabled="true"])';

export function getEnabledMenuItems(menuEl: HTMLElement | null): HTMLElement[] {
  if (!menuEl) return [];
  return Array.from(menuEl.querySelectorAll<HTMLElement>(MENU_ITEM_SELECTOR));
}

export function focusMenuItemByEdge(menuEl: HTMLElement | null, edge: 'first' | 'last'): void {
  const items = getEnabledMenuItems(menuEl);
  if (items.length === 0) return;
  const target = edge === 'last' ? items[items.length - 1] : items[0];
  target?.focus({ preventScroll: true });
}

/**
 * WAI-ARIA Menu keyboard navigation for floating menus (`ArrowDown`, `ArrowUp`, `Home`, `End`).
 */
export function handleMenuPanelKeyDown(
  e: ReactKeyboardEvent<HTMLElement>,
  menuEl: HTMLElement | null
): void {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') {
    return;
  }
  const items = getEnabledMenuItems(menuEl);
  if (items.length === 0) return;

  e.preventDefault();
  e.stopPropagation();

  const currentIdx = items.indexOf(document.activeElement as HTMLElement);
  let nextIdx = 0;
  if (e.key === 'Home') {
    nextIdx = 0;
  } else if (e.key === 'End') {
    nextIdx = items.length - 1;
  } else if (e.key === 'ArrowDown') {
    nextIdx = currentIdx < 0 ? 0 : (currentIdx + 1) % items.length;
  } else {
    nextIdx = currentIdx <= 0 ? items.length - 1 : currentIdx - 1;
  }
  items[nextIdx]?.focus({ preventScroll: true });
}
