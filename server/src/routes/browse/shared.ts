import { existsSync } from 'node:fs';
import { dirname } from 'node:path';
import { z } from '@hono/zod-openapi';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { books, bookVersions, chapters, type Progress, progress, tracks } from '../../db/schema';
import { parseStringListJson } from '../../lib/metadata-utils';
import { resolvePathInsideRoot } from '../../lib/path-safety';
import {
  resolveSidecarMetadataPath,
  type SidecarChapterEntry,
  type SidecarLoudness,
  type SidecarRating,
  writeSidecarMetadata,
} from '../../lib/sidecar';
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

export function loadBookSidecarChapters(
  db: AppDependencies['db'],
  bookId: string
): SidecarChapterEntry[] {
  const primaryVersion = db
    .select({ id: bookVersions.id })
    .from(bookVersions)
    .where(and(eq(bookVersions.bookId, bookId), eq(bookVersions.isPrimary, true)))
    .get();

  const bookTracks = db
    .select({ id: tracks.id, versionId: tracks.versionId, durationSec: tracks.durationSec })
    .from(tracks)
    .where(and(eq(tracks.bookId, bookId), isNull(tracks.missingAt)))
    .orderBy(asc(tracks.trackIndex))
    .all();
  const primaryTracks = primaryVersion
    ? bookTracks.filter((t) => t.versionId === primaryVersion.id || t.versionId === null)
    : bookTracks;
  const activeTracks = primaryTracks.length > 0 ? primaryTracks : bookTracks;
  if (activeTracks.length === 0) return [];

  const trackIds = activeTracks.map((t) => t.id);
  const trackOffsetById = new Map<string, number>();
  let offset = 0;
  for (const t of activeTracks) {
    trackOffsetById.set(t.id, offset);
    offset += Math.max(0, t.durationSec);
  }

  const rows = db
    .select()
    .from(chapters)
    .where(and(eq(chapters.bookId, bookId), inArray(chapters.trackId, trackIds)))
    .orderBy(asc(chapters.chapterIndex))
    .all();

  const trackOrderIndex = new Map(activeTracks.map((t, idx) => [t.id, idx]));
  rows.sort((a, b) => {
    const ta = trackOrderIndex.get(a.trackId) ?? 0;
    const tb = trackOrderIndex.get(b.trackId) ?? 0;
    if (ta !== tb) return ta - tb;
    return a.chapterIndex - b.chapterIndex;
  });

  return rows.map((ch) => {
    const baseOffset = trackOffsetById.get(ch.trackId) ?? 0;
    return {
      title: ch.title,
      startSec: Math.round((baseOffset + ch.startSec) * 1000) / 1000,
      endSec: Math.round((baseOffset + ch.endSec) * 1000) / 1000,
    };
  });
}

export interface SyncBookSidecarsOptions {
  includeChapters?: boolean;
  includeLoudness?: boolean;
}

/**
 * Best-effort sync of sidecar `metadata.json` files for books whose metadata
 * (book fields, authors, narrators, series, ratings, transcript, loudness, chapters)
 * was updated. Skips missing/trashed books or books whose parent directory does not
 * exist on disk so we never create phantom folders.
 */
export function syncBookSidecars(
  deps: Pick<AppDependencies, 'db' | 'config'>,
  bookIds: string[],
  options?: SyncBookSidecarsOptions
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
    if (book.missingAt !== null || book.trashedAt !== null) continue;
    const rootDir = resolveBookRootDirFromMap(folderRootMap, deps.config, book);
    const sidecarPath = resolveSidecarMetadataPath(rootDir, book.relativePath);
    if (!sidecarPath || !existsSync(dirname(sidecarPath))) continue;

    const rel = relMap.get(book.id);
    const ratingPayload: SidecarRating | null =
      book.rating !== null || book.ratingCheckedAt !== null
        ? {
            rating: book.rating,
            ratingCount: book.ratingCount,
            ratingSource: book.ratingSource,
            ratingCheckedAt: book.ratingCheckedAt,
          }
        : null;
    const loudnessPayload: SidecarLoudness | null | undefined = options?.includeLoudness
      ? book.loudnessI !== null && book.loudnessTp !== null
        ? {
            integratedLufs: book.loudnessI,
            truePeakDb: book.loudnessTp,
            lra: book.loudnessLra,
            analyzedAt: book.loudnessAnalyzedAt,
          }
        : null
      : undefined;
    const chaptersPayload = options?.includeChapters
      ? loadBookSidecarChapters(deps.db, book.id)
      : undefined;

    const ok = writeSidecarMetadata(sidecarPath, {
      title: book.title,
      subtitle: book.subtitle,
      author: book.author,
      authors: rel ? rel.authors.map((a) => a.name) : undefined,
      narrator: book.narrator,
      narrators: rel ? rel.narrators.map((n) => n.name) : undefined,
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
      rating: ratingPayload,
      ...(loudnessPayload !== undefined ? { loudness: loudnessPayload } : {}),
      ...(chaptersPayload !== undefined ? { chapters: chaptersPayload } : {}),
    });
    if (ok) written++;
  }

  return written;
}
