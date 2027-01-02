import type { Database } from 'bun:sqlite';
import { rmSync, statSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { basename, dirname, relative, resolve } from 'node:path';
import { and, eq } from 'drizzle-orm';
import type { AppConfig } from '../../config';
import type { AppDatabase } from '../../db';
import {
  type Book,
  type BookEbookRow,
  bookmarks,
  books,
  collectionBooks,
  type Library,
  listeningSessions,
  playbackPositionHistory,
  scanRunItems,
  tracks,
  userBookRatings,
  userHardcoverBooks,
} from '../../db/schema';
import type { createConcurrencyLimiter } from '../../lib/concurrency';
import { invalidateCoverThumbnail } from '../../lib/cover-thumbs';
import { generateId } from '../../lib/crypto';
import {
  computeFileSha256,
  pickPrimaryEpubFile,
  syncScannedBookEbooks,
} from '../../lib/ebook-files';
import { extractEbookMetadataFromFileAsync as extractEpubMetadataFromFileAsync } from '../../lib/ebook-metadata';
import { probeAudioFileFast as probeAudioFile } from '../../lib/fast-probe';
import { isAbortError, type ProbeResult } from '../../lib/ffprobe';
import {
  buildCachedFileMetadataSnapshotFromProbe,
  isCachedFileMetadataFresh,
  parseCachedFileMetadataSnapshot,
  serializeCachedFileMetadataSnapshot,
} from '../../lib/file-metadata-sync';
import { extractEmbeddedCoverBytes } from '../../lib/image-info';
import { serializeStringListJson } from '../../lib/metadata-utils';
import { compareTracks, naturalCompare } from '../../lib/natural-sort';
import { resolveCoverPath } from '../../lib/path-safety';
import { type SerializedBookSummary, serializeBookSummary } from '../../lib/serializers';
import { isStandaloneBookFileRelativePath } from '../../lib/series-folder';
import {
  readSidecarMetadataAsync,
  resolveSidecarMetadataPath,
  type SidecarMetadata,
} from '../../lib/sidecar';
import {
  type BookChapterSnapshot,
  type BookHistoryChange,
  chaptersSnapshotsEqual,
  recordBookDiff,
  recordBookHistory,
} from '../book-history';
import { syncPrimaryVersionForBook } from '../book-versions';
import type { EventBus, ScanActiveBookStage } from '../events';
import {
  restoreArchivedReadingProgressForBook,
  restoreArchivedUserDataForBook,
} from '../progress-archive';
import {
  type BookRelationsDTO,
  type CanonicalEntityCache,
  loadBookRelationsMap,
  resolveCanonicalBookEntities,
  syncBookRelations,
} from '../relations';
import { refreshBookCover } from './cover-refresh';
import type { TrackMatcher } from './match-tracks';
import {
  getGroupEpubPaths,
  resolveBookMetadata,
  resolveEffectiveChaptersForBook,
} from './metadata-resolver';
import { upsertBookTracksAndChapters } from './track-chapter-upsert';
import {
  type BookScanCache,
  formatMetadataChangeReason,
  parseBookScanCache,
  type ScanOptions,
} from './types';
import { type BookGroup, getMimeTypeForExt, type PreparedTrack, pathKey } from './walk-and-group';

export interface UpsertBookGroupContext {
  db: AppDatabase;
  sqlite: Database;
  config: AppConfig;
  events?: EventBus;
  runId: string;
  library: Library;
  options: ScanOptions;
  countActiveTracks: (bookId: string) => number;
  loadChapterSnapshot: (bookId: string) => BookChapterSnapshot[];
  bookHistoryEnabled: boolean;
  usePathFallback: boolean;
  writeSidecarCover: boolean;
  dirMtimeByPathKey: Map<string, number>;
  existingEbooksByBookId: Map<string, BookEbookRow[]>;
  existingRelationsMap: Map<string, BookRelationsDTO>;
  booksWithProgress: Set<string>;
  canonicalEntityCache: CanonicalEntityCache;
  deferredReconcileAuthorIds: Set<string>;
  deferredReconcileSeriesIds: Set<string>;
  deferredReconcileBookIds: Set<string>;
  absorbedBookIds: Set<string>;
  crossLibraryBookSourceLib: Map<string, string>;
  matcher: Pick<
    TrackMatcher,
    | 'existingBooksByPath'
    | 'existingBooksById'
    | 'activePrimaryTrackCountByBookId'
    | 'discoveredBookPaths'
    | 'unmatchedEbooksBySha256'
    | 'claimedBookIds'
  >;
}

interface UpsertBookGroupResult {
  bookId: string;
  finalTitle: string;
  isNewBook: boolean;
  anyChanged: boolean;
  wasRestored: boolean;
  coverRefreshed: boolean;
  chaptersUpdated: boolean;
  sidecarRead: boolean;
  seenTrackIds: string[];
  tracksMoved: number;
  tracksSkipped: number;
  tracksScanned: number;
  sourceLibraryIds: string[];
  eventSummary: SerializedBookSummary | null;
}

function detectChangedMetadataFields(params: {
  targetBook: Book;
  existingRel: BookRelationsDTO | undefined;
  resolvedMeta: ReturnType<typeof resolveBookMetadata>;
  canonicalEntities: ReturnType<typeof resolveCanonicalBookEntities>;
}): string[] {
  const { targetBook, existingRel, resolvedMeta, canonicalEntities } = params;
  const existingSeriesSig = (existingRel?.seriesList ?? [])
    .map((s) => `${s.name.toLowerCase()}#${s.sequence ?? ''}`)
    .join('|');
  const nextSeriesSig = canonicalEntities.series
    .map((s) => `${s.name.toLowerCase()}#${s.sequence ?? ''}`)
    .join('|');

  const changedMetadataFields: string[] = [];
  if (resolvedMeta.finalTitle !== targetBook.title) changedMetadataFields.push('title');
  if (resolvedMeta.finalSubtitle !== targetBook.subtitle) changedMetadataFields.push('subtitle');
  if (canonicalEntities.authorSummary !== targetBook.author) changedMetadataFields.push('author');
  if (canonicalEntities.narratorSummary !== targetBook.narrator) {
    changedMetadataFields.push('narrator');
  }
  if (
    canonicalEntities.seriesSummary !== targetBook.series ||
    canonicalEntities.seriesIndexSummary !== targetBook.seriesIndex ||
    existingSeriesSig !== nextSeriesSig
  ) {
    changedMetadataFields.push('series');
  }
  if (resolvedMeta.finalPublisher !== targetBook.publisher) changedMetadataFields.push('publisher');
  if (resolvedMeta.finalDescription !== targetBook.description) {
    changedMetadataFields.push('description');
  }
  if (
    resolvedMeta.finalPublishedYear !== targetBook.publishedYear ||
    resolvedMeta.finalPublishedDate !== targetBook.publishedDate
  ) {
    changedMetadataFields.push('published date');
  }
  if (resolvedMeta.finalGenresJson !== targetBook.genresJson) changedMetadataFields.push('genres');
  if (resolvedMeta.finalTagsJson !== targetBook.tagsJson) changedMetadataFields.push('tags');
  if (resolvedMeta.finalLanguage !== targetBook.language) changedMetadataFields.push('language');
  if (resolvedMeta.finalAsin !== targetBook.asin) changedMetadataFields.push('ASIN');
  if (resolvedMeta.finalIsbn !== targetBook.isbn) changedMetadataFields.push('ISBN');
  if (resolvedMeta.finalExplicit !== targetBook.explicit) changedMetadataFields.push('explicit');
  if (resolvedMeta.finalAbridged !== targetBook.abridged) changedMetadataFields.push('abridged');
  if (resolvedMeta.finalDramatized !== targetBook.dramatized) {
    changedMetadataFields.push('dramatized');
  }
  if (
    resolvedMeta.finalMatchedSource !== targetBook.matchedSource ||
    resolvedMeta.finalMatchedSourceUrl !== targetBook.matchedSourceUrl ||
    resolvedMeta.finalMatchedMethod !== targetBook.matchedMethod ||
    resolvedMeta.finalMatchedAt !== targetBook.matchedAt
  ) {
    changedMetadataFields.push('match status');
  }
  if (resolvedMeta.finalAudioTranscript !== targetBook.audioTranscript) {
    changedMetadataFields.push('audio transcript');
  }
  if (
    resolvedMeta.finalRating !== targetBook.rating ||
    resolvedMeta.finalRatingCount !== targetBook.ratingCount ||
    resolvedMeta.finalRatingSource !== targetBook.ratingSource
  ) {
    changedMetadataFields.push('rating');
  }
  if (
    resolvedMeta.finalLoudnessI !== targetBook.loudnessI ||
    resolvedMeta.finalLoudnessTp !== targetBook.loudnessTp ||
    resolvedMeta.finalLoudnessLra !== targetBook.loudnessLra ||
    resolvedMeta.finalLoudnessAnalyzedAt !== targetBook.loudnessAnalyzedAt
  ) {
    changedMetadataFields.push('loudness');
  }
  return changedMetadataFields;
}

function buildUpdateReasons(params: {
  epubChanged: boolean;
  wasRestored: boolean;
  movedFromOtherLibrary: boolean;
  mergedIntoFolderBook: boolean;
  bookWasRenamed: boolean;
  groupIsFolderBook: boolean;
  anyTrackMoved: boolean;
  tracksRemoved: boolean;
  removedTracksCount: number;
  anyProbed: boolean;
  preparedTracks: PreparedTrack[];
  changedMetadataFields: string[];
  coverRefreshed: boolean;
  chaptersChangedFromSidecar: boolean;
  chaptersChangedFromCue: boolean;
}): { updateReasons: string[]; metadataReason: string | null } {
  const {
    epubChanged,
    wasRestored,
    movedFromOtherLibrary,
    mergedIntoFolderBook,
    bookWasRenamed,
    groupIsFolderBook,
    anyTrackMoved,
    tracksRemoved,
    removedTracksCount,
    anyProbed,
    preparedTracks,
    changedMetadataFields,
    coverRefreshed,
    chaptersChangedFromSidecar,
    chaptersChangedFromCue,
  } = params;

  const updateReasons: string[] = [];
  let metadataReason: string | null = null;
  if (epubChanged) {
    updateReasons.push('EPUB updated');
  }
  if (wasRestored) {
    updateReasons.push('Restored');
  }
  if (movedFromOtherLibrary) {
    updateReasons.push('Moved from another library');
  } else if (mergedIntoFolderBook) {
    updateReasons.push('Merged into folder');
  } else if (bookWasRenamed) {
    updateReasons.push(groupIsFolderBook ? 'Folder renamed/moved' : 'File renamed/moved');
  } else if (anyTrackMoved) {
    updateReasons.push('Track file moved');
  }
  if (tracksRemoved) {
    updateReasons.push(
      removedTracksCount === 1 ? '1 track removed' : `${removedTracksCount} tracks removed`
    );
  }
  if (anyProbed) {
    const newTracksCount = preparedTracks.filter((p) => p.existingTrack === null).length;
    const reprobedExistingCount = preparedTracks.filter(
      (p) => p.existingTrack !== null && p.probe !== null
    ).length;
    if (newTracksCount > 0) {
      updateReasons.push(newTracksCount === 1 ? '1 new track' : `${newTracksCount} new tracks`);
    }
    if (reprobedExistingCount > 0 && !mergedIntoFolderBook) {
      updateReasons.push(
        reprobedExistingCount === 1
          ? 'Audio file modified'
          : `${reprobedExistingCount} audio files modified`
      );
    }
  }
  if (changedMetadataFields.length > 0) {
    metadataReason = formatMetadataChangeReason(changedMetadataFields);
    updateReasons.push(metadataReason);
  }
  if (coverRefreshed) {
    updateReasons.push('Cover refreshed');
  }
  if (chaptersChangedFromSidecar) {
    updateReasons.push('Chapters updated from metadata.json');
  } else if (chaptersChangedFromCue) {
    updateReasons.push('Chapters updated from .cue');
  }
  return { updateReasons, metadataReason };
}

function migrateAbsorbedStandaloneBook(
  db: AppDatabase,
  absorbedBookId: string,
  targetBookId: string
): boolean {
  const remainingTrack = db
    .select({ id: tracks.id })
    .from(tracks)
    .where(eq(tracks.bookId, absorbedBookId))
    .get();
  if (remainingTrack) return false;

  db.update(bookmarks)
    .set({ bookId: targetBookId })
    .where(eq(bookmarks.bookId, absorbedBookId))
    .run();
  db.update(playbackPositionHistory)
    .set({ bookId: targetBookId })
    .where(eq(playbackPositionHistory.bookId, absorbedBookId))
    .run();
  db.update(listeningSessions)
    .set({ bookId: targetBookId })
    .where(eq(listeningSessions.bookId, absorbedBookId))
    .run();

  // Migrate user_book_ratings (keep newer row on per-user conflict)
  const absorbedRatings = db
    .select()
    .from(userBookRatings)
    .where(eq(userBookRatings.bookId, absorbedBookId))
    .all();
  for (const ar of absorbedRatings) {
    const existingRating = db
      .select()
      .from(userBookRatings)
      .where(and(eq(userBookRatings.userId, ar.userId), eq(userBookRatings.bookId, targetBookId)))
      .get();
    if (!existingRating) {
      db.insert(userBookRatings)
        .values({ ...ar, bookId: targetBookId })
        .onConflictDoNothing()
        .run();
    } else if (ar.updatedAt > existingRating.updatedAt) {
      db.update(userBookRatings)
        .set({ rating: ar.rating, review: ar.review, updatedAt: ar.updatedAt })
        .where(and(eq(userBookRatings.userId, ar.userId), eq(userBookRatings.bookId, targetBookId)))
        .run();
    }
  }

  // Migrate collection_books (avoid PK conflict on (collection_id, book_id))
  const absorbedColls = db
    .select()
    .from(collectionBooks)
    .where(eq(collectionBooks.bookId, absorbedBookId))
    .all();
  for (const ac of absorbedColls) {
    db.insert(collectionBooks)
      .values({ ...ac, bookId: targetBookId })
      .onConflictDoNothing()
      .run();
  }

  // Migrate user_hardcover_books (avoid unique conflict on (user_id, book_id))
  const absorbedHc = db
    .select()
    .from(userHardcoverBooks)
    .where(eq(userHardcoverBooks.bookId, absorbedBookId))
    .all();
  for (const ahc of absorbedHc) {
    const existingHc = db
      .select({ id: userHardcoverBooks.id })
      .from(userHardcoverBooks)
      .where(
        and(eq(userHardcoverBooks.userId, ahc.userId), eq(userHardcoverBooks.bookId, targetBookId))
      )
      .get();
    if (!existingHc) {
      db.update(userHardcoverBooks)
        .set({ bookId: targetBookId })
        .where(eq(userHardcoverBooks.id, ahc.id))
        .run();
    }
  }

  db.delete(books).where(eq(books.id, absorbedBookId)).run();
  return true;
}

function recordBookHistoryForScan(params: {
  ctx: UpsertBookGroupContext;
  bookId: string;
  isNewBook: boolean;
  anyChanged: boolean;
  beforeBook: Book | undefined;
  beforeChapters: BookChapterSnapshot[] | null;
  beforeTrackCount: number | null;
  preparedTracksLength: number;
  trackPayloadsLength: number;
  tracksRemoved: boolean;
  updateReasons: string[];
  metadataReason: string | null;
}): void {
  const {
    ctx,
    bookId,
    isNewBook,
    anyChanged,
    beforeBook,
    beforeChapters,
    beforeTrackCount,
    preparedTracksLength,
    trackPayloadsLength,
    tracksRemoved,
    updateReasons,
    metadataReason,
  } = params;

  if (isNewBook) {
    const addedBook = ctx.db.select().from(books).where(eq(books.id, bookId)).get();
    const addChanges: BookHistoryChange[] = [];
    if (addedBook) {
      addChanges.push({
        field: 'relativePath',
        before: null,
        after: addedBook.relativePath,
        revertible: false,
      });
      addChanges.push({
        field: 'trackCount',
        before: null,
        after: preparedTracksLength,
        revertible: false,
      });
      const roundedDuration = Math.round(
        Number.isFinite(addedBook.durationSec) ? addedBook.durationSec : 0
      );
      if (roundedDuration > 0) {
        addChanges.push({
          field: 'durationSec',
          before: null,
          after: roundedDuration,
          revertible: false,
        });
      }
    }
    recordBookHistory(ctx.db, {
      bookId,
      action: 'scan_add',
      source: 'scanner',
      changes: addChanges,
      scanRunId: ctx.runId,
      recordIfEmpty: true,
      historyEnabled: ctx.bookHistoryEnabled,
      bookMeta: addedBook
        ? { title: addedBook.title, author: addedBook.author, libraryId: addedBook.libraryId }
        : undefined,
    });
  } else if (beforeBook && anyChanged) {
    const afterBook = ctx.db.select().from(books).where(eq(books.id, bookId)).get();
    if (afterBook) {
      const extraChanges: BookHistoryChange[] = [];
      if (beforeTrackCount !== null) {
        // reconcileUnseenTracks runs after the book loop, so use trackPayloads.length
        // when tracks were removed to avoid counting soon-to-be-marked-missing tracks.
        const afterTrackCount = tracksRemoved ? trackPayloadsLength : ctx.countActiveTracks(bookId);
        if (beforeTrackCount !== afterTrackCount) {
          extraChanges.push({
            field: 'trackCount',
            before: beforeTrackCount,
            after: afterTrackCount,
            revertible: false,
          });
        }
      }
      if (beforeChapters !== null) {
        const afterChapters = ctx.loadChapterSnapshot(bookId);
        if (!chaptersSnapshotsEqual(beforeChapters, afterChapters)) {
          extraChanges.push({
            field: 'chapters',
            before: beforeChapters,
            after: afterChapters,
            revertible: true,
          });
        }
      }
      const detailReasons = updateReasons.filter((r) => r !== metadataReason);
      if (detailReasons.length > 0) {
        extraChanges.push({
          field: 'scanReasons',
          before: null,
          after: detailReasons,
          revertible: false,
        });
      }
      recordBookDiff(ctx.db, {
        before: beforeBook,
        after: afterBook,
        action: beforeBook.missingAt ? 'scan_restore' : 'scan_update',
        source: 'scanner',
        scanRunId: ctx.runId,
        recordIfEmpty: true,
        extraChanges,
        historyEnabled: ctx.bookHistoryEnabled,
      });
    }
  }
}

export async function upsertBookGroup(params: {
  ctx: UpsertBookGroupContext;
  group: BookGroup;
  bookIdx: number;
  preparedTracks: PreparedTrack[];
  probeLimiter: ReturnType<typeof createConcurrencyLimiter>;
  workerSignal: AbortSignal;
  setBookStage: (stage: ScanActiveBookStage) => void;
  seenBookIds: Set<string>;
}): Promise<UpsertBookGroupResult | null> {
  const {
    ctx,
    group,
    bookIdx,
    preparedTracks,
    probeLimiter,
    workerSignal,
    setBookStage,
    seenBookIds,
  } = params;
  const { matcher } = ctx;

  // Stage 2 (synchronous): Determine & reserve target book record (preserving book.id on renames/moves)
  let targetBook =
    matcher.existingBooksByPath.get(pathKey(group.folderId, group.bookRelPath)) ?? null;
  let bookWasRenamed = false;

  const orderedPreps = [...preparedTracks].sort((a, b) =>
    naturalCompare(a.file.relPath, b.file.relPath)
  );
  const candidateBooks: Book[] = [];
  const seenCandidateIds = new Set<string>();
  for (const prep of orderedPreps) {
    const cid = prep.existingTrack?.bookId;
    if (!cid || seenCandidateIds.has(cid)) continue;
    seenCandidateIds.add(cid);
    const candidate = matcher.existingBooksById.get(cid);
    if (
      candidate &&
      !seenBookIds.has(candidate.id) &&
      !matcher.claimedBookIds.has(candidate.id) &&
      !ctx.absorbedBookIds.has(candidate.id) &&
      !matcher.discoveredBookPaths.has(pathKey(candidate.folderId, candidate.relativePath))
    ) {
      candidateBooks.push(candidate);
    }
  }

  if (!targetBook && candidateBooks.length > 0) {
    // Prefer preserving a book that already has listening/reading progress
    const withProg = candidateBooks.find((c) => ctx.booksWithProgress.has(c.id));
    targetBook = withProg ?? candidateBooks[0]!;
    bookWasRenamed = true;
  }

  // Ebook-only move/rename recovery via book_ebooks.sha256
  const groupEpubs = getGroupEpubPaths(group);
  const primaryEpubPath = pickPrimaryEpubFile(
    groupEpubs,
    targetBook?.title ?? '',
    basename(group.bookRelPath)
  );
  if (
    !targetBook &&
    group.files.length === 0 &&
    primaryEpubPath &&
    matcher.unmatchedEbooksBySha256.size > 0
  ) {
    try {
      const epubSha = await computeFileSha256(primaryEpubPath);
      const shaCandidates = (matcher.unmatchedEbooksBySha256.get(epubSha) ?? []).filter(
        (c) =>
          !seenBookIds.has(c.id) &&
          !matcher.claimedBookIds.has(c.id) &&
          !ctx.absorbedBookIds.has(c.id) &&
          !matcher.discoveredBookPaths.has(pathKey(c.folderId, c.relativePath))
      );
      if (shaCandidates.length > 0) {
        targetBook =
          shaCandidates.find((c) => ctx.booksWithProgress.has(c.id)) ?? shaCandidates[0]!;
        bookWasRenamed = true;
      }
    } catch {
      // ignore sha256 failure on unreadable epub
    }
  }

  if (targetBook) {
    matcher.claimedBookIds.add(targetBook.id);
  }

  const isNewBook = targetBook === null;
  const bookId = targetBook?.id ?? generateId();

  const groupIsFolderBook = !isStandaloneBookFileRelativePath(group.bookRelPath);
  const targetWasFileBook =
    targetBook !== null && isStandaloneBookFileRelativePath(targetBook.relativePath);
  const mergedIntoFolderBook = targetWasFileBook && groupIsFolderBook;
  const mergedStandaloneCandidates = groupIsFolderBook
    ? candidateBooks.filter(
        (c) =>
          c.id !== bookId &&
          isStandaloneBookFileRelativePath(c.relativePath) &&
          !ctx.booksWithProgress.has(c.id)
      )
    : [];
  // Synchronously reserve absorbed standalone candidates before Stage 3 async I/O so
  // concurrent workers cannot claim them as targetBook while we are about to delete them.
  for (const candidate of mergedStandaloneCandidates) {
    matcher.claimedBookIds.add(candidate.id);
  }

  // Build sortable track data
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

  let anyProbed = preparedTracks.some((p) => p.probe !== null);

  // When previously split standalone .m4b file(s) merge into a folder-based book,
  // probe the first track if none were probed so folder-level metadata/series re-infers cleanly.
  if (mergedIntoFolderBook && !anyProbed && trackPayloads.length > 0) {
    const firstTrack = trackPayloads[0]!;
    const probed = await probeLimiter.run(
      () => probeAudioFile(firstTrack.prep.file.absPath, workerSignal),
      workerSignal,
      bookIdx
    );
    firstTrack.prep.probe = probed;
    firstTrack.prep.wasSkipped = false;
    firstTrack.title = probed.title ?? basename(firstTrack.filename, firstTrack.prep.file.ext);
    firstTrack.discNumber = probed.discNumber;
    firstTrack.trackNumber = probed.trackNumber;
    firstTrack.durationSec = probed.durationSec;
    firstTrack.codec = probed.codec;
    firstTrack.bitrate = probed.bitrate;
    firstTrack.sampleRate = probed.sampleRate ?? null;
    firstTrack.channels = probed.channels ?? null;
    anyProbed = true;
  }

  if (workerSignal.aborted) return null;

  const totalDurationSec = trackPayloads.reduce((sum, t) => sum + t.durationSec, 0);

  const sidecarPath = resolveSidecarMetadataPath(group.folderFullPath, group.bookRelPath);
  const actualSidecarPath = (() => {
    if (!sidecarPath) return null;
    if (group.sidecarPathByLower) {
      return group.sidecarPathByLower.get(resolve(sidecarPath).toLowerCase()) ?? null;
    }
    return sidecarPath;
  })();

  const prevScanCache = parseBookScanCache(targetBook?.scanCacheJson);
  let currentSidecarMtimeMs: number | null = null;
  let sidecarSkippedUnchanged = false;
  const canSkipSidecarRead =
    !isNewBook &&
    !anyProbed &&
    !mergedIntoFolderBook &&
    Boolean(targetBook) &&
    !targetBook?.missingAt &&
    Boolean(prevScanCache);

  const sidecarPromise: Promise<SidecarMetadata | null> = (async () => {
    if (!actualSidecarPath) return null;
    try {
      const st = await stat(actualSidecarPath);
      currentSidecarMtimeMs = Math.trunc(st.mtimeMs);
      if (
        canSkipSidecarRead &&
        prevScanCache?.sidecarPath === actualSidecarPath &&
        prevScanCache?.sidecarMtimeMs === currentSidecarMtimeMs
      ) {
        sidecarSkippedUnchanged = true;
        return null;
      }
    } catch {
      // Fall through to readSidecarMetadataAsync (handles missing/unreadable)
    }
    return readSidecarMetadataAsync(actualSidecarPath);
  })();

  const resolvedPreloadedSidecar = await sidecarPromise;

  setBookStage('chapters');
  const { chaptersToWriteByTrackId, chaptersChangedFromCue, chaptersChangedFromSidecar } =
    await resolveEffectiveChaptersForBook({
      db: ctx.db,
      group,
      trackPayloads,
      probeTrack: (absPath) =>
        probeLimiter.run(() => probeAudioFile(absPath, workerSignal), workerSignal, bookIdx),
      preloadedSidecar: {
        skippedUnchanged: sidecarSkippedUnchanged,
        sidecar: resolvedPreloadedSidecar,
      },
    });

  if (workerSignal.aborted) return null;

  // Stage 3: Cover art extraction/caching + optional sidecar read (concurrently, skipping absent sidecars)
  let coverPath = targetBook?.coverPath ?? null;
  let coverMime = targetBook?.coverMime ?? null;
  let coverHash = targetBook?.coverHash ?? null;
  let coverPaletteJson = targetBook?.coverPaletteJson ?? null;
  let coverRefreshed = false;

  const cleanupNewCoverIfAborted = () => {
    if (isNewBook && coverRefreshed && coverPath) {
      const coverAbs = resolveCoverPath(ctx.config.coversDir, coverPath);
      if (coverAbs) {
        try {
          rmSync(coverAbs, { force: true });
        } catch {
          // ignore cleanup failure
        }
      }
      invalidateCoverThumbnail(ctx.config.coversDir, bookId);
    }
  };

  const primaryTrackPayload = trackPayloads[0] ?? null;
  let sharedPrimaryEmbeddedCoverPromise: Promise<Uint8Array | null> | null = null;
  const getPrimaryEmbeddedCoverBytes = (): Promise<Uint8Array | null> => {
    if (!primaryTrackPayload?.prep.probe?.hasEmbeddedCover) {
      return Promise.resolve(null);
    }
    if (!sharedPrimaryEmbeddedCoverPromise) {
      sharedPrimaryEmbeddedCoverPromise = probeLimiter
        .run(
          () => extractEmbeddedCoverBytes(primaryTrackPayload.prep.file.absPath, workerSignal),
          workerSignal,
          bookIdx
        )
        .catch((err) => {
          if (isAbortError(err) || workerSignal.aborted) throw err;
          return null;
        });
    }
    return sharedPrimaryEmbeddedCoverPromise;
  };

  // Check if any library ebook on this book changed, was added, or was removed on disk
  const existingEbookRows = targetBook ? (ctx.existingEbooksByBookId.get(targetBook.id) ?? []) : [];
  const existingLibraryEbooks = existingEbookRows.filter((eb) => eb.storageKind === 'library');
  let epubChanged = false;
  if (groupEpubs.length !== existingLibraryEbooks.length) {
    epubChanged = true;
  } else if (groupEpubs.length > 0) {
    const existingByRel = new Map(
      existingLibraryEbooks.map((eb) => [eb.relativePath.replace(/\\/g, '/'), eb])
    );
    for (const epubAbs of groupEpubs) {
      try {
        const epubSt = statSync(epubAbs);
        const rel = relative(group.folderFullPath, epubAbs).replace(/\\/g, '/');
        const match = existingByRel.get(rel);
        if (
          !match ||
          match.sizeBytes !== epubSt.size ||
          match.mtimeMs !== Math.trunc(epubSt.mtimeMs)
        ) {
          epubChanged = true;
          break;
        }
      } catch {
        // ignore stat error
      }
    }
  }

  const epubMeta =
    trackPayloads.length === 0 &&
    primaryEpubPath &&
    (isNewBook || ctx.options.force || epubChanged || !coverPath)
      ? await extractEpubMetadataFromFileAsync(primaryEpubPath, {
          includeCover: !coverPath || Boolean(ctx.options.force) || epubChanged,
        })
      : null;

  const coverTask = async (): Promise<void> => {
    const embeddedCoverTrackAbsPath =
      trackPayloads.find((t) => t.prep.probe?.hasEmbeddedCover)?.prep.file.absPath ?? null;
    const embeddedCoverEpubAbsPath = epubMeta?.cover ? primaryEpubPath : null;
    const result = await refreshBookCover({
      coversDir: ctx.config.coversDir,
      bookId,
      group,
      existingCover: {
        coverPath,
        coverMime,
        coverHash,
        coverPaletteJson,
      },
      embeddedCoverTrackAbsPath,
      embeddedCoverEpubAbsPath,
      anyProbed: anyProbed || (trackPayloads.length === 0 && epubChanged),
      mergedIntoFolderBook,
      getPreExtractedBytes: (coverSource) => {
        if (embeddedCoverEpubAbsPath && coverSource === embeddedCoverEpubAbsPath) {
          return Promise.resolve(epubMeta?.cover?.bytes ?? null);
        }
        return primaryTrackPayload && coverSource === primaryTrackPayload.prep.file.absPath
          ? getPrimaryEmbeddedCoverBytes()
          : Promise.resolve(null);
      },
      runExtract: (fn) => probeLimiter.run(fn, workerSignal, bookIdx),
      signal: workerSignal,
      abortMessage: 'Library scan cancelled',
      writeSidecarCover: ctx.writeSidecarCover,
      onSidecarWritten: (writtenSidecar) => {
        if (!group.isSingleFile) {
          try {
            ctx.dirMtimeByPathKey.set(
              pathKey(group.folderId, group.bookRelPath),
              Math.trunc(statSync(dirname(writtenSidecar)).mtimeMs)
            );
          } catch {
            // ignore stat error
          }
        }
      },
    });
    coverPath = result.coverPath;
    coverMime = result.coverMime;
    coverHash = result.coverHash;
    coverPaletteJson = result.coverPaletteJson;
    coverRefreshed = result.coverRefreshed;
  };

  const primaryTrackFileMetaTask = async (): Promise<string | null> => {
    if (!primaryTrackPayload) return null;
    if (primaryTrackPayload.prep.probe) {
      const embeddedCoverBytes = await getPrimaryEmbeddedCoverBytes();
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
      return serializeCachedFileMetadataSnapshot(snapshot);
    }
    const existingCached = parseCachedFileMetadataSnapshot(targetBook?.fileMetadataJson);
    if (
      isCachedFileMetadataFresh(existingCached, {
        id: primaryTrackPayload.id,
        sizeBytes: primaryTrackPayload.sizeBytes,
        mtimeMs: primaryTrackPayload.mtimeMs,
      })
    ) {
      return targetBook?.fileMetadataJson ?? null;
    }
    return null;
  };

  setBookStage('cover');
  const [, sidecar, fileMetadataJson] = await Promise.all([
    coverTask(),
    sidecarPromise,
    primaryTrackFileMetaTask(),
  ]);

  if (workerSignal.aborted) {
    cleanupNewCoverIfAborted();
    return null;
  }

  // Stage 4 (synchronous): Metadata resolution, canonicalization, atomic SQLite TX & progress emit
  setBookStage('saving');
  const probesInOrder = trackPayloads
    .map((t) => t.prep.probe)
    .filter((p): p is ProbeResult => p !== null);

  const existingRel = targetBook ? ctx.existingRelationsMap.get(targetBook.id) : undefined;

  const resolvedMeta = resolveBookMetadata({
    group,
    probes: probesInOrder,
    epubMeta,
    sidecar,
    targetBook,
    existingRel,
    isNewBook,
    usePathFallback: ctx.usePathFallback,
  });
  const canonicalEntities = resolveCanonicalBookEntities(
    ctx.db,
    {
      authors: resolvedMeta.finalAuthors,
      narrators: resolvedMeta.finalNarrators,
      series: resolvedMeta.finalSeriesList,
    },
    ctx.canonicalEntityCache
  );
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

  const relationsMissing =
    !isNewBook &&
    ((finalAuthors.length > 0 && (existingRel?.authors.length ?? 0) === 0) ||
      (finalNarrators.length > 0 && (existingRel?.narrators.length ?? 0) === 0) ||
      (finalSeriesList.length > 0 && (existingRel?.seriesList.length ?? 0) === 0));

  const changedMetadataFields =
    !isNewBook && targetBook !== null
      ? detectChangedMetadataFields({ targetBook, existingRel, resolvedMeta, canonicalEntities })
      : [];

  const metadataChanged = changedMetadataFields.length > 0;
  const anyTrackMoved = preparedTracks.some((p) => p.wasMoved);
  const wasRestored = !isNewBook && targetBook !== null && targetBook.missingAt !== null;
  const sourceLibraryId = ctx.crossLibraryBookSourceLib.get(bookId) ?? null;
  const movedFromOtherLibrary =
    !isNewBook &&
    targetBook !== null &&
    sourceLibraryId !== null &&
    sourceLibraryId !== ctx.library.id;

  const previousActiveTrackCount =
    !isNewBook && targetBook !== null
      ? (matcher.activePrimaryTrackCountByBookId.get(bookId) ?? 0)
      : 0;
  const removedTracksCount =
    !isNewBook && targetBook !== null
      ? Math.max(0, previousActiveTrackCount - trackPayloads.length)
      : 0;
  const tracksRemoved = removedTracksCount > 0;
  const durationChanged =
    !isNewBook &&
    targetBook !== null &&
    Math.abs(totalDurationSec - (targetBook.durationSec ?? 0)) > 0.01;

  const anyChanged =
    isNewBook ||
    bookWasRenamed ||
    movedFromOtherLibrary ||
    anyProbed ||
    tracksRemoved ||
    durationChanged ||
    coverRefreshed ||
    metadataChanged ||
    anyTrackMoved ||
    wasRestored ||
    chaptersChangedFromCue ||
    chaptersChangedFromSidecar ||
    epubChanged;

  const { updateReasons, metadataReason } =
    !isNewBook && anyChanged
      ? buildUpdateReasons({
          epubChanged,
          wasRestored,
          movedFromOtherLibrary,
          mergedIntoFolderBook,
          bookWasRenamed,
          groupIsFolderBook,
          anyTrackMoved,
          tracksRemoved,
          removedTracksCount,
          anyProbed,
          preparedTracks,
          changedMetadataFields,
          coverRefreshed,
          chaptersChangedFromSidecar,
          chaptersChangedFromCue,
        })
      : { updateReasons: [], metadataReason: null };

  // Per-book atomic SQLite transaction
  if (workerSignal.aborted) {
    cleanupNewCoverIfAborted();
    return null;
  }
  const bookNowIso = new Date().toISOString();
  const nextScanCacheJson = JSON.stringify({
    dirMtimeMs: group.isSingleFile
      ? null
      : (ctx.dirMtimeByPathKey.get(pathKey(group.folderId, group.bookRelPath)) ?? null),
    sidecarPath: actualSidecarPath,
    sidecarMtimeMs: currentSidecarMtimeMs,
  } satisfies BookScanCache);

  const canSkipUnchangedDbWrite =
    !isNewBook &&
    !anyChanged &&
    !epubChanged &&
    !relationsMissing &&
    !anyProbed &&
    !mergedIntoFolderBook &&
    mergedStandaloneCandidates.length === 0 &&
    chaptersToWriteByTrackId.size === 0 &&
    Boolean(targetBook) &&
    targetBook!.missingAt === null &&
    targetBook!.libraryId === ctx.library.id &&
    targetBook!.folderId === group.folderId &&
    targetBook!.relativePath === group.bookRelPath &&
    targetBook!.scanCacheJson === nextScanCacheJson &&
    targetBook!.fileMetadataJson === fileMetadataJson &&
    targetBook!.coverHash === coverHash &&
    targetBook!.coverPaletteJson === coverPaletteJson &&
    trackPayloads.every((tp, idx) => {
      const existing = tp.prep.existingTrack;
      return (
        existing !== null &&
        existing.bookId === bookId &&
        existing.missingAt === null &&
        existing.trackIndex === idx &&
        existing.folderId === group.folderId &&
        existing.relativePath === tp.prep.file.relPath &&
        existing.mtimeMs === tp.prep.file.mtimeMs &&
        existing.sizeBytes === tp.prep.file.sizeBytes
      );
    });

  const writeBookTx = ctx.sqlite.transaction(() => {
    if (isNewBook) {
      ctx.db
        .insert(books)
        .values({
          id: bookId,
          libraryId: ctx.library.id,
          folderId: group.folderId,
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
          relativePath: group.bookRelPath,
          isSingleFile: group.isSingleFile,
          coverPath,
          coverMime,
          coverHash,
          coverPaletteJson,
          fileMetadataJson,
          scanCacheJson: nextScanCacheJson,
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
          metadataUpdatedAt: sidecar ? bookNowIso : null,
          chaptersUpdatedAt: sidecar?.chapters !== undefined ? bookNowIso : null,
          missingAt: null,
          createdAt: bookNowIso,
          updatedAt: bookNowIso,
        })
        .run();
    } else {
      ctx.db
        .update(books)
        .set({
          libraryId: ctx.library.id,
          folderId: group.folderId,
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
          relativePath: group.bookRelPath,
          isSingleFile: group.isSingleFile,
          coverPath,
          coverMime,
          coverHash,
          coverPaletteJson,
          fileMetadataJson,
          scanCacheJson: nextScanCacheJson,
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
          ...(sidecar && metadataChanged ? { metadataUpdatedAt: bookNowIso } : {}),
          ...(chaptersChangedFromSidecar ? { chaptersUpdatedAt: bookNowIso } : {}),
          missingAt: null,
          updatedAt: anyChanged ? bookNowIso : targetBook!.updatedAt,
        })
        .where(eq(books.id, bookId))
        .run();
    }

    if (isNewBook || anyProbed || metadataChanged || relationsMissing) {
      const syncedRel = syncBookRelations(
        ctx.db,
        bookId,
        {
          authors: finalAuthors,
          narrators: finalNarrators,
          series: finalSeriesList,
        },
        bookNowIso,
        { deferReconcile: true }
      );
      for (const aid of syncedRel.touchedAuthorIds) ctx.deferredReconcileAuthorIds.add(aid);
      for (const sid of syncedRel.touchedSeriesIds) ctx.deferredReconcileSeriesIds.add(sid);
      ctx.deferredReconcileBookIds.add(bookId);
      for (const authorName of finalAuthors) {
        const key = authorName.toLowerCase();
        if (!ctx.canonicalEntityCache.authors.has(key)) {
          ctx.canonicalEntityCache.authors.set(key, authorName);
        }
      }
      for (const narratorName of finalNarrators) {
        const key = narratorName.toLowerCase();
        if (!ctx.canonicalEntityCache.narrators.has(key)) {
          ctx.canonicalEntityCache.narrators.set(key, narratorName);
        }
      }
      for (const seriesEntry of finalSeriesList) {
        const key = seriesEntry.name.toLowerCase();
        if (!ctx.canonicalEntityCache.series.has(key)) {
          ctx.canonicalEntityCache.series.set(key, seriesEntry.name);
        }
      }
    }

    upsertBookTracksAndChapters({
      db: ctx.db,
      bookId,
      folderId: group.folderId,
      trackPayloads,
      chaptersToWriteByTrackId,
      nowIso: bookNowIso,
      preserveUnchangedUpdatedAt: true,
    });

    syncPrimaryVersionForBook(ctx.db, bookId);

    if (isNewBook) {
      restoreArchivedUserDataForBook(
        ctx.db,
        {
          id: bookId,
          asin: finalAsin,
          isbn: finalIsbn,
          title: finalTitle,
          author: finalAuthor,
          relativePath: group.bookRelPath,
          durationSec: totalDurationSec,
        },
        trackPayloads.map((tp, idx) => ({ id: tp.id, trackIndex: idx }))
      );
    }

    // Clean up empty standalone book records whose tracks were absorbed into this folder book.
    // Migrate all user data (bookmarks, ratings, playback history, Hardcover links, collections,
    // listening sessions) onto the surviving folder book before deleting the absorbed row.
    for (const absorbed of mergedStandaloneCandidates) {
      if (migrateAbsorbedStandaloneBook(ctx.db, absorbed.id, bookId)) {
        ctx.absorbedBookIds.add(absorbed.id);
      }
    }

    if (isNewBook || anyChanged) {
      ctx.db
        .insert(scanRunItems)
        .values({
          id: generateId(),
          scanRunId: ctx.runId,
          bookId,
          libraryId: ctx.library.id,
          title: finalTitle,
          author: finalAuthor,
          action: isNewBook ? 'added' : 'updated',
          reasonsJson: serializeStringListJson(isNewBook ? [] : updateReasons),
          createdAt: bookNowIso,
        })
        .run();
    }
  });

  const beforeBook =
    !isNewBook && anyChanged
      ? ctx.db.select().from(books).where(eq(books.id, bookId)).get()
      : undefined;
  const beforeChapters = beforeBook && anyChanged ? ctx.loadChapterSnapshot(bookId) : null;
  const beforeTrackCount = beforeBook && anyChanged ? ctx.countActiveTracks(bookId) : null;
  if (!canSkipUnchangedDbWrite) {
    writeBookTx();
  }
  recordBookHistoryForScan({
    ctx,
    bookId,
    isNewBook,
    anyChanged,
    beforeBook,
    beforeChapters,
    beforeTrackCount,
    preparedTracksLength: preparedTracks.length,
    trackPayloadsLength: trackPayloads.length,
    tracksRemoved,
    updateReasons,
    metadataReason,
  });

  const sourceLibraryIds: string[] = [];
  if (movedFromOtherLibrary && sourceLibraryId) {
    sourceLibraryIds.push(sourceLibraryId);
  }
  for (const prep of preparedTracks) {
    const movedTrackBookId = prep.existingTrack?.bookId;
    if (!movedTrackBookId) continue;
    const srcLib = ctx.crossLibraryBookSourceLib.get(movedTrackBookId);
    if (srcLib && srcLib !== ctx.library.id) {
      sourceLibraryIds.push(srcLib);
    }
  }

  // Sync all companion or standalone ebooks into book_ebooks, then restore archived reading progress
  if (groupEpubs.length > 0 || existingLibraryEbooks.length > 0) {
    await syncScannedBookEbooks(
      ctx.db,
      bookId,
      group.folderId,
      group.folderFullPath,
      finalTitle,
      group.bookRelPath,
      groupEpubs,
      ctx.config
    );
  }
  restoreArchivedReadingProgressForBook(ctx.db, {
    id: bookId,
    asin: finalAsin,
    isbn: finalIsbn,
    title: finalTitle,
    author: canonicalEntities.authorSummary,
    relativePath: group.bookRelPath,
  });

  // Remove cached cover files of any absorbed standalone book rows
  for (const absorbed of mergedStandaloneCandidates) {
    if (
      ctx.absorbedBookIds.has(absorbed.id) &&
      absorbed.coverPath &&
      absorbed.coverPath !== coverPath
    ) {
      const absorbedCoverAbs = resolveCoverPath(ctx.config.coversDir, absorbed.coverPath);
      if (absorbedCoverAbs) {
        try {
          rmSync(absorbedCoverAbs, { force: true });
        } catch {
          // ignore cleanup failure
        }
      }
      invalidateCoverThumbnail(ctx.config.coversDir, absorbed.id);
    }
  }

  let tracksMoved = 0;
  let tracksSkipped = 0;
  let tracksScanned = 0;
  const seenTrackIds: string[] = [];
  for (const tp of trackPayloads) {
    seenTrackIds.push(tp.id);
    if (tp.prep.wasMoved) tracksMoved++;
    if (tp.prep.wasSkipped) tracksSkipped++;
    else tracksScanned++;
  }

  let eventSummary: SerializedBookSummary | null = null;
  if (ctx.events && ctx.events.subscriberCount() > 0 && (isNewBook || anyChanged)) {
    const savedBook = ctx.db.select().from(books).where(eq(books.id, bookId)).get();
    if (savedBook) {
      const savedRelMap = loadBookRelationsMap(ctx.db, [bookId]);
      const savedRel = savedRelMap.get(bookId);
      eventSummary = serializeBookSummary(savedBook, null, savedRel, null);
    }
  }

  return {
    bookId,
    finalTitle,
    isNewBook,
    anyChanged,
    wasRestored,
    coverRefreshed,
    chaptersUpdated: chaptersChangedFromCue || chaptersChangedFromSidecar,
    sidecarRead: sidecar !== null,
    seenTrackIds,
    tracksMoved,
    tracksSkipped,
    tracksScanned,
    sourceLibraryIds,
    eventSummary,
  };
}
