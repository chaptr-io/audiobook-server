import { BookDashed, BookOpen, CalendarClock, Layers, Mic, Search, UserRound } from 'lucide-react';
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { BookCard } from '../components/library/BookCard';
import { MissingSeriesBookCard } from '../components/library/MissingSeriesBookCard';
import { SeriesCard } from '../components/library/SeriesCard';
import { CardSizeStepper } from '../components/ui/CardSizeStepper';
import { StickyToolbar } from '../components/ui/StickyToolbar';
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
import { useUnmonitoredMissingBooks } from '../lib/useUnmonitoredMissingBooks';
import type {
  AuthorSummary,
  BookSummary,
  NarratorSummary,
  SeriesSummary,
} from '../types/api';

const SEARCH_CARD_SIZE_STORAGE_KEY = 'audiobook_search_card_size';

type SearchCategoryTab =
  | 'all'
  | 'books'
  | 'upcoming'
  | 'missing'
  | 'series'
  | 'authors'
  | 'narrators';

function isValidCategoryTab(value: string | null): value is SearchCategoryTab {
  return (
    value === 'all' ||
    value === 'books' ||
    value === 'upcoming' ||
    value === 'missing' ||
    value === 'series' ||
    value === 'authors' ||
    value === 'narrators'
  );
}

export interface SearchResultsPageProps {
  libraryId: string | null;
  books: BookSummary[];
  seriesList: SeriesSummary[];
  authorsList: AuthorSummary[];
  narratorsList: NarratorSummary[];
  coverVersions: Record<string, number>;
  activeBookId: string | null;
  isPlaying: boolean;
  onQuickPlay: (book: BookSummary) => void;
}

export function SearchResultsPage({
  libraryId,
  books,
  seriesList,
  authorsList,
  narratorsList,
  coverVersions,
  activeBookId,
  isPlaying,
  onQuickPlay,
}: SearchResultsPageProps) {
  const [searchParams, setSearchParams] = useSearchParams();
  const paths = useMemo(() => libraryPaths(libraryId), [libraryId]);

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

  const results = useMemo(
    () =>
      searchLibraryEntities(
        { books, seriesList, authorsList, narratorsList },
        query,
        { unmonitoredKeys }
      ),
    [authorsList, books, narratorsList, query, seriesList, unmonitoredKeys]
  );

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
    { key: 'upcoming', label: 'Upcoming', count: results.totalUpcomingBooks },
    { key: 'missing', label: 'Missing', count: results.totalMissingBooks },
    { key: 'series', label: 'Series', count: results.totalSeries },
    { key: 'authors', label: 'Authors', count: results.totalAuthors },
    { key: 'narrators', label: 'Narrators', count: results.totalNarrators },
  ];

  const showBooks = (activeTab === 'all' || activeTab === 'books') && results.books.length > 0;
  const showUpcoming =
    (activeTab === 'all' || activeTab === 'upcoming') && results.upcomingBooks.length > 0;
  const showMissing =
    (activeTab === 'all' || activeTab === 'missing') && results.missingBooks.length > 0;
  const showSeries = (activeTab === 'all' || activeTab === 'series') && results.series.length > 0;
  const showAuthors = (activeTab === 'all' || activeTab === 'authors') && results.authors.length > 0;
  const showNarrators =
    (activeTab === 'all' || activeTab === 'narrators') && results.narrators.length > 0;
  const hasCardResults = showBooks || showUpcoming || showMissing || showSeries;

  return (
    <section className="space-y-6 pb-8">
      <StickyToolbar
        left={
          <>
            <h1 className="text-lg font-bold text-stone-100">Search</h1>
            {query && (
              <span className="truncate text-xs font-medium text-stone-400">
                {results.totalCount}{' '}
                {results.totalCount === 1 ? 'result' : 'results'} for “{query}”
              </span>
            )}
          </>
        }
        controls={
          query ? (
            <>
              {hasCardResults && (
                <CardSizeStepper
                  value={cardSizePx}
                  canShrink={canShrink}
                  canGrow={canGrow}
                  onShrink={() => setCardSizePx((prev) => stepCardSize(prev, -1))}
                  onGrow={() => setCardSizePx((prev) => stepCardSize(prev, 1))}
                  itemLabel="result"
                />
              )}
              <div
                role="tablist"
                aria-label="Filter search results by type"
                className="flex flex-wrap items-center gap-1"
              >
              {tabs.map((tab) => {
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
                    className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-40 ${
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
            </>
          ) : null
        }
      />

      {!query ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-stone-800/80 bg-stone-900/40 px-6 py-16 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-500/10 text-amber-400 ring-1 ring-amber-500/20">
            <Search className="h-6 w-6" aria-hidden="true" />
          </div>
          <h2 className="mt-4 text-base font-semibold text-stone-100">Search your library</h2>
          <p className="mt-1 max-w-md text-sm text-stone-400">
            Use the search bar above to find books, missing and upcoming releases, series, authors,
            and narrators across this library.
          </p>
        </div>
      ) : results.totalCount === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-stone-800/80 bg-stone-900/40 px-6 py-16 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-stone-800/80 text-stone-400">
            <Search className="h-6 w-6" aria-hidden="true" />
          </div>
          <h2 className="mt-4 text-base font-semibold text-stone-100">
            No results for “{query}”
          </h2>
          <p className="mt-1 max-w-md text-sm text-stone-400">
            Try searching by title, author, narrator, series, genre, tag, or ASIN/ISBN.
          </p>
        </div>
      ) : (
        <div className="space-y-8">
          {/* Books */}
          {showBooks && (
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <BookOpen className="h-4 w-4 text-amber-400" aria-hidden="true" />
                <h2 className="text-sm font-semibold uppercase tracking-wider text-stone-300">
                  Books ({results.totalBooks})
                </h2>
              </div>
              <div
                style={gridStyle}
                className="grid grid-cols-2 gap-4 sm:grid-cols-[repeat(auto-fill,minmax(var(--search-card-size),1fr))]"
              >
                {results.books.map((book, index) => {
                  const isActiveBook = activeBookId === book.id;
                  return (
                    <BookCard
                      key={book.id}
                      book={book}
                      coverVersion={coverVersions[book.id] ?? 0}
                      isActiveBook={isActiveBook}
                      isPlaying={isActiveBook && isPlaying}
                      onQuickPlay={onQuickPlay}
                      compact={compactCards}
                      priority={index < 18}
                    />
                  );
                })}
              </div>
            </div>
          )}

          {/* Upcoming */}
          {showUpcoming && (
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <CalendarClock className="h-4 w-4 text-sky-400" aria-hidden="true" />
                <h2 className="text-sm font-semibold uppercase tracking-wider text-stone-300">
                  Upcoming ({results.totalUpcomingBooks})
                </h2>
              </div>
              <div
                style={gridStyle}
                className="grid grid-cols-2 gap-4 sm:grid-cols-[repeat(auto-fill,minmax(var(--search-card-size),1fr))]"
              >
                {results.upcomingBooks.map((entry) => {
                  const unmonitorKey = getMissingBookUnmonitorKey(entry.item, entry.seriesId);
                  return (
                    <MissingSeriesBookCard
                      key={entry.key}
                      item={entry.item}
                      seriesName={entry.seriesName ?? undefined}
                      seriesHref={entry.seriesId ? paths.seriesDetail(entry.seriesId) : undefined}
                      onToggleUnmonitor={() =>
                        void toggleUnmonitor(entry.item, {
                          seriesId: entry.seriesId,
                          seriesName: entry.seriesName,
                        })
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
              <div className="flex items-center gap-2">
                <BookDashed className="h-4 w-4 text-amber-400" aria-hidden="true" />
                <h2 className="text-sm font-semibold uppercase tracking-wider text-stone-300">
                  Missing ({results.totalMissingBooks})
                </h2>
              </div>
              <div
                style={gridStyle}
                className="grid grid-cols-2 gap-4 sm:grid-cols-[repeat(auto-fill,minmax(var(--search-card-size),1fr))]"
              >
                {results.missingBooks.map((entry) => {
                  const unmonitorKey = getMissingBookUnmonitorKey(entry.item, entry.seriesId);
                  return (
                    <MissingSeriesBookCard
                      key={entry.key}
                      item={entry.item}
                      seriesName={entry.seriesName ?? undefined}
                      seriesHref={entry.seriesId ? paths.seriesDetail(entry.seriesId) : undefined}
                      onToggleUnmonitor={() =>
                        void toggleUnmonitor(entry.item, {
                          seriesId: entry.seriesId,
                          seriesName: entry.seriesName,
                        })
                      }
                      togglingUnmonitor={togglingKey === unmonitorKey}
                    />
                  );
                })}
              </div>
            </div>
          )}

          {/* Series */}
          {showSeries && (
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <Layers className="h-4 w-4 text-amber-400" aria-hidden="true" />
                <h2 className="text-sm font-semibold uppercase tracking-wider text-stone-300">
                  Series ({results.totalSeries})
                </h2>
              </div>
              <div
                style={gridStyle}
                className="grid grid-cols-2 gap-4 sm:grid-cols-[repeat(auto-fill,minmax(var(--search-card-size),1fr))]"
              >
                {results.series.map((series, index) => (
                  <SeriesCard
                    key={series.id}
                    series={series}
                    libraryId={libraryId}
                    coverVersions={coverVersions}
                    compact={compactCards}
                    priority={
                      !showBooks
                        ? index < 18
                        : results.books.length <= 12 && index < 12
                    }
                  />
                ))}
              </div>
            </div>
          )}

          {/* Authors */}
          {showAuthors && (
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <UserRound className="h-4 w-4 text-amber-400" aria-hidden="true" />
                <h2 className="text-sm font-semibold uppercase tracking-wider text-stone-300">
                  Authors ({results.totalAuthors})
                </h2>
              </div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {results.authors.map((author) => (
                  <Link
                    key={author.id}
                    to={paths.authorDetail(author.id)}
                    className="flex items-center gap-3 rounded-2xl border border-stone-800/80 bg-stone-900/60 p-3 transition hover:border-amber-500/40 hover:bg-stone-900"
                  >
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-full border border-stone-800 bg-stone-950 text-stone-400">
                      {author.imageUrl ? (
                        <img
                          src={author.imageUrl}
                          alt=""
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
              <div className="flex items-center gap-2">
                <Mic className="h-4 w-4 text-amber-400" aria-hidden="true" />
                <h2 className="text-sm font-semibold uppercase tracking-wider text-stone-300">
                  Narrators ({results.totalNarrators})
                </h2>
              </div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {results.narrators.map((narrator) => (
                  <Link
                    key={narrator.id}
                    to={paths.narratorDetail(narrator.id)}
                    className="flex items-center gap-3 rounded-2xl border border-stone-800/80 bg-stone-900/60 p-3 transition hover:border-amber-500/40 hover:bg-stone-900"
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
        </div>
      )}
    </section>
  );
}
