import { useMemo } from 'react';
import { adminApi } from '../lib/api/admin';
import { buildQuickMatchProviderOptions } from '../lib/metadata-providers';
import { useAppQuery } from '../lib/query-client';
import { queryKeys } from '../lib/query-keys';

export function useQuickMatchProviderOptions(
  enabled = true,
  mediaType: 'audiobook' | 'ebook' = 'audiobook'
) {
  const { data } = useAppQuery({
    queryKey: queryKeys.inbox.autoMatchSettings(),
    queryFn: () => adminApi.getAutoMatchSettings(),
    staleTime: 60_000,
    enabled,
  });

  return useMemo(
    () =>
      buildQuickMatchProviderOptions(data?.providers, {
        mediaType,
        ebookProviders: data?.ebookProviders,
      }),
    [data?.providers, data?.ebookProviders, mediaType]
  );
}
