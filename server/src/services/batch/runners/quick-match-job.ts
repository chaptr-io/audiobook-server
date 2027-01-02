import { and, asc, eq, isNull } from 'drizzle-orm';
import { bookEbooks, books, tracks } from '../../../db/schema';
import { getAutoMatchSettings, getGoogleBooksApiKey } from '../../../lib/app-settings';
import {
  type AudibleRegion,
  createAudibleRateLimitGate,
  fetchAudibleCoverImage,
  fetchRemoteImage,
} from '../../../lib/audible';
import type { QuickMatchBookInput } from '../../../lib/audible-match';
import { runAutoMatchForBook } from '../../../lib/auto-match';
import { createAbortError } from '../../../lib/ffprobe';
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
import { activateBookCoverFromBytes } from '../../book-cover-service';
import { recordBookDiff } from '../../book-history';
import type { BatchJobState } from '../../events';
import {
  cleanupOrphanedEntities,
  loadBookRelationsMap,
  type SeriesEntryInput,
  splitNames,
  syncBookRelations,
} from '../../relations';
import { syncBookSidecars } from '../../sidecar-sync';
import { buildItemDetails } from '../result-details';
import {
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
