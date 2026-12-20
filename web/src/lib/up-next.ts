import type { BookSummary, SeriesSummary } from '../types/api';
import { isBookFinished, isBookInProgress, isBookNearlyFinished } from './progress';
import { getBookLastPlayedKey } from './sort';

export interface UpNextSeriesBook {
  book: BookSummary;
  seriesId: string;
  seriesName: string;
  sequence: string | null;
  sortKey: string;
}

/**
 * Computes the next unstarted book for every series where the user has finished
 * (or nearly finished) at least one book, has no other book currently in progress,
 * and the series is not yet complete, sorted by most recent finish/play activity.
 */
export function computeUpNextInSeries(
  seriesList: SeriesSummary[],
  bookById: Map<string, BookSummary>,
  inProgressIds?: Set<string>
): UpNextSeriesBook[] {
  const upNext: UpNextSeriesBook[] = [];
  const seenUpNextBookIds = new Set<string>();

  for (const s of seriesList) {
    let fullCount = 0;
    let completedCount = 0;
    let hasInProgress = false;
    let lastPlayedAt: string | null = null;
    let lastFinishedAt: string | null = null;
    let firstUnstartedBook: { book: BookSummary; sequence: string | null } | null = null;

    for (const preview of s.books) {
      const full = bookById.get(preview.id);
      if (!full) continue;
      fullCount++;

      const played = getBookLastPlayedKey(full);
      if (played && (!lastPlayedAt || played > lastPlayedAt)) {
        lastPlayedAt = played;
      }

      const isFinished = isBookFinished(full);
      const isNearlyFinished = !isFinished && isBookNearlyFinished(full);
      const isStarted = isBookInProgress(full) || Boolean(inProgressIds?.has(full.id));

      if (isFinished || isNearlyFinished) {
        completedCount++;
        const finTs = full.progress?.finishedAt ?? full.progress?.serverUpdatedAt ?? '';
        if (finTs && (!lastFinishedAt || finTs > lastFinishedAt)) {
          lastFinishedAt = finTs;
        }
      } else if (isStarted) {
        hasInProgress = true;
      } else if (!firstUnstartedBook) {
        firstUnstartedBook = { book: full, sequence: preview.sequence ?? null };
      }
    }

    const bookCount = fullCount || s.bookCount;
    const isComplete = bookCount > 0 && completedCount >= bookCount;

    if (
      completedCount > 0 &&
      !hasInProgress &&
      !isComplete &&
      firstUnstartedBook &&
      !seenUpNextBookIds.has(firstUnstartedBook.book.id)
    ) {
      seenUpNextBookIds.add(firstUnstartedBook.book.id);
      upNext.push({
        book: firstUnstartedBook.book,
        seriesId: s.id,
        seriesName: s.name,
        sequence: firstUnstartedBook.sequence,
        sortKey: lastFinishedAt ?? lastPlayedAt ?? s.updatedAt,
      });
    }
  }

  upNext.sort((a, b) => b.sortKey.localeCompare(a.sortKey));
  return upNext;
}
