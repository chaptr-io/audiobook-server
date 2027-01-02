import { access } from 'node:fs/promises';
import { dirname } from 'node:path';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { books, bookVersions, chapters, tracks } from '../db/schema';
import { getWriteSidecarMetadata } from '../lib/app-settings';
import { createConcurrencyLimiter } from '../lib/concurrency';
import { parseStringListJson } from '../lib/metadata-utils';
import { resolveRealPathInsideRoot } from '../lib/path-safety';
import { queryInChunks } from '../lib/sql-chunks';
import {
  resolveSidecarMetadataPath,
  type SidecarChapterEntry,
  type SidecarLoudness,
  type SidecarRating,
  writeSidecarMetadataAsync,
} from '../lib/sidecar';
import type { AppDependencies } from '../types';
import { loadLibraryFolderRootMap, resolveBookRootDirFromMap } from './libraries';
import { loadBookRelationsMap } from './relations';

export function resolveAuthorImageFullPath(coversDir: string, imagePath: string): string | null {
  return resolveRealPathInsideRoot(coversDir, imagePath, { strict: true });
}

function buildBookSidecarChapters(
  bookTracks: Array<{ id: string; versionId: string | null; durationSec: number }>,
  primaryVersionId: string | null,
  bookChapters: Array<{
    trackId: string;
    chapterIndex: number;
    title: string;
    startSec: number;
    endSec: number;
  }>
): SidecarChapterEntry[] {
  const primaryTracks = primaryVersionId
    ? bookTracks.filter((t) => t.versionId === primaryVersionId || t.versionId === null)
    : bookTracks;
  const activeTracks = primaryTracks.length > 0 ? primaryTracks : bookTracks;
  if (activeTracks.length === 0) return [];

  const activeTrackIdSet = new Set(activeTracks.map((t) => t.id));
  const trackOffsetById = new Map<string, number>();
  let offset = 0;
  for (const t of activeTracks) {
    trackOffsetById.set(t.id, offset);
    offset += Math.max(0, t.durationSec);
  }

  const rows = bookChapters.filter((ch) => activeTrackIdSet.has(ch.trackId));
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
  if (bookTracks.length === 0) return [];

  const rows = db
    .select({
      trackId: chapters.trackId,
      chapterIndex: chapters.chapterIndex,
      title: chapters.title,
      startSec: chapters.startSec,
      endSec: chapters.endSec,
    })
    .from(chapters)
    .where(eq(chapters.bookId, bookId))
    .orderBy(asc(chapters.chapterIndex))
    .all();

  return buildBookSidecarChapters(bookTracks, primaryVersion?.id ?? null, rows);
}

function loadBooksSidecarChaptersMap(
  db: AppDependencies['db'],
  bookIds: string[]
): Map<string, SidecarChapterEntry[]> {
  const result = new Map<string, SidecarChapterEntry[]>();
  if (bookIds.length === 0) return result;

  const primaryVerRows = queryInChunks(bookIds, (chunk) =>
    db
      .select({ bookId: bookVersions.bookId, id: bookVersions.id })
      .from(bookVersions)
      .where(and(inArray(bookVersions.bookId, chunk), eq(bookVersions.isPrimary, true)))
      .all()
  );
  const primaryVerByBook = new Map<string, string>();
  for (const row of primaryVerRows) {
    primaryVerByBook.set(row.bookId, row.id);
  }

  const allTracks = queryInChunks(bookIds, (chunk) =>
    db
      .select({
        bookId: tracks.bookId,
        id: tracks.id,
        versionId: tracks.versionId,
        trackIndex: tracks.trackIndex,
        durationSec: tracks.durationSec,
      })
      .from(tracks)
      .where(and(inArray(tracks.bookId, chunk), isNull(tracks.missingAt)))
      .orderBy(asc(tracks.trackIndex))
      .all()
  );
  const tracksByBook = new Map<
    string,
    Array<{ id: string; versionId: string | null; durationSec: number }>
  >();
  for (const t of allTracks) {
    const list = tracksByBook.get(t.bookId);
    if (list) list.push(t);
    else tracksByBook.set(t.bookId, [t]);
  }

  const allChapters = queryInChunks(bookIds, (chunk) =>
    db
      .select({
        bookId: chapters.bookId,
        trackId: chapters.trackId,
        chapterIndex: chapters.chapterIndex,
        title: chapters.title,
        startSec: chapters.startSec,
        endSec: chapters.endSec,
      })
      .from(chapters)
      .where(inArray(chapters.bookId, chunk))
      .orderBy(asc(chapters.chapterIndex))
      .all()
  );
  const chaptersByBook = new Map<
    string,
    Array<{
      trackId: string;
      chapterIndex: number;
      title: string;
      startSec: number;
      endSec: number;
    }>
  >();
  for (const ch of allChapters) {
    const list = chaptersByBook.get(ch.bookId);
    if (list) list.push(ch);
    else chaptersByBook.set(ch.bookId, [ch]);
  }

  for (const bookId of bookIds) {
    result.set(
      bookId,
      buildBookSidecarChapters(
        tracksByBook.get(bookId) ?? [],
        primaryVerByBook.get(bookId) ?? null,
        chaptersByBook.get(bookId) ?? []
      )
    );
  }
  return result;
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
const SIDECAR_SYNC_CONCURRENCY = 4;

export async function syncBookSidecars(
  deps: Pick<AppDependencies, 'db' | 'config'>,
  bookIds: string[],
  options?: SyncBookSidecarsOptions
): Promise<number> {
  if (!getWriteSidecarMetadata(deps.db)) return 0;
  const uniqueIds = Array.from(new Set(bookIds));
  if (uniqueIds.length === 0) return 0;

  const affectedBooks = deps.db.select().from(books).where(inArray(books.id, uniqueIds)).all();
  if (affectedBooks.length === 0) return 0;

  const relMap = loadBookRelationsMap(
    deps.db,
    affectedBooks.map((b) => b.id)
  );

  const folderRootMap = loadLibraryFolderRootMap(deps.db);
  const chaptersByBook = options?.includeChapters
    ? loadBooksSidecarChaptersMap(
        deps.db,
        affectedBooks.filter((b) => b.missingAt === null && b.trashedAt === null).map((b) => b.id)
      )
    : null;
  const limiter = createConcurrencyLimiter(SIDECAR_SYNC_CONCURRENCY);
  let written = 0;

  await Promise.all(
    affectedBooks.map((book) =>
      limiter.run(async () => {
        if (book.missingAt !== null || book.trashedAt !== null) return;
        const rootDir = resolveBookRootDirFromMap(folderRootMap, deps.config, book);
        const sidecarPath = resolveSidecarMetadataPath(rootDir, book.relativePath);
        if (!sidecarPath) return;
        try {
          await access(dirname(sidecarPath));
        } catch {
          return;
        }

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
        const chaptersPayload = chaptersByBook ? (chaptersByBook.get(book.id) ?? []) : undefined;

        const ok = await writeSidecarMetadataAsync(sidecarPath, {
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
          dramatized: book.dramatized,
          matchedSource: book.matchedSource,
          matchedSourceUrl: book.matchedSourceUrl,
          matchedMethod: book.matchedMethod,
          matchedAt: book.matchedAt,
          audioTranscript: book.audioTranscript,
          rating: ratingPayload,
          ...(loudnessPayload !== undefined ? { loudness: loudnessPayload } : {}),
          ...(chaptersPayload !== undefined ? { chapters: chaptersPayload } : {}),
        });
        if (ok) written++;
      })
    )
  );

  return written;
}
