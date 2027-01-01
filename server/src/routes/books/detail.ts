import { resolve } from 'node:path';
import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  bookEbookAlignments,
  bookEbooks,
  bookmarks,
  bookSeries,
  books,
  chapters,
  progress,
  readingProgress,
  tracks,
  userBookRatings,
} from '../../db/schema';
import {
  normalizeStringList,
  parsePublishedDateString,
  parseStringListJson,
  serializeStringListJson,
} from '../../lib/metadata-utils';
import { canAccessBook } from '../../lib/permissions';
import { buildBookCoverUrl, serializeBookSummary } from '../../lib/serializers';
import { isStandaloneFileBook } from '../../lib/series-folder';
import { findNextConsecutiveSeriesBook } from '../../lib/series-next';
import { requireAdmin } from '../../middleware/auth';
import { recordBookDiff } from '../../services/book-history';
import {
  computeOverallPositionForTrack,
  listBookVersions,
  mapOverallPositionToVersion,
  pickBookVersion,
} from '../../services/book-versions';
import { getBookRootDir } from '../../services/libraries';
import { evaluateBooksOrganizationStatus } from '../../services/organizer';
import {
  cleanupOrphanedEntities,
  loadBookRelationsMap,
  reconcileBookSeriesAudibleMissing,
  type SeriesEntryInput,
  splitNames,
  syncBookRelations,
} from '../../services/relations';
import { syncBookSidecars } from '../../services/sidecar-sync';
import type { AppDependencies, HonoEnv } from '../../types';
import { serializeBookEbook } from '../book-ebooks';
import { serializeReadingProgress } from '../reading-progress';
import {
  BookDetailSchema,
  BookSummarySchema,
  BookVersionIdSchema,
  ErrorSchema,
  nullableRef,
  UpdateBookMetadataSchema,
} from '../schemas';

const NextInSeriesBookSchema = z
  .object({
    id: z.string().uuid(),
    title: z.string(),
    author: z.string().nullable(),
    series: z.string().nullable(),
    seriesIndex: z.string().nullable(),
    coverUrl: z.string().nullable(),
    durationSec: z.number().nonnegative(),
    isFinished: z.boolean(),
  })
  .openapi('NextInSeriesBook');

const getNextInSeriesRoute = createRoute({
  method: 'get',
  path: '/{id}/next-in-series',
  tags: ['Books'],
  summary: 'Get the next consecutive book in the same series (never skipping a number)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({ id: z.string().uuid() }),
    query: z.object({
      includeDecimals: z.enum(['true', 'false']).optional().default('true'),
    }),
  },
  responses: {
    200: {
      description: 'Next consecutive book in series, or null if none exists',
      content: {
        'application/json': {
          schema: z.object({ book: nullableRef(NextInSeriesBookSchema) }),
        },
      },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    404: {
      description: 'Book not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const getBookRoute = createRoute({
  method: 'get',
  path: '/{id}',
  tags: ['Books'],
  summary: 'Get audiobook details including tracks, chapters, and user progress',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      id: z.string().uuid(),
    }),
    query: z.object({
      versionId: BookVersionIdSchema.optional(),
    }),
  },
  responses: {
    200: {
      description: 'Book detail',
      content: { 'application/json': { schema: BookDetailSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Book not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const updateBookRoute = createRoute({
  method: 'patch',
  path: '/{id}',
  tags: ['Books'],
  summary: 'Update book metadata and optionally write sidecar metadata.json (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      id: z.string().uuid(),
    }),
    body: {
      content: { 'application/json': { schema: UpdateBookMetadataSchema } },
      required: true,
    },
  },
  responses: {
    200: {
      description: 'Updated book metadata',
      content: {
        'application/json': {
          schema: z.object({
            book: BookSummarySchema,
            sidecarWritten: z.boolean(),
          }),
        },
      },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Book not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

export function registerBookDetailRoutes(
  router: OpenAPIHono<HonoEnv>,
  deps: AppDependencies
): void {
  router.openapi(getNextInSeriesRoute, (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');
    const { includeDecimals: includeDecimalsParam } = c.req.valid('query');
    const includeDecimals = includeDecimalsParam !== 'false';

    const isAdmin = auth.role === 'admin';
    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book || !canAccessBook(auth, book) || (book.trashedAt !== null && !isAdmin)) {
      return c.json({ error: 'Book not found' }, 404);
    }

    const primaryJoin = deps.db
      .select({
        seriesId: bookSeries.seriesId,
        sequence: bookSeries.sequence,
      })
      .from(bookSeries)
      .where(eq(bookSeries.bookId, book.id))
      .orderBy(asc(bookSeries.position))
      .limit(1)
      .get();

    type CandidateRow = {
      id: string;
      title: string;
      author: string | null;
      series: string | null;
      seriesIndex: string | null;
      coverPath: string | null;
      coverHash: string | null;
      updatedAt: string;
      durationSec: number;
      sequence: string | null;
      dramatized: boolean;
    };

    let currentSequence: string | null = null;
    let candidates: CandidateRow[] = [];

    if (primaryJoin) {
      currentSequence = primaryJoin.sequence ?? book.seriesIndex;
      const rows = deps.db
        .select({
          book: books,
          sequence: bookSeries.sequence,
        })
        .from(bookSeries)
        .innerJoin(books, eq(books.id, bookSeries.bookId))
        .where(
          and(
            eq(bookSeries.seriesId, primaryJoin.seriesId),
            isNull(books.missingAt),
            isNull(books.trashedAt)
          )
        )
        .all();

      candidates = rows
        .filter((row) => canAccessBook(auth, row.book))
        .map((row) => ({
          id: row.book.id,
          title: row.book.title,
          author: row.book.author,
          series: row.book.series,
          seriesIndex: row.sequence ?? row.book.seriesIndex,
          coverPath: row.book.coverPath,
          coverHash: row.book.coverHash,
          updatedAt: row.book.updatedAt,
          durationSec: row.book.durationSec,
          sequence: row.sequence ?? row.book.seriesIndex,
          dramatized: row.book.dramatized,
        }));
    } else if (book.series && book.series.trim()) {
      currentSequence = book.seriesIndex;
      const normalizedSeries = book.series.trim().toLowerCase();
      const rows = deps.db
        .select()
        .from(books)
        .where(
          and(
            sql`lower(trim(${books.series})) = ${normalizedSeries}`,
            isNull(books.missingAt),
            isNull(books.trashedAt)
          )
        )
        .all();

      candidates = rows
        .filter((b) => canAccessBook(auth, b))
        .map((b) => ({
          id: b.id,
          title: b.title,
          author: b.author,
          series: b.series,
          seriesIndex: b.seriesIndex,
          coverPath: b.coverPath,
          coverHash: b.coverHash,
          updatedAt: b.updatedAt,
          durationSec: b.durationSec,
          sequence: b.seriesIndex,
          dramatized: b.dramatized,
        }));
    }

    // Only consider audio-playable books for next-in-series continuous playback
    const candidateIds = candidates.map((cand) => cand.id);
    const playableCandidateIds = new Set(
      candidateIds.length > 0
        ? deps.db
            .selectDistinct({ bookId: tracks.bookId })
            .from(tracks)
            .where(and(inArray(tracks.bookId, candidateIds), isNull(tracks.missingAt)))
            .all()
            .map((r) => r.bookId)
        : []
    );
    candidates = candidates.filter(
      (cand) => cand.id === book.id || playableCandidateIds.has(cand.id)
    );

    const nextBook = findNextConsecutiveSeriesBook(book.id, currentSequence, candidates, {
      includeDecimals,
      preferredDramatized: book.dramatized,
    });
    if (!nextBook) {
      return c.json({ book: null }, 200);
    }

    const nextProgress = deps.db
      .select({ isFinished: progress.isFinished })
      .from(progress)
      .where(and(eq(progress.userId, auth.userId), eq(progress.bookId, nextBook.id)))
      .get();

    return c.json(
      {
        book: {
          id: nextBook.id,
          title: nextBook.title,
          author: nextBook.author,
          series: nextBook.series,
          seriesIndex: nextBook.seriesIndex,
          coverUrl: buildBookCoverUrl(
            nextBook.id,
            nextBook.coverPath,
            nextBook.coverHash,
            nextBook.updatedAt
          ),
          durationSec: nextBook.durationSec,
          isFinished: Boolean(nextProgress?.isFinished),
        },
      },
      200
    );
  });

  router.openapi(getBookRoute, (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');

    const isAdmin = auth.role === 'admin';
    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book || !canAccessBook(auth, book) || (book.trashedAt !== null && !isAdmin)) {
      return c.json({ error: 'Book not found' }, 404);
    }

    const allowTrashedTracks = book.trashedAt !== null && book.trashedFilesMoved && isAdmin;
    const userProgress = deps.db
      .select()
      .from(progress)
      .where(and(eq(progress.userId, auth.userId), eq(progress.bookId, book.id)))
      .get();

    const { versionId } = c.req.valid('query');
    const requestedVersionId = versionId ?? null;
    const allVersions = allowTrashedTracks
      ? []
      : listBookVersions(deps.db, book.id, { includeTrashed: isAdmin });
    const activeVersion = allowTrashedTracks
      ? null
      : pickBookVersion(allVersions, {
          requestedVersionId,
          userPreferredVersionId: userProgress?.preferredVersionId ?? null,
        });

    const bookTracks = deps.db
      .select()
      .from(tracks)
      .where(
        allowTrashedTracks
          ? eq(tracks.bookId, book.id)
          : activeVersion
            ? and(
                eq(tracks.bookId, book.id),
                eq(tracks.versionId, activeVersion.id),
                isNull(tracks.missingAt)
              )
            : and(eq(tracks.bookId, book.id), isNull(tracks.missingAt))
      )
      .orderBy(asc(tracks.trackIndex))
      .all();

    const trackOrderById = new Map(bookTracks.map((t) => [t.id, t.trackIndex]));
    const activeTrackIds = bookTracks.map((t) => t.id);
    const bookChapters = (
      activeTrackIds.length > 0
        ? deps.db
            .select()
            .from(chapters)
            .where(inArray(chapters.trackId, activeTrackIds))
            .orderBy(asc(chapters.chapterIndex))
            .all()
        : []
    ).sort((a, b) => {
      const trackDiff =
        (trackOrderById.get(a.trackId) ?? Number.MAX_SAFE_INTEGER) -
        (trackOrderById.get(b.trackId) ?? Number.MAX_SAFE_INTEGER);
      return trackDiff !== 0 ? trackDiff : a.chapterIndex - b.chapterIndex;
    });

    // If userProgress points to a track in a different version, map its overall timestamp into activeVersion
    let effectiveProgress = userProgress;
    if (
      userProgress &&
      activeVersion &&
      userProgress.trackId &&
      !trackOrderById.has(userProgress.trackId)
    ) {
      const overallSec = computeOverallPositionForTrack(
        deps.db,
        userProgress.trackId,
        userProgress.positionSec
      );
      const mapped = mapOverallPositionToVersion(deps.db, activeVersion.id, overallSec);
      effectiveProgress = {
        ...userProgress,
        trackId: mapped.trackId,
        positionSec: mapped.positionSec,
      };
    }

    const userBookmarks = deps.db
      .select()
      .from(bookmarks)
      .where(and(eq(bookmarks.userId, auth.userId), eq(bookmarks.bookId, book.id)))
      .orderBy(asc(bookmarks.timeSec), asc(bookmarks.createdAt))
      .all();

    const relMap = loadBookRelationsMap(deps.db, [book.id]);
    const orgStatusMap = isAdmin ? evaluateBooksOrganizationStatus(deps.db, [book], relMap) : null;
    const bookRootDir = getBookRootDir(deps.db, deps.config, book);
    const baseAudiobooksDir = bookRootDir === '/' ? '/' : bookRootDir.replace(/\/+$/, '');
    const cleanedBookRelPath = book.relativePath.replace(/^\/+/, '');
    const bookFullPath = cleanedBookRelPath
      ? baseAudiobooksDir === '/'
        ? `/${cleanedBookRelPath}`
        : `${baseAudiobooksDir}/${cleanedBookRelPath}`
      : baseAudiobooksDir;
    const pathKind: 'folder' | 'file' = isStandaloneFileBook(book.relativePath, {
      trackRelativePaths: bookTracks.map((t) => t.relativePath),
      ...(bookTracks.length === 0 ? { absBookPath: resolve(bookRootDir, book.relativePath) } : {}),
    })
      ? 'file'
      : 'folder';

    let detailTrackOffsetSec = 0;
    if (effectiveProgress?.trackId) {
      for (const t of bookTracks) {
        if (t.id === effectiveProgress.trackId) break;
        detailTrackOffsetSec += Math.max(0, t.durationSec || 0);
      }
    }

    const hardcoverSettings = deps.hardcoverSync?.getUserSyncConfig(auth.userId);
    const hardcoverEnabled = Boolean(hardcoverSettings?.enabled && hardcoverSettings?.hasToken);
    const hardcoverMinProgressPercent = hardcoverSettings?.minProgressPercent ?? 5;
    const hardcoverMapping = hardcoverEnabled
      ? (deps.hardcoverSync?.getBookMapping(auth.userId, book.id) ?? null)
      : null;

    const userRatingRow = deps.db
      .select()
      .from(userBookRatings)
      .where(and(eq(userBookRatings.userId, auth.userId), eq(userBookRatings.bookId, book.id)))
      .get();

    const bookEbookRow = deps.db
      .select()
      .from(bookEbooks)
      .where(eq(bookEbooks.bookId, book.id))
      .get();

    const bookAlignmentRow = bookEbookRow
      ? ((activeVersion
          ? deps.db
              .select()
              .from(bookEbookAlignments)
              .where(
                and(
                  eq(bookEbookAlignments.bookId, book.id),
                  eq(bookEbookAlignments.versionId, activeVersion.id),
                  eq(bookEbookAlignments.status, 'ready')
                )
              )
              .get()
          : null) ??
        deps.db
          .select()
          .from(bookEbookAlignments)
          .where(
            and(eq(bookEbookAlignments.bookId, book.id), eq(bookEbookAlignments.status, 'ready'))
          )
          .orderBy(desc(bookEbookAlignments.updatedAt))
          .limit(1)
          .get())
      : null;

    const userReadingProgressRow = deps.db
      .select()
      .from(readingProgress)
      .where(and(eq(readingProgress.userId, auth.userId), eq(readingProgress.bookId, book.id)))
      .get();

    return c.json(
      {
        ...serializeBookSummary(
          book,
          effectiveProgress,
          relMap.get(book.id),
          orgStatusMap?.get(book.id) ?? null,
          undefined,
          {
            trackOffsetSec: detailTrackOffsetSec,
            userRating: userRatingRow
              ? {
                  rating: userRatingRow.rating,
                  review: userRatingRow.review,
                  updatedAt: userRatingRow.updatedAt,
                }
              : null,
          }
        ),
        activeVersionId: activeVersion?.id ?? null,
        versions: allVersions,
        folderId: book.folderId,
        folderFullPath: baseAudiobooksDir,
        relativePath: book.relativePath,
        fullPath: bookFullPath,
        pathKind,
        ebook: bookEbookRow ? serializeBookEbook(bookEbookRow, bookAlignmentRow) : null,
        readingProgress: userReadingProgressRow
          ? serializeReadingProgress(userReadingProgressRow)
          : null,
        hardcover: {
          enabled: hardcoverEnabled,
          syncReviews: Boolean(hardcoverSettings?.syncReviews),
          minProgressPercent: hardcoverMinProgressPercent,
          mapping: hardcoverMapping,
        },
        tracks: bookTracks.map((t) => ({
          id: t.id,
          bookId: t.bookId,
          filename: t.filename,
          relativePath: t.relativePath,
          fullPath: `${baseAudiobooksDir}/${t.relativePath.replace(/^\/+/, '')}`,
          title: t.title,
          trackIndex: t.trackIndex,
          discNumber: t.discNumber,
          trackNumber: t.trackNumber,
          durationSec: t.durationSec,
          sizeBytes: t.sizeBytes,
          mimeType: t.mimeType,
          codec: t.codec,
          bitrate: t.bitrate,
          sampleRate: t.sampleRate,
          channels: t.channels,
          fingerprint: t.fingerprint,
          streamUrl: `/api/tracks/${t.id}/stream`,
          downloadUrl: `/api/tracks/${t.id}/download`,
        })),
        chapters: bookChapters.map((ch) => ({
          id: ch.id,
          bookId: ch.bookId,
          trackId: ch.trackId,
          chapterIndex: ch.chapterIndex,
          title: ch.title,
          startSec: ch.startSec,
          endSec: ch.endSec,
        })),
        bookmarks: userBookmarks.map((bm) => ({
          id: bm.id,
          bookId: bm.bookId,
          trackId: bm.trackId,
          positionSec: bm.positionSec,
          timeSec: bm.timeSec,
          title: bm.title,
          createdAt: bm.createdAt,
          updatedAt: bm.updatedAt,
        })),
      },
      200
    );
  });

  router.use('/:id', async (c, next) => {
    if (c.req.method === 'PATCH') {
      return requireAdmin(c, next);
    }
    return next();
  });

  router.openapi(updateBookRoute, async (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');

    const existing = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!existing) {
      return c.json({ error: 'Book not found' }, 404);
    }

    const existingRel = loadBookRelationsMap(deps.db, [id]).get(id);
    const nowIso = new Date().toISOString();

    const nextAuthors =
      body.authors !== undefined
        ? body.authors
        : body.author !== undefined
          ? splitNames(body.author)
          : existingRel && existingRel.authors.length > 0
            ? existingRel.authors.map((a) => a.name)
            : splitNames(existing.author);

    const nextNarrators =
      body.narrators !== undefined
        ? body.narrators
        : body.narrator !== undefined
          ? splitNames(body.narrator)
          : existingRel && existingRel.narrators.length > 0
            ? existingRel.narrators.map((n) => n.name)
            : splitNames(existing.narrator);

    let nextSeries: SeriesEntryInput[];
    if (body.seriesList !== undefined) {
      nextSeries = body.seriesList.map((s) => ({
        name: s.name,
        sequence: s.sequence ?? null,
      }));
    } else if (body.series !== undefined || body.seriesIndex !== undefined) {
      const seriesName = body.series !== undefined ? body.series : existing.series;
      const seriesIdx = body.seriesIndex !== undefined ? body.seriesIndex : existing.seriesIndex;
      nextSeries = seriesName ? [{ name: seriesName, sequence: seriesIdx }] : [];
    } else if (existingRel && existingRel.seriesList.length > 0) {
      nextSeries = existingRel.seriesList.map((s) => ({
        name: s.name,
        sequence: s.sequence,
      }));
    } else {
      nextSeries = existing.series
        ? [{ name: existing.series, sequence: existing.seriesIndex }]
        : [];
    }

    let summaries = {
      authorSummary: existing.author,
      narratorSummary: existing.narrator,
      seriesSummary: existing.series,
      seriesIndexSummary: existing.seriesIndex,
    };

    // Normalize publishedDate / publishedYear together
    let nextPublishedDate = existing.publishedDate;
    let nextPublishedYear = existing.publishedYear;
    if (body.publishedDate !== undefined) {
      const parsed = parsePublishedDateString(body.publishedDate);
      nextPublishedDate = parsed.publishedDate;
      if (body.publishedYear === undefined && parsed.publishedYear !== null) {
        nextPublishedYear = parsed.publishedYear;
      }
    }
    if (body.publishedYear !== undefined) {
      nextPublishedYear = body.publishedYear;
    }

    const nextGenres =
      body.genres !== undefined
        ? normalizeStringList(body.genres)
        : parseStringListJson(existing.genresJson);
    const nextTags =
      body.tags !== undefined
        ? normalizeStringList(body.tags)
        : parseStringListJson(existing.tagsJson);

    let siblingBookIds: string[] = [];
    const tx = deps.sqlite.transaction(() => {
      const synced = syncBookRelations(
        deps.db,
        id,
        {
          authors: nextAuthors,
          narrators: nextNarrators,
          series: nextSeries,
        },
        nowIso,
        { updateEntityCasing: true }
      );
      summaries = synced;
      siblingBookIds = synced.siblingBookIds;

      deps.db
        .update(books)
        .set({
          title: body.title ?? existing.title,
          subtitle: body.subtitle !== undefined ? body.subtitle : existing.subtitle,
          author: summaries.authorSummary,
          narrator: summaries.narratorSummary,
          series: summaries.seriesSummary,
          seriesIndex: summaries.seriesIndexSummary,
          publisher: body.publisher !== undefined ? body.publisher : existing.publisher,
          description: body.description !== undefined ? body.description : existing.description,
          publishedYear: nextPublishedYear,
          publishedDate: nextPublishedDate,
          genresJson: serializeStringListJson(nextGenres),
          tagsJson: serializeStringListJson(nextTags),
          language: body.language !== undefined ? body.language : existing.language,
          asin: body.asin !== undefined ? body.asin : existing.asin,
          isbn: body.isbn !== undefined ? body.isbn : existing.isbn,
          explicit: body.explicit !== undefined ? body.explicit : existing.explicit,
          abridged: body.abridged !== undefined ? body.abridged : existing.abridged,
          dramatized: body.dramatized !== undefined ? body.dramatized : existing.dramatized,
          metadataUpdatedAt: nowIso,
          updatedAt: nowIso,
        })
        .where(eq(books.id, id))
        .run();

      if (
        body.title !== undefined ||
        body.asin !== undefined ||
        body.isbn !== undefined ||
        body.author !== undefined ||
        body.authors !== undefined ||
        body.series !== undefined ||
        body.seriesIndex !== undefined ||
        body.seriesList !== undefined
      ) {
        reconcileBookSeriesAudibleMissing(deps.db, id);
      }

      cleanupOrphanedEntities(deps.db);
    });
    tx();

    if (siblingBookIds.length > 0) {
      await syncBookSidecars(deps, siblingBookIds);
    }

    const updatedBook = deps.db.select().from(books).where(eq(books.id, id)).get()!;
    recordBookDiff(deps.db, {
      before: existing,
      after: updatedBook,
      action: 'edit',
      source: 'manual',
      actor: { userId: auth.userId, username: auth.username },
    });
    const updatedRel = loadBookRelationsMap(deps.db, [id]).get(id);

    let sidecarWritten = false;
    if (body.writeSidecar) {
      sidecarWritten = (await syncBookSidecars(deps, [id])) > 0;
    }

    const userProgress = deps.db
      .select()
      .from(progress)
      .where(and(eq(progress.userId, auth.userId), eq(progress.bookId, id)))
      .get();

    deps.events.emitLibraryUpdated('book_updated', id);

    const orgStatusMap = evaluateBooksOrganizationStatus(
      deps.db,
      [updatedBook],
      updatedRel ? new Map([[updatedBook.id, updatedRel]]) : undefined
    );

    return c.json(
      {
        book: serializeBookSummary(
          updatedBook,
          userProgress,
          updatedRel,
          orgStatusMap.get(updatedBook.id) ?? null
        ),
        sidecarWritten,
      },
      200
    );
  });
}
