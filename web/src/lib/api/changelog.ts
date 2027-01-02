import type { ChangelogPlatform } from '../../types/api';
import { typedRequest } from './typed-client';

export const changelogApi = {
  getChangelog: (
    params?: {
      platform?: ChangelogPlatform;
      page?: number;
      limit?: number;
      q?: string;
    },
    signal?: AbortSignal
  ) =>
    typedRequest('get', '/api/changelog', {
      query: {
        ...(params?.platform ? { platform: params.platform } : {}),
        ...(params?.page !== undefined ? { page: params.page } : {}),
        ...(params?.limit !== undefined ? { limit: params.limit } : {}),
        ...(params?.q ? { q: params.q } : {}),
      },
      cache: 'no-store',
      retryAuth: false,
      ...(signal ? { signal } : {}),
    }),
};
