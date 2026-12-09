import { type ReactNode, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useModalBackHandler } from '../../lib/useModalBackHandler';

export interface ModalProps {
  children: ReactNode;
  onClose?: () => void;
  /** Prevent closing via backdrop click, Escape key, or Back button (e.g. while saving). */
  disableClose?: boolean;
  /** Use elevated z-index (z-[60]) for nested or confirmation modals above standard z-50 modals. */
  elevated?: boolean;
  /** 'dialog' centers on all viewports; 'sheet' anchors to the bottom on mobile (< sm) and centers on >= sm. */
  variant?: 'dialog' | 'sheet';
  /** Extra classes for the backdrop overlay. */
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
  elevated = false,
  variant = 'dialog',
  backdropClassName = '',
  panelClassName = '',
  ariaLabel,
  ariaLabelledBy,
  handleBackButton = true,
  closeOnEscape = true,
  closeOnBackdropClick = true,
}: ModalProps) {
  useModalBackHandler(() => onClose?.(), {
    enabled: Boolean(onClose) && handleBackButton,
    canClose: () => !disableClose,
  });

  useEffect(() => {
    if (!onClose || !closeOnEscape) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !disableClose) {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, closeOnEscape, disableClose]);

  const zIndexClass = elevated ? 'z-[60]' : 'z-50';
  const layoutClass =
    variant === 'sheet'
      ? 'modal-sheet-backdrop-safe items-end justify-center sm:items-center'
      : 'modal-backdrop-safe items-center justify-center';

  const content = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      className={`fixed inset-0 ${zIndexClass} flex bg-black/75 backdrop-blur-sm ${layoutClass} ${backdropClassName}`.trim()}
      onClick={(e) => {
        e.stopPropagation();
        if (onClose && closeOnBackdropClick && !disableClose && e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        className={`flex max-h-full w-full flex-col overflow-hidden ${panelClassName}`.trim()}
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  );

  if (typeof document === 'undefined') {
    return content;
  }

  return createPortal(content, document.body);
}
