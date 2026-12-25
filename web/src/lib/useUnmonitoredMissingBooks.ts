import { useCallback, useEffect, useState } from 'react';
import { browseApi } from './api/browse';
import { getMissingBookUnmonitorKey, type MissingSeriesBookItem } from './series-missing';

const UNMONITORED_CHANGED_EVENT = 'audiobook-unmonitored-missing-changed';

let cachedUnmonitoredKeys: Set<string> | null = null;
let inFlightUnmonitoredPromise: Promise<Set<string>> | null = null;

export function clearUnmonitoredMissingBooksCache(): void {
  cachedUnmonitoredKeys = null;
  inFlightUnmonitoredPromise = null;
}

async function fetchUnmonitoredKeysShared(force = false): Promise<Set<string>> {
  if (!force && cachedUnmonitoredKeys !== null) {
    return cachedUnmonitoredKeys;
  }
  if (!force && inFlightUnmonitoredPromise) {
    return inFlightUnmonitoredPromise;
  }

  const promise = browseApi
    .getUnmonitoredMissingBooks()
    .then((res) => {
      const next = new Set(res.keys);
      cachedUnmonitoredKeys = next;
      return next;
    })
    .finally(() => {
      if (inFlightUnmonitoredPromise === promise) {
        inFlightUnmonitoredPromise = null;
      }
    });

  inFlightUnmonitoredPromise = promise;
  return promise;
}

export function useUnmonitoredMissingBooks(enabled = true) {
  const [unmonitoredKeys, setUnmonitoredKeys] = useState<Set<string>>(
    () => cachedUnmonitoredKeys ?? new Set()
  );
  const [togglingKey, setTogglingKey] = useState<string | null>(null);

  const reload = useCallback(async (signal?: AbortSignal, force = false) => {
    try {
      const next = await fetchUnmonitoredKeysShared(force);
      if (signal?.aborted) return;
      setUnmonitoredKeys(next);
    } catch {
      // Preserve existing state on transient/offline errors
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    if (cachedUnmonitoredKeys === null) {
      void reload(controller.signal, false);
    }
    const onChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ keys?: string[] }>).detail;
      if (Array.isArray(detail?.keys)) {
        const next = new Set(detail.keys);
        cachedUnmonitoredKeys = next;
        setUnmonitoredKeys(next);
      } else {
        void reload(undefined, true);
      }
    };
    window.addEventListener(UNMONITORED_CHANGED_EVENT, onChanged);
    return () => {
      controller.abort();
      window.removeEventListener(UNMONITORED_CHANGED_EVENT, onChanged);
    };
  }, [enabled, reload]);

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
          await browseApi.remonitorMissingBook(key);
          setUnmonitoredKeys((prev) => {
            const next = new Set(prev);
            next.delete(key);
            cachedUnmonitoredKeys = next;
            window.dispatchEvent(
              new CustomEvent(UNMONITORED_CHANGED_EVENT, { detail: { keys: [...next] } })
            );
            return next;
          });
        } else {
          await browseApi.unmonitorMissingBook({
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
            cachedUnmonitoredKeys = next;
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
