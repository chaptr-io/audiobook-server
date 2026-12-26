import type {
  EqPreset,
  PlaybackPositionHistoryReason,
  PlayerPreferences,
  StatsRange,
} from '../../types/api';
import { type ApiRequestBody, typedRequest } from './typed-client';

export const playerApi = {
  // Progress & Sync
  putProgress: (
    bookId: string,
    payload: {
      trackId?: string | null;
      positionSec: number;
      overallPositionSec?: number | null;
      isFinished?: boolean;
      finishedAt?: string | null;
      creditDuration?: boolean;
      playbackRate?: number | null;
      volumeBoostDb?: number | null;
      autoNormalizeEnabled?: boolean | null;
      drcEnabled?: boolean | null;
      eqPreset?: EqPreset | null;
      eqBands?: number[] | null;
      updatedAt?: string;
    }
  ) =>
    typedRequest('put', '/api/books/{id}/progress', {
      params: { id: bookId },
      body: payload,
    }),
  getProgressDelta: (since?: string) =>
    typedRequest('get', '/api/progress', since ? { query: { since } } : undefined),

  // Playback Position History
  listPlaybackHistory: (bookId: string) =>
    typedRequest('get', '/api/books/{id}/playback-history', { params: { id: bookId } }),
  recordPlaybackHistory: (
    bookId: string,
    payload: {
      trackId?: string | null;
      positionSec: number;
      chapterTitle?: string | null;
      reason?: PlaybackPositionHistoryReason;
      createdAt?: string;
    }
  ) =>
    typedRequest('post', '/api/books/{id}/playback-history', {
      params: { id: bookId },
      body: payload,
    }),
  clearPlaybackHistory: (bookId: string) =>
    typedRequest('delete', '/api/books/{id}/playback-history', { params: { id: bookId } }),

  // Bookmarks
  listBookmarks: (bookId: string) =>
    typedRequest('get', '/api/books/{id}/bookmarks', { params: { id: bookId } }),
  createBookmark: (
    bookId: string,
    payload: {
      trackId?: string | null;
      positionSec?: number;
      timeSec?: number;
      title?: string;
    }
  ) =>
    typedRequest('post', '/api/books/{id}/bookmarks', {
      params: { id: bookId },
      body: payload,
    }),
  updateBookmark: (bookId: string, bookmarkId: string, payload: { title: string }) =>
    typedRequest('patch', '/api/books/{id}/bookmarks/{bookmarkId}', {
      params: { id: bookId, bookmarkId },
      body: payload,
    }),
  deleteBookmark: (bookId: string, bookmarkId: string) =>
    typedRequest('delete', '/api/books/{id}/bookmarks/{bookmarkId}', {
      params: { id: bookId, bookmarkId },
    }),

  // Player Preferences & Notes
  getPreferences: () => typedRequest('get', '/api/preferences'),
  getUserNote: () => typedRequest('get', '/api/notes'),
  saveUserNote: (content: string) => typedRequest('put', '/api/notes', { body: { content } }),
  updatePreferences: (
    payload: Partial<
      Omit<
        PlayerPreferences,
        | 'updatedAt'
        | 'theme'
        | 'androidTheme'
        | 'customThemes'
        | 'favoriteThemes'
        | 'themeStyle'
        | 'androidThemeStyle'
      >
    > & {
      theme?: string;
      customThemes?: unknown[];
      favoriteThemes?: string[];
      themeStyle?: Record<string, unknown> | PlayerPreferences['themeStyle'];
      androidTheme?: string | null;
      androidThemeStyle?: Record<string, unknown> | PlayerPreferences['androidThemeStyle'];
    }
  ) =>
    typedRequest('patch', '/api/preferences', {
      body: payload as ApiRequestBody<'/api/preferences', 'patch'>,
    }),

  // Stats & Listening Sessions
  upsertListeningSession: (
    sessionId: string,
    payload: {
      bookId: string;
      startedAt: string;
      endedAt: string;
      timeListeningSec: number;
      startPositionSec?: number;
      endPositionSec?: number;
      playbackRate?: number;
    }
  ) =>
    typedRequest('put', '/api/stats/sessions/{id}', {
      params: { id: sessionId },
      body: payload,
    }),
  listListeningSessions: (params?: {
    libraryId?: string;
    bookId?: string;
    date?: string;
    range?: StatsRange;
    tz?: string;
    q?: string;
    limit?: number;
    offset?: number;
    minDurationSec?: number;
  }) =>
    typedRequest('get', '/api/stats/sessions', {
      query: {
        ...(params?.libraryId ? { libraryId: params.libraryId } : {}),
        ...(params?.bookId ? { bookId: params.bookId } : {}),
        ...(params?.date ? { date: params.date } : {}),
        ...(params?.range ? { range: params.range } : {}),
        ...(params?.tz ? { tz: params.tz } : {}),
        ...(params?.q ? { q: params.q } : {}),
        ...(params?.limit !== undefined ? { limit: params.limit } : {}),
        ...(params?.offset !== undefined ? { offset: params.offset } : {}),
        ...(params?.minDurationSec !== undefined ? { minDurationSec: params.minDurationSec } : {}),
      },
    }),
  deleteListeningSession: (sessionId: string) =>
    typedRequest('delete', '/api/stats/sessions/{id}', { params: { id: sessionId } }),
  getMyStats: (
    params?: { tz?: string; libraryId?: string; range?: StatsRange },
    signal?: AbortSignal
  ) =>
    typedRequest('get', '/api/stats/me', {
      query: {
        ...(params?.tz ? { tz: params.tz } : {}),
        ...(params?.libraryId ? { libraryId: params.libraryId } : {}),
        ...(params?.range ? { range: params.range } : {}),
      },
      ...(signal ? { signal } : {}),
    }),
  getStatsInsights: (
    params?: { tz?: string; libraryId?: string; range?: StatsRange },
    signal?: AbortSignal
  ) =>
    typedRequest('get', '/api/stats/insights', {
      query: {
        ...(params?.tz ? { tz: params.tz } : {}),
        ...(params?.libraryId ? { libraryId: params.libraryId } : {}),
        ...(params?.range ? { range: params.range } : {}),
      },
      ...(signal ? { signal } : {}),
    }),
  getLibraryStats: (params?: { libraryId?: string }, signal?: AbortSignal) =>
    typedRequest('get', '/api/stats/library', {
      ...(params?.libraryId ? { query: { libraryId: params.libraryId } } : {}),
      ...(signal ? { signal } : {}),
    }),
  getPersonalYearInReview: (year: number | 'all', params?: { tz?: string; libraryId?: string }) =>
    typedRequest('get', '/api/stats/year-in-review/{year}', {
      params: { year },
      query: {
        ...(params?.tz ? { tz: params.tz } : {}),
        ...(params?.libraryId ? { libraryId: params.libraryId } : {}),
      },
    }),
  getServerYearInReview: (year: number | 'all', params?: { tz?: string; libraryId?: string }) =>
    typedRequest('get', '/api/stats/server-year-in-review/{year}', {
      params: { year },
      query: {
        ...(params?.tz ? { tz: params.tz } : {}),
        ...(params?.libraryId ? { libraryId: params.libraryId } : {}),
      },
    }),
  getNextInSeries: (bookId: string, includeDecimals = true) =>
    typedRequest('get', '/api/books/{id}/next-in-series', {
      params: { id: bookId },
      query: { includeDecimals: includeDecimals ? 'true' : 'false' },
    }),
};
