import type {
  AudibleRegion,
  BatchDeleteMode,
  BatchDeleteResult,
  BatchJob,
  BatchMetadataFieldsInput,
  BookSummary,
  Progress,
  QuickMatchOverwriteField,
  QuickMatchProvider,
} from '../../types/api';
import { apiRequest, ensureFreshSession } from './client';

export const batchApi = {
  batchProgress: (bookIds: string[], isFinished: boolean, finishedAt?: string) =>
    apiRequest<{ updatedCount: number; items: Progress[] }>('/api/books/batch/progress', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bookIds, isFinished, ...(finishedAt ? { finishedAt } : {}) }),
    }),
  batchUpdateMetadata: (bookIds: string[], fields: BatchMetadataFieldsInput, writeSidecar = true) =>
    apiRequest<{ updatedCount: number; sidecarsWritten: number; items: BookSummary[] }>(
      '/api/books/batch/metadata',
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bookIds, fields, writeSidecar }),
      }
    ),
  batchManualMatch: (
    bookIds: string[],
    options: {
      action: 'mark' | 'clear';
      includeProviderMatched?: boolean;
      writeSidecar?: boolean;
    }
  ) =>
    apiRequest<{
      updatedCount: number;
      skippedCount: number;
      sidecarsWritten: number;
      items: BookSummary[];
    }>('/api/books/batch/manual-match', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bookIds, ...options }),
    }),
  batchDelete: (bookIds: string[], options?: { mode?: BatchDeleteMode; deleteFiles?: boolean }) =>
    apiRequest<BatchDeleteResult>('/api/books/batch/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        bookIds,
        mode: options?.mode,
        deleteFiles: options?.deleteFiles ?? options?.mode === 'permanent',
      }),
    }),
  startBatchDelete: (
    bookIds: string[],
    options?: { mode?: BatchDeleteMode; deleteFiles?: boolean }
  ) =>
    apiRequest<BatchJob>('/api/books/batch/delete/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        bookIds,
        mode:
          options?.mode === 'permanent'
            ? 'delete_files'
            : (options?.mode ?? (options?.deleteFiles ? 'delete_files' : 'recycle_bin')),
        deleteFiles: options?.deleteFiles ?? options?.mode === 'permanent',
      }),
    }),
  batchEmbed: (bookIds: string[], embedCover = true) =>
    apiRequest<BatchJob>('/api/books/batch/embed', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bookIds, embedCover }),
    }),
  batchQuickMatch: (
    bookIds: string[],
    options: {
      region?: AudibleRegion;
      provider?: QuickMatchProvider;
      overwriteFields?: boolean;
      overwriteFieldList?: QuickMatchOverwriteField[];
      overwriteCover?: boolean;
      skipMatched?: boolean;
      skipIfAsin?: boolean;
      writeSidecar?: boolean;
      excludeTranslators?: boolean;
    } = {}
  ) =>
    apiRequest<BatchJob>('/api/books/batch/quick-match', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bookIds, ...options }),
    }),
  batchRescan: (bookIds: string[], rescanMetadata = true) =>
    apiRequest<BatchJob>('/api/books/batch/rescan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bookIds, rescanMetadata }),
    }),
  batchImportFileMetadata: (payload: {
    bookIds?: string[];
    libraryId?: string;
    writeSidecar?: boolean;
    importCover?: boolean;
  }) =>
    apiRequest<BatchJob>('/api/books/batch/import-file-metadata', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  batchCheckFileMetadata: (payload: {
    bookIds?: string[];
    libraryId?: string;
    onlyUnchecked?: boolean;
  }) =>
    apiRequest<BatchJob>('/api/books/batch/check-file-metadata', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  batchSyncSidecars: (
    payload: {
      bookIds?: string[];
      libraryId?: string;
      scope?: 'matched_or_analyzed' | 'matched' | 'all';
      onlyMatched?: boolean;
      skipUpToDate?: boolean;
    } = {}
  ) =>
    apiRequest<BatchJob>('/api/books/batch/sync-sidecars', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  batchAnalyzeLoudness: (
    payload: { bookIds?: string[]; libraryId?: string; force?: boolean } = {}
  ) =>
    apiRequest<BatchJob>('/api/books/batch/analyze-loudness', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  batchRefreshRatings: (
    payload: {
      bookIds?: string[];
      seriesIds?: string[];
      libraryId?: string;
      onlyMissing?: boolean;
      region?: AudibleRegion;
      scopeLabel?: string;
    } = {}
  ) =>
    apiRequest<BatchJob>('/api/books/batch/refresh-ratings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  listBatchJobs: () =>
    apiRequest<{ items: BatchJob[]; dismissedJobIds?: string[] }>('/api/books/batch/jobs'),
  getBatchJob: (jobId: string) => apiRequest<BatchJob>(`/api/books/batch/jobs/${jobId}`),
  cancelBatchJob: (jobId: string) =>
    apiRequest<BatchJob>(`/api/books/batch/jobs/${jobId}/cancel`, {
      method: 'POST',
    }),
  pauseBatchJob: (jobId: string) =>
    apiRequest<BatchJob>(`/api/books/batch/jobs/${encodeURIComponent(jobId)}/pause`, {
      method: 'POST',
    }),
  resumeBatchJob: (jobId: string) =>
    apiRequest<BatchJob>(`/api/books/batch/jobs/${encodeURIComponent(jobId)}/resume`, {
      method: 'POST',
    }),
  retryBatchJob: (jobId: string) =>
    apiRequest<BatchJob>(`/api/books/batch/jobs/${encodeURIComponent(jobId)}/retry`, {
      method: 'POST',
    }),
  dismissBatchJob: (jobId: string) =>
    apiRequest<{ dismissed: true; jobId: string }>(
      `/api/books/batch/jobs/${encodeURIComponent(jobId)}/dismiss`,
      {
        method: 'POST',
      }
    ),
  dismissFinishedBatchJobs: (jobIds?: string[]) =>
    apiRequest<{ dismissedJobIds: string[] }>('/api/books/batch/jobs/dismiss-finished', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(jobIds ? { jobIds } : {}),
    }),
  downloadBatchZip: async (bookIds: string[]): Promise<void> => {
    await ensureFreshSession();
    const form = document.createElement('form');
    form.method = 'POST';
    form.action = '/api/books/batch/download';
    form.style.display = 'none';
    const input = document.createElement('input');
    input.type = 'hidden';
    input.name = 'bookIds';
    input.value = JSON.stringify(bookIds);
    form.appendChild(input);
    document.body.appendChild(form);
    form.submit();
    window.setTimeout(() => {
      form.remove();
    }, 1000);
  },
};
