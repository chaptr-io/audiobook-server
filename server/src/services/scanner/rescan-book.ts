import type { Database } from 'bun:sqlite';
import { readdirSync, statSync } from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { and, eq, isNull, ne } from 'drizzle-orm';
import type { AppConfig } from '../../config';
import type { AppDatabase } from '../../db';
import { books, type Track, tracks } from '../../db/schema';
import { getScanUsePathFallback, getWriteSidecarCover } from '../../lib/app-settings';
import { computeFileFingerprint, generateId } from '../../lib/crypto';
import { probeAudioFileFast as probeAudioFile } from '../../lib/fast-probe';
import { createAbortError, isAbortError, type ProbeResult } from '../../lib/ffprobe';
import {
  buildCachedFileMetadataSnapshotFromProbe,
  isCachedFileMetadataFresh,
  parseCachedFileMetadataSnapshot,
  serializeCachedFileMetadataSnapshot,
} from '../../lib/file-metadata-sync';
import { extractEmbeddedCoverBytes } from '../../lib/image-info';
import { compareTracks } from '../../lib/natural-sort';
import { isInsideRoot, isRealPathInsideAnyRoot } from '../../lib/path-safety';
import { isStandaloneBookFileRelativePath, isStandaloneFileBook } from '../../lib/series-folder';
import {
  readSidecarMetadataAsync,
  resolveSidecarMetadataPath,
  type SidecarMetadata,
} from '../../lib/sidecar';
import { isInternalTempName } from '../../lib/temp-names';
import {
  findEbooksInBookDir,
  pickPrimaryEpubFile,
  syncScannedBookEbooks,
} from '../../lib/ebook-files';
import { stripEbookExtension } from '../../lib/ebook-formats';
import { isEbookFilename } from '../../lib/ebook-formats';
import { extractEbookMetadataFromFileAsync as extractEpubMetadataFromFileAsync } from '../../lib/ebook-metadata';
import {
  type BookChapterSnapshot,
  type BookHistoryChange,
  chaptersSnapshotsEqual,
  recordBookDiff,
} from '../book-history';
import { getNonPrimaryVersionIds, syncPrimaryVersionForBook } from '../book-versions';
import { getBookRootDir } from '../libraries';
import {
  cleanupOrphanedEntities,
  loadBookRelationsMap,
  resolveCanonicalBookEntities,
  syncBookRelations,
} from '../relations';
import { refreshBookCover } from './cover-refresh';
import { resolveBookMetadata, resolveEffectiveChaptersForBook } from './metadata-resolver';
import { reconcileUnseenTracks } from './reconcile-unseen-tracks';
import { upsertBookTracksAndChapters } from './track-chapter-upsert';
import type { RescanBookProgressUpdate, RescanBookResult } from './types';
import {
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
  if (!isInsideRoot(rootDir, absBookPath) || !isRealPathInsideAnyRoot([rootDir], absBookPath)) {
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
    isStandaloneBookFileRelativePath(book.relativePath) &&
    isStandaloneFileBook(book.relativePath, {
      trackRelativePaths: existingTracks.map((t) => t.relativePath),
      absBookPath,
    });
  const isStandaloneEpubFile = isStandaloneFile && isEbookFilename(book.relativePath);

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
      let stat: ReturnType<typeof statSync>;
      try {
        stat = statSync(absBookPath);
      } catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code;
        if (code === 'ENOENT' || code === 'ENOTDIR') {
          return markBookMissing();
        }
        throw err;
      }
      if (!stat.isFile()) {
        return markBookMissing();
      }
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
        files: isStandaloneEpubFile
          ? []
          : [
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
        epubFiles: isStandaloneEpubFile ? [absBookPath] : undefined,
      };
    } else {
      let dirStat: ReturnType<typeof statSync>;
      try {
        dirStat = statSync(absBookPath);
      } catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code;
        if (code === 'ENOENT' || code === 'ENOTDIR') {
          return markBookMissing();
        }
        throw err;
      }
      if (!dirStat.isDirectory()) {
        return markBookMissing();
      }
      const { audioFiles, imagesByDir, cueFilesByDir, epubsByDir, sidecarPathByLower } =
        await walkAudioFiles(rootDir, folderId, absBookPath, signal, ctx.config.SCAN_CONCURRENCY);
      const otherBookTrackPaths = new Set(
        ctx.db
          .select({ folderId: tracks.folderId, relativePath: tracks.relativePath })
          .from(tracks)
          .where(and(eq(tracks.folderId, folderId), ne(tracks.bookId, book.id)))
          .all()
          .map((t) => pathKey(t.folderId, t.relativePath))
      );
      const ownedAudioFiles = audioFiles.filter(
        (f) => !otherBookTrackPaths.has(pathKey(f.folderId, f.relPath))
      );
      const folderEpubs = epubsByDir.get(book.relativePath) ?? [];
      if (ownedAudioFiles.length === 0 && folderEpubs.length === 0) {
        return markBookMissing();
      }
      const searchDirs = new Set<string>([book.relativePath]);
      for (const f of ownedAudioFiles) {
        searchDirs.add(f.dirRelPath);
      }
      group = {
        folderId,
        folderFullPath: rootDir,
        bookRelPath: book.relativePath,
        isSingleFile: ownedAudioFiles.length <= 1,
        coverSearchDirs: Array.from(searchDirs),
        files: ownedAudioFiles,
        imagesByDir,
        cueFilesByDir,
        epubsByDir,
        epubFiles: folderEpubs.length > 0 ? folderEpubs : undefined,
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

  const nonPrimaryVersionIds = getNonPrimaryVersionIds(ctx.db);
  const existingTracksByPath = new Map<string, Track>();
  const discoveredPathSet = new Set(group.files.map((f) => pathKey(f.folderId, f.relPath)));
  const unmatchedByFingerprint = new Map<string, Track[]>();
  for (const t of existingTracks) {
    existingTracksByPath.set(pathKey(t.folderId, t.relativePath), t);
    if (t.versionId && nonPrimaryVersionIds.has(t.versionId)) continue;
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

  const { chaptersToWriteByTrackId, chaptersChangedFromCue, chaptersChangedFromSidecar } =
    await resolveEffectiveChaptersForBook({
      db: ctx.db,
      group,
      trackPayloads,
      probeTrack: (absPath) => probeAudioFile(absPath, signal),
    });

  // Look up global path fallback setting
  const usePathFallback = getScanUsePathFallback(ctx.db, ctx.config);

  // Extract OPF metadata & cover for ebook-only books when rescanning metadata or cover is missing
  const primaryEpubPath = pickPrimaryEpubFile(
    group.epubFiles ?? [],
    book.title,
    basename(book.relativePath)
  );
  const epubMeta =
    trackPayloads.length === 0 && primaryEpubPath && (rescanMetadata || !book.coverPath)
      ? await extractEpubMetadataFromFileAsync(primaryEpubPath, { includeCover: true })
      : null;

  // Refresh cover art
  const embeddedCoverTrackAbsPath =
    trackPayloads.find((t) => t.prep.probe?.hasEmbeddedCover)?.prep.file.absPath ?? null;
  const embeddedCoverEpubAbsPath = epubMeta?.cover ? primaryEpubPath : null;
  const { coverPath, coverMime, coverHash, coverPaletteJson, coverRefreshed } =
    await refreshBookCover({
      coversDir: ctx.config.coversDir,
      bookId: book.id,
      group,
      existingCover: {
        coverPath: book.coverPath,
        coverMime: book.coverMime,
        coverHash: book.coverHash,
        coverPaletteJson: book.coverPaletteJson,
      },
      embeddedCoverTrackAbsPath,
      embeddedCoverEpubAbsPath,
      anyProbed,
      forceCheck: rescanMetadata,
      getPreExtractedBytes: (coverSource) =>
        embeddedCoverEpubAbsPath && coverSource === embeddedCoverEpubAbsPath
          ? Promise.resolve(epubMeta?.cover?.bytes ?? null)
          : Promise.resolve(null),
      writeSidecarCover: getWriteSidecarCover(ctx.db),
      signal,
      abortMessage: 'Re-scan cancelled',
    });

  let fileMetadataJson: string | null = null;
  const primaryTrackPayload = trackPayloads[0] ?? null;
  if (primaryTrackPayload) {
    if (primaryTrackPayload.prep.probe) {
      let embeddedCoverBytes: Uint8Array | null = null;
      if (primaryTrackPayload.prep.probe.hasEmbeddedCover) {
        try {
          embeddedCoverBytes = await extractEmbeddedCoverBytes(
            primaryTrackPayload.prep.file.absPath,
            signal
          );
        } catch (err) {
          if (isAbortError(err) || signal?.aborted) throw err;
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
  const existingRel = loadBookRelationsMap(ctx.db, [book.id], { includeMediaStats: false }).get(
    book.id
  );

  const resolvedMeta = resolveBookMetadata({
    group,
    probes: probesInOrder,
    epubMeta: rescanMetadata ? epubMeta : null,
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
    finalDramatized,
    finalMatchedSource,
    finalMatchedSourceUrl,
    finalMatchedMethod,
    finalMatchedAt,
    finalAudioTranscript,
    finalRating,
    finalRatingCount,
    finalRatingSource,
    finalRatingCheckedAt,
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
        dramatized: finalDramatized,
        durationSec: totalDurationSec,
        isSingleFile: group.isSingleFile,
        coverPath,
        coverMime,
        coverHash,
        coverPaletteJson,
        fileMetadataJson,
        matchedSource: finalMatchedSource,
        matchedSourceUrl: finalMatchedSourceUrl,
        matchedMethod: finalMatchedMethod,
        matchedAt: finalMatchedAt,
        audioTranscript: finalAudioTranscript,
        rating: finalRating,
        ratingCount: finalRatingCount,
        ratingSource: finalRatingSource,
        ratingCheckedAt: finalRatingCheckedAt,
        loudnessI: finalLoudnessI,
        loudnessTp: finalLoudnessTp,
        loudnessLra: finalLoudnessLra,
        loudnessAnalyzedAt: finalLoudnessAnalyzedAt,
        ...(sidecar ? { metadataUpdatedAt: nowIso } : {}),
        ...(chaptersChangedFromSidecar ? { chaptersUpdatedAt: nowIso } : {}),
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

    upsertBookTracksAndChapters({
      db: ctx.db,
      bookId: book.id,
      folderId: book.folderId,
      trackPayloads,
      chaptersToWriteByTrackId,
      nowIso,
    });

    const nonPrimaryVersionIds = getNonPrimaryVersionIds(ctx.db, book.id);
    reconcileUnseenTracks({
      db: ctx.db,
      existingTracks,
      seenTrackIds,
      seenBookIds: new Set([book.id]),
      nonPrimaryVersionIds,
      nowIso,
    });

    syncPrimaryVersionForBook(ctx.db, book.id);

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
    if (chaptersChangedFromSidecar) {
      rescanReasons.push('Chapters updated from metadata.json');
    } else if (chaptersChangedFromCue) {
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
      recordIfEmpty:
        anyProbed || coverRefreshed || chaptersChangedFromCue || chaptersChangedFromSidecar,
    });
  }

  const epubsToSync = isStandaloneEpubFile
    ? (() => {
        const stemLower = stripEbookExtension(absBookPath).toLowerCase();
        const siblings = findEbooksInBookDir(dirname(absBookPath)).filter(
          (p) => stripEbookExtension(p).toLowerCase() === stemLower
        );
        return siblings.length > 0 ? siblings : [absBookPath];
      })()
    : !isStandaloneFile
      ? findEbooksInBookDir(absBookPath)
      : [];
  if (isStandaloneEpubFile || !isStandaloneFile) {
    await syncScannedBookEbooks(
      ctx.db,
      book.id,
      book.folderId ?? null,
      rootDir,
      afterBook?.title ?? book.title,
      book.relativePath,
      epubsToSync,
      ctx.config
    );
  }

  const tracksScanned = preparedTracks.filter((p) => !p.wasSkipped).length;
  return {
    ok: true,
    status:
      anyProbed ||
      coverRefreshed ||
      sidecar !== null ||
      chaptersChangedFromCue ||
      chaptersChangedFromSidecar
        ? 'updated'
        : 'unchanged',
    tracksScanned,
    coverRefreshed,
  };
}
