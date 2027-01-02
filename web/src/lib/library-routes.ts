export type LibrarySection =
  | 'home'
  | 'books'
  | 'series'
  | 'authors'
  | 'narrators'
  | 'issues'
  | 'search';

export function extractLibraryIdFromPath(pathname: string): string | null {
  const match = pathname.match(/^\/library\/([^/]+)(?:\/|$)/);
  if (!match?.[1]) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return null;
  }
}

export function isBooksBrowsePathname(pathname: string): boolean {
  const normalized = pathname.replace(/\/+$/, '') || '/';
  return normalized === '/library' || /^\/library\/[^/]+\/books$/.test(normalized);
}

export function isEbookReaderPathname(pathname: string): boolean {
  return /^\/books\/[^/]+\/read(?:\/[^/]+)?\/?$/.test(pathname);
}

export function extractLibrarySection(pathname: string): LibrarySection | null {
  const match = pathname.match(/^\/library\/[^/]+(?:\/([^/]+))?(?:\/|$)/);
  if (!match) return null;
  const seg = match[1];
  if (!seg) return 'home';
  if (
    seg === 'books' ||
    seg === 'series' ||
    seg === 'authors' ||
    seg === 'narrators' ||
    seg === 'issues' ||
    seg === 'search'
  ) {
    return seg;
  }
  if (
    seg === 'tracked-books' ||
    seg === 'missing-books' ||
    seg === 'missing-series' ||
    seg === 'add'
  ) {
    return 'books';
  }
  return 'home';
}

export function parseGroupSeriesParam(searchParams: URLSearchParams): boolean | null {
  const raw = searchParams.get('groupSeries')?.trim().toLowerCase();
  if (raw === 'true' || raw === '1') return true;
  if (raw === 'false' || raw === '0') return false;
  return null;
}

export function libraryPaths(libraryId: string | null | undefined) {
  const buildSeriesUrl = (baseBooksPath: string, params?: Record<string, string>) => {
    const search = new URLSearchParams({ type: 'series', ...params });
    return `${baseBooksPath}?${search.toString()}`;
  };

  const buildMissingSeriesUrl = (
    prefix: string,
    seriesName: string,
    options?: { author?: string | null; region?: string | null }
  ) => {
    const qs = new URLSearchParams();
    if (options?.author?.trim()) qs.set('author', options.author.trim());
    if (options?.region?.trim()) qs.set('region', options.region.trim());
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return `${prefix}/missing-series/${encodeURIComponent(seriesName)}${suffix}`;
  };

  if (!libraryId) {
    return {
      home: '/',
      books: '/library',
      series: '/library?type=series',
      seriesWithParams: (params?: Record<string, string>) => buildSeriesUrl('/library', params),
      addNew: '/add',
      addBook: '/add?tab=books',
      addSeries: '/add?tab=series',
      trackedBookDetail: (id: string) => `/tracked-books/${encodeURIComponent(id)}`,
      missingBookDetail: (asin: string) => `/missing-books/${encodeURIComponent(asin)}`,
      missingGapBookDetail: (seriesId: string, sequence: string) =>
        `/missing-books/gap/${encodeURIComponent(seriesId)}/${encodeURIComponent(sequence)}`,
      missingSeriesDetail: (
        seriesName: string,
        options?: { author?: string | null; region?: string | null }
      ) => buildMissingSeriesUrl('', seriesName, options),
      seriesDetail: (id: string) => `/series/${encodeURIComponent(id)}`,
      authors: '/authors',
      authorDetail: (id: string) => `/authors/${encodeURIComponent(id)}`,
      narrators: '/narrators',
      narratorDetail: (id: string) => `/narrators/${encodeURIComponent(id)}`,
      issues: '/issues',
      search: '/search',
    };
  }
  const base = `/library/${encodeURIComponent(libraryId)}`;
  return {
    home: base,
    books: `${base}/books`,
    series: `${base}/books?type=series`,
    seriesWithParams: (params?: Record<string, string>) => buildSeriesUrl(`${base}/books`, params),
    addNew: `${base}/add`,
    addBook: `${base}/add?tab=books`,
    addSeries: `${base}/add?tab=series`,
    trackedBookDetail: (id: string) => `${base}/tracked-books/${encodeURIComponent(id)}`,
    missingBookDetail: (asin: string) => `${base}/missing-books/${encodeURIComponent(asin)}`,
    missingGapBookDetail: (seriesId: string, sequence: string) =>
      `${base}/missing-books/gap/${encodeURIComponent(seriesId)}/${encodeURIComponent(sequence)}`,
    missingSeriesDetail: (
      seriesName: string,
      options?: { author?: string | null; region?: string | null }
    ) => buildMissingSeriesUrl(base, seriesName, options),
    seriesDetail: (id: string) => `${base}/series/${encodeURIComponent(id)}`,
    authors: `${base}/authors`,
    authorDetail: (id: string) => `${base}/authors/${encodeURIComponent(id)}`,
    narrators: `${base}/narrators`,
    narratorDetail: (id: string) => `${base}/narrators/${encodeURIComponent(id)}`,
    issues: `${base}/issues`,
    search: `${base}/search`,
  };
}

export type NavPageKey =
  | 'home'
  | 'library'
  | 'authors'
  | 'narrators'
  | 'stats'
  | 'collections'
  | 'downloads'
  | 'inbox'
  | 'issues'
  | 'history'
  | 'recycle-bin';

export interface NavPageEntry {
  key: NavPageKey;
  to: string;
  label: string;
}

export function getNavPages(
  activeLibraryId: string | null | undefined,
  isAdmin: boolean,
  hasIssues = false,
  showDownloads = true
): NavPageEntry[] {
  const paths = libraryPaths(activeLibraryId);
  const pages: NavPageEntry[] = [
    { key: 'home', to: paths.home, label: 'Home' },
    { key: 'library', to: paths.books, label: 'Library' },
    { key: 'authors', to: paths.authors, label: 'Authors' },
    { key: 'narrators', to: paths.narrators, label: 'Narrators' },
    { key: 'stats', to: '/stats', label: 'Stats' },
    { key: 'collections', to: '/collections', label: 'Collections' },
  ];
  if (showDownloads) {
    pages.push({ key: 'downloads', to: '/downloads', label: 'Downloads' });
  }
  if (isAdmin) {
    pages.push({ key: 'inbox', to: '/inbox', label: 'Inbox' });
    if (hasIssues) {
      pages.push({ key: 'issues', to: paths.issues, label: 'Issues' });
    }
    pages.push({ key: 'history', to: '/history', label: 'History' });
    pages.push({ key: 'recycle-bin', to: '/admin?tab=recycle-bin', label: 'Recycle Bin' });
  }
  return pages;
}

function normalizePathname(pathname: string): string {
  if (!pathname || pathname === '/') return '/';
  const trimmed = pathname.replace(/\/+$/, '');
  return trimmed || '/';
}

export function getActiveNavKey(
  pathname: string,
  isAdmin: boolean,
  search = ''
): NavPageKey | null {
  const normalized = normalizePathname(pathname);
  const section = extractLibrarySection(normalized);

  if (normalized === '/' || section === 'home') {
    return 'home';
  }
  if (
    section === 'books' ||
    section === 'series' ||
    normalized === '/library' ||
    normalized === '/books' ||
    normalized.startsWith('/books/') ||
    normalized.startsWith('/tracked-books/') ||
    normalized.startsWith('/missing-books/') ||
    normalized.startsWith('/missing-series/') ||
    /^\/library\/[^/]+\/(?:tracked-books|missing-books|missing-series)\//.test(normalized) ||
    normalized === '/series' ||
    normalized.startsWith('/series/') ||
    normalized === '/add' ||
    /^\/library\/[^/]+\/add$/.test(normalized)
  ) {
    return 'library';
  }
  if (section === 'authors' || normalized === '/authors' || normalized.startsWith('/authors/')) {
    return 'authors';
  }
  if (
    section === 'narrators' ||
    normalized === '/narrators' ||
    normalized.startsWith('/narrators/')
  ) {
    return 'narrators';
  }
  if (normalized === '/stats' || normalized.startsWith('/stats/')) {
    return 'stats';
  }
  if (normalized === '/collections' || normalized.startsWith('/collections/')) {
    return 'collections';
  }
  if (normalized === '/downloads' || normalized.startsWith('/downloads/')) {
    return 'downloads';
  }
  if (normalized === '/inbox' || normalized.startsWith('/inbox/')) {
    return isAdmin ? 'inbox' : null;
  }
  if (normalized === '/history' || normalized.startsWith('/history/')) {
    return isAdmin ? 'history' : null;
  }
  if (section === 'issues' || normalized === '/issues' || normalized.startsWith('/issues/')) {
    return isAdmin ? 'issues' : null;
  }
  if (isAdmin && normalized === '/admin') {
    const params = new URLSearchParams(search);
    if (params.get('tab') === 'recycle-bin') {
      return 'recycle-bin';
    }
  }

  return null;
}

export function getExactTopLevelNavKey(pathname: string, isAdmin: boolean): NavPageKey | null {
  const normalized = normalizePathname(pathname);

  if (normalized === '/' || /^\/library\/[^/]+$/.test(normalized)) {
    return 'home';
  }
  if (normalized === '/library' || /^\/library\/[^/]+\/books$/.test(normalized)) {
    return 'library';
  }
  if (normalized === '/authors' || /^\/library\/[^/]+\/authors$/.test(normalized)) {
    return 'authors';
  }
  if (normalized === '/narrators' || /^\/library\/[^/]+\/narrators$/.test(normalized)) {
    return 'narrators';
  }
  if (normalized === '/stats') {
    return 'stats';
  }
  if (normalized === '/collections') {
    return 'collections';
  }
  if (normalized === '/downloads') {
    return 'downloads';
  }
  if (normalized === '/inbox') {
    return isAdmin ? 'inbox' : null;
  }
  if (normalized === '/history') {
    return isAdmin ? 'history' : null;
  }
  if (normalized === '/issues' || /^\/library\/[^/]+\/issues$/.test(normalized)) {
    return isAdmin ? 'issues' : null;
  }

  return null;
}

const LIBRARY_DETAIL_ROUTE_RE =
  /^\/library\/[^/]+\/(?:series|authors|narrators|tracked-books|missing-books|missing-series)\/.+$/;

/**
 * Returns true for library-scoped detail routes that fetch their own entity payload
 * independently of the full library books/series lists.
 */
export function isLibraryDetailRoute(pathname: string): boolean {
  return LIBRARY_DETAIL_ROUTE_RE.test(normalizePathname(pathname));
}

export const DEFAULT_LIBRARY_STORAGE_KEY_PREFIX = 'audiobook_library';

export function readStoredLibraryAllLibraries(
  storageKeyPrefix = DEFAULT_LIBRARY_STORAGE_KEY_PREFIX
): boolean {
  try {
    return localStorage.getItem(`${storageKeyPrefix}_all_libraries_v2`) !== 'false';
  } catch {
    return true;
  }
}

export interface WorkspaceLoadingParams {
  pathname: string;
  loading: boolean;
  activeLibraryId: string | null;
  loadedLibraryId: string | null;
  hasFullLibraryData: boolean;
  hasActiveLibrary: boolean;
  librariesLoaded: boolean;
  hasCachedAuthors: boolean;
  hasCachedNarrators: boolean;
  hasError: boolean;
  isAllLibrariesBooksRoute?: boolean;
}

/**
 * Determines whether the workspace shell should block route rendering behind a
 * full-page loading placeholder while library-wide data loads.
 */
export function computeIsWorkspaceLoading({
  pathname,
  loading,
  activeLibraryId,
  loadedLibraryId,
  hasFullLibraryData,
  hasActiveLibrary,
  librariesLoaded,
  hasCachedAuthors,
  hasCachedNarrators,
  hasError,
  isAllLibrariesBooksRoute = false,
}: WorkspaceLoadingParams): boolean {
  if (hasError) return false;

  const normalized = normalizePathname(pathname);
  const currentSection = extractLibrarySection(normalized);
  const isLibraryScopedRoute = currentSection !== null || normalized === '/';
  if (!isLibraryScopedRoute) {
    return false;
  }

  if (isLibraryDetailRoute(normalized) || /^\/library\/[^/]+\/add$/.test(normalized)) {
    return false;
  }

  if (!hasActiveLibrary && !librariesLoaded) {
    return true;
  }

  if (currentSection === 'books' && isAllLibrariesBooksRoute) {
    return false;
  }

  if (loading) return true;

  if (activeLibraryId === null) {
    return false;
  }

  if (loadedLibraryId !== activeLibraryId) {
    return true;
  }

  const isHomeView = currentSection === 'home' || normalized === '/';
  if (isHomeView) {
    return false;
  }

  if (currentSection === 'authors' && hasCachedAuthors) {
    return false;
  }

  if (currentSection === 'narrators' && hasCachedNarrators) {
    return false;
  }

  return !hasFullLibraryData;
}
