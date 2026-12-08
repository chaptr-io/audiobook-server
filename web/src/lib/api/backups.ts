import type { BackupsListResponse, BatchJob, RestoreBackupResponse } from '../../types/api';
import { ApiError, apiRequest } from './client';

export interface RestoreUploadProgress {
  loadedBytes: number;
  totalBytes: number;
}

export const backupsApi = {
  getBackups() {
    return apiRequest<BackupsListResponse>('/api/admin/backups');
  },

  createBackup(options: { includeCovers?: boolean } = {}) {
    return apiRequest<BatchJob>('/api/admin/backups', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ includeCovers: options.includeCovers ?? true }),
    });
  },

  deleteBackup(filename: string) {
    return apiRequest<{ deleted: boolean; filename: string }>(
      `/api/admin/backups/${encodeURIComponent(filename)}`,
      { method: 'DELETE' }
    );
  },

  getBackupDownloadUrl(filename: string): string {
    return `/api/admin/backups/${encodeURIComponent(filename)}/download`;
  },

  restoreBackup(filename: string, options: { clearSessions?: boolean } = {}) {
    return apiRequest<RestoreBackupResponse>(
      `/api/admin/backups/${encodeURIComponent(filename)}/restore`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clearSessions: options.clearSessions ?? true }),
      },
      { timeoutMs: 120_000 }
    );
  },

  startRestoreBackup(filename: string, options: { clearSessions?: boolean } = {}) {
    return apiRequest<BatchJob>(
      `/api/admin/backups/${encodeURIComponent(filename)}/restore/start`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clearSessions: options.clearSessions ?? true }),
      }
    );
  },

  getRestoreBackupResult(jobId: string) {
    return apiRequest<RestoreBackupResponse>(
      `/api/admin/backups/restore/${encodeURIComponent(jobId)}/result`
    );
  },

  restoreBackupUpload(file: File, options: { clearSessions?: boolean } = {}) {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('clearSessions', String(options.clearSessions ?? true));
    return apiRequest<RestoreBackupResponse>(
      '/api/admin/backups/restore-upload',
      {
        method: 'POST',
        body: formData,
      },
      { timeoutMs: 180_000 }
    );
  },

  startRestoreBackupUpload(
    file: File,
    options: {
      clearSessions?: boolean;
      signal?: AbortSignal;
      onProgress?: (progress: RestoreUploadProgress) => void;
    } = {}
  ): Promise<BatchJob> {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/admin/backups/restore-upload/start', true);
      xhr.withCredentials = true;

      const onAbort = () => {
        xhr.abort();
      };
      if (options.signal) {
        if (options.signal.aborted) {
          reject(new DOMException('Upload cancelled', 'AbortError'));
          return;
        }
        options.signal.addEventListener('abort', onAbort, { once: true });
      }

      const cleanup = () => {
        options.signal?.removeEventListener('abort', onAbort);
      };

      xhr.upload.onprogress = (event) => {
        const total = event.lengthComputable && event.total > 0 ? event.total : file.size;
        options.onProgress?.({
          loadedBytes: Math.min(event.loaded, total),
          totalBytes: total,
        });
      };

      xhr.onload = () => {
        cleanup();
        let parsed: unknown = null;
        try {
          parsed = xhr.responseText ? JSON.parse(xhr.responseText) : null;
        } catch {
          // ignore non-JSON
        }
        if (xhr.status >= 200 && xhr.status < 300 && parsed) {
          resolve(parsed as BatchJob);
          return;
        }
        const message =
          (parsed &&
          typeof parsed === 'object' &&
          'error' in parsed &&
          typeof parsed.error === 'string'
            ? parsed.error
            : null) ||
          xhr.statusText ||
          `Upload failed (${xhr.status})`;
        reject(new ApiError(xhr.status || 500, message));
      };

      xhr.onerror = () => {
        cleanup();
        reject(new ApiError(0, 'Network error while uploading backup archive'));
      };

      xhr.onabort = () => {
        cleanup();
        reject(new DOMException('Upload cancelled', 'AbortError'));
      };

      const formData = new FormData();
      formData.append('file', file);
      formData.append('clearSessions', String(options.clearSessions ?? true));
      xhr.send(formData);
    });
  },
};
