import type {
  ConnectAutoSyncInput,
  RemoteUserDataSyncInput,
  RunAutoSyncInput,
  UpdateAutoSyncInput,
  UserDataImportInput,
  UserDataSyncCategory,
} from '../../types/api';
import { typedRequest } from './typed-client';

export const userDataSyncApi = {
  exportUserData(categories?: UserDataSyncCategory[]) {
    return typedRequest('get', '/api/user-data/export', {
      ...(categories && categories.length > 0
        ? { query: { categories: categories.join(',') } }
        : {}),
      timeoutMs: 60_000,
    });
  },

  importUserData(input: UserDataImportInput) {
    return typedRequest('post', '/api/user-data/import', {
      body: input,
      timeoutMs: 60_000,
    });
  },

  remoteSyncUserData(input: RemoteUserDataSyncInput) {
    return typedRequest('post', '/api/user-data/remote-sync', {
      body: input,
      timeoutMs: 300_000,
    });
  },

  getAutoSyncSettings() {
    return typedRequest('get', '/api/user-data/auto-sync');
  },

  connectAutoSync(input: ConnectAutoSyncInput) {
    return typedRequest('post', '/api/user-data/auto-sync/connect', {
      body: input,
      timeoutMs: 30_000,
    });
  },

  updateAutoSyncSettings(input: UpdateAutoSyncInput) {
    return typedRequest('patch', '/api/user-data/auto-sync', {
      body: input,
    });
  },

  runAutoSync(input?: RunAutoSyncInput) {
    return typedRequest('post', '/api/user-data/auto-sync/run', {
      body: input ?? {},
      timeoutMs: 300_000,
    });
  },

  runAutoSyncAsync(input?: RunAutoSyncInput) {
    return typedRequest('post', '/api/user-data/auto-sync/run-async', {
      body: input ?? {},
    });
  },

  remoteSyncUserDataAsync(input: RemoteUserDataSyncInput) {
    return typedRequest('post', '/api/user-data/remote-sync/async', {
      body: input,
    });
  },

  getServerSyncJobResult(jobId: string) {
    return typedRequest('get', '/api/user-data/sync-jobs/{jobId}/result', {
      params: { jobId },
    });
  },

  disconnectAutoSync() {
    return typedRequest('delete', '/api/user-data/auto-sync');
  },
};
