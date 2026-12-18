import {
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  Clock,
  Pause,
  Play,
  Shuffle,
} from 'lucide-react';
import type { MouseEvent } from 'react';
import { Link } from 'react-router-dom';
import { usePageAmbientState } from '../../context/PageAmbientContext';
import { prefetchBookDetail } from '../../lib/book-prefetch';
import { formatDuration, formatRelativeTime } from '../../lib/format';
import { LibraryIcon } from '../../lib/library-icons';
import type { libraryPaths } from '../../lib/library-routes';
import { getBookProgressMetrics } from '../../lib/progress';
import { getBookLastPlayedKey } from '../../lib/sort';
import { useLongPress } from '../../lib/useLongPress';
import type { BookSummary, LibrarySummary } from '../../types/api';
import { getBookSeriesSequence, SeriesSequenceBadge } from '../library/BookCard';
import { BookCover } from '../library/BookCover';

export interface HomeHeroSectionProps {
  activeLibrary: LibrarySummary;
  heroBook: BookSummary | null;
  booksCount: number;
  unreadCount: number;
  finishedCount: number;
  totalLibraryDurationSec: number;
  coverVersion: number;
  activeBookId: string | null;
  isPlaying: boolean;
  paths: ReturnType<typeof libraryPaths>;
  selectionMode: boolean;
  isSelected: boolean;
  onToggleSelectHero: (book: BookSummary, shiftKey: boolean) => void;
  onQuickPlay: (book: BookSummary) => void;
  onSurpriseMe: () => void;
}

export function HomeHeroSection({
  activeLibrary,
  heroBook,
  booksCount,
  unreadCount,
  finishedCount,
  totalLibraryDurationSec,
  coverVersion,
  activeBookId,
  isPlaying,
  paths,
  selectionMode,
  isSelected,
  onToggleSelectHero,
  onQuickPlay,
  onSurpriseMe,
}: HomeHeroSectionProps) {
  const { active: pageAmbientActive } = usePageAmbientState();

  const heroCanSelect = Boolean(heroBook);
  const heroSelectionLocked = selectionMode && heroCanSelect;

  const heroLongPressHandlers = useLongPress({
    enabled: heroCanSelect && !selectionMode,
    onLongPress: () => {
      if (heroCanSelect && heroBook) {
        onToggleSelectHero(heroBook, false);
      }
    },
  });

  const heroMetrics = heroBook ? getBookProgressMetrics(heroBook) : null;

  if (!heroBook || !heroMetrics) {
    /* Ready to Listen Library Spotlight when nothing is in progress */
    return (
      <section className="theme-card-elevation relative flex flex-col justify-between gap-4 overflow-hidden rounded-2xl border border-stone-800/80 bg-gradient-to-br from-stone-900/90 via-stone-900/60 to-amber-950/20 p-4 sm:gap-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/30">
              <LibraryIcon name={activeLibrary.icon} className="h-6 w-6" />
            </div>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-amber-400/90">
                Ready for your next listen
              </p>
              <h2 className="mt-0.5 text-2xl font-bold tracking-tight text-stone-50">
                {activeLibrary.name}
              </h2>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs text-stone-400">
            <span className="rounded-lg bg-stone-950/70 px-2.5 py-1 ring-1 ring-stone-800">
              <strong className="font-semibold text-stone-200">{booksCount}</strong>{' '}
              {booksCount === 1 ? 'book' : 'books'}
            </span>
            {totalLibraryDurationSec > 0 && (
              <span className="rounded-lg bg-stone-950/70 px-2.5 py-1 ring-1 ring-stone-800">
                <strong className="font-semibold text-stone-200">
                  {formatDuration(totalLibraryDurationSec)}
                </strong>{' '}
                total
              </span>
            )}
            {finishedCount > 0 && (
              <span className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 theme-accent-2-pill">
                <CheckCircle2 className="h-3.5 w-3.5" />
                {finishedCount} finished
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={onSurpriseMe}
            className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-5 py-2.5 text-sm font-semibold text-stone-950 shadow-lg shadow-amber-500/15 transition hover:bg-amber-400 active:scale-[0.98]"
          >
            <Shuffle className="h-4 w-4" />
            {unreadCount > 0 ? 'Surprise Me (Random Unread)' : 'Pick a Random Book'}
          </button>
          <Link
            to={paths.books}
            className="inline-flex items-center gap-1.5 rounded-xl border border-stone-700/80 bg-stone-900/80 px-4 py-2.5 text-sm font-medium text-stone-200 transition hover:border-stone-600 hover:bg-stone-800"
          >
            Browse Full Library
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      </section>
    );
  }

  const heroIsActive = activeBookId === heroBook.id;
  const heroIsPlaying = heroIsActive && isPlaying;
  const heroSequence = getBookSeriesSequence(heroBook);
  const heroPrimarySeries = heroBook.seriesList[0] ?? null;
  const heroPrimaryAuthor = heroBook.authors[0] ?? null;
  const heroLastPlayed = getBookLastPlayedKey(heroBook);

  const handleHeroLinkClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (heroCanSelect && (selectionMode || e.shiftKey)) {
      e.preventDefault();
      e.stopPropagation();
      onToggleSelectHero(heroBook, e.shiftKey);
    }
  };

  const handleHeroSectionClick = (e: MouseEvent<HTMLElement>) => {
    if (heroCanSelect && selectionMode) {
      onToggleSelectHero(heroBook, e.shiftKey);
    }
  };

  return (
    <section
      onClick={handleHeroSectionClick}
      {...heroLongPressHandlers}
      className={`group/hero relative isolate overflow-hidden rounded-2xl border transition ${
        pageAmbientActive
          ? 'ambient-glass-hero theme-card-elevation bg-stone-900/60'
          : 'theme-card-elevation bg-stone-900/60'
      } ${
        isSelected
          ? 'cursor-pointer select-none border-amber-400/80 ring-1 ring-amber-400/40'
          : heroSelectionLocked
            ? 'cursor-pointer select-none border-stone-800/80 hover:border-amber-500/45'
            : 'border-stone-800/80'
      }`}
    >
      {isSelected && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-0 bg-amber-500/[0.06]"
        />
      )}

      <div className="relative z-10 grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3.5 gap-y-3.5 p-4 sm:grid-rows-[auto_auto_auto] sm:gap-x-6 sm:gap-y-3.5 sm:p-6">
        {/* Cover */}
        <div
          className={`group/cover theme-cover-shadow relative isolate h-24 w-24 shrink-0 overflow-hidden rounded-xl bg-stone-950 transition [-webkit-touch-callout:none] select-none sm:row-span-3 sm:h-44 sm:w-44 sm:self-center ${
            isSelected
              ? 'ring-2 ring-amber-400'
              : 'ring-1 ring-stone-700/60 hover:ring-amber-400/50'
          }`}
        >
          <Link
            to={`/books/${heroBook.id}`}
            state={{ bookSummary: heroBook }}
            onPointerDown={() => {
              if (!heroSelectionLocked) prefetchBookDetail(heroBook.id);
            }}
            onFocus={() => {
              if (!heroSelectionLocked) prefetchBookDetail(heroBook.id);
            }}
            onClick={handleHeroLinkClick}
            className="block h-full w-full"
          >
            <BookCover
              title={heroBook.title}
              author={heroBook.author}
              coverUrl={heroBook.coverUrl}
              coverVersion={coverVersion}
              priority
            />
          </Link>

          <div
            className={`pointer-events-none absolute inset-0 transition-opacity duration-200 ${
              isSelected
                ? 'bg-amber-950/25 opacity-100'
                : 'bg-stone-950/35 opacity-0 group-hover/cover:opacity-100'
            }`}
          />

          {heroCanSelect && (
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onToggleSelectHero(heroBook, e.shiftKey);
              }}
              aria-label={isSelected ? `Deselect ${heroBook.title}` : `Select ${heroBook.title}`}
              aria-pressed={isSelected}
              title={
                isSelected ? 'Deselect (Shift+Click for range)' : 'Select (Shift+Click for range)'
              }
              className={`absolute left-2 top-2 z-20 flex h-6 w-6 items-center justify-center rounded-full border transition ${
                isSelected
                  ? 'border-amber-300 bg-amber-400 text-stone-950 opacity-100 shadow-md shadow-black/60'
                  : selectionMode
                    ? 'border-stone-300/80 bg-stone-950/75 text-transparent opacity-100 hover:border-amber-400 hover:bg-stone-900/90'
                    : 'border-stone-300/80 bg-stone-950/75 text-transparent opacity-0 hover:border-amber-400 hover:bg-stone-900/90 focus-visible:opacity-100 group-hover/hero:opacity-100 [@media(hover:none)]:pointer-events-none'
              }`}
            >
              <Check className="h-3.5 w-3.5 stroke-[3]" />
            </button>
          )}

          <SeriesSequenceBadge sequence={heroSequence} />
        </div>

        {/* Header details (beside cover on mobile & desktop) */}
        <div className="min-w-0 space-y-1.5 self-center sm:col-start-2">
          {heroLastPlayed && (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
              <span className="text-stone-400">
                Last played {formatRelativeTime(heroLastPlayed)}
              </span>
            </div>
          )}

          <Link
            to={`/books/${heroBook.id}`}
            state={{ bookSummary: heroBook }}
            onPointerDown={() => {
              if (!heroSelectionLocked) prefetchBookDetail(heroBook.id);
            }}
            onFocus={() => {
              if (!heroSelectionLocked) prefetchBookDetail(heroBook.id);
            }}
            onClick={handleHeroLinkClick}
            className="block"
          >
            <h2 className="line-clamp-2 text-lg font-bold leading-snug tracking-tight text-stone-50 transition hover:text-amber-300 sm:text-2xl">
              {heroBook.title}
            </h2>
          </Link>

          <div className="flex flex-col items-start gap-1.5 text-sm leading-snug text-stone-300 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-2 sm:gap-y-1.5">
            {heroPrimaryAuthor ? (
              <Link
                to={paths.authorDetail(heroPrimaryAuthor.id)}
                onClick={handleHeroLinkClick}
                tabIndex={heroSelectionLocked ? -1 : undefined}
                aria-disabled={heroSelectionLocked || undefined}
                className={`max-w-full truncate transition ${
                  heroSelectionLocked ? 'pointer-events-none opacity-60' : 'hover:text-amber-300'
                }`}
              >
                {heroBook.author ?? heroPrimaryAuthor.name}
              </Link>
            ) : heroBook.author ? (
              <span className="max-w-full truncate">{heroBook.author}</span>
            ) : null}

            {heroPrimarySeries && (
              <>
                {heroBook.author && <span className="hidden text-stone-600 sm:inline">•</span>}
                <Link
                  to={paths.seriesDetail(heroPrimarySeries.id)}
                  onClick={handleHeroLinkClick}
                  tabIndex={heroSelectionLocked ? -1 : undefined}
                  aria-disabled={heroSelectionLocked || undefined}
                  className={`inline-flex max-w-full items-center gap-1 truncate rounded-md bg-stone-800/80 px-2 py-0.5 text-xs font-medium text-stone-300 ring-1 ring-stone-700/70 transition ${
                    heroSelectionLocked
                      ? 'pointer-events-none opacity-60'
                      : 'hover:border-amber-500/40 hover:text-amber-300'
                  }`}
                >
                  <span className="truncate">{heroPrimarySeries.name}</span>
                  {heroPrimarySeries.sequence && (
                    <span className="shrink-0 text-amber-400/90">
                      #{heroPrimarySeries.sequence.replace(/^#/, '')}
                    </span>
                  )}
                </Link>
              </>
            )}
          </div>
        </div>

        {/* Progress bar + remaining time */}
        <div className="col-span-2 space-y-1.5 sm:col-span-1 sm:col-start-2">
          <div className="h-2 w-full overflow-hidden rounded-full bg-stone-800/90">
            <div
              className="h-full rounded-full bg-gradient-to-r from-amber-500 to-amber-300 transition-all duration-300"
              style={{ width: `${heroMetrics.pct}%` }}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="tabular-nums text-stone-400">
              {heroMetrics.pct}% complete
              {heroMetrics.durationSec > 0 && (
                <>
                  {' '}
                  · {formatDuration(heroMetrics.posSec)} / {formatDuration(heroMetrics.durationSec)}
                </>
              )}
            </span>
            {heroMetrics.remainingSec > 0 && (
              <span className="inline-flex items-center gap-1 font-semibold tabular-nums text-amber-300">
                <Clock className="h-3.5 w-3.5" />
                {formatDuration(heroMetrics.remainingSec)} left
              </span>
            )}
          </div>
        </div>

        {/* Primary CTA row */}
        <div className="col-span-2 flex flex-wrap items-center gap-2.5 pt-0.5 sm:col-span-1 sm:col-start-2">
          <button
            type="button"
            disabled={heroSelectionLocked}
            onClick={() => onQuickPlay(heroBook)}
            className={`inline-flex items-center gap-2 rounded-xl bg-amber-500 px-5 py-2.5 text-sm font-semibold text-stone-950 shadow-lg shadow-amber-500/15 transition ${
              heroSelectionLocked
                ? 'pointer-events-none opacity-45'
                : 'hover:bg-amber-400 active:scale-[0.98]'
            }`}
          >
            {heroIsPlaying ? (
              <>
                <Pause className="h-4 w-4 fill-current" />
                Pause
              </>
            ) : (
              <>
                <Play className="h-4 w-4 fill-current" />
                Resume
              </>
            )}
          </button>

          <Link
            to={`/books/${heroBook.id}`}
            state={{ bookSummary: heroBook }}
            onPointerDown={() => {
              if (!heroSelectionLocked) prefetchBookDetail(heroBook.id);
            }}
            onFocus={() => {
              if (!heroSelectionLocked) prefetchBookDetail(heroBook.id);
            }}
            onClick={handleHeroLinkClick}
            tabIndex={heroSelectionLocked ? -1 : undefined}
            aria-disabled={heroSelectionLocked || undefined}
            title="Details"
            aria-label="Details"
            className={`inline-flex h-[42px] w-[42px] items-center justify-center gap-1.5 rounded-xl border border-stone-700/80 bg-stone-900/80 text-sm font-medium text-stone-200 transition sm:w-auto sm:px-4 ${
              heroSelectionLocked
                ? 'pointer-events-none opacity-45'
                : 'hover:border-stone-600 hover:bg-stone-800 hover:text-stone-50'
            }`}
          >
            <BookOpen className="h-4 w-4 text-stone-400" />
            <span className="hidden sm:inline">Details</span>
          </Link>

          {unreadCount > 0 && (
            <button
              type="button"
              disabled={heroSelectionLocked}
              onClick={onSurpriseMe}
              title="Open a random unread audiobook"
              className={`ml-auto inline-flex items-center gap-1.5 rounded-xl border border-stone-800 bg-stone-950/70 px-3 py-2 text-xs font-medium text-stone-300 transition ${
                heroSelectionLocked
                  ? 'pointer-events-none opacity-45'
                  : 'hover:border-amber-500/40 hover:text-amber-300'
              }`}
            >
              <Shuffle className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Surprise Me</span>
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
