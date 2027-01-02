import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import { bookAuthors, bookNarrators, books, bookSeries } from '../../../db/schema';
import type { AudibleRegion } from '../../../lib/audible';
import { createAbortError } from '../../../lib/ffprobe';
import {
  checkAuthorAudibleMissing,
  checkNarratorAudibleMissing,
  checkSeriesAudibleMissing,
} from '../../audible-missing-check';
import type { BatchJobState } from '../../events';
import { getAnyAdminHardcoverToken } from '../../hardcover-sync';
import { buildItemDetails, formatTruncatedList } from '../result-details';
import type { BatchJobHost } from './host';

const AUDIBLE_CHECK_CONFLICTS = [
  'merge_authors',
  'merge_narrators',
  'batch_delete',
  'recycle_restore',
  'recycle_delete',
  'prune_missing',
  'backup',
  'backup_restore',
] as const;

export function startBatchCheckSeriesAudible(
  host: BatchJobHost,
  seriesIds: string[],
  options: {
    region?: AudibleRegion;
    onlyUnchecked?: boolean;
    updateOwnedRatings?: boolean;
    onlyMissingRatings?: boolean;
    updatedRatingBookIds?: Set<string>;
    hardcoverToken?: string | null;
  } = {}
): BatchJobState {
  const resolvedOptions = {
    region: (options.region ?? 'us') as AudibleRegion,
    onlyUnchecked: options.onlyUnchecked ?? false,
    updateOwnedRatings: options.updateOwnedRatings ?? true,
    onlyMissingRatings: options.onlyMissingRatings ?? false,
    updatedRatingBookIds: options.updatedRatingBookIds,
    hardcoverToken: options.hardcoverToken ?? null,
  };

  return host.launchQueueableJob(
    'check_series_audible',
    seriesIds,
    resolvedOptions,
    (jobId, queue, signal) =>
      host.runSequentialSeriesJob(
        jobId,
        queue,
        async (seriesId, seriesRow, jobSignal, itemOptions) => {
          if (jobSignal.aborted) {
            throw createAbortError('Series Audible check cancelled');
          }
          if (!seriesRow) {
            return { status: 'failed', message: 'Series not found' };
          }
          if (
            itemOptions.onlyUnchecked &&
            seriesRow.audibleCheckedAt &&
            seriesRow.audibleCheckedRegion === itemOptions.region
          ) {
            return {
              status: 'skipped',
              message: 'Already checked',
              details: buildItemDetails([
                { label: 'Region', value: itemOptions.region.toUpperCase() },
              ]),
            };
          }

          const ownedRows = host.db
            .select({
              sequence: bookSeries.sequence,
              book: {
                id: books.id,
                libraryId: books.libraryId,
                title: books.title,
                asin: books.asin,
                author: books.author,
                language: books.language,
                rating: books.rating,
                dramatized: books.dramatized,
              },
            })
            .from(bookSeries)
            .innerJoin(
              books,
              and(eq(bookSeries.bookId, books.id), isNull(books.missingAt), isNull(books.trashedAt))
            )
            .where(eq(bookSeries.seriesId, seriesId))
            .all();

          if (ownedRows.length === 0 && !seriesRow.tracked) {
            return { status: 'skipped', message: 'No books in series' };
          }

          const currentForSeriesSearch = host.getJobRef(jobId);
          if (currentForSeriesSearch && currentForSeriesSearch.currentBookId === seriesId) {
            host.applyBookTelemetry(currentForSeriesSearch, {
              stage: 'Searching Audible catalog',
              bookFraction: 0.35,
            });
          }

          const hardcoverToken =
            itemOptions.hardcoverToken ?? getAnyAdminHardcoverToken(host.db, host.config);
          const result = await checkSeriesAudibleMissing(
            {
              db: host.db,
              config: host.config,
              fetchFn: host.getFetchFn(),
            },
            {
              seriesRow,
              ownedRows,
              region: itemOptions.region,
              persist: true,
              updateOwnedRatings: itemOptions.updateOwnedRatings,
              onlyMissingRatings: itemOptions.onlyMissingRatings,
              updatedRatingBookIds: itemOptions.updatedRatingBookIds,
              hardcoverToken,
              signal: jobSignal,
            }
          );

          if (jobSignal.aborted) {
            throw createAbortError('Series Audible check cancelled');
          }

          const { releasedCount, ratingsUpdated, hardcoverAdded, audibleBooks } = result;
          const mergedMissing = result.cacheMergedMissing;
          const missingMsg =
            releasedCount > 0
              ? `${releasedCount} missing released ${releasedCount === 1 ? 'book' : 'books'}`
              : 'Up to date';
          const ratingMsg =
            ratingsUpdated > 0
              ? ` · ${ratingsUpdated} ${ratingsUpdated === 1 ? 'rating' : 'ratings'} updated`
              : '';
          const hardcoverMsg =
            hardcoverAdded > 0
              ? ` · ${hardcoverAdded} Hardcover ${hardcoverAdded === 1 ? 'book' : 'books'} added`
              : '';
          const unreleasedCount = Math.max(0, mergedMissing.length - releasedCount);

          return {
            status: 'succeeded',
            message: `${missingMsg}${ratingMsg}${hardcoverMsg}`,
            details: buildItemDetails([
              { label: 'Region', value: itemOptions.region.toUpperCase() },
              {
                label: 'Catalog',
                value: `${ownedRows.length} owned · ${audibleBooks.length} on Audible`,
              },
              {
                label: 'Missing (released)',
                value: String(releasedCount),
                tone: releasedCount > 0 ? 'warning' : 'positive',
              },
              unreleasedCount > 0 && {
                label: 'Upcoming',
                value: String(unreleasedCount),
              },
              hardcoverAdded > 0 && {
                label: 'Hardcover added',
                value: String(hardcoverAdded),
              },
              ratingsUpdated > 0 && {
                label: 'Ratings updated',
                value: String(ratingsUpdated),
              },
              mergedMissing.length > 0 && {
                label: 'Missing titles',
                value: formatTruncatedList(
                  mergedMissing.map((m) => m.title),
                  5
                ),
                fullWidth: true,
              },
            ]),
          };
        },
        signal
      ),
    { conflictingKinds: [...AUDIBLE_CHECK_CONFLICTS] }
  );
}

export function startBatchCheckAuthorsAudible(
  host: BatchJobHost,
  authorIds: string[],
  options: { region?: AudibleRegion; onlyUnchecked?: boolean; hardcoverToken?: string | null } = {}
): BatchJobState {
  const resolvedOptions = {
    region: (options.region ?? 'us') as AudibleRegion,
    onlyUnchecked: options.onlyUnchecked ?? false,
    hardcoverToken: options.hardcoverToken ?? null,
  };

  return host.launchQueueableJob(
    'check_authors_audible',
    authorIds,
    resolvedOptions,
    (jobId, queue, signal) =>
      host.runSequentialAuthorJob(
        jobId,
        queue,
        async (authorId, authorRow, jobSignal, itemOptions) => {
          if (jobSignal.aborted) {
            throw createAbortError('Author Audible check cancelled');
          }
          if (!authorRow) {
            return { status: 'failed', message: 'Author not found' };
          }
          if (
            itemOptions.onlyUnchecked &&
            authorRow.audibleCheckedAt &&
            authorRow.audibleCheckedRegion === itemOptions.region
          ) {
            return {
              status: 'skipped',
              message: 'Already checked',
              details: buildItemDetails([
                { label: 'Region', value: itemOptions.region.toUpperCase() },
              ]),
            };
          }

          const ownedRows = host.db
            .select({
              id: books.id,
              title: books.title,
              asin: books.asin,
              language: books.language,
            })
            .from(bookAuthors)
            .innerJoin(
              books,
              and(
                eq(bookAuthors.bookId, books.id),
                isNull(books.missingAt),
                isNull(books.trashedAt)
              )
            )
            .where(eq(bookAuthors.authorId, authorId))
            .all();

          if (ownedRows.length === 0) {
            return { status: 'skipped', message: 'No books for author' };
          }

          const currentForAuthorSearch = host.getJobRef(jobId);
          if (currentForAuthorSearch && currentForAuthorSearch.currentBookId === authorId) {
            host.applyBookTelemetry(currentForAuthorSearch, {
              stage: 'Searching Audible catalog',
              bookFraction: 0.35,
            });
          }

          const hardcoverToken =
            itemOptions.hardcoverToken ?? getAnyAdminHardcoverToken(host.db, host.config);
          const result = await checkAuthorAudibleMissing(
            {
              db: host.db,
              config: host.config,
              fetchFn: host.getFetchFn(),
            },
            {
              authorRow,
              ownedRows,
              region: itemOptions.region,
              persist: true,
              hardcoverToken,
              signal: jobSignal,
            }
          );

          if (jobSignal.aborted) {
            throw createAbortError('Author Audible check cancelled');
          }

          const { releasedCount, missing, audibleBooks } = result;
          const unreleasedAuthorCount = Math.max(0, missing.length - releasedCount);
          return {
            status: 'succeeded',
            message:
              releasedCount > 0
                ? `${releasedCount} missing released ${releasedCount === 1 ? 'book' : 'books'}`
                : 'Up to date',
            details: buildItemDetails([
              { label: 'Region', value: itemOptions.region.toUpperCase() },
              {
                label: 'Catalog',
                value: `${ownedRows.length} owned · ${audibleBooks.length} on Audible`,
              },
              {
                label: 'Missing (released)',
                value: String(releasedCount),
                tone: releasedCount > 0 ? 'warning' : 'positive',
              },
              unreleasedAuthorCount > 0 && {
                label: 'Upcoming',
                value: String(unreleasedAuthorCount),
              },
              missing.length > 0 && {
                label: 'Missing titles',
                value: formatTruncatedList(
                  missing.map((m) => m.title),
                  5
                ),
                fullWidth: true,
              },
            ]),
          };
        },
        signal
      ),
    { conflictingKinds: [...AUDIBLE_CHECK_CONFLICTS] }
  );
}

export function startBatchCheckNarratorsAudible(
  host: BatchJobHost,
  narratorIds: string[],
  options: { region?: AudibleRegion; onlyUnchecked?: boolean; hardcoverToken?: string | null } = {}
): BatchJobState {
  const resolvedOptions = {
    region: (options.region ?? 'us') as AudibleRegion,
    onlyUnchecked: options.onlyUnchecked ?? false,
    hardcoverToken: options.hardcoverToken ?? null,
  };

  return host.launchQueueableJob(
    'check_narrators_audible',
    narratorIds,
    resolvedOptions,
    (jobId, queue, signal) =>
      host.runSequentialNarratorJob(
        jobId,
        queue,
        async (narratorId, narratorRow, jobSignal, itemOptions) => {
          if (jobSignal.aborted) {
            throw createAbortError('Narrator Audible check cancelled');
          }
          if (!narratorRow) {
            return { status: 'failed', message: 'Narrator not found' };
          }
          if (
            itemOptions.onlyUnchecked &&
            narratorRow.audibleCheckedAt &&
            narratorRow.audibleCheckedRegion === itemOptions.region
          ) {
            return {
              status: 'skipped',
              message: 'Already checked',
              details: buildItemDetails([
                { label: 'Region', value: itemOptions.region.toUpperCase() },
              ]),
            };
          }

          const ownedRows = host.db
            .select({
              id: books.id,
              title: books.title,
              asin: books.asin,
              language: books.language,
            })
            .from(bookNarrators)
            .innerJoin(
              books,
              and(
                eq(bookNarrators.bookId, books.id),
                isNull(books.missingAt),
                isNull(books.trashedAt)
              )
            )
            .where(eq(bookNarrators.narratorId, narratorId))
            .all();

          if (ownedRows.length === 0) {
            return { status: 'skipped', message: 'No books for narrator' };
          }

          const currentForNarratorSearch = host.getJobRef(jobId);
          if (currentForNarratorSearch && currentForNarratorSearch.currentBookId === narratorId) {
            host.applyBookTelemetry(currentForNarratorSearch, {
              stage: 'Searching Audible catalog',
              bookFraction: 0.35,
            });
          }

          const accessibleAsinRows = host.db
            .select({ id: books.id, asin: books.asin })
            .from(books)
            .where(and(isNull(books.missingAt), isNull(books.trashedAt), isNotNull(books.asin)))
            .all();

          const includeHardcover = Boolean(narratorRow.audibleIncludeHardcover);
          const hardcoverToken = includeHardcover
            ? (itemOptions.hardcoverToken ?? getAnyAdminHardcoverToken(host.db, host.config))
            : null;
          const result = await checkNarratorAudibleMissing(
            {
              db: host.db,
              config: host.config,
              fetchFn: host.getFetchFn(),
            },
            {
              narratorRow,
              ownedRows,
              accessibleAsinRows,
              region: itemOptions.region,
              includeHardcover,
              hardcoverToken,
              persist: true,
              signal: jobSignal,
            }
          );

          if (jobSignal.aborted) {
            throw createAbortError('Narrator Audible check cancelled');
          }

          const { missingCount, upcomingCount, missing, audibleBooks } = result;
          return {
            status: 'succeeded',
            message:
              missingCount > 0
                ? `${missingCount} missing released ${missingCount === 1 ? 'book' : 'books'}`
                : 'Up to date',
            details: buildItemDetails([
              { label: 'Region', value: itemOptions.region.toUpperCase() },
              {
                label: 'Catalog',
                value: `${ownedRows.length} owned · ${audibleBooks.length} on Audible`,
              },
              {
                label: 'Missing (released)',
                value: String(missingCount),
                tone: missingCount > 0 ? 'warning' : 'positive',
              },
              upcomingCount > 0 && {
                label: 'Upcoming',
                value: String(upcomingCount),
              },
              missing.length > 0 && {
                label: 'Missing titles',
                value: formatTruncatedList(
                  missing.map((m) => m.title),
                  5
                ),
                fullWidth: true,
              },
            ]),
          };
        },
        signal
      ),
    { conflictingKinds: [...AUDIBLE_CHECK_CONFLICTS] }
  );
}
