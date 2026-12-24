import type {
  AudibleAuthorMissingBook,
  AudibleMissingBook,
  MissingBookDetail,
  MissingSeriesDetail,
  AudibleRegion,
  AudnexusAuthorMatch,
  AuthorAudibleMissingResponse,
  AuthorDetail,
  AuthorSummary,
  BatchJob,
  BookDiscoveryProvider,
  BookSummary,
  CreateTrackedBookPayload,
  CreateTrackedBookResponse,
  DiscoverBooksResponse,
  DiscoverSeriesResponse,
  NarratorDetail,
  NarratorSummary,
  SeriesAudibleMissingResponse,
  SeriesDetail,
  SeriesDiscoveryProvider,
  SeriesSummary,
  TrackedBookSummary,
  TrackSeriesPayload,
  TrackSeriesResponse,
  UnmonitoredMissingBook,
  UnmonitoredMissingBooksResponse,
  UpdateTrackedBookPayload,
} from '../../types/api';
import { apiRequest } from './client';
import { getCachedApiRequest } from './route-cache';

export const browseApi = {
  listSeries: (search?: string, libraryId?: string, signal?: AbortSignal) => {
    const qs = new URLSearchParams();
    if (search) qs.set('search', search);
    if (libraryId) qs.set('libraryId', libraryId);
    qs.set('compact', 'true');
    qs.set('includeTracked', 'true');
    const q = qs.toString();
    const url = `/api/series${q ? `?${q}` : ''}`;
    return getCachedApiRequest(
      url,
      () => apiRequest<{ items: SeriesSummary[] }>(url, signal ? { signal } : {}),
      { signal }
    );
  },
  discoverSeries: (options: {
    q: string;
    region?: AudibleRegion;
    providers?: SeriesDiscoveryProvider[];
    signal?: AbortSignal;
  }) => {
    const qs = new URLSearchParams();
    qs.set('q', options.q);
    if (options.region) qs.set('region', options.region);
    if (options.providers && options.providers.length > 0) {
      qs.set('providers', options.providers.join(','));
    }
    return apiRequest<DiscoverSeriesResponse>(
      `/api/series/discover?${qs.toString()}`,
      options.signal ? { signal: options.signal } : {}
    );
  },
  trackSeries: (payload: TrackSeriesPayload) =>
    apiRequest<TrackSeriesResponse>('/api/series/track', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  getSeries: (id: string, libraryId?: string) => {
    const qs = libraryId ? `?libraryId=${encodeURIComponent(libraryId)}` : '';
    return apiRequest<SeriesDetail>(`/api/series/${id}${qs}`);
  },
  getSeriesAudibleMissing: (
    id: string,
    options?: { region?: AudibleRegion; libraryId?: string; signal?: AbortSignal }
  ) => {
    const qs = new URLSearchParams();
    if (options?.region) qs.set('region', options.region);
    if (options?.libraryId) qs.set('libraryId', options.libraryId);
    const q = qs.toString();
    return apiRequest<SeriesAudibleMissingResponse>(
      `/api/series/${id}/audible-missing${q ? `?${q}` : ''}`,
      options?.signal ? { signal: options.signal } : {}
    );
  },
  refreshSeriesAudibleMissing: (
    id: string,
    options?: { region?: AudibleRegion; libraryId?: string; signal?: AbortSignal }
  ) => {
    const qs = new URLSearchParams();
    if (options?.region) qs.set('region', options.region);
    if (options?.libraryId) qs.set('libraryId', options.libraryId);
    const q = qs.toString();
    return apiRequest<SeriesAudibleMissingResponse>(
      `/api/series/${id}/audible-missing/refresh${q ? `?${q}` : ''}`,
      { method: 'POST', ...(options?.signal ? { signal: options.signal } : {}) }
    );
  },
  startCheckSeriesAudible: (options?: {
    region?: AudibleRegion;
    libraryId?: string;
    onlyUnchecked?: boolean;
    seriesIds?: string[];
  }) =>
    apiRequest<BatchJob>('/api/series/batch/check-audible', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(options ?? {}),
    }),
  updateSeries: (
    id: string,
    data: {
      name?: string;
      description?: string | null;
      ignoreMissingReleased?: boolean;
      tracked?: boolean;
      trackedLibraryId?: string | null;
      trackedAuthorHint?: string | null;
    }
  ) =>
    apiRequest<{
      id: string;
      name: string;
      description: string | null;
      ignoreMissingReleased: boolean;
      tracked: boolean;
      trackedLibraryId: string | null;
      trackedAuthorHint: string | null;
    }>(`/api/series/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    }),
  deleteSeries: (id: string) =>
    apiRequest<{ deleted: boolean; id: string; affectedBookCount: number }>(`/api/series/${id}`, {
      method: 'DELETE',
    }),

  listAuthors: (search?: string, libraryId?: string, signal?: AbortSignal) => {
    const qs = new URLSearchParams();
    if (search) qs.set('search', search);
    if (libraryId) qs.set('libraryId', libraryId);
    const q = qs.toString();
    const url = `/api/authors${q ? `?${q}` : ''}`;
    return getCachedApiRequest(
      url,
      () => apiRequest<{ items: AuthorSummary[] }>(url, signal ? { signal } : {}),
      { signal }
    );
  },
  getAuthor: (id: string, libraryId?: string) => {
    const qs = libraryId ? `?libraryId=${encodeURIComponent(libraryId)}` : '';
    return apiRequest<AuthorDetail>(`/api/authors/${id}${qs}`);
  },
  getAuthorAudibleMissing: (
    id: string,
    options?: { region?: AudibleRegion; libraryId?: string; signal?: AbortSignal }
  ) => {
    const qs = new URLSearchParams();
    if (options?.region) qs.set('region', options.region);
    if (options?.libraryId) qs.set('libraryId', options.libraryId);
    const q = qs.toString();
    return apiRequest<AuthorAudibleMissingResponse>(
      `/api/authors/${id}/audible-missing${q ? `?${q}` : ''}`,
      options?.signal ? { signal: options.signal } : {}
    );
  },
  refreshAuthorAudibleMissing: (
    id: string,
    options?: { region?: AudibleRegion; libraryId?: string; signal?: AbortSignal }
  ) => {
    const qs = new URLSearchParams();
    if (options?.region) qs.set('region', options.region);
    if (options?.libraryId) qs.set('libraryId', options.libraryId);
    const q = qs.toString();
    return apiRequest<AuthorAudibleMissingResponse>(
      `/api/authors/${id}/audible-missing/refresh${q ? `?${q}` : ''}`,
      { method: 'POST', ...(options?.signal ? { signal: options.signal } : {}) }
    );
  },
  startCheckAuthorsAudible: (options?: {
    region?: AudibleRegion;
    libraryId?: string;
    onlyUnchecked?: boolean;
    authorIds?: string[];
  }) =>
    apiRequest<BatchJob>('/api/authors/batch/check-audible', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(options ?? {}),
    }),
  mergeAuthors: (data: { targetAuthorId: string; sourceAuthorIds: string[] }) =>
    apiRequest<{
      targetAuthorId: string;
      mergedAuthorIds: string[];
      affectedBookCount: number;
    }>('/api/authors/merge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    }),
  batchMergeAuthors: (merges: Array<{ targetAuthorId: string; sourceAuthorIds: string[] }>) =>
    apiRequest<BatchJob>('/api/authors/merge/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ merges }),
    }),
  normalizeAuthorRoles: (options?: { dryRun?: boolean; removeTranslators?: boolean }) =>
    apiRequest<{
      dryRun: boolean;
      renamedCount: number;
      mergedCount: number;
      removedCount: number;
      affectedBookCount: number;
      changes: Array<{
        id: string;
        from: string;
        to: string;
        action: 'rename' | 'merge' | 'remove';
        bookCount: number;
      }>;
    }>('/api/authors/normalize-roles', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        dryRun: options?.dryRun ?? false,
        removeTranslators: options?.removeTranslators ?? false,
      }),
    }),
  mergeNarrators: (data: { targetNarratorId: string; sourceNarratorIds: string[] }) =>
    apiRequest<{
      targetNarratorId: string;
      mergedNarratorIds: string[];
      affectedBookCount: number;
    }>('/api/narrators/merge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    }),
  batchMergeNarrators: (merges: Array<{ targetNarratorId: string; sourceNarratorIds: string[] }>) =>
    apiRequest<BatchJob>('/api/narrators/merge/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ merges }),
    }),
  updateAuthor: (id: string, data: { name?: string; bio?: string | null }) =>
    apiRequest<{
      id: string;
      name: string;
      bio: string | null;
      imageUrl: string | null;
      updatedAt: string;
    }>(`/api/authors/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    }),
  uploadAuthorImage: async (id: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return apiRequest<{ imageUrl: string; updatedAt: string }>(`/api/authors/${id}/image`, {
      method: 'PUT',
      body: form,
    });
  },
  setAuthorImageFromUrl: (id: string, imageUrl: string) =>
    apiRequest<{ imageUrl: string; updatedAt: string }>(`/api/authors/${id}/image`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageUrl }),
    }),
  deleteAuthorImage: (id: string) =>
    apiRequest<{ deleted: boolean; updatedAt: string }>(`/api/authors/${id}/image`, {
      method: 'DELETE',
    }),
  searchAudnexusAuthors: (params: { name?: string; asin?: string; region?: AudibleRegion }) => {
    const qs = new URLSearchParams();
    if (params.name?.trim()) qs.set('name', params.name.trim());
    if (params.asin?.trim()) qs.set('asin', params.asin.trim());
    if (params.region) qs.set('region', params.region);
    return apiRequest<{ items: AudnexusAuthorMatch[] }>(
      `/api/authors/audnexus/search?${qs.toString()}`
    );
  },
  applyAudnexusAuthor: (
    id: string,
    payload: { name?: string; bio?: string | null; imageUrl?: string | null }
  ) =>
    apiRequest<{
      author: {
        id: string;
        name: string;
        bio: string | null;
        imageUrl: string | null;
        updatedAt: string;
      };
      imageUpdated: boolean;
      imageError: string | null;
    }>(`/api/authors/${id}/audnexus/apply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  batchMatchAuthors: (options: {
    authorIds?: string[];
    libraryId?: string;
    region?: AudibleRegion;
    overwriteImage?: boolean;
    overwriteBio?: boolean;
  }) =>
    apiRequest<BatchJob>('/api/authors/batch/match', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(options),
    }),

  listNarrators: (search?: string, libraryId?: string, signal?: AbortSignal) => {
    const qs = new URLSearchParams();
    if (search) qs.set('search', search);
    if (libraryId) qs.set('libraryId', libraryId);
    const q = qs.toString();
    const url = `/api/narrators${q ? `?${q}` : ''}`;
    return getCachedApiRequest(
      url,
      () => apiRequest<{ items: NarratorSummary[] }>(url, signal ? { signal } : {}),
      { signal }
    );
  },
  getNarrator: (id: string, libraryId?: string) => {
    const qs = libraryId ? `?libraryId=${encodeURIComponent(libraryId)}` : '';
    return apiRequest<NarratorDetail>(`/api/narrators/${id}${qs}`);
  },
  updateNarrator: (id: string, data: { name: string }) =>
    apiRequest<{ id: string; name: string }>(`/api/narrators/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    }),

  getUnmonitoredMissingBooks: (signal?: AbortSignal) =>
    apiRequest<UnmonitoredMissingBooksResponse>(
      '/api/missing-books/unmonitored',
      signal ? { signal } : {}
    ),
  unmonitorMissingBook: (payload: {
    key: string;
    asin?: string | null;
    seriesId?: string | null;
    sequence?: string | null;
    title: string;
    authorLabel?: string | null;
    seriesName?: string | null;
  }) =>
    apiRequest<UnmonitoredMissingBook>('/api/missing-books/unmonitored', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  remonitorMissingBook: (key: string) =>
    apiRequest<{ ok: boolean }>(`/api/missing-books/unmonitored/${encodeURIComponent(key)}`, {
      method: 'DELETE',
    }),
  getMissingAudibleBookDetail: (
    asin: string,
    options?: {
      seriesId?: string | null;
      authorId?: string | null;
      region?: AudibleRegion;
      signal?: AbortSignal;
    }
  ) => {
    const qs = new URLSearchParams();
    if (options?.seriesId) qs.set('seriesId', options.seriesId);
    if (options?.authorId) qs.set('authorId', options.authorId);
    if (options?.region) qs.set('region', options.region);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<MissingBookDetail>(
      `/api/missing-books/audible/${encodeURIComponent(asin)}${suffix}`,
      options?.signal ? { signal: options.signal } : {}
    );
  },
  getMissingGapBookDetail: (seriesId: string, sequence: string, signal?: AbortSignal) =>
    apiRequest<MissingBookDetail>(
      `/api/missing-books/gap/${encodeURIComponent(seriesId)}/${encodeURIComponent(sequence)}`,
      signal ? { signal } : {}
    ),
  getMissingSeriesDetail: (
    name: string,
    options?: {
      author?: string | null;
      region?: AudibleRegion;
      signal?: AbortSignal;
    }
  ) => {
    const qs = new URLSearchParams({ name });
    if (options?.author) qs.set('author', options.author);
    if (options?.region) qs.set('region', options.region);
    return apiRequest<MissingSeriesDetail>(
      `/api/missing-series/detail?${qs.toString()}`,
      options?.signal ? { signal: options.signal } : {}
    );
  },

  listTrackedBooks: (libraryId?: string, signal?: AbortSignal) => {
    const qs = libraryId ? `?libraryId=${encodeURIComponent(libraryId)}` : '';
    return apiRequest<{ items: TrackedBookSummary[] }>(
      `/api/tracked-books${qs}`,
      signal ? { signal } : {}
    );
  },
  discoverBooks: (options: {
    q: string;
    region?: AudibleRegion;
    providers?: BookDiscoveryProvider[];
    signal?: AbortSignal;
  }) => {
    const qs = new URLSearchParams();
    qs.set('q', options.q);
    if (options.region) qs.set('region', options.region);
    if (options.providers && options.providers.length > 0) {
      qs.set('providers', options.providers.join(','));
    }
    return apiRequest<DiscoverBooksResponse>(
      `/api/tracked-books/discover?${qs.toString()}`,
      options.signal ? { signal: options.signal } : {}
    );
  },
  createTrackedBook: (payload: CreateTrackedBookPayload) =>
    apiRequest<CreateTrackedBookResponse>('/api/tracked-books', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  getTrackedBook: (id: string, signal?: AbortSignal) =>
    apiRequest<TrackedBookSummary>(
      `/api/tracked-books/${encodeURIComponent(id)}`,
      signal ? { signal } : {}
    ),
  updateTrackedBook: (id: string, payload: UpdateTrackedBookPayload) =>
    apiRequest<TrackedBookSummary>(`/api/tracked-books/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  deleteTrackedBook: (id: string) =>
    apiRequest<{ deleted: boolean }>(`/api/tracked-books/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  getReleaseWindow: (
    params: {
      pastDays: 30 | 90 | 180;
      futureDays: 30 | 90 | 180 | 'all';
      libraryId?: string;
    },
    signal?: AbortSignal
  ) => {
    const qs = new URLSearchParams();
    qs.set('pastDays', String(params.pastDays));
    qs.set('futureDays', String(params.futureDays));
    if (params.libraryId) qs.set('libraryId', params.libraryId);
    const url = `/api/releases/window?${qs.toString()}`;
    return getCachedApiRequest(
      url,
      () =>
        apiRequest<{
          books: BookSummary[];
          seriesMissing: Array<{
            seriesId: string;
            seriesName: string;
            libraryIds: string[];
            items: AudibleMissingBook[];
          }>;
          authorMissing: Array<{
            authorId: string;
            authorName: string;
            libraryIds: string[];
            items: AudibleAuthorMissingBook[];
          }>;
          trackedBooks?: TrackedBookSummary[];
          libraryNames: Record<string, string>;
        }>(url, signal ? { signal } : {}),
      { signal }
    );
  },
};
