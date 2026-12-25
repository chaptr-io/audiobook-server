import type {
  ApplyAudibleMatchInput,
  AudioIdentifyResult,
  AudibleBookMatch,
  AudibleRegion,
  AudibleSearchInfo,
  BatchJob,
  BookAudibleSearchResponse,
  BookDetail,
  BookLibraryFiles,
  BookReviewsResponse,
  BookSummary,
  DownloadCheckResponse,
  EmbedJob,
  LibraryParentDirectory,
  MetadataSourcesResponse,
  QuickMatchProvider,
  UpdateBookMetadataInput,
} from '../../types/api';
import type { CoverAmbientPalette } from '../cover-palette';
import { apiRequest } from './client';
import { getCachedApiRequest } from './route-cache';

export const booksApi = {
  listBooks: (
    params?: {
      libraryId?: string;
      search?: string;
      matched?: boolean;
      organized?: boolean;
      inProgress?: boolean;
      fileMetadataSync?: 'synced' | 'out_of_sync' | 'unchecked';
      sort?: 'title' | 'author' | 'series' | 'recent' | 'duration' | 'duration_asc' | 'relevance';
      includeMissing?: boolean;
      compact?: boolean;
      includeOrgStatus?: boolean;
      limit?: number;
      offset?: number;
      noCache?: boolean;
    },
    signal?: AbortSignal
  ) => {
    const qs = new URLSearchParams();
    if (params?.libraryId) qs.set('libraryId', params.libraryId);
    if (params?.search) qs.set('search', params.search);
    if (params?.matched !== undefined) qs.set('matched', params.matched ? 'true' : 'false');
    if (params?.organized !== undefined) qs.set('organized', params.organized ? 'true' : 'false');
    if (params?.inProgress !== undefined)
      qs.set('inProgress', params.inProgress ? 'true' : 'false');
    if (params?.fileMetadataSync) qs.set('fileMetadataSync', params.fileMetadataSync);
    if (params?.sort) qs.set('sort', params.sort);
    if (params?.includeMissing) qs.set('includeMissing', 'true');
    if (params?.compact) qs.set('compact', 'true');
    if (params?.includeOrgStatus === false) qs.set('includeOrgStatus', 'false');
    if (params?.limit) qs.set('limit', String(params.limit));
    if (params?.offset) qs.set('offset', String(params.offset));
    const queryStr = qs.toString();
    const url = `/api/books${queryStr ? `?${queryStr}` : ''}`;
    return getCachedApiRequest(
      url,
      () =>
        apiRequest<{ total: number; limit: number; offset: number; items: BookSummary[] }>(
          url,
          signal ? { signal } : {}
        ),
      { signal, ttlMs: params?.noCache ? 0 : undefined }
    );
  },
  listAllBooks: async (
    params?: {
      libraryId?: string;
      search?: string;
      includeMissing?: boolean;
      includeOrgStatus?: boolean;
    },
    signal?: AbortSignal,
    onFirstPage?: (page: { total: number; items: BookSummary[] }) => void
  ) => {
    const pageSize = 2000;
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    const firstPage = await booksApi.listBooks(
      {
        ...params,
        compact: true,
        limit: pageSize,
        offset: 0,
      },
      signal
    );

    const total = firstPage.total;
    if (firstPage.items.length === 0 || firstPage.items.length >= total) {
      return { total, items: firstPage.items };
    }

    onFirstPage?.({ total, items: firstPage.items });

    const offsets: number[] = [];
    for (let offset = firstPage.items.length; offset < total; offset += pageSize) {
      offsets.push(offset);
    }

    const remainingPages = await Promise.all(
      offsets.map((offset) =>
        booksApi.listBooks(
          {
            ...params,
            compact: true,
            limit: pageSize,
            offset,
          },
          signal
        )
      )
    );

    const items = [...firstPage.items];
    for (const page of remainingPages) {
      items.push(...page.items);
    }

    return { total, items };
  },
  getBooksOrgStatus: (
    params?: { libraryId?: string; includeMissing?: boolean },
    signal?: AbortSignal
  ) => {
    const qs = new URLSearchParams();
    if (params?.libraryId) qs.set('libraryId', params.libraryId);
    if (params?.includeMissing) qs.set('includeMissing', 'true');
    const q = qs.toString();
    const url = `/api/books/org-status${q ? `?${q}` : ''}`;
    return getCachedApiRequest(
      url,
      () => apiRequest<{ statuses: Record<string, boolean> }>(url, signal ? { signal } : {}),
      { signal }
    );
  },
  getBook: (id: string, versionId?: string) => {
    const qs = versionId ? `?versionId=${encodeURIComponent(versionId)}` : '';
    return apiRequest<BookDetail>(`/api/books/${id}${qs}`);
  },
  checkDownloads: (bookIds: string[]) =>
    apiRequest<DownloadCheckResponse>('/api/books/download-check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bookIds }),
    }),
  updateBook: (id: string, data: UpdateBookMetadataInput) =>
    apiRequest<{ book: BookSummary; sidecarWritten: boolean }>(`/api/books/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    }),
  uploadCover: async (id: string, file: File, writeSidecar = true) => {
    const form = new FormData();
    form.append('file', file);
    return apiRequest<{
      coverUrl: string;
      coverPalette?: CoverAmbientPalette | null;
      sidecarWritten: boolean;
    }>(`/api/books/${id}/cover?writeSidecar=${writeSidecar ? 'true' : 'false'}`, {
      method: 'PUT',
      body: form,
    });
  },
  startEmbed: (id: string, embedCover = true, embedChapters = false) =>
    apiRequest<EmbedJob>(`/api/books/${id}/embed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ embedCover, embedChapters }),
    }),
  updateBookChapters: (
    id: string,
    chapters: Array<{ title: string; startSec: number; endSec?: number }>
  ) =>
    apiRequest<{
      chapters: Array<{
        id: string;
        trackId: string;
        chapterIndex: number;
        title: string;
        startSec: number;
        endSec: number;
      }>;
      sidecarUpdated: boolean;
    }>(`/api/books/${id}/chapters`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chapters }),
    }),
  detectSilenceChapters: (
    id: string,
    options?: { noiseDb?: number; minSilenceSec?: number; minChapterSec?: number }
  ) =>
    apiRequest<BatchJob>(`/api/books/${id}/chapters/detect-silence`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(options ?? {}),
    }),
  getLatestSilenceDetect: (id: string) =>
    apiRequest<
      | { status: 'none' }
      | { status: 'running'; job: BatchJob }
      | {
          status: 'completed';
          jobId: string;
          chapters: Array<{ title: string; startSec: number; endSec: number }>;
          silenceCount: number;
          durationSec: number;
        }
    >(`/api/books/${id}/chapters/detect-silence/latest`),
  getSilenceDetectResult: (id: string, jobId: string) =>
    apiRequest<{
      chapters: Array<{ title: string; startSec: number; endSec: number }>;
      silenceCount: number;
      durationSec: number;
    }>(`/api/books/${id}/chapters/detect-silence/${encodeURIComponent(jobId)}`),
  fetchAudibleChapters: (id: string, options?: { asin?: string; region?: string }) => {
    const params = new URLSearchParams();
    if (options?.asin) params.set('asin', options.asin);
    if (options?.region) params.set('region', options.region);
    const qs = params.toString() ? `?${params.toString()}` : '';
    return apiRequest<{
      asin: string;
      region: string;
      runtimeLengthSec: number;
      chapters: Array<{ title: string; startSec: number; endSec: number }>;
    }>(`/api/books/${id}/chapters/audible${qs}`);
  },
  parseChapters: (id: string, format: 'cue' | 'text', content: string) =>
    apiRequest<{
      chapters: Array<{ title: string; startSec: number; endSec: number }>;
    }>(`/api/books/${id}/chapters/parse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ format, content }),
    }),
  getEmbedStatus: (id: string) => apiRequest<{ job: EmbedJob | null }>(`/api/books/${id}/embed`),
  cancelEmbed: (id: string) =>
    apiRequest<{ outcome: 'cancelled' | 'cancelling' | 'not_running'; job: EmbedJob }>(
      `/api/books/${id}/embed/cancel`,
      { method: 'POST' }
    ),
  getBookFiles: (id: string) => apiRequest<BookLibraryFiles>(`/api/books/${id}/files`),
  deleteBookFile: (id: string, relativePath: string) =>
    apiRequest<{ deleted: boolean; relativePath: string }>(
      `/api/books/${id}/files?path=${encodeURIComponent(relativePath)}`,
      { method: 'DELETE' }
    ),
  getBookDirectory: (id: string, relativePath: string) =>
    apiRequest<LibraryParentDirectory>(
      `/api/books/${id}/files/directory?path=${encodeURIComponent(relativePath)}`
    ),
  getMetadataSources: (id: string, trackId?: string, signal?: AbortSignal) => {
    const qs = trackId ? `?trackId=${encodeURIComponent(trackId)}` : '';
    return apiRequest<MetadataSourcesResponse>(`/api/books/${id}/metadata-sources${qs}`, {
      signal,
    });
  },
  refreshMetadataSources: (id: string, trackId?: string, signal?: AbortSignal) => {
    const qs = trackId ? `?trackId=${encodeURIComponent(trackId)}` : '';
    return apiRequest<MetadataSourcesResponse>(`/api/books/${id}/metadata-sources/refresh${qs}`, {
      method: 'POST',
      signal,
    });
  },
  importMetadataSource: (
    id: string,
    payload: {
      source: 'sidecar' | 'file';
      trackId?: string;
      importCover?: boolean;
      writeSidecar?: boolean;
    }
  ) =>
    apiRequest<{ book: BookSummary; coverUpdated: boolean; sidecarWritten: boolean }>(
      `/api/books/${id}/metadata-sources/import`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }
    ),
  searchAudible: (params: {
    title?: string;
    author?: string;
    asin?: string;
    region?: AudibleRegion;
  }) => {
    const qs = new URLSearchParams();
    if (params.title?.trim()) qs.set('title', params.title.trim());
    if (params.author?.trim()) qs.set('author', params.author.trim());
    if (params.asin?.trim()) qs.set('asin', params.asin.trim());
    if (params.region) qs.set('region', params.region);
    return apiRequest<{ items: AudibleBookMatch[]; searchInfo?: AudibleSearchInfo }>(
      `/api/books/audible/search?${qs.toString()}`
    );
  },
  searchBookAudible: (
    bookId: string,
    params: {
      mode?: 'auto' | 'manual';
      title?: string;
      author?: string;
      narrator?: string;
      asin?: string;
      isbn?: string;
      region?: AudibleRegion;
      provider?: QuickMatchProvider;
    }
  ) => {
    const qs = new URLSearchParams();
    if (params.mode) qs.set('mode', params.mode);
    if (params.title?.trim()) qs.set('title', params.title.trim());
    if (params.author?.trim()) qs.set('author', params.author.trim());
    if (params.narrator?.trim()) qs.set('narrator', params.narrator.trim());
    if (params.asin?.trim()) qs.set('asin', params.asin.trim());
    if (params.isbn?.trim()) qs.set('isbn', params.isbn.trim());
    if (params.region) qs.set('region', params.region);
    if (params.provider) qs.set('provider', params.provider);
    return apiRequest<BookAudibleSearchResponse>(
      `/api/books/${encodeURIComponent(bookId)}/audible/search?${qs.toString()}`
    );
  },
  importBookCoverFromUrl: (id: string, url: string, writeSidecar = true) =>
    apiRequest<{
      coverUrl: string;
      coverPalette?: CoverAmbientPalette | null;
      sidecarWritten: boolean;
    }>(`/api/books/${encodeURIComponent(id)}/cover/from-url`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, writeSidecar }),
    }),
  searchCoverImages: (query: string) => {
    const qs = new URLSearchParams();
    qs.set('q', query);
    return apiRequest<{
      results: Array<{
        title: string;
        imageUrl: string;
        thumbnailUrl: string;
        width: number | null;
        height: number | null;
        sourceUrl: string | null;
      }>;
    }>(`/api/books/cover-search?${qs.toString()}`);
  },
  applyAudibleMatch: (id: string, payload: ApplyAudibleMatchInput) =>
    apiRequest<{
      book: BookSummary;
      sidecarWritten: boolean;
      coverUpdated: boolean;
      coverError: string | null;
      embedJob: EmbedJob | null;
    }>(`/api/books/${id}/audible/apply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  clearBookMatch: (id: string, writeSidecar = true) =>
    apiRequest<{ book: BookSummary; sidecarWritten: boolean }>(
      `/api/books/${encodeURIComponent(id)}/match?writeSidecar=${writeSidecar ? 'true' : 'false'}`,
      { method: 'DELETE' }
    ),
  markBookManualMatch: (id: string, writeSidecar = true) =>
    apiRequest<{ book: BookSummary; sidecarWritten: boolean }>(
      `/api/books/${encodeURIComponent(id)}/match/manual?writeSidecar=${writeSidecar ? 'true' : 'false'}`,
      { method: 'POST' }
    ),
  getBookReviews: (
    id: string,
    opts?: {
      region?: AudibleRegion;
      page?: number;
      sort?: 'helpful' | 'recent';
      provider?: 'audible' | 'hardcover';
      star?: number;
    }
  ) => {
    const qs = new URLSearchParams();
    if (opts?.region) qs.set('region', opts.region);
    if (opts?.page && opts.page > 1) qs.set('page', String(opts.page));
    if (opts?.sort) qs.set('sort', opts.sort);
    if (opts?.provider) qs.set('provider', opts.provider);
    if (opts?.star && opts.star >= 1 && opts.star <= 5) qs.set('star', String(opts.star));
    const query = qs.toString();
    return apiRequest<BookReviewsResponse>(
      `/api/books/${encodeURIComponent(id)}/reviews${query ? `?${query}` : ''}`
    );
  },
  saveBookUserRating: (id: string, body: { rating?: number | null; review?: string | null }) =>
    apiRequest<{
      bookId: string;
      rating: number | null;
      review: string | null;
      createdAt: string | null;
      updatedAt: string | null;
    }>(`/api/books/${encodeURIComponent(id)}/user-rating`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  deleteBookUserRating: (id: string) =>
    apiRequest<{ ok: true }>(`/api/books/${encodeURIComponent(id)}/user-rating`, {
      method: 'DELETE',
    }),
  identifyBookAudio: (id: string, signal?: AbortSignal) =>
    apiRequest<AudioIdentifyResult>(
      `/api/books/${encodeURIComponent(id)}/identify-audio`,
      {
        method: 'POST',
        signal,
      },
      { timeoutMs: 120_000 }
    ),
};
