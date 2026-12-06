import {
  BookCheck,
  BookOpen,
  Calendar,
  CalendarDays,
  ChevronDown,
  ChevronUp,
  Clock,
  Flame,
  HardDrive,
  Headphones,
  Library,
  Mic,
  Server,
  Sparkles,
  Tag,
  User,
  Users,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../lib/api';
import {
  formatDaysHoursMinutes,
  formatDuration,
  formatDurationLong,
  formatStorageSize,
} from '../../lib/format';
import type {
  LibraryCountItem,
  PersonalYearInReview,
  RankedStatItem,
  ServerYearInReview,
} from '../../types/api';
import { PageLoadingPlaceholder } from '../layout/PageLoadingBar';
import { BookCover } from '../library/BookCover';
import { MonthlyBarChart } from './charts/MonthlyBarChart';

export type ReviewYear = number | 'all';
export type ReviewMode = 'personal' | 'server';
type FinishedSort = 'recent' | 'longest' | 'title';

interface YearInReviewSectionProps {
  availableYears: number[];
  isAdmin: boolean;
  libraryId?: string;
  timeZone: string;
  selectedYear?: ReviewYear;
  onYearChange?: (year: ReviewYear) => void;
  mode?: ReviewMode;
  onModeChange?: (mode: ReviewMode) => void;
  refreshToken?: number;
}

const INITIAL_SHELF_LIMIT = 20;

function formatShortDate(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  return new Date(ts).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function RankedListeningCard({
  title,
  icon,
  items,
  linkBase,
  emptyLabel,
  accentClassName = 'bg-amber-500/80',
}: {
  title: string;
  icon: React.ReactNode;
  items: RankedStatItem[];
  linkBase?: '/authors' | '/narrators';
  emptyLabel: string;
  accentClassName?: string;
}) {
  const topItems = items.slice(0, 6);
  const maxSec = Math.max(...topItems.map((i) => i.listeningSec), 1);

  return (
    <section className="rounded-2xl border border-stone-800/80 bg-stone-900/50 p-4 sm:p-5">
      <div className="mb-3.5 flex items-center gap-2">
        {icon}
        <h3 className="text-sm font-bold text-stone-100">{title}</h3>
      </div>

      {topItems.length === 0 ? (
        <p className="py-6 text-center text-xs text-stone-500">{emptyLabel}</p>
      ) : (
        <ol className="space-y-3">
          {topItems.map((item, idx) => {
            const pct = Math.max(4, Math.round((item.listeningSec / maxSec) * 100));
            const labelEl =
              linkBase && item.id ? (
                <Link
                  to={`${linkBase}/${item.id}`}
                  className="truncate text-sm font-medium text-stone-200 transition hover:text-amber-300"
                >
                  {item.name}
                </Link>
              ) : (
                <span className="truncate text-sm font-medium text-stone-200">{item.name}</span>
              );

            return (
              <li key={`${item.id ?? item.name}-${idx}`} className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="w-4 shrink-0 text-right text-[11px] font-bold text-stone-500">
                      {idx + 1}
                    </span>
                    {labelEl}
                  </div>
                  <div className="shrink-0 text-right text-xs">
                    <span className="font-semibold text-stone-100">
                      {formatDuration(item.listeningSec)}
                    </span>
                    <span className="ml-1.5 text-[11px] text-stone-500">
                      {item.bookCount} {item.bookCount === 1 ? 'book' : 'books'}
                    </span>
                  </div>
                </div>
                <div className="ml-6 h-1.5 overflow-hidden rounded-full bg-stone-800/80">
                  <div
                    className={`h-full rounded-full ${accentClassName} transition-all duration-300`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

function RankedCatalogCard({
  title,
  icon,
  items,
  linkBase,
  emptyLabel,
  accentClassName = 'bg-amber-500/80',
}: {
  title: string;
  icon: React.ReactNode;
  items: LibraryCountItem[];
  linkBase?: '/authors';
  emptyLabel: string;
  accentClassName?: string;
}) {
  const maxCount = Math.max(...items.map((i) => i.bookCount), 1);

  return (
    <section className="rounded-2xl border border-stone-800/80 bg-stone-900/50 p-4 sm:p-5">
      <div className="mb-3.5 flex items-center gap-2">
        {icon}
        <h3 className="text-sm font-bold text-stone-100">{title}</h3>
      </div>

      {items.length === 0 ? (
        <p className="py-6 text-center text-xs text-stone-500">{emptyLabel}</p>
      ) : (
        <ol className="space-y-3">
          {items.map((item, idx) => {
            const pct = Math.max(4, Math.round((item.bookCount / maxCount) * 100));
            const labelEl =
              linkBase && item.id ? (
                <Link
                  to={`${linkBase}/${item.id}`}
                  className="truncate text-sm font-medium text-stone-200 transition hover:text-amber-300"
                >
                  {item.name}
                </Link>
              ) : (
                <span className="truncate text-sm font-medium text-stone-200">{item.name}</span>
              );

            return (
              <li key={`${item.id ?? item.name}-${idx}`} className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="w-4 shrink-0 text-right text-[11px] font-bold text-stone-500">
                      {idx + 1}
                    </span>
                    {labelEl}
                  </div>
                  <span className="shrink-0 text-xs font-semibold text-stone-200">
                    {item.bookCount.toLocaleString()} {item.bookCount === 1 ? 'book' : 'books'}
                  </span>
                </div>
                <div className="ml-6 h-1.5 overflow-hidden rounded-full bg-stone-800/80">
                  <div
                    className={`h-full rounded-full ${accentClassName} transition-all duration-300`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

export function YearInReviewSection({
  availableYears,
  isAdmin,
  libraryId,
  timeZone,
  selectedYear: controlledYear,
  onYearChange,
  mode: controlledMode,
  onModeChange,
  refreshToken = 0,
}: YearInReviewSectionProps) {
  const defaultYear: ReviewYear = availableYears[0] ?? new Date().getFullYear();
  const [internalYear, setInternalYear] = useState<ReviewYear>(defaultYear);
  const [internalMode, setInternalMode] = useState<ReviewMode>('personal');
  const [finishedSort, setFinishedSort] = useState<FinishedSort>('recent');
  const [showAllFinished, setShowAllFinished] = useState(false);

  const selectedYear = controlledYear ?? internalYear;
  const mode = !isAdmin ? 'personal' : (controlledMode ?? internalMode);

  const setSelectedYear = useCallback(
    (next: ReviewYear) => {
      if (onYearChange) onYearChange(next);
      else setInternalYear(next);
    },
    [onYearChange]
  );

  const setMode = useCallback(
    (next: ReviewMode) => {
      if (onModeChange) onModeChange(next);
      else setInternalMode(next);
    },
    [onModeChange]
  );

  const [personalData, setPersonalData] = useState<PersonalYearInReview | null>(null);
  const [serverData, setServerData] = useState<ServerYearInReview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (
      selectedYear !== 'all' &&
      availableYears.length > 0 &&
      !availableYears.includes(selectedYear)
    ) {
      setSelectedYear(availableYears[0]!);
    }
  }, [availableYears, selectedYear, setSelectedYear]);

  useEffect(() => {
    setShowAllFinished(false);
  }, [selectedYear, libraryId]);

  const loadReview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (mode === 'personal') {
        const res = await api.getPersonalYearInReview(selectedYear, {
          tz: timeZone,
          libraryId,
        });
        setPersonalData(res);
      } else if (isAdmin) {
        const res = await api.getServerYearInReview(selectedYear, {
          tz: timeZone,
          libraryId,
        });
        setServerData(res);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load Year in Review');
    } finally {
      setLoading(false);
    }
  }, [isAdmin, libraryId, mode, selectedYear, timeZone]);

  useEffect(() => {
    void loadReview();
  }, [loadReview, refreshToken]);

  const sortedFinishedBooks = useMemo(() => {
    if (!personalData) return [];
    const list = [...personalData.finishedBooks];
    if (finishedSort === 'longest') {
      list.sort((a, b) => b.durationSec - a.durationSec);
    } else if (finishedSort === 'title') {
      list.sort((a, b) => a.title.localeCompare(b.title));
    } else {
      list.sort((a, b) => Date.parse(b.finishedAt) - Date.parse(a.finishedAt));
    }
    return list;
  }, [personalData, finishedSort]);

  const visibleFinishedBooks = showAllFinished
    ? sortedFinishedBooks
    : sortedFinishedBooks.slice(0, INITIAL_SHELF_LIMIT);

  const totalFinishedDurationSec = useMemo(() => {
    if (!personalData) return 0;
    return personalData.finishedBooks.reduce((sum, b) => sum + Math.max(0, b.durationSec), 0);
  }, [personalData]);

  const periodHeading =
    selectedYear === 'all' ? 'All-Time Review' : `${selectedYear} in Review`;
  const periodShort = selectedYear === 'all' ? 'all time' : String(selectedYear);

  return (
    <div className="space-y-5">
      {/* Compact Controls Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-stone-800/80 bg-stone-900/50 px-4 py-3.5 sm:px-5">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-amber-400" />
            <h2 className="text-base font-bold text-stone-100">{periodHeading}</h2>
          </div>

          <select
            id="stats-year-select"
            name="year"
            value={String(selectedYear)}
            onChange={(e) => {
              const val = e.target.value;
              setSelectedYear(val === 'all' ? 'all' : Number(val));
            }}
            aria-label="Select Year in Review period"
            className="rounded-xl border border-stone-800 bg-stone-950 px-3 py-1.5 text-xs font-medium text-stone-200 focus:border-amber-500 focus:outline-none"
          >
            <option value="all">All Time</option>
            {availableYears.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
        </div>

        {isAdmin && (
          <div
            role="group"
            aria-label="Year in Review scope"
            className="inline-flex rounded-xl border border-stone-800 bg-stone-950 p-0.5 text-xs"
          >
            <button
              type="button"
              onClick={() => setMode('personal')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 font-semibold transition ${
                mode === 'personal'
                  ? 'bg-amber-500 text-stone-950'
                  : 'text-stone-400 hover:text-stone-100'
              }`}
            >
              <User className="h-3.5 w-3.5" />
              Personal
            </button>
            <button
              type="button"
              onClick={() => setMode('server')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 font-semibold transition ${
                mode === 'server'
                  ? 'bg-amber-500 text-stone-950'
                  : 'text-stone-400 hover:text-stone-100'
              }`}
            >
              <Server className="h-3.5 w-3.5" />
              Server
            </button>
          </div>
        )}
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-950/40 px-4 py-3 text-sm text-rose-200">
          {error}
        </div>
      )}

      {loading &&
      ((mode === 'personal' && !personalData) || (mode === 'server' && !serverData)) ? (
        <PageLoadingPlaceholder active={true} minHeightClass="min-h-[24rem]" />
      ) : mode === 'personal' && personalData ? (
        <>
          {/* Row 1: Annual KPI Summary */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="rounded-2xl border border-stone-800/80 bg-stone-900/50 p-4">
              <div className="flex items-center justify-between gap-2 text-xs font-medium text-stone-400">
                <span>Time Listened</span>
                <Clock className="h-4 w-4 text-amber-400" />
              </div>
              <p className="mt-2 truncate text-2xl font-extrabold tracking-tight text-stone-50">
                {formatDaysHoursMinutes(personalData.timeListeningSec)}
              </p>
              <p className="mt-1 truncate text-xs text-stone-400">
                {personalData.finishedCreditSec >= 60
                  ? `${formatDuration(personalData.trackedListeningSec)} tracked + ${formatDuration(personalData.finishedCreditSec)} credited`
                  : personalData.daysListened > 0
                    ? `${formatDuration(personalData.timeListeningSec / personalData.daysListened)} avg / active day`
                    : `In ${periodShort}`}
              </p>
            </div>

            <div className="rounded-2xl border border-stone-800/80 bg-stone-900/50 p-4">
              <div className="flex items-center justify-between gap-2 text-xs font-medium text-stone-400">
                <span>Books Finished</span>
                <BookCheck className="h-4 w-4 text-emerald-400" />
              </div>
              <p className="mt-2 text-2xl font-extrabold tracking-tight text-stone-50">
                {personalData.booksFinished.toLocaleString()}
              </p>
              <p className="mt-1 truncate text-xs text-stone-400">
                {totalFinishedDurationSec > 0
                  ? `${formatDaysHoursMinutes(totalFinishedDurationSec)} total length`
                  : `${personalData.booksListenedCount.toLocaleString()} books listened to`}
              </p>
            </div>

            <div className="rounded-2xl border border-stone-800/80 bg-stone-900/50 p-4">
              <div className="flex items-center justify-between gap-2 text-xs font-medium text-stone-400">
                <span>Active Days</span>
                <Flame className="h-4 w-4 text-orange-400" />
              </div>
              <p className="mt-2 text-2xl font-extrabold tracking-tight text-stone-50">
                {personalData.daysListened.toLocaleString()}
              </p>
              <p className="mt-1 truncate text-xs text-stone-400">
                Longest streak: {personalData.longestStreakDays}{' '}
                {personalData.longestStreakDays === 1 ? 'day' : 'days'}
              </p>
            </div>

            <div className="rounded-2xl border border-stone-800/80 bg-stone-900/50 p-4">
              <div className="flex items-center justify-between gap-2 text-xs font-medium text-stone-400">
                <span>Sessions</span>
                <Headphones className="h-4 w-4 text-sky-400" />
              </div>
              <p className="mt-2 text-2xl font-extrabold tracking-tight text-stone-50">
                {personalData.sessionsCount.toLocaleString()}
              </p>
              <p className="mt-1 truncate text-xs text-stone-400">
                {personalData.booksListenedCount.toLocaleString()}{' '}
                {personalData.booksListenedCount === 1 ? 'book' : 'books'} listened to
              </p>
            </div>
          </div>

          {/* Row 2: Year Highlights Strip */}
          <section className="rounded-2xl border border-stone-800/80 bg-stone-900/50 p-4 sm:p-5">
            <div className="mb-3.5 flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-amber-400" />
              <h3 className="text-sm font-bold text-stone-100">Highlights</h3>
            </div>

            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <div className="min-w-0 rounded-xl border border-stone-800/70 bg-stone-950/50 p-3.5">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-stone-400">
                  Top Author
                </p>
                {personalData.topAuthor?.id ? (
                  <Link
                    to={`/authors/${personalData.topAuthor.id}`}
                    className="mt-1 block truncate text-sm font-bold text-stone-100 transition hover:text-amber-300"
                  >
                    {personalData.topAuthor.name}
                  </Link>
                ) : (
                  <p className="mt-1 truncate text-sm font-bold text-stone-100">
                    {personalData.topAuthor?.name ?? '—'}
                  </p>
                )}
                <p className="mt-0.5 text-xs text-stone-400">
                  {personalData.topAuthor
                    ? formatDurationLong(personalData.topAuthor.listeningSec)
                    : 'No data'}
                </p>
              </div>

              <div className="min-w-0 rounded-xl border border-stone-800/70 bg-stone-950/50 p-3.5">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-stone-400">
                  Top Narrator
                </p>
                {personalData.topNarrator?.id ? (
                  <Link
                    to={`/narrators/${personalData.topNarrator.id}`}
                    className="mt-1 block truncate text-sm font-bold text-stone-100 transition hover:text-amber-300"
                  >
                    {personalData.topNarrator.name}
                  </Link>
                ) : (
                  <p className="mt-1 truncate text-sm font-bold text-stone-100">
                    {personalData.topNarrator?.name ?? '—'}
                  </p>
                )}
                <p className="mt-0.5 text-xs text-stone-400">
                  {personalData.topNarrator
                    ? formatDurationLong(personalData.topNarrator.listeningSec)
                    : 'No data'}
                </p>
              </div>

              <div className="min-w-0 rounded-xl border border-stone-800/70 bg-stone-950/50 p-3.5">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-stone-400">
                  Top Genre
                </p>
                <p className="mt-1 truncate text-sm font-bold text-stone-100">
                  {personalData.topGenre?.name ?? '—'}
                </p>
                <p className="mt-0.5 text-xs text-stone-400">
                  {personalData.topGenre
                    ? formatDurationLong(personalData.topGenre.listeningSec)
                    : 'No data'}
                </p>
              </div>

              <div className="min-w-0 rounded-xl border border-stone-800/70 bg-stone-950/50 p-3.5">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-stone-400">
                  Peak Month
                </p>
                <p className="mt-1 truncate text-sm font-bold text-stone-100">
                  {personalData.topMonth?.monthName ?? '—'}
                </p>
                <p className="mt-0.5 text-xs text-stone-400">
                  {personalData.topMonth
                    ? formatDurationLong(personalData.topMonth.listeningSec)
                    : 'No data'}
                </p>
              </div>
            </div>
          </section>

          {/* Row 3: Monthly Listening Chart */}
          <section className="rounded-2xl border border-stone-800/80 bg-stone-900/50 p-4 sm:p-5">
            <div className="mb-3 flex items-center gap-2">
              <CalendarDays className="h-4 w-4 text-amber-400" />
              <h3 className="text-sm font-bold text-stone-100">
                Monthly Listening ({selectedYear === 'all' ? 'All Time' : selectedYear})
              </h3>
            </div>
            <MonthlyBarChart
              months={personalData.monthlyBreakdown}
              periodLabel={periodShort}
            />
          </section>

          {/* Row 4: Top Rankings */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <RankedListeningCard
              title="Top Authors"
              icon={<User className="h-4 w-4 text-amber-400" />}
              items={personalData.topAuthors}
              linkBase="/authors"
              emptyLabel={`No author listening recorded in ${periodShort}`}
              accentClassName="bg-amber-500/80"
            />
            <RankedListeningCard
              title="Top Narrators"
              icon={<Mic className="h-4 w-4 text-sky-400" />}
              items={personalData.topNarrators}
              linkBase="/narrators"
              emptyLabel={`No narrator listening recorded in ${periodShort}`}
              accentClassName="bg-sky-400/80"
            />
            <RankedListeningCard
              title="Top Genres"
              icon={<Tag className="h-4 w-4 text-emerald-400" />}
              items={personalData.topGenres}
              emptyLabel={`No genre listening recorded in ${periodShort}`}
              accentClassName="bg-emerald-400/80"
            />
          </div>

          {/* Row 5: Finished Books Shelf */}
          <section className="rounded-2xl border border-stone-800/80 bg-stone-900/50 p-4 sm:p-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <BookOpen className="h-4 w-4 text-emerald-400" />
                <h3 className="text-sm font-bold text-stone-100">
                  Finished Books{' '}
                  <span className="font-normal text-stone-400">
                    ({personalData.finishedBooks.length.toLocaleString()})
                  </span>
                </h3>
              </div>

              {personalData.finishedBooks.length > 1 && (
                <select
                  id="stats-yir-finished-sort"
                  name="finishedSort"
                  value={finishedSort}
                  onChange={(e) => setFinishedSort(e.target.value as FinishedSort)}
                  aria-label="Sort finished books"
                  className="rounded-lg border border-stone-800 bg-stone-950 px-2.5 py-1 text-xs font-medium text-stone-200 focus:border-amber-500 focus:outline-none"
                >
                  <option value="recent">Recently Finished</option>
                  <option value="longest">Longest First</option>
                  <option value="title">Title (A–Z)</option>
                </select>
              )}
            </div>

            {sortedFinishedBooks.length === 0 ? (
              <p className="py-8 text-center text-sm text-stone-500">
                No books marked finished in {periodShort} yet.
              </p>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                  {visibleFinishedBooks.map((book) => (
                    <Link
                      key={book.id}
                      to={`/books/${book.id}`}
                      className="group flex flex-col overflow-hidden rounded-xl border border-stone-800/80 bg-stone-950/60 transition hover:border-amber-500/40 hover:bg-stone-900/80"
                    >
                      <div className="aspect-square w-full overflow-hidden bg-stone-900">
                        <BookCover
                          title={book.title}
                          author={book.author}
                          coverUrl={book.coverUrl}
                        />
                      </div>
                      <div className="flex flex-1 flex-col justify-between gap-1 p-2.5">
                        <div className="min-w-0">
                          <p className="line-clamp-2 text-xs font-semibold leading-snug text-stone-100 group-hover:text-amber-300">
                            {book.title}
                          </p>
                          {book.author && (
                            <p className="mt-0.5 truncate text-[11px] text-stone-400">
                              {book.author}
                            </p>
                          )}
                        </div>
                        <div className="mt-1 flex items-center justify-between gap-1 border-t border-stone-800/70 pt-1.5 text-[10px] text-stone-500">
                          <span className="truncate">{formatShortDate(book.finishedAt)}</span>
                          {book.durationSec > 0 && (
                            <span className="shrink-0 font-medium text-stone-400">
                              {formatDuration(book.durationSec)}
                            </span>
                          )}
                        </div>
                      </div>
                    </Link>
                  ))}
                </div>

                {sortedFinishedBooks.length > INITIAL_SHELF_LIMIT && (
                  <div className="mt-4 flex justify-center">
                    <button
                      type="button"
                      onClick={() => setShowAllFinished((prev) => !prev)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-stone-800 bg-stone-950 px-4 py-2 text-xs font-semibold text-stone-200 transition hover:border-amber-500/40 hover:bg-stone-900"
                    >
                      {showAllFinished ? (
                        <>
                          <ChevronUp className="h-3.5 w-3.5" />
                          Show fewer
                        </>
                      ) : (
                        <>
                          <ChevronDown className="h-3.5 w-3.5" />
                          Show all {sortedFinishedBooks.length.toLocaleString()} finished books
                        </>
                      )}
                    </button>
                  </div>
                )}
              </>
            )}
          </section>
        </>
      ) : mode === 'server' && isAdmin && serverData ? (
        <>
          {/* Row 1: Server KPI Summary */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="rounded-2xl border border-stone-800/80 bg-stone-900/50 p-4">
              <div className="flex items-center justify-between gap-2 text-xs font-medium text-stone-400">
                <span>Books Added</span>
                <Library className="h-4 w-4 text-amber-400" />
              </div>
              <p className="mt-2 text-2xl font-extrabold tracking-tight text-stone-50">
                +{serverData.booksAdded.toLocaleString()}
              </p>
              <p className="mt-1 truncate text-xs text-stone-400">
                {serverData.totalBooksCount.toLocaleString()} total •{' '}
                +{serverData.authorsAdded.toLocaleString()} authors
              </p>
            </div>

            <div className="rounded-2xl border border-stone-800/80 bg-stone-900/50 p-4">
              <div className="flex items-center justify-between gap-2 text-xs font-medium text-stone-400">
                <span>Collection Duration</span>
                <Clock className="h-4 w-4 text-emerald-400" />
              </div>
              <p className="mt-2 truncate text-2xl font-extrabold tracking-tight text-stone-50">
                {formatDaysHoursMinutes(serverData.totalDurationSec)}
              </p>
              <p className="mt-1 truncate text-xs text-stone-400">
                +{formatDaysHoursMinutes(serverData.addedDurationSec)} in {periodShort}
              </p>
            </div>

            <div className="rounded-2xl border border-stone-800/80 bg-stone-900/50 p-4">
              <div className="flex items-center justify-between gap-2 text-xs font-medium text-stone-400">
                <span>Storage Size</span>
                <HardDrive className="h-4 w-4 text-sky-400" />
              </div>
              <p className="mt-2 truncate text-2xl font-extrabold tracking-tight text-stone-50">
                {formatStorageSize(serverData.totalSizeBytes)}
              </p>
              <p className="mt-1 truncate text-xs text-stone-400">
                +{formatStorageSize(serverData.addedSizeBytes)} in {periodShort}
              </p>
            </div>

            <div className="rounded-2xl border border-stone-800/80 bg-stone-900/50 p-4">
              <div className="flex items-center justify-between gap-2 text-xs font-medium text-stone-400">
                <span>Server Listening</span>
                <Users className="h-4 w-4 text-violet-400" />
              </div>
              <p className="mt-2 truncate text-2xl font-extrabold tracking-tight text-stone-50">
                {formatDaysHoursMinutes(serverData.totalListeningSec)}
              </p>
              <p className="mt-1 truncate text-xs text-stone-400">
                {serverData.activeUsersCount.toLocaleString()}{' '}
                {serverData.activeUsersCount === 1 ? 'listener' : 'listeners'} •{' '}
                {serverData.sessionsCount.toLocaleString()} sessions
              </p>
            </div>
          </div>

          {/* Row 2: Server Catalog Rankings */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <RankedCatalogCard
              title="Most Collected Authors"
              icon={<User className="h-4 w-4 text-amber-400" />}
              items={serverData.topAuthors}
              linkBase="/authors"
              emptyLabel="No authors indexed for this period"
              accentClassName="bg-amber-500/80"
            />
            <RankedCatalogCard
              title="Top Catalog Genres"
              icon={<Tag className="h-4 w-4 text-emerald-400" />}
              items={serverData.topGenres}
              emptyLabel="No genres indexed for this period"
              accentClassName="bg-emerald-400/80"
            />
          </div>

          {/* Row 3: Additions Grid */}
          <section className="rounded-2xl border border-stone-800/80 bg-stone-900/50 p-4 sm:p-5">
            <div className="mb-4 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Calendar className="h-4 w-4 text-amber-400" />
                <h3 className="text-sm font-bold text-stone-100">
                  Library Additions{' '}
                  <span className="font-normal text-stone-400">
                    ({serverData.booksAdded.toLocaleString()} added in {periodShort})
                  </span>
                </h3>
              </div>
            </div>

            {serverData.sampleAdditions.length === 0 ? (
              <p className="py-8 text-center text-sm text-stone-500">
                No books were added in {periodShort}.
              </p>
            ) : (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                {serverData.sampleAdditions.map((book) => (
                  <Link
                    key={book.id}
                    to={`/books/${book.id}`}
                    className="group flex flex-col overflow-hidden rounded-xl border border-stone-800/80 bg-stone-950/60 transition hover:border-amber-500/40 hover:bg-stone-900/80"
                  >
                    <div className="aspect-square w-full overflow-hidden bg-stone-900">
                      <BookCover
                        title={book.title}
                        author={book.author}
                        coverUrl={book.coverUrl}
                      />
                    </div>
                    <div className="flex flex-1 flex-col justify-between gap-1 p-2.5">
                      <div className="min-w-0">
                        <p className="line-clamp-2 text-xs font-semibold leading-snug text-stone-100 group-hover:text-amber-300">
                          {book.title}
                        </p>
                        {book.author && (
                          <p className="mt-0.5 truncate text-[11px] text-stone-400">
                            {book.author}
                          </p>
                        )}
                      </div>
                      <div className="mt-1 flex items-center justify-between gap-1 border-t border-stone-800/70 pt-1.5 text-[10px] text-stone-500">
                        <span className="truncate">{formatShortDate(book.createdAt)}</span>
                        {book.durationSec > 0 && (
                          <span className="shrink-0 font-medium text-stone-400">
                            {formatDuration(book.durationSec)}
                          </span>
                        )}
                      </div>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </section>
        </>
      ) : null}
    </div>
  );
}
