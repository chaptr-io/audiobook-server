import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { bookEbooks, books, progress, tracks } from '../db/schema';
import { getBookHistoryEnabled } from '../lib/app-settings';
import { archiveBookCover } from '../lib/cover-history';
import { extractCoverPaletteJsonFromFile } from '../lib/cover-palette';
import { invalidateCoverThumbnail } from '../lib/cover-thumbs';
import { resolveBookEbookAbsPath } from '../lib/ebook-files';
import { extractEbookMetadataFromFileAsync as extractEpubMetadataFromFileAsync } from '../lib/ebook-metadata';
import { extractAndResizeCover } from '../lib/ffprobe';
import {
  buildCachedFileMetadataSnapshot,
  parseCachedFileMetadataSnapshot,
  serializeCachedFileMetadataSnapshot,
} from '../lib/file-metadata-sync';
import {
  extractEmbeddedCoverBytes,
  findExistingSidecarCoverPath,
  inspectImageBytes,
  inspectImageFile,
} from '../lib/image-info';
import { inspectBookMetadataSources } from '../lib/metadata-sources';
import { normalizeStringList, serializeStringListJson } from '../lib/metadata-utils';
import { resolveCoverPath, resolvePathInsideRoot } from '../lib/path-safety';
import { serializeBookSummary, toCoverHashToken } from '../lib/serializers';
import {
  readSidecarMetadata,
  resolveSidecarMetadataPath,
  syncCachedCoverMtime,
} from '../lib/sidecar';
import { requireAdmin } from '../middleware/auth';
import { recordBookDiff } from '../services/book-history';
import { getNonPrimaryVersionIds } from '../services/book-versions';
import { importFileMetadataForBook } from '../services/file-metadata-import';
import { getBookRootDir, getTrackRootDir } from '../services/libraries';
import { evaluateBooksOrganizationStatus } from '../services/organizer';
import {
  cleanupOrphanedEntities,
  loadBookRelationsMap,
  reconcileBookSeriesAudibleMissing,
  type SeriesEntryInput,
  syncBookRelations,
} from '../services/relations';
import type { AppDependencies, HonoEnv } from '../types';
import { syncBookSidecars } from './browse/shared';
import { BookSummarySchema, ErrorSchema, MetadataSourcesResponseSchema } from './schemas';

const getMetadataSourcesRoute = createRoute({
  method: 'get',
  path: '/{id}/metadata-sources',
  tags: ['Books'],
  summary:
    'Inspect live metadata across Database, metadata.json sidecar, and embedded audio file tags (read-only, admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      id: z.string().uuid(),
    }),
    query: z.object({
      trackId: z.string().uuid().optional(),
    }),
  },
  responses: {
    200: {
      description: 'Metadata snapshots from database, metadata.json, and audio file',
      content: {
        'application/json': {
          schema: MetadataSourcesResponseSchema,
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

const refreshMetadataSourcesRoute = createRoute({
  method: 'post',
  path: '/{id}/metadata-sources/refresh',
  tags: ['Books'],
  summary:
    'Inspect live metadata sources and persist updated primary-track file snapshot & coverHash cache (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      id: z.string().uuid(),
    }),
    query: z.object({
      trackId: z.string().uuid().optional(),
    }),
  },
  responses: {
    200: {
      description: 'Metadata snapshots from database, metadata.json, and audio file',
      content: {
        'application/json': {
          schema: MetadataSourcesResponseSchema,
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

const getMetadataSourceCoverRoute = createRoute({
  method: 'get',
  path: '/{id}/metadata-sources/cover',
  tags: ['Books'],
  summary:
    'Stream the raw cover image directly from database cache, sidecar cover file, or embedded audio file (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      id: z.string().uuid(),
    }),
    query: z.object({
      source: z.enum(['database', 'sidecar', 'file']),
      trackId: z.string().uuid().optional(),
    }),
  },
  responses: {
    200: {
      description: 'Cover image bytes',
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
      description: 'Book or cover not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const importMetadataSourceRoute = createRoute({
  method: 'post',
  path: '/{id}/metadata-sources/import',
  tags: ['Books'],
  summary:
    'Overwrite database metadata (and optionally cached cover / sidecar metadata.json) from metadata.json or embedded audio file tags (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      id: z.string().uuid(),
    }),
    body: {
      content: {
        'application/json': {
          schema: z
            .object({
              source: z.enum(['sidecar', 'file']),
              trackId: z.string().uuid().optional(),
              importCover: z.boolean().optional().default(true),
              writeSidecar: z.boolean().optional().default(false),
            })
            .openapi('ImportMetadataSourceRequest'),
        },
      },
      required: true,
    },
  },
  responses: {
    200: {
      description: 'Database metadata overwritten from selected source',
      content: {
        'application/json': {
          schema: z.object({
            book: BookSummarySchema,
            coverUpdated: z.boolean(),
            sidecarWritten: z.boolean(),
          }),
        },
      },
    },
    400: {
      description: 'Selected metadata source is missing or unreadable',
      content: { 'application/json': { schema: ErrorSchema } },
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

export function registerBookMetadataSourceRoutes(
  router: OpenAPIHono<HonoEnv>,
  deps: AppDependencies
) {
  router.use('/:id/metadata-sources', requireAdmin);
  router.use('/:id/metadata-sources/*', requireAdmin);

  const inspectSources = async (id: string, trackId: string | undefined, persistCache: boolean) => {
    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book) {
      return null;
    }

    const nonPrimaryVersionIds = getNonPrimaryVersionIds(deps.db, book.id);
    const allBookTracks = deps.db
      .select()
      .from(tracks)
      .where(and(eq(tracks.bookId, book.id), isNull(tracks.missingAt)))
      .orderBy(asc(tracks.trackIndex))
      .all();
    const bookTracks = allBookTracks.filter(
      (t) => !t.versionId || !nonPrimaryVersionIds.has(t.versionId)
    );

    const selectedTrack =
      (trackId ? allBookTracks.find((t) => t.id === trackId) : undefined) ?? bookTracks[0] ?? null;

    const relMap = loadBookRelationsMap(deps.db, [book.id]);
    const bookRootDir = getBookRootDir(deps.db, deps.config, book);

    const trackRootDir = selectedTrack
      ? getTrackRootDir(deps.db, deps.config, selectedTrack)
      : bookRootDir;

    let ebookSource: { filename: string; relativePath: string; absPath: string } | null = null;
    if (!selectedTrack) {
      const ebookRow = deps.db
        .select()
        .from(bookEbooks)
        .where(eq(bookEbooks.bookId, book.id))
        .get();
      if (ebookRow) {
        const absPath = resolveBookEbookAbsPath(deps.db, deps.config, book, ebookRow);
        if (absPath) {
          ebookSource = {
            filename: ebookRow.filename,
            relativePath: ebookRow.relativePath,
            absPath,
          };
        }
      }
    }

    const sources = await inspectBookMetadataSources({
      audiobooksDir: bookRootDir,
      trackRootDir,
      coversDir: deps.config.coversDir,
      book,
      relations: relMap.get(book.id),
      track: selectedTrack,
      ebook: ebookSource,
    });

    if (persistCache) {
      const isPrimaryTrack =
        selectedTrack !== null &&
        bookTracks[0] !== undefined &&
        selectedTrack.id === bookTracks[0].id;
      if (isPrimaryTrack && sources.file.exists && sources.file.metadata) {
        const snapshot = buildCachedFileMetadataSnapshot({
          track: selectedTrack,
          metadata: sources.file.metadata,
          cover: sources.file.cover,
        });
        const existingCached = parseCachedFileMetadataSnapshot(book.fileMetadataJson);
        const snapshotChanged =
          existingCached === null ||
          JSON.stringify({ ...existingCached, checkedAt: '' }) !==
            JSON.stringify({ ...snapshot, checkedAt: '' });
        const nextCoverHash =
          book.coverPath && !book.coverHash && sources.databaseCover?.sha256
            ? toCoverHashToken(sources.databaseCover.sha256)
            : null;
        if (snapshotChanged || nextCoverHash !== null) {
          const patch: Partial<typeof books.$inferInsert> = {
            fileMetadataJson: serializeCachedFileMetadataSnapshot(snapshot),
            updatedAt: new Date().toISOString(),
          };
          if (nextCoverHash !== null) {
            patch.coverHash = nextCoverHash;
          }
          deps.db.update(books).set(patch).where(eq(books.id, book.id)).run();
        }
      }
    }

    return sources;
  };

  router.openapi(getMetadataSourcesRoute, async (c) => {
    const { id } = c.req.valid('param');
    const { trackId } = c.req.valid('query');
    const sources = await inspectSources(id, trackId, false);
    if (!sources) {
      return c.json({ error: 'Book not found' }, 404);
    }
    return c.json(sources, 200);
  });

  router.openapi(refreshMetadataSourcesRoute, async (c) => {
    const { id } = c.req.valid('param');
    const { trackId } = c.req.valid('query');
    const sources = await inspectSources(id, trackId, true);
    if (!sources) {
      return c.json({ error: 'Book not found' }, 404);
    }
    return c.json(sources, 200);
  });

  router.openapi(getMetadataSourceCoverRoute, async (c) => {
    const { id } = c.req.valid('param');
    const { source, trackId } = c.req.valid('query');

    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book) {
      return c.json({ error: 'Book not found' }, 404);
    }

    if (source === 'database') {
      const absPath = resolveCoverPath(deps.config.coversDir, book.coverPath);
      if (!absPath) return c.json({ error: 'Database cover not found' }, 404);
      if (!existsSync(absPath)) return c.json({ error: 'Database cover missing on disk' }, 404);
      const file = Bun.file(absPath);
      const meta = inspectImageFile(absPath);
      return new Response(file, {
        status: 200,
        headers: {
          'Content-Type': meta?.mimeType ?? book.coverMime ?? 'image/jpeg',
          'Cache-Control': 'no-store',
        },
      });
    }

    if (source === 'sidecar') {
      const bookRootDir = getBookRootDir(deps.db, deps.config, book);
      const sidecarAbs = findExistingSidecarCoverPath(bookRootDir, book.relativePath);
      if (!sidecarAbs || !existsSync(sidecarAbs)) {
        return c.json({ error: 'Sidecar cover not found' }, 404);
      }
      const file = Bun.file(sidecarAbs);
      const meta = inspectImageFile(sidecarAbs);
      return new Response(file, {
        status: 200,
        headers: {
          'Content-Type': meta?.mimeType ?? 'image/jpeg',
          'Cache-Control': 'no-store',
        },
      });
    }

    // source === 'file'
    const nonPrimaryVersionIds = getNonPrimaryVersionIds(deps.db, book.id);
    const allBookTracks = deps.db
      .select()
      .from(tracks)
      .where(and(eq(tracks.bookId, book.id), isNull(tracks.missingAt)))
      .orderBy(asc(tracks.trackIndex))
      .all();
    const bookTracks = allBookTracks.filter(
      (t) => !t.versionId || !nonPrimaryVersionIds.has(t.versionId)
    );
    const selectedTrack =
      (trackId ? allBookTracks.find((t) => t.id === trackId) : undefined) ?? bookTracks[0] ?? null;
    if (!selectedTrack) {
      const ebookRow = deps.db
        .select()
        .from(bookEbooks)
        .where(eq(bookEbooks.bookId, book.id))
        .get();
      if (!ebookRow) {
        return c.json({ error: 'Audio track or EPUB not found' }, 404);
      }
      const absEpubPath = resolveBookEbookAbsPath(deps.db, deps.config, book, ebookRow);
      if (!absEpubPath || !existsSync(absEpubPath)) {
        return c.json({ error: 'EPUB file not found' }, 404);
      }
      const parsed = await extractEpubMetadataFromFileAsync(absEpubPath, { includeCover: true });
      const epubBytes = parsed?.cover?.bytes;
      if (!epubBytes || epubBytes.byteLength === 0) {
        return c.json({ error: 'No embedded cover found in EPUB file' }, 404);
      }
      const meta = inspectImageBytes(epubBytes);
      if (!meta.mimeType) {
        return c.json({ error: 'Unsupported embedded cover image format in EPUB file' }, 404);
      }
      return new Response(Buffer.from(epubBytes), {
        status: 200,
        headers: {
          'Content-Type': meta.mimeType,
          'Content-Length': String(epubBytes.byteLength),
          'Cache-Control': 'no-store',
        },
      });
    }

    const absTrackPath = resolvePathInsideRoot(
      getTrackRootDir(deps.db, deps.config, selectedTrack),
      selectedTrack.relativePath
    );
    if (!absTrackPath || !existsSync(absTrackPath)) {
      return c.json({ error: 'Audio file not found' }, 404);
    }

    const bytes = await extractEmbeddedCoverBytes(absTrackPath);
    if (!bytes || bytes.byteLength === 0) {
      return c.json({ error: 'No embedded cover found in audio file' }, 404);
    }
    const meta = inspectImageBytes(bytes);
    return new Response(Buffer.from(bytes), {
      status: 200,
      headers: {
        'Content-Type': meta.mimeType ?? 'image/jpeg',
        'Content-Length': String(bytes.byteLength),
        'Cache-Control': 'no-store',
      },
    });
  });

  router.openapi(importMetadataSourceRoute, async (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');

    const book = deps.db.select().from(books).where(eq(books.id, id)).get();
    if (!book) {
      return c.json({ error: 'Book not found' }, 404);
    }

    if (body.source === 'file') {
      const result = await importFileMetadataForBook({
        db: deps.db,
        sqlite: deps.sqlite,
        config: deps.config,
        book,
        options: {
          trackId: body.trackId,
          importCover: body.importCover,
          writeSidecar: body.writeSidecar,
          actor: { userId: auth.userId, username: auth.username },
        },
      });

      if (!result.ok) {
        return c.json(
          { error: result.error ?? 'Failed to import embedded audio file metadata' },
          400
        );
      }

      const updatedBook = deps.db.select().from(books).where(eq(books.id, id)).get()!;
      const updatedRel = loadBookRelationsMap(deps.db, [id]).get(id);
      const userProgress = deps.db
        .select()
        .from(progress)
        .where(and(eq(progress.userId, auth.userId), eq(progress.bookId, id)))
        .get();

      deps.events.emitLibraryUpdated(result.coverUpdated ? 'cover_updated' : 'book_updated', id);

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
          coverUpdated: result.coverUpdated,
          sidecarWritten: result.sidecarWritten,
        },
        200
      );
    }

    const relMap = loadBookRelationsMap(deps.db, [book.id]);
    const bookRootDir = getBookRootDir(deps.db, deps.config, book);
    const sources = await inspectBookMetadataSources({
      audiobooksDir: bookRootDir,
      coversDir: deps.config.coversDir,
      book,
      relations: relMap.get(book.id),
      track: null,
    });

    const targetSnapshot = sources.sidecar.metadata;
    if (!targetSnapshot) {
      const reason = sources.sidecar.error ?? 'metadata.json not found for this book';
      return c.json({ error: reason }, 400);
    }

    const sidecarPathForImport = resolveSidecarMetadataPath(bookRootDir, book.relativePath);
    const rawSidecarForImport = sidecarPathForImport
      ? readSidecarMetadata(sidecarPathForImport)
      : null;
    const parsedSeries: SeriesEntryInput[] =
      rawSidecarForImport?.seriesList && rawSidecarForImport.seriesList.length > 0
        ? rawSidecarForImport.seriesList.map((s) => ({
            name: s.name.trim(),
            sequence: s.sequence ?? null,
          }))
        : rawSidecarForImport?.series
          ? [
              {
                name: rawSidecarForImport.series.trim(),
                sequence: rawSidecarForImport.seriesIndex ?? null,
              },
            ]
          : targetSnapshot.series.map((raw) => {
              const m = raw.match(/^(.+?)\s+#([^#\s]+)$/);
              if (m?.[1] && m[2]) {
                return { name: m[1].trim(), sequence: m[2].trim() };
              }
              return { name: raw.trim(), sequence: null };
            });
    const hasSidecarMatch = Boolean(
      rawSidecarForImport &&
      (rawSidecarForImport.matchedSource !== undefined ||
        rawSidecarForImport.matchedAt !== undefined)
    );

    const nowIso = new Date().toISOString();
    let siblingBookIds: string[] = [];
    const tx = deps.sqlite.transaction(() => {
      const summaries = syncBookRelations(
        deps.db,
        id,
        {
          authors: targetSnapshot.authors,
          narrators: targetSnapshot.narrators,
          series: parsedSeries,
        },
        nowIso,
        { updateEntityCasing: true }
      );
      siblingBookIds = summaries.siblingBookIds;

      deps.db
        .update(books)
        .set({
          title: targetSnapshot.title || book.title,
          subtitle: targetSnapshot.subtitle,
          author: summaries.authorSummary,
          narrator: summaries.narratorSummary,
          series: summaries.seriesSummary,
          seriesIndex: summaries.seriesIndexSummary,
          publisher: targetSnapshot.publisher,
          description: targetSnapshot.description,
          publishedYear: targetSnapshot.publishedYear,
          publishedDate: targetSnapshot.publishedDate,
          genresJson: serializeStringListJson(normalizeStringList(targetSnapshot.genres)),
          tagsJson: serializeStringListJson(normalizeStringList(targetSnapshot.tags)),
          language: targetSnapshot.language,
          asin: targetSnapshot.asin,
          isbn: targetSnapshot.isbn,
          explicit:
            rawSidecarForImport?.explicit !== undefined
              ? rawSidecarForImport.explicit
              : book.explicit,
          abridged:
            rawSidecarForImport?.abridged !== undefined
              ? rawSidecarForImport.abridged
              : book.abridged,
          matchedSource: hasSidecarMatch
            ? (rawSidecarForImport?.matchedSource ?? null)
            : book.matchedSource,
          matchedSourceUrl: hasSidecarMatch
            ? (rawSidecarForImport?.matchedSourceUrl ?? null)
            : book.matchedSourceUrl,
          matchedMethod: hasSidecarMatch
            ? (rawSidecarForImport?.matchedMethod ?? null)
            : book.matchedMethod,
          matchedAt: hasSidecarMatch ? (rawSidecarForImport?.matchedAt ?? null) : book.matchedAt,
          audioTranscript:
            rawSidecarForImport?.audioTranscript !== undefined
              ? rawSidecarForImport.audioTranscript
              : book.audioTranscript,
          rating: rawSidecarForImport?.rating ? rawSidecarForImport.rating.rating : book.rating,
          ratingCount: rawSidecarForImport?.rating
            ? rawSidecarForImport.rating.ratingCount
            : book.ratingCount,
          ratingSource: rawSidecarForImport?.rating
            ? rawSidecarForImport.rating.ratingSource
            : book.ratingSource,
          ratingCheckedAt: rawSidecarForImport?.rating
            ? rawSidecarForImport.rating.ratingCheckedAt
            : book.ratingCheckedAt,
          loudnessI: rawSidecarForImport?.loudness
            ? rawSidecarForImport.loudness.integratedLufs
            : book.loudnessI,
          loudnessTp: rawSidecarForImport?.loudness
            ? rawSidecarForImport.loudness.truePeakDb
            : book.loudnessTp,
          loudnessLra: rawSidecarForImport?.loudness
            ? rawSidecarForImport.loudness.lra
            : book.loudnessLra,
          loudnessAnalyzedAt: rawSidecarForImport?.loudness
            ? (rawSidecarForImport.loudness.analyzedAt ?? nowIso)
            : book.loudnessAnalyzedAt,
          metadataUpdatedAt: nowIso,
          updatedAt: nowIso,
        })
        .where(eq(books.id, id))
        .run();

      reconcileBookSeriesAudibleMissing(deps.db, id);

      cleanupOrphanedEntities(deps.db);
    });
    tx();

    if (siblingBookIds.length > 0) {
      await syncBookSidecars(deps, siblingBookIds);
    }

    let coverUpdated = false;
    if (body.importCover) {
      const coverFilename = `${id}.jpg`;
      const cachedCoverPath = join(deps.config.coversDir, coverFilename);
      let sourceCoverInput: string | null = null;

      const sidecarCover = findExistingSidecarCoverPath(bookRootDir, book.relativePath);
      if (sidecarCover && existsSync(sidecarCover)) {
        sourceCoverInput = sidecarCover;
      }

      if (sourceCoverInput) {
        const historyEnabled = getBookHistoryEnabled(deps.db);
        if (historyEnabled) {
          archiveBookCover(deps.config.coversDir, id, book.coverPath, book.coverHash);
        }
        const ok = await extractAndResizeCover(sourceCoverInput, cachedCoverPath);
        if (ok) {
          syncCachedCoverMtime(cachedCoverPath, sourceCoverInput);
          invalidateCoverThumbnail(deps.config.coversDir, id);
          const cachedMeta = inspectImageFile(cachedCoverPath);
          const coverHash = toCoverHashToken(cachedMeta?.sha256);
          const coverPaletteJson = await extractCoverPaletteJsonFromFile(cachedCoverPath);
          if (historyEnabled) {
            archiveBookCover(deps.config.coversDir, id, coverFilename, coverHash);
          }
          const coverUpdatedAt = new Date().toISOString();
          deps.db
            .update(books)
            .set({
              coverPath: coverFilename,
              coverMime: cachedMeta?.mimeType ?? 'image/jpeg',
              coverHash,
              coverPaletteJson,
              coverUpdatedAt,
              updatedAt: coverUpdatedAt,
            })
            .where(eq(books.id, id))
            .run();
          coverUpdated = true;
        }
      }
    }

    const updatedBook = deps.db.select().from(books).where(eq(books.id, id)).get()!;
    recordBookDiff(deps.db, {
      before: book,
      after: updatedBook,
      action: 'import_file_metadata',
      source: 'file_import',
      actor: { userId: auth.userId, username: auth.username },
    });
    const updatedRel = loadBookRelationsMap(deps.db, [id]).get(id);
    const userProgress = deps.db
      .select()
      .from(progress)
      .where(and(eq(progress.userId, auth.userId), eq(progress.bookId, id)))
      .get();

    deps.events.emitLibraryUpdated(coverUpdated ? 'cover_updated' : 'book_updated', id);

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
        coverUpdated,
        sidecarWritten: false,
      },
      200
    );
  });
}
