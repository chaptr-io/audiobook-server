import type {
  AdminAndroidClientsResponse,
  AdminSettings,
  AudioIdentifyProvider,
  AudioIdentifySettings,
  AdminSsoProvider,
  AdminSystemDiagnostics,
  AndroidApkInfo,
  BatchJob,
  BookDetail,
  BookHistoryResponse,
  BookPathHistoryResponse,
  CreateAdminUserPayload,
  CreateSsoProviderPayload,
  DiscoverSsoProviderResponse,
  InboxHistoryResponse,
  MissingLibraryResponse,
  RecycleBinListResponse,
  RecycleBinSource,
  RevertBookHistoryResponse,
  ScanBookAction,
  ScanHistoryResponse,
  ScanRun,
  ScanRunItemsResponse,
  UpdateAdminUserPayload,
  UpdateSsoProviderPayload,
  User,
} from '../../types/api';
import { apiRequest } from './client';

export const adminApi = {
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
  startPruneMissing: (libraryId?: string) => {
    const qs = libraryId ? `?libraryId=${encodeURIComponent(libraryId)}` : '';
    return apiRequest<BatchJob>(`/api/admin/library/missing/prune/start${qs}`, {
      method: 'POST',
    });
  },
  pruneMissingBook: (id: string) =>
    apiRequest<{ booksPruned: number; tracksPruned: number }>(`/api/admin/library/missing/${id}`, {
      method: 'DELETE',
    }),
  listUsers: () => apiRequest<{ users: User[] }>('/api/admin/users'),
  createAdminUser: (payload: CreateAdminUserPayload) =>
    apiRequest<{ user: User }>('/api/admin/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  updateAdminUser: (userId: string, payload: UpdateAdminUserPayload) =>
    apiRequest<{ user: User }>(`/api/admin/users/${userId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  unlinkUserSsoIdentity: (userId: string, identityId: string) =>
    apiRequest<{ ok: boolean }>(`/api/admin/users/${userId}/identities/${identityId}`, {
      method: 'DELETE',
    }),
  listSsoProviders: () => apiRequest<{ providers: AdminSsoProvider[] }>('/api/admin/sso/providers'),
  createSsoProvider: (payload: CreateSsoProviderPayload) =>
    apiRequest<{ provider: AdminSsoProvider }>('/api/admin/sso/providers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  updateSsoProvider: (providerId: string, payload: UpdateSsoProviderPayload) =>
    apiRequest<{ provider: AdminSsoProvider }>(`/api/admin/sso/providers/${providerId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  deleteSsoProvider: (providerId: string) =>
    apiRequest<{ ok: boolean }>(`/api/admin/sso/providers/${providerId}`, {
      method: 'DELETE',
    }),
  discoverSsoProvider: (issuerUrl: string) =>
    apiRequest<DiscoverSsoProviderResponse>('/api/admin/sso/providers/discover', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ issuerUrl }),
    }),
  getAdminSettings: () => apiRequest<AdminSettings>('/api/admin/settings'),
  getAutoMatchSettings: () =>
    apiRequest<{
      providers: Array<{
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
      enrichAudibleWithAudnexus: boolean;
      dramatizedInSeries: boolean;
      minConfidence: number;
      confidentMatchThreshold: number;
    }>('/api/admin/auto-match-settings'),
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
    enrichAudibleWithAudnexus?: boolean;
    dramatizedInSeries?: boolean;
    minConfidence?: number;
    confidentMatchThreshold?: number;
  }) =>
    apiRequest<{
      providers: Array<{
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
      enrichAudibleWithAudnexus: boolean;
      dramatizedInSeries: boolean;
      minConfidence: number;
      confidentMatchThreshold: number;
    }>('/api/admin/auto-match-settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    }),
  getGoogleBooksSettings: () =>
    apiRequest<{
      hasApiKey: boolean;
      configured: boolean;
      source: 'db' | 'env' | 'none';
    }>('/api/admin/google-books-settings'),
  updateGoogleBooksSettings: (data: { apiKey?: string; clear?: boolean }) =>
    apiRequest<{
      hasApiKey: boolean;
      configured: boolean;
      source: 'db' | 'env' | 'none';
    }>('/api/admin/google-books-settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    }),
  getAudioIdentifySettings: () =>
    apiRequest<AudioIdentifySettings>('/api/admin/audio-identify-settings'),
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
  }) =>
    apiRequest<AudioIdentifySettings>('/api/admin/audio-identify-settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    }),
  testAudioIdentifySettings: (data?: {
    provider?: AudioIdentifyProvider;
    geminiModel?: string;
    openaiBaseUrl?: string;
    openaiModel?: string;
    apiKey?: string;
  }) =>
    apiRequest<{ ok: boolean; message: string }>(
      '/api/admin/audio-identify-settings/test',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data ?? {}),
      },
      { timeoutMs: 30_000 }
    ),
  listAudioIdentifyGeminiModels: (apiKey?: string) =>
    apiRequest<{ models: Array<{ id: string; displayName: string }> }>(
      '/api/admin/audio-identify-settings/gemini-models',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(apiKey?.trim() ? { apiKey: apiKey.trim() } : {}),
      }
    ),
  updateAdminSettings: (data: {
    allowRegistration?: boolean;
    disableLocalLogin?: boolean;
    bookHistoryEnabled?: boolean;
  }) =>
    apiRequest<AdminSettings>('/api/admin/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    }),
  clearAllBookHistory: () =>
    apiRequest<{ deletedCount: number }>('/api/admin/book-history', {
      method: 'DELETE',
    }),
  getScanHistory: (params?: {
    libraryId?: string;
    status?: string;
    limit?: number;
    offset?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params?.libraryId) qs.set('libraryId', params.libraryId);
    if (params?.status) qs.set('status', params.status);
    if (params?.limit !== undefined) qs.set('limit', String(params.limit));
    if (params?.offset !== undefined) qs.set('offset', String(params.offset));
    const query = qs.toString();
    return apiRequest<ScanHistoryResponse>(`/api/admin/scan/history${query ? `?${query}` : ''}`);
  },
  clearScanHistory: () =>
    apiRequest<{ deletedCount: number }>('/api/admin/scan/history', {
      method: 'DELETE',
    }),
  getInboxHistory: (params?: {
    action?: 'imported' | 'failed' | 'uploaded';
    limit?: number;
    offset?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params?.action) qs.set('action', params.action);
    if (params?.limit !== undefined) qs.set('limit', String(params.limit));
    if (params?.offset !== undefined) qs.set('offset', String(params.offset));
    const query = qs.toString();
    return apiRequest<InboxHistoryResponse>(`/api/inbox/history${query ? `?${query}` : ''}`);
  },
  clearInboxHistory: () =>
    apiRequest<{ deletedCount: number }>('/api/inbox/history', {
      method: 'DELETE',
    }),
  getBookHistory: (bookId: string, params?: { limit?: number; offset?: number }) => {
    const qs = new URLSearchParams();
    if (params?.limit !== undefined) qs.set('limit', String(params.limit));
    if (params?.offset !== undefined) qs.set('offset', String(params.offset));
    const query = qs.toString();
    return apiRequest<BookHistoryResponse>(
      `/api/books/${encodeURIComponent(bookId)}/history${query ? `?${query}` : ''}`
    );
  },
  getBookPathHistory: (bookId: string) =>
    apiRequest<BookPathHistoryResponse>(`/api/books/${encodeURIComponent(bookId)}/path-history`),
  revertBookHistory: (
    bookId: string,
    entryId: string,
    data?: { fields?: string[]; writeSidecar?: boolean }
  ) =>
    apiRequest<RevertBookHistoryResponse>(
      `/api/books/${encodeURIComponent(bookId)}/history/${encodeURIComponent(entryId)}/revert`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data ?? {}),
      }
    ),
  clearBookHistory: (bookId: string) =>
    apiRequest<{ deletedCount: number }>(`/api/books/${encodeURIComponent(bookId)}/history`, {
      method: 'DELETE',
    }),
  listRecycleBin: (options?: { libraryId?: string; source?: RecycleBinSource } | string) => {
    const params = new URLSearchParams();
    if (typeof options === 'string') {
      if (options) params.set('libraryId', options);
    } else if (options) {
      if (options.libraryId) params.set('libraryId', options.libraryId);
      if (options.source) params.set('source', options.source);
    }
    const qs = params.toString();
    return apiRequest<RecycleBinListResponse>(`/api/admin/recycle-bin${qs ? `?${qs}` : ''}`);
  },
  startRecycleRestore: (bookIds: string[]) =>
    apiRequest<BatchJob>('/api/admin/recycle-bin/restore/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bookIds }),
    }),
  startRecycleDelete: (options?: {
    bookIds?: string[];
    libraryId?: string;
    source?: RecycleBinSource;
  }) => {
    const params = new URLSearchParams();
    if (options?.libraryId) params.set('libraryId', options.libraryId);
    if (options?.source) params.set('source', options.source);
    const qs = params.toString();
    return apiRequest<BatchJob>(`/api/admin/recycle-bin/delete/start${qs ? `?${qs}` : ''}`, {
      method: 'POST',
      headers: options?.bookIds ? { 'Content-Type': 'application/json' } : undefined,
      body: options?.bookIds ? JSON.stringify({ bookIds: options.bookIds }) : undefined,
    });
  },
  getRecycledInboxStreamUrl: (id: string) =>
    `/api/admin/recycle-bin/inbox/${encodeURIComponent(id)}/stream`,
  getRecycledInboxCoverUrl: (id: string) =>
    `/api/admin/recycle-bin/inbox/${encodeURIComponent(id)}/cover`,
  getRecycledInboxPlayback: (id: string) =>
    apiRequest<BookDetail>(`/api/admin/recycle-bin/inbox/${encodeURIComponent(id)}/playback`),
  getRecycledVersionStreamUrl: (id: string) =>
    `/api/admin/recycle-bin/versions/${encodeURIComponent(id)}/stream`,
  getRecycledVersionPlayback: (id: string) =>
    apiRequest<BookDetail>(`/api/admin/recycle-bin/versions/${encodeURIComponent(id)}/playback`),
  updateRecycleBinSettings: (retentionDays: number) =>
    apiRequest<{ retentionDays: number }>('/api/admin/recycle-bin/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ retentionDays }),
    }),
  androidApkInfo: () => apiRequest<AndroidApkInfo>('/api/mobile/android', { cache: 'no-store' }),
  getServerLogs: (params?: {
    level?: 'debug' | 'info' | 'warn' | 'error';
    scope?: string;
    q?: string;
    afterSeq?: number;
    limit?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params?.level) qs.set('level', params.level);
    if (params?.scope) qs.set('scope', params.scope);
    if (params?.q) qs.set('q', params.q);
    if (params?.afterSeq !== undefined) qs.set('afterSeq', String(params.afterSeq));
    if (params?.limit !== undefined) qs.set('limit', String(params.limit));
    const query = qs.toString();
    return apiRequest<{
      entries: Array<{
        seq: number;
        timestamp: string;
        level: 'debug' | 'info' | 'warn' | 'error';
        scope: string;
        message: string;
      }>;
      totalBuffered: number;
      scopes: string[];
      latestSeq: number;
    }>(`/api/admin/logs${query ? `?${query}` : ''}`);
  },
  clearServerLogs: () =>
    apiRequest<{ cleared: boolean }>('/api/admin/logs', {
      method: 'DELETE',
    }),
  getSystemDiagnostics: () =>
    apiRequest<AdminSystemDiagnostics>('/api/admin/system', { cache: 'no-store' }),
  getAdminAndroidClients: () =>
    apiRequest<AdminAndroidClientsResponse>('/api/admin/android-clients', { cache: 'no-store' }),
};
