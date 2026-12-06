import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api';
import type { ShelfBookItem } from '../../types/api';

const QUEUE_STORAGE_KEY = 'audiobook_up_next_queue_cache';

function readCachedQueue(): ShelfBookItem[] {
  try {
    const raw = window.localStorage.getItem(QUEUE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ShelfBookItem[]) : [];
  } catch {
    return [];
  }
}

function writeCachedQueue(items: ShelfBookItem[]): void {
  try {
    window.localStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // ignore storage quota errors
  }
}

export function useQueue() {
  const [queue, setQueue] = useState<ShelfBookItem[]>(() => readCachedQueue());
  const queueRef = useRef<ShelfBookItem[]>(queue);

  const updateQueue = useCallback((items: ShelfBookItem[]) => {
    queueRef.current = items;
    setQueue(items);
    writeCachedQueue(items);
  }, []);

  const refreshQueue = useCallback(async () => {
    try {
      const res = await api.getQueue();
      updateQueue(res.items);
    } catch {
      // Offline or unauthenticated: preserve cached queue
    }
  }, [updateQueue]);

  useEffect(() => {
    void refreshQueue();
  }, [refreshQueue]);

  const addToQueue = useCallback(
    async (bookIds: string[], position: 'end' | 'next' = 'end') => {
      if (bookIds.length === 0) return;
      const res = await api.addToQueue(bookIds, position);
      updateQueue(res.items);
    },
    [updateQueue]
  );

  const removeFromQueue = useCallback(
    async (bookId: string) => {
      const prev = queueRef.current;
      updateQueue(prev.filter((item) => item.id !== bookId));
      try {
        const res = await api.removeFromQueue(bookId);
        updateQueue(res.items);
      } catch {
        updateQueue(prev);
      }
    },
    [updateQueue]
  );

  const reorderQueue = useCallback(
    async (bookIds: string[]) => {
      const prev = queueRef.current;
      const byId = new Map(prev.map((item) => [item.id, item]));
      const optimistic = bookIds
        .map((id) => byId.get(id))
        .filter((item): item is ShelfBookItem => Boolean(item));
      if (optimistic.length === prev.length) {
        updateQueue(optimistic);
      }
      try {
        const res = await api.reorderQueue(bookIds);
        updateQueue(res.items);
      } catch {
        updateQueue(prev);
      }
    },
    [updateQueue]
  );

  const clearQueue = useCallback(async () => {
    const prev = queueRef.current;
    updateQueue([]);
    try {
      const res = await api.clearQueue();
      updateQueue(res.items);
    } catch {
      updateQueue(prev);
    }
  }, [updateQueue]);

  const popNextFromQueue = useCallback(async (): Promise<ShelfBookItem | null> => {
    try {
      const res = await api.popQueue();
      updateQueue(res.items);
      return res.nextBook;
    } catch {
      return null;
    }
  }, [updateQueue]);

  return {
    queue,
    queueRef,
    refreshQueue,
    addToQueue,
    removeFromQueue,
    reorderQueue,
    clearQueue,
    popNextFromQueue,
  };
}
