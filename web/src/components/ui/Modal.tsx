import { Dialog } from '@base-ui/react/dialog';
import { type ReactNode, useRef } from 'react';
import { useModalBackHandler } from '../../lib/useModalBackHandler';

export interface ModalProps {
  children: ReactNode;
  onClose?: () => void;
  /** Prevent closing via backdrop click, Escape key, or Back button (e.g. while saving). */
  disableClose?: boolean;
  /** 'dialog' centers on all viewports; 'sheet' anchors to the bottom on mobile (< sm) and centers on >= sm. */
  variant?: 'dialog' | 'sheet';
  /** Extra classes for the backdrop scrim element. */
  backdropClassName?: string;
  /** Extra classes for the viewport flex container wrapping the modal panel (padding/layout/visibility overrides). */
  viewportClassName?: string;
  /** Extra classes for the dialog panel (defaults include max-h-full w-full flex flex-col overflow-hidden). */
  panelClassName?: string;
  /** Optional aria-label or aria-labelledby for the dialog. */
  ariaLabel?: string;
  ariaLabelledBy?: string;
  /** Register with browser back-button modal history stack (default: true when onClose is provided). */
  handleBackButton?: boolean;
  /** Close when pressing Escape (default: true when onClose is provided). */
  closeOnEscape?: boolean;
  /** Close when clicking the backdrop (default: true when onClose is provided). */
  closeOnBackdropClick?: boolean;
}

export function Modal({
  children,
  onClose,
  disableClose = false,
  variant = 'dialog',
  backdropClassName = '',
  viewportClassName = '',
  panelClassName = '',
  ariaLabel,
  ariaLabelledBy,
  handleBackButton = true,
  closeOnEscape = true,
  closeOnBackdropClick = true,
}: ModalProps) {
  const pointerDownOnViewportRef = useRef(false);

  useModalBackHandler(() => onClose?.(), {
    enabled: Boolean(onClose) && handleBackButton,
    canClose: () => !disableClose,
  });

  const layoutClass =
    variant === 'sheet'
      ? 'modal-sheet-backdrop-safe items-end justify-center sm:items-center'
      : 'modal-backdrop-safe items-center justify-center';

  const hasCustomMaxHeight = /(?:^|\s)max-h-/.test(panelClassName);

  const handleOpenChange: Dialog.Root.Props['onOpenChange'] = (nextOpen, eventDetails) => {
    if (nextOpen) return;
    if (!onClose || disableClose) {
      eventDetails.cancel();
      return;
    }
    if (eventDetails.reason === 'escape-key' && !closeOnEscape) {
      eventDetails.cancel();
      return;
    }
    if (eventDetails.reason === 'outside-press' && !closeOnBackdropClick) {
      eventDetails.cancel();
      return;
    }
    onClose();
  };

  if (typeof document === 'undefined') {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        className={`ui-modal-dialog fixed inset-0 z-[62] flex h-dvh w-dvw bg-black/75 ${layoutClass} ${backdropClassName} ${viewportClassName}`.trim()}
      >
        <div
          className={`ui-modal-panel flex ${hasCustomMaxHeight ? '' : 'max-h-full '}w-full flex-col overflow-hidden ${panelClassName}`.trim()}
        >
          {children}
        </div>
      </div>
    );
  }

  return (
    <Dialog.Root open modal disablePointerDismissal onOpenChange={handleOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop
          className={`fixed inset-0 z-[62] bg-black/75 backdrop-blur-[4px] ${backdropClassName}`.trim()}
        />
        <Dialog.Viewport
          className={`ui-modal-dialog fixed inset-0 z-[62] flex h-dvh w-dvw overscroll-contain ${layoutClass} ${viewportClassName}`.trim()}
          onPointerDown={(e) => {
            pointerDownOnViewportRef.current = e.target === e.currentTarget;
          }}
          onPointerUp={(e) => {
            const startedOnBackdrop = pointerDownOnViewportRef.current;
            pointerDownOnViewportRef.current = false;
            if (
              startedOnBackdrop &&
              e.target === e.currentTarget &&
              onClose &&
              closeOnBackdropClick &&
              !disableClose
            ) {
              e.stopPropagation();
              onClose();
            }
          }}
        >
          <Dialog.Popup
            aria-label={ariaLabel}
            aria-labelledby={ariaLabelledBy}
            className={`ui-modal-panel flex ${hasCustomMaxHeight ? '' : 'max-h-full '}w-full flex-col overflow-hidden outline-none ${panelClassName}`.trim()}
            onPointerDown={(e) => e.stopPropagation()}
          >
            {children}
          </Dialog.Popup>
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
