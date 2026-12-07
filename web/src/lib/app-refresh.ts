import { useEffect, useRef } from 'react';

export type AppRefreshHandler = () => void | Promise<void>;

const handlers = new Set<AppRefreshHandler>();

export function registerAppRefreshHandler(handler: AppRefreshHandler): () => void {
  handlers.add(handler);
  return () => {
    handlers.delete(handler);
  };
}

export async function triggerAppRefresh(options?: { timeoutMs?: number }): Promise<boolean> {
  if (handlers.size === 0) {
    return false;
  }

  const timeoutMs = options?.timeoutMs ?? 8000;
  const tasks = Array.from(handlers).map((handler) => Promise.resolve().then(() => handler()));

  const allSettled = Promise.allSettled(tasks).then(() => undefined);

  if (timeoutMs <= 0) {
    await allSettled;
    return true;
  }

  let timer: ReturnType<typeof globalThis.setTimeout> | null = null;
  try {
    await Promise.race([
      allSettled,
      new Promise<void>((resolve) => {
        timer = globalThis.setTimeout(resolve, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== null) {
      globalThis.clearTimeout(timer);
    }
  }

  return true;
}

export function useAppRefresh(handler: AppRefreshHandler, enabled = true): void {
  const handlerRef = useRef(handler);
  handlerRef.current = handler;

  useEffect(() => {
    if (!enabled) return;
    return registerAppRefreshHandler(() => handlerRef.current());
  }, [enabled]);
}
