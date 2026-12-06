import type { BackupsListResponse, BatchJob, RestoreBackupResponse } from '../../types/api';
import { apiRequest } from './client';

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
};
