import type {
  AudibleRegion,
  AudioIdentifyResult,
  BatchJob,
  InboxAudibleSearchResponse,
  InboxConfigResponse,
  InboxCountResponse,
  InboxRoutingRule,
  InboxScanResponse,
  InboxStagedItem,
  QuickMatchProvider,
} from '../../types/api';
import { ApiError, apiRequest } from './client';

export const inboxApi = {
  getInboxStreamUrl: (sourceRelativePath: string): string => {
    const qs = new URLSearchParams({ path: sourceRelativePath });
    return `/api/inbox/stream?${qs.toString()}`;
  },
  getInboxConfig: () => apiRequest<InboxConfigResponse>('/api/inbox/config'),
  getInboxCount: (signal?: AbortSignal) =>
    apiRequest<InboxCountResponse>('/api/inbox/count', { signal }),
  updateInboxConfig: (patch: {
    inboxPath?: string | null;
    defaultLibraryId?: string | null;
    audibleRegion?: AudibleRegion;
    autoQuickMatch?: boolean;
    excludeTranslators?: boolean;
    writeSidecar?: boolean;
    analyzeLoudness?: boolean;
    routingRules?: InboxRoutingRule[];
  }) =>
    apiRequest<InboxConfigResponse>('/api/inbox/config', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    }),
  startInboxScan: (options?: {
    region?: AudibleRegion;
    autoQuickMatch?: boolean;
    force?: boolean;
    skipMatched?: boolean;
  }) =>
    apiRequest<BatchJob>('/api/inbox/scan/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(options ?? {}),
    }),
  getInboxScanResult: async (jobId?: string): Promise<InboxScanResponse | null> => {
    const qs = jobId ? `?jobId=${encodeURIComponent(jobId)}` : '';
    const result = await apiRequest<InboxScanResponse | undefined>(`/api/inbox/scan/result${qs}`);
    return result ?? null;
  },
  previewInbox: (items: InboxStagedItem[], options?: { signal?: AbortSignal }) =>
    apiRequest<{ items: InboxStagedItem[] }>('/api/inbox/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items }),
      signal: options?.signal,
    }),
  splitInboxItem: (
    params: {
      sourceRelativePath: string;
      trackRelativePaths: string[];
      region?: AudibleRegion;
      autoQuickMatch?: boolean;
    },
    options?: { signal?: AbortSignal }
  ) =>
    apiRequest<{ items: InboxStagedItem[] }>('/api/inbox/split', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
      signal: options?.signal,
    }),
  searchInboxAudible: (
    params: {
      title?: string;
      author?: string;
      asin?: string;
      isbn?: string;
      durationSec?: number;
      narrators?: string[];
      explicitNarrator?: boolean;
      relativePath?: string;
      region?: AudibleRegion;
      provider?: QuickMatchProvider;
    },
    options?: { signal?: AbortSignal }
  ) => {
    const qs = new URLSearchParams();
    if (params.title?.trim()) qs.set('title', params.title.trim());
    if (params.author?.trim()) qs.set('author', params.author.trim());
    if (params.asin?.trim()) qs.set('asin', params.asin.trim());
    if (params.isbn?.trim()) qs.set('isbn', params.isbn.trim());
    if (typeof params.durationSec === 'number' && params.durationSec > 0) {
      qs.set('durationSec', String(Math.round(params.durationSec)));
    }
    if (params.narrators && params.narrators.length > 0) {
      qs.set('narrators', params.narrators.join(', '));
    }
    if (params.explicitNarrator) {
      qs.set('explicitNarrator', 'true');
    }
    if (params.relativePath?.trim()) qs.set('relativePath', params.relativePath.trim());
    if (params.region) qs.set('region', params.region);
    if (params.provider) qs.set('provider', params.provider);
    return apiRequest<InboxAudibleSearchResponse>(`/api/inbox/audible-search?${qs.toString()}`, {
      signal: options?.signal,
    });
  },
  executeInboxImport: (
    items: InboxStagedItem[],
    writeSidecar?: boolean,
    analyzeLoudness?: boolean
  ) =>
    apiRequest<BatchJob>('/api/inbox/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items,
        ...(writeSidecar !== undefined ? { writeSidecar } : {}),
        ...(analyzeLoudness !== undefined ? { analyzeLoudness } : {}),
      }),
    }),
  startInboxDelete: (
    items: Array<{
      sourceRelativePath: string;
      sourceKind: 'folder' | 'file';
      title?: string;
      author?: string | null;
      durationSec?: number;
    }>,
    mode: 'recycle_bin' | 'permanent' = 'recycle_bin'
  ) =>
    apiRequest<BatchJob>('/api/inbox/delete/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items, mode }),
    }),
  identifyInboxAudio: (
    payload: { trackRelativePaths: string[]; durationSec?: number | null },
    signal?: AbortSignal
  ) =>
    apiRequest<AudioIdentifyResult>(
      '/api/inbox/identify-audio',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal,
      },
      { timeoutMs: 120_000 }
    ),
  uploadInboxFile: (
    file: File,
    relativePath: string,
    options?: {
      onProgress?: (loaded: number, total: number) => void;
      signal?: AbortSignal;
    }
  ): Promise<{ relativePath: string; filename: string; sizeBytes: number }> =>
    new Promise((resolve, reject) => {
      const qs = new URLSearchParams({ relativePath });
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `/api/inbox/upload?${qs.toString()}`);
      xhr.withCredentials = true;
      xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');

      const onAbort = () => {
        xhr.abort();
      };
      if (options?.signal) {
        if (options.signal.aborted) {
          reject(new DOMException('Upload aborted', 'AbortError'));
          return;
        }
        options.signal.addEventListener('abort', onAbort, { once: true });
      }

      const cleanup = () => {
        options?.signal?.removeEventListener('abort', onAbort);
      };

      xhr.upload.onprogress = (event) => {
        const total = event.lengthComputable && event.total > 0 ? event.total : file.size;
        options?.onProgress?.(event.loaded, total);
      };

      xhr.onload = () => {
        cleanup();
        let data: {
          error?: string;
          relativePath?: string;
          filename?: string;
          sizeBytes?: number;
        } | null = null;
        try {
          data = JSON.parse(xhr.responseText);
        } catch {
          data = null;
        }
        if (xhr.status >= 200 && xhr.status < 300 && data?.relativePath) {
          resolve({
            relativePath: data.relativePath,
            filename: data.filename ?? file.name,
            sizeBytes: data.sizeBytes ?? file.size,
          });
        } else {
          reject(
            new ApiError(
              xhr.status || 500,
              data?.error || `Upload failed (HTTP ${xhr.status || 500})`
            )
          );
        }
      };

      xhr.onerror = () => {
        cleanup();
        reject(new ApiError(0, 'Network error while uploading file'));
      };

      xhr.onabort = () => {
        cleanup();
        reject(new DOMException('Upload aborted', 'AbortError'));
      };

      xhr.send(file);
    }),
};
