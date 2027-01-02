import { useCallback, useRef } from 'react';
import type { OfflineBookRecord } from '../../lib/offline-db';
import type { BookDetail } from '../../types/api';

export interface CachedCoverObjectUrl {
  blob: Blob;
  signature: string;
  url: string;
}

type OfflineCoverRecordInput = Pick<
  OfflineBookRecord,
  'bookId' | 'downloadedAt' | 'coverUpdatedAt' | 'coverBlob'
> & {
  detail: Pick<BookDetail, 'coverUrl' | 'updatedAt'>;
};

export function buildOfflineCoverSignature(
  rec: Pick<OfflineBookRecord, 'downloadedAt' | 'coverUpdatedAt' | 'coverBlob'> & {
    detail: Pick<BookDetail, 'coverUrl' | 'updatedAt'>;
  }
): string {
  const blob = rec.coverBlob;
  return `${rec.downloadedAt}|${rec.coverUpdatedAt ?? ''}|${rec.detail.coverUrl ?? ''}|${rec.detail.updatedAt ?? ''}|${blob?.size ?? 0}|${blob?.type ?? ''}`;
}

export function reconcileCoverObjectUrls(
  prevMap: Map<string, CachedCoverObjectUrl>,
  books: ReadonlyArray<OfflineCoverRecordInput>,
  urlApi: Pick<typeof URL, 'createObjectURL' | 'revokeObjectURL'> = URL
): Map<string, CachedCoverObjectUrl> {
  const nextMap = new Map<string, CachedCoverObjectUrl>();
  const retainedUrls = new Set<string>();

  for (const rec of books) {
    if (!rec.coverBlob) continue;
    const signature = buildOfflineCoverSignature(rec);
    const existing = prevMap.get(rec.bookId);
    if (existing && existing.signature === signature) {
      nextMap.set(rec.bookId, existing);
      retainedUrls.add(existing.url);
    } else {
      const url = urlApi.createObjectURL(rec.coverBlob);
      nextMap.set(rec.bookId, { blob: rec.coverBlob, signature, url });
    }
  }

  for (const entry of prevMap.values()) {
    if (!retainedUrls.has(entry.url)) {
      urlApi.revokeObjectURL(entry.url);
    }
  }

  return nextMap;
}

export function useOfflineCoverUrls() {
  const coverObjectUrlsRef = useRef<Map<string, CachedCoverObjectUrl>>(new Map());

  const reconcileCoverUrls = useCallback((books: ReadonlyArray<OfflineCoverRecordInput>) => {
    const nextCoverUrls = reconcileCoverObjectUrls(coverObjectUrlsRef.current, books);
    coverObjectUrlsRef.current = nextCoverUrls;
    return nextCoverUrls;
  }, []);

  const revokeCoverUrl = useCallback((bookId: string) => {
    const entry = coverObjectUrlsRef.current.get(bookId);
    if (entry) {
      URL.revokeObjectURL(entry.url);
      coverObjectUrlsRef.current.delete(bookId);
    }
  }, []);

  const revokeAllCoverUrls = useCallback(() => {
    for (const entry of coverObjectUrlsRef.current.values()) {
      URL.revokeObjectURL(entry.url);
    }
    coverObjectUrlsRef.current.clear();
  }, []);

  return {
    reconcileCoverUrls,
    revokeCoverUrl,
    revokeAllCoverUrls,
  };
}
