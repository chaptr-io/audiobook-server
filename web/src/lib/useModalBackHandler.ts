import { useEffect, useRef } from 'react';
import { getModalHistoryManager } from './modal-history';

export interface UseModalBackHandlerOptions {
  enabled?: boolean;
  canClose?: () => boolean;
}

/**
 * Registers an open modal on the browser history stack so pressing Back closes it.
 */
export function useModalBackHandler(
  onClose: () => void,
  options?: UseModalBackHandlerOptions
): void {
  const enabled = options?.enabled ?? true;
  const onCloseRef = useRef(onClose);
  const canCloseRef = useRef(options?.canClose);
  onCloseRef.current = onClose;
  canCloseRef.current = options?.canClose;

  useEffect(() => {
    if (!enabled) return;
    const manager = getModalHistoryManager();
    if (!manager) return;

    const registration = manager.register({
      onClose: () => onCloseRef.current(),
      canClose: () => (canCloseRef.current ? canCloseRef.current() : true),
    });

    return () => {
      registration.unregister();
    };
  }, [enabled]);
}
