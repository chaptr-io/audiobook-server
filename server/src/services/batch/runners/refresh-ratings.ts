import { eq } from 'drizzle-orm';
import { books } from '../../../db/schema';
import { getGoogleBooksApiKey } from '../../../lib/app-settings';
import {
  type AudibleRegion,
  cleanString,
  type FetchLike,
  fetchAudibleProductByAsin,
} from '../../../lib/audible';
import { searchExternalMetadataProvider } from '../../../lib/metadata-providers';
import { syncBookSidecars } from '../../../routes/browse/shared';
import type { BatchJobState } from '../../events';
import { buildItemDetails } from '../result-details';
import { type BatchRefreshRatingsOptions, sleepAbortable } from '../types';
import type { BatchJobHost } from './host';

export interface ResolvedBookRating {
  rating: number;
  ratingCount: number | null;
  ratingSource: string;
}

export async function lookupBookRating(
  book: {
    asin: string | null;
    isbn: string | null;
    title: string;
    author: string | null;
  },
  opts: {
    region: AudibleRegion;
    hardcoverToken?: string | null;
    googleBooksApiKey?: string | null;
    fetchFn: FetchLike;
    signal?: AbortSignal;
  }
): Promise<ResolvedBookRating | null> {
  const asin = cleanString(book.asin);
  if (asin) {
    try {
      const audible = await fetchAudibleProductByAsin(asin, opts.region, opts.fetchFn, opts.signal);
      if (audible?.rating != null && audible.rating > 0) {
        return {
          rating: audible.rating,
          ratingCount: audible.ratingCount ?? null,
          ratingSource: 'audible',
        };
      }
    } catch (err) {
      if (opts.signal?.aborted) throw err;
    }
  }

  const isbn = cleanString(book.isbn);
  if (!isbn) return null;

  const fallbackProviders: Array<'hardcover' | 'google_books' | 'open_library'> = [];
  if (cleanString(opts.hardcoverToken)) {
    fallbackProviders.push('hardcover');
  }
  fallbackProviders.push('google_books', 'open_library');

  for (const provider of fallbackProviders) {
    if (opts.signal?.aborted) return null;
    try {
      const matches = await searchExternalMetadataProvider(provider, {
        isbn,
        region: opts.region,
        limit: 3,
        fetchFn: opts.fetchFn,
        signal: opts.signal,
        hardcoverToken: opts.hardcoverToken ?? undefined,
        googleBooksApiKey: opts.googleBooksApiKey ?? undefined,
      });
      const hit = matches.find((m) => m.rating != null && m.rating > 0);
      if (hit && hit.rating != null) {
        return {
          rating: hit.rating,
          ratingCount: hit.ratingCount ?? null,
          ratingSource: provider,
        };
      }
    } catch (err) {
      if (opts.signal?.aborted) throw err;
    }
  }

  return null;
}

export function startBatchRefreshRatings(
  host: BatchJobHost,
  bookIds: string[],
  options: BatchRefreshRatingsOptions = {}
): BatchJobState {
  const region: AudibleRegion = options.region ?? 'us';
  const onlyMissing = options.onlyMissing ?? false;

  return host.launchQueueableJob(
    'refresh_ratings',
    bookIds,
    options,
    (jobId, queue, signal) =>
      host.runSequentialJob(
        jobId,
        queue,
        async (bookId, book, workerSignal, itemOpts) => {
          if (!book) {
            return { status: 'failed', message: 'Book not found' };
          }
          const effectiveOnlyMissing = itemOpts.onlyMissing ?? onlyMissing;
          if (effectiveOnlyMissing && book.rating != null && book.rating > 0) {
            return {
              status: 'skipped',
              message: 'Already has rating',
              details: buildItemDetails([
                { label: 'Current rating', value: `${book.rating.toFixed(1)}★` },
                book.ratingSource && { label: 'Source', value: book.ratingSource },
              ]),
            };
          }

          const asin = cleanString(book.asin);
          const isbn = cleanString(book.isbn);
          if (!asin && !isbn) {
            return { status: 'skipped', message: 'No ASIN or ISBN' };
          }

          const resolved = await lookupBookRating(book, {
            region: itemOpts.region ?? region,
            hardcoverToken: itemOpts.hardcoverToken ?? options.hardcoverToken,
            googleBooksApiKey:
              itemOpts.googleBooksApiKey ??
              options.googleBooksApiKey ??
              getGoogleBooksApiKey(host.db, host.config).apiKey ??
              undefined,
            fetchFn: host.getFetchFn(),
            signal: workerSignal,
          });

          await sleepAbortable(120, workerSignal);

          const nowIso = new Date().toISOString();

          if (!resolved) {
            host.db
              .update(books)
              .set({ ratingCheckedAt: nowIso })
              .where(eq(books.id, bookId))
              .run();
            return { status: 'skipped', message: 'No rating available from providers' };
          }

          const unchanged =
            book.rating === resolved.rating &&
            book.ratingCount === resolved.ratingCount &&
            book.ratingSource === resolved.ratingSource;

          const identifierLabel = asin ? `ASIN ${asin}` : isbn ? `ISBN ${isbn}` : null;
          if (unchanged) {
            host.db
              .update(books)
              .set({ ratingCheckedAt: nowIso })
              .where(eq(books.id, bookId))
              .run();
            return {
              status: 'skipped',
              message: `Unchanged (${resolved.rating.toFixed(1)}★)`,
              details: buildItemDetails([
                { label: 'Current rating', value: `${resolved.rating.toFixed(1)}★` },
                resolved.ratingCount != null && {
                  label: 'Reviews',
                  value: resolved.ratingCount.toLocaleString(),
                },
                { label: 'Source', value: resolved.ratingSource },
                identifierLabel && { label: 'Identifier', value: identifierLabel, mono: true },
              ]),
            };
          }

          host.db
            .update(books)
            .set({
              rating: resolved.rating,
              ratingCount: resolved.ratingCount,
              ratingSource: resolved.ratingSource,
              ratingCheckedAt: nowIso,
              updatedAt: nowIso,
            })
            .where(eq(books.id, bookId))
            .run();

          syncBookSidecars(host, [bookId]);

          const countSuffix =
            resolved.ratingCount != null ? ` (${resolved.ratingCount.toLocaleString()})` : '';
          return {
            status: 'succeeded',
            message: `${resolved.rating.toFixed(1)}★${countSuffix} · ${resolved.ratingSource}`,
            details: buildItemDetails([
              { label: 'Rating', value: `${resolved.rating.toFixed(1)}★`, tone: 'positive' },
              resolved.ratingCount != null && {
                label: 'Reviews',
                value: resolved.ratingCount.toLocaleString(),
              },
              { label: 'Source', value: resolved.ratingSource },
              book.rating != null && {
                label: 'Previous',
                value: `${book.rating.toFixed(1)}★`,
              },
              identifierLabel && { label: 'Identifier', value: identifierLabel, mono: true },
            ]),
          };
        },
        'book_updated',
        signal,
        { notifyPerItem: true }
      ),
    {
      conflictingKinds: [
        'organize',
        'move_library',
        'batch_delete',
        'convert',
        'rescan',
        'embed',
        'recycle_delete',
        'recycle_restore',
        'prune_missing',
        'merge_authors',
        'merge_narrators',
        'backup',
        'backup_restore',
      ],
    }
  );
}
