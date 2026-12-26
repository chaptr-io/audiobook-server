import { useCallback, useMemo, useState } from 'react';
import { browseApi } from './api/browse';
import { appQueryClient, useAppMutation, useAppQuery, useAppQueryClient } from './query-client';
import { queryKeys } from './query-keys';
import { getMissingBookUnmonitorKey, type MissingSeriesBookItem } from './series-missing';

const UNMONITORED_STALE_MS = 5 * 60_000;

export function clearUnmonitoredMissingBooksCache(): void {
  appQueryClient.removeQueries({ queryKey: queryKeys.missing.unmonitored() });
}

async function fetchUnmonitoredKeys(): Promise<string[]> {
  const res = await browseApi.getUnmonitoredMissingBooks();
  return res.keys;
}

export function useUnmonitoredMissingBooks(enabled = true) {
  const queryClient = useAppQueryClient();
  const [togglingKey, setTogglingKey] = useState<string | null>(null);

  const query = useAppQuery({
    queryKey: queryKeys.missing.unmonitored(),
    queryFn: fetchUnmonitoredKeys,
    enabled,
    staleTime: UNMONITORED_STALE_MS,
  });

  const unmonitoredKeys = useMemo(() => new Set(query.data ?? []), [query.data]);

  const reload = useCallback(
    async (_signal?: AbortSignal, force = false) => {
      try {
        await queryClient.fetchQuery({
          queryKey: queryKeys.missing.unmonitored(),
          queryFn: fetchUnmonitoredKeys,
          staleTime: force ? 0 : UNMONITORED_STALE_MS,
        });
      } catch {
        // Preserve existing state on transient/offline errors
      }
    },
    [queryClient]
  );

  const toggleMutation = useAppMutation({
    mutationFn: async (vars: {
      key: string;
      currentlyUnmonitored: boolean;
      item: MissingSeriesBookItem;
      context?: { seriesId?: string | null; seriesName?: string | null };
    }) => {
      if (vars.currentlyUnmonitored) {
        await browseApi.remonitorMissingBook(vars.key);
      } else {
        await browseApi.unmonitorMissingBook({
          key: vars.key,
          asin: vars.item.asin,
          seriesId: vars.context?.seriesId ?? null,
          sequence: vars.item.sequence,
          title: vars.item.title,
          authorLabel: vars.item.authorLabel,
          seriesName: vars.context?.seriesName ?? null,
        });
      }
      return vars;
    },
    onSuccess: ({ key, currentlyUnmonitored }) => {
      queryClient.setQueryData<string[]>(queryKeys.missing.unmonitored(), (prev) => {
        const next = new Set(prev ?? []);
        if (currentlyUnmonitored) {
          next.delete(key);
        } else {
          next.add(key);
        }
        return Array.from(next);
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.missing.all,
        predicate: (query) => query.queryKey[1] !== 'unmonitored',
      });
    },
  });

  const toggleUnmonitor = useCallback(
    async (
      item: MissingSeriesBookItem,
      context?: { seriesId?: string | null; seriesName?: string | null }
    ) => {
      const key = getMissingBookUnmonitorKey(item, context?.seriesId);
      const currentlyUnmonitored = unmonitoredKeys.has(key);
      setTogglingKey(key);
      try {
        await toggleMutation.mutateAsync({ key, currentlyUnmonitored, item, context });
      } finally {
        setTogglingKey((prev) => (prev === key ? null : prev));
      }
    },
    [toggleMutation, unmonitoredKeys]
  );

  return {
    unmonitoredKeys,
    togglingKey,
    toggleUnmonitor,
    reload,
  };
}
