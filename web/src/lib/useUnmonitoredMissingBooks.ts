import { useCallback, useEffect, useState } from 'react';
import { api } from './api';
import { getMissingBookUnmonitorKey, type MissingSeriesBookItem } from './series-missing';

const UNMONITORED_CHANGED_EVENT = 'audiobook-unmonitored-missing-changed';

export function useUnmonitoredMissingBooks() {
  const [unmonitoredKeys, setUnmonitoredKeys] = useState<Set<string>>(() => new Set());
  const [togglingKey, setTogglingKey] = useState<string | null>(null);

  const reload = useCallback(async (signal?: AbortSignal) => {
    try {
      const res = await api.getUnmonitoredMissingBooks(signal);
      if (signal?.aborted) return;
      setUnmonitoredKeys(new Set(res.keys));
    } catch {
      // Preserve existing state on transient/offline errors
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void reload(controller.signal);
    const onChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ keys?: string[] }>).detail;
      if (Array.isArray(detail?.keys)) {
        setUnmonitoredKeys(new Set(detail.keys));
      } else {
        void reload();
      }
    };
    window.addEventListener(UNMONITORED_CHANGED_EVENT, onChanged);
    return () => {
      controller.abort();
      window.removeEventListener(UNMONITORED_CHANGED_EVENT, onChanged);
    };
  }, [reload]);

  const toggleUnmonitor = useCallback(
    async (
      item: MissingSeriesBookItem,
      context?: { seriesId?: string | null; seriesName?: string | null }
    ) => {
      const key = getMissingBookUnmonitorKey(item, context?.seriesId);
      const currentlyUnmonitored = unmonitoredKeys.has(key);
      setTogglingKey(key);
      try {
        if (currentlyUnmonitored) {
          await api.remonitorMissingBook(key);
          setUnmonitoredKeys((prev) => {
            const next = new Set(prev);
            next.delete(key);
            window.dispatchEvent(
              new CustomEvent(UNMONITORED_CHANGED_EVENT, { detail: { keys: [...next] } })
            );
            return next;
          });
        } else {
          await api.unmonitorMissingBook({
            key,
            asin: item.asin,
            seriesId: context?.seriesId ?? null,
            sequence: item.sequence,
            title: item.title,
            authorLabel: item.authorLabel,
            seriesName: context?.seriesName ?? null,
          });
          setUnmonitoredKeys((prev) => {
            const next = new Set(prev);
            next.add(key);
            window.dispatchEvent(
              new CustomEvent(UNMONITORED_CHANGED_EVENT, { detail: { keys: [...next] } })
            );
            return next;
          });
        }
      } finally {
        setTogglingKey((prev) => (prev === key ? null : prev));
      }
    },
    [unmonitoredKeys]
  );

  return {
    unmonitoredKeys,
    togglingKey,
    toggleUnmonitor,
    reload,
  };
}
