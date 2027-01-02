import { and, asc, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import type { AppDatabase } from '../../db';
import {
  authors,
  bookAuthors,
  bookEbooks,
  bookNarrators,
  bookSeries,
  bookVersions,
  chapters,
  narrators,
  series,
  tracks,
} from '../../db/schema';
import { detectEbookFormat, type EbookFormat } from '../../lib/ebook-formats';
import { chunkArray, queryInChunks } from '../../lib/sql-chunks';

export interface BookRelationsDTO {
  authors: Array<{ id: string; name: string }>;
  narrators: Array<{ id: string; name: string }>;
  seriesList: Array<{ id: string; name: string; sequence: string | null }>;
  sizeBytes?: number;
  trackCount?: number;
  hasEbook?: boolean;
  ebookCount?: number;
  ebookFormats?: EbookFormat[];
  ebookSizeBytes?: number;
  chapterCount?: number;
  audioCodec?: string | null;
}

/**
 * Resolves each book's primary audio codec from its active primary `book_versions` row,
 * falling back to the first non-missing `tracks` row when no version codec is stored.
 */
function loadPrimaryAudioCodecMap(db: AppDatabase, bookIds?: string[]): Map<string, string | null> {
  const codecMap = new Map<string, string | null>();
  if (bookIds && bookIds.length === 0) return codecMap;

  const primaryVersions = bookIds
    ? queryInChunks(bookIds, (chunk) =>
        db
          .select({ bookId: bookVersions.bookId, codec: bookVersions.codec })
          .from(bookVersions)
          .where(
            and(
              inArray(bookVersions.bookId, chunk),
              eq(bookVersions.isPrimary, true),
              isNull(bookVersions.trashedAt)
            )
          )
          .all()
      )
    : db
        .select({ bookId: bookVersions.bookId, codec: bookVersions.codec })
        .from(bookVersions)
        .where(and(eq(bookVersions.isPrimary, true), isNull(bookVersions.trashedAt)))
        .all();

  for (const row of primaryVersions) {
    const normalized = row.codec?.trim() || null;
    if (normalized) {
      codecMap.set(row.bookId, normalized);
    }
  }

  const missingIds = bookIds ? bookIds.filter((id) => !codecMap.has(id)) : null;
  if (missingIds === null || missingIds.length > 0) {
    const fallbackTracks = missingIds
      ? queryInChunks(missingIds, (chunk) =>
          db
            .select({ bookId: tracks.bookId, codec: tracks.codec })
            .from(tracks)
            .where(and(inArray(tracks.bookId, chunk), isNull(tracks.missingAt)))
            .orderBy(asc(tracks.trackIndex))
            .all()
        )
      : db
          .select({ bookId: tracks.bookId, codec: tracks.codec })
          .from(tracks)
          .where(isNull(tracks.missingAt))
          .orderBy(asc(tracks.trackIndex))
          .all();

    for (const row of fallbackTracks) {
      if (codecMap.has(row.bookId)) continue;
      const normalized = row.codec?.trim() || null;
      if (normalized) {
        codecMap.set(row.bookId, normalized);
      }
    }
  }

  return codecMap;
}

/**
 * Loads structured authors, narrators, and seriesList for a set of books in fast batched queries.
 */
export function loadBookRelationsMap(
  db: AppDatabase,
  bookIds?: string[],
  options?: { includeMediaStats?: boolean }
): Map<string, BookRelationsDTO> {
  const includeMediaStats = options?.includeMediaStats ?? true;
  const result = new Map<string, BookRelationsDTO>();
  if (bookIds && bookIds.length === 0) return result;
  const idChunks = bookIds ? chunkArray(bookIds) : null;

  const ensure = (bookId: string): BookRelationsDTO => {
    let entry = result.get(bookId);
    if (!entry) {
      entry = {
        authors: [],
        narrators: [],
        seriesList: [],
        sizeBytes: 0,
        trackCount: 0,
        hasEbook: false,
        ebookSizeBytes: 0,
        chapterCount: 0,
        audioCodec: null,
      };
      result.set(bookId, entry);
    }
    return entry;
  };

  const authorRows = idChunks
    ? idChunks.flatMap((chunk) =>
        db
          .select({
            bookId: bookAuthors.bookId,
            id: authors.id,
            name: authors.name,
            position: bookAuthors.position,
          })
          .from(bookAuthors)
          .innerJoin(authors, eq(bookAuthors.authorId, authors.id))
          .where(inArray(bookAuthors.bookId, chunk))
          .orderBy(asc(bookAuthors.position))
          .all()
      )
    : db
        .select({
          bookId: bookAuthors.bookId,
          id: authors.id,
          name: authors.name,
          position: bookAuthors.position,
        })
        .from(bookAuthors)
        .innerJoin(authors, eq(bookAuthors.authorId, authors.id))
        .orderBy(asc(bookAuthors.position))
        .all();

  for (const r of authorRows) {
    ensure(r.bookId).authors.push({ id: r.id, name: r.name });
  }

  const narratorRows = idChunks
    ? idChunks.flatMap((chunk) =>
        db
          .select({
            bookId: bookNarrators.bookId,
            id: narrators.id,
            name: narrators.name,
            position: bookNarrators.position,
          })
          .from(bookNarrators)
          .innerJoin(narrators, eq(bookNarrators.narratorId, narrators.id))
          .where(inArray(bookNarrators.bookId, chunk))
          .orderBy(asc(bookNarrators.position))
          .all()
      )
    : db
        .select({
          bookId: bookNarrators.bookId,
          id: narrators.id,
          name: narrators.name,
          position: bookNarrators.position,
        })
        .from(bookNarrators)
        .innerJoin(narrators, eq(bookNarrators.narratorId, narrators.id))
        .orderBy(asc(bookNarrators.position))
        .all();

  for (const r of narratorRows) {
    ensure(r.bookId).narrators.push({ id: r.id, name: r.name });
  }

  const seriesRows = idChunks
    ? idChunks.flatMap((chunk) =>
        db
          .select({
            bookId: bookSeries.bookId,
            id: series.id,
            name: series.name,
            sequence: bookSeries.sequence,
            position: bookSeries.position,
          })
          .from(bookSeries)
          .innerJoin(series, eq(bookSeries.seriesId, series.id))
          .where(inArray(bookSeries.bookId, chunk))
          .orderBy(asc(bookSeries.position))
          .all()
      )
    : db
        .select({
          bookId: bookSeries.bookId,
          id: series.id,
          name: series.name,
          sequence: bookSeries.sequence,
          position: bookSeries.position,
        })
        .from(bookSeries)
        .innerJoin(series, eq(bookSeries.seriesId, series.id))
        .orderBy(asc(bookSeries.position))
        .all();

  for (const r of seriesRows) {
    ensure(r.bookId).seriesList.push({ id: r.id, name: r.name, sequence: r.sequence });
  }

  if (!includeMediaStats) {
    return result;
  }

  const primaryTrackCond = or(
    isNull(tracks.versionId),
    and(eq(bookVersions.isPrimary, true), isNull(bookVersions.trashedAt))
  );
  const sizeRows = idChunks
    ? idChunks.flatMap((chunk) =>
        db
          .select({
            bookId: tracks.bookId,
            totalSize: sql<number>`coalesce(sum(${tracks.sizeBytes}), 0)`,
            trackCount: sql<number>`count(*)`,
          })
          .from(tracks)
          .leftJoin(bookVersions, eq(tracks.versionId, bookVersions.id))
          .where(and(inArray(tracks.bookId, chunk), isNull(tracks.missingAt), primaryTrackCond))
          .groupBy(tracks.bookId)
          .all()
      )
    : db
        .select({
          bookId: tracks.bookId,
          totalSize: sql<number>`coalesce(sum(${tracks.sizeBytes}), 0)`,
          trackCount: sql<number>`count(*)`,
        })
        .from(tracks)
        .leftJoin(bookVersions, eq(tracks.versionId, bookVersions.id))
        .where(and(isNull(tracks.missingAt), primaryTrackCond))
        .groupBy(tracks.bookId)
        .all();

  for (const r of sizeRows) {
    const entry = ensure(r.bookId);
    entry.sizeBytes = Math.max(0, Math.round(Number(r.totalSize) || 0));
    entry.trackCount = Math.max(0, Math.round(Number(r.trackCount) || 0));
  }

  const ebookRows = idChunks
    ? idChunks.flatMap((chunk) =>
        db
          .select({
            bookId: bookEbooks.bookId,
            filename: bookEbooks.filename,
            mimeType: bookEbooks.mimeType,
            sizeBytes: bookEbooks.sizeBytes,
            isPrimary: bookEbooks.isPrimary,
            createdAt: bookEbooks.createdAt,
          })
          .from(bookEbooks)
          .where(inArray(bookEbooks.bookId, chunk))
          .orderBy(desc(bookEbooks.isPrimary), asc(bookEbooks.createdAt))
          .all()
      )
    : db
        .select({
          bookId: bookEbooks.bookId,
          filename: bookEbooks.filename,
          mimeType: bookEbooks.mimeType,
          sizeBytes: bookEbooks.sizeBytes,
          isPrimary: bookEbooks.isPrimary,
          createdAt: bookEbooks.createdAt,
        })
        .from(bookEbooks)
        .orderBy(desc(bookEbooks.isPrimary), asc(bookEbooks.createdAt))
        .all();

  for (const r of ebookRows) {
    const entry = ensure(r.bookId);
    const ebSize = Math.max(0, Math.round(Number(r.sizeBytes) || 0));
    const fmt = detectEbookFormat({ filename: r.filename, mimeType: r.mimeType });
    entry.hasEbook = true;
    entry.ebookCount = (entry.ebookCount ?? 0) + 1;
    if (!entry.ebookFormats) entry.ebookFormats = [fmt];
    else if (!entry.ebookFormats.includes(fmt)) entry.ebookFormats.push(fmt);
    entry.ebookSizeBytes = (entry.ebookSizeBytes ?? 0) + ebSize;
    entry.sizeBytes = (entry.sizeBytes ?? 0) + ebSize;
  }

  const chapterRows = idChunks
    ? idChunks.flatMap((chunk) =>
        db
          .select({
            bookId: chapters.bookId,
            chapterCount: sql<number>`count(*)`,
          })
          .from(chapters)
          .innerJoin(tracks, eq(chapters.trackId, tracks.id))
          .leftJoin(bookVersions, eq(tracks.versionId, bookVersions.id))
          .where(and(inArray(chapters.bookId, chunk), isNull(tracks.missingAt), primaryTrackCond))
          .groupBy(chapters.bookId)
          .all()
      )
    : db
        .select({
          bookId: chapters.bookId,
          chapterCount: sql<number>`count(*)`,
        })
        .from(chapters)
        .innerJoin(tracks, eq(chapters.trackId, tracks.id))
        .leftJoin(bookVersions, eq(tracks.versionId, bookVersions.id))
        .where(and(isNull(tracks.missingAt), primaryTrackCond))
        .groupBy(chapters.bookId)
        .all();

  for (const r of chapterRows) {
    ensure(r.bookId).chapterCount = Math.max(0, Math.round(Number(r.chapterCount) || 0));
  }

  if (idChunks) {
    for (const chunk of idChunks) {
      const codecMap = loadPrimaryAudioCodecMap(db, chunk);
      for (const [bookId, codec] of codecMap) {
        ensure(bookId).audioCodec = codec;
      }
    }
  } else {
    const codecMap = loadPrimaryAudioCodecMap(db);
    for (const [bookId, codec] of codecMap) {
      ensure(bookId).audioCodec = codec;
    }
  }

  return result;
}
