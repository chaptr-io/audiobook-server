/**
 * Centralized hierarchical query keys for `@tanstack/react-query`.
 *
 * Prefix keys (`.all`) enable surgical or broad `invalidateQueries` calls from SSE
 * handlers, mutations, and pull-to-refresh without string drift.
 */
export const queryKeys = {
  libraries: {
    all: ['libraries'] as const,
    list: () => ['libraries', 'list'] as const,
    filesystem: (path?: string) => ['libraries', 'filesystem', path ?? ''] as const,
  },
  books: {
    all: ['books'] as const,
    list: (libraryId: string | null, includeOrgStatus: boolean) =>
      ['books', 'list', libraryId ?? 'all', includeOrgStatus] as const,
    orgStatus: (libraryId: string | null) => ['books', 'org-status', libraryId ?? 'all'] as const,
    detail: (bookId: string, versionId?: string | null) =>
      ['books', 'detail', bookId, versionId ?? null] as const,
    detailPrefix: (bookId: string) => ['books', 'detail', bookId] as const,
    tracked: (libraryId: string | null) => ['books', 'tracked', libraryId ?? 'all'] as const,
    trackedDetail: (bookId: string) => ['books', 'tracked-detail', bookId] as const,
    missing: (libraryId: string | null) => ['books', 'missing', libraryId ?? 'all'] as const,
    files: (bookId: string) => ['books', 'files', bookId] as const,
    history: (bookId: string) => ['books', 'history', bookId] as const,
    reviews: (bookId: string) => ['books', 'reviews', bookId] as const,
    convertInfo: (bookId: string, versionId?: string | null) =>
      ['books', 'convert-info', bookId, versionId ?? null] as const,
    batchConvertInfo: (bookIdsKey: string) => ['books', 'batch-convert-info', bookIdsKey] as const,
  },
  series: {
    all: ['series'] as const,
    list: (libraryId: string | null) => ['series', 'list', libraryId ?? 'all'] as const,
    detail: (seriesId: string, libraryId?: string | null) =>
      ['series', 'detail', seriesId, libraryId ?? 'all'] as const,
    audibleMissing: (seriesId: string, region: string, libraryId?: string | null) =>
      ['series', 'audible-missing', seriesId, region, libraryId ?? 'all'] as const,
  },
  authors: {
    all: ['authors'] as const,
    list: (libraryId: string | null) => ['authors', 'list', libraryId ?? 'all'] as const,
    detail: (authorId: string, libraryId?: string | null) =>
      ['authors', 'detail', authorId, libraryId ?? 'all'] as const,
    audibleMissing: (authorId: string, region: string, libraryId?: string | null) =>
      ['authors', 'audible-missing', authorId, region, libraryId ?? 'all'] as const,
  },
  narrators: {
    all: ['narrators'] as const,
    list: (libraryId: string | null) => ['narrators', 'list', libraryId ?? 'all'] as const,
    detail: (narratorId: string, libraryId?: string | null) =>
      ['narrators', 'detail', narratorId, libraryId ?? 'all'] as const,
    audibleMissing: (narratorId: string, region: string, libraryId?: string | null) =>
      ['narrators', 'audible-missing', narratorId, region, libraryId ?? 'all'] as const,
  },
  missing: {
    all: ['missing'] as const,
    unmonitored: () => ['missing', 'unmonitored'] as const,
    audibleBook: (key: string) => ['missing', 'audible-book', key] as const,
    gapBook: (seriesId: string, sequence: string) =>
      ['missing', 'gap-book', seriesId, sequence] as const,
    series: (seriesId: string) => ['missing', 'series', seriesId] as const,
  },
  search: {
    all: ['search'] as const,
    server: (query: string, libraryId: string | null, bookLimit: number, entityLimit: number) =>
      ['search', 'server', query, libraryId ?? 'all', bookLimit, entityLimit] as const,
    allLibrariesCatalog: (cacheKey: string) =>
      ['search', 'all-libraries-catalog', cacheKey] as const,
  },
  home: {
    all: ['home'] as const,
    stats: (libraryId: string | null, timeZone: string) =>
      ['home', 'stats', libraryId ?? 'all', timeZone] as const,
    collections: () => ['home', 'collections'] as const,
    allInProgress: () => ['home', 'all-in-progress'] as const,
    allUpNext: () => ['home', 'all-up-next'] as const,
    allRecentlyAdded: () => ['home', 'all-recently-added'] as const,
    releaseWindow: (libraryId: string | null, pastDays: number, futureDays: number | 'all') =>
      ['home', 'release-window', libraryId ?? 'all', pastDays, futureDays] as const,
  },
  collections: {
    all: ['collections'] as const,
    list: () => ['collections', 'list'] as const,
    detail: (id: string) => ['collections', 'detail', id] as const,
    smartOptions: () => ['collections', 'smart-options'] as const,
  },
  stats: {
    all: ['stats'] as const,
    mine: (libraryId: string | null, timeZone: string) =>
      ['stats', 'mine', libraryId ?? 'all', timeZone] as const,
    insights: (libraryId: string | null, timeZone: string) =>
      ['stats', 'insights', libraryId ?? 'all', timeZone] as const,
    library: (libraryId: string) => ['stats', 'library', libraryId] as const,
    sessions: (filters: {
      libraryId: string | null;
      dateFilter: string | null;
      range: string;
      timeZone: string;
      query: string;
    }) =>
      [
        'stats',
        'sessions',
        filters.libraryId ?? 'all',
        filters.dateFilter ?? '',
        filters.range,
        filters.timeZone,
        filters.query,
      ] as const,
    yearInReview: (
      mode: 'personal' | 'server',
      year: number | 'all',
      libraryId: string | null,
      timeZone: string
    ) => ['stats', 'year-in-review', mode, year, libraryId ?? 'all', timeZone] as const,
    preferences: () => ['stats', 'preferences'] as const,
  },
  history: {
    all: ['history'] as const,
    admin: (filters: { search: string; category: string; userId: string; libraryId: string }) =>
      ['history', 'admin', filters] as const,
  },
  changelog: {
    all: ['changelog'] as const,
    list: (platform: 'web' | 'android', page: number, limit: number, q: string) =>
      ['changelog', 'list', platform, page, limit, q] as const,
  },
  inbox: {
    all: ['inbox'] as const,
    count: () => ['inbox', 'count'] as const,
    config: () => ['inbox', 'config'] as const,
    scanResult: () => ['inbox', 'scan-result'] as const,
    autoMatchSettings: () => ['inbox', 'auto-match-settings'] as const,
    historyAll: ['inbox', 'history'] as const,
    history: (actionFilter = '') => ['inbox', 'history', actionFilter] as const,
  },
  admin: {
    all: ['admin'] as const,
    users: () => ['admin', 'users'] as const,
    settings: () => ['admin', 'settings'] as const,
    logs: (params: { level?: string; search?: string; limit?: number }) =>
      ['admin', 'logs', params] as const,
    diagnostics: () => ['admin', 'diagnostics'] as const,
    schedules: () => ['admin', 'schedules'] as const,
    scheduleRuns: (id: string) => ['admin', 'schedule-runs', id] as const,
    backups: () => ['admin', 'backups'] as const,
    androidClients: () => ['admin', 'android-clients'] as const,
    ssoProviders: () => ['admin', 'sso-providers'] as const,
    googleBooksSettings: () => ['admin', 'google-books-settings'] as const,
    audioIdentifySettings: () => ['admin', 'audio-identify-settings'] as const,
    whisperContainers: () => ['admin', 'whisper-containers'] as const,
    recycleBinAll: ['admin', 'recycle-bin'] as const,
    recycleBin: (libraryFilter = '') => ['admin', 'recycle-bin', libraryFilter] as const,
  },
  settings: {
    all: ['settings'] as const,
    sessions: () => ['settings', 'sessions'] as const,
    autoSync: () => ['settings', 'auto-sync'] as const,
  },
  appMeta: {
    all: ['app-meta'] as const,
    webVersion: () => ['app-meta', 'web-version'] as const,
    androidApk: () => ['app-meta', 'android-apk'] as const,
  },
  organize: {
    all: ['organize'] as const,
    preview: (cacheKey: string) => ['organize', 'preview', cacheKey] as const,
  },
} as const;
