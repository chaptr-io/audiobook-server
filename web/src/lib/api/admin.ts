import type {
  AudioIdentifyProvider,
  BookDetail,
  CreateAdminUserPayload,
  CreateSsoProviderPayload,
  RecycleBinSource,
  UpdateAdminUserPayload,
  UpdateSsoProviderPayload,
} from '../../types/api';
import { scansApi } from './scans';
import { typedRequest } from './typed-client';

export const adminApi = {
  ...scansApi,
  startPruneMissing: (libraryId?: string) =>
    typedRequest(
      'post',
      '/api/admin/library/missing/prune/start',
      libraryId ? { query: { libraryId } } : undefined
    ),
  pruneMissingBook: (id: string) =>
    typedRequest('delete', '/api/admin/library/missing/{id}', { params: { id } }),
  listUsers: () => typedRequest('get', '/api/admin/users'),
  createAdminUser: (payload: CreateAdminUserPayload) =>
    typedRequest('post', '/api/admin/users', { body: payload }),
  updateAdminUser: (userId: string, payload: UpdateAdminUserPayload) =>
    typedRequest('patch', '/api/admin/users/{id}', { params: { id: userId }, body: payload }),
  unlinkUserSsoIdentity: (userId: string, identityId: string) =>
    typedRequest('delete', '/api/admin/users/{id}/identities/{identityId}', {
      params: { id: userId, identityId },
    }),
  listSsoProviders: () => typedRequest('get', '/api/admin/sso/providers'),
  createSsoProvider: (payload: CreateSsoProviderPayload) =>
    typedRequest('post', '/api/admin/sso/providers', { body: payload }),
  updateSsoProvider: (providerId: string, payload: UpdateSsoProviderPayload) =>
    typedRequest('patch', '/api/admin/sso/providers/{id}', {
      params: { id: providerId },
      body: payload,
    }),
  deleteSsoProvider: (providerId: string) =>
    typedRequest('delete', '/api/admin/sso/providers/{id}', { params: { id: providerId } }),
  discoverSsoProvider: (issuerUrl: string) =>
    typedRequest('post', '/api/admin/sso/providers/discover', { body: { issuerUrl } }),
  getAdminSettings: () => typedRequest('get', '/api/admin/settings'),
  getAutoMatchSettings: () => typedRequest('get', '/api/admin/auto-match-settings'),
  updateAutoMatchSettings: (data: {
    providers?: Array<{
      id:
        | 'audible'
        | 'itunes'
        | 'google_books'
        | 'hardcover'
        | 'open_library'
        | 'librivox'
        | 'internet_archive';
      enabled: boolean;
    }>;
    ebookProviders?: Array<{
      id: 'hardcover' | 'itunes' | 'google_books' | 'open_library';
      enabled: boolean;
    }>;
    enrichAudibleWithAudnexus?: boolean;
    minConfidence?: number;
    confidentMatchThreshold?: number;
  }) => typedRequest('put', '/api/admin/auto-match-settings', { body: data }),
  getDefaultOrganizationSettings: () => typedRequest('get', '/api/admin/organization-settings'),
  updateDefaultOrganizationSettings: (
    data: Partial<import('../../types/api').LibraryOrganizationConfig>
  ) => typedRequest('put', '/api/admin/organization-settings', { body: data }),
  getGoogleBooksSettings: () => typedRequest('get', '/api/admin/google-books-settings'),
  updateGoogleBooksSettings: (data: { apiKey?: string; clear?: boolean }) =>
    typedRequest('put', '/api/admin/google-books-settings', { body: data }),
  getAudioIdentifySettings: () => typedRequest('get', '/api/admin/audio-identify-settings'),
  updateAudioIdentifySettings: (data: {
    enabled?: boolean;
    provider?: AudioIdentifyProvider;
    geminiModel?: string;
    openaiBaseUrl?: string;
    openaiModel?: string;
    introSeconds?: number;
    outroSeconds?: number;
    autoFallbackInInbox?: boolean;
    apiKey?: string;
    clearApiKey?: boolean;
  }) => typedRequest('put', '/api/admin/audio-identify-settings', { body: data }),
  testAudioIdentifySettings: (data?: {
    provider?: AudioIdentifyProvider;
    geminiModel?: string;
    openaiBaseUrl?: string;
    openaiModel?: string;
    apiKey?: string;
  }) =>
    typedRequest('post', '/api/admin/audio-identify-settings/test', {
      body: data ?? {},
      timeoutMs: 30_000,
    }),
  listAudioIdentifyGeminiModels: (apiKey?: string) =>
    typedRequest('post', '/api/admin/audio-identify-settings/gemini-models', {
      body: apiKey?.trim() ? { apiKey: apiKey.trim() } : {},
    }),
  getWhisperContainers: () =>
    typedRequest('get', '/api/admin/audio-identify-settings/whisper-containers'),
  controlWhisperContainer: (id: 'cpu' | 'nvidia' | 'vulkan', action: 'start' | 'stop') =>
    typedRequest('post', '/api/admin/audio-identify-settings/whisper-containers/{id}/{action}', {
      params: { id, action },
      timeoutMs: 30_000,
    }),
  updateAdminSettings: (data: {
    allowRegistration?: boolean;
    disableLocalLogin?: boolean;
    bookHistoryEnabled?: boolean;
    scanUsePathFallback?: boolean;
    writeSidecarMetadata?: boolean;
    writeSidecarCover?: boolean;
  }) => typedRequest('patch', '/api/admin/settings', { body: data }),
  clearAllBookHistory: () => typedRequest('delete', '/api/admin/book-history'),
  getScanHistory: (params?: {
    libraryId?: string;
    status?: 'running' | 'completed' | 'failed' | 'aborted' | 'cancelled';
    limit?: number;
    offset?: number;
  }) =>
    typedRequest('get', '/api/admin/scan/history', {
      query: {
        ...(params?.libraryId ? { libraryId: params.libraryId } : {}),
        ...(params?.status ? { status: params.status } : {}),
        ...(params?.limit !== undefined ? { limit: params.limit } : {}),
        ...(params?.offset !== undefined ? { offset: params.offset } : {}),
      },
    }),
  clearScanHistory: () => typedRequest('delete', '/api/admin/scan/history'),
  getInboxHistory: (params?: {
    action?: 'imported' | 'failed' | 'uploaded';
    limit?: number;
    offset?: number;
  }) =>
    typedRequest('get', '/api/inbox/history', {
      query: {
        ...(params?.action ? { action: params.action } : {}),
        ...(params?.limit !== undefined ? { limit: params.limit } : {}),
        ...(params?.offset !== undefined ? { offset: params.offset } : {}),
      },
    }),
  clearInboxHistory: () => typedRequest('delete', '/api/inbox/history'),
  getBookHistory: (bookId: string, params?: { limit?: number; offset?: number }) =>
    typedRequest('get', '/api/books/{id}/history', {
      params: { id: bookId },
      query: {
        ...(params?.limit !== undefined ? { limit: params.limit } : {}),
        ...(params?.offset !== undefined ? { offset: params.offset } : {}),
      },
    }),
  getBookPathHistory: (bookId: string) =>
    typedRequest('get', '/api/books/{id}/path-history', { params: { id: bookId } }),
  revertBookHistory: (
    bookId: string,
    entryId: string,
    data?: { fields?: string[]; writeSidecar?: boolean }
  ) =>
    typedRequest('post', '/api/books/{id}/history/{entryId}/revert', {
      params: { id: bookId, entryId },
      body: data ?? {},
    }),
  clearBookHistory: (bookId: string) =>
    typedRequest('delete', '/api/books/{id}/history', { params: { id: bookId } }),
  listRecycleBin: (options?: { libraryId?: string; source?: RecycleBinSource } | string) => {
    const query =
      typeof options === 'string'
        ? options
          ? { libraryId: options }
          : undefined
        : options
          ? {
              ...(options.libraryId ? { libraryId: options.libraryId } : {}),
              ...(options.source ? { source: options.source } : {}),
            }
          : undefined;
    return typedRequest('get', '/api/admin/recycle-bin', query ? { query } : undefined);
  },
  startRecycleRestore: (bookIds: string[]) =>
    typedRequest('post', '/api/admin/recycle-bin/restore/start', { body: { bookIds } }),
  startRecycleRestoreByBatch: (batchId: string) =>
    typedRequest('post', '/api/admin/recycle-bin/restore/start', { body: { batchId } }),
  startRecycleDelete: (options?: {
    bookIds?: string[];
    libraryId?: string;
    source?: RecycleBinSource;
  }) =>
    typedRequest('post', '/api/admin/recycle-bin/delete/start', {
      ...(options?.libraryId || options?.source
        ? {
            query: {
              ...(options.libraryId ? { libraryId: options.libraryId } : {}),
              ...(options.source ? { source: options.source } : {}),
            },
          }
        : {}),
      ...(options?.bookIds ? { body: { bookIds: options.bookIds } } : {}),
    }),
  getRecycledInboxStreamUrl: (id: string) =>
    `/api/admin/recycle-bin/inbox/${encodeURIComponent(id)}/stream`,
  getRecycledInboxCoverUrl: (id: string) =>
    `/api/admin/recycle-bin/inbox/${encodeURIComponent(id)}/cover`,
  getRecycledInboxEbookUrl: (id: string) =>
    `/api/admin/recycle-bin/inbox/${encodeURIComponent(id)}/ebook`,
  getRecycledBookEbookUrl: (id: string) =>
    `/api/admin/recycle-bin/books/${encodeURIComponent(id)}/ebook`,
  getRecycledInboxPlayback: (id: string) =>
    typedRequest('get', '/api/admin/recycle-bin/inbox/{id}/playback', {
      params: { id },
    }) as unknown as Promise<BookDetail>,
  getRecycledVersionStreamUrl: (id: string) =>
    `/api/admin/recycle-bin/versions/${encodeURIComponent(id)}/stream`,
  getRecycledVersionPlayback: (id: string) =>
    typedRequest('get', '/api/admin/recycle-bin/versions/{id}/playback', {
      params: { id },
    }) as unknown as Promise<BookDetail>,
  updateRecycleBinSettings: (retentionDays: number) =>
    typedRequest('patch', '/api/admin/recycle-bin/settings', { body: { retentionDays } }),
  getServerLogs: (params?: {
    level?: 'debug' | 'info' | 'warn' | 'error';
    scope?: string;
    q?: string;
    afterSeq?: number;
    limit?: number;
  }) =>
    typedRequest('get', '/api/admin/logs', {
      query: {
        ...(params?.level ? { level: params.level } : {}),
        ...(params?.scope ? { scope: params.scope } : {}),
        ...(params?.q ? { q: params.q } : {}),
        ...(params?.afterSeq !== undefined ? { afterSeq: params.afterSeq } : {}),
        ...(params?.limit !== undefined ? { limit: params.limit } : {}),
      },
    }),
  clearServerLogs: () => typedRequest('delete', '/api/admin/logs'),
  getSystemDiagnostics: () => typedRequest('get', '/api/admin/system', { cache: 'no-store' }),
  getAdminAndroidClients: () =>
    typedRequest('get', '/api/admin/android-clients', { cache: 'no-store' }),
};
