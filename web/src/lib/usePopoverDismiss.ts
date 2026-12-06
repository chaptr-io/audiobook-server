import { type RefObject, useEffect } from 'react';

export interface UsePopoverDismissOptions {
  open: boolean;
  containerRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  extraRefs?: Array<RefObject<HTMLElement | null>>;
  returnFocusRef?: RefObject<HTMLElement | null>;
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

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
        returnFocusRef?.current?.focus();
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, containerRef, onClose, extraRefs, returnFocusRef]);
}
