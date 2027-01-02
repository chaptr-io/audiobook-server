import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePlayerShallow } from '../../../context/PlayerContext';
import { ApiError, api } from '../../../lib/api';
import { useAppQuery, useAppQueryClient } from '../../../lib/query-client';
import { queryKeys } from '../../../lib/query-keys';
import {
  filterAndSortRecycleItems,
  groupRecycleBinItems,
  type RecycleBinSortField,
  readStoredRecycleBinSort,
  writeStoredRecycleBinSort,
} from '../../../lib/recycle-bin-list';
import type { SortDirection } from '../../../lib/sort';
import { isBatchJobRunning } from '../../../lib/toast-stack';
import type { BatchJob, LibrarySummary, RecycledBookItem } from '../../../types/api';
import {
  INBOX_FILTER_VALUE,
  type PendingRecycleConfirm,
  VERSION_FILTER_VALUE,
} from './recycle-bin-helpers';

export function useRecycleBinState(params: {
  libraries: LibrarySummary[];
  batchJobs: BatchJob[];
  onLibraryChanged: () => void;
  onBatchJobStarted?: (job: BatchJob) => void;
}) {
  const { libraries, batchJobs, onLibraryChanged, onBatchJobStarted } = params;
  const player = usePlayerShallow((s) => ({
    bookId: s.book?.id ?? null,
    isPlaying: s.isPlaying,
    togglePlay: s.togglePlay,
    playBook: s.playBook,
    playPreviewBook: s.playPreviewBook,
    dismissBooksWithoutSync: s.dismissBooksWithoutSync,
  }));
  const queryClient = useAppQueryClient();
  const [libraryFilter, setLibraryFilter] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<RecycleBinSortField>(
    () => readStoredRecycleBinSort().sortBy
  );
  const [sortDir, setSortDir] = useState<SortDirection>(() => readStoredRecycleBinSort().sortDir);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [expandedBatchIds, setExpandedBatchIds] = useState<Set<string>>(new Set());
  const [submitting, setSubmitting] = useState(false);
  const [savingRetention, setSavingRetention] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [itemErrors, setItemErrors] = useState<Record<string, string>>({});
  const [pendingConfirm, setPendingConfirm] = useState<PendingRecycleConfirm | null>(null);
  const [loadingPreviewPlayId, setLoadingPreviewPlayId] = useState<string | null>(null);
  const [readingItem, setReadingItem] = useState<RecycledBookItem | null>(null);

  const binQuery = useAppQuery({
    queryKey: queryKeys.admin.recycleBin(libraryFilter),
    queryFn: () =>
      libraryFilter === INBOX_FILTER_VALUE
        ? api.listRecycleBin({ source: 'inbox' })
        : libraryFilter === VERSION_FILTER_VALUE
          ? api.listRecycleBin({ source: 'version' })
          : libraryFilter
            ? api.listRecycleBin({ libraryId: libraryFilter })
            : api.listRecycleBin(),
  });

  const items = binQuery.data?.items ?? [];
  const totalSizeBytes = binQuery.data?.totalSizeBytes ?? 0;
  const retentionDays = binQuery.data?.retentionDays ?? 30;
  const loading = binQuery.isPending;

  useEffect(() => {
    if (readingItem && !items.some((it) => it.id === readingItem.id)) {
      setReadingItem(null);
    }
  }, [items, readingItem]);

  const queryError = binQuery.isError
    ? binQuery.error instanceof ApiError
      ? binQuery.error.message
      : 'Failed to load Recycle Bin'
    : null;
  const error = actionError ?? queryError;

  const handledJobIdsRef = useRef<Set<string>>(
    new Set(
      batchJobs
        .filter(
          (job) =>
            (job.kind === 'recycle_restore' || job.kind === 'recycle_delete') &&
            !isBatchJobRunning(job.status)
        )
        .map((job) => job.jobId)
    )
  );
  const activeRecycleJob = useMemo(
    () =>
      batchJobs.find(
        (job) =>
          (job.kind === 'recycle_restore' || job.kind === 'recycle_delete') &&
          isBatchJobRunning(job.status)
      ) ?? null,
    [batchJobs]
  );
  const busy = submitting || activeRecycleJob !== null;

  const handlePlayPreviewItem = useCallback(
    async (item: RecycledBookItem) => {
      if (!item.filesMoved) return;
      if (player.bookId === item.id) {
        void player.togglePlay();
        return;
      }
      setLoadingPreviewPlayId(item.id);
      setItemErrors((prev) => {
        if (!prev[item.id]) return prev;
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
      try {
        const detail =
          item.source === 'version'
            ? await api.getRecycledVersionPlayback(item.id)
            : await api.getRecycledInboxPlayback(item.id);
        await player.playPreviewBook(detail, { autoplay: true });
      } catch (err) {
        const msg =
          err instanceof ApiError
            ? err.message
            : item.source === 'version'
              ? 'Unable to play recycled audio version'
              : 'Unable to play recycled inbox item';
        setItemErrors((prev) => ({ ...prev, [item.id]: msg }));
      } finally {
        setLoadingPreviewPlayId((prev) => (prev === item.id ? null : prev));
      }
    },
    [player]
  );

  useEffect(() => {
    const validIds = new Set((binQuery.data?.items ?? []).map((i) => i.id));
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (validIds.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [binQuery.data]);

  const loadBin = useCallback(
    async (preserveError = false) => {
      if (!preserveError) {
        setActionError(null);
      }
      await queryClient.invalidateQueries({ queryKey: queryKeys.admin.recycleBinAll });
    },
    [queryClient]
  );

  useEffect(() => {
    for (const job of batchJobs) {
      if (
        (job.kind !== 'recycle_restore' && job.kind !== 'recycle_delete') ||
        isBatchJobRunning(job.status)
      ) {
        continue;
      }
      if (handledJobIdsRef.current.has(job.jobId)) continue;
      handledJobIdsRef.current.add(job.jobId);

      const failedResults = job.results.filter((r) => r.status === 'failed');
      const skippedResults = job.results.filter((r) => r.status === 'skipped');
      let jobError: string | null = null;

      if (job.status === 'failed') {
        jobError =
          job.error ??
          (job.kind === 'recycle_restore'
            ? 'Failed to restore from Recycle Bin'
            : 'Failed to permanently delete from Recycle Bin');
      } else if (failedResults.length > 0) {
        const first = failedResults[0]!;
        if (job.totalBooks === 1 && first.bookId) {
          setItemErrors((prev) => ({
            ...prev,
            [first.bookId]: first.message ?? 'Operation failed',
          }));
        } else {
          jobError = `Could not ${job.kind === 'recycle_restore' ? 'restore' : 'delete'} "${first.title ?? first.bookId}": ${first.message ?? 'Operation failed'}${
            failedResults.length > 1 ? ` (+${failedResults.length - 1} more)` : ''
          }`;
        }
      } else if (skippedResults.length > 0 && job.succeededCount === 0) {
        const first = skippedResults[0]!;
        if (job.totalBooks === 1 && first.bookId) {
          setItemErrors((prev) => ({
            ...prev,
            [first.bookId]: first.message ?? 'Item could not be processed',
          }));
        } else {
          jobError = `${first.message ?? 'Items could not be processed'}${
            skippedResults.length > 1 ? ` (+${skippedResults.length - 1} more)` : ''
          }`;
        }
      }

      if (jobError) {
        setActionError(jobError);
      }
      if (job.kind === 'recycle_restore' && job.succeededCount > 0) {
        onLibraryChanged();
      }
      void loadBin(Boolean(jobError || failedResults.length > 0));
    }
  }, [batchJobs, loadBin, onLibraryChanged]);

  const filteredItems = useMemo(
    () => filterAndSortRecycleItems(items, searchQuery, sortBy, sortDir),
    [items, searchQuery, sortBy, sortDir]
  );

  const displayEntries = useMemo(
    () => groupRecycleBinItems(filteredItems, sortBy),
    [filteredItems, sortBy]
  );

  const toggleExpandBatch = useCallback((batchId: string) => {
    setExpandedBatchIds((prev) => {
      const next = new Set(prev);
      if (next.has(batchId)) next.delete(batchId);
      else next.add(batchId);
      return next;
    });
  }, []);

  const toggleSelectBatch = useCallback((batchItems: RecycledBookItem[]) => {
    setSelectedIds((prev) => {
      const allInBatchSelected = batchItems.every((item) => prev.has(item.id));
      const next = new Set(prev);
      if (allInBatchSelected) {
        for (const item of batchItems) next.delete(item.id);
      } else {
        for (const item of batchItems) next.add(item.id);
      }
      return next;
    });
  }, []);

  const allSelected = useMemo(
    () => filteredItems.length > 0 && filteredItems.every((i) => selectedIds.has(i.id)),
    [filteredItems, selectedIds]
  );

  const toggleSelectAll = useCallback(() => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allSelected) {
        for (const item of filteredItems) next.delete(item.id);
      } else {
        for (const item of filteredItems) next.add(item.id);
      }
      return next;
    });
  }, [allSelected, filteredItems]);

  const toggleSelect = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const dismissItemError = useCallback((id: string) => {
    setItemErrors((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }, []);

  const requestRestore = useCallback(
    (bookIds: string[]) => {
      if (bookIds.length === 0) return;
      if (bookIds.length > 2000) {
        setActionError('Select at most 2,000 items per restore operation.');
        return;
      }
      const idSet = new Set(bookIds);
      const targetItems = items.filter((item) => idSet.has(item.id));
      if (targetItems.length === 0) return;
      setPendingConfirm({ kind: 'restore_books', items: targetItems });
    },
    [items]
  );

  const handleRestore = useCallback(
    async (bookIds: string[]) => {
      if (bookIds.length === 0 || busy) return;
      if (bookIds.length > 2000) {
        setActionError('Select at most 2,000 items per restore operation.');
        setPendingConfirm(null);
        return;
      }
      setSubmitting(true);
      setActionError(null);
      setItemErrors((prev) => {
        const next = { ...prev };
        for (const id of bookIds) delete next[id];
        return next;
      });

      const isSingle = bookIds.length === 1;
      const singleId = isSingle ? bookIds[0] : null;
      const targetItems = bookIds
        .map((id) => items.find((i) => i.id === id))
        .filter((i): i is RecycledBookItem => Boolean(i));
      const dismissIds = targetItems.map((i) => i.id);

      // Release active player handle before restoring (prevents SMB EACCES)
      if (player.bookId && dismissIds.includes(player.bookId)) {
        player.dismissBooksWithoutSync(dismissIds);
        await new Promise((r) => window.setTimeout(r, 150));
      }

      try {
        const job = await api.startRecycleRestore(bookIds);
        onBatchJobStarted?.(job);
        setPendingConfirm(null);
      } catch (err) {
        const msg = err instanceof ApiError ? err.message : 'Failed to restore from Recycle Bin';
        if (singleId) {
          setItemErrors((prev) => ({ ...prev, [singleId]: msg }));
        } else {
          setActionError(msg);
        }
        setPendingConfirm(null);
      } finally {
        setSubmitting(false);
      }
    },
    [busy, items, onBatchJobStarted, player]
  );

  const requestPermanentDelete = useCallback(
    (bookIds: string[]) => {
      if (bookIds.length === 0) return;
      const idSet = new Set(bookIds);
      const targetItems = items.filter((item) => idSet.has(item.id));
      if (targetItems.length === 0) return;
      setPendingConfirm({ kind: 'delete_books', items: targetItems });
    },
    [items]
  );

  const requestEmptyBin = useCallback(() => {
    if (items.length === 0) return;
    const activeLibrary =
      libraryFilter === INBOX_FILTER_VALUE
        ? 'Inbox'
        : libraryFilter === VERSION_FILTER_VALUE
          ? 'Audio Versions'
          : libraryFilter
            ? (libraries.find((lib) => lib.id === libraryFilter)?.name ?? null)
            : null;
    setPendingConfirm({ kind: 'empty_bin', items, libraryName: activeLibrary });
  }, [items, libraries, libraryFilter]);

  const handleConfirmDelete = useCallback(async () => {
    if (!pendingConfirm || busy) return;
    const targetItems = pendingConfirm.items;
    if (pendingConfirm.kind !== 'empty_bin' && targetItems.length > 2000) {
      setActionError('Select at most 2,000 items per delete operation.');
      setPendingConfirm(null);
      return;
    }

    setSubmitting(true);
    setActionError(null);
    try {
      const dismissIds = targetItems.map((i) => i.id);
      if (player.bookId && dismissIds.includes(player.bookId)) {
        player.dismissBooksWithoutSync(dismissIds);
        await new Promise((r) => window.setTimeout(r, 150));
      } else if (dismissIds.length > 0) {
        player.dismissBooksWithoutSync(dismissIds);
      }

      const job =
        pendingConfirm.kind === 'empty_bin'
          ? libraryFilter === INBOX_FILTER_VALUE
            ? await api.startRecycleDelete({ source: 'inbox' })
            : libraryFilter === VERSION_FILTER_VALUE
              ? await api.startRecycleDelete({ source: 'version' })
              : await api.startRecycleDelete({ libraryId: libraryFilter || undefined })
          : await api.startRecycleDelete({ bookIds: targetItems.map((item) => item.id) });

      onBatchJobStarted?.(job);
      setPendingConfirm(null);
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : pendingConfirm.kind === 'empty_bin'
            ? 'Failed to empty Recycle Bin'
            : 'Failed to permanently delete';
      setActionError(msg);
      setPendingConfirm(null);
    } finally {
      setSubmitting(false);
    }
  }, [busy, libraryFilter, onBatchJobStarted, pendingConfirm, player]);

  const handleRetentionChange = useCallback(
    async (nextDays: number) => {
      setSavingRetention(true);
      setActionError(null);
      try {
        await api.updateRecycleBinSettings(nextDays);
        await loadBin();
      } catch (err) {
        setActionError(
          err instanceof ApiError ? err.message : 'Failed to update retention setting'
        );
      } finally {
        setSavingRetention(false);
      }
    },
    [loadBin]
  );

  const handleSortChange = useCallback((nextField: RecycleBinSortField, nextDir: SortDirection) => {
    setSortBy(nextField);
    setSortDir(nextDir);
    writeStoredRecycleBinSort(nextField, nextDir);
  }, []);

  return {
    player,
    libraryFilter,
    setLibraryFilter,
    searchQuery,
    setSearchQuery,
    sortBy,
    sortDir,
    handleSortChange,
    selectedIds,
    expandedBatchIds,
    savingRetention,
    error,
    itemErrors,
    dismissItemError,
    pendingConfirm,
    setPendingConfirm,
    loadingPreviewPlayId,
    readingItem,
    setReadingItem,
    items,
    totalSizeBytes,
    retentionDays,
    loading,
    busy,
    filteredItems,
    displayEntries,
    allSelected,
    loadBin,
    handlePlayPreviewItem,
    toggleExpandBatch,
    toggleSelectBatch,
    toggleSelectAll,
    toggleSelect,
    requestRestore,
    handleRestore,
    requestPermanentDelete,
    requestEmptyBin,
    handleConfirmDelete,
    handleRetentionChange,
  };
}
