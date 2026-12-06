import type { ServerSearchResponse } from '../../types/api';
import { apiRequest } from './client';
import { getCachedApiRequest } from './route-cache';

export const searchApi = {
  search: (
    params: {
      q: string;
      libraryId?: string;
      bookLimit?: number;
      entityLimit?: number;
    },
    signal?: AbortSignal
  ) => {
    const qs = new URLSearchParams();
    qs.set('q', params.q);
    if (params.libraryId) qs.set('libraryId', params.libraryId);
    if (params.bookLimit) qs.set('bookLimit', String(params.bookLimit));
    if (params.entityLimit) qs.set('entityLimit', String(params.entityLimit));
    const url = `/api/search?${qs.toString()}`;
    return getCachedApiRequest(
      url,
      () => apiRequest<ServerSearchResponse>(url, signal ? { signal } : {}),
      { signal }
    );
  },
};
