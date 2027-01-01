import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { ApiError } from '../../lib/api/client';
import { inboxApi } from '../../lib/api/inbox';
import { reconcileInboxPreviewItems } from '../../lib/inbox-helpers';
import type { InboxStagedItem } from '../../types/api';

interface UseInboxPreviewOptions {
  itemsRef: MutableRefObject<InboxStagedItem[]>;
  setItems: Dispatch<SetStateAction<InboxStagedItem[]>>;
  scanGenerationRef: MutableRefObject<number>;
  isInboxLockedRef: MutableRefObject<boolean>;
  setScanError: Dispatch<SetStateAction<string | null>>;
}

export function useInboxPreview({
  itemsRef,
  setItems,
  scanGenerationRef,
  isInboxLockedRef,
  setScanError,
}: UseInboxPreviewOptions) {
  const [previewing, setPreviewing] = useState(false);

  const previewTimerRef = useRef<number | null>(null);
  const pendingPreviewItemsRef = useRef<InboxStagedItem[] | null>(null);
  const previewAbortRef = useRef<AbortController | null>(null);
  const previewRequestSeqRef = useRef(0);
  const previewIndicatorTimerRef = useRef<number | null>(null);
  const pendingPreviewPatchesRef = useRef<Map<string, InboxStagedItem>>(new Map());

  const clearPreviewIndicatorTimer = useCallback(() => {
    if (previewIndicatorTimerRef.current !== null) {
      window.clearTimeout(previewIndicatorTimerRef.current);
      previewIndicatorTimerRef.current = null;
    }
  }, []);

  const cancelInFlightPreview = useCallback(() => {
    previewRequestSeqRef.current += 1;
    previewAbortRef.current?.abort();
    previewAbortRef.current = null;
    clearPreviewIndicatorTimer();
    setPreviewing(false);
  }, [clearPreviewIndicatorTimer]);

  const cancelAndClearPendingPreview = useCallback(() => {
    if (previewTimerRef.current !== null) {
      window.clearTimeout(previewTimerRef.current);
      previewTimerRef.current = null;
    }
    pendingPreviewItemsRef.current = null;
    pendingPreviewPatchesRef.current.clear();
    cancelInFlightPreview();
  }, [cancelInFlightPreview]);

  const flushPendingPreview = useCallback(async () => {
    if (previewTimerRef.current !== null) {
      window.clearTimeout(previewTimerRef.current);
      previewTimerRef.current = null;
    }
    const pendingPreview = pendingPreviewItemsRef.current;
    pendingPreviewItemsRef.current = null;
    if (pendingPreview && pendingPreview.length > 0) {
      await inboxApi.previewInbox(pendingPreview).catch(() => {});
    }
  }, []);

  useEffect(() => {
    return () => {
      if (previewTimerRef.current !== null) {
        window.clearTimeout(previewTimerRef.current);
        previewTimerRef.current = null;
      }
      if (previewIndicatorTimerRef.current !== null) {
        window.clearTimeout(previewIndicatorTimerRef.current);
        previewIndicatorTimerRef.current = null;
      }
      previewAbortRef.current?.abort();
      previewAbortRef.current = null;
      const pending = pendingPreviewItemsRef.current;
      if (pending && pending.length > 0) {
        pendingPreviewItemsRef.current = null;
        void inboxApi.previewInbox(pending).catch(() => {});
      }
    };
  }, []);

  const runPreview = useCallback(
    async (
      nextItems: InboxStagedItem[],
      changedPatches?: Array<Partial<InboxStagedItem> & { id: string }>,
      acknowledgedPatchRefs?: Map<string, InboxStagedItem>
    ) => {
      if (nextItems.length === 0) return;
      const gen = scanGenerationRef.current;
      previewAbortRef.current?.abort();
      const controller = new AbortController();
      previewAbortRef.current = controller;
      const reqSeq = ++previewRequestSeqRef.current;

      clearPreviewIndicatorTimer();
      previewIndicatorTimerRef.current = window.setTimeout(() => {
        previewIndicatorTimerRef.current = null;
        if (scanGenerationRef.current === gen && previewRequestSeqRef.current === reqSeq) {
          setPreviewing(true);
        }
      }, 150);

      try {
        const res = await inboxApi.previewInbox(nextItems, {
          signal: controller.signal,
          ...(changedPatches &&
          changedPatches.length > 0 &&
          changedPatches.length < nextItems.length
            ? { patches: changedPatches }
            : {}),
        });
        if (
          controller.signal.aborted ||
          scanGenerationRef.current !== gen ||
          previewRequestSeqRef.current !== reqSeq ||
          !res ||
          !Array.isArray(res.items)
        ) {
          return;
        }
        if (acknowledgedPatchRefs) {
          for (const [id, sentItem] of acknowledgedPatchRefs) {
            if (pendingPreviewPatchesRef.current.get(id) === sentItem) {
              pendingPreviewPatchesRef.current.delete(id);
            }
          }
        }
        setItems((prev) => reconcileInboxPreviewItems(prev, res.items));
      } catch (err) {
        if (
          controller.signal.aborted ||
          scanGenerationRef.current !== gen ||
          previewRequestSeqRef.current !== reqSeq
        ) {
          return;
        }
        setScanError(err instanceof ApiError ? err.message : 'Failed to preview inbox items');
      } finally {
        if (previewRequestSeqRef.current === reqSeq) {
          clearPreviewIndicatorTimer();
          if (previewAbortRef.current === controller) {
            previewAbortRef.current = null;
          }
          setPreviewing(false);
        }
      }
    },
    [clearPreviewIndicatorTimer, scanGenerationRef, setItems, setScanError]
  );

  const updateItemsAndPreview = useCallback(
    (updater: (prevItems: InboxStagedItem[]) => InboxStagedItem[], debounceMs = 0) => {
      if (isInboxLockedRef.current) return;
      cancelInFlightPreview();
      const prev = itemsRef.current;
      const next = updater(prev);
      itemsRef.current = next;
      setItems(next);

      if (next.length === prev.length) {
        const prevById = new Map(prev.map((it) => [it.id, it]));
        for (const item of next) {
          if (prevById.get(item.id) !== item) {
            pendingPreviewPatchesRef.current.set(item.id, item);
          }
        }
      } else {
        // Structural list change (e.g. split) — force full items preview
        pendingPreviewPatchesRef.current.clear();
      }

      const buildPatches = (): {
        patches?: Array<Partial<InboxStagedItem> & { id: string }>;
        snapshot?: Map<string, InboxStagedItem>;
      } => {
        if (pendingPreviewPatchesRef.current.size === 0) return {};
        const patches: Array<Partial<InboxStagedItem> & { id: string }> = [];
        const snapshot = new Map<string, InboxStagedItem>();
        for (const [id, item] of pendingPreviewPatchesRef.current.entries()) {
          // Omit heavy read-only fields (`embeddedMetadata`, `tracks`) when sending delta patches
          const { embeddedMetadata: _em, tracks: _tr, ...lightweight } = item;
          patches.push(lightweight);
          snapshot.set(id, item);
        }
        return { patches, snapshot };
      };

      if (previewTimerRef.current !== null) {
        window.clearTimeout(previewTimerRef.current);
        previewTimerRef.current = null;
      }
      if (debounceMs > 0) {
        pendingPreviewItemsRef.current = next;
        previewTimerRef.current = window.setTimeout(() => {
          previewTimerRef.current = null;
          pendingPreviewItemsRef.current = null;
          const { patches, snapshot } = buildPatches();
          void runPreview(next, patches, snapshot);
        }, debounceMs);
      } else {
        pendingPreviewItemsRef.current = null;
        const { patches, snapshot } = buildPatches();
        void runPreview(next, patches, snapshot);
      }
    },
    [cancelInFlightPreview, isInboxLockedRef, itemsRef, runPreview, setItems]
  );

  const updateItemAndPreview = useCallback(
    (itemId: string, updater: (item: InboxStagedItem) => InboxStagedItem, debounceMs = 0) => {
      updateItemsAndPreview(
        (prev) => prev.map((it) => (it.id === itemId ? updater(it) : it)),
        debounceMs
      );
    },
    [updateItemsAndPreview]
  );

  return {
    previewing,
    cancelInFlightPreview,
    cancelAndClearPendingPreview,
    flushPendingPreview,
    runPreview,
    updateItemsAndPreview,
    updateItemAndPreview,
  };
}
