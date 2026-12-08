import type {
  RemoteUserDataSyncInput,
  RemoteUserDataSyncResponse,
  UserDataExportSnapshot,
  UserDataImportInput,
  UserDataImportResult,
  UserDataSyncCategory,
} from '../../types/api';
import { apiRequest } from './client';

export const userDataSyncApi = {
  exportUserData(categories?: UserDataSyncCategory[]): Promise<UserDataExportSnapshot> {
    const params = new URLSearchParams();
    if (categories && categories.length > 0) {
      params.set('categories', categories.join(','));
    }
    const qs = params.toString();
    return apiRequest<UserDataExportSnapshot>(
      `/api/user-data/export${qs ? `?${qs}` : ''}`,
      {},
      { timeoutMs: 60_000 }
    );
  },

  importUserData(input: UserDataImportInput): Promise<UserDataImportResult> {
    return apiRequest<UserDataImportResult>(
      '/api/user-data/import',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      },
      { timeoutMs: 60_000 }
    );
  },

  remoteSyncUserData(input: RemoteUserDataSyncInput): Promise<RemoteUserDataSyncResponse> {
    return apiRequest<RemoteUserDataSyncResponse>(
      '/api/user-data/remote-sync',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      },
      { timeoutMs: 90_000 }
    );
  },
};
