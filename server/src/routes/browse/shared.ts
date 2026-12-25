import { existsSync } from 'node:fs';
import { dirname } from 'node:path';
import { z } from '@hono/zod-openapi';
import { and, eq, inArray } from 'drizzle-orm';
import { books, type Progress, progress } from '../../db/schema';
import { parseStringListJson } from '../../lib/metadata-utils';
import { resolvePathInsideRoot } from '../../lib/path-safety';
import { resolveSidecarMetadataPath, writeSidecarMetadata } from '../../lib/sidecar';
import { loadLibraryFolderRootMap, resolveBookRootDirFromMap } from '../../services/libraries';
import { loadBookRelationsMap } from '../../services/relations';
import type { AppDependencies } from '../../types';

export const MAX_AUTHOR_IMAGE_BYTES = 15 * 1024 * 1024; // 15 MB

export function resolveAuthorImageFullPath(coversDir: string, imagePath: string): string | null {
  return resolvePathInsideRoot(coversDir, imagePath, { strict: true });
}

export const idParam = z.object({ id: z.string().uuid() });
export const searchQuery = z.object({
  search: z.string().trim().optional(),
  libraryId: z.string().uuid().optional(),
});
export const libraryFilterQuery = z.object({
  libraryId: z.string().uuid().optional(),
});

export function getUserProgressMap(
  deps: AppDependencies,
  userId: string,
  bookIds?: string[]
): Map<string, Progress> {
  if (bookIds !== undefined) {
    if (bookIds.length === 0) return new Map();
    const rows = deps.db
      .select()
      .from(progress)
      .where(and(eq(progress.userId, userId), inArray(progress.bookId, bookIds)))
      .all();
    return new Map(rows.map((r) => [r.bookId, r]));
  }
  const rows = deps.db.select().from(progress).where(eq(progress.userId, userId)).all();
  return new Map(rows.map((r) => [r.bookId, r]));
}

/**
 * Best-effort sync of sidecar `metadata.json` files for books whose entity
 * metadata (authors, narrators, series) was updated via merge/rename/delete.
 * Skips missing books or books whose parent directory does not exist on disk
 * so we never create phantom folders.
 */
export function syncBookSidecars(
  deps: Pick<AppDependencies, 'db' | 'config'>,
  bookIds: string[]
): number {
  const uniqueIds = Array.from(new Set(bookIds));
  if (uniqueIds.length === 0) return 0;

  const affectedBooks = deps.db.select().from(books).where(inArray(books.id, uniqueIds)).all();
  if (affectedBooks.length === 0) return 0;

  const relMap = loadBookRelationsMap(
    deps.db,
    affectedBooks.map((b) => b.id)
  );

  const folderRootMap = loadLibraryFolderRootMap(deps.db);
  let written = 0;
  for (const book of affectedBooks) {
    if (book.missingAt !== null) continue;
    const rootDir = resolveBookRootDirFromMap(folderRootMap, deps.config, book);
    const sidecarPath = resolveSidecarMetadataPath(rootDir, book.relativePath);
    if (!sidecarPath || !existsSync(dirname(sidecarPath))) continue;

    const rel = relMap.get(book.id);
    const ok = writeSidecarMetadata(sidecarPath, {
      title: book.title,
      subtitle: book.subtitle,
      author: book.author,
      narrator: book.narrator,
      series: book.series,
      seriesIndex: book.seriesIndex,
      seriesList: (rel?.seriesList ?? []).map((s) => ({
        name: s.name,
        sequence: s.sequence,
      })),
      publisher: book.publisher,
      description: book.description,
      publishedYear: book.publishedYear,
      publishedDate: book.publishedDate,
      genres: parseStringListJson(book.genresJson),
      tags: parseStringListJson(book.tagsJson),
      language: book.language,
      asin: book.asin,
      isbn: book.isbn,
      explicit: book.explicit,
      abridged: book.abridged,
      matchedSource: book.matchedSource,
      matchedMethod: book.matchedMethod,
      matchedAt: book.matchedAt,
      audioTranscript: book.audioTranscript,
    });
    if (ok) written++;
  }

  return written;
}
