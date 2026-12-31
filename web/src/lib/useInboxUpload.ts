import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo, useRef, useState } from 'react';
import type { PreparedInboxUploadFile } from '../components/admin/InboxUploadModal';
import type { AudibleRegion, BatchJob } from '../types/api';
import { DownloadSpeedTracker } from './download-speed';
import { queryKeys } from './query-keys';
import type { PersistedUploadToastState } from './toast-persistence';
import { buildUploadToastSummary, type InboxUploadFileEntry } from './upload-toast';

export interface UseInboxUploadOptions {
  initialUpload?: PersistedUploadToastState | null;
  onInboxCountChanged: (count: number) => void;
  onBatchJobStarted: (job: BatchJob) => void;
}

function sanitizeHydratedUploadItems(items: InboxUploadFileEntry[]): InboxUploadFileEntry[] {
  return items.map((item) =>
    item.status === 'uploading' || item.status === 'queued'
      ? {
          ...item,
          status: 'failed',
          error: item.error ?? 'Upload interrupted by page reload',
        }
      : item
  );
}

export function useInboxUpload({
  initialUpload = null,
  onInboxCountChanged,
  onBatchJobStarted,
}: UseInboxUploadOptions) {
  const queryClient = useQueryClient();
  const [inboxUploadItems, setInboxUploadItems] = useState<InboxUploadFileEntry[]>(() =>
    sanitizeHydratedUploadItems(initialUpload?.items ?? [])
  );
  const [inboxUploadStartedAtMs, setInboxUploadStartedAtMs] = useState<number>(
    () => initialUpload?.startedAtMs ?? 0
  );
  const inboxUploadAbortRef = useRef<AbortController | null>(null);
  const inboxUploadSpeedRef = useRef(new DownloadSpeedTracker());

  const restoreUploadState = useCallback((state: PersistedUploadToastState | null) => {
    if (inboxUploadAbortRef.current) {
      inboxUploadAbortRef.current.abort();
      inboxUploadAbortRef.current = null;
    }
    inboxUploadSpeedRef.current.clearAll();
    setInboxUploadItems(sanitizeHydratedUploadItems(state?.items ?? []));
    setInboxUploadStartedAtMs(state?.startedAtMs ?? 0);
  }, []);

  const uploadToastSummary = useMemo(
    () => buildUploadToastSummary(inboxUploadItems, inboxUploadStartedAtMs),
    [inboxUploadItems, inboxUploadStartedAtMs]
  );

  const handleCancelInboxUpload = useCallback(() => {
    if (inboxUploadAbortRef.current) {
      inboxUploadAbortRef.current.abort();
    } else {
      setInboxUploadItems((prev) =>
        prev.map((item) =>
          item.status === 'uploading' || item.status === 'queued'
            ? { ...item, status: 'cancelled', error: 'Cancelled' }
            : item
        )
      );
    }
  }, []);

  const handleDismissInboxUpload = useCallback(() => {
    if (uploadToastSummary?.isRunning) return;
    setInboxUploadItems([]);
    inboxUploadSpeedRef.current.clearAll();
  }, [uploadToastSummary?.isRunning]);

  const handleStartInboxUpload = useCallback(
    async (
      files: PreparedInboxUploadFile[],
      options: { autoScan: boolean; region?: AudibleRegion; autoQuickMatch?: boolean }
    ) => {
      if (files.length === 0) return;
      if (inboxUploadAbortRef.current) {
        inboxUploadAbortRef.current.abort();
      }
      const controller = new AbortController();
      inboxUploadAbortRef.current = controller;
      const startedAt = Date.now();
      setInboxUploadStartedAtMs(startedAt);
      inboxUploadSpeedRef.current.clearAll();

      const entries: InboxUploadFileEntry[] = files.map((f, idx) => ({
        id: `up-${startedAt}-${idx}`,
        filename: f.file.name,
        relativePath: f.relativePath,
        totalBytes: f.file.size,
        bytesUploaded: 0,
        bytesPerSec: null,
        status: 'queued',
        error: null,
      }));
      setInboxUploadItems(entries);

      let uploadedCount = 0;
      let failedCount = 0;
      let uploadedBytes = 0;
      const uploadedPaths: string[] = [];
      let cancelled = false;
      const batchStartedAtMs = Date.now();
      const isMultiFileBatch = files.length > 1;
      const { inboxApi } = await import('./api/inbox');
      const UPLOAD_CONCURRENCY = 3;
      const PROGRESS_THROTTLE_MS = 150;
      let nextIndex = 0;

      const runWorker = async () => {
        while (true) {
          if (controller.signal.aborted) {
            cancelled = true;
            return;
          }
          const i = nextIndex++;
          if (i >= files.length) return;
          const prepared = files[i]!;
          const entryId = entries[i]!.id;

          setInboxUploadItems((prev) =>
            prev.map((item) =>
              item.id === entryId ? { ...item, status: 'uploading', error: null } : item
            )
          );

          let lastProgressEmitMs = 0;
          try {
            await inboxApi.uploadInboxFile(prepared.file, prepared.relativePath, {
              signal: controller.signal,
              skipActivityLog: isMultiFileBatch,
              onProgress: (loaded, total) => {
                const now = Date.now();
                if (loaded < total && now - lastProgressEmitMs < PROGRESS_THROTTLE_MS) {
                  return;
                }
                lastProgressEmitMs = now;
                const speed = inboxUploadSpeedRef.current.record(entryId, loaded);
                setInboxUploadItems((prev) =>
                  prev.map((item) =>
                    item.id === entryId
                      ? {
                          ...item,
                          bytesUploaded: loaded,
                          totalBytes: total > 0 ? total : item.totalBytes,
                          bytesPerSec: speed,
                        }
                      : item
                  )
                );
              },
            });

            uploadedCount += 1;
            uploadedBytes += prepared.file.size;
            if (uploadedPaths.length < 50) {
              uploadedPaths.push(prepared.relativePath);
            }
            inboxUploadSpeedRef.current.clear(entryId);
            setInboxUploadItems((prev) =>
              prev.map((item) =>
                item.id === entryId
                  ? {
                      ...item,
                      status: 'uploaded',
                      bytesUploaded: item.totalBytes,
                      bytesPerSec: null,
                    }
                  : item
              )
            );
          } catch (err) {
            inboxUploadSpeedRef.current.clear(entryId);
            if (err instanceof DOMException && err.name === 'AbortError') {
              cancelled = true;
              setInboxUploadItems((prev) =>
                prev.map((item) =>
                  item.id === entryId || item.status === 'queued'
                    ? { ...item, status: 'cancelled', bytesPerSec: null }
                    : item
                )
              );
              return;
            }
            failedCount += 1;
            const message = err instanceof Error ? err.message : 'Upload failed';
            setInboxUploadItems((prev) =>
              prev.map((item) =>
                item.id === entryId
                  ? { ...item, status: 'failed', bytesPerSec: null, error: message }
                  : item
              )
            );
          }
        }
      };

      const workerCount = Math.min(UPLOAD_CONCURRENCY, files.length);
      await Promise.all(Array.from({ length: workerCount }, () => runWorker()));

      if (cancelled || controller.signal.aborted) {
        cancelled = true;
        setInboxUploadItems((prev) =>
          prev.map((item) =>
            item.status === 'queued' || item.status === 'uploading'
              ? { ...item, status: 'cancelled', bytesPerSec: null }
              : item
          )
        );
      }

      if (inboxUploadAbortRef.current === controller) {
        inboxUploadAbortRef.current = null;
      }

      if (isMultiFileBatch && (uploadedCount > 0 || failedCount > 0)) {
        const firstDir = uploadedPaths[0]?.includes('/')
          ? uploadedPaths[0].slice(0, uploadedPaths[0].indexOf('/'))
          : null;
        try {
          await inboxApi.completeInboxUploadBatch({
            uploadedCount,
            failedCount,
            totalBytes: uploadedBytes,
            durationMs: Math.max(0, Date.now() - batchStartedAtMs),
            targetFolder: firstDir,
            files: uploadedPaths,
          });
        } catch {
          // non-fatal activity summary error
        }
      }

      if (uploadedCount > 0) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.inbox.historyAll });
        try {
          const countRes = await inboxApi.getInboxCount();
          onInboxCountChanged(countRes.count);
        } catch {
          // ignore count refresh error
        }

        if (options.autoScan && !cancelled) {
          try {
            const job = await inboxApi.startInboxScan({
              region: options.region,
              autoQuickMatch: options.autoQuickMatch,
            });
            onBatchJobStarted(job);
          } catch {
            // If a scan is already running or fails to start, user can still click Scan Inbox
          }
        }
      }
    },
    [onBatchJobStarted, onInboxCountChanged, queryClient]
  );

  return {
    uploadToastSummary,
    handleStartInboxUpload,
    handleCancelInboxUpload,
    handleDismissInboxUpload,
    restoreUploadState,
  };
}
