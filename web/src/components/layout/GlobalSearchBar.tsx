import {
  ArrowRight,
  BookDashed,
  BookOpen,
  CalendarClock,
  Layers,
  Loader2,
  Mic,
  PlusCircle,
  Search,
  UserRound,
} from 'lucide-react';
import {
  type CSSProperties,
  type KeyboardEvent,
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import { formatPublishedDate } from '../../lib/format';
import {
  type GlobalSearchMissingBook,
  type GlobalSearchResults,
  searchLibraryEntities,
} from '../../lib/global-search';
import { libraryPaths } from '../../lib/library-routes';
import { buildMissingBookDetailHref } from '../../lib/series-missing';
import { loadAddSeriesPage, loadSearchResultsPage } from '../../lib/route-preload';
import { buildLibraryNameMap } from '../../lib/useAllLibrariesSearchData';
import { useModalBackHandler } from '../../lib/useModalBackHandler';
import { mapServerSearchToGlobalResults, useServerSearch } from '../../lib/useServerSearch';
import { useUnmonitoredMissingBooks } from '../../lib/useUnmonitoredMissingBooks';
import type {
  AuthorSummary,
  BookSummary,
  LibrarySummary,
  NarratorSummary,
  SeriesSummary,
  TrackedBookSummary,
} from '../../types/api';
import { BookCover } from '../library/BookCover';
import { ClearableInput, type ClearableInputElement } from '../ui/ClearableInput';

const DROPDOWN_LIMIT_PER_GROUP = 4;

export interface GlobalSearchShortcutEvent {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  defaultPrevented?: boolean;
  targetTagName?: string | null;
  isContentEditable?: boolean;
}

/** Returns true when a global keyboard shortcut (/ or Ctrl/Cmd+K) should focus GlobalSearchBar. */
export function shouldFocusGlobalSearchFromKeyEvent(event: GlobalSearchShortcutEvent): boolean {
  if (event.defaultPrevented || event.altKey) return false;
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
    return true;
  }
  if (event.key === '/' && !event.ctrlKey && !event.metaKey) {
    const tag = event.targetTagName?.toLowerCase() ?? '';
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || event.isContentEditable) {
      return false;
    }
    return true;
  }
  return false;
}

interface DropdownEntry {
  key: string;
  to: string;
}

export interface GlobalSearchBarProps {
  activeLibraryId: string | null;
  libraries?: LibrarySummary[];
  isAdmin?: boolean;
  refreshKey?: number;
  searchAllLibraries?: boolean;
  onToggleSearchAllLibraries?: (enabled: boolean) => void;
  books: BookSummary[];
  seriesList: SeriesSummary[];
  authorsList: AuthorSummary[];
  narratorsList: NarratorSummary[];
  trackedBooks?: TrackedBookSummary[];
  coverVersions: Record<string, number>;
  autoFocusMobile?: boolean;
  onCloseMobile?: () => void;
}

export function GlobalSearchBar({
  activeLibraryId,
  libraries = [],
  isAdmin = false,
  refreshKey = 0,
  searchAllLibraries = false,
  onToggleSearchAllLibraries,
  books,
  seriesList,
  authorsList,
  narratorsList,
  trackedBooks = [],
  coverVersions,
  autoFocusMobile = false,
  onCloseMobile,
}: GlobalSearchBarProps) {
  const { t } = useTranslation(['nav', 'common']);
  const navigate = useNavigate();
  const location = useLocation();
  const paths = useMemo(() => libraryPaths(activeLibraryId), [activeLibraryId]);
  const canSearchAllLibraries = libraries.length > 1 && Boolean(onToggleSearchAllLibraries);
  const isSearchingAllLibraries = canSearchAllLibraries && searchAllLibraries;

  const isSearchRoute =
    location.pathname === paths.search ||
    location.pathname === '/search' ||
    /^\/library\/[^/]+\/search$/.test(location.pathname);

  const urlQuery = useMemo(() => {
    if (!isSearchRoute) return '';
    return new URLSearchParams(location.search).get('q') ?? '';
  }, [isSearchRoute, location.search]);

  const [query, setQuery] = useState<string>(urlQuery);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const dropdownRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<ClearableInputElement | null>(null);
  const [dropdownStyle, setDropdownStyle] = useState<CSSProperties | null>(null);

  // Focus global search on "/" (outside editable fields) or Ctrl/Cmd+K on desktop
  useEffect(() => {
    const handleGlobalKeyDown = (e: globalThis.KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        !shouldFocusGlobalSearchFromKeyEvent({
          key: e.key,
          ctrlKey: e.ctrlKey,
          metaKey: e.metaKey,
          altKey: e.altKey,
          defaultPrevented: e.defaultPrevented,
          targetTagName: target?.tagName ?? null,
          isContentEditable: Boolean(target?.isContentEditable),
        })
      ) {
        return;
      }
      const el = inputRef.current;
      if (!el || el.offsetParent === null) return;
      e.preventDefault();
      el.focus();
      el.select();
    };
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, []);

  // Sync input when navigating to/from the dedicated search results page
  useEffect(() => {
    if (isSearchRoute) {
      setQuery(urlQuery);
    }
  }, [isSearchRoute, urlQuery]);

  // Focus input only when the user explicitly opens mobile search
  useEffect(() => {
    if (!autoFocusMobile) return;
    const rafId = window.requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [autoFocusMobile]);

  const deferredQuery = useDeferredValue(query);
  const trimmedQuery = query.trim();
  const showDropdown = dropdownOpen && (trimmedQuery.length > 0 || canSearchAllLibraries);
  const { unmonitoredKeys } = useUnmonitoredMissingBooks(dropdownOpen);
  const libraryNameMap = useMemo(() => buildLibraryNameMap(libraries), [libraries]);

  const effectiveServerLibraryId = isSearchingAllLibraries ? null : activeLibraryId;
  const { data: serverSearchData, loading: serverSearchLoading } = useServerSearch(
    effectiveServerLibraryId,
    deferredQuery,
    {
      bookLimit: 20,
      entityLimit: 20,
      preferredLibraryId: activeLibraryId,
      debounceMs: 150,
      enabled: showDropdown && trimmedQuery.length > 0,
      refreshKey,
    }
  );

  const mappedServerSearch = useMemo(() => {
    if (!showDropdown || !serverSearchData || serverSearchData.query !== deferredQuery.trim()) {
      return null;
    }
    return mapServerSearchToGlobalResults(serverSearchData, {
      limitPerGroup: DROPDOWN_LIMIT_PER_GROUP,
      unmonitoredKeys,
    });
  }, [deferredQuery, serverSearchData, showDropdown, unmonitoredKeys]);

  const localResults: GlobalSearchResults = useMemo(() => {
    if (!showDropdown || !deferredQuery.trim()) {
      return {
        books: [],
        totalBooks: 0,
        upcomingBooks: [],
        totalUpcomingBooks: 0,
        missingBooks: [],
        totalMissingBooks: 0,
        series: [],
        totalSeries: 0,
        authors: [],
        totalAuthors: 0,
        narrators: [],
        totalNarrators: 0,
        totalCount: 0,
      };
    }
    return searchLibraryEntities(
      {
        books,
        seriesList,
        authorsList,
        narratorsList,
        trackedBooks,
      },
      deferredQuery,
      {
        limitPerGroup: DROPDOWN_LIMIT_PER_GROUP,
        unmonitoredKeys,
      }
    );
  }, [
    authorsList,
    books,
    deferredQuery,
    narratorsList,
    seriesList,
    showDropdown,
    trackedBooks,
    unmonitoredKeys,
  ]);

  const results = mappedServerSearch ? mappedServerSearch.results : localResults;
  const allLibrariesLoading = isSearchingAllLibraries && serverSearchLoading;
  const entityResolvers = useMemo(
    () => ({
      getSeriesLibraryId: (id: string) =>
        mappedServerSearch?.entityLibraryIds.series.get(id) ?? activeLibraryId,
      getAuthorLibraryId: (id: string) =>
        mappedServerSearch?.entityLibraryIds.authors.get(id) ?? activeLibraryId,
      getNarratorLibraryId: (id: string) =>
        mappedServerSearch?.entityLibraryIds.narrators.get(id) ?? activeLibraryId,
    }),
    [activeLibraryId, mappedServerSearch]
  );

  const closeDropdown = useCallback(() => {
    setDropdownOpen(false);
    setHighlightedIndex(-1);
  }, []);

  useModalBackHandler(closeDropdown, { enabled: showDropdown });

  // Close dropdown on outside click (ignoring clicks inside either trigger or portaled dropdown)
  useEffect(() => {
    if (!showDropdown) return;
    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (containerRef.current?.contains(target) || dropdownRef.current?.contains(target)) {
        return;
      }
      closeDropdown();
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
    };
  }, [closeDropdown, showDropdown]);

  // Keep portaled dropdown aligned with the search input and constrained above bottom chrome & keyboard
  useLayoutEffect(() => {
    if (!showDropdown) {
      setDropdownStyle(null);
      return;
    }
    const updatePosition = () => {
      const el = containerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const vv = typeof window !== 'undefined' ? window.visualViewport : null;
      const viewportHeight =
        vv && vv.height > 0 ? vv.height : typeof window !== 'undefined' ? window.innerHeight : 0;
      const topPx = Math.max(0, Math.round(rect.bottom + 6));
      const maxHeight =
        viewportHeight > 0
          ? `min(520px, max(140px, calc(${Math.round(viewportHeight)}px - ${topPx}px - max(var(--app-bottom-nav-height, 0px), var(--native-bottom-chrome-height, 0px)) - var(--app-player-height, 0px) - 12px)))`
          : 'min(70dvh, 520px)';
      if (rect.width > 0) {
        setDropdownStyle({
          position: 'fixed',
          top: `${topPx}px`,
          left: `${Math.round(rect.left)}px`,
          width: `${Math.round(rect.width)}px`,
          maxHeight,
        });
      } else {
        setDropdownStyle({
          position: 'fixed',
          top: '64px',
          left: '16px',
          right: '16px',
          maxHeight,
        });
      }
    };
    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    const vv = window.visualViewport;
    vv?.addEventListener('resize', updatePosition);
    vv?.addEventListener('scroll', updatePosition);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
      vv?.removeEventListener('resize', updatePosition);
      vv?.removeEventListener('scroll', updatePosition);
    };
  }, [showDropdown]);

  // Close dropdown on route navigation
  useEffect(() => {
    closeDropdown();
  }, [closeDropdown, location.pathname, location.search]);

  const searchResultsUrl = `${paths.search}?q=${encodeURIComponent(trimmedQuery)}`;
  const addNewUrl = `${paths.addNew}?q=${encodeURIComponent(trimmedQuery)}`;

  const resolveSeriesHref = useCallback(
    (seriesId: string): string => {
      const targetLibId = isSearchingAllLibraries
        ? entityResolvers.getSeriesLibraryId(seriesId)
        : activeLibraryId;
      return libraryPaths(targetLibId).seriesDetail(seriesId);
    },
    [activeLibraryId, entityResolvers, isSearchingAllLibraries]
  );

  const resolveAuthorHref = useCallback(
    (authorId: string): string => {
      const targetLibId = isSearchingAllLibraries
        ? entityResolvers.getAuthorLibraryId(authorId)
        : activeLibraryId;
      return libraryPaths(targetLibId).authorDetail(authorId);
    },
    [activeLibraryId, entityResolvers, isSearchingAllLibraries]
  );

  const resolveNarratorHref = useCallback(
    (narratorId: string): string => {
      const targetLibId = isSearchingAllLibraries
        ? entityResolvers.getNarratorLibraryId(narratorId)
        : activeLibraryId;
      return libraryPaths(targetLibId).narratorDetail(narratorId);
    },
    [activeLibraryId, entityResolvers, isSearchingAllLibraries]
  );

  const resolveMissingEntryHref = useCallback(
    (entry: GlobalSearchMissingBook): string => {
      const detailHref = buildMissingBookDetailHref({
        trackedBookId: entry.trackedBookId,
        asin: entry.item.asin,
        seriesId: entry.seriesId,
        authorId: entry.authorId,
        sequence: entry.item.sequence,
        libraryId: isSearchingAllLibraries ? null : activeLibraryId,
      });
      if (detailHref) return detailHref;
      if (entry.seriesId) return resolveSeriesHref(entry.seriesId);
      if (entry.authorId) return resolveAuthorHref(entry.authorId);
      return searchResultsUrl;
    },
    [
      activeLibraryId,
      isSearchingAllLibraries,
      resolveAuthorHref,
      resolveSeriesHref,
      searchResultsUrl,
    ]
  );

  // Flattened list for keyboard navigation
  const flatEntries = useMemo<DropdownEntry[]>(() => {
    if (trimmedQuery.length === 0) return [];
    const items: DropdownEntry[] = [];
    for (const book of results.books) {
      items.push({ key: `book:${book.id}`, to: `/books/${book.id}` });
    }
    for (const series of results.series) {
      items.push({ key: `series:${series.id}`, to: resolveSeriesHref(series.id) });
    }
    for (const author of results.authors) {
      items.push({ key: `author:${author.id}`, to: resolveAuthorHref(author.id) });
    }
    for (const narrator of results.narrators) {
      items.push({ key: `narrator:${narrator.id}`, to: resolveNarratorHref(narrator.id) });
    }
    for (const entry of results.upcomingBooks) {
      items.push({ key: `upcoming:${entry.key}`, to: resolveMissingEntryHref(entry) });
    }
    for (const entry of results.missingBooks) {
      items.push({ key: `missing:${entry.key}`, to: resolveMissingEntryHref(entry) });
    }
    if (results.totalCount > 0) {
      items.push({ key: 'see-all', to: searchResultsUrl });
    }
    if (isAdmin) {
      items.push({ key: 'add-new', to: addNewUrl });
    }
    return items;
  }, [
    addNewUrl,
    isAdmin,
    resolveAuthorHref,
    resolveMissingEntryHref,
    resolveNarratorHref,
    resolveSeriesHref,
    results,
    searchResultsUrl,
    trimmedQuery.length,
  ]);

  // Reset highlight when query, result set, or library scope changes
  useEffect(() => {
    setHighlightedIndex(-1);
  }, [deferredQuery, isSearchingAllLibraries, mappedServerSearch, flatEntries.length]);

  const navigateToResult = useCallback(
    (to: string, keepQuery = false) => {
      closeDropdown();
      if (!keepQuery) {
        onCloseMobile?.();
      }
      inputRef.current?.blur();
      void navigate(to);
    },
    [closeDropdown, navigate, onCloseMobile]
  );

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      if (showDropdown) {
        e.preventDefault();
        closeDropdown();
      } else if (autoFocusMobile) {
        e.preventDefault();
        onCloseMobile?.();
      }
      return;
    }

    if (e.key === 'ArrowDown') {
      if (!showDropdown && trimmedQuery) {
        setDropdownOpen(true);
        return;
      }
      if (flatEntries.length > 0) {
        e.preventDefault();
        setHighlightedIndex((prev) => (prev + 1) % flatEntries.length);
      }
      return;
    }

    if (e.key === 'ArrowUp') {
      if (showDropdown && flatEntries.length > 0) {
        e.preventDefault();
        setHighlightedIndex((prev) => (prev <= 0 ? flatEntries.length - 1 : prev - 1));
      }
      return;
    }

    if (e.key === 'Enter' && trimmedQuery) {
      e.preventDefault();
      if (highlightedIndex >= 0 && highlightedIndex < flatEntries.length) {
        const entry = flatEntries[highlightedIndex]!;
        navigateToResult(entry.to, entry.key === 'see-all');
      } else {
        navigateToResult(searchResultsUrl, true);
      }
    }
  };

  let runningIndex = 0;

  return (
    <div ref={containerRef} className="relative min-w-0 flex-1">
      <form role="search" autoComplete="off" onSubmit={(e) => e.preventDefault()}>
        <ClearableInput
          ref={inputRef}
          id="global-search"
          name="q"
          autoExpand={false}
          autoComplete="off"
          aria-label="Global search"
          aria-expanded={showDropdown}
          aria-controls={showDropdown ? 'global-search-results' : undefined}
          aria-autocomplete="list"
          role="combobox"
          type="search"
          value={query}
          onFocus={() => {
            void loadSearchResultsPage().catch(() => {});
            if (query.trim().length > 0 || canSearchAllLibraries) {
              setDropdownOpen(true);
            }
          }}
          onChange={(e) => {
            const next = e.target.value;
            setQuery(next);
            if (next.trim().length > 0) {
              void loadSearchResultsPage().catch(() => {});
            }
            setDropdownOpen(next.trim().length > 0 || canSearchAllLibraries);
          }}
          onKeyDown={handleKeyDown}
          onClear={() => {
            setQuery('');
            closeDropdown();
            if (isSearchRoute) {
              void navigate(paths.search, { replace: true });
            }
          }}
          clearLabel={t('nav:search.clearLabel')}
          placeholder={
            isSearchingAllLibraries
              ? t('nav:search.placeholderAllLibraries')
              : t('nav:search.placeholder')
          }
          leftAdornment={
            <Search className="pointer-events-none absolute left-3.5 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-stone-500" />
          }
          rightAdornment={
            <kbd
              aria-hidden="true"
              className="pointer-events-none absolute right-3 top-1/2 z-10 hidden -translate-y-1/2 items-center rounded-full border border-stone-700/50 bg-stone-950/30 px-2 py-0.5 font-mono text-[10px] font-medium text-stone-400 sm:inline-flex"
            >
              /
            </kbd>
          }
          className="w-full rounded-xl border border-stone-800 bg-stone-900/90 py-2 pl-10 text-sm text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500/60 focus:ring-2 focus:ring-amber-500/15"
        />
      </form>

      {showDropdown &&
        createPortal(
          <div
            ref={dropdownRef}
            id="global-search-results"
            role="listbox"
            aria-label={t('nav:search.resultsLabel')}
            style={
              dropdownStyle ?? {
                position: 'fixed',
                top: '64px',
                left: '16px',
                right: '16px',
                maxHeight: 'min(70dvh, 520px)',
              }
            }
            className="ambient-glass-popover animate-popover-in z-[64] overflow-y-auto overscroll-contain rounded-2xl border border-stone-800 bg-stone-950/98 theme-popover-shadow backdrop-blur-xl"
          >
            {canSearchAllLibraries && (
              <div className="flex items-center justify-between gap-2 border-b border-stone-800/80 px-3 py-2">
                <label
                  htmlFor="global-search-all-libraries"
                  className="flex cursor-pointer select-none items-center gap-2 text-xs font-medium text-stone-300 transition hover:text-stone-100"
                >
                  <input
                    id="global-search-all-libraries"
                    name="searchAllLibraries"
                    type="checkbox"
                    checked={searchAllLibraries}
                    onChange={(e) => onToggleSearchAllLibraries?.(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-stone-700 bg-stone-900 accent-amber-500"
                  />
                  <span>{t('nav:search.allLibraries')}</span>
                </label>
                <span className="inline-flex items-center gap-1 text-[11px] text-stone-500">
                  {isSearchingAllLibraries && allLibrariesLoading ? (
                    <>
                      <Loader2 className="h-3 w-3 animate-spin text-amber-400" aria-hidden="true" />
                      <span>{t('common:states.loading')}</span>
                    </>
                  ) : isSearchingAllLibraries ? (
                    t('nav:search.librariesCount', { count: libraries.length })
                  ) : (
                    ((activeLibraryId ? libraryNameMap.get(activeLibraryId) : null) ??
                    t('nav:search.currentLibrary'))
                  )}
                </span>
              </div>
            )}

            {trimmedQuery.length === 0 ? null : results.totalCount === 0 && serverSearchLoading ? (
              <div className="flex items-center justify-center gap-2 px-4 py-6 text-sm text-stone-400">
                <Loader2 className="h-4 w-4 animate-spin text-amber-400" aria-hidden="true" />
                <span>Searching…</span>
              </div>
            ) : results.totalCount === 0 ? (
              <div className="divide-y divide-stone-800/70">
                <div className="px-4 py-6 text-center">
                  <p className="text-sm font-medium text-stone-300">
                    No matches for “{trimmedQuery}”
                  </p>
                  <p className="mt-1 text-xs text-stone-500">
                    Try a different title, author, series, narrator, or tag.
                  </p>
                </div>
                {isAdmin &&
                  (() => {
                    const addIdx = runningIndex++;
                    const addActive = addIdx === highlightedIndex;
                    return (
                      <div className="p-1.5">
                        <button
                          type="button"
                          role="option"
                          aria-selected={addActive}
                          onMouseEnter={() => {
                            setHighlightedIndex(addIdx);
                            void loadAddSeriesPage().catch(() => {});
                          }}
                          onClick={() => navigateToResult(addNewUrl)}
                          className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-xs font-medium transition ${
                            addActive
                              ? 'bg-amber-500/20 text-amber-200'
                              : 'text-amber-400 hover:bg-stone-900 hover:text-amber-300'
                          }`}
                        >
                          <span className="inline-flex min-w-0 items-center gap-2">
                            <PlusCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                            <span className="truncate">Add new “{trimmedQuery}”</span>
                          </span>
                          <ArrowRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        </button>
                      </div>
                    );
                  })()}
              </div>
            ) : (
              <div className="divide-y divide-stone-800/70">
                {/* Books section */}
                {results.books.length > 0 && (
                  <div className="py-1.5">
                    <div className="flex items-center justify-between px-3 py-1">
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-stone-400">
                        <BookOpen className="h-3 w-3 text-amber-400/80" aria-hidden="true" />
                        Books
                      </span>
                      <span className="text-[11px] text-stone-500">{results.totalBooks}</span>
                    </div>
                    {results.books.map((book) => {
                      const idx = runningIndex++;
                      const active = idx === highlightedIndex;
                      const primarySeries = book.seriesList[0];
                      const seriesLabel = primarySeries
                        ? primarySeries.sequence
                          ? `${primarySeries.name} #${primarySeries.sequence}`
                          : primarySeries.name
                        : book.series;
                      const subtitleParts = [book.author, seriesLabel].filter(Boolean);
                      const bookLibraryName =
                        isSearchingAllLibraries && book.libraryId
                          ? (libraryNameMap.get(book.libraryId) ?? null)
                          : null;
                      return (
                        <button
                          key={book.id}
                          type="button"
                          role="option"
                          aria-selected={active}
                          onMouseEnter={() => setHighlightedIndex(idx)}
                          onClick={() => navigateToResult(`/books/${book.id}`)}
                          className={`flex w-full items-center gap-3 px-3 py-2 text-left transition ${
                            active
                              ? 'bg-stone-800/90 text-stone-100'
                              : 'text-stone-200 hover:bg-stone-900'
                          }`}
                        >
                          <div className="h-10 w-10 shrink-0 overflow-hidden rounded-lg border border-stone-800 bg-stone-900">
                            <BookCover
                              bookId={book.id}
                              title={book.title}
                              author={book.author}
                              coverUrl={book.coverUrl}
                              coverVersion={coverVersions[book.id] ?? 0}
                              size="small"
                              priority
                              className="h-full w-full"
                            />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <p className="min-w-0 flex-1 truncate text-sm font-medium text-stone-100">
                                {book.title}
                              </p>
                              {bookLibraryName && (
                                <span className="shrink-0 rounded-full border border-stone-700/80 bg-stone-900 px-1.5 py-0.5 text-[10px] font-medium text-stone-400">
                                  {bookLibraryName}
                                </span>
                              )}
                            </div>
                            {subtitleParts.length > 0 && (
                              <p className="truncate text-xs text-stone-400">
                                {subtitleParts.join(' · ')}
                              </p>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Series section */}
                {results.series.length > 0 && (
                  <div className="py-1.5">
                    <div className="flex items-center justify-between px-3 py-1">
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-stone-400">
                        <Layers className="h-3 w-3 text-amber-400/80" aria-hidden="true" />
                        Series
                      </span>
                      <span className="text-[11px] text-stone-500">{results.totalSeries}</span>
                    </div>
                    {results.series.map((series) => {
                      const idx = runningIndex++;
                      const active = idx === highlightedIndex;
                      const firstBook = series.books[0] ?? null;
                      return (
                        <button
                          key={series.id}
                          type="button"
                          role="option"
                          aria-selected={active}
                          onMouseEnter={() => setHighlightedIndex(idx)}
                          onClick={() => navigateToResult(resolveSeriesHref(series.id))}
                          className={`flex w-full items-center gap-3 px-3 py-2 text-left transition ${
                            active
                              ? 'bg-stone-800/90 text-stone-100'
                              : 'text-stone-200 hover:bg-stone-900'
                          }`}
                        >
                          <div className="h-10 w-10 shrink-0 overflow-hidden rounded-lg border border-stone-800 bg-stone-900">
                            {firstBook ? (
                              <BookCover
                                bookId={firstBook.id}
                                title={firstBook.title}
                                coverUrl={firstBook.coverUrl}
                                coverVersion={coverVersions[firstBook.id] ?? 0}
                                size="small"
                                priority
                                decorative
                                className="h-full w-full"
                              />
                            ) : (
                              <div className="flex h-full w-full items-center justify-center bg-stone-900 text-stone-600">
                                <Layers className="h-5 w-5" aria-hidden="true" />
                              </div>
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium text-stone-100">
                              {series.name}
                            </p>
                            <p className="truncate text-xs text-stone-400">
                              {series.bookCount} {series.bookCount === 1 ? 'book' : 'books'}
                            </p>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Authors section */}
                {results.authors.length > 0 && (
                  <div className="py-1.5">
                    <div className="flex items-center justify-between px-3 py-1">
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-stone-400">
                        <UserRound className="h-3 w-3 text-amber-400/80" aria-hidden="true" />
                        Authors
                      </span>
                      <span className="text-[11px] text-stone-500">{results.totalAuthors}</span>
                    </div>
                    {results.authors.map((author) => {
                      const idx = runningIndex++;
                      const active = idx === highlightedIndex;
                      return (
                        <button
                          key={author.id}
                          type="button"
                          role="option"
                          aria-selected={active}
                          onMouseEnter={() => setHighlightedIndex(idx)}
                          onClick={() => navigateToResult(resolveAuthorHref(author.id))}
                          className={`flex w-full items-center gap-3 px-3 py-2 text-left transition ${
                            active
                              ? 'bg-stone-800/90 text-stone-100'
                              : 'text-stone-200 hover:bg-stone-900'
                          }`}
                        >
                          <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full border border-stone-800 bg-stone-900 text-stone-400">
                            {author.imageUrl ? (
                              <img
                                src={author.imageUrl}
                                alt=""
                                loading="lazy"
                                decoding="async"
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              <UserRound className="h-4 w-4" aria-hidden="true" />
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium text-stone-100">
                              {author.name}
                            </p>
                            <p className="truncate text-xs text-stone-400">
                              {author.bookCount} {author.bookCount === 1 ? 'book' : 'books'}
                            </p>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Narrators section */}
                {results.narrators.length > 0 && (
                  <div className="py-1.5">
                    <div className="flex items-center justify-between px-3 py-1">
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-stone-400">
                        <Mic className="h-3 w-3 text-amber-400/80" aria-hidden="true" />
                        Narrators
                      </span>
                      <span className="text-[11px] text-stone-500">{results.totalNarrators}</span>
                    </div>
                    {results.narrators.map((narrator) => {
                      const idx = runningIndex++;
                      const active = idx === highlightedIndex;
                      return (
                        <button
                          key={narrator.id}
                          type="button"
                          role="option"
                          aria-selected={active}
                          onMouseEnter={() => setHighlightedIndex(idx)}
                          onClick={() => navigateToResult(resolveNarratorHref(narrator.id))}
                          className={`flex w-full items-center gap-3 px-3 py-2 text-left transition ${
                            active
                              ? 'bg-stone-800/90 text-stone-100'
                              : 'text-stone-200 hover:bg-stone-900'
                          }`}
                        >
                          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-stone-800 bg-stone-900 text-stone-400">
                            <Mic className="h-4 w-4" aria-hidden="true" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium text-stone-100">
                              {narrator.name}
                            </p>
                            <p className="truncate text-xs text-stone-400">
                              {narrator.bookCount} {narrator.bookCount === 1 ? 'book' : 'books'}
                            </p>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Upcoming books section */}
                {results.upcomingBooks.length > 0 && (
                  <div className="py-1.5">
                    <div className="flex items-center justify-between px-3 py-1">
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-stone-400">
                        <CalendarClock className="h-3 w-3 theme-accent-2-text" aria-hidden="true" />
                        Upcoming
                      </span>
                      <span className="text-[11px] text-stone-500">
                        {results.totalUpcomingBooks}
                      </span>
                    </div>
                    {results.upcomingBooks.map((entry) => {
                      const idx = runningIndex++;
                      const active = idx === highlightedIndex;
                      const seriesLabel = entry.seriesName
                        ? entry.item.sequence
                          ? `${entry.seriesName} #${entry.item.sequence}`
                          : entry.seriesName
                        : null;
                      const publishedLabel = formatPublishedDate(
                        entry.item.publishedDate,
                        entry.item.publishedYear
                      );
                      const subtitleParts = [
                        entry.item.authorLabel ?? entry.authorName,
                        seriesLabel,
                        publishedLabel,
                      ].filter(Boolean);
                      return (
                        <button
                          key={entry.key}
                          type="button"
                          role="option"
                          aria-selected={active}
                          onMouseEnter={() => setHighlightedIndex(idx)}
                          onClick={() => navigateToResult(resolveMissingEntryHref(entry))}
                          className={`flex w-full items-center gap-3 px-3 py-2 text-left transition ${
                            active
                              ? 'bg-stone-800/90 text-stone-100'
                              : 'text-stone-200 hover:bg-stone-900'
                          }`}
                        >
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-dashed border-current/40 bg-stone-900 theme-accent-2-text">
                            {entry.item.coverUrl ? (
                              <img
                                src={entry.item.coverUrl}
                                alt=""
                                loading="lazy"
                                decoding="async"
                                className="h-full w-full object-cover opacity-75"
                              />
                            ) : (
                              <CalendarClock className="h-4 w-4" aria-hidden="true" />
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <p className="min-w-0 truncate text-sm font-medium text-stone-100">
                                {entry.item.title}
                              </p>
                              <span className="shrink-0 rounded-full theme-accent-2-pill px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide">
                                Upcoming
                              </span>
                            </div>
                            {subtitleParts.length > 0 && (
                              <p className="truncate text-xs text-stone-400">
                                {subtitleParts.join(' · ')}
                              </p>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Missing books section */}
                {results.missingBooks.length > 0 && (
                  <div className="py-1.5">
                    <div className="flex items-center justify-between px-3 py-1">
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-stone-400">
                        <BookDashed className="h-3 w-3 text-amber-400/80" aria-hidden="true" />
                        Missing
                      </span>
                      <span className="text-[11px] text-stone-500">
                        {results.totalMissingBooks}
                      </span>
                    </div>
                    {results.missingBooks.map((entry) => {
                      const idx = runningIndex++;
                      const active = idx === highlightedIndex;
                      const seriesLabel = entry.seriesName
                        ? entry.item.sequence
                          ? `${entry.seriesName} #${entry.item.sequence}`
                          : entry.seriesName
                        : null;
                      const subtitleParts = [
                        entry.item.authorLabel ?? entry.authorName,
                        seriesLabel,
                      ].filter(Boolean);
                      return (
                        <button
                          key={entry.key}
                          type="button"
                          role="option"
                          aria-selected={active}
                          onMouseEnter={() => setHighlightedIndex(idx)}
                          onClick={() => navigateToResult(resolveMissingEntryHref(entry))}
                          className={`flex w-full items-center gap-3 px-3 py-2 text-left transition ${
                            active
                              ? 'bg-stone-800/90 text-stone-100'
                              : 'text-stone-200 hover:bg-stone-900'
                          }`}
                        >
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-dashed border-amber-500/40 bg-stone-900 text-amber-300/80">
                            {entry.item.coverUrl ? (
                              <img
                                src={entry.item.coverUrl}
                                alt=""
                                loading="lazy"
                                decoding="async"
                                className="h-full w-full object-cover opacity-75"
                              />
                            ) : (
                              <BookDashed className="h-4 w-4" aria-hidden="true" />
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <p className="min-w-0 truncate text-sm font-medium text-stone-100">
                                {entry.item.title}
                              </p>
                              <span className="shrink-0 rounded-full border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-300">
                                Missing
                              </span>
                            </div>
                            {subtitleParts.length > 0 && (
                              <p className="truncate text-xs text-stone-400">
                                {subtitleParts.join(' · ')}
                              </p>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* See all results & Add new series footer */}
                <div className="space-y-0.5 p-1.5">
                  {(() => {
                    const idx = runningIndex++;
                    const active = idx === highlightedIndex;
                    return (
                      <button
                        type="button"
                        role="option"
                        aria-selected={active}
                        onMouseEnter={() => setHighlightedIndex(idx)}
                        onClick={() => navigateToResult(searchResultsUrl, true)}
                        className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs font-medium transition ${
                          active
                            ? 'bg-amber-500/20 text-amber-200'
                            : 'text-amber-400 hover:bg-stone-900 hover:text-amber-300'
                        }`}
                      >
                        <span className="truncate">
                          See all {results.totalCount}{' '}
                          {results.totalCount === 1 ? 'result' : 'results'} for “{trimmedQuery}”
                        </span>
                        <ArrowRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      </button>
                    );
                  })()}
                  {isAdmin &&
                    (() => {
                      const addIdx = runningIndex++;
                      const addActive = addIdx === highlightedIndex;
                      return (
                        <button
                          type="button"
                          role="option"
                          aria-selected={addActive}
                          onMouseEnter={() => {
                            setHighlightedIndex(addIdx);
                            void loadAddSeriesPage().catch(() => {});
                          }}
                          onClick={() => navigateToResult(addNewUrl)}
                          className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs font-medium transition ${
                            addActive
                              ? 'bg-amber-500/20 text-amber-200'
                              : 'text-stone-300 hover:bg-stone-900 hover:text-amber-300'
                          }`}
                        >
                          <span className="inline-flex min-w-0 items-center gap-2">
                            <PlusCircle
                              className="h-3.5 w-3.5 shrink-0 text-amber-400"
                              aria-hidden="true"
                            />
                            <span className="truncate">Add new “{trimmedQuery}”</span>
                          </span>
                          <ArrowRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        </button>
                      );
                    })()}
                </div>
              </div>
            )}
          </div>,
          document.body
        )}
    </div>
  );
}
