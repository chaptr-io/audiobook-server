import type {
  AndroidApkInfo,
  MissingLibraryResponse,
  ScanBookAction,
  ScanRun,
  ScanRunItemsResponse,
} from '../../types/api';
import { apiRequest } from './client';

export const scansApi = {
  triggerScan: (force = false, libraryId?: string, async = false) => {
    const qs = new URLSearchParams({
      force: force ? 'true' : 'false',
      async: async ? 'true' : 'false',
    });
    if (libraryId) qs.set('libraryId', libraryId);
    return apiRequest<ScanRun>(`/api/admin/scan?${qs.toString()}`, {
      method: 'POST',
    });
  },
  getScanStatus: (libraryId?: string) => {
    const qs = libraryId ? `?libraryId=${encodeURIComponent(libraryId)}` : '';
    return apiRequest<{
      isRunning: boolean;
      runningLibraryIds: string[];
      latestRun: ScanRun | null;
    }>(`/api/admin/scan${qs}`);
  },
  getScanRunItems: (runId: string, action?: ScanBookAction) => {
    const qs = action ? `?action=${encodeURIComponent(action)}` : '';
    return apiRequest<ScanRunItemsResponse>(
      `/api/admin/scan/${encodeURIComponent(runId)}/items${qs}`
    );
  },
  cancelScan: (runId: string) =>
    apiRequest<ScanRun>(`/api/admin/scan/${encodeURIComponent(runId)}/cancel`, {
      method: 'POST',
    }),
  listMissingBooks: (libraryId?: string, signal?: AbortSignal) => {
    const qs = libraryId ? `?libraryId=${encodeURIComponent(libraryId)}` : '';
    return apiRequest<MissingLibraryResponse>(
      `/api/admin/library/missing${qs}`,
      signal ? { signal } : {}
    );
  },
  androidApkInfo: () => apiRequest<AndroidApkInfo>('/api/mobile/android', { cache: 'no-store' }),
};
