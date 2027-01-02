import type {
  ApplyAudibleMatchInput,
  AudibleRegion,
  BookSummary,
  QuickMatchProvider,
  UpdateBookMetadataInput,
} from '../../types/api';
import { typedRequest } from './typed-client';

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
  ) =>
    typedRequest('get', '/api/books', {
      query: {
        ...(params?.libraryId ? { libraryId: params.libraryId } : {}),
        ...(params?.search ? { search: params.search } : {}),
        ...(params?.matched !== undefined ? { matched: params.matched ? 'true' : 'false' } : {}),
        ...(params?.organized !== undefined
          ? { organized: params.organized ? 'true' : 'false' }
          : {}),
        ...(params?.inProgress !== undefined
          ? { inProgress: params.inProgress ? 'true' : 'false' }
          : {}),
        ...(params?.fileMetadataSync ? { fileMetadataSync: params.fileMetadataSync } : {}),
        ...(params?.sort ? { sort: params.sort } : {}),
        ...(params?.includeMissing ? { includeMissing: 'true' as const } : {}),
        ...(params?.compact ? { compact: 'true' as const } : {}),
        ...(params?.includeOrgStatus === false ? { includeOrgStatus: 'false' as const } : {}),
        ...(params?.limit ? { limit: params.limit } : {}),
        ...(params?.offset ? { offset: params.offset } : {}),
      },
      ...(signal ? { signal } : {}),
    }),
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
    const pageSize = 5000;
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
  ) =>
    typedRequest('get', '/api/books/org-status', {
      query: {
        ...(params?.libraryId ? { libraryId: params.libraryId } : {}),
        ...(params?.includeMissing ? { includeMissing: 'true' as const } : {}),
      },
      ...(signal ? { signal } : {}),
    }),
  getBook: (
    id: string,
    versionId?: string,
    options?: { signal?: AbortSignal; cache?: RequestCache }
  ) =>
    typedRequest('get', '/api/books/{id}', {
      params: { id },
      ...(versionId ? { query: { versionId } } : {}),
      ...(options?.signal ? { signal: options.signal } : {}),
      ...(options?.cache ? { cache: options.cache } : {}),
    }),
  getConvertInfo: (id: string, versionId?: string, signal?: AbortSignal) =>
    typedRequest('get', '/api/books/{id}/convert-info', {
      params: { id },
      ...(versionId ? { query: { versionId } } : {}),
      ...(signal ? { signal } : {}),
    }),
  promoteBookVersion: (id: string, versionId: string) =>
    typedRequest('post', '/api/books/{id}/versions/{versionId}/promote', {
      params: { id, versionId },
    }),
  trashBookVersion: (id: string, versionId: string) =>
    typedRequest('delete', '/api/books/{id}/versions/{versionId}', {
      params: { id, versionId },
    }),
  restoreBookVersion: (id: string, versionId: string) =>
    typedRequest('post', '/api/books/{id}/versions/{versionId}/restore', {
      params: { id, versionId },
    }),
  purgeBookVersion: (id: string, versionId: string) =>
    typedRequest('delete', '/api/books/{id}/versions/{versionId}/purge', {
      params: { id, versionId },
    }),
  checkDownloads: (bookIds: string[]) =>
    typedRequest('post', '/api/books/download-check', { body: { bookIds } }),
  updateBook: (id: string, data: UpdateBookMetadataInput) =>
    typedRequest('patch', '/api/books/{id}', { params: { id }, body: data }),
  uploadCover: async (id: string, file: File, writeSidecar = true) => {
    const form = new FormData();
    form.append('file', file);
    return typedRequest('put', '/api/books/{id}/cover', {
      params: { id },
      query: { writeSidecar: writeSidecar ? 'true' : 'false' },
      formData: form,
    });
  },
  listBookEbooks: (id: string, signal?: AbortSignal) =>
    typedRequest('get', '/api/books/{id}/ebooks', {
      params: { id },
      ...(signal ? { signal } : {}),
    }),
  getBookEbook: (id: string, ebookId: string, signal?: AbortSignal) =>
    typedRequest('get', '/api/books/{id}/ebooks/{ebookId}', {
      params: { id, ebookId },
      ...(signal ? { signal } : {}),
    }),
  uploadBookEbook: async (
    id: string,
    file: File,
    options?: { label?: string | null; isPrimary?: boolean }
  ) => {
    const form = new FormData();
    form.append('file', file);
    if (options?.label !== undefined && options.label !== null && options.label.trim().length > 0) {
      form.append('label', options.label.trim());
    }
    if (options?.isPrimary !== undefined) {
      form.append('isPrimary', options.isPrimary ? 'true' : 'false');
    }
    return typedRequest('post', '/api/books/{id}/ebooks', {
      params: { id },
      formData: form,
    });
  },
  updateBookEbook: (
    id: string,
    ebookId: string,
    body: { label?: string | null; isPrimary?: boolean }
  ) =>
    typedRequest('patch', '/api/books/{id}/ebooks/{ebookId}', {
      params: { id, ebookId },
      body,
    }),
  deleteBookEbook: (id: string, ebookId: string, deleteLibraryFile = true) =>
    typedRequest('delete', '/api/books/{id}/ebooks/{ebookId}', {
      params: { id, ebookId },
      query: { deleteLibraryFile: deleteLibraryFile ? 'true' : 'false' },
    }),
  getBookEbookAlignEstimates: (
    id: string,
    ebookId: string,
    versionId?: string | null,
    signal?: AbortSignal
  ) =>
    typedRequest('get', '/api/books/{id}/ebooks/{ebookId}/align-estimates', {
      params: { id, ebookId },
      ...(versionId ? { query: { versionId } } : {}),
      ...(signal ? { signal } : {}),
    }),
  alignBookEbook: (
    id: string,
    ebookId: string,
    versionId?: string | null,
    mode?: 'fast' | 'full',
    model?: 'tiny' | 'base'
  ) =>
    typedRequest('post', '/api/books/{id}/ebooks/{ebookId}/align', {
      params: { id, ebookId },
      body: {
        ...(versionId ? { versionId } : {}),
        ...(mode ? { mode } : {}),
        ...(model ? { model } : {}),
      },
    }),
  deleteBookEbookAlignment: (id: string, ebookId: string, versionId?: string | null) =>
    typedRequest('delete', '/api/books/{id}/ebooks/{ebookId}/alignment', {
      params: { id, ebookId },
      ...(versionId ? { query: { versionId } } : {}),
    }),
  listBookReadingProgress: (id: string, signal?: AbortSignal) =>
    typedRequest('get', '/api/books/{id}/reading-progress', {
      params: { id },
      ...(signal ? { signal } : {}),
    }),
  getEbookReadingProgress: (id: string, ebookId: string, signal?: AbortSignal) =>
    typedRequest('get', '/api/books/{id}/ebooks/{ebookId}/reading-progress', {
      params: { id, ebookId },
      ...(signal ? { signal } : {}),
    }),
  upsertReadingProgress: (
    id: string,
    ebookId: string,
    body: {
      cfi?: string | null;
      fraction: number;
      chapterIndex?: number | null;
      chapterTitle?: string | null;
      chapterFraction?: number | null;
      ebookSha256?: string | null;
      updatedAt?: string;
    }
  ) =>
    typedRequest('put', '/api/books/{id}/ebooks/{ebookId}/reading-progress', {
      params: { id, ebookId },
      body,
    }),
  deleteEbookReadingProgress: (id: string, ebookId: string) =>
    typedRequest('delete', '/api/books/{id}/ebooks/{ebookId}/reading-progress', {
      params: { id, ebookId },
    }),
  deleteReadingProgress: (id: string) =>
    typedRequest('delete', '/api/books/{id}/reading-progress', {
      params: { id },
    }),
  startEmbed: (id: string, embedCover = true, embedChapters = false) =>
    typedRequest('post', '/api/books/{id}/embed', {
      params: { id },
      body: { embedCover, embedChapters },
    }),
  updateBookChapters: (
    id: string,
    chapters: Array<{ title: string; startSec: number; endSec?: number }>
  ) =>
    typedRequest('put', '/api/books/{id}/chapters', {
      params: { id },
      body: { chapters },
    }),
  detectSilenceChapters: (
    id: string,
    options?: { noiseDb?: number; minSilenceSec?: number; minChapterSec?: number }
  ) =>
    typedRequest('post', '/api/books/{id}/chapters/detect-silence', {
      params: { id },
      body: options ?? {},
    }),
  getLatestSilenceDetect: (id: string) =>
    typedRequest('get', '/api/books/{id}/chapters/detect-silence/latest', {
      params: { id },
    }),
  getSilenceDetectResult: (id: string, jobId: string) =>
    typedRequest('get', '/api/books/{id}/chapters/detect-silence/{jobId}', {
      params: { id, jobId },
    }),
  fetchAudibleChapters: (id: string, options?: { asin?: string; region?: AudibleRegion }) =>
    typedRequest('get', '/api/books/{id}/chapters/audible', {
      params: { id },
      query: {
        ...(options?.asin ? { asin: options.asin } : {}),
        ...(options?.region ? { region: options.region } : {}),
      },
    }),
  parseChapters: (id: string, format: 'cue' | 'text', content: string) =>
    typedRequest('post', '/api/books/{id}/chapters/parse', {
      params: { id },
      body: { format, content },
    }),
  getEmbedStatus: (id: string) => typedRequest('get', '/api/books/{id}/embed', { params: { id } }),
  cancelEmbed: (id: string) =>
    typedRequest('post', '/api/books/{id}/embed/cancel', { params: { id } }),
  getBookFiles: (id: string) => typedRequest('get', '/api/books/{id}/files', { params: { id } }),
  deleteBookFile: (id: string, relativePath: string) =>
    typedRequest('delete', '/api/books/{id}/files', {
      params: { id },
      query: { path: relativePath },
    }),
  getBookDirectory: (id: string, relativePath: string) =>
    typedRequest('get', '/api/books/{id}/files/directory', {
      params: { id },
      query: { path: relativePath },
    }),
  getMetadataSources: (id: string, trackId?: string, signal?: AbortSignal) =>
    typedRequest('get', '/api/books/{id}/metadata-sources', {
      params: { id },
      ...(trackId ? { query: { trackId } } : {}),
      ...(signal ? { signal } : {}),
    }),
  refreshMetadataSources: (id: string, trackId?: string, signal?: AbortSignal) =>
    typedRequest('post', '/api/books/{id}/metadata-sources/refresh', {
      params: { id },
      ...(trackId ? { query: { trackId } } : {}),
      ...(signal ? { signal } : {}),
    }),
  importMetadataSource: (
    id: string,
    payload: {
      source: 'sidecar' | 'file';
      trackId?: string;
      importCover?: boolean;
      writeSidecar?: boolean;
    }
  ) =>
    typedRequest('post', '/api/books/{id}/metadata-sources/import', {
      params: { id },
      body: payload,
    }),
  searchAudible: (params: {
    title?: string;
    author?: string;
    narrator?: string;
    publisher?: string;
    series?: string;
    seriesIndex?: string;
    asin?: string;
    region?: AudibleRegion;
  }) =>
    typedRequest('get', '/api/books/audible/search', {
      query: {
        ...(params.title?.trim() ? { title: params.title.trim() } : {}),
        ...(params.author?.trim() ? { author: params.author.trim() } : {}),
        ...(params.narrator?.trim() ? { narrator: params.narrator.trim() } : {}),
        ...(params.publisher?.trim() ? { publisher: params.publisher.trim() } : {}),
        ...(params.series?.trim() ? { series: params.series.trim() } : {}),
        ...(params.seriesIndex?.trim() ? { seriesIndex: params.seriesIndex.trim() } : {}),
        ...(params.asin?.trim() ? { asin: params.asin.trim() } : {}),
        ...(params.region ? { region: params.region } : {}),
      },
    }),
  searchBookAudible: (
    bookId: string,
    params: {
      mode?: 'auto' | 'manual';
      title?: string;
      author?: string;
      narrator?: string;
      publisher?: string;
      series?: string;
      seriesIndex?: string;
      asin?: string;
      isbn?: string;
      region?: AudibleRegion;
      provider?: QuickMatchProvider;
      mediaType?: 'audiobook' | 'ebook';
    },
    signal?: AbortSignal
  ) =>
    typedRequest('get', '/api/books/{id}/audible/search', {
      params: { id: bookId },
      query: {
        ...(params.mode ? { mode: params.mode } : {}),
        ...(params.title?.trim() ? { title: params.title.trim() } : {}),
        ...(params.author?.trim() ? { author: params.author.trim() } : {}),
        ...(params.narrator?.trim() ? { narrator: params.narrator.trim() } : {}),
        ...(params.publisher?.trim() ? { publisher: params.publisher.trim() } : {}),
        ...(params.series?.trim() ? { series: params.series.trim() } : {}),
        ...(params.seriesIndex?.trim() ? { seriesIndex: params.seriesIndex.trim() } : {}),
        ...(params.asin?.trim() ? { asin: params.asin.trim() } : {}),
        ...(params.isbn?.trim() ? { isbn: params.isbn.trim() } : {}),
        ...(params.region ? { region: params.region } : {}),
        ...(params.provider ? { provider: params.provider } : {}),
        ...(params.mediaType ? { mediaType: params.mediaType } : {}),
      },
      ...(signal ? { signal } : {}),
    }),
  importBookCoverFromUrl: (id: string, url: string, writeSidecar = true) =>
    typedRequest('post', '/api/books/{id}/cover/from-url', {
      params: { id },
      body: { url, writeSidecar },
    }),
  searchCoverImages: (query: string, signal?: AbortSignal) =>
    typedRequest('get', '/api/books/cover-search', {
      query: { q: query },
      ...(signal ? { signal } : {}),
    }),
  applyAudibleMatch: (id: string, payload: ApplyAudibleMatchInput) =>
    typedRequest('post', '/api/books/{id}/audible/apply', {
      params: { id },
      body: payload,
    }),
  clearBookMatch: (id: string, writeSidecar = true) =>
    typedRequest('delete', '/api/books/{id}/match', {
      params: { id },
      query: { writeSidecar: writeSidecar ? 'true' : 'false' },
    }),
  markBookManualMatch: (id: string, writeSidecar = true) =>
    typedRequest('post', '/api/books/{id}/match/manual', {
      params: { id },
      query: { writeSidecar: writeSidecar ? 'true' : 'false' },
    }),
  getBookReviews: (
    id: string,
    opts?: {
      region?: AudibleRegion;
      page?: number;
      sort?: 'helpful' | 'recent';
      provider?: 'audible' | 'hardcover';
      star?: number;
    }
  ) =>
    typedRequest('get', '/api/books/{id}/reviews', {
      params: { id },
      query: {
        ...(opts?.region ? { region: opts.region } : {}),
        ...(opts?.page && opts.page > 1 ? { page: opts.page } : {}),
        ...(opts?.sort ? { sort: opts.sort } : {}),
        ...(opts?.provider ? { provider: opts.provider } : {}),
        ...(opts?.star && opts.star >= 1 && opts.star <= 5 ? { star: opts.star } : {}),
      },
    }),
  saveBookUserRating: (id: string, body: { rating?: number | null; review?: string | null }) =>
    typedRequest('put', '/api/books/{id}/user-rating', {
      params: { id },
      body,
    }),
  deleteBookUserRating: (id: string) =>
    typedRequest('delete', '/api/books/{id}/user-rating', { params: { id } }),
  startIdentifyBookAudio: (id: string) =>
    typedRequest('post', '/api/books/{id}/identify-audio/start', {
      params: { id },
    }),
};
