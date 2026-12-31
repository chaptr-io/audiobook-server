import type {
  AudibleRegion,
  InboxRoutingRule,
  InboxScanResponse,
  InboxStagedItem,
  QuickMatchProvider,
} from '../../types/api';
import { ApiError, ensureFreshSession, refreshAuthCookieDetailed } from './client';
import { type ApiResponse, typedRequest } from './typed-client';

export const inboxApi = {
  getInboxStreamUrl: (sourceRelativePath: string): string => {
    const qs = new URLSearchParams({ path: sourceRelativePath });
    return `/api/inbox/stream?${qs.toString()}`;
  },
  getInboxEbookUrl: (sourceRelativePath: string): string => {
    const qs = new URLSearchParams({ path: sourceRelativePath });
    return `/api/inbox/ebook?${qs.toString()}`;
  },
  getInboxCoverUrl: (sourceRelativePath: string, trackRelativePath?: string | null): string => {
    const qs = new URLSearchParams({ sourceRelativePath });
    if (trackRelativePath) {
      qs.set('trackRelativePath', trackRelativePath);
    }
    return `/api/inbox/cover?${qs.toString()}`;
  },
  getInboxFileMetadata: (relativePath: string, options?: { signal?: AbortSignal }) =>
    typedRequest('get', '/api/inbox/file-metadata', {
      query: { path: relativePath },
      ...(options?.signal ? { signal: options.signal } : {}),
    }),
  getInboxConfig: () => typedRequest('get', '/api/inbox/config'),
  getInboxCount: (signal?: AbortSignal) =>
    typedRequest('get', '/api/inbox/count', signal ? { signal } : undefined),
  updateInboxConfig: (patch: {
    inboxPath?: string | null;
    defaultLibraryId?: string | null;
    audibleRegion?: AudibleRegion;
    autoQuickMatch?: boolean;
    excludeTranslators?: boolean;
    analyzeLoudness?: boolean;
    routingRules?: InboxRoutingRule[];
  }) => typedRequest('patch', '/api/inbox/config', { body: patch }),
  startInboxScan: (options?: {
    region?: AudibleRegion;
    autoQuickMatch?: boolean;
    force?: boolean;
    skipMatched?: boolean;
  }) => typedRequest('post', '/api/inbox/scan/start', { body: options ?? {} }),
  getInboxScanResult: async (
    jobId?: string,
    options?: { signal?: AbortSignal }
  ): Promise<InboxScanResponse | null> => {
    const result = await typedRequest('get', '/api/inbox/scan/result', {
      ...(jobId ? { query: { jobId } } : {}),
      ...(options?.signal ? { signal: options.signal } : {}),
    });
    return (result as InboxScanResponse | undefined) ?? null;
  },
  previewInbox: async (
    items: InboxStagedItem[],
    options?: {
      signal?: AbortSignal;
      patches?: Array<Partial<InboxStagedItem> & { id: string }>;
    }
  ) => {
    if (options?.patches && options.patches.length > 0 && options.patches.length < items.length) {
      try {
        return await typedRequest('post', '/api/inbox/preview', {
          body: {
            patches: options.patches,
            expectedItemCount: items.length,
          },
          ...(options.signal ? { signal: options.signal } : {}),
        });
      } catch (err) {
        if (err instanceof ApiError && err.status === 409) {
          return typedRequest('post', '/api/inbox/preview', {
            body: { items },
            ...(options.signal ? { signal: options.signal } : {}),
          });
        }
        throw err;
      }
    }
    return typedRequest('post', '/api/inbox/preview', {
      body: { items },
      ...(options?.signal ? { signal: options.signal } : {}),
    });
  },
  splitInboxItem: (
    params: {
      sourceRelativePath: string;
      trackRelativePaths: string[];
      region?: AudibleRegion;
      autoQuickMatch?: boolean;
    },
    options?: { signal?: AbortSignal }
  ) =>
    typedRequest('post', '/api/inbox/split', {
      body: params,
      ...(options?.signal ? { signal: options.signal } : {}),
    }),
  startInboxSplit: (params: {
    sourceRelativePath: string;
    trackRelativePaths: string[];
    region?: AudibleRegion;
    autoQuickMatch?: boolean;
  }) =>
    typedRequest('post', '/api/inbox/split/start', {
      body: params,
    }),
  completeInboxUploadBatch: (payload: {
    uploadedCount: number;
    failedCount?: number;
    totalBytes?: number;
    durationMs?: number;
    targetFolder?: string | null;
    files?: string[];
  }) =>
    typedRequest('post', '/api/inbox/upload/complete', {
      body: payload,
    }),
  searchInboxAudible: (
    params: {
      title?: string;
      author?: string;
      publisher?: string;
      series?: string;
      seriesIndex?: string;
      asin?: string;
      isbn?: string;
      durationSec?: number;
      narrators?: string[];
      explicitNarrator?: boolean;
      relativePath?: string;
      region?: AudibleRegion;
      provider?: QuickMatchProvider;
      mediaType?: 'audiobook' | 'ebook';
    },
    options?: { signal?: AbortSignal }
  ) =>
    typedRequest('get', '/api/inbox/audible-search', {
      query: {
        ...(params.title?.trim() ? { title: params.title.trim() } : {}),
        ...(params.author?.trim() ? { author: params.author.trim() } : {}),
        ...(params.publisher?.trim() ? { publisher: params.publisher.trim() } : {}),
        ...(params.series?.trim() ? { series: params.series.trim() } : {}),
        ...(params.seriesIndex?.trim() ? { seriesIndex: params.seriesIndex.trim() } : {}),
        ...(params.asin?.trim() ? { asin: params.asin.trim() } : {}),
        ...(params.isbn?.trim() ? { isbn: params.isbn.trim() } : {}),
        ...(typeof params.durationSec === 'number' && params.durationSec > 0
          ? { durationSec: Math.round(params.durationSec) }
          : {}),
        ...(params.narrators && params.narrators.length > 0
          ? { narrators: params.narrators.join(', ') }
          : {}),
        ...(params.explicitNarrator ? { explicitNarrator: 'true' as const } : {}),
        ...(params.relativePath?.trim() ? { relativePath: params.relativePath.trim() } : {}),
        ...(params.region ? { region: params.region } : {}),
        ...(params.provider ? { provider: params.provider } : {}),
        ...(params.mediaType ? { mediaType: params.mediaType } : {}),
      },
      ...(options?.signal ? { signal: options.signal } : {}),
    }),
  executeInboxImport: (items: InboxStagedItem[], analyzeLoudness?: boolean) =>
    typedRequest('post', '/api/inbox/import', {
      body: {
        items,
        ...(analyzeLoudness !== undefined ? { analyzeLoudness } : {}),
      },
    }),
  startInboxDelete: (
    items: Array<{
      sourceRelativePath: string;
      sourceKind: 'folder' | 'file';
      title?: string;
      author?: string | null;
      durationSec?: number;
    }>,
    mode: 'recycle_bin' | 'permanent' = 'recycle_bin',
    batchLabel?: string
  ) =>
    typedRequest('post', '/api/inbox/delete/start', {
      body: { items, mode, ...(batchLabel ? { batchLabel } : {}) },
    }),
  identifyInboxAudio: (
    payload: { trackRelativePaths: string[]; durationSec?: number | null },
    signal?: AbortSignal
  ) =>
    typedRequest('post', '/api/inbox/identify-audio', {
      body: payload,
      ...(signal ? { signal } : {}),
      timeoutMs: 120_000,
    }),
  startIdentifyInboxAudio: (payload: {
    trackRelativePaths: string[];
    durationSec?: number | null;
    title?: string;
    itemKey?: string;
  }) =>
    typedRequest('post', '/api/inbox/identify-audio/start', {
      body: payload,
    }),
  uploadInboxFile: async (
    file: File,
    relativePath: string,
    options?: {
      onProgress?: (loaded: number, total: number) => void;
      signal?: AbortSignal;
      skipActivityLog?: boolean;
    }
  ): Promise<ApiResponse<'/api/inbox/upload', 'post'>> => {
    await ensureFreshSession();
    const sendOnce = () =>
      new Promise<ApiResponse<'/api/inbox/upload', 'post'>>((resolve, reject) => {
        const qs = new URLSearchParams({ relativePath });
        if (options?.skipActivityLog) {
          qs.set('skipActivityLog', 'true');
        }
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
      });

    try {
      return await sendOnce();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401 && !options?.signal?.aborted) {
        const refreshed = await refreshAuthCookieDetailed();
        if (refreshed === 'ok' && !options?.signal?.aborted) {
          return await sendOnce();
        }
      }
      throw err;
    }
  },
};
