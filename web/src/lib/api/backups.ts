import { ApiError, ensureFreshSession, refreshAuthCookieDetailed } from './client';
import { type ApiResponse, typedRequest } from './typed-client';

export interface RestoreUploadProgress {
  loadedBytes: number;
  totalBytes: number;
}

export const backupsApi = {
  getBackups() {
    return typedRequest('get', '/api/admin/backups');
  },

  createBackup(options: { includeCovers?: boolean } = {}) {
    return typedRequest('post', '/api/admin/backups', {
      body: { includeCovers: options.includeCovers ?? true },
    });
  },

  deleteBackup(filename: string) {
    return typedRequest('delete', '/api/admin/backups/{filename}', {
      params: { filename },
    });
  },

  getBackupDownloadUrl(filename: string): string {
    return `/api/admin/backups/${encodeURIComponent(filename)}/download`;
  },

  startRestoreBackup(filename: string, options: { clearSessions?: boolean } = {}) {
    return typedRequest('post', '/api/admin/backups/{filename}/restore/start', {
      params: { filename },
      body: { clearSessions: options.clearSessions ?? true },
    });
  },

  getRestoreBackupResult(jobId: string) {
    return typedRequest('get', '/api/admin/backups/restore/{jobId}/result', {
      params: { jobId },
    });
  },

  async startRestoreBackupUpload(
    file: File,
    options: {
      clearSessions?: boolean;
      signal?: AbortSignal;
      onProgress?: (progress: RestoreUploadProgress) => void;
    } = {}
  ): Promise<ApiResponse<'/api/admin/backups/restore-upload/start', 'post'>> {
    await ensureFreshSession();
    const sendOnce = () =>
      new Promise<ApiResponse<'/api/admin/backups/restore-upload/start', 'post'>>(
        (resolve, reject) => {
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
              resolve(parsed as ApiResponse<'/api/admin/backups/restore-upload/start', 'post'>);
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

          xhr.setRequestHeader('Content-Type', 'application/gzip');
          xhr.setRequestHeader('X-Backup-Filename', encodeURIComponent(file.name));
          xhr.setRequestHeader('X-Clear-Sessions', String(options.clearSessions ?? true));
          xhr.send(file);
        }
      );

    try {
      return await sendOnce();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401 && !options.signal?.aborted) {
        const refreshed = await refreshAuthCookieDetailed();
        if (refreshed === 'ok' && !options.signal?.aborted) {
          return await sendOnce();
        }
      }
      throw err;
    }
  },
};
