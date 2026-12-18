import type { Database } from 'bun:sqlite';
import { existsSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { and, asc, eq, isNull } from 'drizzle-orm';
import type { AppConfig } from '../config';
import type { AppDatabase } from '../db';
import { type Book, books, type Track, tracks } from '../db/schema';
import { extractCoverPaletteJsonFromFile } from '../lib/cover-palette';
import { invalidateCoverThumbnail } from '../lib/cover-thumbs';
import {
  createAbortError,
  extractAndResizeCover,
  isAbortError,
  type ProbeResult,
  parseMetadataFromTags,
  probeAudioFile,
} from '../lib/ffprobe';
import {
  buildCachedFileMetadataSnapshotFromProbe,
  serializeCachedFileMetadataSnapshot,
} from '../lib/file-metadata-sync';
import { readId3v2Metadata } from '../lib/id3v2';
import { extractEmbeddedCoverBytes, inspectImageFile } from '../lib/image-info';
import {
  normalizeStringList,
  parseStringListJson,
  serializeStringListJson,
} from '../lib/metadata-utils';
import { toCoverHashToken } from '../lib/serializers';
import {
  resolveSidecarMetadataPath,
  writeSidecarCoverFromBytesOrCache,
  writeSidecarMetadata,
} from '../lib/sidecar';
import { syncBookSidecars } from '../routes/browse/shared';
import { recordBookDiff } from './book-history';
import { getBookRootDir, getTrackRootDir } from './libraries';
import {
  cleanupOrphanedEntities,
  loadBookRelationsMap,
  type SeriesEntryInput,
  splitNames,
  syncBookRelations,
} from './relations';

export interface ImportFileMetadataProgressUpdate {
  stage: string;
  currentFile?: string | null;
  bookFraction?: number;
}

export interface ImportFileMetadataOptions {
  trackId?: string;
  importCover?: boolean;
  writeSidecar?: boolean;
  signal?: AbortSignal;
  onProgress?: (update: ImportFileMetadataProgressUpdate) => void;
}

export interface ImportFileMetadataResult {
  ok: boolean;
  changed: boolean;
  coverUpdated: boolean;
  sidecarWritten: boolean;
  fieldsUpdated: string[];
  skippedReason?: string;
  error?: string;
}

import { isInsideRoot } from '../lib/path-safety';

/**
 * Probes a book's embedded audio file tags (using the fast ID3v2 path for MP3s and
 * ffprobe otherwise), merges non-empty tag fields onto the database book record,
 * optionally imports embedded cover art, and optionally updates sidecar metadata.json.
 */
export async function importFileMetadataForBook(params: {
  db: AppDatabase;
  sqlite: Database;
  config: AppConfig;
  book: Book;
  options?: ImportFileMetadataOptions;
}): Promise<ImportFileMetadataResult> {
  const { db, sqlite, config, book } = params;
  const importCover = params.options?.importCover ?? false;
  const writeSidecar = params.options?.writeSidecar ?? false;
  const requestedTrackId = params.options?.trackId;
  const signal = params.options?.signal;
  const onProgress = params.options?.onProgress;

  if (signal?.aborted) {
    throw createAbortError('Import file metadata cancelled');
  }

  const bookTracks = db
    .select()
    .from(tracks)
    .where(and(eq(tracks.bookId, book.id), isNull(tracks.missingAt)))
    .orderBy(asc(tracks.trackIndex))
    .all();

  if (bookTracks.length === 0) {
    return {
      ok: false,
      changed: false,
      coverUpdated: false,
      sidecarWritten: false,
      fieldsUpdated: [],
      error: 'No active audio tracks found for this book.',
    };
  }

  let targetTrack: Track | undefined;
  if (requestedTrackId) {
    targetTrack = bookTracks.find((t) => t.id === requestedTrackId);
    if (!targetTrack) {
      return {
        ok: false,
        changed: false,
        coverUpdated: false,
        sidecarWritten: false,
        fieldsUpdated: [],
        error: 'Requested audio track not found for this book.',
      };
    }
  } else {
    targetTrack = bookTracks[0]!;
  }

  const trackRootDir = getTrackRootDir(db, config, targetTrack);
  const absTrackPath = resolve(trackRootDir, targetTrack.relativePath);
  if (!isInsideRoot(trackRootDir, absTrackPath) || !existsSync(absTrackPath)) {
    return {
      ok: false,
      changed: false,
      coverUpdated: false,
      sidecarWritten: false,
      fieldsUpdated: [],
      error: 'Audio file not found on disk.',
    };
  }

  let probed: ProbeResult | null = null;
  let embeddedCoverBytes: Uint8Array | null = null;

  onProgress?.({
    stage: 'Reading audio tags',
    currentFile: targetTrack.filename,
    bookFraction: 0.2,
  });

  try {
    const isMp3 =
      extname(absTrackPath).toLowerCase() === '.mp3' || targetTrack.codec?.toLowerCase() === 'mp3';

    if (isMp3) {
      const id3 = readId3v2Metadata(absTrackPath, { includeCover: importCover });
      const hasMeaningfulId3 =
        id3 !== null &&
        !id3.hasUnsupportedFrame &&
        (id3.hasEmbeddedCover ||
          id3.chapters.length > 0 ||
          Object.keys(id3.rawTags).some((k) => k.toLowerCase() !== 'encoder'));

      if (hasMeaningfulId3 && id3) {
        const parsedMeta = parseMetadataFromTags(id3.rawTags);
        probed = {
          durationSec: targetTrack.durationSec,
          codec: targetTrack.codec ?? 'mp3',
          bitrate: targetTrack.bitrate ?? null,
          ...parsedMeta,
          hasEmbeddedCover: id3.hasEmbeddedCover,
          chapters: id3.chapters,
          rawTags: id3.rawTags,
        };
        embeddedCoverBytes = id3.coverBytes;
      }
    }

    if (!probed) {
      probed = await probeAudioFile(absTrackPath, signal);
      if (importCover && probed.hasEmbeddedCover) {
        onProgress?.({
          stage: 'Extracting embedded cover',
          currentFile: targetTrack.filename,
          bookFraction: 0.6,
        });
        embeddedCoverBytes = await extractEmbeddedCoverBytes(absTrackPath);
      }
    }
  } catch (err) {
    if (isAbortError(err) || signal?.aborted) {
      throw err;
    }
    return {
      ok: false,
      changed: false,
      coverUpdated: false,
      sidecarWritten: false,
      fieldsUpdated: [],
      error: err instanceof Error ? err.message : 'Failed to probe audio file.',
    };
  }

  const isPrimaryTrack = targetTrack.id === bookTracks[0]!.id;
  if (isPrimaryTrack) {
    let coverBytesForCache = embeddedCoverBytes;
    if (probed.hasEmbeddedCover && !coverBytesForCache) {
      onProgress?.({
        stage: 'Extracting embedded cover',
        currentFile: targetTrack.filename,
        bookFraction: 0.6,
      });
      try {
        coverBytesForCache = await extractEmbeddedCoverBytes(absTrackPath);
      } catch {
        coverBytesForCache = null;
      }
    }
    const cachedSnapshot = buildCachedFileMetadataSnapshotFromProbe({
      probed,
      embeddedCoverBytes: coverBytesForCache,
      track: targetTrack,
      isSingleFile: book.isSingleFile,
    });
    db.update(books)
      .set({
        fileMetadataJson: serializeCachedFileMetadataSnapshot(cachedSnapshot),
        updatedAt: new Date().toISOString(),
      })
      .where(eq(books.id, book.id))
      .run();
  }

  const fileTitle = book.isSingleFile
    ? (probed.title ?? probed.album ?? null)
    : (probed.album ?? probed.title ?? null);
  const fileAuthors = splitNames(probed.albumArtist ?? probed.artist);
  const fileNarrators = splitNames(probed.narrator);
  const fileSeries: SeriesEntryInput[] =
    probed.seriesList.length > 0
      ? probed.seriesList.map((s) => ({ name: s.name, sequence: s.sequence }))
      : probed.series
        ? [{ name: probed.series, sequence: probed.seriesIndex }]
        : [];

  const lowerTagKeys = new Set(Object.keys(probed.rawTags).map((k) => k.toLowerCase()));
  const hasExplicitTag =
    lowerTagKeys.has('explicit') ||
    lowerTagKeys.has('itunesadvisory') ||
    lowerTagKeys.has('rtng') ||
    lowerTagKeys.has('advisory');
  const hasAbridgedTag = lowerTagKeys.has('abridged');

  const fieldsUpdated: string[] = [];
  if (fileTitle) fieldsUpdated.push('title');
  if (probed.subtitle) fieldsUpdated.push('subtitle');
  if (fileAuthors.length > 0) fieldsUpdated.push('authors');
  if (fileNarrators.length > 0) fieldsUpdated.push('narrators');
  if (fileSeries.length > 0) fieldsUpdated.push('series');
  if (probed.publisher) fieldsUpdated.push('publisher');
  if (probed.description) fieldsUpdated.push('description');
  if (probed.publishedYear !== null) fieldsUpdated.push('publishedYear');
  if (probed.publishedDate) fieldsUpdated.push('publishedDate');
  if (probed.genres.length > 0) fieldsUpdated.push('genres');
  if (probed.tags.length > 0) fieldsUpdated.push('tags');
  if (probed.language) fieldsUpdated.push('language');
  if (probed.asin) fieldsUpdated.push('asin');
  if (probed.isbn) fieldsUpdated.push('isbn');
  if (hasExplicitTag) fieldsUpdated.push('explicit');
  if (hasAbridgedTag) fieldsUpdated.push('abridged');

  const canImportCover = importCover && probed.hasEmbeddedCover;
  if (fieldsUpdated.length === 0 && !canImportCover) {
    return {
      ok: true,
      changed: false,
      coverUpdated: false,
      sidecarWritten: false,
      fieldsUpdated: [],
      skippedReason: 'Audio file has no embedded metadata tags',
    };
  }

  onProgress?.({
    stage: writeSidecar ? 'Updating database & sidecar' : 'Updating database',
    currentFile: null,
    bookFraction: 0.85,
  });

  const existingRel = loadBookRelationsMap(db, [book.id]).get(book.id);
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

  const nextTitle = fileTitle ?? book.title;
  const nextSubtitle = probed.subtitle ?? book.subtitle;
  const nextAuthors = fileAuthors.length > 0 ? fileAuthors : existingAuthors;
  const nextNarrators = fileNarrators.length > 0 ? fileNarrators : existingNarrators;
  const nextSeries = fileSeries.length > 0 ? fileSeries : existingSeries;
  const nextPublisher = probed.publisher ?? book.publisher;
  const nextDescription = probed.description ?? book.description;
  const nextPublishedYear =
    probed.publishedYear !== null ? probed.publishedYear : book.publishedYear;
  const nextPublishedDate = probed.publishedDate ?? book.publishedDate;
  const nextGenres =
    probed.genres.length > 0
      ? normalizeStringList(probed.genres)
      : parseStringListJson(book.genresJson);
  const nextTags =
    probed.tags.length > 0 ? normalizeStringList(probed.tags) : parseStringListJson(book.tagsJson);
  const nextLanguage = probed.language ?? book.language;
  const nextAsin = probed.asin ?? book.asin;
  const nextIsbn = probed.isbn ?? book.isbn;
  const nextExplicit = hasExplicitTag ? probed.explicit : book.explicit;
  const nextAbridged = hasAbridgedTag ? probed.abridged : book.abridged;

  const nowIso = new Date().toISOString();
  let siblingBookIds: string[] = [];
  const tx = sqlite.transaction(() => {
    const summaries = syncBookRelations(
      db,
      book.id,
      {
        authors: nextAuthors,
        narrators: nextNarrators,
        series: nextSeries,
      },
      nowIso,
      { updateEntityCasing: true }
    );
    siblingBookIds = summaries.siblingBookIds;

    db.update(books)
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
        updatedAt: nowIso,
      })
      .where(eq(books.id, book.id))
      .run();

    cleanupOrphanedEntities(db);
  });
  tx();

  if (siblingBookIds.length > 0) {
    syncBookSidecars({ db, config }, siblingBookIds);
  }

  const bookRootDir = getBookRootDir(db, config, book);

  let coverUpdated = false;
  if (canImportCover) {
    const coverFilename = `${book.id}.jpg`;
    const cachedCoverPath = join(config.coversDir, coverFilename);
    const ok = await extractAndResizeCover(absTrackPath, cachedCoverPath);
    if (ok) {
      writeSidecarCoverFromBytesOrCache({
        audiobooksDir: bookRootDir,
        bookRelativePath: book.relativePath,
        rawBytes: embeddedCoverBytes,
        cachedCoverPath,
      });

      invalidateCoverThumbnail(config.coversDir, book.id);
      const cachedMeta = inspectImageFile(cachedCoverPath);
      const coverPaletteJson = await extractCoverPaletteJsonFromFile(cachedCoverPath);
      db.update(books)
        .set({
          coverPath: coverFilename,
          coverMime: cachedMeta?.mimeType ?? 'image/jpeg',
          coverHash: toCoverHashToken(cachedMeta?.sha256),
          coverPaletteJson,
          updatedAt: new Date().toISOString(),
        })
        .where(eq(books.id, book.id))
        .run();
      coverUpdated = true;
    }
  }

  const afterImportBook = db.select().from(books).where(eq(books.id, book.id)).get();
  if (afterImportBook) {
    recordBookDiff(db, {
      before: book,
      after: afterImportBook,
      action: 'import_file_metadata',
      source: 'file_import',
    });
  }

  let sidecarWritten = false;
  if (writeSidecar) {
    const updatedBook = db.select().from(books).where(eq(books.id, book.id)).get();
    if (updatedBook) {
      const updatedRel = loadBookRelationsMap(db, [book.id]).get(book.id);
      const sidecarPath = resolveSidecarMetadataPath(bookRootDir, updatedBook.relativePath);
      if (sidecarPath) {
        sidecarWritten = writeSidecarMetadata(sidecarPath, {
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
  }

  return {
    ok: true,
    changed: fieldsUpdated.length > 0 || coverUpdated || sidecarWritten,
    coverUpdated,
    sidecarWritten,
    fieldsUpdated,
  };
}
