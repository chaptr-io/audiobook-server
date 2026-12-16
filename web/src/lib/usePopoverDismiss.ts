import { type RefObject, useEffect } from 'react';

export interface UsePopoverDismissOptions {
  open: boolean;
  containerRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  extraRefs?: Array<RefObject<HTMLElement | null>>;
  returnFocusRef?: RefObject<HTMLElement | null>;
}

const escapeStack: Array<() => void> = [];
let escapeListenerAttached = false;

function handleGlobalEscape(e: KeyboardEvent) {
  if (e.key !== 'Escape' || escapeStack.length === 0) return;
  const topHandler = escapeStack[escapeStack.length - 1];
  if (!topHandler) return;
  e.preventDefault();
  e.stopPropagation();
  topHandler();
}

function registerEscapeHandler(handler: () => void): () => void {
  escapeStack.push(handler);
  if (!escapeListenerAttached) {
    document.addEventListener('keydown', handleGlobalEscape, true);
    escapeListenerAttached = true;
  }
  return () => {
    const idx = escapeStack.lastIndexOf(handler);
    if (idx !== -1) {
      escapeStack.splice(idx, 1);
    }
    if (escapeStack.length === 0 && escapeListenerAttached) {
      document.removeEventListener('keydown', handleGlobalEscape, true);
      escapeListenerAttached = false;
    }
  };
}

export function usePopoverDismiss({
  open,
  containerRef,
  onClose,
  extraRefs,
  returnFocusRef,
}: UsePopoverDismissOptions) {
  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (containerRef.current?.contains(target)) return;
      if (extraRefs?.some((ref) => ref.current?.contains(target))) return;
      onClose();
    };

    const unregisterEscape = registerEscapeHandler(() => {
      onClose();
      returnFocusRef?.current?.focus({ preventScroll: true });
    });

    document.addEventListener('pointerdown', handlePointerDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      unregisterEscape();
    };
  }, [open, containerRef, onClose, extraRefs, returnFocusRef]);
}
