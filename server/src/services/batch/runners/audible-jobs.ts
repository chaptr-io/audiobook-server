import { rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { authors, bookAuthors, bookSeries, books, series, tracks } from '../../../db/schema';
import {
  type AudibleBookMatch,
  type AudibleRegion,
  countReleasedMissingBooks,
  enrichAudibleCandidate,
  fetchAudibleCoverImage,
  fetchRemoteImage,
  filterMissingAudibleAuthorBooks,
  filterMissingAudibleSeriesBooks,
  inferPreferredLanguage,
  searchAudibleAuthorBooks,
  searchAudibleCatalog,
  searchAudibleSeriesBooks,
  searchAudnexusAuthors,
} from '../../../lib/audible';
import {
  buildQuickMatchSearchQueries,
  pickBestAudibleMatch,
  type QuickMatchBookInput,
  scoreAudibleCandidate,
} from '../../../lib/audible-match';
import { invalidateCoverThumbnail } from '../../../lib/cover-thumbs';
import { createAbortError, extractAndResizeCover, isAbortError } from '../../../lib/ffprobe';
import { inspectImageFile } from '../../../lib/image-info';
import { formatMatchSourceLabel, isBookMatched } from '../../../lib/match-status';
import { searchExternalMetadataProvider } from '../../../lib/metadata-providers';
import {
  filterTranslatorAuthors,
  normalizeAuthorNames,
  normalizeStringList,
  parseStringListJson,
  serializeStringListJson,
} from '../../../lib/metadata-utils';
import { toCoverHashToken } from '../../../lib/serializers';
import {
  resolveSidecarMetadataPath,
  writeSidecarCover,
  writeSidecarMetadata,
} from '../../../lib/sidecar';
import { syncBookSidecars } from '../../../routes/browse/shared';
import { recordBookDiff } from '../../book-history';
import type { BatchJobState } from '../../events';
import { getBookRootDir } from '../../libraries';
import {
  cleanupOrphanedEntities,
  loadBookRelationsMap,
  type SeriesEntryInput,
  splitNames,
  syncBookRelations,
} from '../../relations';
import { pickBestAudnexusAuthorMatch } from '../author-match';
import {
  type BatchMatchAuthorsOptions,
  type BatchQuickMatchOptions,
  QUICK_MATCH_OVERWRITE_FIELDS,
  type QuickMatchOverwriteField,
  sleepAbortable,
} from '../types';
import type { BatchJobHost } from './host';

export { QUICK_MATCH_OVERWRITE_FIELDS };

export function startBatchQuickMatch(
  host: BatchJobHost,
  bookIds: string[],
  options: BatchQuickMatchOptions = {}
): BatchJobState {
  const resolvedOptions = {
    region: (options.region ?? 'us') as AudibleRegion,
    provider: options.provider ?? 'auto',
    overwriteFieldSet: new Set<QuickMatchOverwriteField>(
      (options.overwriteFields ?? false)
        ? (options.overwriteFieldList ?? QUICK_MATCH_OVERWRITE_FIELDS)
        : []
    ),
    overwriteCover: options.overwriteCover ?? false,
    skipMatched: options.skipMatched ?? true,
    skipIfAsin: options.skipIfAsin ?? false,
    writeSidecar: options.writeSidecar ?? true,
    excludeTranslators: options.excludeTranslators ?? true,
  };

  return host.launchQueueableJob('quick_match', bookIds, resolvedOptions, (jobId, queue, signal) =>
    host.runSequentialJob(
      jobId,
      queue,
      async (bookId, book, jobSignal, itemOptions) => {
        const {
          region,
          provider,
          overwriteFieldSet,
          overwriteCover,
          skipMatched,
          skipIfAsin,
          writeSidecar,
          excludeTranslators,
        } = itemOptions;
        const canOverwrite = (field: QuickMatchOverwriteField): boolean =>
          overwriteFieldSet.has(field);

        if (jobSignal.aborted) {
          throw createAbortError('Quick match cancelled');
        }

        if (!book || book.missingAt !== null) {
          return { status: 'failed', message: 'Book not found or missing' };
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
          };
        }

        if (skipIfAsin && book.asin && book.asin.trim().length > 0) {
          return { status: 'skipped', message: `Already has ASIN (${book.asin})` };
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
        const existingGenres = parseStringListJson(book.genresJson);
        const existingTags = parseStringListJson(book.tagsJson);

        const bookTracks = host.db
          .select({ filename: tracks.filename })
          .from(tracks)
          .where(and(eq(tracks.bookId, bookId), isNull(tracks.missingAt)))
          .orderBy(asc(tracks.trackIndex))
          .all();
        const trackFilenames = bookTracks.map((t) => t.filename);

        const matchInput: QuickMatchBookInput = {
          title: book.title,
          subtitle: book.subtitle,
          author: book.author,
          authors: existingAuthors,
          narrator: book.narrator,
          narrators: existingNarrators,
          series: book.series,
          seriesIndex: book.seriesIndex,
          seriesList: existingSeries,
          publishedYear: book.publishedYear,
          durationSec: book.durationSec,
          asin: book.asin,
          relativePath: book.relativePath,
          primaryTrackFilename: trackFilenames[0] ?? null,
          trackFilenames,
        };

        const fetchFn = host.getFetchFn();
        let match: AudibleBookMatch | null = null;

        if (provider === 'auto' || provider === 'audible') {
          if (book.asin && book.asin.trim().length > 0) {
            const asinRes = await searchAudibleCatalog(
              { asin: book.asin.trim(), region },
              fetchFn,
              jobSignal
            );
            match = pickBestAudibleMatch(matchInput, asinRes.items);
          }

          if (!match) {
            const queries = buildQuickMatchSearchQueries(matchInput);
            const seenAsins = new Set<string>();
            const pooledCandidates: AudibleBookMatch[] = [];

            for (let passIdx = 0; passIdx < queries.length; passIdx++) {
              const q = queries[passIdx]!;
              if (jobSignal.aborted) {
                throw createAbortError('Quick match cancelled');
              }
              const batchRes = await searchAudibleCatalog(
                {
                  title: q.title,
                  author: q.author,
                  asin: q.asin,
                  region,
                  numResults: 12,
                  preferKeywords: q.preferKeywords,
                },
                fetchFn,
                jobSignal
              );
              for (const item of batchRes.items) {
                const key = item.asin.toUpperCase();
                if (!seenAsins.has(key)) {
                  seenAsins.add(key);
                  pooledCandidates.push(item);
                }
              }
              const bestSoFar = pickBestAudibleMatch(matchInput, pooledCandidates);
              if (bestSoFar) {
                const bestScored = scoreAudibleCandidate(matchInput, bestSoFar);
                const confirmsSeriesOrSeq =
                  bestScored.sequenceStatus === 'match' ||
                  (bestScored.seriesScore !== null && bestScored.seriesScore >= 0.7);
                const hasSeriesQueryRemaining = queries
                  .slice(passIdx + 1)
                  .some((nq) => nq.preferKeywords);
                if (confirmsSeriesOrSeq || !hasSeriesQueryRemaining) {
                  match = bestSoFar;
                  break;
                }
              }
            }

            if (!match && pooledCandidates.length > 0) {
              match = pickBestAudibleMatch(matchInput, pooledCandidates);
            }
          }
        }

        if (!match && provider !== 'audible') {
          const fallbackProviders: Array<'itunes' | 'google_books' | 'open_library'> =
            provider === 'auto' ? ['itunes', 'google_books', 'open_library'] : [provider];
          const queries = buildQuickMatchSearchQueries(matchInput);
          const primaryQuery = queries[0];
          const searchTitle = primaryQuery?.title ?? book.title;
          const searchAuthor =
            primaryQuery?.author ?? existingAuthors[0] ?? book.author ?? undefined;

          for (const extProvider of fallbackProviders) {
            if (jobSignal.aborted) {
              throw createAbortError('Quick match cancelled');
            }
            try {
              const extItems = await searchExternalMetadataProvider(extProvider, {
                title: searchTitle,
                author: searchAuthor,
                isbn: book.isbn ?? undefined,
                region,
                limit: 10,
                fetchFn,
                signal: jobSignal,
                googleBooksApiKey: host.config.GOOGLE_BOOKS_API_KEY,
              });
              const picked = pickBestAudibleMatch(matchInput, extItems);
              if (picked) {
                match = picked;
                break;
              }
            } catch (err) {
              if (jobSignal.aborted) throw err;
              // Continue to next fallback provider on transient upstream errors (e.g. 429)
            }
          }
        }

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
          };
        }

        // Enrich the single winning Audible candidate via Audnexus once before applying
        if (match.source === 'audible' || match.source === 'audnexus') {
          const currentForEnrich = host.getJobRef(jobId);
          if (currentForEnrich && currentForEnrich.currentBookId === bookId) {
            host.applyBookTelemetry(currentForEnrich, {
              stage: 'Fetching metadata details',
              bookFraction: 0.45,
            });
          }
          match = await enrichAudibleCandidate(match, region, fetchFn, jobSignal);
        }

        if (jobSignal.aborted) {
          throw createAbortError('Quick match cancelled');
        }

        // Fetch remote cover image BEFORE mutating the DB so cancelling mid-download
        // leaves the in-flight book completely untouched.
        let remoteCover: { bytes: Uint8Array; ext: '.jpg' | '.png' | '.webp' } | null = null;
        if (match.coverUrl && (overwriteCover || !book.coverPath)) {
          const currentForCover = host.getJobRef(jobId);
          if (currentForCover && currentForCover.currentBookId === bookId) {
            host.applyBookTelemetry(currentForCover, {
              stage: 'Downloading cover artwork',
              bookFraction: 0.7,
            });
          }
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

        if (jobSignal.aborted) {
          throw createAbortError('Quick match cancelled');
        }

        const pickText = (
          current: string | null,
          incoming: string | null,
          shouldOverwrite: boolean
        ): string | null => {
          if (shouldOverwrite) {
            return incoming;
          }
          return current && current.trim().length > 0 ? current : incoming;
        };

        const nextTitle = canOverwrite('title') ? match.title || book.title : book.title;
        const nextSubtitle = pickText(book.subtitle, match.subtitle, canOverwrite('subtitle'));
        const incomingAuthors = normalizeAuthorNames(
          excludeTranslators ? filterTranslatorAuthors(match.authors) : match.authors
        );
        const nextAuthors = canOverwrite('authors')
          ? incomingAuthors
          : existingAuthors.length > 0
            ? existingAuthors
            : incomingAuthors;
        const nextNarrators = canOverwrite('narrators')
          ? match.narrators
          : existingNarrators.length > 0
            ? existingNarrators
            : match.narrators;
        const incomingSeries: SeriesEntryInput[] = match.seriesList.map((s) => ({
          name: s.name,
          sequence: s.sequence ?? null,
        }));
        const nextSeries: SeriesEntryInput[] = canOverwrite('series')
          ? incomingSeries
          : existingSeries.length > 0
            ? existingSeries
            : incomingSeries;
        const nextPublisher = pickText(book.publisher, match.publisher, canOverwrite('publisher'));
        const nextDescription = pickText(
          book.description,
          match.description,
          canOverwrite('description')
        );
        const nextPublishedYear = canOverwrite('published')
          ? match.publishedYear
          : (book.publishedYear ?? match.publishedYear);
        const nextPublishedDate = pickText(
          book.publishedDate,
          match.publishedDate,
          canOverwrite('published')
        );
        const incomingGenres = normalizeStringList(match.genres);
        const nextGenres = canOverwrite('genres')
          ? incomingGenres
          : existingGenres.length > 0
            ? existingGenres
            : incomingGenres;
        const incomingTags = normalizeStringList(match.tags);
        const nextTags = canOverwrite('tags')
          ? incomingTags
          : existingTags.length > 0
            ? existingTags
            : incomingTags;
        const nextLanguage = pickText(book.language, match.language, canOverwrite('language'));
        const nextAsin = pickText(book.asin, match.asin, canOverwrite('asin'));
        const nextIsbn = pickText(book.isbn, match.isbn, canOverwrite('isbn'));
        const nextExplicit = canOverwrite('explicit')
          ? match.explicit
          : book.explicit || match.explicit;
        const nextAbridged = canOverwrite('abridged')
          ? match.abridged
          : book.abridged || match.abridged;

        const nowIso = new Date().toISOString();
        let siblingBookIds: string[] = [];
        const tx = host.sqlite.transaction(() => {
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
              matchedSource: match.source === 'audnexus' ? 'audible' : match.source,
              matchedMethod: 'quick',
              matchedAt: nowIso,
              updatedAt: nowIso,
            })
            .where(eq(books.id, bookId))
            .run();

          cleanupOrphanedEntities(host.db);
        });
        tx();

        if (siblingBookIds.length > 0) {
          syncBookSidecars(host, siblingBookIds);
        }

        const updatedBook = host.db.select().from(books).where(eq(books.id, bookId)).get()!;
        const updatedRel = loadBookRelationsMap(host.db, [bookId]).get(bookId);
        const bookRootDir = getBookRootDir(host.db, host.config, updatedBook);

        if (writeSidecar) {
          const sidecarPath = resolveSidecarMetadataPath(bookRootDir, updatedBook.relativePath);
          if (sidecarPath) {
            writeSidecarMetadata(sidecarPath, {
              title: updatedBook.title,
              subtitle: updatedBook.subtitle,
              author: updatedBook.author,
              narrator: updatedBook.narrator,
              series: updatedBook.series,
              seriesIndex: updatedBook.seriesIndex,
              seriesList: (updatedRel?.seriesList ?? []).map((s) => ({
                name: s.name,
                sequence: s.sequence,
              })),
              publisher: updatedBook.publisher,
              description: updatedBook.description,
              publishedYear: updatedBook.publishedYear,
              publishedDate: updatedBook.publishedDate,
              genres: parseStringListJson(updatedBook.genresJson),
              tags: parseStringListJson(updatedBook.tagsJson),
              language: updatedBook.language,
              asin: updatedBook.asin,
              isbn: updatedBook.isbn,
              explicit: updatedBook.explicit,
              abridged: updatedBook.abridged,
              matchedSource: updatedBook.matchedSource,
              matchedMethod: updatedBook.matchedMethod,
              matchedAt: updatedBook.matchedAt,
            });
          }
        }

        if (remoteCover) {
          const ext = remoteCover.ext;
          const tempPath = join(tmpdir(), `batch-match-cover-${bookId}-${Date.now()}${ext}`);
          try {
            writeFileSync(tempPath, remoteCover.bytes);
            const coverFilename = `${bookId}.jpg`;
            const cachedDest = join(host.config.coversDir, coverFilename);
            const resized = await extractAndResizeCover(tempPath, cachedDest);
            if (resized) {
              writeSidecarCover(
                bookRootDir,
                updatedBook.relativePath,
                ext,
                remoteCover.bytes,
                cachedDest
              );
              invalidateCoverThumbnail(host.config.coversDir, bookId);

              const meta = inspectImageFile(cachedDest);
              host.db
                .update(books)
                .set({
                  coverPath: coverFilename,
                  coverMime: meta?.mimeType ?? 'image/jpeg',
                  coverHash: toCoverHashToken(meta?.sha256),
                  updatedAt: new Date().toISOString(),
                })
                .where(eq(books.id, bookId))
                .run();
              host.events.emitLibraryUpdated('cover_updated', bookId);
            }
          } finally {
            rmSync(tempPath, { force: true });
          }
        }

        const finalMatchedBook = host.db.select().from(books).where(eq(books.id, bookId)).get();
        if (finalMatchedBook) {
          recordBookDiff(host.db, {
            before: book,
            after: finalMatchedBook,
            action: 'match',
            source: match.source === 'audnexus' ? 'audible' : match.source,
          });
        }

        if (host.config.NODE_ENV !== 'test') {
          await sleepAbortable(150, jobSignal);
        }

        return {
          status: 'succeeded',
          message: `Matched "${match.title}" (${match.asin})`,
        };
      },
      'book_updated',
      signal
    )
  );
}

export function startBatchCheckSeriesAudible(
  host: BatchJobHost,
  seriesIds: string[],
  options: { region?: AudibleRegion; onlyUnchecked?: boolean } = {}
): BatchJobState {
  const resolvedOptions = {
    region: (options.region ?? 'us') as AudibleRegion,
    onlyUnchecked: options.onlyUnchecked ?? false,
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
            return { status: 'skipped', message: 'Already checked' };
          }

          const ownedRows = host.db
            .select({
              sequence: bookSeries.sequence,
              book: {
                title: books.title,
                asin: books.asin,
                author: books.author,
                language: books.language,
              },
            })
            .from(bookSeries)
            .innerJoin(
              books,
              and(eq(bookSeries.bookId, books.id), isNull(books.missingAt), isNull(books.trashedAt))
            )
            .where(eq(bookSeries.seriesId, seriesId))
            .all();

          if (ownedRows.length === 0) {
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

          return {
            status: 'succeeded',
            message:
              releasedCount > 0
                ? `${releasedCount} missing released ${releasedCount === 1 ? 'book' : 'books'}`
                : 'Up to date',
          };
        },
        signal
      )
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
            return { status: 'skipped', message: 'Already checked' };
          }

          const ownedRows = host.db
            .select({
              bookId: books.id,
              title: books.title,
              asin: books.asin,
              language: books.language,
            })
            .from(bookAuthors)
            .innerJoin(books, and(eq(bookAuthors.bookId, books.id), isNull(books.missingAt)))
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
          const releasedCount = countReleasedMissingBooks(missing);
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

          return {
            status: 'succeeded',
            message:
              releasedCount > 0
                ? `${releasedCount} missing released ${releasedCount === 1 ? 'book' : 'books'}`
                : 'Up to date',
          };
        },
        signal
      )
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
                  nextImagePath = relImagePath;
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
          };
        },
        signal
      )
  );
}
