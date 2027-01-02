import type { Database } from 'bun:sqlite';
import { statSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { and, eq } from 'drizzle-orm';
import type { AppConfig } from '../../config';
import type { AppDatabase } from '../../db';
import { books, libraries, libraryFolders } from '../../db/schema';
import { getScanUsePathFallback, getWriteSidecarCover } from '../../lib/app-settings';
import { computeFileFingerprint, generateId } from '../../lib/crypto';
import { pickPrimaryEpubFile, syncScannedBookEbooks } from '../../lib/ebook-files';
import { extractEbookMetadataFromFileAsync as extractEpubMetadataFromFileAsync } from '../../lib/ebook-metadata';
import { probeAudioFileFast as probeAudioFile } from '../../lib/fast-probe';
import { isAbortError, type ProbeResult } from '../../lib/ffprobe';
import {
  buildCachedFileMetadataSnapshotFromProbe,
  serializeCachedFileMetadataSnapshot,
} from '../../lib/file-metadata-sync';
import { extractEmbeddedCoverBytes } from '../../lib/image-info';
import { compareTracks } from '../../lib/natural-sort';
import { isRealPathInsideAnyRoot, isStrictlyInsideRoot } from '../../lib/path-safety';
import {
  readSidecarMetadataAsync,
  resolveSidecarMetadataPath,
  type SidecarMetadata,
} from '../../lib/sidecar';
import {
  restoreArchivedReadingProgressForBook,
  restoreArchivedUserDataForBook,
} from '../progress-archive';
import { resolveCanonicalBookEntities, syncBookRelations } from '../relations';
import { refreshBookCover } from './cover-refresh';
import { resolveBookMetadata, resolveEffectiveChaptersForBook } from './metadata-resolver';
import { upsertBookTracksAndChapters } from './track-chapter-upsert';
import type { IndexBookFolderResult, RescanBookResult } from './types';
import {
  type BookGroup,
  getMimeTypeForExt,
  type PreparedTrack,
  runWithConcurrency,
  toPosixRelative,
  walkAudioFiles,
} from './walk-and-group';

export interface IndexBookFolderContext {
  config: AppConfig;
  db: AppDatabase;
  sqlite: Database;
  rescanBook: (bookId: string, options?: { rescanMetadata?: boolean }) => Promise<RescanBookResult>;
}

export async function indexBookFolderEntry(
  ctx: IndexBookFolderContext,
  params: {
    libraryId: string;
    folderId: string;
    relativePath: string;
    signal?: AbortSignal;
  }
): Promise<IndexBookFolderResult> {
  const library = ctx.db.select().from(libraries).where(eq(libraries.id, params.libraryId)).get();
  if (!library) {
    return { ok: false, bookId: null, tracksScanned: 0, error: 'Library not found' };
  }

  const folder = ctx.db
    .select()
    .from(libraryFolders)
    .where(
      and(eq(libraryFolders.id, params.folderId), eq(libraryFolders.libraryId, params.libraryId))
    )
    .get();
  if (!folder) {
    return { ok: false, bookId: null, tracksScanned: 0, error: 'Library folder not found' };
  }

  const rootDir = resolve(folder.fullPath);
  const absBookPath = resolve(rootDir, params.relativePath);
  if (
    !isStrictlyInsideRoot(rootDir, absBookPath) ||
    !isRealPathInsideAnyRoot([rootDir], absBookPath)
  ) {
    return { ok: false, bookId: null, tracksScanned: 0, error: 'Book path escapes library root' };
  }

  try {
    if (!statSync(absBookPath).isDirectory()) {
      return {
        ok: false,
        bookId: null,
        tracksScanned: 0,
        error: `Imported path is not a directory: ${absBookPath}`,
      };
    }
  } catch {
    return {
      ok: false,
      bookId: null,
      tracksScanned: 0,
      error: `Imported folder not found: ${absBookPath}`,
    };
  }

  const bookRelPath = toPosixRelative(rootDir, absBookPath);
  const existing = ctx.db
    .select({ id: books.id })
    .from(books)
    .where(and(eq(books.folderId, folder.id), eq(books.relativePath, bookRelPath)))
    .get();
  if (existing) {
    const res = await ctx.rescanBook(existing.id, { rescanMetadata: true });
    return {
      ok: res.ok,
      bookId: existing.id,
      tracksScanned: res.tracksScanned,
      error: res.error,
    };
  }

  const { audioFiles, imagesByDir, cueFilesByDir, epubsByDir, sidecarPathByLower } =
    await walkAudioFiles(
      rootDir,
      folder.id,
      absBookPath,
      params.signal,
      ctx.config.SCAN_CONCURRENCY
    );
  const folderEpubs = epubsByDir.get(bookRelPath) ?? [];
  if (audioFiles.length === 0 && folderEpubs.length === 0) {
    return {
      ok: false,
      bookId: null,
      tracksScanned: 0,
      error: 'No audio or EPUB files found in imported folder',
    };
  }

  const group: BookGroup = {
    folderId: folder.id,
    folderFullPath: rootDir,
    bookRelPath,
    isSingleFile: audioFiles.length <= 1,
    coverSearchDirs: Array.from(new Set([bookRelPath, ...audioFiles.map((f) => f.dirRelPath)])),
    files: audioFiles,
    imagesByDir,
    cueFilesByDir,
    epubsByDir,
    epubFiles: folderEpubs.length > 0 ? folderEpubs : undefined,
    sidecarPathByLower,
  };

  const preparedTracks = await runWithConcurrency(
    group.files,
    ctx.config.SCAN_CONCURRENCY,
    async (file): Promise<PreparedTrack> => {
      const [fingerprint, probe] = await Promise.all([
        computeFileFingerprint(file.absPath, file.sizeBytes, params.signal),
        probeAudioFile(file.absPath, params.signal),
      ]);
      return {
        existingTrack: null,
        wasMoved: false,
        wasSkipped: false,
        file,
        fingerprint,
        probe,
      };
    },
    params.signal
  );

  const trackPayloads = preparedTracks.map((prep) => {
    const probe = prep.probe;
    return {
      prep,
      id: generateId(),
      relativePath: prep.file.relPath,
      filename: prep.file.filename,
      title: probe?.title ?? basename(prep.file.filename, prep.file.ext),
      discNumber: probe?.discNumber ?? null,
      trackNumber: probe?.trackNumber ?? null,
      durationSec: probe?.durationSec ?? 0,
      sizeBytes: prep.file.sizeBytes,
      mtimeMs: prep.file.mtimeMs,
      fingerprint: prep.fingerprint,
      mimeType: getMimeTypeForExt(prep.file.ext),
      codec: probe?.codec ?? null,
      bitrate: probe?.bitrate ?? null,
      sampleRate: probe?.sampleRate ?? null,
      channels: probe?.channels ?? null,
    };
  });

  trackPayloads.sort(compareTracks);

  const totalDurationSec = trackPayloads.reduce((sum, t) => sum + t.durationSec, 0);

  const { chaptersToWriteByTrackId } = await resolveEffectiveChaptersForBook({
    db: ctx.db,
    group,
    trackPayloads,
    probeTrack: (absPath) => probeAudioFile(absPath, params.signal),
  });

  const bookId = generateId();
  const usePathFallback = getScanUsePathFallback(ctx.db, ctx.config);

  const primaryEpubPath = pickPrimaryEpubFile(folderEpubs, '', basename(group.bookRelPath));
  const epubMeta =
    audioFiles.length === 0 && primaryEpubPath
      ? await extractEpubMetadataFromFileAsync(primaryEpubPath, { includeCover: true })
      : null;

  const embeddedTrack = trackPayloads.find((t) => t.prep.probe?.hasEmbeddedCover);
  const coverResult = await refreshBookCover({
    coversDir: ctx.config.coversDir,
    bookId,
    group,
    existingCover: {
      coverPath: null,
      coverMime: null,
      coverHash: null,
      coverPaletteJson: null,
    },
    embeddedCoverTrackAbsPath: embeddedTrack?.prep.file.absPath ?? null,
    embeddedCoverEpubAbsPath: epubMeta?.cover ? primaryEpubPath : null,
    anyProbed: true,
    forceCheck: true,
    getPreExtractedBytes: async (coverSource) =>
      epubMeta?.cover && coverSource === primaryEpubPath ? epubMeta.cover.bytes : null,
    signal: params.signal,
    writeSidecarCover: getWriteSidecarCover(ctx.db),
  });
  const { coverPath, coverMime, coverHash, coverPaletteJson, hasExternalCover } = coverResult;

  let fileMetadataJson: string | null = null;
  const primaryTrackPayload = trackPayloads[0] ?? null;
  if (primaryTrackPayload?.prep.probe) {
    let embeddedCoverBytes: Uint8Array | null = null;
    if (primaryTrackPayload.prep.probe.hasEmbeddedCover) {
      try {
        embeddedCoverBytes = await extractEmbeddedCoverBytes(
          primaryTrackPayload.prep.file.absPath,
          params.signal
        );
      } catch (err) {
        if (isAbortError(err) || params.signal?.aborted) throw err;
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
  }

  const probesInOrder = trackPayloads
    .map((t) => t.prep.probe)
    .filter((p): p is ProbeResult => p !== null);

  const sidecarPath = resolveSidecarMetadataPath(group.folderFullPath, group.bookRelPath);
  let sidecar: SidecarMetadata | null = null;
  if (sidecarPath) {
    const actualSidecarPath = group.sidecarPathByLower?.get(resolve(sidecarPath).toLowerCase());
    if (actualSidecarPath) {
      sidecar = await readSidecarMetadataAsync(actualSidecarPath);
    } else {
      sidecar = await readSidecarMetadataAsync(sidecarPath);
    }
  }

  const resolvedMeta = resolveBookMetadata({
    group,
    probes: probesInOrder,
    epubMeta,
    sidecar,
    targetBook: null,
    existingRel: undefined,
    isNewBook: true,
    usePathFallback,
  });
  const canonicalEntities = resolveCanonicalBookEntities(ctx.db, {
    authors: resolvedMeta.finalAuthors,
    narrators: resolvedMeta.finalNarrators,
    series: resolvedMeta.finalSeriesList,
  });

  const nowIso = new Date().toISOString();
  const writeTx = ctx.sqlite.transaction(() => {
    ctx.db
      .insert(books)
      .values({
        id: bookId,
        libraryId: library.id,
        folderId: group.folderId,
        title: resolvedMeta.finalTitle,
        subtitle: resolvedMeta.finalSubtitle,
        author: canonicalEntities.authorSummary,
        narrator: canonicalEntities.narratorSummary,
        series: canonicalEntities.seriesSummary,
        seriesIndex: canonicalEntities.seriesIndexSummary,
        publisher: resolvedMeta.finalPublisher,
        description: resolvedMeta.finalDescription,
        publishedYear: resolvedMeta.finalPublishedYear,
        publishedDate: resolvedMeta.finalPublishedDate,
        genresJson: resolvedMeta.finalGenresJson,
        tagsJson: resolvedMeta.finalTagsJson,
        language: resolvedMeta.finalLanguage,
        asin: resolvedMeta.finalAsin,
        isbn: resolvedMeta.finalIsbn,
        explicit: resolvedMeta.finalExplicit,
        abridged: resolvedMeta.finalAbridged,
        dramatized: resolvedMeta.finalDramatized,
        durationSec: totalDurationSec,
        relativePath: group.bookRelPath,
        isSingleFile: group.isSingleFile,
        coverPath,
        coverMime,
        coverHash,
        coverPaletteJson,
        fileMetadataJson,
        matchedSource: resolvedMeta.finalMatchedSource,
        matchedSourceUrl: resolvedMeta.finalMatchedSourceUrl,
        matchedMethod: resolvedMeta.finalMatchedMethod,
        matchedAt: resolvedMeta.finalMatchedAt,
        audioTranscript: resolvedMeta.finalAudioTranscript,
        rating: resolvedMeta.finalRating,
        ratingCount: resolvedMeta.finalRatingCount,
        ratingSource: resolvedMeta.finalRatingSource,
        ratingCheckedAt: resolvedMeta.finalRatingCheckedAt,
        loudnessI: resolvedMeta.finalLoudnessI,
        loudnessTp: resolvedMeta.finalLoudnessTp,
        loudnessLra: resolvedMeta.finalLoudnessLra,
        loudnessAnalyzedAt: resolvedMeta.finalLoudnessAnalyzedAt,
        metadataUpdatedAt: sidecar ? nowIso : null,
        chaptersUpdatedAt: sidecar?.chapters !== undefined ? nowIso : null,
        coverUpdatedAt: coverPath && hasExternalCover ? nowIso : null,
        missingAt: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();

    syncBookRelations(
      ctx.db,
      bookId,
      {
        authors: canonicalEntities.authors,
        narrators: canonicalEntities.narrators,
        series: canonicalEntities.series,
      },
      nowIso
    );

    upsertBookTracksAndChapters({
      db: ctx.db,
      bookId,
      folderId: group.folderId,
      trackPayloads,
      chaptersToWriteByTrackId,
      nowIso,
    });

    restoreArchivedUserDataForBook(
      ctx.db,
      {
        id: bookId,
        asin: resolvedMeta.finalAsin,
        isbn: resolvedMeta.finalIsbn,
        title: resolvedMeta.finalTitle,
        author: canonicalEntities.authorSummary,
        relativePath: group.bookRelPath,
        durationSec: totalDurationSec,
      },
      trackPayloads.map((tp, idx) => ({ id: tp.id, trackIndex: idx }))
    );
  });
  writeTx();

  const epubCandidates = group.epubsByDir?.get(group.bookRelPath) ?? [];
  if (epubCandidates.length > 0) {
    await syncScannedBookEbooks(
      ctx.db,
      bookId,
      group.folderId,
      group.folderFullPath,
      resolvedMeta.finalTitle,
      group.bookRelPath,
      epubCandidates,
      ctx.config
    );
    restoreArchivedReadingProgressForBook(ctx.db, {
      id: bookId,
      asin: resolvedMeta.finalAsin,
      isbn: resolvedMeta.finalIsbn,
      title: resolvedMeta.finalTitle,
      author: canonicalEntities.authorSummary,
      relativePath: group.bookRelPath,
    });
  }

  return {
    ok: true,
    bookId,
    tracksScanned: trackPayloads.length,
  };
}
