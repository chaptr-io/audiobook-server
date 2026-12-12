import { type ReactNode, useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useModalBackHandler } from '../../lib/useModalBackHandler';

export interface ModalProps {
  children: ReactNode;
  onClose?: () => void;
  /** Prevent closing via backdrop click, Escape key, or Back button (e.g. while saving). */
  disableClose?: boolean;
  /**
   * @deprecated Native `<dialog>` uses the browser top layer so nested modals
   * automatically stack in open order without z-index overrides. Kept for backwards compatibility.
   */
  elevated?: boolean;
  /** 'dialog' centers on all viewports; 'sheet' anchors to the bottom on mobile (< sm) and centers on >= sm. */
  variant?: 'dialog' | 'sheet';
  /** Extra classes for the backdrop/dialog container. */
  backdropClassName?: string;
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
  panelClassName = '',
  ariaLabel,
  ariaLabelledBy,
  handleBackButton = true,
  closeOnEscape = true,
  closeOnBackdropClick = true,
}: ModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pointerDownOnBackdropRef = useRef(false);

  useModalBackHandler(() => onClose?.(), {
    enabled: Boolean(onClose) && handleBackButton,
    canClose: () => !disableClose,
  });

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (!dialog.open) {
      if (typeof dialog.showModal === 'function') {
        dialog.showModal();
      } else {
        dialog.setAttribute('open', '');
      }
    }

    return () => {
      if (dialog.open) {
        if (typeof dialog.close === 'function') {
          dialog.close();
        } else {
          dialog.removeAttribute('open');
        }
      }
    };
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleCancel = (e: Event) => {
      // Keep React as the single source of truth for closing/unmounting.
      e.preventDefault();
      if (onClose && closeOnEscape && !disableClose) {
        onClose();
      }
    };

    dialog.addEventListener('cancel', handleCancel);
    return () => dialog.removeEventListener('cancel', handleCancel);
  }, [onClose, closeOnEscape, disableClose]);

  const layoutClass =
    variant === 'sheet'
      ? 'modal-sheet-backdrop-safe items-end justify-center sm:items-center'
      : 'modal-backdrop-safe items-center justify-center';

  const content = (
    <dialog
      ref={dialogRef}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      className={`ui-modal-dialog fixed inset-0 m-0 h-dvh max-h-none w-dvw max-w-none border-0 bg-transparent p-0 text-inherit ${layoutClass} ${backdropClassName}`.trim()}
      onPointerDown={(e) => {
        pointerDownOnBackdropRef.current = e.target === e.currentTarget;
      }}
      onPointerUp={(e) => {
        const startedOnBackdrop = pointerDownOnBackdropRef.current;
        pointerDownOnBackdropRef.current = false;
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
      <div
        className={`ui-modal-panel flex max-h-full w-full flex-col overflow-hidden ${panelClassName}`.trim()}
        onPointerDown={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </dialog>
  );

  if (typeof document === 'undefined') {
    return content;
  }

  return createPortal(content, document.body);
}
