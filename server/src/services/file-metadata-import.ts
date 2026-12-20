import type { Database } from 'bun:sqlite';
import { existsSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { and, asc, eq, isNotNull, isNull } from 'drizzle-orm';
import type { AppConfig } from '../config';
import type { AppDatabase } from '../db';
import { type Book, books, bookVersions, type Track, tracks } from '../db/schema';
import { getBookHistoryEnabled } from '../lib/app-settings';
import { archiveBookCover } from '../lib/cover-history';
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
import { readId3v2MetadataAsync } from '../lib/id3v2';
import { extractEmbeddedCoverBytes, inspectImageFile } from '../lib/image-info';
import {
  normalizeStringList,
  parseStringListJson,
  serializeStringListJson,
} from '../lib/metadata-utils';
import { isInsideRoot } from '../lib/path-safety';
import { toCoverHashToken } from '../lib/serializers';
import {
  resolveSidecarMetadataPath,
  writeSidecarCoverFromBytesOrCache,
  writeSidecarMetadata,
} from '../lib/sidecar';
import { syncBookSidecars } from '../routes/browse/shared';
import { type BookHistoryActor, recordBookDiff } from './book-history';
import { getNonPrimaryVersionIds } from './book-versions';
import { getBookRootDir, getTrackRootDir } from './libraries';
import {
  cleanupOrphanedEntities,
  loadBookRelationsMap,
  reconcileBookSeriesAudibleMissing,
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
  actor?: BookHistoryActor | null;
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

/**
 * Probes a book's embedded audio file tags (using the fast async ID3v2 path for MP3s and
 * ffprobe otherwise), merges non-empty tag fields onto the live database book record,
 * optionally imports embedded cover art (archiving prior/new covers for history revert),
 * and optionally updates sidecar metadata.json.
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
  const actor = params.options?.actor ?? null;
  const signal = params.options?.signal;
  const onProgress = params.options?.onProgress;

  if (signal?.aborted) {
    throw createAbortError('Import file metadata cancelled');
  }

  const trashedVersionIds = new Set(
    db
      .select({ id: bookVersions.id })
      .from(bookVersions)
      .where(and(eq(bookVersions.bookId, book.id), isNotNull(bookVersions.trashedAt)))
      .all()
      .map((r) => r.id)
  );
  const nonPrimaryVersionIds = getNonPrimaryVersionIds(db, book.id);

  const allBookTracks = db
    .select()
    .from(tracks)
    .where(and(eq(tracks.bookId, book.id), isNull(tracks.missingAt)))
    .orderBy(asc(tracks.trackIndex))
    .all()
    .filter((t) => !t.versionId || !trashedVersionIds.has(t.versionId));

  const primaryTracks = allBookTracks.filter(
    (t) => !t.versionId || !nonPrimaryVersionIds.has(t.versionId)
  );

  if (allBookTracks.length === 0) {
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
    targetTrack = allBookTracks.find((t) => t.id === requestedTrackId);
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
    targetTrack = primaryTracks[0] ?? allBookTracks[0]!;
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

  const isPrimaryTrack =
    primaryTracks.length > 0
      ? targetTrack.id === primaryTracks[0]!.id
      : targetTrack.id === allBookTracks[0]!.id;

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
      const id3 = await readId3v2MetadataAsync(absTrackPath, {
        includeCover: importCover || isPrimaryTrack,
      });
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
      if ((importCover || isPrimaryTrack) && probed.hasEmbeddedCover) {
        onProgress?.({
          stage: 'Extracting embedded cover',
          currentFile: targetTrack.filename,
          bookFraction: 0.6,
        });
        embeddedCoverBytes = await extractEmbeddedCoverBytes(absTrackPath, signal);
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

  if (signal?.aborted) {
    throw createAbortError('Import file metadata cancelled');
  }

  if (isPrimaryTrack && probed.hasEmbeddedCover && !embeddedCoverBytes) {
    onProgress?.({
      stage: 'Extracting embedded cover',
      currentFile: targetTrack.filename,
      bookFraction: 0.6,
    });
    try {
      embeddedCoverBytes = await extractEmbeddedCoverBytes(absTrackPath, signal);
    } catch (err) {
      if (isAbortError(err) || signal?.aborted) {
        throw err;
      }
      embeddedCoverBytes = null;
    }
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

  const persistPrimarySnapshotOnly = () => {
    if (!isPrimaryTrack) return;
    const cachedSnapshot = buildCachedFileMetadataSnapshotFromProbe({
      probed: probed!,
      embeddedCoverBytes,
      track: targetTrack!,
      isSingleFile: book.isSingleFile,
    });
    db.update(books)
      .set({
        fileMetadataJson: serializeCachedFileMetadataSnapshot(cachedSnapshot),
        updatedAt: new Date().toISOString(),
      })
      .where(eq(books.id, book.id))
      .run();
  };

  if (fieldsUpdated.length === 0 && !canImportCover) {
    persistPrimarySnapshotOnly();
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

  // Prepare resized cover to a temp file BEFORE modifying the live cover or DB so
  // failures leave DB and coversDir consistent.
  const coverFilename = `${book.id}.jpg`;
  const cachedCoverPath = join(config.coversDir, coverFilename);
  let stagedCoverPath: string | null = null;
  let stagedCoverMeta: ReturnType<typeof inspectImageFile> = null;
  let stagedCoverPaletteJson: string | null = null;
  let coverBytesForSnapshot = embeddedCoverBytes;

  if (canImportCover) {
    const tmpCoverPath = join(
      config.coversDir,
      `.${book.id}.import.${process.pid}.${Date.now()}.jpg`
    );
    const ok = await extractAndResizeCover(absTrackPath, tmpCoverPath, signal, embeddedCoverBytes);
    if (signal?.aborted) {
      rmSync(tmpCoverPath, { force: true });
      throw createAbortError('Import file metadata cancelled');
    }
    if (ok && existsSync(tmpCoverPath)) {
      stagedCoverPath = tmpCoverPath;
      stagedCoverMeta = inspectImageFile(tmpCoverPath);
      stagedCoverPaletteJson = await extractCoverPaletteJsonFromFile(tmpCoverPath);
      try {
        // Use the normalized cached bytes for fileMetadataJson.cover hash so >2400px / BMP
        // embedded covers match books.coverHash immediately after import.
        coverBytesForSnapshot = readFileSync(tmpCoverPath);
      } catch {
        // keep embeddedCoverBytes as fallback
      }
    } else {
      rmSync(tmpCoverPath, { force: true });
    }
  }

  const cachedSnapshotJson = isPrimaryTrack
    ? serializeCachedFileMetadataSnapshot(
        buildCachedFileMetadataSnapshotFromProbe({
          probed,
          embeddedCoverBytes: coverBytesForSnapshot,
          track: targetTrack,
          isSingleFile: book.isSingleFile,
        })
      )
    : undefined;

  const nowIso = new Date().toISOString();
  let beforeBook: Book | undefined;
  let siblingBookIds: string[] = [];
  let coverUpdated = false;
  let historyEnabled = false;
  let bookRootDir = getBookRootDir(db, config, book);

  const tx = sqlite.transaction(() => {
    const liveBook = db.select().from(books).where(eq(books.id, book.id)).get();
    if (!liveBook) return;
    beforeBook = liveBook;
    historyEnabled = getBookHistoryEnabled(db);
    bookRootDir = getBookRootDir(db, config, liveBook);

    const existingRel = loadBookRelationsMap(db, [liveBook.id]).get(liveBook.id);
    const existingAuthors =
      existingRel && existingRel.authors.length > 0
        ? existingRel.authors.map((a) => a.name)
        : splitNames(liveBook.author);
    const existingNarrators =
      existingRel && existingRel.narrators.length > 0
        ? existingRel.narrators.map((n) => n.name)
        : splitNames(liveBook.narrator);
    const existingSeries: SeriesEntryInput[] =
      existingRel && existingRel.seriesList.length > 0
        ? existingRel.seriesList.map((s) => ({ name: s.name, sequence: s.sequence }))
        : liveBook.series
          ? [{ name: liveBook.series, sequence: liveBook.seriesIndex }]
          : [];

    const nextTitle = fileTitle ?? liveBook.title;
    const nextSubtitle = probed.subtitle ?? liveBook.subtitle;
    const nextAuthors = fileAuthors.length > 0 ? fileAuthors : existingAuthors;
    const nextNarrators = fileNarrators.length > 0 ? fileNarrators : existingNarrators;
    const nextSeries = fileSeries.length > 0 ? fileSeries : existingSeries;
    const nextPublisher = probed.publisher ?? liveBook.publisher;
    const nextDescription = probed.description ?? liveBook.description;
    const nextPublishedYear =
      probed.publishedYear !== null ? probed.publishedYear : liveBook.publishedYear;
    const nextPublishedDate = probed.publishedDate ?? liveBook.publishedDate;
    const nextGenres =
      probed.genres.length > 0
        ? normalizeStringList(probed.genres)
        : parseStringListJson(liveBook.genresJson);
    const nextTags =
      probed.tags.length > 0
        ? normalizeStringList(probed.tags)
        : parseStringListJson(liveBook.tagsJson);
    const nextLanguage = probed.language ?? liveBook.language;
    const nextAsin = probed.asin ?? liveBook.asin;
    const nextIsbn = probed.isbn ?? liveBook.isbn;
    const nextExplicit = hasExplicitTag ? probed.explicit : liveBook.explicit;
    const nextAbridged = hasAbridgedTag ? probed.abridged : liveBook.abridged;

    const summaries = syncBookRelations(
      db,
      liveBook.id,
      {
        authors: nextAuthors,
        narrators: nextNarrators,
        series: nextSeries,
      },
      nowIso,
      { updateEntityCasing: true }
    );
    siblingBookIds = summaries.siblingBookIds;

    const updatePayload: Record<string, unknown> = {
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
      metadataUpdatedAt: nowIso,
      updatedAt: nowIso,
    };
    if (cachedSnapshotJson !== undefined) {
      updatePayload.fileMetadataJson = cachedSnapshotJson;
    }

    if (stagedCoverPath) {
      if (historyEnabled && liveBook.coverPath && liveBook.coverHash) {
        archiveBookCover(config.coversDir, liveBook.id, liveBook.coverPath, liveBook.coverHash);
      }
      renameSync(stagedCoverPath, cachedCoverPath);
      stagedCoverPath = null;
      const newHash = toCoverHashToken(stagedCoverMeta?.sha256);
      if (historyEnabled && newHash) {
        archiveBookCover(config.coversDir, liveBook.id, coverFilename, newHash);
      }
      updatePayload.coverPath = coverFilename;
      updatePayload.coverMime = stagedCoverMeta?.mimeType ?? 'image/jpeg';
      updatePayload.coverHash = newHash;
      updatePayload.coverPaletteJson = stagedCoverPaletteJson;
      updatePayload.coverUpdatedAt = nowIso;
      coverUpdated = true;
    }

    db.update(books)
      .set(updatePayload as typeof books.$inferInsert)
      .where(eq(books.id, liveBook.id))
      .run();

    reconcileBookSeriesAudibleMissing(db, liveBook.id);
    cleanupOrphanedEntities(db);
  });

  try {
    tx();
  } finally {
    if (stagedCoverPath) {
      rmSync(stagedCoverPath, { force: true });
    }
  }

  if (!beforeBook) {
    return {
      ok: false,
      changed: false,
      coverUpdated: false,
      sidecarWritten: false,
      fieldsUpdated: [],
      error: 'Book no longer exists.',
    };
  }

  if (coverUpdated) {
    writeSidecarCoverFromBytesOrCache({
      audiobooksDir: bookRootDir,
      bookRelativePath: beforeBook.relativePath,
      rawBytes: coverBytesForSnapshot,
      cachedCoverPath,
    });
    invalidateCoverThumbnail(config.coversDir, beforeBook.id);
  }

  if (siblingBookIds.length > 0) {
    syncBookSidecars({ db, config }, siblingBookIds);
  }

  const afterImportBook = db.select().from(books).where(eq(books.id, beforeBook.id)).get();
  if (afterImportBook) {
    recordBookDiff(db, {
      before: beforeBook,
      after: afterImportBook,
      action: 'import_file_metadata',
      source: 'file_import',
      actor,
    });
  }

  let sidecarWritten = false;
  if (writeSidecar && afterImportBook) {
    const updatedRel = loadBookRelationsMap(db, [afterImportBook.id]).get(afterImportBook.id);
    const sidecarPath = resolveSidecarMetadataPath(bookRootDir, afterImportBook.relativePath);
    if (sidecarPath) {
      sidecarWritten = writeSidecarMetadata(sidecarPath, {
        title: afterImportBook.title,
        subtitle: afterImportBook.subtitle,
        author: afterImportBook.author,
        narrator: afterImportBook.narrator,
        series: afterImportBook.series,
        seriesIndex: afterImportBook.seriesIndex,
        seriesList: (updatedRel?.seriesList ?? []).map((s) => ({
          name: s.name,
          sequence: s.sequence,
        })),
        publisher: afterImportBook.publisher,
        description: afterImportBook.description,
        publishedYear: afterImportBook.publishedYear,
        publishedDate: afterImportBook.publishedDate,
        genres: parseStringListJson(afterImportBook.genresJson),
        tags: parseStringListJson(afterImportBook.tagsJson),
        language: afterImportBook.language,
        asin: afterImportBook.asin,
        isbn: afterImportBook.isbn,
        explicit: afterImportBook.explicit,
        abridged: afterImportBook.abridged,
        matchedSource: afterImportBook.matchedSource,
        matchedMethod: afterImportBook.matchedMethod,
        matchedAt: afterImportBook.matchedAt,
      });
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
