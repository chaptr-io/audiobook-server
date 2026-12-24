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
import { type CSSProperties, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { BookCard } from '../components/library/BookCard';
import { MissingSeriesBookCard } from '../components/library/MissingSeriesBookCard';
import { SeriesCard } from '../components/library/SeriesCard';
import { CardSizeStepper } from '../components/ui/CardSizeStepper';
import { PageHeader } from '../components/ui/PageHeader';
import {
  CARD_SIZE_STEPS,
  COMPACT_CARD_SIZE_THRESHOLD,
  readStoredCardSize,
  stepCardSize,
  writeStoredCardSize,
} from '../lib/card-size';
import { formatDuration } from '../lib/format';
import { searchLibraryEntities } from '../lib/global-search';
import { libraryPaths } from '../lib/library-routes';
import { getMissingBookUnmonitorKey } from '../lib/series-missing';
import { buildLibraryNameMap } from '../lib/useAllLibrariesSearchData';
import { mapServerSearchToGlobalResults, useServerSearch } from '../lib/useServerSearch';
import { useUnmonitoredMissingBooks } from '../lib/useUnmonitoredMissingBooks';
import type {
  AuthorSummary,
  BookSummary,
  LibrarySummary,
  NarratorSummary,
  SeriesSummary,
  TrackedBookSummary,
} from '../types/api';

const SEARCH_CARD_SIZE_STORAGE_KEY = 'audiobook_search_card_size';
const ALL_TAB_CARD_LIMIT = 12;
const ALL_TAB_PEOPLE_LIMIT = 8;
const TAB_CHUNK_SIZE = 48;

type SearchCategoryTab =
  | 'all'
  | 'books'
  | 'series'
  | 'upcoming'
  | 'missing'
  | 'authors'
  | 'narrators';

function isValidCategoryTab(value: string | null): value is SearchCategoryTab {
  return (
    value === 'all' ||
    value === 'books' ||
    value === 'series' ||
    value === 'upcoming' ||
    value === 'missing' ||
    value === 'authors' ||
    value === 'narrators'
  );
}

export interface SearchResultsPageProps {
  libraryId: string | null;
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
  onRemoveTrackedBook?: (id: string) => Promise<void> | void;
  coverVersions: Record<string, number>;
}

export function SearchResultsPage({
  libraryId,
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
  onRemoveTrackedBook,
  coverVersions,
}: SearchResultsPageProps) {
  const [searchParams, setSearchParams] = useSearchParams();
  const canSearchAllLibraries = libraries.length > 1 && Boolean(onToggleSearchAllLibraries);
  const isSearchingAllLibraries = canSearchAllLibraries && searchAllLibraries;

  const [cardSizePx, setCardSizePx] = useState<number>(() =>
    readStoredCardSize(SEARCH_CARD_SIZE_STORAGE_KEY)
  );

  useEffect(() => {
    writeStoredCardSize(SEARCH_CARD_SIZE_STORAGE_KEY, cardSizePx);
  }, [cardSizePx]);

  const sizeStepIdx = CARD_SIZE_STEPS.indexOf(cardSizePx as (typeof CARD_SIZE_STEPS)[number]);
  const canShrink = sizeStepIdx > 0;
  const canGrow = sizeStepIdx !== -1 && sizeStepIdx < CARD_SIZE_STEPS.length - 1;
  const compactCards = cardSizePx <= COMPACT_CARD_SIZE_THRESHOLD;
  const gridStyle = { '--search-card-size': `${cardSizePx}px` } as CSSProperties;

  const query = (searchParams.get('q') ?? '').trim();
  const typeParam = searchParams.get('type');
  const activeTab: SearchCategoryTab = isValidCategoryTab(typeParam) ? typeParam : 'all';
  const { unmonitoredKeys, togglingKey, toggleUnmonitor } = useUnmonitoredMissingBooks();

  const [tabVisibleCount, setTabVisibleCount] = useState(TAB_CHUNK_SIZE);
  useEffect(() => {
    setTabVisibleCount(TAB_CHUNK_SIZE);
  }, [activeTab, query, isSearchingAllLibraries]);

  const effectiveServerLibraryId = isSearchingAllLibraries ? null : libraryId;
  const { data: serverSearchData, loading: serverSearchLoading } = useServerSearch(
    effectiveServerLibraryId,
    query,
    {
      bookLimit: 200,
      entityLimit: 200,
      debounceMs: 0,
      enabled: query.length > 0,
      refreshKey,
    }
  );

  const libraryNameMap = useMemo(() => buildLibraryNameMap(libraries), [libraries]);

  const mappedServerSearch = useMemo(() => {
    if (!serverSearchData || serverSearchData.query !== query) return null;
    return mapServerSearchToGlobalResults(serverSearchData, { unmonitoredKeys });
  }, [query, serverSearchData, unmonitoredKeys]);

  const localResults = useMemo(
    () =>
      searchLibraryEntities(
        {
          books,
          seriesList,
          authorsList,
          narratorsList,
          trackedBooks,
        },
        query,
        {
          unmonitoredKeys,
        }
      ),
    [authorsList, books, narratorsList, query, seriesList, trackedBooks, unmonitoredKeys]
  );

  const results = mappedServerSearch ? mappedServerSearch.results : localResults;
  const allLibrariesLoading = isSearchingAllLibraries && serverSearchLoading;

  const resolveSeriesLibraryId = (seriesId: string) =>
    isSearchingAllLibraries
      ? (mappedServerSearch?.entityLibraryIds.series.get(seriesId) ?? libraryId)
      : libraryId;
  const resolveAuthorHref = (authorId: string) =>
    libraryPaths(
      isSearchingAllLibraries
        ? (mappedServerSearch?.entityLibraryIds.authors.get(authorId) ?? libraryId)
        : libraryId
    ).authorDetail(authorId);
  const resolveNarratorHref = (narratorId: string) =>
    libraryPaths(
      isSearchingAllLibraries
        ? (mappedServerSearch?.entityLibraryIds.narrators.get(narratorId) ?? libraryId)
        : libraryId
    ).narratorDetail(narratorId);

  const handleSelectTab = (tab: SearchCategoryTab) => {
    if (tab === activeTab) return;
    const next = new URLSearchParams(searchParams);
    if (tab === 'all') {
      next.delete('type');
    } else {
      next.set('type', tab);
    }
    setSearchParams(next);
  };

  const tabs: Array<{ key: SearchCategoryTab; label: string; count: number }> = [
    { key: 'all', label: 'All', count: results.totalCount },
    { key: 'books', label: 'Books', count: results.totalBooks },
    { key: 'series', label: 'Series', count: results.totalSeries },
    { key: 'upcoming', label: 'Upcoming', count: results.totalUpcomingBooks },
    { key: 'missing', label: 'Missing', count: results.totalMissingBooks },
    { key: 'authors', label: 'Authors', count: results.totalAuthors },
    { key: 'narrators', label: 'Narrators', count: results.totalNarrators },
  ];
  const visibleTabs = tabs.filter(
    (tab) => tab.key === 'all' || tab.count > 0 || tab.key === activeTab
  );
  const showCategoryTabs = Boolean(query) && (results.totalCount > 0 || activeTab !== 'all');

  const showBooks = (activeTab === 'all' || activeTab === 'books') && results.books.length > 0;
  const showSeries = (activeTab === 'all' || activeTab === 'series') && results.series.length > 0;
  const showUpcoming =
    (activeTab === 'all' || activeTab === 'upcoming') && results.upcomingBooks.length > 0;
  const showMissing =
    (activeTab === 'all' || activeTab === 'missing') && results.missingBooks.length > 0;
  const showAuthors =
    (activeTab === 'all' || activeTab === 'authors') && results.authors.length > 0;
  const showNarrators =
    (activeTab === 'all' || activeTab === 'narrators') && results.narrators.length > 0;
  const hasCardResults = showBooks || showSeries || showUpcoming || showMissing;

  const isAllTab = activeTab === 'all';
  const visibleBooks = isAllTab
    ? results.books.slice(0, ALL_TAB_CARD_LIMIT)
    : results.books.slice(0, tabVisibleCount);
  const visibleSeries = isAllTab
    ? results.series.slice(0, ALL_TAB_CARD_LIMIT)
    : results.series.slice(0, tabVisibleCount);
  const visibleUpcoming = isAllTab
    ? results.upcomingBooks.slice(0, ALL_TAB_CARD_LIMIT)
    : results.upcomingBooks.slice(0, tabVisibleCount);
  const visibleMissing = isAllTab
    ? results.missingBooks.slice(0, ALL_TAB_CARD_LIMIT)
    : results.missingBooks.slice(0, tabVisibleCount);
  const visibleAuthors = isAllTab
    ? results.authors.slice(0, ALL_TAB_PEOPLE_LIMIT)
    : results.authors.slice(0, tabVisibleCount);
  const visibleNarrators = isAllTab
    ? results.narrators.slice(0, ALL_TAB_PEOPLE_LIMIT)
    : results.narrators.slice(0, tabVisibleCount);

  const activeTabRemaining =
    activeTab === 'books'
      ? Math.max(0, results.books.length - visibleBooks.length)
      : activeTab === 'series'
        ? Math.max(0, results.series.length - visibleSeries.length)
        : activeTab === 'upcoming'
          ? Math.max(0, results.upcomingBooks.length - visibleUpcoming.length)
          : activeTab === 'missing'
            ? Math.max(0, results.missingBooks.length - visibleMissing.length)
            : activeTab === 'authors'
              ? Math.max(0, results.authors.length - visibleAuthors.length)
              : activeTab === 'narrators'
                ? Math.max(0, results.narrators.length - visibleNarrators.length)
                : 0;

  return (
    <section className="space-y-6 pb-8">
      <PageHeader
        singleRow
        controlsClassName="flex shrink-0 items-center gap-1.5 sm:gap-2"
        left={<h1 className="truncate text-lg font-bold text-stone-100">Search</h1>}
        controls={
          <>
            {isAdmin && query && results.totalCount > 0 && (
              <Link
                to={`${libraryPaths(libraryId).addNew}?q=${encodeURIComponent(query)}`}
                className="inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-amber-500/40 bg-amber-500/15 px-2.5 text-xs font-semibold text-amber-300 transition hover:bg-amber-500/25 sm:px-3"
              >
                <PlusCircle className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Add new</span>
              </Link>
            )}
            {query && hasCardResults && (
              <CardSizeStepper
                value={cardSizePx}
                canShrink={canShrink}
                canGrow={canGrow}
                onShrink={() => setCardSizePx((prev) => stepCardSize(prev, -1))}
                onGrow={() => setCardSizePx((prev) => stepCardSize(prev, 1))}
                itemLabel="result"
              />
            )}
            {canSearchAllLibraries && (
              <label
                htmlFor="search-results-all-libraries"
                className={`inline-flex h-9 shrink-0 cursor-pointer select-none items-center gap-1.5 whitespace-nowrap rounded-xl border px-2.5 text-xs font-medium transition sm:px-3 ${
                  searchAllLibraries
                    ? 'border-amber-500/40 bg-amber-500/15 text-amber-200'
                    : 'border-stone-800 bg-stone-900 text-stone-300 hover:border-stone-700 hover:text-stone-100'
                }`}
              >
                <input
                  id="search-results-all-libraries"
                  name="searchAllLibraries"
                  type="checkbox"
                  checked={searchAllLibraries}
                  onChange={(e) => onToggleSearchAllLibraries?.(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-stone-700 bg-stone-950 accent-amber-500"
                />
                <span>All libraries</span>
                {isSearchingAllLibraries && allLibrariesLoading && (
                  <Loader2 className="h-3 w-3 animate-spin text-amber-400" aria-hidden="true" />
                )}
              </label>
            )}
          </>
        }
      />

      {query && (
        <div className="space-y-3">
          {showCategoryTabs && (
            <div
              role="tablist"
              aria-label="Filter search results by type"
              className="no-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5 sm:flex-wrap"
            >
              {visibleTabs.map((tab) => {
                const active = activeTab === tab.key;
                const disabled = tab.key !== 'all' && tab.count === 0;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    disabled={disabled}
                    onClick={() => handleSelectTab(tab.key)}
                    className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border px-2.5 py-1 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-40 ${
                      active
                        ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                        : 'border-stone-800 bg-stone-900 text-stone-300 hover:border-stone-700 hover:text-stone-100'
                    }`}
                  >
                    <span>{tab.label}</span>
                    <span className="text-[11px] opacity-75">{tab.count}</span>
                  </button>
                );
              })}
            </div>
          )}
          <p className="text-xs font-medium text-stone-400">
            {results.totalCount} {results.totalCount === 1 ? 'result' : 'results'} for “{query}”
          </p>
        </div>
      )}

      {!query ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-stone-800/80 bg-stone-900/40 px-6 py-16 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-500/10 text-amber-400 ring-1 ring-amber-500/20">
            <Search className="h-6 w-6" aria-hidden="true" />
          </div>
          <h2 className="mt-4 text-base font-semibold text-stone-100">
            {isSearchingAllLibraries ? 'Search all libraries' : 'Search your library'}
          </h2>
          <p className="mt-1 max-w-md text-sm text-stone-400">
            Use the search bar above to find books, series, upcoming and missing releases, authors,
            and narrators {isSearchingAllLibraries ? 'across all libraries' : 'across this library'}
            .
          </p>
        </div>
      ) : results.totalCount === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-stone-800/80 bg-stone-900/40 px-6 py-16 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-stone-800/80 text-stone-400">
            <Search className="h-6 w-6" aria-hidden="true" />
          </div>
          <h2 className="mt-4 text-base font-semibold text-stone-100">No results for “{query}”</h2>
          <p className="mt-1 max-w-md text-sm text-stone-400">
            Try searching by title, author, narrator, series, genre, tag, or ASIN/ISBN.
          </p>
          {isAdmin && (
            <div className="mt-5 flex justify-center">
              <Link
                to={`${libraryPaths(libraryId).addNew}?q=${encodeURIComponent(query)}`}
                className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400"
              >
                <PlusCircle className="h-4 w-4" aria-hidden="true" />
                <span>Add new “{query}”</span>
              </Link>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-8">
          {/* Books */}
          {showBooks && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <BookOpen className="h-4 w-4 text-amber-400" aria-hidden="true" />
                  <h2 className="text-sm font-semibold uppercase tracking-wider text-stone-300">
                    Books ({results.totalBooks})
                  </h2>
                </div>
                {isAllTab && results.totalBooks > visibleBooks.length && (
                  <button
                    type="button"
                    onClick={() => handleSelectTab('books')}
                    className="inline-flex items-center gap-1 text-xs font-medium text-amber-400 transition hover:text-amber-300"
                  >
                    <span>View all {results.totalBooks}</span>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
              <div
                style={gridStyle}
                className="grid grid-cols-2 gap-4 sm:grid-cols-[repeat(auto-fill,minmax(var(--search-card-size),1fr))]"
              >
                {visibleBooks.map((book, index) => {
                  const bookLibraryName =
                    isSearchingAllLibraries && book.libraryId
                      ? (libraryNameMap.get(book.libraryId) ?? null)
                      : null;
                  return (
                    <BookCard
                      key={book.id}
                      book={book}
                      coverVersion={coverVersions[book.id] ?? 0}
                      metaLine={bookLibraryName}
                      compact={compactCards}
                      priority={index < 18}
                    />
                  );
                })}
              </div>
            </div>
          )}

          {/* Series */}
          {showSeries && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Layers className="h-4 w-4 text-amber-400" aria-hidden="true" />
                  <h2 className="text-sm font-semibold uppercase tracking-wider text-stone-300">
                    Series ({results.totalSeries})
                  </h2>
                </div>
                {isAllTab && results.totalSeries > visibleSeries.length && (
                  <button
                    type="button"
                    onClick={() => handleSelectTab('series')}
                    className="inline-flex items-center gap-1 text-xs font-medium text-amber-400 transition hover:text-amber-300"
                  >
                    <span>View all {results.totalSeries}</span>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
              <div
                style={gridStyle}
                className="grid grid-cols-2 gap-4 sm:grid-cols-[repeat(auto-fill,minmax(var(--search-card-size),1fr))]"
              >
                {visibleSeries.map((series, index) => (
                  <SeriesCard
                    key={series.id}
                    series={series}
                    libraryId={resolveSeriesLibraryId(series.id)}
                    coverVersions={coverVersions}
                    compact={compactCards}
                    priority={!showBooks ? index < 18 : results.books.length <= 12 && index < 12}
                  />
                ))}
              </div>
            </div>
          )}

          {/* Upcoming */}
          {showUpcoming && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <CalendarClock className="h-4 w-4 theme-accent-2-text" aria-hidden="true" />
                  <h2 className="text-sm font-semibold uppercase tracking-wider text-stone-300">
                    Upcoming ({results.totalUpcomingBooks})
                  </h2>
                </div>
                {isAllTab && results.totalUpcomingBooks > visibleUpcoming.length && (
                  <button
                    type="button"
                    onClick={() => handleSelectTab('upcoming')}
                    className="inline-flex items-center gap-1 text-xs font-medium text-amber-400 transition hover:text-amber-300"
                  >
                    <span>View all {results.totalUpcomingBooks}</span>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
              <div
                style={gridStyle}
                className="grid grid-cols-2 gap-4 sm:grid-cols-[repeat(auto-fill,minmax(var(--search-card-size),1fr))]"
              >
                {visibleUpcoming.map((entry) => {
                  const unmonitorKey = getMissingBookUnmonitorKey(entry.item, entry.seriesId);
                  return (
                    <MissingSeriesBookCard
                      key={entry.key}
                      item={entry.item}
                      bookHref={
                        entry.trackedBookId ? `/tracked-books/${entry.trackedBookId}` : undefined
                      }
                      seriesId={entry.seriesId}
                      authorId={entry.authorId}
                      trackedBookId={entry.trackedBookId ?? null}
                      onRemoveTrackedBook={
                        isAdmin && onRemoveTrackedBook && entry.trackedBookId
                          ? () => void onRemoveTrackedBook(entry.trackedBookId!)
                          : undefined
                      }
                      seriesName={entry.seriesName ?? undefined}
                      seriesHref={
                        entry.seriesId
                          ? libraryPaths(resolveSeriesLibraryId(entry.seriesId)).seriesDetail(
                              entry.seriesId
                            )
                          : undefined
                      }
                      onToggleUnmonitor={
                        isAdmin && !entry.trackedBookId
                          ? () =>
                              void toggleUnmonitor(entry.item, {
                                seriesId: entry.seriesId,
                                seriesName: entry.seriesName,
                              })
                          : undefined
                      }
                      togglingUnmonitor={togglingKey === unmonitorKey}
                    />
                  );
                })}
              </div>
            </div>
          )}

          {/* Missing */}
          {showMissing && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <BookDashed className="h-4 w-4 text-amber-400" aria-hidden="true" />
                  <h2 className="text-sm font-semibold uppercase tracking-wider text-stone-300">
                    Missing ({results.totalMissingBooks})
                  </h2>
                </div>
                {isAllTab && results.totalMissingBooks > visibleMissing.length && (
                  <button
                    type="button"
                    onClick={() => handleSelectTab('missing')}
                    className="inline-flex items-center gap-1 text-xs font-medium text-amber-400 transition hover:text-amber-300"
                  >
                    <span>View all {results.totalMissingBooks}</span>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
              <div
                style={gridStyle}
                className="grid grid-cols-2 gap-4 sm:grid-cols-[repeat(auto-fill,minmax(var(--search-card-size),1fr))]"
              >
                {visibleMissing.map((entry) => {
                  const unmonitorKey = getMissingBookUnmonitorKey(entry.item, entry.seriesId);
                  return (
                    <MissingSeriesBookCard
                      key={entry.key}
                      item={entry.item}
                      bookHref={
                        entry.trackedBookId ? `/tracked-books/${entry.trackedBookId}` : undefined
                      }
                      seriesId={entry.seriesId}
                      authorId={entry.authorId}
                      trackedBookId={entry.trackedBookId ?? null}
                      onRemoveTrackedBook={
                        isAdmin && onRemoveTrackedBook && entry.trackedBookId
                          ? () => void onRemoveTrackedBook(entry.trackedBookId!)
                          : undefined
                      }
                      seriesName={entry.seriesName ?? undefined}
                      seriesHref={
                        entry.seriesId
                          ? libraryPaths(resolveSeriesLibraryId(entry.seriesId)).seriesDetail(
                              entry.seriesId
                            )
                          : undefined
                      }
                      onToggleUnmonitor={
                        isAdmin && !entry.trackedBookId
                          ? () =>
                              void toggleUnmonitor(entry.item, {
                                seriesId: entry.seriesId,
                                seriesName: entry.seriesName,
                              })
                          : undefined
                      }
                      togglingUnmonitor={togglingKey === unmonitorKey}
                    />
                  );
                })}
              </div>
            </div>
          )}

          {/* Authors */}
          {showAuthors && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <UserRound className="h-4 w-4 text-amber-400" aria-hidden="true" />
                  <h2 className="text-sm font-semibold uppercase tracking-wider text-stone-300">
                    Authors ({results.totalAuthors})
                  </h2>
                </div>
                {isAllTab && results.totalAuthors > visibleAuthors.length && (
                  <button
                    type="button"
                    onClick={() => handleSelectTab('authors')}
                    className="inline-flex items-center gap-1 text-xs font-medium text-amber-400 transition hover:text-amber-300"
                  >
                    <span>View all {results.totalAuthors}</span>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {visibleAuthors.map((author, idx) => (
                  <Link
                    key={author.id}
                    to={resolveAuthorHref(author.id)}
                    className={`flex items-center gap-3 rounded-2xl border border-stone-800/80 bg-stone-900/60 p-3 transition hover:border-amber-500/40 hover:bg-stone-900${idx >= 12 ? ' cv-auto-70' : ''}`}
                  >
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-full border border-stone-800 bg-stone-950 text-stone-400">
                      {author.imageUrl ? (
                        <img
                          src={author.imageUrl}
                          alt=""
                          loading="lazy"
                          decoding="async"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <UserRound className="h-5 w-5" aria-hidden="true" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-stone-100">{author.name}</p>
                      <p className="truncate text-xs text-stone-400">
                        {author.bookCount} {author.bookCount === 1 ? 'book' : 'books'}
                        {author.totalDurationSec > 0
                          ? ` · ${formatDuration(author.totalDurationSec)}`
                          : ''}
                      </p>
                    </div>
                  </Link>
                ))}
              </div>
            </div>
          )}

          {/* Narrators */}
          {showNarrators && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Mic className="h-4 w-4 text-amber-400" aria-hidden="true" />
                  <h2 className="text-sm font-semibold uppercase tracking-wider text-stone-300">
                    Narrators ({results.totalNarrators})
                  </h2>
                </div>
                {isAllTab && results.totalNarrators > visibleNarrators.length && (
                  <button
                    type="button"
                    onClick={() => handleSelectTab('narrators')}
                    className="inline-flex items-center gap-1 text-xs font-medium text-amber-400 transition hover:text-amber-300"
                  >
                    <span>View all {results.totalNarrators}</span>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {visibleNarrators.map((narrator, idx) => (
                  <Link
                    key={narrator.id}
                    to={resolveNarratorHref(narrator.id)}
                    className={`flex items-center gap-3 rounded-2xl border border-stone-800/80 bg-stone-900/60 p-3 transition hover:border-amber-500/40 hover:bg-stone-900${idx >= 12 ? ' cv-auto-70' : ''}`}
                  >
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-stone-800 bg-stone-950 text-stone-400">
                      <Mic className="h-5 w-5" aria-hidden="true" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-stone-100">
                        {narrator.name}
                      </p>
                      <p className="truncate text-xs text-stone-400">
                        {narrator.bookCount} {narrator.bookCount === 1 ? 'book' : 'books'}
                        {narrator.totalDurationSec > 0
                          ? ` · ${formatDuration(narrator.totalDurationSec)}`
                          : ''}
                      </p>
                    </div>
                  </Link>
                ))}
              </div>
            </div>
          )}

          {!isAllTab && activeTabRemaining > 0 && (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                onClick={() => setTabVisibleCount((prev) => prev + TAB_CHUNK_SIZE)}
                className="inline-flex items-center gap-2 rounded-xl border border-stone-700 bg-stone-900 px-4 py-2 text-xs font-semibold text-stone-200 transition hover:border-amber-500/50 hover:bg-stone-800 hover:text-amber-200"
              >
                Show more ({activeTabRemaining} remaining)
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
