import type { BookSummary } from '../types/api';
import { formatDuration, formatRelativeTime } from './format';
import {
  getBookAudioProgressPct,
  getBookProgressMetrics,
  getBookReadingProgressPct,
  isBookFinished,
  isBookUnread,
} from './progress';
import { compareSeriesSequence, getBookLastPlayedKey, getBookPrimarySeries } from './sort';

export interface ResolveHomeHeroInput {
  activeBook: BookSummary | null;
  isPlaying: boolean;
  bookById: ReadonlyMap<string, BookSummary>;
  inProgressBooks: readonly BookSummary[];
  heroVisible?: boolean;
}

export interface ResolveHomeHeroResult {
  heroBook: BookSummary | null;
  otherContinueListening: BookSummary[];
  inProgressCount: number;
}

/**
 * Resolves the Home page hero book and the "More In Progress" / "In Progress" shelf.
 *
 * Always scopes the hero to the currently viewed library, prioritizing the active
 * playback book only when it belongs to this library. When `heroVisible` is false,
 * the hero book is included at the front of `otherContinueListening` so it remains
 * accessible on the Home page.
 */
export function resolveHomeHero({
  activeBook,
  isPlaying,
  bookById,
  inProgressBooks,
  heroVisible = true,
}: ResolveHomeHeroInput): ResolveHomeHeroResult {
  if (activeBook) {
    const localBook = bookById.get(activeBook.id);
    if (localBook && (isPlaying || !isBookFinished(localBook))) {
      const remaining = inProgressBooks.filter((b) => b.id !== localBook.id);
      return {
        heroBook: localBook,
        otherContinueListening: heroVisible
          ? remaining.slice(0, 12)
          : [localBook, ...remaining].slice(0, 12),
        inProgressCount: inProgressBooks.length,
      };
    }
  }

  return {
    heroBook: inProgressBooks[0] ?? null,
    otherContinueListening: heroVisible
      ? inProgressBooks.slice(1, 13)
      : inProgressBooks.slice(0, 12),
    inProgressCount: inProgressBooks.length,
  };
}

/**
 * Builds the candidate pool for the Home hero "Surprise Me" / "Pick a Random Book"
 * button. For any series, only its lowest-numbered unlistened book is eligible so
 * users are never dropped into the middle of an unread or partially listened series.
 */
export function getHomeSurpriseMePool(books: readonly BookSummary[]): BookSummary[] {
  const standaloneUnread: BookSummary[] = [];
  const standaloneAll: BookSummary[] = [];
  const seriesGroups = new Map<string, Array<{ book: BookSummary; sequence: string | null }>>();

  for (const book of books) {
    const primary = getBookPrimarySeries(book);
    const key = primary.id
      ? `id:${primary.id}`
      : primary.name
        ? `name:${primary.name.toLowerCase()}`
        : null;

    if (!key) {
      standaloneAll.push(book);
      if (isBookUnread(book)) standaloneUnread.push(book);
    } else {
      const group = seriesGroups.get(key) ?? [];
      group.push({ book, sequence: primary.sequence });
      seriesGroups.set(key, group);
    }
  }

  const primarySeriesUnread: BookSummary[] = [];
  const fallbackSeriesUnread: BookSummary[] = [];
  const seriesFirstAll: BookSummary[] = [];

  for (const group of seriesGroups.values()) {
    group.sort((a, b) => compareSeriesSequence(a.sequence, b.sequence, a.book.title, b.book.title));
    seriesFirstAll.push(group[0]!.book);

    const lowestUnfinished = group.find((entry) => !isBookFinished(entry.book));
    if (lowestUnfinished && isBookUnread(lowestUnfinished.book)) {
      primarySeriesUnread.push(lowestUnfinished.book);
    } else {
      const lowestUnread = group.find((entry) => isBookUnread(entry.book));
      if (lowestUnread) {
        fallbackSeriesUnread.push(lowestUnread.book);
      }
    }
  }

  const primaryPool = [...standaloneUnread, ...primarySeriesUnread];
  if (primaryPool.length > 0) return primaryPool;
  if (fallbackSeriesUnread.length > 0) return fallbackSeriesUnread;
  return [...standaloneAll, ...seriesFirstAll];
}

/**
 * Formats a single-percentage subtitle for "In Progress" cards on Home using the
 * book's furthest progress across audio and ebook formats.
 */
export function formatInProgressMeta(book: BookSummary): string {
  const { durationSec, posSec, pct, remainingSec } = getBookProgressMetrics(book);
  const audioPct = getBookAudioProgressPct(book);
  const readingPct = getBookReadingProgressPct(book);
  if (readingPct > audioPct) {
    return `${pct}% read`;
  }
  if (durationSec > 0 && posSec > 0 && remainingSec > 0) {
    return `${formatDuration(remainingSec)} left · ${pct}%`;
  }
  if (pct > 0) return `${pct}% listened`;
  const played = getBookLastPlayedKey(book);
  return played ? `Played ${formatRelativeTime(played)}` : 'In progress';
}
