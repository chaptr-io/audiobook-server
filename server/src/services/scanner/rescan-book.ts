import type { Database } from 'bun:sqlite';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { and, eq, isNull } from 'drizzle-orm';
import type { AppConfig } from '../../config';
import type { AppDatabase } from '../../db';
import { books, chapters, libraries, type Track, tracks } from '../../db/schema';
import { extractCoverPaletteJsonFromFile } from '../../lib/cover-palette';
import { invalidateCoverThumbnail } from '../../lib/cover-thumbs';
import { computeFileFingerprint, generateId } from '../../lib/crypto';
import { probeAudioFileFast as probeAudioFile } from '../../lib/fast-probe';
import {
  createAbortError,
  extractAndResizeCover,
  isAbortError,
  type ProbeResult,
} from '../../lib/ffprobe';
import {
  buildCachedFileMetadataSnapshotFromProbe,
  isCachedFileMetadataFresh,
  parseCachedFileMetadataSnapshot,
  serializeCachedFileMetadataSnapshot,
} from '../../lib/file-metadata-sync';
import { extractEmbeddedCoverBytes, inspectImageFile } from '../../lib/image-info';
import { compareTracks } from '../../lib/natural-sort';
import { isInsideRoot, resolveCoverPath } from '../../lib/path-safety';
import { toCoverHashToken } from '../../lib/serializers';
import { isStandaloneFileBook } from '../../lib/series-folder';
import {
  readSidecarMetadataAsync,
  resolveSidecarMetadataPath,
  type SidecarMetadata,
  syncCachedCoverMtime,
  writeSidecarCoverFromBytesOrCache,
} from '../../lib/sidecar';
import { isInternalTempName } from '../../lib/temp-names';
import {
  type BookChapterSnapshot,
  type BookHistoryChange,
  chaptersSnapshotsEqual,
  recordBookDiff,
} from '../book-history';
import { getNonPrimaryVersionIds } from '../book-versions';
import { getBookRootDir } from '../libraries';
import {
  cleanupOrphanedEntities,
  loadBookRelationsMap,
  resolveCanonicalBookEntities,
  syncBookRelations,
} from '../relations';
import {
  findExternalCover,
  resolveBookMetadata,
  resolveEffectiveChaptersForBook,
} from './metadata-resolver';
import { reconcileUnseenTracks } from './reconcile-unseen-tracks';
import type { RescanBookProgressUpdate, RescanBookResult } from './types';
import {
  AUDIO_EXTENSIONS,
  type BookGroup,
  COVER_EXTENSIONS,
  getMimeTypeForExt,
  type PreparedTrack,
  pathKey,
  runWithConcurrency,
  toPosixRelative,
  walkAudioFiles,
} from './walk-and-group';

export interface RescanBookContext {
  config: AppConfig;
  db: AppDatabase;
  sqlite: Database;
  countActiveTracks: (bookId: string) => number;
  loadChapterSnapshot: (bookId: string) => BookChapterSnapshot[];
}

export async function rescanSingleBook(
  ctx: RescanBookContext,
  bookId: string,
  options: {
    rescanMetadata?: boolean;
    signal?: AbortSignal;
    onProgress?: (update: RescanBookProgressUpdate) => void;
  } = {}
): Promise<RescanBookResult> {
  const rescanMetadata = options.rescanMetadata ?? true;
  const signal = options.signal;
  const onProgress = options.onProgress;
  if (signal?.aborted) {
    throw createAbortError('Re-scan cancelled');
  }
  const book = ctx.db.select().from(books).where(eq(books.id, bookId)).get();
  if (!book) {
    return {
      ok: false,
      status: 'not_found',
      tracksScanned: 0,
      coverRefreshed: false,
      error: 'Book not found',
    };
  }

  const rootDir = resolve(getBookRootDir(ctx.db, ctx.config, book));
  try {
    const rootStat = statSync(rootDir);
    if (!rootStat.isDirectory()) {
      return {
        ok: false,
        status: 'error',
        tracksScanned: 0,
        coverRefreshed: false,
        error: `Library folder is not a directory: ${rootDir}`,
      };
    }
  } catch {
    return {
      ok: false,
      status: 'error',
      tracksScanned: 0,
      coverRefreshed: false,
      error: `Library folder is missing or unreadable: ${rootDir}`,
    };
  }

  const absBookPath = resolve(rootDir, book.relativePath);
  if (!isInsideRoot(rootDir, absBookPath)) {
    return {
      ok: false,
      status: 'error',
      tracksScanned: 0,
      coverRefreshed: false,
      error: 'Book path escapes library root',
    };
  }

  const nowIso = new Date().toISOString();
  const folderId = book.folderId ?? '';
  const existingTracks = ctx.db.select().from(tracks).where(eq(tracks.bookId, book.id)).all();

  const isStandaloneFile =
    AUDIO_EXTENSIONS.has(extname(book.relativePath).toLowerCase()) &&
    isStandaloneFileBook(book.relativePath, {
      trackRelativePaths: existingTracks.map((t) => t.relativePath),
      absBookPath,
    });

  const markBookMissing = (): RescanBookResult => {
    const tx = ctx.sqlite.transaction(() => {
      ctx.db
        .update(books)
        .set({ missingAt: nowIso, updatedAt: nowIso })
        .where(eq(books.id, book.id))
        .run();
      ctx.db
        .update(tracks)
        .set({ missingAt: nowIso, updatedAt: nowIso })
        .where(and(eq(tracks.bookId, book.id), isNull(tracks.missingAt)))
        .run();
    });
    tx();
    const afterMissing = ctx.db.select().from(books).where(eq(books.id, book.id)).get();
    if (afterMissing) {
      recordBookDiff(ctx.db, {
        before: book,
        after: afterMissing,
        action: 'scan_missing',
        source: 'scanner',
        summary: 'Marked book as missing during rescan (files not found on disk)',
        recordIfEmpty: true,
      });
    }
    return {
      ok: true,
      status: 'missing',
      tracksScanned: 0,
      coverRefreshed: false,
    };
  };

  let group: BookGroup;
  try {
    onProgress?.({
      stage: 'Discovering book files',
      currentFile: null,
      bookFraction: 0.1,
    });
    if (isStandaloneFile) {
      if (!existsSync(absBookPath) || !statSync(absBookPath).isFile()) {
        return markBookMissing();
      }
      const stat = statSync(absBookPath);
      const relPath = toPosixRelative(rootDir, absBookPath);
      const dirRelPath = dirname(relPath) === '.' ? '' : dirname(relPath);
      const filename = basename(absBookPath);
      const ext = extname(filename).toLowerCase();

      const imagesByDir = new Map<string, string[]>();
      const cueFilesByDir = new Map<string, string[]>();
      const parentAbsDir = dirname(absBookPath);
      const expectedCueNameLower = `${basename(filename, ext).toLowerCase()}.cue`;
      try {
        const entries = readdirSync(parentAbsDir, { withFileTypes: true });
        const imgs: string[] = [];
        const cues: string[] = [];
        for (const entry of entries) {
          if (!entry.isFile() || entry.name.startsWith('.') || isInternalTempName(entry.name))
            continue;
          const entryExt = extname(entry.name).toLowerCase();
          if (COVER_EXTENSIONS.has(entryExt)) {
            imgs.push(join(parentAbsDir, entry.name));
          } else if (entry.name.toLowerCase() === expectedCueNameLower) {
            cues.push(join(parentAbsDir, entry.name));
          }
        }
        if (imgs.length > 0) {
          imagesByDir.set(dirRelPath, imgs);
        }
        if (cues.length > 0) {
          cueFilesByDir.set(dirRelPath, cues);
        }
      } catch {
        // ignore parent dir image scan error
      }

      group = {
        folderId,
        folderFullPath: rootDir,
        bookRelPath: relPath,
        isSingleFile: true,
        coverSearchDirs: [],
        files: [
          {
            folderId,
            folderFullPath: rootDir,
            absPath: absBookPath,
            relPath,
            dirRelPath,
            filename,
            ext,
            sizeBytes: stat.size,
            mtimeMs: Math.trunc(stat.mtimeMs),
          },
        ],
        imagesByDir,
        cueFilesByDir,
      };
    } else {
      if (!existsSync(absBookPath) || !statSync(absBookPath).isDirectory()) {
        return markBookMissing();
      }
      const { audioFiles, imagesByDir, cueFilesByDir, sidecarPathByLower } = await walkAudioFiles(
        rootDir,
        folderId,
        absBookPath,
        signal,
        ctx.config.SCAN_CONCURRENCY
      );
      if (audioFiles.length === 0) {
        return markBookMissing();
      }
      const searchDirs = new Set<string>([book.relativePath]);
      for (const f of audioFiles) {
        searchDirs.add(f.dirRelPath);
      }
      group = {
        folderId,
        folderFullPath: rootDir,
        bookRelPath: book.relativePath,
        isSingleFile: audioFiles.length === 1,
        coverSearchDirs: Array.from(searchDirs),
        files: audioFiles,
        imagesByDir,
        cueFilesByDir,
        sidecarPathByLower,
      };
    }
  } catch (err) {
    if (isAbortError(err) || signal?.aborted) {
      throw err;
    }
    return {
      ok: false,
      status: 'error',
      tracksScanned: 0,
      coverRefreshed: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }

  const existingTracksByPath = new Map<string, Track>();
  const discoveredPathSet = new Set(group.files.map((f) => pathKey(f.folderId, f.relPath)));
  const unmatchedByFingerprint = new Map<string, Track[]>();
  for (const t of existingTracks) {
    existingTracksByPath.set(pathKey(t.folderId, t.relativePath), t);
    if (!discoveredPathSet.has(pathKey(t.folderId, t.relativePath))) {
      const list = unmatchedByFingerprint.get(t.fingerprint) ?? [];
      list.push(t);
      unmatchedByFingerprint.set(t.fingerprint, list);
    }
  }
  const claimedTrackIds = new Set<string>();

  const totalFiles = Math.max(1, group.files.length);
  let processedFiles = 0;

  const preparedTracks = await runWithConcurrency(
    group.files,
    ctx.config.SCAN_CONCURRENCY,
    async (file): Promise<PreparedTrack> => {
      if (signal?.aborted) {
        throw createAbortError('Re-scan cancelled');
      }
      onProgress?.({
        stage: 'Probing audio files',
        currentFile: file.filename,
        bookFraction: 0.15 + (processedFiles / totalFiles) * 0.7,
      });

      const finishFile = <T>(res: T): T => {
        processedFiles += 1;
        onProgress?.({
          stage: 'Probing audio files',
          currentFile: file.filename,
          bookFraction: 0.15 + (processedFiles / totalFiles) * 0.7,
        });
        return res;
      };

      const byPath = existingTracksByPath.get(pathKey(file.folderId, file.relPath));
      if (byPath) {
        if (
          !rescanMetadata &&
          byPath.sizeBytes === file.sizeBytes &&
          byPath.mtimeMs === file.mtimeMs
        ) {
          return finishFile({
            existingTrack: byPath,
            wasMoved: false,
            wasSkipped: true,
            file,
            fingerprint: byPath.fingerprint,
            probe: null,
          });
        }
        const [fingerprint, probe] = await Promise.all([
          computeFileFingerprint(file.absPath, file.sizeBytes),
          probeAudioFile(file.absPath, signal),
        ]);
        return finishFile({
          existingTrack: byPath,
          wasMoved: false,
          wasSkipped: false,
          file,
          fingerprint,
          probe,
        });
      }

      if (unmatchedByFingerprint.size === 0) {
        const [fingerprint, probe] = await Promise.all([
          computeFileFingerprint(file.absPath, file.sizeBytes),
          probeAudioFile(file.absPath, signal),
        ]);
        return finishFile({
          existingTrack: null,
          wasMoved: false,
          wasSkipped: false,
          file,
          fingerprint,
          probe,
        });
      }

      const fingerprint = await computeFileFingerprint(file.absPath, file.sizeBytes);
      const candidates = unmatchedByFingerprint.get(fingerprint) ?? [];
      const movedMatch = candidates.find((c) => !claimedTrackIds.has(c.id));
      if (movedMatch) {
        claimedTrackIds.add(movedMatch.id);
        const probe =
          rescanMetadata || movedMatch.sizeBytes !== file.sizeBytes || movedMatch.durationSec <= 0
            ? await probeAudioFile(file.absPath, signal)
            : null;
        return finishFile({
          existingTrack: movedMatch,
          wasMoved: true,
          wasSkipped: probe === null,
          file,
          fingerprint,
          probe,
        });
      }

      const probe = await probeAudioFile(file.absPath, signal);
      return finishFile({
        existingTrack: null,
        wasMoved: false,
        wasSkipped: false,
        file,
        fingerprint,
        probe,
      });
    }
  );

  onProgress?.({
    stage: 'Updating library metadata',
    currentFile: null,
    bookFraction: 0.9,
  });

  const trackPayloads = preparedTracks.map((prep) => {
    const existing = prep.existingTrack;
    const probe = prep.probe;
    return {
      prep,
      id: existing?.id ?? generateId(),
      relativePath: prep.file.relPath,
      filename: prep.file.filename,
      title: probe
        ? (probe.title ?? basename(prep.file.filename, prep.file.ext))
        : (existing?.title ?? basename(prep.file.filename, prep.file.ext)),
      discNumber: probe ? probe.discNumber : (existing?.discNumber ?? null),
      trackNumber: probe ? probe.trackNumber : (existing?.trackNumber ?? null),
      durationSec: probe ? probe.durationSec : (existing?.durationSec ?? 0),
      sizeBytes: prep.file.sizeBytes,
      mtimeMs: prep.file.mtimeMs,
      fingerprint: prep.fingerprint,
      mimeType: getMimeTypeForExt(prep.file.ext),
      codec: probe ? probe.codec : (existing?.codec ?? null),
      bitrate: probe ? probe.bitrate : (existing?.bitrate ?? null),
      sampleRate: probe ? (probe.sampleRate ?? null) : (existing?.sampleRate ?? null),
      channels: probe ? (probe.channels ?? null) : (existing?.channels ?? null),
    };
  });

  trackPayloads.sort(compareTracks);

  const totalDurationSec = trackPayloads.reduce((sum, t) => sum + t.durationSec, 0);
  const anyProbed = preparedTracks.some((p) => p.probe !== null);

  const { chaptersToWriteByTrackId, chaptersChangedFromCue } =
    await resolveEffectiveChaptersForBook({
      db: ctx.db,
      group,
      trackPayloads,
      probeTrack: (absPath) => probeAudioFile(absPath),
    });

  // Look up library path fallback setting
  const parentLibrary = book.libraryId
    ? ctx.db
        .select({
          usePathFallback: libraries.usePathFallback,
        })
        .from(libraries)
        .where(eq(libraries.id, book.libraryId))
        .get()
    : undefined;
  const usePathFallback = parentLibrary?.usePathFallback ?? true;

  // Refresh cover art
  let coverPath = book.coverPath;
  let coverMime = book.coverMime;
  let coverHash = book.coverHash;
  let coverPaletteJson = book.coverPaletteJson;
  let coverRefreshed = false;

  const cachedCoverAbsPath = resolveCoverPath(ctx.config.coversDir, coverPath);
  const cachedCoverFile = cachedCoverAbsPath ? Bun.file(cachedCoverAbsPath) : null;
  const coverFileOnDisk = cachedCoverFile ? await cachedCoverFile.exists() : false;
  const externalCover = findExternalCover(group, group.imagesByDir);
  const embeddedTrack = trackPayloads.find((t) => t.prep.probe?.hasEmbeddedCover);
  const coverSource = externalCover ?? embeddedTrack?.prep.file.absPath ?? null;

  if (coverSource && (!coverFileOnDisk || anyProbed || rescanMetadata)) {
    const coverFilename = `${book.id}.jpg`;
    const destPath = join(ctx.config.coversDir, coverFilename);
    const ok = await extractAndResizeCover(coverSource, destPath);
    if (ok) {
      if (externalCover && coverSource === externalCover) {
        syncCachedCoverMtime(destPath, externalCover);
      } else {
        writeSidecarCoverFromBytesOrCache({
          audiobooksDir: group.folderFullPath,
          bookRelativePath: group.bookRelPath,
          cachedCoverPath: destPath,
        });
      }
      invalidateCoverThumbnail(ctx.config.coversDir, book.id);
      const cachedMeta = inspectImageFile(destPath);
      coverPath = coverFilename;
      coverMime = cachedMeta?.mimeType ?? 'image/jpeg';
      coverHash = toCoverHashToken(cachedMeta?.sha256);
      coverPaletteJson = await extractCoverPaletteJsonFromFile(destPath);
      coverRefreshed = true;
    }
  } else if (!externalCover && coverFileOnDisk && cachedCoverAbsPath) {
    writeSidecarCoverFromBytesOrCache({
      audiobooksDir: group.folderFullPath,
      bookRelativePath: group.bookRelPath,
      cachedCoverPath: cachedCoverAbsPath,
    });
  }

  let fileMetadataJson: string | null = null;
  const primaryTrackPayload = trackPayloads[0] ?? null;
  if (primaryTrackPayload) {
    if (primaryTrackPayload.prep.probe) {
      let embeddedCoverBytes: Uint8Array | null = null;
      if (primaryTrackPayload.prep.probe.hasEmbeddedCover) {
        try {
          embeddedCoverBytes = await extractEmbeddedCoverBytes(
            primaryTrackPayload.prep.file.absPath
          );
        } catch {
          embeddedCoverBytes = null;
        }
      }
      const snapshot = buildCachedFileMetadataSnapshotFromProbe({
        probed: primaryTrackPayload.prep.probe,
        embeddedCoverBytes,
        track: {
          id: primaryTrackPayload.id,
          sizeBytes: primaryTrackPayload.sizeBytes,
          mtimeMs: primaryTrackPayload.mtimeMs,
        },
        isSingleFile: group.isSingleFile,
      });
      fileMetadataJson = serializeCachedFileMetadataSnapshot(snapshot);
    } else {
      const existingCached = parseCachedFileMetadataSnapshot(book.fileMetadataJson);
      if (
        isCachedFileMetadataFresh(existingCached, {
          id: primaryTrackPayload.id,
          sizeBytes: primaryTrackPayload.sizeBytes,
          mtimeMs: primaryTrackPayload.mtimeMs,
        })
      ) {
        fileMetadataJson = book.fileMetadataJson;
      }
    }
  }

  const probesInOrder = trackPayloads
    .map((t) => t.prep.probe)
    .filter((p): p is ProbeResult => p !== null);

  const sidecarPath = resolveSidecarMetadataPath(group.folderFullPath, group.bookRelPath);
  let sidecar: SidecarMetadata | null = null;
  if (sidecarPath) {
    if (group.sidecarPathByLower) {
      const actualSidecarPath = group.sidecarPathByLower.get(resolve(sidecarPath).toLowerCase());
      if (actualSidecarPath) {
        sidecar = await readSidecarMetadataAsync(actualSidecarPath);
      }
    } else {
      sidecar = await readSidecarMetadataAsync(sidecarPath);
    }
  }
  const existingRel = loadBookRelationsMap(ctx.db, [book.id]).get(book.id);

  const resolvedMeta = resolveBookMetadata({
    group,
    probes: probesInOrder,
    sidecar,
    targetBook: book,
    existingRel,
    isNewBook: false,
    usePathFallback,
  });
  const canonicalEntities = resolveCanonicalBookEntities(ctx.db, {
    authors: resolvedMeta.finalAuthors,
    narrators: resolvedMeta.finalNarrators,
    series: resolvedMeta.finalSeriesList,
  });
  const {
    finalTitle,
    finalSubtitle,
    finalPublisher,
    finalDescription,
    finalPublishedYear,
    finalPublishedDate,
    finalGenresJson,
    finalTagsJson,
    finalLanguage,
    finalAsin,
    finalIsbn,
    finalExplicit,
    finalAbridged,
    finalMatchedSource,
    finalMatchedMethod,
    finalMatchedAt,
    finalLoudnessI,
    finalLoudnessTp,
    finalLoudnessLra,
    finalLoudnessAnalyzedAt,
  } = resolvedMeta;
  const finalAuthors = canonicalEntities.authors;
  const finalAuthor = canonicalEntities.authorSummary;
  const finalNarrators = canonicalEntities.narrators;
  const finalNarrator = canonicalEntities.narratorSummary;
  const finalSeriesList = canonicalEntities.series;
  const finalSeries = canonicalEntities.seriesSummary;
  const finalSeriesIndex = canonicalEntities.seriesIndexSummary;

  const seenTrackIds = new Set(trackPayloads.map((tp) => tp.id));

  const writeTx = ctx.sqlite.transaction(() => {
    ctx.db
      .update(books)
      .set({
        title: finalTitle,
        subtitle: finalSubtitle,
        author: finalAuthor,
        narrator: finalNarrator,
        series: finalSeries,
        seriesIndex: finalSeriesIndex,
        publisher: finalPublisher,
        description: finalDescription,
        publishedYear: finalPublishedYear,
        publishedDate: finalPublishedDate,
        genresJson: finalGenresJson,
        tagsJson: finalTagsJson,
        language: finalLanguage,
        asin: finalAsin,
        isbn: finalIsbn,
        explicit: finalExplicit,
        abridged: finalAbridged,
        durationSec: totalDurationSec,
        isSingleFile: group.isSingleFile,
        coverPath,
        coverMime,
        coverHash,
        coverPaletteJson,
        fileMetadataJson,
        matchedSource: finalMatchedSource,
        matchedMethod: finalMatchedMethod,
        matchedAt: finalMatchedAt,
        loudnessI: finalLoudnessI,
        loudnessTp: finalLoudnessTp,
        loudnessLra: finalLoudnessLra,
        loudnessAnalyzedAt: finalLoudnessAnalyzedAt,
        missingAt: null,
        updatedAt: nowIso,
      })
      .where(eq(books.id, book.id))
      .run();

    syncBookRelations(
      ctx.db,
      book.id,
      {
        authors: finalAuthors,
        narrators: finalNarrators,
        series: finalSeriesList,
      },
      nowIso
    );

    for (let idx = 0; idx < trackPayloads.length; idx++) {
      const tp = trackPayloads[idx]!;
      if (tp.prep.existingTrack) {
        ctx.db
          .update(tracks)
          .set({
            bookId: book.id,
            folderId: book.folderId,
            relativePath: tp.relativePath,
            filename: tp.filename,
            title: tp.title,
            trackIndex: idx,
            discNumber: tp.discNumber,
            trackNumber: tp.trackNumber,
            durationSec: tp.durationSec,
            sizeBytes: tp.sizeBytes,
            mtimeMs: tp.mtimeMs,
            fingerprint: tp.fingerprint,
            mimeType: tp.mimeType,
            codec: tp.codec,
            bitrate: tp.bitrate,
            sampleRate: tp.sampleRate,
            channels: tp.channels,
            missingAt: null,
            updatedAt: nowIso,
          })
          .where(eq(tracks.id, tp.id))
          .run();
      } else {
        ctx.db
          .insert(tracks)
          .values({
            id: tp.id,
            bookId: book.id,
            folderId: book.folderId,
            relativePath: tp.relativePath,
            filename: tp.filename,
            title: tp.title,
            trackIndex: idx,
            discNumber: tp.discNumber,
            trackNumber: tp.trackNumber,
            durationSec: tp.durationSec,
            sizeBytes: tp.sizeBytes,
            mtimeMs: tp.mtimeMs,
            fingerprint: tp.fingerprint,
            mimeType: tp.mimeType,
            codec: tp.codec,
            bitrate: tp.bitrate,
            sampleRate: tp.sampleRate,
            channels: tp.channels,
            missingAt: null,
            createdAt: nowIso,
            updatedAt: nowIso,
          })
          .run();
      }

      const nextChapters = chaptersToWriteByTrackId.get(tp.id);
      if (nextChapters !== undefined) {
        ctx.db.delete(chapters).where(eq(chapters.trackId, tp.id)).run();
        if (nextChapters.length > 0) {
          ctx.db
            .insert(chapters)
            .values(
              nextChapters.map((ch) => ({
                id: generateId(),
                bookId: book.id,
                trackId: tp.id,
                chapterIndex: ch.index,
                title: ch.title,
                startSec: ch.startSec,
                endSec: ch.endSec,
              }))
            )
            .run();
        }
      }
    }

    const nonPrimaryVersionIds = getNonPrimaryVersionIds(ctx.db, book.id);
    reconcileUnseenTracks({
      db: ctx.db,
      existingTracks,
      seenTrackIds,
      seenBookIds: new Set([book.id]),
      nonPrimaryVersionIds,
      nowIso,
    });

    cleanupOrphanedEntities(ctx.db);
  });
  const beforeChapters = ctx.loadChapterSnapshot(book.id);
  const beforeTrackCount = ctx.countActiveTracks(book.id);
  writeTx();

  const afterBook = ctx.db.select().from(books).where(eq(books.id, book.id)).get();
  if (afterBook) {
    const afterChapters = ctx.loadChapterSnapshot(book.id);
    const afterTrackCount = ctx.countActiveTracks(book.id);
    const extraChanges: BookHistoryChange[] = [];
    if (beforeTrackCount !== afterTrackCount) {
      extraChanges.push({
        field: 'trackCount',
        before: beforeTrackCount,
        after: afterTrackCount,
        revertible: false,
      });
    }
    if (!chaptersSnapshotsEqual(beforeChapters, afterChapters)) {
      extraChanges.push({
        field: 'chapters',
        before: beforeChapters,
        after: afterChapters,
        revertible: true,
      });
    }
    const rescanReasons: string[] = [];
    if (book.missingAt) {
      rescanReasons.push('Restored');
    }
    const newTracksCount = preparedTracks.filter((p) => p.existingTrack === null).length;
    const reprobedExistingCount = preparedTracks.filter(
      (p) => p.existingTrack !== null && !p.wasSkipped
    ).length;
    const movedTracksCount = preparedTracks.filter((p) => p.wasMoved).length;
    if (movedTracksCount > 0) {
      rescanReasons.push(
        movedTracksCount === 1 ? 'Track file moved' : `${movedTracksCount} track files moved`
      );
    }
    if (newTracksCount > 0) {
      rescanReasons.push(newTracksCount === 1 ? '1 new track' : `${newTracksCount} new tracks`);
    }
    if (reprobedExistingCount > 0) {
      rescanReasons.push(
        reprobedExistingCount === 1
          ? 'Audio file re-probed'
          : `${reprobedExistingCount} audio files re-probed`
      );
    }
    if (coverRefreshed) {
      rescanReasons.push('Cover refreshed');
    }
    if (chaptersChangedFromCue) {
      rescanReasons.push('Chapters updated from .cue');
    }
    if (rescanReasons.length > 0) {
      extraChanges.push({
        field: 'scanReasons',
        before: null,
        after: rescanReasons,
        revertible: false,
      });
    }
    recordBookDiff(ctx.db, {
      before: book,
      after: afterBook,
      action: book.missingAt ? 'scan_restore' : 'scan_update',
      source: 'scanner',
      extraChanges,
      recordIfEmpty: anyProbed || coverRefreshed || chaptersChangedFromCue,
    });
  }

  const tracksScanned = preparedTracks.filter((p) => !p.wasSkipped).length;
  return {
    ok: true,
    status:
      anyProbed || coverRefreshed || sidecar !== null || chaptersChangedFromCue
        ? 'updated'
        : 'unchanged',
    tracksScanned,
    coverRefreshed,
  };
}
