import { ArrowRight, BookOpen, Check, Clock, Headphones, Pause, Play, Shuffle } from 'lucide-react';
import type { MouseEvent } from 'react';
import { Link } from 'react-router-dom';
import { prefetchBookDetail } from '../../lib/book-prefetch';
import { formatDuration, formatRelativeTime } from '../../lib/format';
import { LibraryIcon } from '../../lib/library-icons';
import type { libraryPaths } from '../../lib/library-routes';
import {
  getBookAudioProgressPct,
  getBookProgressMetrics,
  getBookReadingProgressPct,
} from '../../lib/progress';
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
      <section className="group flex flex-col justify-between gap-4 rounded-2xl border border-stone-800/80 bg-stone-900 p-5 transition hover:border-amber-500/40">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <LibraryIcon name={activeLibrary.icon} className="h-4 w-4 shrink-0 text-amber-400" />
            <h2 className="truncate text-xs font-semibold uppercase tracking-wider text-stone-300">
              Ready to Listen
            </h2>
          </div>
          <Link
            to={paths.books}
            className="group/link inline-flex shrink-0 items-center gap-1 text-xs font-medium text-stone-400 transition hover:text-amber-300"
          >
            Library
            <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover/link:translate-x-0.5" />
          </Link>
        </div>

        <div className="space-y-3">
          <p className="text-xl font-bold tracking-tight text-stone-50 sm:text-2xl">
            {activeLibrary.name}
          </p>

          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-xl border border-stone-800/80 bg-stone-950/60 px-2.5 py-2">
              <p className="text-[10px] font-medium uppercase tracking-wide text-stone-400">
                Books
              </p>
              <p className="mt-0.5 truncate text-sm font-bold tabular-nums text-stone-100">
                {booksCount}
              </p>
            </div>

            <div className="rounded-xl border border-stone-800/80 bg-stone-950/60 px-2.5 py-2">
              <p className="text-[10px] font-medium uppercase tracking-wide text-stone-400">
                Total
              </p>
              <p className="mt-0.5 truncate text-sm font-bold tabular-nums text-stone-100">
                {totalLibraryDurationSec > 0 ? formatDuration(totalLibraryDurationSec) : '0m'}
              </p>
            </div>

            <div className="rounded-xl border border-stone-800/80 bg-stone-950/60 px-2.5 py-2">
              <p className="text-[10px] font-medium uppercase tracking-wide text-stone-400">
                Finished
              </p>
              <p
                className={`mt-0.5 text-sm font-bold tabular-nums ${
                  finishedCount > 0 ? 'theme-accent-2-text' : 'text-stone-100'
                }`}
              >
                {finishedCount}
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={onSurpriseMe}
            className="inline-flex h-10 items-center gap-2 rounded-full bg-amber-500 px-4 text-sm font-semibold text-stone-950 transition hover:bg-amber-400"
          >
            <Shuffle className="h-4 w-4" />
            {unreadCount > 0 ? 'Surprise Me' : 'Pick a Random Book'}
          </button>
          <Link
            to={paths.books}
            className="inline-flex h-10 items-center gap-1.5 rounded-full border border-stone-800/80 bg-stone-950/60 px-4 text-xs font-medium text-stone-300 transition hover:border-amber-500/40 hover:text-amber-300"
          >
            Browse Full Library
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </section>
    );
  }

  const heroIsActive = activeBookId === heroBook.id;
  const heroIsPlaying = heroIsActive && isPlaying;
  const heroIsEbookOnly = heroBook.hasAudio === false && Boolean(heroBook.hasEbook);
  const heroAudioPct = getBookAudioProgressPct(heroBook);
  const heroReadingPct = getBookReadingProgressPct(heroBook);
  const heroIsReadingOnly = heroIsEbookOnly || (heroAudioPct === 0 && heroReadingPct > 0);
  const heroHasBothProgress = heroAudioPct > 0 && heroReadingPct > 0;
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
      className={`group/hero relative isolate flex flex-col justify-between gap-4 overflow-hidden rounded-2xl border bg-stone-900 p-5 transition ${
        isSelected
          ? 'cursor-pointer select-none border-amber-400/80 ring-1 ring-amber-400/40'
          : heroSelectionLocked
            ? 'cursor-pointer select-none border-stone-800/80 hover:border-amber-500/45'
            : 'border-stone-800/80 hover:border-amber-500/40'
      }`}
    >
      {isSelected && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-0 bg-amber-500/[0.06]"
        />
      )}

      {/* Top header row matching Listening Pulse */}
      <div className="relative z-10 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          {heroIsReadingOnly ? (
            <BookOpen className="h-4 w-4 shrink-0 text-amber-400" />
          ) : (
            <Headphones className="h-4 w-4 shrink-0 text-amber-400" />
          )}
          <h3 className="truncate text-xs font-semibold uppercase tracking-wider text-stone-300">
            {heroIsPlaying
              ? 'Now Playing'
              : heroIsReadingOnly
                ? 'Continue Reading'
                : 'Continue Listening'}
          </h3>
          {heroLastPlayed && (
            <span className="hidden truncate text-[11px] text-stone-500 sm:inline">
              · {formatRelativeTime(heroLastPlayed)}
            </span>
          )}
        </div>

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
          className={`group/link inline-flex shrink-0 items-center gap-1 text-xs font-medium text-stone-400 transition ${
            heroSelectionLocked ? 'pointer-events-none opacity-45' : 'hover:text-amber-300'
          }`}
        >
          Details
          <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover/link:translate-x-0.5" />
        </Link>
      </div>

      {/* Main body: cover + metadata + inset metric tiles */}
      <div className="relative z-10 grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-3.5 sm:grid-rows-[auto_auto_auto] sm:gap-x-5">
        {/* Cover */}
        <div
          className={`group/cover theme-cover-shadow relative isolate h-24 w-24 shrink-0 overflow-hidden rounded-xl bg-stone-950 transition [-webkit-touch-callout:none] select-none sm:row-span-3 sm:h-40 sm:w-40 sm:self-center ${
            isSelected
              ? 'ring-2 ring-amber-400'
              : 'ring-1 ring-stone-800/80 hover:ring-amber-400/50'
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

        {/* Title, author, series */}
        <div className="min-w-0 space-y-1 self-center sm:col-start-2">
          {heroLastPlayed && (
            <p className="text-[11px] text-stone-500 sm:hidden">
              {heroIsReadingOnly ? 'Last read' : 'Last played'} {formatRelativeTime(heroLastPlayed)}
            </p>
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
            <h2 className="line-clamp-2 text-lg font-bold leading-snug tracking-tight text-stone-50 transition hover:text-amber-300 sm:text-xl">
              {heroBook.title}
            </h2>
          </Link>

          <div className="flex flex-col items-start gap-1 text-xs leading-snug text-stone-400 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-2 sm:gap-y-1 sm:text-sm">
            {heroPrimaryAuthor ? (
              <Link
                to={paths.authorDetail(heroPrimaryAuthor.id)}
                onClick={handleHeroLinkClick}
                tabIndex={heroSelectionLocked ? -1 : undefined}
                aria-disabled={heroSelectionLocked || undefined}
                className={`max-w-full truncate text-stone-300 transition ${
                  heroSelectionLocked ? 'pointer-events-none opacity-60' : 'hover:text-amber-300'
                }`}
              >
                {heroBook.author ?? heroPrimaryAuthor.name}
              </Link>
            ) : heroBook.author ? (
              <span className="max-w-full truncate text-stone-300">{heroBook.author}</span>
            ) : null}

            {heroPrimarySeries && (
              <>
                {heroBook.author && <span className="hidden text-stone-600 sm:inline">•</span>}
                <Link
                  to={paths.seriesDetail(heroPrimarySeries.id)}
                  onClick={handleHeroLinkClick}
                  tabIndex={heroSelectionLocked ? -1 : undefined}
                  aria-disabled={heroSelectionLocked || undefined}
                  className={`inline-flex max-w-full items-center gap-1 truncate rounded-md border border-stone-800/80 bg-stone-950/60 px-2 py-0.5 text-xs font-medium text-stone-300 transition ${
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

        {/* Inset metric tiles + sleek progress bar (Listening Pulse style) */}
        <div className="col-span-2 space-y-2 sm:col-span-1 sm:col-start-2">
          {heroIsEbookOnly ? (
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-xl border border-stone-800/80 bg-stone-950/60 px-2.5 py-2">
                <p className="text-[10px] font-medium uppercase tracking-wide text-stone-500">
                  Progress
                </p>
                <p className="mt-0.5 inline-flex items-center gap-1 truncate text-sm font-bold tabular-nums text-stone-100">
                  <BookOpen className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                  <span>{heroReadingPct}%</span>
                </p>
              </div>
              <div className="rounded-xl border border-stone-800/80 bg-stone-950/60 px-2.5 py-2">
                <p className="text-[10px] font-medium uppercase tracking-wide text-stone-500">
                  Format
                </p>
                <p className="mt-0.5 truncate text-sm font-bold text-sky-300">EPUB</p>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-xl border border-stone-800/80 bg-stone-950/60 px-2.5 py-2">
                <p className="text-[10px] font-medium uppercase tracking-wide text-stone-500">
                  Progress
                </p>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm font-bold tabular-nums text-stone-100">
                  {heroHasBothProgress ? (
                    <>
                      <span className="inline-flex items-center gap-1" title="Audio progress">
                        <Headphones className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                        {heroAudioPct}%
                      </span>
                      <span
                        className="inline-flex items-center gap-1"
                        title="Ebook reading progress"
                      >
                        <BookOpen className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                        {heroReadingPct}%
                      </span>
                    </>
                  ) : heroIsReadingOnly ? (
                    <span className="inline-flex items-center gap-1">
                      <BookOpen className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                      {heroReadingPct}%
                    </span>
                  ) : (
                    <span>{heroMetrics.pct}%</span>
                  )}
                </div>
              </div>

              <div className="rounded-xl border border-stone-800/80 bg-stone-950/60 px-2.5 py-2">
                <p className="text-[10px] font-medium uppercase tracking-wide text-stone-500">
                  Listened
                </p>
                <p className="mt-0.5 truncate text-sm font-bold tabular-nums text-stone-100">
                  {formatDuration(heroMetrics.posSec)}
                </p>
              </div>

              <div className="rounded-xl border border-stone-800/80 bg-stone-950/60 px-2.5 py-2">
                <p className="text-[10px] font-medium uppercase tracking-wide text-stone-500">
                  Remaining
                </p>
                <p className="mt-0.5 inline-flex max-w-full items-center gap-1 truncate text-sm font-bold tabular-nums text-amber-300">
                  <Clock className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                  <span className="truncate">
                    {heroMetrics.remainingSec > 0 ? formatDuration(heroMetrics.remainingSec) : '0m'}
                  </span>
                </p>
              </div>
            </div>
          )}

          <div className="h-1.5 w-full overflow-hidden rounded-full bg-stone-800/80">
            <div
              className="h-full rounded-full bg-amber-400 transition-all duration-300"
              style={{ width: `${heroMetrics.pct}%` }}
            />
          </div>
        </div>

        {/* Primary CTA row */}
        <div className="col-span-2 flex flex-wrap items-center gap-2 sm:col-span-1 sm:col-start-2">
          {heroIsEbookOnly ? (
            <Link
              to={`/books/${heroBook.id}/read`}
              className={`inline-flex h-10 items-center gap-2 rounded-full bg-amber-500 px-5 text-sm font-semibold text-stone-950 transition hover:bg-amber-400 ${
                heroSelectionLocked ? 'pointer-events-none opacity-45' : ''
              }`}
            >
              <BookOpen className="h-4 w-4" />
              Read
            </Link>
          ) : (
            <>
              <button
                type="button"
                disabled={heroSelectionLocked}
                onClick={() => onQuickPlay(heroBook)}
                className={`inline-flex h-10 items-center gap-2 rounded-full bg-amber-500 px-5 text-sm font-semibold text-stone-950 transition hover:bg-amber-400 ${
                  heroSelectionLocked ? 'pointer-events-none opacity-45' : ''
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
              {heroBook.hasEbook && (
                <Link
                  to={`/books/${heroBook.id}/read`}
                  className={`inline-flex h-10 items-center gap-1.5 rounded-full border border-stone-700/80 bg-stone-950/60 px-4 text-sm font-medium text-stone-200 transition hover:border-amber-500/40 hover:text-amber-300 ${
                    heroSelectionLocked ? 'pointer-events-none opacity-45' : ''
                  }`}
                >
                  <BookOpen className="h-4 w-4" />
                  Read
                </Link>
              )}
            </>
          )}

          {unreadCount > 0 && (
            <button
              type="button"
              disabled={heroSelectionLocked}
              onClick={onSurpriseMe}
              title="Open a random unread audiobook"
              className={`ml-auto inline-flex h-10 items-center gap-1.5 rounded-full border border-stone-800/80 bg-stone-950/60 px-3.5 text-xs font-medium text-stone-300 transition ${
                heroSelectionLocked
                  ? 'pointer-events-none opacity-45'
                  : 'hover:border-amber-500/40 hover:text-amber-300'
              }`}
            >
              <Shuffle className="h-3.5 w-3.5" />
              <span>Surprise Me</span>
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
