import { queryOptions } from '@tanstack/react-query';
import type {
  AudibleRegion,
  AuthorDetail,
  LibraryStatsResponse,
  MissingBookDetail,
  MissingSeriesDetail,
  NarratorDetail,
  SeriesDetail,
  StatsInsightsResponse,
  StatsRange,
  TrackedBookSummary,
  UserStatsResponse,
} from '../../types/api';
import { api } from '../api';
import { readSessionDetail, writeSessionDetail } from '../detail-session-cache';
import { queryKeys } from '../query-keys';

export const BOOK_DETAIL_PREFETCH_STALE_MS = 15_000;

export function bookSessionKey(bookId: string): string {
  return `book:${bookId}`;
}

export function seriesSessionKey(seriesId: string, libraryId?: string | null): string {
  return `series:${libraryId ?? 'all'}:${seriesId}`;
}

export function authorSessionKey(authorId: string, libraryId?: string | null): string {
  return `author:${libraryId ?? 'all'}:${authorId}`;
}

export function narratorSessionKey(narratorId: string, libraryId?: string | null): string {
  return `narrator:${libraryId ?? 'all'}:${narratorId}`;
}

export function trackedBookDetailQueryOptions(bookId: string) {
  return queryOptions<TrackedBookSummary>({
    queryKey: queryKeys.books.trackedDetail(bookId),
    queryFn: ({ signal }) => api.getTrackedBook(bookId, signal),
  });
}

export function seriesDetailQueryOptions(seriesId: string, libraryId?: string | null) {
  const sessionKey = seriesSessionKey(seriesId, libraryId);
  return queryOptions<SeriesDetail>({
    queryKey: queryKeys.series.detail(seriesId, libraryId),
    queryFn: async ({ signal }) => {
      const data = await api.getSeries(seriesId, libraryId ?? undefined, signal);
      if (!signal.aborted) {
        writeSessionDetail(sessionKey, data);
      }
      return data;
    },
    initialData: () => readSessionDetail<SeriesDetail>(sessionKey),
    initialDataUpdatedAt: 0,
  });
}

export function authorDetailQueryOptions(authorId: string, libraryId?: string | null) {
  const sessionKey = authorSessionKey(authorId, libraryId);
  return queryOptions<AuthorDetail>({
    queryKey: queryKeys.authors.detail(authorId, libraryId),
    queryFn: async ({ signal }) => {
      const data = await api.getAuthor(authorId, libraryId ?? undefined, signal);
      if (!signal.aborted) {
        writeSessionDetail(sessionKey, data);
      }
      return data;
    },
    initialData: () => readSessionDetail<AuthorDetail>(sessionKey),
    initialDataUpdatedAt: 0,
  });
}

export function narratorDetailQueryOptions(narratorId: string, libraryId?: string | null) {
  const sessionKey = narratorSessionKey(narratorId, libraryId);
  return queryOptions<NarratorDetail>({
    queryKey: queryKeys.narrators.detail(narratorId, libraryId),
    queryFn: async ({ signal }) => {
      const data = await api.getNarrator(narratorId, libraryId ?? undefined, signal);
      if (!signal.aborted) {
        writeSessionDetail(sessionKey, data);
      }
      return data;
    },
    initialData: () => readSessionDetail<NarratorDetail>(sessionKey),
    initialDataUpdatedAt: 0,
  });
}

export function missingAudibleBookQueryOptions(
  asin: string,
  options: { seriesId?: string | null; authorId?: string | null; region: AudibleRegion }
) {
  const normalizedKey = `${asin.trim().toUpperCase()}:${options.seriesId ?? ''}:${options.authorId ?? ''}:${options.region}`;
  return queryOptions<MissingBookDetail>({
    queryKey: queryKeys.missing.audibleBook(normalizedKey),
    queryFn: ({ signal }) =>
      api.getMissingAudibleBookDetail(asin, {
        seriesId: options.seriesId,
        authorId: options.authorId,
        region: options.region,
        signal,
      }),
  });
}

export function missingGapBookQueryOptions(seriesId: string, sequence: string) {
  return queryOptions<MissingBookDetail>({
    queryKey: queryKeys.missing.gapBook(seriesId, sequence),
    queryFn: ({ signal }) => api.getMissingGapBookDetail(seriesId, sequence, signal),
  });
}

export function missingSeriesDetailQueryOptions(
  seriesName: string,
  options: { author?: string | null; region?: AudibleRegion }
) {
  const key = `${seriesName.toLowerCase()}:${options.author?.toLowerCase() ?? ''}:${options.region ?? 'us'}`;
  return queryOptions<MissingSeriesDetail>({
    queryKey: queryKeys.missing.series(key),
    queryFn: ({ signal }) =>
      api.getMissingSeriesDetail(seriesName, {
        author: options.author,
        region: options.region,
        signal,
      }),
  });
}

export function statsOverviewQueryOptions(
  libraryId: string | null,
  range: StatsRange,
  timeZone: string
) {
  return queryOptions<UserStatsResponse>({
    queryKey: [...queryKeys.stats.mine(libraryId, timeZone), range] as const,
    queryFn: ({ signal }) =>
      api.getMyStats({ tz: timeZone, libraryId: libraryId || undefined, range }, signal),
  });
}

export function statsInsightsQueryOptions(
  libraryId: string | null,
  range: StatsRange,
  timeZone: string
) {
  return queryOptions<StatsInsightsResponse>({
    queryKey: [...queryKeys.stats.insights(libraryId, timeZone), range] as const,
    queryFn: ({ signal }) =>
      api.getStatsInsights({ tz: timeZone, libraryId: libraryId || undefined, range }, signal),
  });
}

export function statsLibraryQueryOptions(libraryId: string | null) {
  return queryOptions<LibraryStatsResponse>({
    queryKey: queryKeys.stats.library(libraryId || 'all'),
    queryFn: ({ signal }) => api.getLibraryStats({ libraryId: libraryId || undefined }, signal),
  });
}
