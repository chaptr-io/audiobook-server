import type { ApiRequestBody } from '../../lib/api/typed-client';
import type { components } from '../api.generated';

export type UserDataExportSnapshot = components['schemas']['UserDataExportSnapshot'];
export type CategorySyncStats = components['schemas']['CategorySyncStats'];
export type BookMatchSummary = components['schemas']['BookMatchSummary'];
export type UserDataImportResult = components['schemas']['UserDataImportResult'];
export type UserDataSyncCategory = UserDataImportResult['categories'][number];
export type UserDataSyncMode = UserDataImportResult['mode'];
export type RemoteUserDataSyncResponse = components['schemas']['RemoteUserDataSyncResponse'];
export type UserDataRemoteDirection = RemoteUserDataSyncResponse['direction'];
export type UserAutoSyncSettings = components['schemas']['UserAutoSyncSettings'];
export type RunAutoSyncResponse = components['schemas']['RunAutoSyncResponse'];

export type UserDataImportInput = ApiRequestBody<'/api/user-data/import', 'post'>;
export type RemoteUserDataSyncInput = ApiRequestBody<'/api/user-data/remote-sync', 'post'>;
export type ConnectAutoSyncInput = ApiRequestBody<'/api/user-data/auto-sync/connect', 'post'>;
export type UpdateAutoSyncInput = ApiRequestBody<'/api/user-data/auto-sync', 'patch'>;
export type RunAutoSyncInput = ApiRequestBody<'/api/user-data/auto-sync/run', 'post'>;
