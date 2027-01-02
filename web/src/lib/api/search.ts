import { typedRequest } from './typed-client';

export const searchApi = {
  search: (
    params: {
      q: string;
      libraryId?: string;
      preferredLibraryId?: string;
      bookLimit?: number;
      entityLimit?: number;
    },
    signal?: AbortSignal
  ) =>
    typedRequest('get', '/api/search', {
      query: {
        q: params.q,
        ...(params.libraryId ? { libraryId: params.libraryId } : {}),
        ...(params.preferredLibraryId ? { preferredLibraryId: params.preferredLibraryId } : {}),
        ...(params.bookLimit ? { bookLimit: params.bookLimit } : {}),
        ...(params.entityLimit ? { entityLimit: params.entityLimit } : {}),
      },
      ...(signal ? { signal } : {}),
    }),
};
