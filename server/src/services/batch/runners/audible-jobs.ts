import { rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, asc, eq, isNull } from 'drizzle-orm';
import {
  authors,
  bookAuthors,
  bookEbooks,
  bookNarrators,
  bookSeries,
  books,
  narrators,
  series,
  tracks,
} from '../../../db/schema';
import { getAutoMatchSettings, getGoogleBooksApiKey } from '../../../lib/app-settings';
import {
  type AudibleRegion,
  countReleasedMissingBooks,
  createAudibleRateLimitGate,
  fetchAudibleCoverImage,
  fetchRemoteImage,
  filterMissingAudibleAuthorBooks,
  filterMissingAudibleSeriesBooks,
  inferPreferredLanguage,
  searchAudibleAuthorBooks,
  searchAudibleNarratorBooks,
  searchAudibleSeriesBooks,
  searchAudnexusAuthors,
} from '../../../lib/audible';
import type { QuickMatchBookInput } from '../../../lib/audible-match';
import { runAutoMatchForBook } from '../../../lib/auto-match';
import { invalidateCoverThumbnail } from '../../../lib/cover-thumbs';
import { createAbortError, extractAndResizeCover, isAbortError } from '../../../lib/ffprobe';
import { inspectImageFile } from '../../../lib/image-info';
import {
  formatMatchSourceLabel,
  isBookMatched,
  normalizeMatchSourceUrl,
} from '../../../lib/match-status';
import {
  filterTranslatorAuthors,
  normalizeAuthorNames,
  normalizeStringList,
  parseStringListJson,
  serializeStringListJson,
} from '../../../lib/metadata-utils';
import { toCoverHashToken } from '../../../lib/serializers';
import {
  resolveSeriesTrackedLibraryId,
  syncHardcoverTrackedBooksForSeries,
} from '../../../lib/series-hardcover-sync';
import { syncBookSidecars } from '../../sidecar-sync';
import { activateBookCoverFromBytes } from '../../book-cover-service';
import { recordBookDiff } from '../../book-history';
import type { BatchJobState } from '../../events';
import {
  countMonitoredReleasedMissingBooks,
  loadUnmonitoredMissingKeySet,
} from '../../../routes/browse/shared';
import { getAnyAdminHardcoverToken } from '../../hardcover-sync';
import {
  cleanupOrphanedEntities,
  loadBookRelationsMap,
  type SeriesEntryInput,
  splitNames,
  syncBookRelations,
} from '../../relations';
import { pickBestAudnexusAuthorMatch } from '../author-match';
import { buildItemDetails, formatTruncatedList } from '../result-details';
import {
  type BatchMatchAuthorsOptions,
  type BatchQuickMatchOptions,
  QUICK_MATCH_OVERWRITE_FIELDS,
  type QuickMatchOverwriteField,
  sleepAbortable,
} from '../types';
import type { BatchJobHost } from './host';

export { QUICK_MATCH_OVERWRITE_FIELDS };

export const QUICK_MATCH_CONCURRENCY = 3;

export function startBatchQuickMatch(
  host: BatchJobHost,
  bookIds: string[],
  options: BatchQuickMatchOptions = {}
): BatchJobState {
  const resolvedOptions = {
    region: (options.region ?? 'us') as AudibleRegion,
    provider: options.provider ?? 'auto',
    overwriteFieldList:
      (options.overwriteFields ?? false)
        ? Array.from(options.overwriteFieldList ?? QUICK_MATCH_OVERWRITE_FIELDS)
        : ([] as QuickMatchOverwriteField[]),
    overwriteCover: options.overwriteCover ?? false,
    skipMatched: options.skipMatched ?? true,
    skipIfAsin: options.skipIfAsin ?? false,
    writeSidecar: options.writeSidecar ?? true,
    excludeTranslators: options.excludeTranslators ?? true,
    hardcoverToken: options.hardcoverToken,
  };

  return host.launchQueueableJob(
    'quick_match',
    bookIds,
    resolvedOptions,
    (jobId, queue, signal) => {
      const audibleRateLimitGate = createAudibleRateLimitGate();
      const activeStages = new Map<string, string>();
      const syncQuickMatchStage = (overrideStage?: string) => {
        const current = host.getJobRef(jobId);
        if (!current) return;
        if (overrideStage) {
          host.applyBookTelemetry(current, { stage: overrideStage });
          return;
        }
        const firstStage = activeStages.values().next().value as string | undefined;
        if (!firstStage) return;
        const count = activeStages.size;
        host.applyBookTelemetry(current, {
          stage: count > 1 ? `${firstStage} (${count} active)` : firstStage,
        });
      };

      return host.runSequentialJob(
        jobId,
        queue,
        async (bookId, book, jobSignal, itemOptions) => {
          const {
            region,
            provider,
            overwriteFieldList,
            overwriteCover,
            skipMatched,
            skipIfAsin,
            writeSidecar,
            excludeTranslators,
            hardcoverToken,
          } = itemOptions;
          const overwriteFieldSet = new Set<QuickMatchOverwriteField>(
            Array.isArray(overwriteFieldList) ? overwriteFieldList : []
          );
          const canOverwrite = (field: QuickMatchOverwriteField): boolean =>
            overwriteFieldSet.has(field);

          if (jobSignal.aborted) {
            throw createAbortError('Quick match cancelled');
          }

          if (!book || book.missingAt !== null) {
            return { status: 'failed', message: 'Book not found or missing' };
          }
          if (book.trashedAt !== null) {
            return { status: 'failed', message: 'Book is in the recycle bin' };
          }

          if (skipMatched && isBookMatched(book)) {
            const sourceLabel = book.matchedSource
              ? formatMatchSourceLabel(book.matchedSource)
              : null;
            const methodLabel =
              book.matchedMethod === 'quick'
                ? 'Quick Match'
                : book.matchedMethod === 'manual'
                  ? 'Manual Match'
                  : null;
            const detail = [sourceLabel, methodLabel].filter(Boolean).join(' · ');
            return {
              status: 'skipped',
              message: detail ? `Already matched (${detail})` : 'Already matched',
              details: buildItemDetails([
                sourceLabel && { label: 'Existing source', value: sourceLabel },
                book.asin && { label: 'ASIN', value: book.asin, mono: true },
              ]),
            };
          }

          if (skipIfAsin && book.asin && book.asin.trim().length > 0) {
            return {
              status: 'skipped',
              message: `Already has ASIN (${book.asin})`,
              details: buildItemDetails([
                { label: 'ASIN', value: book.asin, mono: true },
                book.matchedSource && {
                  label: 'Existing source',
                  value: formatMatchSourceLabel(book.matchedSource),
                },
              ]),
            };
          }

          const existingRel = loadBookRelationsMap(host.db, [bookId]).get(bookId);
          const existingAuthors =
            existingRel && existingRel.authors.length > 0
              ? existingRel.authors.map((a) => a.name)
              : splitNames(book.author);
          const existingNarrators =
            existingRel && existingRel.narrators.length > 0
              ? existingRel.narrators.map((n) => n.name)
              : splitNames(book.narrator);
          const existingSeries: SeriesEntryInput[] =
            existingRel && existingRel.seriesList.length > 0
              ? existingRel.seriesList.map((s) => ({ name: s.name, sequence: s.sequence }))
              : book.series
                ? [{ name: book.series, sequence: book.seriesIndex }]
                : [];

          const bookTracks = host.db
            .select({ filename: tracks.filename })
            .from(tracks)
            .where(and(eq(tracks.bookId, bookId), isNull(tracks.missingAt)))
            .orderBy(asc(tracks.trackIndex))
            .all();
          const trackFilenames = bookTracks.map((t) => t.filename);
          const hasEbook =
            bookTracks.length === 0
              ? Boolean(
                  host.db
                    .select({ bookId: bookEbooks.bookId })
                    .from(bookEbooks)
                    .where(eq(bookEbooks.bookId, bookId))
                    .get()
                )
              : false;
          const isEbookOnly = bookTracks.length === 0 && hasEbook;

          const matchInput: QuickMatchBookInput = {
            title: book.title,
            subtitle: book.subtitle,
            author: book.author,
            authors: existingAuthors,
            narrator: isEbookOnly ? null : book.narrator,
            narrators: isEbookOnly ? [] : existingNarrators,
            language: book.language,
            series: book.series,
            seriesIndex: book.seriesIndex,
            seriesList: existingSeries,
            publishedYear: book.publishedYear,
            durationSec: isEbookOnly ? null : book.durationSec,
            dramatized: book.dramatized,
            asin: book.asin,
            relativePath: book.relativePath,
            primaryTrackFilename: trackFilenames[0] ?? null,
            trackFilenames,
          };

          const fetchFn = host.getFetchFn();
          const autoMatchSettings = getAutoMatchSettings(host.db);
          let match: Awaited<ReturnType<typeof runAutoMatchForBook>>['match'] = null;
          let confidence: number | null = null;
          let remoteCover: { bytes: Uint8Array; ext: '.jpg' | '.png' | '.webp' } | null = null;
          try {
            const autoMatchResult = await runAutoMatchForBook({
              input: matchInput,
              region,
              fetchFn,
              signal: jobSignal,
              abortMessage: 'Quick match cancelled',
              isbn: book.isbn,
              mediaType: isEbookOnly ? 'ebook' : 'audiobook',
              googleBooksApiKey: getGoogleBooksApiKey(host.db, host.config).apiKey ?? undefined,
              hardcoverToken,
              provider,
              autoMatchSettings,
              audibleRateLimitGate,
              onStatus: (detail) => {
                activeStages.set(bookId, detail);
                syncQuickMatchStage();
              },
              onAudibleRateLimitWait: ({ waitMs }) => {
                const waitSec = Math.max(1, Math.ceil(waitMs / 1000));
                syncQuickMatchStage(`Rate limited by Audible — waiting ${waitSec}s…`);
              },
              onBeforeEnrich: () => {
                activeStages.set(bookId, 'Fetching metadata details');
                syncQuickMatchStage();
              },
            });
            match = autoMatchResult.match;
            confidence = autoMatchResult.confidence;

            if (jobSignal.aborted) {
              throw createAbortError('Quick match cancelled');
            }

            if (!match) {
              return {
                status: 'skipped',
                message:
                  provider === 'audible'
                    ? 'No confident Audible match found'
                    : 'No confident match found across providers',
                details: buildItemDetails([
                  { label: 'Provider', value: provider },
                  { label: 'Region', value: region.toUpperCase() },
                  confidence != null && {
                    label: 'Best score',
                    value: `${Math.round(confidence)}%`,
                    tone: 'warning',
                  },
                ]),
              };
            }

            // Fetch remote cover image BEFORE mutating the DB so cancelling mid-download
            // leaves the in-flight book completely untouched.
            if (match.coverUrl && (overwriteCover || !book.coverPath)) {
              activeStages.set(bookId, 'Downloading cover artwork');
              syncQuickMatchStage();
              try {
                remoteCover =
                  match.source === 'audible' || match.source === 'audnexus'
                    ? await fetchAudibleCoverImage(match.coverUrl, fetchFn, jobSignal)
                    : await fetchRemoteImage(match.coverUrl, fetchFn, jobSignal);
              } catch (err) {
                if (jobSignal.aborted) throw err;
                // Don't fail the metadata match if only cover download fails
              }
            }
          } finally {
            activeStages.delete(bookId);
            syncQuickMatchStage();
          }

          if (jobSignal.aborted) {
            throw createAbortError('Quick match cancelled');
          }

          const pickText = (
            current: string | null,
            incoming: string | null | undefined,
            shouldOverwrite: boolean
          ): string | null => {
            const cleanIncoming =
              typeof incoming === 'string' && incoming.trim().length > 0 ? incoming : null;
            const cleanCurrent =
              typeof current === 'string' && current.trim().length > 0 ? current : null;
            // Never erase a populated DB value with null/empty data from sparse fallback providers
            if (!cleanIncoming) return cleanCurrent;
            if (shouldOverwrite) return cleanIncoming;
            return cleanCurrent ?? cleanIncoming;
          };

          const incomingAsin =
            typeof match.asin === 'string' && match.asin.trim().length > 0
              ? match.asin.trim()
              : null;
          const incomingTitle =
            typeof match.title === 'string' && match.title.trim().length > 0 ? match.title : null;
          const incomingAuthors = normalizeAuthorNames(
            excludeTranslators ? filterTranslatorAuthors(match.authors) : match.authors
          );
          const incomingSeries: SeriesEntryInput[] = match.seriesList.map((s) => ({
            name: s.name,
            sequence: s.sequence ?? null,
          }));
          const incomingGenres = normalizeStringList(match.genres);
          const incomingTags = normalizeStringList(match.tags);

          const nowIso = new Date().toISOString();
          let beforeBookForHistory = book;
          let bookDeletedDuringMatch = false;
          let siblingBookIds: string[] = [];
          const tx = host.sqlite.transaction(() => {
            const liveBook = host.db.select().from(books).where(eq(books.id, bookId)).get();
            if (!liveBook || liveBook.missingAt !== null || liveBook.trashedAt !== null) {
              bookDeletedDuringMatch = true;
              return;
            }
            beforeBookForHistory = liveBook;

            const liveRel = loadBookRelationsMap(host.db, [bookId]).get(bookId);
            const liveAuthors =
              liveRel && liveRel.authors.length > 0
                ? liveRel.authors.map((a) => a.name)
                : existingAuthors;
            const liveNarrators =
              liveRel && liveRel.narrators.length > 0
                ? liveRel.narrators.map((n) => n.name)
                : existingNarrators;
            const liveSeries: SeriesEntryInput[] =
              liveRel && liveRel.seriesList.length > 0
                ? liveRel.seriesList.map((s) => ({ name: s.name, sequence: s.sequence }))
                : existingSeries;
            const liveGenres = parseStringListJson(liveBook.genresJson);
            const liveTags = parseStringListJson(liveBook.tagsJson);

            const isAuthoritativeAudible =
              match.source === 'audible' || match.source === 'audnexus';
            const nextTitle =
              canOverwrite('title') && incomingTitle ? incomingTitle : liveBook.title;
            const nextSubtitle =
              canOverwrite('subtitle') && isAuthoritativeAudible
                ? match.subtitle && match.subtitle.trim().length > 0
                  ? match.subtitle
                  : null
                : pickText(liveBook.subtitle, match.subtitle, canOverwrite('subtitle'));
            const nextAuthors =
              incomingAuthors.length > 0 && (canOverwrite('authors') || liveAuthors.length === 0)
                ? incomingAuthors
                : liveAuthors;
            const nextNarrators =
              match.narrators.length > 0 &&
              (canOverwrite('narrators') || liveNarrators.length === 0)
                ? match.narrators
                : liveNarrators;
            const nextSeries: SeriesEntryInput[] =
              incomingSeries.length > 0 && (canOverwrite('series') || liveSeries.length === 0)
                ? incomingSeries
                : liveSeries;
            const nextPublisher = pickText(
              liveBook.publisher,
              match.publisher,
              canOverwrite('publisher')
            );
            const nextDescription = pickText(
              liveBook.description,
              match.description,
              canOverwrite('description')
            );
            const nextPublishedYear =
              match.publishedYear != null &&
              (canOverwrite('published') || liveBook.publishedYear == null)
                ? match.publishedYear
                : liveBook.publishedYear;
            const nextPublishedDate = pickText(
              liveBook.publishedDate,
              match.publishedDate,
              canOverwrite('published')
            );
            const nextGenres =
              incomingGenres.length > 0 && (canOverwrite('genres') || liveGenres.length === 0)
                ? incomingGenres
                : liveGenres;
            const nextTags =
              incomingTags.length > 0 && (canOverwrite('tags') || liveTags.length === 0)
                ? incomingTags
                : liveTags;
            const nextLanguage = pickText(
              liveBook.language,
              match.language,
              canOverwrite('language')
            );
            const nextAsin = pickText(liveBook.asin, incomingAsin, canOverwrite('asin'));
            const nextIsbn = pickText(liveBook.isbn, match.isbn, canOverwrite('isbn'));
            const pickBool = (
              current: boolean,
              incoming: boolean | null | undefined,
              shouldOverwrite: boolean
            ): boolean => {
              if (incoming === null || incoming === undefined) return current;
              return shouldOverwrite ? incoming : current || incoming;
            };
            const nextExplicit = pickBool(
              liveBook.explicit,
              match.explicit,
              canOverwrite('explicit')
            );
            const nextAbridged = pickBool(
              liveBook.abridged,
              match.abridged,
              canOverwrite('abridged')
            );
            const nextDramatized = pickBool(
              liveBook.dramatized,
              match.dramatized,
              canOverwrite('dramatized')
            );

            const summaries = syncBookRelations(
              host.db,
              bookId,
              {
                authors: nextAuthors,
                narrators: nextNarrators,
                series: nextSeries,
              },
              nowIso,
              {
                updateEntityCasing: {
                  authors: canOverwrite('authors'),
                  narrators: canOverwrite('narrators'),
                  series: canOverwrite('series'),
                },
              }
            );
            siblingBookIds = summaries.siblingBookIds;

            host.db
              .update(books)
              .set({
                title: nextTitle,
                subtitle: nextSubtitle,
                author: summaries.authorSummary,
                narrator: summaries.narratorSummary,
                series: summaries.seriesSummary,
                seriesIndex: summaries.seriesIndexSummary,
                publisher: nextPublisher,
                description: nextDescription,
                publishedYear: nextPublishedYear,
                publishedDate: nextPublishedDate,
                genresJson: serializeStringListJson(nextGenres),
                tagsJson: serializeStringListJson(nextTags),
                language: nextLanguage,
                asin: nextAsin,
                isbn: nextIsbn,
                explicit: nextExplicit,
                abridged: nextAbridged,
                dramatized: nextDramatized,
                matchedSource: match.source === 'audnexus' ? 'audible' : match.source,
                matchedSourceUrl: normalizeMatchSourceUrl(match.sourceUrl),
                matchedMethod: 'quick',
                matchedAt: nowIso,
                metadataUpdatedAt: nowIso,
                ...(match.rating != null && match.rating > 0
                  ? {
                      rating: match.rating,
                      ratingCount: match.ratingCount ?? null,
                      ratingSource: match.source === 'audnexus' ? 'audible' : match.source,
                      ratingCheckedAt: nowIso,
                    }
                  : {}),
                updatedAt: nowIso,
              })
              .where(eq(books.id, bookId))
              .run();

            cleanupOrphanedEntities(host.db);
          });
          tx();
          if (bookDeletedDuringMatch) {
            return { status: 'failed', message: 'Book was removed or trashed during quick match' };
          }

          if (siblingBookIds.length > 0) {
            await syncBookSidecars(host, siblingBookIds);
          }

          const updatedBook = host.db.select().from(books).where(eq(books.id, bookId)).get()!;

          if (writeSidecar) {
            await syncBookSidecars(host, [bookId]);
          }

          if (remoteCover) {
            try {
              await activateBookCoverFromBytes({
                deps: host,
                book: {
                  ...updatedBook,
                  coverPath: book.coverPath,
                  coverHash: book.coverHash,
                },
                imageBytes: remoteCover.bytes,
                ext: remoteCover.ext,
                tempPrefix: 'batch-match-cover',
                writeSidecar: true,
                emitEvent: true,
              });
            } catch {
              // Cover activation is best-effort during batch quick-match
            }
          }

          const finalMatchedBook = host.db.select().from(books).where(eq(books.id, bookId)).get();
          if (finalMatchedBook) {
            recordBookDiff(host.db, {
              before: beforeBookForHistory,
              after: finalMatchedBook,
              action: 'match',
              source: match.source === 'audnexus' ? 'audible' : match.source,
            });
          }

          if (host.config.NODE_ENV !== 'test') {
            await sleepAbortable(150, jobSignal);
          }

          const firstSeries = match.seriesList?.[0];
          const seriesText = firstSeries
            ? firstSeries.sequence
              ? `${firstSeries.name} #${firstSeries.sequence}`
              : firstSeries.name
            : null;
          const matchedId = match.asin || match.externalId;
          return {
            status: 'succeeded',
            message: matchedId
              ? `Matched "${match.title}" (${matchedId})`
              : `Matched "${match.title}"`,
            details: buildItemDetails([
              { label: 'Matched', value: match.title, fullWidth: true },
              {
                label: 'Provider',
                value: `${formatMatchSourceLabel(match.source)}${region ? ` (${region.toUpperCase()})` : ''}`,
              },
              (match.asin || match.externalId) && {
                label: 'ID',
                value: match.asin || match.externalId || '',
                mono: true,
              },
              confidence != null && {
                label: 'Confidence',
                value: `${Math.round(confidence)}%`,
                tone: 'positive',
              },
              match.authors &&
                match.authors.length > 0 && {
                  label: 'Authors',
                  value: match.authors.join(', '),
                },
              seriesText && { label: 'Series', value: seriesText },
              match.rating != null &&
                match.rating > 0 && {
                  label: 'Rating',
                  value: `${match.rating.toFixed(1)}★${match.ratingCount ? ` (${match.ratingCount.toLocaleString()})` : ''}`,
                },
              { label: 'Cover', value: remoteCover ? 'Updated' : 'Unchanged' },
              writeSidecar && { label: 'Sidecar', value: 'Wrote metadata.json' },
            ]),
          };
        },
        'book_updated',
        signal,
        { notifyPerItem: true, concurrency: QUICK_MATCH_CONCURRENCY }
      );
    },
    {
      conflictingKinds: [
        'organize',
        'move_library',
        'batch_delete',
        'convert',
        'rescan',
        'embed',
        'import',
        'recycle_delete',
        'recycle_restore',
        'prune_missing',
        'merge_authors',
        'merge_narrators',
        'backup',
        'backup_restore',
      ],
      requiresNoAnyScan: true,
    }
  );
}

export function applyAudibleSeriesRatingsToOwnedBooks(
  db: BatchJobHost['db'],
  audibleBooks: ReadonlyArray<{
    asin?: string | null;
    rating?: number | null;
    ratingCount?: number | null;
  }>,
  ownedBooks: ReadonlyArray<{ id: string; asin?: string | null; rating?: number | null }>,
  options: { onlyMissing?: boolean; updatedBookIds?: Set<string> } = {}
): number {
  const byAsin = new Map<string, { rating: number; ratingCount: number | null }>();
  for (const item of audibleBooks) {
    const asin = item.asin?.trim().toUpperCase();
    if (!asin || item.rating == null || item.rating <= 0) continue;
    if (!byAsin.has(asin)) {
      byAsin.set(asin, { rating: item.rating, ratingCount: item.ratingCount ?? null });
    }
  }
  if (byAsin.size === 0) return 0;

  let updated = 0;
  const now = new Date().toISOString();
  for (const book of ownedBooks) {
    if (options.onlyMissing && book.rating != null && book.rating > 0) continue;
    const asin = book.asin?.trim().toUpperCase();
    if (!asin) continue;
    const match = byAsin.get(asin);
    if (!match) continue;
    db.update(books)
      .set({
        rating: match.rating,
        ratingCount: match.ratingCount,
        ratingSource: 'audible',
        ratingCheckedAt: now,
        updatedAt: now,
      })
      .where(eq(books.id, book.id))
      .run();
    if (options.updatedBookIds instanceof Set) {
      options.updatedBookIds.add(book.id);
    }
    updated++;
  }
  return updated;
}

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

          const authorCounts = new Map<string, number>();
          for (const row of ownedRows) {
            const a = row.book.author?.split(',')[0]?.trim();
            if (a) authorCounts.set(a, (authorCounts.get(a) ?? 0) + 1);
          }
          let primaryAuthor: string | null = null;
          let bestCount = 0;
          for (const [name, count] of authorCounts) {
            if (count > bestCount) {
              bestCount = count;
              primaryAuthor = name;
            }
          }
          if (!primaryAuthor && seriesRow.trackedAuthorHint?.trim()) {
            primaryAuthor = seriesRow.trackedAuthorHint.trim();
          }

          const preferredLanguage = inferPreferredLanguage(
            ownedRows.map((r) => r.book.language),
            itemOptions.region
          );

          const currentForSeriesSearch = host.getJobRef(jobId);
          if (currentForSeriesSearch && currentForSeriesSearch.currentBookId === seriesId) {
            host.applyBookTelemetry(currentForSeriesSearch, {
              stage: 'Searching Audible catalog',
              bookFraction: 0.35,
            });
          }

          const fetchFn = host.getFetchFn();
          const audibleBooks = await searchAudibleSeriesBooks({
            seriesName: seriesRow.name,
            author: primaryAuthor,
            region: itemOptions.region,
            language: preferredLanguage,
            fetchFn,
            signal: jobSignal,
          });
          if (jobSignal.aborted) {
            throw createAbortError('Series Audible check cancelled');
          }

          const missing = filterMissingAudibleSeriesBooks(
            audibleBooks,
            ownedRows.map((r) => ({
              asin: r.book.asin,
              sequence: r.sequence,
              title: r.book.title,
            }))
          );
          const releasedCount = countReleasedMissingBooks(missing);
          const now = new Date().toISOString();

          let ratingsUpdated = 0;
          if (itemOptions.updateOwnedRatings) {
            const localUpdatedIds = new Set<string>();
            ratingsUpdated = applyAudibleSeriesRatingsToOwnedBooks(
              host.db,
              audibleBooks,
              ownedRows.map((r) => r.book),
              {
                onlyMissing: itemOptions.onlyMissingRatings,
                updatedBookIds: localUpdatedIds,
              }
            );
            if (localUpdatedIds.size > 0) {
              if (itemOptions.updatedRatingBookIds) {
                for (const bid of localUpdatedIds) itemOptions.updatedRatingBookIds.add(bid);
              }
              await syncBookSidecars(host, Array.from(localUpdatedIds));
            }
          }

          host.db
            .update(series)
            .set({
              audibleMissingCount: releasedCount,
              audibleMissingJson: JSON.stringify(missing),
              audibleCheckedAt: now,
              audibleCheckedRegion: itemOptions.region,
              updatedAt: now,
            })
            .where(eq(series.id, seriesId))
            .run();

          let hardcoverAdded = 0;
          const hardcoverToken =
            itemOptions.hardcoverToken ?? getAnyAdminHardcoverToken(host.db, host.config);
          if (hardcoverToken) {
            hardcoverAdded = await syncHardcoverTrackedBooksForSeries({
              db: host.db,
              seriesName: seriesRow.name,
              authorHint: primaryAuthor,
              libraryId: resolveSeriesTrackedLibraryId(
                seriesRow.trackedLibraryId,
                ownedRows.map((r) => r.book.libraryId)
              ),
              region: itemOptions.region,
              hardcoverToken,
              ownedBooks: ownedRows.map((r) => ({
                asin: r.book.asin,
                sequence: r.sequence,
                title: r.book.title,
              })),
              audibleMissingBooks: missing,
              fetchFn,
              signal: jobSignal,
              nowIso: now,
            });
          }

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

          const unreleasedCount = Math.max(0, missing.length - releasedCount);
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
    {
      conflictingKinds: [
        'merge_authors',
        'merge_narrators',
        'batch_delete',
        'recycle_restore',
        'recycle_delete',
        'prune_missing',
        'backup',
        'backup_restore',
      ],
    }
  );
}

export function startBatchCheckAuthorsAudible(
  host: BatchJobHost,
  authorIds: string[],
  options: { region?: AudibleRegion; onlyUnchecked?: boolean } = {}
): BatchJobState {
  const resolvedOptions = {
    region: (options.region ?? 'us') as AudibleRegion,
    onlyUnchecked: options.onlyUnchecked ?? false,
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
              bookId: books.id,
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

          const relMap = loadBookRelationsMap(
            host.db,
            ownedRows.map((b) => b.bookId)
          );

          const preferredLanguage = inferPreferredLanguage(
            ownedRows.map((b) => b.language),
            itemOptions.region
          );

          const currentForAuthorSearch = host.getJobRef(jobId);
          if (currentForAuthorSearch && currentForAuthorSearch.currentBookId === authorId) {
            host.applyBookTelemetry(currentForAuthorSearch, {
              stage: 'Searching Audible catalog',
              bookFraction: 0.35,
            });
          }

          const fetchFn = host.getFetchFn();
          const audibleBooks = await searchAudibleAuthorBooks({
            authorName: authorRow.name,
            region: itemOptions.region,
            language: preferredLanguage,
            fetchFn,
            signal: jobSignal,
          });
          if (jobSignal.aborted) {
            throw createAbortError('Author Audible check cancelled');
          }

          const ownedForFilter = ownedRows.map((b) => ({
            asin: b.asin,
            title: b.title,
            series: (relMap.get(b.bookId)?.seriesList ?? []).map((s) => ({
              name: s.name,
              sequence: s.sequence,
            })),
          }));

          const missing = filterMissingAudibleAuthorBooks(audibleBooks, ownedForFilter);
          const unmonitoredKeys = loadUnmonitoredMissingKeySet(host.db);
          const releasedCount = countMonitoredReleasedMissingBooks(missing, unmonitoredKeys);
          const now = new Date().toISOString();

          host.db
            .update(authors)
            .set({
              audibleMissingCount: releasedCount,
              audibleMissingJson: JSON.stringify(missing),
              audibleCheckedAt: now,
              audibleCheckedRegion: itemOptions.region,
              updatedAt: now,
            })
            .where(eq(authors.id, authorId))
            .run();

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
    {
      conflictingKinds: [
        'merge_authors',
        'merge_narrators',
        'batch_delete',
        'recycle_restore',
        'recycle_delete',
        'prune_missing',
        'backup',
        'backup_restore',
      ],
    }
  );
}

export function startBatchCheckNarratorsAudible(
  host: BatchJobHost,
  narratorIds: string[],
  options: { region?: AudibleRegion; onlyUnchecked?: boolean } = {}
): BatchJobState {
  const resolvedOptions = {
    region: (options.region ?? 'us') as AudibleRegion,
    onlyUnchecked: options.onlyUnchecked ?? false,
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
              bookId: books.id,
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

          const relMap = loadBookRelationsMap(
            host.db,
            ownedRows.map((b) => b.bookId)
          );

          const preferredLanguage = inferPreferredLanguage(
            ownedRows.map((b) => b.language),
            itemOptions.region
          );

          const currentForNarratorSearch = host.getJobRef(jobId);
          if (currentForNarratorSearch && currentForNarratorSearch.currentBookId === narratorId) {
            host.applyBookTelemetry(currentForNarratorSearch, {
              stage: 'Searching Audible catalog',
              bookFraction: 0.35,
            });
          }

          const fetchFn = host.getFetchFn();
          const audibleBooks = await searchAudibleNarratorBooks({
            narratorName: narratorRow.name,
            region: itemOptions.region,
            language: preferredLanguage,
            fetchFn,
            signal: jobSignal,
          });
          if (jobSignal.aborted) {
            throw createAbortError('Narrator Audible check cancelled');
          }

          // Mirror single-narrator refresh: exclude exact owned ASINs across the entire library
          // while allowing alternate-narrator editions to surface.
          const allLibraryAsins = host.db
            .select({ asin: books.asin })
            .from(books)
            .where(and(isNull(books.missingAt), isNull(books.trashedAt)))
            .all()
            .map((r) => r.asin)
            .filter((a): a is string => Boolean(a));

          const ownedForFilter = [
            ...ownedRows.map((b) => ({
              asin: b.asin,
              title: b.title,
              series: (relMap.get(b.bookId)?.seriesList ?? []).map((s) => ({
                name: s.name,
                sequence: s.sequence,
              })),
            })),
            ...allLibraryAsins.map((asin) => ({
              asin,
              title: '',
              series: [] as Array<{ name: string; sequence: string | null }>,
            })),
          ];

          const missing = filterMissingAudibleAuthorBooks(audibleBooks, ownedForFilter);
          const unmonitoredKeys = loadUnmonitoredMissingKeySet(host.db);
          const releasedCount = countMonitoredReleasedMissingBooks(missing, unmonitoredKeys);
          const now = new Date().toISOString();

          host.db
            .update(narrators)
            .set({
              audibleMissingCount: releasedCount,
              audibleMissingJson: JSON.stringify(missing),
              audibleCheckedAt: now,
              audibleCheckedRegion: itemOptions.region,
              updatedAt: now,
            })
            .where(eq(narrators.id, narratorId))
            .run();

          const unreleasedCount = Math.max(0, missing.length - releasedCount);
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
              unreleasedCount > 0 && {
                label: 'Upcoming',
                value: String(unreleasedCount),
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
    {
      conflictingKinds: [
        'merge_authors',
        'merge_narrators',
        'batch_delete',
        'recycle_restore',
        'recycle_delete',
        'prune_missing',
        'backup',
        'backup_restore',
      ],
    }
  );
}

export function startBatchMatchAuthors(
  host: BatchJobHost,
  authorIds: string[],
  options: BatchMatchAuthorsOptions = {}
): BatchJobState {
  const resolvedOptions = {
    region: (options.region ?? 'us') as AudibleRegion,
    overwriteImage: options.overwriteImage ?? false,
    overwriteBio: options.overwriteBio ?? false,
  };

  return host.launchQueueableJob(
    'match_authors',
    authorIds,
    resolvedOptions,
    (jobId, queue, signal) =>
      host.runSequentialAuthorJob(
        jobId,
        queue,
        async (authorId, author, jobSignal, itemOptions) => {
          const { region, overwriteImage, overwriteBio } = itemOptions;
          if (jobSignal.aborted) {
            throw createAbortError('Author match cancelled');
          }

          if (!author) {
            return { status: 'failed', message: 'Author not found' };
          }

          const needImage = overwriteImage || !author.imagePath;
          const needBio = overwriteBio || !author.bio?.trim();

          if (!needImage && !needBio) {
            return { status: 'skipped', message: 'Already has photo and bio' };
          }

          const currentForAudnexus = host.getJobRef(jobId);
          if (currentForAudnexus && currentForAudnexus.currentBookId === authorId) {
            host.applyBookTelemetry(currentForAudnexus, {
              stage: 'Searching Audnexus authors',
              bookFraction: 0.3,
            });
          }

          const fetchFn = host.getFetchFn();
          const candidates = await searchAudnexusAuthors(
            { name: author.name, region },
            fetchFn,
            jobSignal
          );
          if (jobSignal.aborted) {
            throw createAbortError('Author match cancelled');
          }
          const match = pickBestAudnexusAuthorMatch(author.name, candidates, needImage, needBio);

          if (!match) {
            return { status: 'skipped', message: 'No confident Audnexus match found' };
          }

          let nextImagePath = author.imagePath;
          let nextImageHash = author.imageHash;
          let imageUpdated = false;
          let imageError: string | null = null;

          if (needImage && match.imageUrl) {
            const currentForPortrait = host.getJobRef(jobId);
            if (currentForPortrait && currentForPortrait.currentBookId === authorId) {
              host.applyBookTelemetry(currentForPortrait, {
                stage: 'Downloading author portrait',
                bookFraction: 0.65,
              });
            }
            try {
              const remote = await fetchRemoteImage(match.imageUrl, fetchFn, jobSignal);
              if (jobSignal.aborted) {
                throw createAbortError('Author match cancelled');
              }
              const tempPath = join(
                tmpdir(),
                `batch-author-${authorId}-${Date.now()}${remote.ext}`
              );
              try {
                writeFileSync(tempPath, remote.bytes);
                const relImagePath = `authors/${authorId}.jpg`;
                const destPath = join(host.config.coversDir, relImagePath);
                const resized = await extractAndResizeCover(tempPath, destPath, jobSignal);
                if (resized) {
                  invalidateCoverThumbnail(host.config.coversDir, `author-${authorId}`);
                  nextImagePath = relImagePath;
                  const meta = inspectImageFile(destPath);
                  nextImageHash = meta ? toCoverHashToken(meta.sha256) : null;
                  imageUpdated = true;
                } else {
                  imageError = 'Portrait image could not be processed';
                }
              } finally {
                rmSync(tempPath, { force: true });
              }
            } catch (err) {
              if (isAbortError(err) || jobSignal.aborted) {
                throw createAbortError('Author match cancelled');
              }
              imageError = err instanceof Error ? err.message : 'Failed to download portrait';
            }
          }

          if (jobSignal.aborted) {
            throw createAbortError('Author match cancelled');
          }

          let nextBio = author.bio;
          let bioUpdated = false;
          if (needBio && match.description) {
            nextBio = match.description;
            bioUpdated = true;
          }

          if (!imageUpdated && !bioUpdated) {
            if (imageError) {
              return { status: 'failed', message: imageError };
            }
            return { status: 'skipped', message: 'Match had no new photo or bio' };
          }

          const nowIso = new Date().toISOString();
          host.db
            .update(authors)
            .set({
              bio: nextBio,
              imagePath: nextImagePath,
              imageHash: nextImageHash,
              updatedAt: nowIso,
            })
            .where(eq(authors.id, authorId))
            .run();

          if (host.config.NODE_ENV !== 'test') {
            await sleepAbortable(150, jobSignal);
          }

          const parts: string[] = [];
          if (imageUpdated) parts.push('photo');
          if (bioUpdated) parts.push('bio');
          return {
            status: 'succeeded',
            message: `Updated ${parts.join(' & ')} (${match.asin})`,
            details: buildItemDetails([
              { label: 'ASIN', value: match.asin, mono: true },
              { label: 'Region', value: region.toUpperCase() },
              {
                label: 'Photo',
                value: imageUpdated ? 'Updated' : imageError ? 'Failed' : 'Unchanged',
                tone: imageUpdated ? 'positive' : imageError ? 'warning' : 'default',
              },
              {
                label: 'Bio',
                value: bioUpdated ? 'Updated' : 'Unchanged',
                tone: bioUpdated ? 'positive' : 'default',
              },
              imageError && {
                label: 'Warning',
                value: imageError,
                tone: 'warning',
                fullWidth: true,
              },
            ]),
          };
        },
        signal
      ),
    {
      conflictingKinds: ['merge_authors', 'merge_narrators', 'backup', 'backup_restore'],
    }
  );
}
