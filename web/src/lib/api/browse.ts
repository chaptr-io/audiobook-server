import type {
  AudibleRegion,
  BookDiscoveryProvider,
  CreateTrackedBookPayload,
  SeriesDiscoveryProvider,
  TrackSeriesPayload,
  UpdateTrackedBookPayload,
} from '../../types/api';
import { typedRequest } from './typed-client';

export const browseApi = {
  listSeries: (search?: string, libraryId?: string, signal?: AbortSignal) =>
    typedRequest('get', '/api/series', {
      query: {
        ...(search ? { search } : {}),
        ...(libraryId ? { libraryId } : {}),
        compact: 'true',
        includeTracked: 'true',
      },
      ...(signal ? { signal } : {}),
    }),
  discoverSeries: (options: {
    q: string;
    region?: AudibleRegion;
    providers?: SeriesDiscoveryProvider[];
    signal?: AbortSignal;
  }) =>
    typedRequest('get', '/api/series/discover', {
      query: {
        q: options.q,
        ...(options.region ? { region: options.region } : {}),
        ...(options.providers && options.providers.length > 0
          ? { providers: options.providers.join(',') }
          : {}),
      },
      ...(options.signal ? { signal: options.signal } : {}),
    }),
  trackSeries: (payload: TrackSeriesPayload) =>
    typedRequest('post', '/api/series/track', { body: payload }),
  getSeries: (id: string, libraryId?: string, signal?: AbortSignal) =>
    typedRequest('get', '/api/series/{id}', {
      params: { id },
      ...(libraryId ? { query: { libraryId } } : {}),
      ...(signal ? { signal } : {}),
    }),
  getSeriesAudibleMissing: (
    id: string,
    options?: {
      region?: AudibleRegion;
      libraryId?: string;
      edition?: 'standard' | 'dramatized';
      signal?: AbortSignal;
    }
  ) =>
    typedRequest('get', '/api/series/{id}/audible-missing', {
      params: { id },
      query: {
        ...(options?.region ? { region: options.region } : {}),
        ...(options?.libraryId ? { libraryId: options.libraryId } : {}),
        ...(options?.edition ? { edition: options.edition } : {}),
      },
      ...(options?.signal ? { signal: options.signal } : {}),
    }),
  refreshSeriesAudibleMissing: (
    id: string,
    options?: {
      region?: AudibleRegion;
      libraryId?: string;
      edition?: 'standard' | 'dramatized';
      signal?: AbortSignal;
    }
  ) =>
    typedRequest('post', '/api/series/{id}/audible-missing/refresh', {
      params: { id },
      query: {
        ...(options?.region ? { region: options.region } : {}),
        ...(options?.libraryId ? { libraryId: options.libraryId } : {}),
        ...(options?.edition ? { edition: options.edition } : {}),
      },
      ...(options?.signal ? { signal: options.signal } : {}),
    }),
  startCheckSeriesAudible: (options?: {
    region?: AudibleRegion;
    libraryId?: string;
    onlyUnchecked?: boolean;
    seriesIds?: string[];
  }) => typedRequest('post', '/api/series/batch/check-audible', { body: options ?? {} }),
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
  ) => typedRequest('patch', '/api/series/{id}', { params: { id }, body: data }),
  deleteSeries: (id: string) => typedRequest('delete', '/api/series/{id}', { params: { id } }),

  listAuthors: (search?: string, libraryId?: string, signal?: AbortSignal) =>
    typedRequest('get', '/api/authors', {
      query: {
        ...(search ? { search } : {}),
        ...(libraryId ? { libraryId } : {}),
      },
      ...(signal ? { signal } : {}),
    }),
  getAuthor: (id: string, libraryId?: string, signal?: AbortSignal) =>
    typedRequest('get', '/api/authors/{id}', {
      params: { id },
      ...(libraryId ? { query: { libraryId } } : {}),
      ...(signal ? { signal } : {}),
    }),
  getAuthorAudibleMissing: (
    id: string,
    options?: { region?: AudibleRegion; libraryId?: string; signal?: AbortSignal }
  ) =>
    typedRequest('get', '/api/authors/{id}/audible-missing', {
      params: { id },
      query: {
        ...(options?.region ? { region: options.region } : {}),
        ...(options?.libraryId ? { libraryId: options.libraryId } : {}),
      },
      ...(options?.signal ? { signal: options.signal } : {}),
    }),
  refreshAuthorAudibleMissing: (
    id: string,
    options?: { region?: AudibleRegion; libraryId?: string; signal?: AbortSignal }
  ) =>
    typedRequest('post', '/api/authors/{id}/audible-missing/refresh', {
      params: { id },
      query: {
        ...(options?.region ? { region: options.region } : {}),
        ...(options?.libraryId ? { libraryId: options.libraryId } : {}),
      },
      ...(options?.signal ? { signal: options.signal } : {}),
    }),
  startCheckAuthorsAudible: (options?: {
    region?: AudibleRegion;
    libraryId?: string;
    onlyUnchecked?: boolean;
    authorIds?: string[];
  }) => typedRequest('post', '/api/authors/batch/check-audible', { body: options ?? {} }),
  mergeAuthors: (data: { targetAuthorId: string; sourceAuthorIds: string[] }) =>
    typedRequest('post', '/api/authors/merge', { body: data }),
  batchMergeAuthors: (merges: Array<{ targetAuthorId: string; sourceAuthorIds: string[] }>) =>
    typedRequest('post', '/api/authors/merge/batch', { body: { merges } }),
  normalizeAuthorRoles: (options?: { dryRun?: boolean; removeTranslators?: boolean }) =>
    typedRequest('post', '/api/authors/normalize-roles', {
      body: {
        dryRun: options?.dryRun ?? false,
        removeTranslators: options?.removeTranslators ?? false,
      },
      timeoutMs: 120_000,
    }),
  mergeNarrators: (data: { targetNarratorId: string; sourceNarratorIds: string[] }) =>
    typedRequest('post', '/api/narrators/merge', { body: data }),
  batchMergeNarrators: (merges: Array<{ targetNarratorId: string; sourceNarratorIds: string[] }>) =>
    typedRequest('post', '/api/narrators/merge/batch', { body: { merges } }),
  updateAuthor: (id: string, data: { name?: string; bio?: string | null }) =>
    typedRequest('patch', '/api/authors/{id}', { params: { id }, body: data }),
  uploadAuthorImage: async (id: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return typedRequest('put', '/api/authors/{id}/image', {
      params: { id },
      formData: form,
    });
  },
  setAuthorImageFromUrl: (id: string, imageUrl: string) =>
    typedRequest('put', '/api/authors/{id}/image', {
      params: { id },
      rawJsonBody: { imageUrl },
    }),
  deleteAuthorImage: (id: string) =>
    typedRequest('delete', '/api/authors/{id}/image', { params: { id } }),
  searchAudnexusAuthors: (params: { name?: string; asin?: string; region?: AudibleRegion }) =>
    typedRequest('get', '/api/authors/audnexus/search', {
      query: {
        ...(params.name?.trim() ? { name: params.name.trim() } : {}),
        ...(params.asin?.trim() ? { asin: params.asin.trim() } : {}),
        ...(params.region ? { region: params.region } : {}),
      },
    }),
  applyAudnexusAuthor: (
    id: string,
    payload: { name?: string; bio?: string | null; imageUrl?: string | null }
  ) => typedRequest('post', '/api/authors/{id}/audnexus/apply', { params: { id }, body: payload }),
  batchMatchAuthors: (options: {
    authorIds?: string[];
    libraryId?: string;
    region?: AudibleRegion;
    overwriteImage?: boolean;
    overwriteBio?: boolean;
  }) => typedRequest('post', '/api/authors/batch/match', { body: options }),

  listNarrators: (search?: string, libraryId?: string, signal?: AbortSignal) =>
    typedRequest('get', '/api/narrators', {
      query: {
        ...(search ? { search } : {}),
        ...(libraryId ? { libraryId } : {}),
      },
      ...(signal ? { signal } : {}),
    }),
  getNarrator: (id: string, libraryId?: string, signal?: AbortSignal) =>
    typedRequest('get', '/api/narrators/{id}', {
      params: { id },
      ...(libraryId ? { query: { libraryId } } : {}),
      ...(signal ? { signal } : {}),
    }),
  getNarratorAudibleMissing: (
    id: string,
    options?: {
      region?: AudibleRegion;
      libraryId?: string;
      includeHardcover?: boolean;
      signal?: AbortSignal;
    }
  ) =>
    typedRequest('get', '/api/narrators/{id}/audible-missing', {
      params: { id },
      query: {
        ...(options?.region ? { region: options.region } : {}),
        ...(options?.libraryId ? { libraryId: options.libraryId } : {}),
        ...(options?.includeHardcover ? { includeHardcover: 'true' as const } : {}),
      },
      ...(options?.signal ? { signal: options.signal } : {}),
    }),
  refreshNarratorAudibleMissing: (
    id: string,
    options?: {
      region?: AudibleRegion;
      libraryId?: string;
      includeHardcover?: boolean;
      signal?: AbortSignal;
    }
  ) =>
    typedRequest('post', '/api/narrators/{id}/audible-missing/refresh', {
      params: { id },
      query: {
        ...(options?.region ? { region: options.region } : {}),
        ...(options?.libraryId ? { libraryId: options.libraryId } : {}),
        ...(options?.includeHardcover ? { includeHardcover: 'true' as const } : {}),
      },
      ...(options?.signal ? { signal: options.signal } : {}),
    }),
  startCheckNarratorsAudible: (options?: {
    narratorIds?: string[];
    libraryId?: string;
    region?: AudibleRegion;
    onlyUnchecked?: boolean;
  }) => typedRequest('post', '/api/narrators/batch/check-audible', { body: options ?? {} }),
  updateNarrator: (id: string, data: { name: string }) =>
    typedRequest('patch', '/api/narrators/{id}', { params: { id }, body: data }),

  getUnmonitoredMissingBooks: (signal?: AbortSignal) =>
    typedRequest('get', '/api/missing-books/unmonitored', signal ? { signal } : undefined),
  unmonitorMissingBook: (payload: {
    key: string;
    asin?: string | null;
    seriesId?: string | null;
    sequence?: string | null;
    title: string;
    authorLabel?: string | null;
    seriesName?: string | null;
  }) => typedRequest('post', '/api/missing-books/unmonitored', { body: payload }),
  remonitorMissingBook: (key: string) =>
    typedRequest('delete', '/api/missing-books/unmonitored/{key}', { params: { key } }),
  getMissingAudibleBookDetail: (
    asin: string,
    options?: {
      seriesId?: string | null;
      authorId?: string | null;
      region?: AudibleRegion;
      signal?: AbortSignal;
    }
  ) =>
    typedRequest('get', '/api/missing-books/audible/{asin}', {
      params: { asin },
      query: {
        ...(options?.seriesId ? { seriesId: options.seriesId } : {}),
        ...(options?.authorId ? { authorId: options.authorId } : {}),
        ...(options?.region ? { region: options.region } : {}),
      },
      ...(options?.signal ? { signal: options.signal } : {}),
    }),
  getMissingGapBookDetail: (seriesId: string, sequence: string, signal?: AbortSignal) =>
    typedRequest('get', '/api/missing-books/gap/{seriesId}/{sequence}', {
      params: { seriesId, sequence },
      ...(signal ? { signal } : {}),
    }),
  getMissingSeriesDetail: (
    name: string,
    options?: {
      author?: string | null;
      region?: AudibleRegion;
      signal?: AbortSignal;
    }
  ) =>
    typedRequest('get', '/api/missing-series/detail', {
      query: {
        name,
        ...(options?.author ? { author: options.author } : {}),
        ...(options?.region ? { region: options.region } : {}),
      },
      ...(options?.signal ? { signal: options.signal } : {}),
    }),

  listTrackedBooks: (libraryId?: string, signal?: AbortSignal) =>
    typedRequest('get', '/api/tracked-books', {
      ...(libraryId ? { query: { libraryId } } : {}),
      ...(signal ? { signal } : {}),
    }),
  discoverBooks: (options: {
    q: string;
    region?: AudibleRegion;
    providers?: BookDiscoveryProvider[];
    signal?: AbortSignal;
  }) =>
    typedRequest('get', '/api/tracked-books/discover', {
      query: {
        q: options.q,
        ...(options.region ? { region: options.region } : {}),
        ...(options.providers && options.providers.length > 0
          ? { providers: options.providers.join(',') }
          : {}),
      },
      ...(options.signal ? { signal: options.signal } : {}),
    }),
  createTrackedBook: (payload: CreateTrackedBookPayload) =>
    typedRequest('post', '/api/tracked-books', { body: payload }),
  getTrackedBook: (id: string, signal?: AbortSignal) =>
    typedRequest('get', '/api/tracked-books/{id}', {
      params: { id },
      ...(signal ? { signal } : {}),
    }),
  updateTrackedBook: (id: string, payload: UpdateTrackedBookPayload) =>
    typedRequest('patch', '/api/tracked-books/{id}', { params: { id }, body: payload }),
  deleteTrackedBook: (id: string) =>
    typedRequest('delete', '/api/tracked-books/{id}', { params: { id } }),

  getReleaseWindow: (
    params: {
      pastDays: 30 | 90 | 180;
      futureDays: 30 | 90 | 180 | 'all';
      libraryId?: string;
    },
    signal?: AbortSignal
  ) =>
    typedRequest('get', '/api/releases/window', {
      query: {
        pastDays: String(params.pastDays) as '30' | '90' | '180',
        futureDays: String(params.futureDays) as '30' | '90' | '180' | 'all',
        ...(params.libraryId ? { libraryId: params.libraryId } : {}),
      },
      ...(signal ? { signal } : {}),
    }),
};
