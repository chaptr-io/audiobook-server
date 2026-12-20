import type {
  Bookmark,
  CustomSearchLink,
  EqPreset,
  HomeSectionItem,
  LibraryStatsResponse,
  ListeningSessionItem,
  ListeningSessionsListResponse,
  PersonalYearInReview,
  PlaybackPositionHistoryEntry,
  PlaybackPositionHistoryReason,
  PlayerPreferences,
  Progress,
  SearchLinkLayoutItem,
  ServerYearInReview,
  StatsInsightsResponse,
  StatsRange,
  UserStatsResponse,
} from '../../types/api';
import { apiRequest } from './client';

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
    apiRequest<{ applied: boolean; progress: Progress }>(`/api/books/${bookId}/progress`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  getProgressDelta: (since?: string) => {
    const qs = since ? `?since=${encodeURIComponent(since)}` : '';
    return apiRequest<{ serverTime: string; items: Progress[] }>(`/api/progress${qs}`);
  },

  // Playback Position History
  listPlaybackHistory: (bookId: string) =>
    apiRequest<{ items: PlaybackPositionHistoryEntry[] }>(
      `/api/books/${encodeURIComponent(bookId)}/playback-history`
    ),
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
    apiRequest<{ entry: PlaybackPositionHistoryEntry; deduplicated: boolean }>(
      `/api/books/${encodeURIComponent(bookId)}/playback-history`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }
    ),
  clearPlaybackHistory: (bookId: string) =>
    apiRequest<{ deleted: number }>(`/api/books/${encodeURIComponent(bookId)}/playback-history`, {
      method: 'DELETE',
    }),

  // Bookmarks
  listBookmarks: (bookId: string) =>
    apiRequest<{ items: Bookmark[] }>(`/api/books/${encodeURIComponent(bookId)}/bookmarks`),
  createBookmark: (
    bookId: string,
    payload: {
      trackId?: string | null;
      positionSec?: number;
      timeSec?: number;
      title?: string;
    }
  ) =>
    apiRequest<{ bookmark: Bookmark }>(`/api/books/${encodeURIComponent(bookId)}/bookmarks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  updateBookmark: (bookId: string, bookmarkId: string, payload: { title: string }) =>
    apiRequest<{ bookmark: Bookmark }>(
      `/api/books/${encodeURIComponent(bookId)}/bookmarks/${encodeURIComponent(bookmarkId)}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }
    ),
  deleteBookmark: (bookId: string, bookmarkId: string) =>
    apiRequest<{ deleted: boolean; id: string }>(
      `/api/books/${encodeURIComponent(bookId)}/bookmarks/${encodeURIComponent(bookmarkId)}`,
      { method: 'DELETE' }
    ),

  // Player Preferences & Notes
  getPreferences: () => apiRequest<PlayerPreferences>('/api/preferences'),
  getUserNote: () => apiRequest<{ content: string; updatedAt: string | null }>('/api/notes'),
  saveUserNote: (content: string) =>
    apiRequest<{ content: string; updatedAt: string | null }>('/api/notes', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content }),
    }),
  updatePreferences: (payload: {
    useChapterTrack?: boolean;
    showChapterSkipButtons?: boolean;
    rewindSec?: number;
    forwardSec?: number;
    longRewindSec?: number;
    longForwardSec?: number;
    smartRewindEnabled?: boolean;
    smartRewindMaxSec?: number;
    autoPlayNextInSeries?: boolean;
    autoPlayNextIncludeDecimals?: boolean;
    shakeToResetSleepTimer?: boolean;
    shakeToResetIntensity?: number;
    pageTransitionMs?: number;
    theme?: string;
    customThemes?: unknown[];
    favoriteThemes?: string[];
    themeStyle?: Record<string, unknown>;
    androidTheme?: string | null;
    androidThemeStyle?: Record<string, unknown> | null;
    eqPreset?: EqPreset;
    eqBands?: number[];
    customSearchLinks?: CustomSearchLink[];
    searchLinksLayout?: SearchLinkLayoutItem[] | null;
    searchAllLibraries?: boolean;
    dailyGoalMinutes?: number;
    annualBooksGoal?: number;
    homeLayout?: HomeSectionItem[] | null;
  }) =>
    apiRequest<PlayerPreferences>('/api/preferences', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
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
    apiRequest<{ session: ListeningSessionItem }>(`/api/stats/sessions/${sessionId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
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
  }) => {
    const qs = new URLSearchParams();
    if (params?.libraryId) qs.set('libraryId', params.libraryId);
    if (params?.bookId) qs.set('bookId', params.bookId);
    if (params?.date) qs.set('date', params.date);
    if (params?.range) qs.set('range', params.range);
    if (params?.tz) qs.set('tz', params.tz);
    if (params?.q) qs.set('q', params.q);
    if (params?.limit !== undefined) qs.set('limit', String(params.limit));
    if (params?.offset !== undefined) qs.set('offset', String(params.offset));
    if (params?.minDurationSec !== undefined)
      qs.set('minDurationSec', String(params.minDurationSec));
    const q = qs.toString();
    return apiRequest<ListeningSessionsListResponse>(`/api/stats/sessions${q ? `?${q}` : ''}`);
  },
  deleteListeningSession: (sessionId: string) =>
    apiRequest<{ deleted: boolean }>(`/api/stats/sessions/${sessionId}`, {
      method: 'DELETE',
    }),
  getMyStats: (
    params?: { tz?: string; libraryId?: string; range?: StatsRange },
    signal?: AbortSignal
  ) => {
    const qs = new URLSearchParams();
    if (params?.tz) qs.set('tz', params.tz);
    if (params?.libraryId) qs.set('libraryId', params.libraryId);
    if (params?.range) qs.set('range', params.range);
    const q = qs.toString();
    return apiRequest<UserStatsResponse>(
      `/api/stats/me${q ? `?${q}` : ''}`,
      signal ? { signal } : {}
    );
  },
  getStatsInsights: (
    params?: { tz?: string; libraryId?: string; range?: StatsRange },
    signal?: AbortSignal
  ) => {
    const qs = new URLSearchParams();
    if (params?.tz) qs.set('tz', params.tz);
    if (params?.libraryId) qs.set('libraryId', params.libraryId);
    if (params?.range) qs.set('range', params.range);
    const q = qs.toString();
    return apiRequest<StatsInsightsResponse>(
      `/api/stats/insights${q ? `?${q}` : ''}`,
      signal ? { signal } : {}
    );
  },
  getLibraryStats: (params?: { libraryId?: string }, signal?: AbortSignal) => {
    const qs = new URLSearchParams();
    if (params?.libraryId) qs.set('libraryId', params.libraryId);
    const q = qs.toString();
    return apiRequest<LibraryStatsResponse>(
      `/api/stats/library${q ? `?${q}` : ''}`,
      signal ? { signal } : {}
    );
  },
  getPersonalYearInReview: (year: number | 'all', params?: { tz?: string; libraryId?: string }) => {
    const qs = new URLSearchParams();
    if (params?.tz) qs.set('tz', params.tz);
    if (params?.libraryId) qs.set('libraryId', params.libraryId);
    const q = qs.toString();
    return apiRequest<PersonalYearInReview>(`/api/stats/year-in-review/${year}${q ? `?${q}` : ''}`);
  },
  getServerYearInReview: (year: number | 'all', params?: { tz?: string; libraryId?: string }) => {
    const qs = new URLSearchParams();
    if (params?.tz) qs.set('tz', params.tz);
    if (params?.libraryId) qs.set('libraryId', params.libraryId);
    const q = qs.toString();
    return apiRequest<ServerYearInReview>(
      `/api/stats/server-year-in-review/${year}${q ? `?${q}` : ''}`
    );
  },
  getNextInSeries: (bookId: string, includeDecimals = true) =>
    apiRequest<{
      book: {
        id: string;
        title: string;
        author: string | null;
        series: string | null;
        seriesIndex: string | null;
        coverUrl: string | null;
        durationSec: number;
        isFinished: boolean;
      } | null;
    }>(`/api/books/${bookId}/next-in-series?includeDecimals=${includeDecimals ? 'true' : 'false'}`),
};
