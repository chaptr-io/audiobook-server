import type { ScanBookAction } from '../../types/api';
import { typedRequest } from './typed-client';

export const scansApi = {
  triggerScan: (force = false, libraryId?: string, async = false) =>
    typedRequest('post', '/api/admin/scan', {
      query: {
        force: force ? 'true' : 'false',
        async: async ? 'true' : 'false',
        ...(libraryId ? { libraryId } : {}),
      },
    }),
  getScanStatus: (libraryId?: string) =>
    typedRequest('get', '/api/admin/scan', libraryId ? { query: { libraryId } } : undefined),
  getScanRunItems: (runId: string, action?: ScanBookAction) =>
    typedRequest('get', '/api/admin/scan/{runId}/items', {
      params: { runId },
      ...(action ? { query: { action } } : {}),
    }),
  cancelScan: (runId: string) =>
    typedRequest('post', '/api/admin/scan/{runId}/cancel', { params: { runId } }),
  listMissingBooks: (libraryId?: string, signal?: AbortSignal) =>
    typedRequest('get', '/api/admin/library/missing', {
      ...(libraryId ? { query: { libraryId } } : {}),
      ...(signal ? { signal } : {}),
    }),
  androidApkInfo: () => typedRequest('get', '/api/mobile/android', { cache: 'no-store' }),
};
