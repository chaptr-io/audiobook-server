type ToastDismissHandler = () => void;

let activeDismissHandler: ToastDismissHandler | null = null;

export function registerToastDismissHandler(handler: ToastDismissHandler | null): () => void {
  activeDismissHandler = handler;
  return () => {
    if (activeDismissHandler === handler) {
      activeDismissHandler = null;
    }
  };
}

export function dismissAllToasts(): void {
  activeDismissHandler?.();
}
