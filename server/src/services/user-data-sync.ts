import { and, asc, desc, eq, inArray, isNotNull, isNull, or } from 'drizzle-orm';
import {
  authors,
  bookEbooks,
  bookmarks,
  books,
  bookVersions,
  chapters,
  collectionBooks,
  collections,
  listeningSessions,
  playbackPositionHistory,
  progress,
  readingProgress,
  tracks,
  userBookRatings,
  userNotes,
  userPreferences,
  users,
} from '../db/schema';
import { generateId } from '../lib/crypto';
import { parseSmartRulesJson } from './smart-collections';
import {
  canAccessBook,
  loadUserAllowedLibraryIds,
  resolveEffectivePermissions,
} from '../lib/permissions';
import { chunkArray, queryInChunks } from '../lib/sql-chunks';
import {
  buildPreferencesRow,
  HOME_ALL_LIBRARIES_SECTION_IDS,
  serializePreferences,
  type UpdatePreferencesBody,
} from '../lib/preferences-normalizers';
import type { AppDependencies, AuthContext } from '../types';
import { recordActivity } from './activity-log';
import { loadBookSidecarChapters, syncBookSidecars } from './sidecar-sync';
import { getWriteSidecarMetadata } from '../lib/app-settings';
import { resolveSidecarMetadataPath, writeSidecarChaptersAsync } from '../lib/sidecar';
import { getBookRootDir } from './libraries';
import { mapOverallPositionToVersion, resolveBookVersion } from './book-versions';

function computeTrackStartOffsetsByTrackId(
  db: AppDependencies['db'],
  bookIds: Iterable<string>
): Map<string, number> {
  const uniqueBookIds = Array.from(new Set(bookIds));
  const offsets = new Map<string, number>();
  if (uniqueBookIds.length === 0) return offsets;

  const allTracks = queryInChunks(uniqueBookIds, (chunk) =>
    db
      .select({
        id: tracks.id,
        bookId: tracks.bookId,
        versionId: tracks.versionId,
        trackIndex: tracks.trackIndex,
        durationSec: tracks.durationSec,
        missingAt: tracks.missingAt,
      })
      .from(tracks)
      .where(inArray(tracks.bookId, chunk))
      .orderBy(asc(tracks.bookId), asc(tracks.trackIndex))
      .all()
  );

  const byGroup = new Map<string, typeof allTracks>();
  for (const t of allTracks) {
    const groupKey = t.versionId ? `v:${t.versionId}` : `b:${t.bookId}`;
    const list = byGroup.get(groupKey);
    if (list) list.push(t);
    else byGroup.set(groupKey, [t]);
  }

  for (const groupTracks of byGroup.values()) {
    groupTracks.sort((a, b) => a.trackIndex - b.trackIndex);
    let activeRunning = 0;
    let allRunning = 0;
    for (const t of groupTracks) {
      const dur = Math.max(0, t.durationSec || 0);
      if (t.missingAt === null) {
        offsets.set(t.id, activeRunning);
        activeRunning += dur;
      } else {
        offsets.set(t.id, allRunning);
      }
      allRunning += dur;
    }
  }

  return offsets;
}
import { exportExtendedCategories, importExtendedCategories } from './user-data-sync-catalog';
import { preinspectSyncAuthorImages, preinspectSyncBookCovers } from './user-data-sync-assets';
import {
  type BookMatchMethod,
  type BookMatchSummary,
  type CategorySyncStats,
  type NeededAuthorImageTransfer,
  type NeededBookCoverTransfer,
  type PortableBookRef,
  type PortablePreferredVersion,
  type PortableTrackRef,
  USER_DATA_EXPORT_FORMAT,
  USER_DATA_EXPORT_VERSION,
  USER_DATA_SYNC_CATEGORIES,
  type UserDataExportV1,
  type UserDataImportResult,
  type UserDataSyncCategory,
  type UserDataSyncChangeItem,
  type UserDataSyncMode,
} from './user-data-sync-schemas';

export {
  type BookMatchMethod,
  type BookMatchSummary,
  LEGACY_USER_DATA_SYNC_CATEGORIES,
  type NeededAuthorImageTransfer,
  type NeededBookCoverTransfer,
  type PortableBookRef,
  PortableBookRefSchema,
  USER_DATA_SYNC_CATEGORIES,
  type UserDataExportV1,
  UserDataExportV1Schema,
  type UserDataImportResult,
  type UserDataSyncCategory,
  UserDataSyncCategorySchema,
  type UserDataSyncMode,
  UserDataSyncModeSchema,
} from './user-data-sync-schemas';

interface TargetBookLite {
  id: string;
  libraryId: string | null;
  relativePath: string;
  asin: string | null;
  isbn: string | null;
  title: string;
  author: string | null;
  durationSec: number;
  missingAt: string | null;
  trashedAt: string | null;
  ebookSha256?: string | null;
}

interface TargetTrackLite {
  id: string;
  bookId: string;
  fingerprint: string;
  relativePath: string;
  filename: string;
  trackIndex: number;
}

function normalizeRelPath(raw: string): string {
  return raw.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
}

function normalizeText(raw: string | null | undefined): string {
  return (raw ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function normalizeAsin(raw: string | null | undefined): string | null {
  const cleaned = (raw ?? '').trim().toUpperCase();
  return cleaned.length > 0 ? cleaned : null;
}

function normalizeIsbn(raw: string | null | undefined): string | null {
  const cleaned = (raw ?? '').replace(/[^0-9Xx]/g, '').toUpperCase();
  return cleaned.length >= 10 ? cleaned : null;
}

function parseIsoMs(iso: string | null | undefined): number {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

function isTargetBookActive(book: TargetBookLite): boolean {
  return !book.trashedAt && !book.missingAt;
}

function pickBestCandidate(
  candidates: TargetBookLite[],
  sourceDurationSec: number
): TargetBookLite | null {
  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0] ?? null;

  const active = candidates.filter(isTargetBookActive);
  const pool = active.length > 0 ? active : candidates;
  if (pool.length === 1) return pool[0] ?? null;

  // Prefer closest duration when multiple editions exist
  let best = pool[0]!;
  let bestDiff = Math.abs(best.durationSec - sourceDurationSec);
  for (let i = 1; i < pool.length; i++) {
    const candidate = pool[i]!;
    const diff = Math.abs(candidate.durationSec - sourceDurationSec);
    if (diff < bestDiff) {
      best = candidate;
      bestDiff = diff;
    }
  }
  return best;
}

export interface BookMatchingResult {
  bookMap: Map<string, { bookId: string; libraryId: string | null; method: BookMatchMethod }>;
  trackMap: Map<string, string>;
  summary: BookMatchSummary;
}

export function matchPortableBooks(
  targetBooks: TargetBookLite[],
  targetTracks: TargetTrackLite[],
  sourceBooks: Record<string, PortableBookRef>
): BookMatchingResult {
  const targetById = new Map<string, TargetBookLite>();
  const exactPathToBooks = new Map<string, TargetBookLite[]>();
  const lowerPathToBooks = new Map<string, TargetBookLite[]>();
  const asinToBooks = new Map<string, TargetBookLite[]>();
  const isbnToBooks = new Map<string, TargetBookLite[]>();
  const ebookShaToBooks = new Map<string, TargetBookLite[]>();
  const titleAuthorToBooks = new Map<string, TargetBookLite[]>();

  const pushMap = <K, V>(map: Map<K, V[]>, key: K, val: V) => {
    const list = map.get(key);
    if (list) list.push(val);
    else map.set(key, [val]);
  };

  for (const book of targetBooks) {
    targetById.set(book.id, book);
    const normPath = normalizeRelPath(book.relativePath);
    if (normPath) {
      pushMap(exactPathToBooks, normPath, book);
      pushMap(lowerPathToBooks, normPath.toLowerCase(), book);
    }
    const asin = normalizeAsin(book.asin);
    if (asin) pushMap(asinToBooks, asin, book);
    const isbn = normalizeIsbn(book.isbn);
    if (isbn) pushMap(isbnToBooks, isbn, book);
    if (book.ebookSha256) pushMap(ebookShaToBooks, book.ebookSha256.toLowerCase(), book);
    const normTitle = normalizeText(book.title);
    if (normTitle) {
      const key = `${normTitle}::${normalizeText(book.author)}`;
      pushMap(titleAuthorToBooks, key, book);
    }
  }

  const fingerprintToBookIds = new Map<string, Set<string>>();
  const tracksByBookId = new Map<string, TargetTrackLite[]>();
  for (const track of targetTracks) {
    if (track.fingerprint) {
      let set = fingerprintToBookIds.get(track.fingerprint);
      if (!set) {
        set = new Set<string>();
        fingerprintToBookIds.set(track.fingerprint, set);
      }
      set.add(track.bookId);
    }
    pushMap(tracksByBookId, track.bookId, track);
  }

  const bookMap = new Map<
    string,
    { bookId: string; libraryId: string | null; method: BookMatchMethod }
  >();
  const trackMap = new Map<string, string>();
  const matchBreakdown: Record<BookMatchMethod, number> = {
    fingerprint: 0,
    path: 0,
    asin: 0,
    isbn: 0,
    titleAuthor: 0,
  };
  const unmatchedSamples: BookMatchSummary['unmatchedSamples'] = [];
  let matchedBooks = 0;
  let unmatchedBooks = 0;

  const entries = Object.entries(sourceBooks);
  for (const [sourceBookKey, ref] of entries) {
    let matched: TargetBookLite | null = null;
    let method: BookMatchMethod | null = null;

    // 1. Track fingerprint overlap
    if (ref.trackFingerprints.length > 0) {
      const counts = new Map<string, number>();
      for (const fp of ref.trackFingerprints) {
        const bookIds = fingerprintToBookIds.get(fp);
        if (!bookIds) continue;
        for (const bid of bookIds) {
          counts.set(bid, (counts.get(bid) ?? 0) + 1);
        }
      }
      if (counts.size > 0) {
        let maxCount = 0;
        for (const c of counts.values()) {
          if (c > maxCount) maxCount = c;
        }
        const topCandidates: TargetBookLite[] = [];
        for (const [bid, c] of counts.entries()) {
          if (c === maxCount) {
            const b = targetById.get(bid);
            if (b) topCandidates.push(b);
          }
        }
        matched = pickBestCandidate(topCandidates, ref.durationSec);
        if (matched) method = 'fingerprint';
      }
    }

    // 1b. Ebook SHA-256 match (for ebook-only or renamed books)
    if (!matched && ref.ebookSha256) {
      const candidates = ebookShaToBooks.get(ref.ebookSha256.toLowerCase());
      if (candidates && candidates.length > 0) {
        matched = pickBestCandidate(candidates, ref.durationSec);
        if (matched) method = 'fingerprint';
      }
    }

    // 2. Normalized relativePath (exact, then case-insensitive)
    if (!matched && ref.relativePath) {
      const normPath = normalizeRelPath(ref.relativePath);
      const exact = exactPathToBooks.get(normPath);
      if (exact && exact.length > 0) {
        matched = pickBestCandidate(exact, ref.durationSec);
      } else {
        const lower = lowerPathToBooks.get(normPath.toLowerCase());
        if (lower && lower.length > 0) {
          matched = pickBestCandidate(lower, ref.durationSec);
        }
      }
      if (matched) method = 'path';
    }

    // 3. ASIN
    if (!matched) {
      const asin = normalizeAsin(ref.asin);
      if (asin) {
        const candidates = asinToBooks.get(asin);
        if (candidates && candidates.length > 0) {
          matched = pickBestCandidate(candidates, ref.durationSec);
          if (matched) method = 'asin';
        }
      }
    }

    // 4. ISBN
    if (!matched) {
      const isbn = normalizeIsbn(ref.isbn);
      if (isbn) {
        const candidates = isbnToBooks.get(isbn);
        if (candidates && candidates.length > 0) {
          matched = pickBestCandidate(candidates, ref.durationSec);
          if (matched) method = 'isbn';
        }
      }
    }

    // 5. Normalized title + author
    if (!matched) {
      const normTitle = normalizeText(ref.title);
      if (normTitle) {
        const key = `${normTitle}::${normalizeText(ref.author)}`;
        const candidates = titleAuthorToBooks.get(key);
        if (candidates && candidates.length > 0) {
          matched = pickBestCandidate(candidates, ref.durationSec);
          if (matched) method = 'titleAuthor';
        }
      }
    }

    if (matched && method) {
      matchedBooks++;
      matchBreakdown[method]++;
      bookMap.set(sourceBookKey, {
        bookId: matched.id,
        libraryId: matched.libraryId,
        method,
      });

      // Match referenced tracks within this book
      if (ref.tracks) {
        const candidateTracks = tracksByBookId.get(matched.id) ?? [];
        const sourceTrackCount = ref.trackFingerprints.length;
        const canFallbackByTrackIndex =
          sourceTrackCount > 0
            ? sourceTrackCount === candidateTracks.length
            : candidateTracks.length === 1;
        for (const [sourceTrackKey, trackRef] of Object.entries(ref.tracks)) {
          const normTrackPath = normalizeRelPath(trackRef.relativePath).toLowerCase();
          const lowerFilename = trackRef.filename.toLowerCase();
          const matchedTrack =
            candidateTracks.find(
              (t) => trackRef.fingerprint && t.fingerprint === trackRef.fingerprint
            ) ??
            candidateTracks.find(
              (t) => normalizeRelPath(t.relativePath).toLowerCase() === normTrackPath
            ) ??
            candidateTracks.find((t) => t.filename.toLowerCase() === lowerFilename) ??
            (canFallbackByTrackIndex
              ? candidateTracks.find((t) => t.trackIndex === trackRef.trackIndex)
              : undefined);

          if (matchedTrack) {
            trackMap.set(`${sourceBookKey}:${sourceTrackKey}`, matchedTrack.id);
          }
        }
      }
    } else {
      unmatchedBooks++;
      if (unmatchedSamples.length < 50) {
        unmatchedSamples.push({
          title: ref.title,
          author: ref.author ?? null,
          relativePath: ref.relativePath,
        });
      }
    }
  }

  return {
    bookMap,
    trackMap,
    summary: {
      totalSourceBooks: entries.length,
      matchedBooks,
      unmatchedBooks,
      matchBreakdown,
      unmatchedSamples,
    },
  };
}

export async function exportUserData(
  deps: AppDependencies,
  userId: string,
  options?: { categories?: UserDataSyncCategory[]; since?: string }
): Promise<UserDataExportV1> {
  const userRow = deps.db
    .select({ username: users.username })
    .from(users)
    .where(eq(users.id, userId))
    .get();
  if (!userRow) {
    throw new Error('User not found');
  }

  const categorySet = new Set<UserDataSyncCategory>(
    options?.categories && options.categories.length > 0
      ? options.categories
      : USER_DATA_SYNC_CATEGORIES
  );

  const referencedBookIds = new Set<string>();
  const referencedTrackIds = new Set<string>();
  const trashedBookIds = new Set(
    deps.db
      .select({ id: books.id })
      .from(books)
      .where(isNotNull(books.trashedAt))
      .all()
      .map((b) => b.id)
  );

  const exported: UserDataExportV1 = {
    format: USER_DATA_EXPORT_FORMAT,
    version: USER_DATA_EXPORT_VERSION,
    exportedAt: new Date().toISOString(),
    supportedCategories: [...USER_DATA_SYNC_CATEGORIES],
    source: { username: userRow.username },
    books: {},
  };

  if (categorySet.has('preferences')) {
    const prefRow = deps.db
      .select()
      .from(userPreferences)
      .where(eq(userPreferences.userId, userId))
      .get();
    exported.preferences = prefRow ? serializePreferences(prefRow) : null;
  }

  if (categorySet.has('progress')) {
    const rows = deps.db
      .select()
      .from(progress)
      .where(eq(progress.userId, userId))
      .all()
      .filter((row) => !trashedBookIds.has(row.bookId));

    const prefVerIds = Array.from(
      new Set(rows.map((r) => r.preferredVersionId).filter((id): id is string => Boolean(id)))
    );
    const versionById = new Map<string, PortablePreferredVersion>();
    if (prefVerIds.length > 0) {
      const verRows = queryInChunks(prefVerIds, (chunk) =>
        deps.db
          .select()
          .from(bookVersions)
          .where(and(inArray(bookVersions.id, chunk), isNull(bookVersions.trashedAt)))
          .all()
      );
      for (const v of verRows) {
        versionById.set(v.id, {
          isPrimary: Boolean(v.isPrimary),
          format: v.format,
          codec: v.codec ?? null,
          bitrate: v.bitrate ?? null,
          mono: Boolean(v.mono),
          label: v.label,
        });
      }
    }

    const progressTrackOffsets = computeTrackStartOffsetsByTrackId(
      deps.db,
      rows.filter((r) => Boolean(r.trackId)).map((r) => r.bookId)
    );
    exported.progress = rows.map((row) => {
      referencedBookIds.add(row.bookId);
      if (row.trackId) referencedTrackIds.add(row.trackId);
      const overallPositionSec = row.trackId
        ? (progressTrackOffsets.get(row.trackId) ?? 0) + Math.max(0, row.positionSec)
        : Math.max(0, row.positionSec);
      return {
        bookKey: row.bookId,
        trackKey: row.trackId ?? null,
        preferredVersion: row.preferredVersionId
          ? (versionById.get(row.preferredVersionId) ?? null)
          : null,
        positionSec: row.positionSec,
        overallPositionSec,
        isFinished: Boolean(row.isFinished),
        finishedAt: row.finishedAt ?? null,
        creditDuration: Boolean(row.creditDuration),
        playbackRate: row.playbackRate ?? null,
        volumeBoostDb: row.volumeBoostDb ?? null,
        autoNormalizeEnabled:
          row.autoNormalizeEnabled === null || row.autoNormalizeEnabled === undefined
            ? null
            : Boolean(row.autoNormalizeEnabled),
        drcEnabled:
          row.drcEnabled === null || row.drcEnabled === undefined ? null : Boolean(row.drcEnabled),
        eqPreset: row.eqPreset ?? null,
        eqBands: row.eqBands ?? null,
        clientUpdatedAt: row.clientUpdatedAt,
        serverUpdatedAt: row.serverUpdatedAt,
      };
    });
  }

  if (categorySet.has('listeningSessions')) {
    const rows = deps.db
      .select()
      .from(listeningSessions)
      .where(eq(listeningSessions.userId, userId))
      .orderBy(asc(listeningSessions.startedAt))
      .all();
    exported.listeningSessions = rows.map((row) => {
      const effectiveBookId = row.bookId && !trashedBookIds.has(row.bookId) ? row.bookId : null;
      if (effectiveBookId) referencedBookIds.add(effectiveBookId);
      return {
        id: row.id,
        bookKey: effectiveBookId,
        bookTitle: row.bookTitle,
        bookAuthor: row.bookAuthor ?? null,
        startedAt: row.startedAt,
        endedAt: row.endedAt,
        timeListeningSec: row.timeListeningSec,
        startPositionSec: row.startPositionSec,
        endPositionSec: row.endPositionSec,
        playbackRate: row.playbackRate,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      };
    });
  }

  if (categorySet.has('bookmarks')) {
    const rows = deps.db
      .select()
      .from(bookmarks)
      .where(eq(bookmarks.userId, userId))
      .orderBy(asc(bookmarks.createdAt))
      .all()
      .filter((row) => !trashedBookIds.has(row.bookId));
    exported.bookmarks = rows.map((row) => {
      referencedBookIds.add(row.bookId);
      if (row.trackId) referencedTrackIds.add(row.trackId);
      return {
        id: row.id,
        bookKey: row.bookId,
        trackKey: row.trackId ?? null,
        positionSec: row.positionSec,
        timeSec: row.timeSec,
        title: row.title,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      };
    });
  }

  if (categorySet.has('playbackHistory')) {
    const rows = deps.db
      .select()
      .from(playbackPositionHistory)
      .where(eq(playbackPositionHistory.userId, userId))
      .orderBy(asc(playbackPositionHistory.createdAt))
      .all()
      .filter((row) => !trashedBookIds.has(row.bookId));
    const historyTrackOffsets = computeTrackStartOffsetsByTrackId(
      deps.db,
      rows.filter((r) => Boolean(r.trackId)).map((r) => r.bookId)
    );
    exported.playbackHistory = rows.map((row) => {
      referencedBookIds.add(row.bookId);
      if (row.trackId) referencedTrackIds.add(row.trackId);
      const overallPositionSec = row.trackId
        ? (historyTrackOffsets.get(row.trackId) ?? 0) + Math.max(0, row.positionSec)
        : Math.max(0, row.positionSec);
      return {
        id: row.id,
        bookKey: row.bookId,
        trackKey: row.trackId ?? null,
        positionSec: row.positionSec,
        overallPositionSec,
        chapterTitle: row.chapterTitle ?? null,
        reason: row.reason,
        createdAt: row.createdAt,
      };
    });
  }

  if (categorySet.has('collections')) {
    const userCols = deps.db
      .select()
      .from(collections)
      .where(eq(collections.userId, userId))
      .orderBy(asc(collections.createdAt))
      .all();
    const colIds = userCols.map((c) => c.id);
    const colBooks =
      colIds.length > 0
        ? deps.db
            .select()
            .from(collectionBooks)
            .where(inArray(collectionBooks.collectionId, colIds))
            .orderBy(asc(collectionBooks.sortOrder))
            .all()
        : [];
    const booksByCol = new Map<string, typeof colBooks>();
    for (const cb of colBooks) {
      if (trashedBookIds.has(cb.bookId)) continue;
      referencedBookIds.add(cb.bookId);
      const list = booksByCol.get(cb.collectionId);
      if (list) list.push(cb);
      else booksByCol.set(cb.collectionId, [cb]);
    }
    exported.collections = userCols.map((col) => ({
      id: col.id,
      name: col.name,
      description: col.description ?? null,
      isShared: Boolean(col.isShared),
      isSmart: Boolean(col.isSmart),
      smartRules: col.isSmart ? parseSmartRulesJson(col.smartRulesJson) : null,
      createdAt: col.createdAt,
      updatedAt: col.updatedAt,
      books: col.isSmart
        ? []
        : (booksByCol.get(col.id) ?? []).map((cb) => ({
            bookKey: cb.bookId,
            sortOrder: cb.sortOrder,
            addedAt: cb.addedAt,
          })),
    }));
  }

  if (categorySet.has('notes')) {
    const noteRow = deps.db.select().from(userNotes).where(eq(userNotes.userId, userId)).get();
    exported.notes = noteRow ? { content: noteRow.content, updatedAt: noteRow.updatedAt } : null;
  }

  if (categorySet.has('readingProgress')) {
    const rows = deps.db
      .select()
      .from(readingProgress)
      .where(eq(readingProgress.userId, userId))
      .orderBy(asc(readingProgress.bookId))
      .all()
      .filter((row) => !trashedBookIds.has(row.bookId));
    exported.readingProgress = rows.map((row) => {
      referencedBookIds.add(row.bookId);
      return {
        bookKey: row.bookId,
        cfi: row.cfi,
        fraction: row.fraction,
        chapterIndex: row.chapterIndex,
        chapterTitle: row.chapterTitle,
        chapterFraction: row.chapterFraction,
        ebookSha256: row.ebookSha256,
        clientUpdatedAt: row.clientUpdatedAt,
        serverUpdatedAt: row.serverUpdatedAt,
      };
    });
  }

  if (categorySet.has('userRatings')) {
    const rows = deps.db
      .select()
      .from(userBookRatings)
      .where(eq(userBookRatings.userId, userId))
      .orderBy(asc(userBookRatings.createdAt))
      .all()
      .filter((row) => !trashedBookIds.has(row.bookId));
    exported.userRatings = rows.map((row) => {
      referencedBookIds.add(row.bookId);
      return {
        bookKey: row.bookId,
        rating: row.rating,
        review: row.review,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      };
    });
  }

  const preinspectedBookCovers = categorySet.has('bookCovers')
    ? await preinspectSyncBookCovers(
        deps.config.coversDir,
        deps.db
          .select({
            id: books.id,
            coverPath: books.coverPath,
            coverHash: books.coverHash,
            coverMime: books.coverMime,
          })
          .from(books)
          .where(and(isNull(books.missingAt), isNull(books.trashedAt)))
          .all()
          .filter((b) => Boolean(b.coverPath))
      )
    : undefined;

  const preinspectedAuthorImages = categorySet.has('authorSeriesProfiles')
    ? await preinspectSyncAuthorImages(
        deps.config.coversDir,
        deps.db
          .select({
            id: authors.id,
            imagePath: authors.imagePath,
            imageHash: authors.imageHash,
          })
          .from(authors)
          .all()
          .filter((a) => Boolean(a.imagePath))
      )
    : undefined;

  exportExtendedCategories({
    deps,
    userId,
    categorySet,
    trashedBookIds,
    referencedBookIds,
    exported,
    preinspectedBookCovers,
    preinspectedAuthorImages,
  });

  // Batch-load referenced books and their tracks
  const bookIdList = Array.from(referencedBookIds);
  if (bookIdList.length > 0) {
    const bookRows = queryInChunks(bookIdList, (chunk) =>
      deps.db
        .select({
          id: books.id,
          relativePath: books.relativePath,
          asin: books.asin,
          isbn: books.isbn,
          title: books.title,
          author: books.author,
          durationSec: books.durationSec,
        })
        .from(books)
        .where(inArray(books.id, chunk))
        .all()
    );

    const activeTrashedVersionIds = new Set(
      queryInChunks(bookIdList, (chunk) =>
        deps.db
          .select({ id: bookVersions.id })
          .from(bookVersions)
          .where(and(inArray(bookVersions.bookId, chunk), isNotNull(bookVersions.trashedAt)))
          .all()
      ).map((v) => v.id)
    );

    const trackRows = queryInChunks(bookIdList, (chunk) =>
      deps.db
        .select({
          id: tracks.id,
          bookId: tracks.bookId,
          versionId: tracks.versionId,
          fingerprint: tracks.fingerprint,
          relativePath: tracks.relativePath,
          filename: tracks.filename,
          trackIndex: tracks.trackIndex,
          missingAt: tracks.missingAt,
        })
        .from(tracks)
        .where(inArray(tracks.bookId, chunk))
        .all()
    ).filter(
      (t) =>
        (!t.missingAt && (!t.versionId || !activeTrashedVersionIds.has(t.versionId))) ||
        referencedTrackIds.has(t.id)
    );

    const tracksByBook = new Map<string, typeof trackRows>();
    for (const t of trackRows) {
      const list = tracksByBook.get(t.bookId);
      if (list) list.push(t);
      else tracksByBook.set(t.bookId, [t]);
    }

    const ebookShaByBook = new Map<string, string>();
    const exportBookIds = bookRows.map((b) => b.id);
    for (const eb of queryInChunks(exportBookIds, (chunk) =>
      deps.db
        .select({ bookId: bookEbooks.bookId, sha256: bookEbooks.sha256 })
        .from(bookEbooks)
        .where(inArray(bookEbooks.bookId, chunk))
        .all()
    )) {
      ebookShaByBook.set(eb.bookId, eb.sha256);
    }

    for (const b of bookRows) {
      const bTracks = tracksByBook.get(b.id) ?? [];
      const fpSet = new Set<string>();
      const refTracks: Record<string, PortableTrackRef> = {};
      for (const t of bTracks) {
        if (t.fingerprint) fpSet.add(t.fingerprint);
        if (referencedTrackIds.has(t.id)) {
          refTracks[t.id] = {
            fingerprint: t.fingerprint,
            relativePath: normalizeRelPath(t.relativePath),
            filename: t.filename,
            trackIndex: t.trackIndex,
          };
        }
      }
      const ebookSha256 = ebookShaByBook.get(b.id) ?? null;
      exported.books[b.id] = {
        relativePath: normalizeRelPath(b.relativePath),
        asin: b.asin ?? null,
        isbn: b.isbn ?? null,
        title: b.title,
        author: b.author ?? null,
        durationSec: b.durationSec,
        trackFingerprints: Array.from(fpSet).sort(),
        ...(ebookSha256 ? { ebookSha256 } : {}),
        ...(Object.keys(refTracks).length > 0 ? { tracks: refTracks } : {}),
      };
    }
  }

  // Additive delta export filter (`?since=<ISO>`): filters timestamped arrays to items
  // modified at or after `since` and prunes unreferenced entries from `exported.books`.
  if (options?.since) {
    const sinceMs = Date.parse(options.since);
    if (Number.isFinite(sinceMs)) {
      const isAfterSince = (iso: string | null | undefined) => {
        if (!iso) return false;
        const ms = Date.parse(iso);
        return Number.isFinite(ms) && ms >= sinceMs;
      };
      if (exported.progress) {
        exported.progress = exported.progress.filter(
          (p) => isAfterSince(p.serverUpdatedAt) || isAfterSince(p.clientUpdatedAt)
        );
      }
      if (exported.bookmarks) {
        exported.bookmarks = exported.bookmarks.filter(
          (b) => isAfterSince(b.updatedAt) || isAfterSince(b.createdAt)
        );
      }
      if (exported.playbackHistory) {
        exported.playbackHistory = exported.playbackHistory.filter((h) =>
          isAfterSince(h.createdAt)
        );
      }
      if (exported.listeningSessions) {
        exported.listeningSessions = exported.listeningSessions.filter(
          (s) => isAfterSince(s.updatedAt) || isAfterSince(s.endedAt)
        );
      }
      if (exported.readingProgress) {
        exported.readingProgress = exported.readingProgress.filter(
          (r) => isAfterSince(r.serverUpdatedAt) || isAfterSince(r.clientUpdatedAt)
        );
      }
      if (exported.userRatings) {
        exported.userRatings = exported.userRatings.filter((r) => isAfterSince(r.updatedAt));
      }
      if (exported.ratings) {
        exported.ratings = exported.ratings.filter((r) => isAfterSince(r.ratingCheckedAt));
      }
      if (exported.bookMetadata) {
        exported.bookMetadata = exported.bookMetadata.filter(
          (m) => isAfterSince(m.metadataUpdatedAt) || isAfterSince(m.updatedAt)
        );
      }
      if (exported.chapters) {
        exported.chapters = exported.chapters.filter(
          (ch) => isAfterSince(ch.chaptersUpdatedAt) || isAfterSince(ch.updatedAt)
        );
      }
      if (exported.loudness) {
        exported.loudness = exported.loudness.filter((l) => isAfterSince(l.loudnessAnalyzedAt));
      }
      if (exported.bookCovers) {
        exported.bookCovers = exported.bookCovers.filter(
          (c) =>
            isAfterSince(c.coverUpdatedAt) ||
            (typeof c.coverMtimeMs === 'number' && c.coverMtimeMs >= sinceMs)
        );
      }

      // Trim `exported.books` to keys still referenced by remaining items
      const retainedKeys = new Set<string>();
      for (const p of exported.progress ?? []) retainedKeys.add(p.bookKey);
      for (const rp of exported.readingProgress ?? []) retainedKeys.add(rp.bookKey);
      for (const b of exported.bookmarks ?? []) retainedKeys.add(b.bookKey);
      for (const h of exported.playbackHistory ?? []) retainedKeys.add(h.bookKey);
      for (const s of exported.listeningSessions ?? []) {
        if (s.bookKey) retainedKeys.add(s.bookKey);
      }
      for (const r of exported.userRatings ?? []) retainedKeys.add(r.bookKey);
      for (const r of exported.ratings ?? []) retainedKeys.add(r.bookKey);
      for (const c of exported.collections ?? []) {
        for (const item of c.books) retainedKeys.add(item.bookKey);
      }
      for (const m of exported.bookMetadata ?? []) retainedKeys.add(m.bookKey);
      for (const ch of exported.chapters ?? []) retainedKeys.add(ch.bookKey);
      for (const l of exported.loudness ?? []) retainedKeys.add(l.bookKey);
      for (const cov of exported.bookCovers ?? []) retainedKeys.add(cov.bookKey);
      for (const hc of exported.hardcoverMappings?.books ?? []) retainedKeys.add(hc.bookKey);
      for (const key of Object.keys(exported.books)) {
        if (!retainedKeys.has(key)) {
          delete exported.books[key];
        }
      }
    }
  }

  return exported;
}

function emptyStats(): CategorySyncStats {
  return { created: 0, updated: 0, skipped: 0, unmatched: 0 };
}

const MAX_INLINE_CHANGE_ITEMS = 50;

function formatPosBrief(sec: number): string {
  const total = Math.max(0, Math.round(sec));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function diffPreferenceKeys(
  prev: Record<string, unknown>,
  next: Record<string, unknown>
): string[] {
  const ignore = new Set(['userId', 'updatedAt']);
  const changed: string[] = [];
  for (const key of Object.keys(next)) {
    if (ignore.has(key)) continue;
    if (prev[key] !== next[key]) changed.push(key);
  }
  return changed;
}

export interface ImportUserDataOptions {
  mode: UserDataSyncMode;
  categories?: UserDataSyncCategory[];
  dryRun?: boolean;
  skipActivityLog?: boolean;
  expectAssetTransfers?: boolean;
  auth?: AuthContext;
  sessionId?: string | null;
  actorUsername?: string | null;
  sourceLabel?: string;
}

export async function importUserData(
  deps: AppDependencies,
  userId: string,
  snapshot: UserDataExportV1,
  options: ImportUserDataOptions
): Promise<UserDataImportResult> {
  const startedAtMs = Date.now();
  const mode = options.mode;
  const dryRun = Boolean(options.dryRun);
  const categories =
    options.categories && options.categories.length > 0
      ? Array.from(new Set(options.categories))
      : [...USER_DATA_SYNC_CATEGORIES];
  const categorySet = new Set<UserDataSyncCategory>(categories);

  const stats: Record<UserDataSyncCategory, CategorySyncStats> = {
    preferences: emptyStats(),
    progress: emptyStats(),
    readingProgress: emptyStats(),
    listeningSessions: emptyStats(),
    bookmarks: emptyStats(),
    playbackHistory: emptyStats(),
    collections: emptyStats(),
    notes: emptyStats(),
    userRatings: emptyStats(),
    archivedUserData: emptyStats(),
    hardcoverMappings: emptyStats(),
    missingAndUpcoming: emptyStats(),
    ratings: emptyStats(),
    loudness: emptyStats(),
    bookMetadata: emptyStats(),
    chapters: emptyStats(),
    bookCovers: emptyStats(),
    authorSeriesProfiles: emptyStats(),
    serverConfig: emptyStats(),
  };

  const neededBookCovers: NeededBookCoverTransfer[] = [];
  const neededAuthorImages: NeededAuthorImageTransfer[] = [];
  const neededBookEbooks: import('./user-data-sync-schemas').NeededBookEbookTransfer[] = [];
  const neededBookEbookAlignments: import('./user-data-sync-schemas').NeededBookEbookAlignmentTransfer[] =
    [];

  const changeItems: UserDataSyncChangeItem[] = [];
  let totalChangeItems = 0;
  const pushChange = (item: UserDataSyncChangeItem) => {
    totalChangeItems++;
    if (changeItems.length < MAX_INLINE_CHANGE_ITEMS) {
      changeItems.push(item);
    }
  };

  // Resolve caller access permissions so restricted/non-admin users cannot enumerate
  // inaccessible books or escalate collections to isShared = true.
  const effectiveAuth = (() => {
    if (options.auth) return options.auth;
    const u = deps.db.select().from(users).where(eq(users.id, userId)).get();
    const role: 'admin' | 'user' = u?.role === 'admin' ? 'admin' : 'user';
    const rawAllowedLibraryIds = role === 'admin' ? [] : loadUserAllowedLibraryIds(deps.db, userId);
    const permissions = resolveEffectivePermissions(
      {
        role,
        canAccessAllLibraries: role === 'admin' ? true : Boolean(u?.canAccessAllLibraries ?? true),
        canDownload: role === 'admin' ? true : Boolean(u?.canDownload ?? true),
        canAccessExplicit: role === 'admin' ? true : Boolean(u?.canAccessExplicit ?? true),
      },
      rawAllowedLibraryIds
    );
    return {
      userId,
      username: u?.username ?? '',
      role,
      sessionId: options.sessionId ?? '',
      permissions,
    } satisfies AuthContext;
  })();
  const isAdmin = effectiveAuth.role === 'admin';

  // Load accessible non-trashed target books & tracks once (no N+1)
  const targetBooks = deps.db
    .select({
      id: books.id,
      libraryId: books.libraryId,
      relativePath: books.relativePath,
      asin: books.asin,
      isbn: books.isbn,
      title: books.title,
      author: books.author,
      durationSec: books.durationSec,
      explicit: books.explicit,
      missingAt: books.missingAt,
      trashedAt: books.trashedAt,
    })
    .from(books)
    .where(isNull(books.trashedAt))
    .all()
    .filter((b) => canAccessBook(effectiveAuth, b));

  const hasSnapshotBooks = Object.keys(snapshot.books).length > 0;
  const trashedVersionIds =
    hasSnapshotBooks && targetBooks.length > 0
      ? new Set(
          deps.db
            .select({ id: bookVersions.id })
            .from(bookVersions)
            .where(isNotNull(bookVersions.trashedAt))
            .all()
            .map((v) => v.id)
        )
      : new Set<string>();
  const targetTracks =
    hasSnapshotBooks && targetBooks.length > 0
      ? deps.db
          .select({
            id: tracks.id,
            bookId: tracks.bookId,
            versionId: tracks.versionId,
            fingerprint: tracks.fingerprint,
            relativePath: tracks.relativePath,
            filename: tracks.filename,
            title: tracks.title,
            trackIndex: tracks.trackIndex,
            durationSec: tracks.durationSec,
          })
          .from(tracks)
          .where(isNull(tracks.missingAt))
          .all()
          .filter((t) => !t.versionId || !trashedVersionIds.has(t.versionId))
      : [];

  const targetTrackById = new Map(targetTracks.map((t) => [t.id, t]));
  const resolveCrossEditionPosition = (
    targetBookId: string,
    preferredVersionId: string | null,
    matchedTrackId: string | null,
    rawPositionSec: number,
    overallPositionSec: number | null | undefined
  ): { trackId: string | null; positionSec: number } => {
    const hasOverall =
      typeof overallPositionSec === 'number' &&
      Number.isFinite(overallPositionSec) &&
      overallPositionSec >= 0;
    if (matchedTrackId) {
      const matchedTrack = targetTrackById.get(matchedTrackId);
      const trackDur = matchedTrack?.durationSec ?? 0;
      const fitsTrack = trackDur <= 0 || rawPositionSec <= trackDur + 1;
      if (fitsTrack || !hasOverall) {
        return { trackId: matchedTrackId, positionSec: rawPositionSec };
      }
    } else if (!hasOverall) {
      return { trackId: null, positionSec: rawPositionSec };
    }

    const activeVersion = resolveBookVersion(deps.db, targetBookId, {
      userPreferredVersionId: preferredVersionId,
    });
    if (activeVersion) {
      const mapped = mapOverallPositionToVersion(deps.db, activeVersion.id, overallPositionSec!);
      if (mapped.trackId) {
        return { trackId: mapped.trackId, positionSec: mapped.positionSec };
      }
    }
    return {
      trackId: matchedTrackId,
      positionSec: hasOverall ? overallPositionSec! : rawPositionSec,
    };
  };

  const targetEbookShaByBook = new Map<string, string>(
    deps.db
      .select({ bookId: bookEbooks.bookId, sha256: bookEbooks.sha256 })
      .from(bookEbooks)
      .all()
      .map((eb) => [eb.bookId, eb.sha256])
  );
  const enrichedTargetBooks = targetBooks.map((b) => ({
    ...b,
    ebookSha256: targetEbookShaByBook.get(b.id) ?? null,
  }));

  const targetBookTitleById = new Map(enrichedTargetBooks.map((b) => [b.id, b.title]));

  const {
    bookMap,
    trackMap,
    summary: bookMatching,
  } = matchPortableBooks(enrichedTargetBooks, targetTracks, snapshot.books);

  const resolveTrackId = (
    bookKey: string | null | undefined,
    trackKey: string | null | undefined
  ): string | null => {
    if (!bookKey || !trackKey) return null;
    return trackMap.get(`${bookKey}:${trackKey}`) ?? null;
  };

  let updatedPreferencesPayload: ReturnType<typeof serializePreferences> | null = null;

  const execute = () => {
    const nowIso = new Date().toISOString();
    const collectionIdRemap = new Map<string, string>();

    // 1. Collections first (so preferences.homeLayout can remap collection:<id>)
    const existingCols = deps.db
      .select()
      .from(collections)
      .where(eq(collections.userId, userId))
      .all();
    const visibleCols = deps.db
      .select({ id: collections.id })
      .from(collections)
      .where(or(eq(collections.userId, userId), eq(collections.isShared, true)))
      .all();
    const existingColById = new Map(existingCols.map((c) => [c.id, c]));
    const existingColByName = new Map(existingCols.map((c) => [c.name.trim().toLowerCase(), c]));
    const validTargetCollectionIds = new Set(visibleCols.map((c) => c.id));

    if (categorySet.has('collections') && snapshot.collections) {
      const existingColIds = existingCols.map((c) => c.id);
      const existingColBooks =
        existingColIds.length > 0
          ? deps.db
              .select()
              .from(collectionBooks)
              .where(inArray(collectionBooks.collectionId, existingColIds))
              .all()
          : [];
      const existingBookSetByCol = new Map<string, Set<string>>();
      const maxSortOrderByCol = new Map<string, number>();
      for (const cb of existingColBooks) {
        let set = existingBookSetByCol.get(cb.collectionId);
        if (!set) {
          set = new Set<string>();
          existingBookSetByCol.set(cb.collectionId, set);
        }
        set.add(cb.bookId);
        const curMax = maxSortOrderByCol.get(cb.collectionId) ?? -1;
        if (cb.sortOrder > curMax) maxSortOrderByCol.set(cb.collectionId, cb.sortOrder);
      }

      for (const srcCol of snapshot.collections) {
        const normName = srcCol.name.trim().toLowerCase();
        if (!normName) {
          stats.collections.skipped++;
          continue;
        }
        const existing =
          (srcCol.id ? existingColById.get(srcCol.id) : undefined) ??
          existingColByName.get(normName);

        const isSmartSrc = Boolean(srcCol.isSmart && srcCol.smartRules);
        const smartRulesJsonSrc = isSmartSrc ? JSON.stringify(srcCol.smartRules) : null;

        const matchedBooksForCol: Array<{ bookId: string; sortOrder: number; addedAt: string }> =
          [];
        const seenMatchedIds = new Set<string>();
        if (!isSmartSrc) {
          for (const cb of srcCol.books) {
            const matchedBook = bookMap.get(cb.bookKey);
            if (!matchedBook) {
              stats.collections.unmatched++;
              continue;
            }
            if (seenMatchedIds.has(matchedBook.bookId)) continue;
            seenMatchedIds.add(matchedBook.bookId);
            matchedBooksForCol.push({
              bookId: matchedBook.bookId,
              sortOrder: cb.sortOrder,
              addedAt: cb.addedAt,
            });
          }
        }

        if (!existing) {
          const canReuseSrcId =
            Boolean(srcCol.id) &&
            !validTargetCollectionIds.has(srcCol.id!) &&
            !deps.db
              .select({ id: collections.id })
              .from(collections)
              .where(eq(collections.id, srcCol.id!))
              .get();
          const newId = canReuseSrcId ? srcCol.id! : generateId();
          if (srcCol.id) collectionIdRemap.set(srcCol.id, newId);
          validTargetCollectionIds.add(newId);
          stats.collections.created++;
          pushChange({
            category: 'collections',
            action: 'created',
            label: srcCol.name.trim(),
            detail: isSmartSrc
              ? 'Smart collection'
              : `${matchedBooksForCol.length} book${matchedBooksForCol.length === 1 ? '' : 's'}`,
          });

          if (!dryRun) {
            const createdRow = {
              id: newId,
              userId,
              name: srcCol.name.trim(),
              description: srcCol.description ?? null,
              isShared: isAdmin ? Boolean(srcCol.isShared) : false,
              isSmart: isSmartSrc,
              smartRulesJson: smartRulesJsonSrc,
              createdAt: srcCol.createdAt,
              updatedAt: srcCol.updatedAt,
            };
            deps.db.insert(collections).values(createdRow).run();
            existingColByName.set(createdRow.name.toLowerCase(), createdRow);
            existingColById.set(createdRow.id, createdRow);
            if (!isSmartSrc) {
              for (const mb of matchedBooksForCol) {
                deps.db
                  .insert(collectionBooks)
                  .values({
                    collectionId: newId,
                    bookId: mb.bookId,
                    sortOrder: mb.sortOrder,
                    addedAt: mb.addedAt,
                  })
                  .onConflictDoNothing()
                  .run();
              }
            }
          }
        } else {
          if (srcCol.id) collectionIdRemap.set(srcCol.id, existing.id);
          const existingSet = existingBookSetByCol.get(existing.id) ?? new Set<string>();

          if (mode === 'overwrite') {
            stats.collections.updated++;
            pushChange({
              category: 'collections',
              action: 'updated',
              label: srcCol.name.trim(),
              detail: isSmartSrc
                ? 'Replaced smart collection'
                : `Replaced (${matchedBooksForCol.length} book${matchedBooksForCol.length === 1 ? '' : 's'})`,
            });
            if (!dryRun) {
              deps.db
                .update(collections)
                .set({
                  name: srcCol.name.trim(),
                  description: srcCol.description ?? null,
                  isShared: isAdmin ? Boolean(srcCol.isShared) : false,
                  isSmart: isSmartSrc,
                  smartRulesJson: smartRulesJsonSrc,
                  updatedAt: nowIso,
                })
                .where(eq(collections.id, existing.id))
                .run();
              deps.db
                .delete(collectionBooks)
                .where(eq(collectionBooks.collectionId, existing.id))
                .run();
              if (!isSmartSrc) {
                for (const mb of matchedBooksForCol) {
                  deps.db
                    .insert(collectionBooks)
                    .values({
                      collectionId: existing.id,
                      bookId: mb.bookId,
                      sortOrder: mb.sortOrder,
                      addedAt: mb.addedAt,
                    })
                    .onConflictDoNothing()
                    .run();
                }
              }
            }
          } else {
            // Merge: update collection metadata & sort order if newer, and add missing matched books
            const toAdd = isSmartSrc
              ? []
              : matchedBooksForCol.filter((mb) => !existingSet.has(mb.bookId));
            const nextName = srcCol.name.trim();
            const nextDesc = srcCol.description ?? null;
            const nextShared = isAdmin ? Boolean(srcCol.isShared) : Boolean(existing.isShared);
            const srcColMs = parseIsoMs(srcCol.updatedAt);
            const dstColMs = parseIsoMs(existing.updatedAt);
            const metaDiffers =
              existing.name !== nextName ||
              (existing.description ?? null) !== nextDesc ||
              Boolean(existing.isShared) !== nextShared ||
              Boolean(existing.isSmart) !== isSmartSrc ||
              (existing.smartRulesJson ?? null) !== smartRulesJsonSrc;
            const shouldUpdateMeta = metaDiffers && srcColMs > dstColMs;

            // Detect book reorder when source collection is newer
            const existingOrderRows =
              !isSmartSrc && srcColMs > dstColMs
                ? deps.db
                    .select({
                      bookId: collectionBooks.bookId,
                      sortOrder: collectionBooks.sortOrder,
                    })
                    .from(collectionBooks)
                    .where(eq(collectionBooks.collectionId, existing.id))
                    .all()
                : [];
            const existingOrderByBook = new Map(
              existingOrderRows.map((r) => [r.bookId, r.sortOrder])
            );
            const reorderUpdates =
              !isSmartSrc && srcColMs > dstColMs
                ? matchedBooksForCol.filter((mb) => {
                    const curOrder = existingOrderByBook.get(mb.bookId);
                    return curOrder !== undefined && curOrder !== mb.sortOrder;
                  })
                : [];

            if (toAdd.length > 0 || shouldUpdateMeta || reorderUpdates.length > 0) {
              stats.collections.updated++;
              pushChange({
                category: 'collections',
                action: 'updated',
                label: nextName,
                detail:
                  toAdd.length > 0
                    ? `+${toAdd.length} book${toAdd.length === 1 ? '' : 's'}`
                    : reorderUpdates.length > 0
                      ? 'Reordered collection books'
                      : isSmartSrc
                        ? 'Updated smart collection rules'
                        : 'Updated collection details',
              });
              if (!dryRun) {
                if (shouldUpdateMeta) {
                  deps.db
                    .update(collections)
                    .set({
                      name: nextName,
                      description: nextDesc,
                      isShared: nextShared,
                      isSmart: isSmartSrc,
                      smartRulesJson: smartRulesJsonSrc,
                      updatedAt: srcCol.updatedAt,
                    })
                    .where(eq(collections.id, existing.id))
                    .run();
                  if (isSmartSrc) {
                    deps.db
                      .delete(collectionBooks)
                      .where(eq(collectionBooks.collectionId, existing.id))
                      .run();
                  }
                } else if (reorderUpdates.length > 0) {
                  deps.db
                    .update(collections)
                    .set({ updatedAt: srcCol.updatedAt })
                    .where(eq(collections.id, existing.id))
                    .run();
                }
                for (const ru of reorderUpdates) {
                  deps.db
                    .update(collectionBooks)
                    .set({ sortOrder: ru.sortOrder })
                    .where(
                      and(
                        eq(collectionBooks.collectionId, existing.id),
                        eq(collectionBooks.bookId, ru.bookId)
                      )
                    )
                    .run();
                }
                let nextOrder = (maxSortOrderByCol.get(existing.id) ?? -1) + 1;
                for (const mb of toAdd) {
                  deps.db
                    .insert(collectionBooks)
                    .values({
                      collectionId: existing.id,
                      bookId: mb.bookId,
                      sortOrder: nextOrder++,
                      addedAt: mb.addedAt,
                    })
                    .onConflictDoNothing()
                    .run();
                  existingSet.add(mb.bookId);
                }
                maxSortOrderByCol.set(existing.id, nextOrder - 1);
              }
            } else {
              stats.collections.skipped++;
            }
          }
        }
      }
    }

    // 2. Preferences
    if (categorySet.has('preferences') && snapshot.preferences) {
      const existingPref = deps.db
        .select()
        .from(userPreferences)
        .where(eq(userPreferences.userId, userId))
        .get();
      const srcUpdatedMs = parseIsoMs(snapshot.preferences.updatedAt);
      const dstUpdatedMs = parseIsoMs(existingPref?.updatedAt);
      const shouldApply =
        !existingPref || mode === 'overwrite' || (srcUpdatedMs > 0 && srcUpdatedMs > dstUpdatedMs);

      if (shouldApply) {
        const { updatedAt: _ignoredUpdatedAt, ...prefPatchRaw } = snapshot.preferences;
        // Forward-compatible theme/preset strings are safely normalized by buildPreferencesRow
        const prefPatch: UpdatePreferencesBody = { ...(prefPatchRaw as UpdatePreferencesBody) };

        // Remap collection:<id> entries in homeLayout
        if (Array.isArray(prefPatch.homeLayout)) {
          const remapped = [];
          const seen = new Set<string>();
          for (const item of prefPatch.homeLayout) {
            let nextId = item.id;
            if (nextId.startsWith('collection:')) {
              const oldColId = nextId.slice('collection:'.length);
              const mappedColId = collectionIdRemap.get(oldColId);
              if (mappedColId) {
                nextId = `collection:${mappedColId}`;
              } else if (!validTargetCollectionIds.has(oldColId)) {
                continue; // Drop dangling collection reference
              }
            }
            if (seen.has(nextId)) continue;
            seen.add(nextId);
            remapped.push({
              id: nextId,
              visible: item.visible,
              ...(HOME_ALL_LIBRARIES_SECTION_IDS.has(nextId) && item.allLibraries === true
                ? { allLibraries: true }
                : {}),
            });
          }
          prefPatch.homeLayout = remapped.length > 0 ? remapped : null;
        }

        const nextUpdatedAt =
          snapshot.preferences.updatedAt && mode === 'merge'
            ? snapshot.preferences.updatedAt
            : nowIso;
        const nextRow = buildPreferencesRow(
          userId,
          mode === 'overwrite' ? undefined : existingPref,
          prefPatch,
          nextUpdatedAt
        );

        if (existingPref) {
          stats.preferences.updated++;
          const changedKeys = diffPreferenceKeys(
            existingPref as unknown as Record<string, unknown>,
            nextRow as unknown as Record<string, unknown>
          );
          pushChange({
            category: 'preferences',
            action: 'updated',
            label: 'Settings & Themes',
            detail:
              changedKeys.length > 0
                ? changedKeys.slice(0, 5).join(', ') +
                  (changedKeys.length > 5 ? ` (+${changedKeys.length - 5} more)` : '')
                : 'Updated settings',
          });
          if (!dryRun) {
            deps.db
              .update(userPreferences)
              .set({
                useChapterTrack: nextRow.useChapterTrack,
                showChapterSkipButtons: nextRow.showChapterSkipButtons,
                rewindSec: nextRow.rewindSec,
                forwardSec: nextRow.forwardSec,
                longRewindSec: nextRow.longRewindSec,
                longForwardSec: nextRow.longForwardSec,
                smartRewindEnabled: nextRow.smartRewindEnabled,
                smartRewindMaxSec: nextRow.smartRewindMaxSec,
                autoPlayNextInSeries: nextRow.autoPlayNextInSeries,
                autoPlayNextIncludeDecimals: nextRow.autoPlayNextIncludeDecimals,
                shakeToResetSleepTimer: nextRow.shakeToResetSleepTimer,
                shakeToResetIntensity: nextRow.shakeToResetIntensity,
                shakeToResetWindowSec: nextRow.shakeToResetWindowSec,
                sleepTimerResetToneEnabled: nextRow.sleepTimerResetToneEnabled,
                sleepTimerResetTonePreset: nextRow.sleepTimerResetTonePreset,
                sleepTimerResetToneLoudness: nextRow.sleepTimerResetToneLoudness,
                sleepTimerResetToneDuckPercent: nextRow.sleepTimerResetToneDuckPercent,
                sleepTimerWarningToneEnabled: nextRow.sleepTimerWarningToneEnabled,
                sleepTimerWarningLeadSec: nextRow.sleepTimerWarningLeadSec,
                sleepTimerWarningTonePreset: nextRow.sleepTimerWarningTonePreset,
                sleepTimerWarningToneLoudness: nextRow.sleepTimerWarningToneLoudness,
                sleepTimerWarningToneDuckPercent: nextRow.sleepTimerWarningToneDuckPercent,
                sleepTimerFadeOutEnabled: nextRow.sleepTimerFadeOutEnabled,
                sleepTimerFadeOutSec: nextRow.sleepTimerFadeOutSec,
                headsetRewindToneEnabled: nextRow.headsetRewindToneEnabled,
                headsetRewindTonePreset: nextRow.headsetRewindTonePreset,
                headsetRewindToneLoudness: nextRow.headsetRewindToneLoudness,
                headsetRewindToneDuckPercent: nextRow.headsetRewindToneDuckPercent,
                pageTransitionMs: nextRow.pageTransitionMs,
                theme: nextRow.theme,
                customThemes: nextRow.customThemes,
                favoriteThemes: nextRow.favoriteThemes,
                themeStyle: nextRow.themeStyle,
                androidTheme: nextRow.androidTheme,
                androidThemeStyle: nextRow.androidThemeStyle,
                eqPreset: nextRow.eqPreset,
                eqBands: nextRow.eqBands,
                defaultPlaybackRate: nextRow.defaultPlaybackRate,
                defaultVolumeBoostDb: nextRow.defaultVolumeBoostDb,
                autoNormalizeEnabled: nextRow.autoNormalizeEnabled,
                drcEnabled: nextRow.drcEnabled,
                customSearchLinks: nextRow.customSearchLinks,
                searchLinksLayout: nextRow.searchLinksLayout,
                searchAllLibraries: nextRow.searchAllLibraries,
                narratorDiscoveryIncludeHardcover: nextRow.narratorDiscoveryIncludeHardcover,
                dailyGoalMinutes: nextRow.dailyGoalMinutes,
                annualBooksGoal: nextRow.annualBooksGoal,
                homeLayout: nextRow.homeLayout,
                uiLocale: nextRow.uiLocale,
                readerSettings: nextRow.readerSettings,
                updatedAt: nextRow.updatedAt,
              })
              .where(eq(userPreferences.userId, userId))
              .run();
            updatedPreferencesPayload = serializePreferences(nextRow);
          }
        } else {
          stats.preferences.created++;
          pushChange({
            category: 'preferences',
            action: 'created',
            label: 'Settings & Themes',
            detail: `Theme: ${nextRow.theme}`,
          });
          if (!dryRun) {
            deps.db.insert(userPreferences).values(nextRow).run();
            updatedPreferencesPayload = serializePreferences(nextRow);
          }
        }
      } else {
        stats.preferences.skipped++;
      }
    }

    // 3. Book Progress
    if (categorySet.has('progress') && snapshot.progress) {
      const existingProgressRows = deps.db
        .select()
        .from(progress)
        .where(eq(progress.userId, userId))
        .all();
      const existingByBookId = new Map(existingProgressRows.map((r) => [r.bookId, r]));

      const matchedProgressBookIds = Array.from(
        new Set(
          snapshot.progress
            .map((e) => bookMap.get(e.bookKey)?.bookId)
            .filter((id): id is string => Boolean(id))
        )
      );
      const matchedProgressBookIdSet = new Set(matchedProgressBookIds);

      const tracksByProgressBook = new Map<string, typeof targetTracks>();
      for (const t of targetTracks) {
        if (!matchedProgressBookIdSet.has(t.bookId)) continue;
        const list = tracksByProgressBook.get(t.bookId);
        if (list) list.push(t);
        else tracksByProgressBook.set(t.bookId, [t]);
      }

      const trackStartOffsetById = new Map<string, number>();
      const trackMetaById = new Map<
        string,
        { trackIndex: number; title: string | null; trackCount: number }
      >();
      for (const bookTracks of tracksByProgressBook.values()) {
        // Group tracks by versionId so multi-version books do not sum durations across versions
        const byVersion = new Map<string, typeof bookTracks>();
        for (const t of bookTracks) {
          const vKey = t.versionId ?? '__default__';
          const list = byVersion.get(vKey);
          if (list) list.push(t);
          else byVersion.set(vKey, [t]);
        }
        for (const verTracks of byVersion.values()) {
          verTracks.sort((a, b) => a.trackIndex - b.trackIndex);
          let offsetSec = 0;
          for (const t of verTracks) {
            trackStartOffsetById.set(t.id, offsetSec);
            trackMetaById.set(t.id, {
              trackIndex: t.trackIndex,
              title: t.title,
              trackCount: verTracks.length,
            });
            offsetSec += Math.max(0, t.durationSec);
          }
        }
      }

      const chaptersByTrackId = new Map<
        string,
        Array<{ chapterIndex: number; title: string; startSec: number; endSec: number }>
      >();
      if (matchedProgressBookIds.length > 0) {
        const chapterRows = queryInChunks(matchedProgressBookIds, (chunk) =>
          deps.db
            .select({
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
        for (const ch of chapterRows) {
          const list = chaptersByTrackId.get(ch.trackId);
          if (list) list.push(ch);
          else chaptersByTrackId.set(ch.trackId, [ch]);
        }
      }

      const describeProgressPos = (
        trackId: string | null | undefined,
        positionSec: number
      ): { overallPos: string; label: string | null } => {
        const offsetSec = trackId ? (trackStartOffsetById.get(trackId) ?? 0) : 0;
        const overallPos = formatPosBrief(offsetSec + positionSec);
        if (!trackId) return { overallPos, label: null };

        const trackChapters = chaptersByTrackId.get(trackId);
        const firstChapter = trackChapters?.[0];
        if (trackChapters && firstChapter) {
          let active = firstChapter;
          for (const ch of trackChapters) {
            if (ch.startSec <= positionSec) {
              active = ch;
            } else {
              break;
            }
          }
          const chTitle = active.title.trim();
          return {
            overallPos,
            label: chTitle || `Ch. ${active.chapterIndex + 1}`,
          };
        }

        const meta = trackMetaById.get(trackId);
        if (meta && meta.trackCount > 1) {
          const trackTitle = meta.title?.trim();
          const label =
            trackTitle && trackTitle.length <= 40 ? trackTitle : `Track ${meta.trackIndex + 1}`;
          return { overallPos, label };
        }

        return { overallPos, label: null };
      };

      const formatSinglePos = (pos: { overallPos: string; label: string | null }): string =>
        pos.label ? `${pos.overallPos} (${pos.label})` : pos.overallPos;

      const formatPosTransition = (
        prev: { overallPos: string; label: string | null },
        next: { overallPos: string; label: string | null }
      ): string => {
        if (prev.label && next.label && prev.label === next.label) {
          return `${prev.overallPos} → ${next.overallPos} (${next.label})`;
        }
        return `${formatSinglePos(prev)} → ${formatSinglePos(next)}`;
      };

      const targetVersionsByBookId = new Map<string, Array<typeof bookVersions.$inferSelect>>();
      if (matchedProgressBookIds.length > 0) {
        const verRows = queryInChunks(matchedProgressBookIds, (chunk) =>
          deps.db
            .select()
            .from(bookVersions)
            .where(and(inArray(bookVersions.bookId, chunk), isNull(bookVersions.trashedAt)))
            .all()
        );
        for (const v of verRows) {
          const list = targetVersionsByBookId.get(v.bookId);
          if (list) list.push(v);
          else targetVersionsByBookId.set(v.bookId, [v]);
        }
      }

      const resolvePreferredVersionId = (
        bookId: string,
        pref: PortablePreferredVersion | null | undefined
      ): string | null => {
        if (!pref) return null;
        const candidates = targetVersionsByBookId.get(bookId) ?? [];
        if (candidates.length === 0) return null;
        const exact = candidates.find(
          (v) =>
            v.format === pref.format &&
            (v.codec ?? null) === (pref.codec ?? null) &&
            (v.bitrate ?? null) === (pref.bitrate ?? null) &&
            Boolean(v.mono) === Boolean(pref.mono)
        );
        if (exact) return exact.id;
        const byLabel = candidates.find(
          (v) => v.label.trim().toLowerCase() === pref.label.trim().toLowerCase()
        );
        if (byLabel) return byLabel.id;
        if (pref.isPrimary) {
          return candidates.find((v) => Boolean(v.isPrimary))?.id ?? null;
        }
        return null;
      };

      for (const entry of snapshot.progress) {
        const matched = bookMap.get(entry.bookKey);
        if (!matched) {
          stats.progress.unmatched++;
          continue;
        }
        const rawTargetTrackId = resolveTrackId(entry.bookKey, entry.trackKey);
        const targetPreferredVersionId = resolvePreferredVersionId(
          matched.bookId,
          entry.preferredVersion
        );
        const existing = existingByBookId.get(matched.bookId);
        const isUnstartedReset =
          !entry.isFinished &&
          entry.trackKey === null &&
          entry.positionSec <= 0 &&
          (entry.overallPositionSec === undefined ||
            entry.overallPositionSec === null ||
            entry.overallPositionSec <= 0);
        const resolvedPos = isUnstartedReset
          ? { trackId: null, positionSec: 0 }
          : resolveCrossEditionPosition(
              matched.bookId,
              targetPreferredVersionId ?? existing?.preferredVersionId ?? null,
              rawTargetTrackId,
              entry.positionSec,
              entry.overallPositionSec
            );
        const targetTrackId = resolvedPos.trackId;
        const targetPositionSec = resolvedPos.positionSec;

        const bookLabel =
          targetBookTitleById.get(matched.bookId) ?? snapshot.books[entry.bookKey]?.title ?? 'Book';

        if (!existing) {
          stats.progress.created++;
          const nextPos = describeProgressPos(targetTrackId, targetPositionSec);
          pushChange({
            category: 'progress',
            action: 'created',
            label: bookLabel,
            bookId: matched.bookId,
            detail: entry.isFinished ? 'Finished' : `At ${formatSinglePos(nextPos)}`,
          });
          if (!dryRun) {
            const newRow = {
              userId,
              bookId: matched.bookId,
              trackId: targetTrackId,
              preferredVersionId: targetPreferredVersionId,
              positionSec: targetPositionSec,
              isFinished: entry.isFinished,
              finishedAt: entry.finishedAt ?? null,
              creditDuration: entry.creditDuration,
              playbackRate: entry.playbackRate ?? null,
              volumeBoostDb: entry.volumeBoostDb ?? null,
              autoNormalizeEnabled: entry.autoNormalizeEnabled ?? null,
              drcEnabled: entry.drcEnabled ?? null,
              eqPreset: entry.eqPreset ?? null,
              eqBands: entry.eqBands ?? null,
              clientUpdatedAt: entry.clientUpdatedAt,
              serverUpdatedAt: entry.serverUpdatedAt,
            };
            deps.db.insert(progress).values(newRow).run();
            existingByBookId.set(matched.bookId, newRow);
          }
        } else {
          const srcTs = Math.max(
            parseIsoMs(entry.clientUpdatedAt),
            parseIsoMs(entry.serverUpdatedAt)
          );
          const dstTs = Math.max(
            parseIsoMs(existing.clientUpdatedAt),
            parseIsoMs(existing.serverUpdatedAt)
          );
          const shouldUpdate =
            mode === 'overwrite' ||
            srcTs > dstTs ||
            (srcTs === dstTs && entry.isFinished && !existing.isFinished);

          if (shouldUpdate) {
            stats.progress.updated++;
            const prevPos = describeProgressPos(existing.trackId, existing.positionSec);
            const nextPos = describeProgressPos(targetTrackId, targetPositionSec);
            const detailParts: string[] = [];
            if (
              existing.trackId !== targetTrackId ||
              Math.round(existing.positionSec) !== Math.round(targetPositionSec)
            ) {
              detailParts.push(formatPosTransition(prevPos, nextPos));
            }
            if (entry.isFinished && !existing.isFinished) {
              detailParts.push('Marked finished');
            } else if (!entry.isFinished && existing.isFinished) {
              detailParts.push('Marked in progress');
            }
            pushChange({
              category: 'progress',
              action: 'updated',
              label: bookLabel,
              bookId: matched.bookId,
              detail:
                detailParts.length > 0 ? detailParts.join(' · ') : `At ${formatSinglePos(nextPos)}`,
            });
            const updatedProgressRow = {
              ...existing,
              trackId: targetTrackId,
              // Preserve target's chosen preferredVersionId when source sent null (e.g. single-version peer)
              // or referenced a version not present on target.
              preferredVersionId:
                entry.preferredVersion && targetPreferredVersionId
                  ? targetPreferredVersionId
                  : existing.preferredVersionId,
              positionSec: targetPositionSec,
              isFinished: entry.isFinished,
              finishedAt: entry.finishedAt ?? null,
              creditDuration: entry.creditDuration,
              playbackRate: entry.playbackRate ?? null,
              volumeBoostDb: entry.volumeBoostDb ?? null,
              autoNormalizeEnabled: entry.autoNormalizeEnabled ?? null,
              drcEnabled: entry.drcEnabled ?? null,
              eqPreset: entry.eqPreset ?? null,
              eqBands: entry.eqBands ?? null,
              clientUpdatedAt: entry.clientUpdatedAt,
              serverUpdatedAt: entry.serverUpdatedAt,
            };
            if (!dryRun) {
              deps.db
                .update(progress)
                .set({
                  trackId: updatedProgressRow.trackId,
                  preferredVersionId: updatedProgressRow.preferredVersionId,
                  positionSec: updatedProgressRow.positionSec,
                  isFinished: updatedProgressRow.isFinished,
                  finishedAt: updatedProgressRow.finishedAt,
                  creditDuration: updatedProgressRow.creditDuration,
                  playbackRate: updatedProgressRow.playbackRate,
                  volumeBoostDb: updatedProgressRow.volumeBoostDb,
                  autoNormalizeEnabled: updatedProgressRow.autoNormalizeEnabled,
                  drcEnabled: updatedProgressRow.drcEnabled,
                  eqPreset: updatedProgressRow.eqPreset,
                  eqBands: updatedProgressRow.eqBands,
                  clientUpdatedAt: updatedProgressRow.clientUpdatedAt,
                  serverUpdatedAt: updatedProgressRow.serverUpdatedAt,
                })
                .where(and(eq(progress.userId, userId), eq(progress.bookId, matched.bookId)))
                .run();
            }
            existingByBookId.set(matched.bookId, updatedProgressRow);
          } else {
            stats.progress.skipped++;
          }
        }
      }
    }

    // 4. Listening Sessions
    if (categorySet.has('listeningSessions') && snapshot.listeningSessions) {
      const existingSessions = deps.db
        .select()
        .from(listeningSessions)
        .where(eq(listeningSessions.userId, userId))
        .all();
      const existingById = new Map(existingSessions.map((s) => [s.id, s]));
      // Track primary-key IDs across ALL users so importing a shared snapshot into a second
      // account generates a fresh UUID instead of silently dropping rows via onConflictDoNothing.
      const globalSessionIds = new Set(
        deps.db
          .select({ id: listeningSessions.id })
          .from(listeningSessions)
          .all()
          .map((s) => s.id)
      );
      const sessionDedupeKey = (s: {
        startedAt: string;
        endedAt: string;
        timeListeningSec: number;
        bookTitle: string;
      }) =>
        `${s.startedAt}|${s.endedAt}|${Math.round(s.timeListeningSec)}|${s.bookTitle.trim().toLowerCase()}`;
      const existingByKey = new Map(existingSessions.map((s) => [sessionDedupeKey(s), s]));
      const sessionAggByBook = new Map<
        string,
        { label: string; bookId?: string; count: number; sec: number }
      >();

      for (const entry of snapshot.listeningSessions) {
        const matched = entry.bookKey ? bookMap.get(entry.bookKey) : undefined;
        const key = sessionDedupeKey(entry);
        const existingMatch =
          (entry.id ? existingById.get(entry.id) : undefined) ?? existingByKey.get(key);

        if (existingMatch) {
          const srcUpdatedMs = parseIsoMs(entry.updatedAt);
          const dstUpdatedMs = parseIsoMs(existingMatch.updatedAt);
          const isExtended =
            entry.timeListeningSec > existingMatch.timeListeningSec ||
            (srcUpdatedMs > 0 && srcUpdatedMs > dstUpdatedMs);
          if (mode === 'overwrite' || isExtended) {
            stats.listeningSessions.updated++;
            if (!dryRun) {
              deps.db
                .update(listeningSessions)
                .set({
                  bookId: matched?.bookId ?? existingMatch.bookId,
                  libraryId: matched?.libraryId ?? existingMatch.libraryId,
                  bookTitle: entry.bookTitle,
                  bookAuthor: entry.bookAuthor ?? null,
                  startedAt: entry.startedAt,
                  endedAt: entry.endedAt,
                  timeListeningSec: entry.timeListeningSec,
                  startPositionSec: entry.startPositionSec,
                  endPositionSec: entry.endPositionSec,
                  playbackRate: entry.playbackRate,
                  updatedAt: mode === 'overwrite' ? nowIso : entry.updatedAt,
                })
                .where(eq(listeningSessions.id, existingMatch.id))
                .run();
            }
          } else {
            stats.listeningSessions.skipped++;
          }
          continue;
        }

        // Preserve historical listening sessions even when book is unmatched (bookId = null)
        stats.listeningSessions.created++;
        if (entry.bookKey && !matched) {
          stats.listeningSessions.unmatched++;
        }
        const aggKey = matched?.bookId ?? `title:${entry.bookTitle}`;
        const curAgg = sessionAggByBook.get(aggKey);
        if (curAgg) {
          curAgg.count++;
          curAgg.sec += entry.timeListeningSec;
        } else {
          sessionAggByBook.set(aggKey, {
            label:
              (matched ? targetBookTitleById.get(matched.bookId) : undefined) ?? entry.bookTitle,
            bookId: matched?.bookId,
            count: 1,
            sec: entry.timeListeningSec,
          });
        }
        const newId = entry.id && !globalSessionIds.has(entry.id) ? entry.id : generateId();
        globalSessionIds.add(newId);
        if (!dryRun) {
          const inserted = {
            id: newId,
            userId,
            bookId: matched?.bookId ?? null,
            libraryId: matched?.libraryId ?? null,
            deviceSessionId: null,
            bookTitle: entry.bookTitle,
            bookAuthor: entry.bookAuthor ?? null,
            startedAt: entry.startedAt,
            endedAt: entry.endedAt,
            timeListeningSec: entry.timeListeningSec,
            startPositionSec: entry.startPositionSec,
            endPositionSec: entry.endPositionSec,
            playbackRate: entry.playbackRate,
            createdAt: entry.createdAt,
            updatedAt: entry.updatedAt,
          };
          deps.db.insert(listeningSessions).values(inserted).onConflictDoNothing().run();
          existingByKey.set(key, inserted);
        }
      }

      for (const agg of sessionAggByBook.values()) {
        const mins = Math.max(1, Math.round(agg.sec / 60));
        pushChange({
          category: 'listeningSessions',
          action: 'created',
          label: agg.label,
          bookId: agg.bookId,
          detail: `+${agg.count} session${agg.count === 1 ? '' : 's'} (${mins}m)`,
        });
      }
    }

    // 5. Bookmarks
    if (categorySet.has('bookmarks') && snapshot.bookmarks) {
      const existingBookmarks = deps.db
        .select()
        .from(bookmarks)
        .where(eq(bookmarks.userId, userId))
        .all();
      const existingById = new Map(existingBookmarks.map((b) => [b.id, b]));
      const globalBookmarkIds = new Set(
        deps.db
          .select({ id: bookmarks.id })
          .from(bookmarks)
          .all()
          .map((b) => b.id)
      );
      const bookmarkDedupeKey = (bookId: string, timeSec: number, title: string) =>
        `${bookId}|${Math.round(timeSec * 10)}|${title.trim().toLowerCase()}`;
      const existingByKey = new Map(
        existingBookmarks.map((b) => [bookmarkDedupeKey(b.bookId, b.timeSec, b.title), b])
      );

      const userPreferredVersionByBook = new Map(
        deps.db
          .select({ bookId: progress.bookId, preferredVersionId: progress.preferredVersionId })
          .from(progress)
          .where(eq(progress.userId, userId))
          .all()
          .map((p) => [p.bookId, p.preferredVersionId ?? null])
      );

      for (const entry of snapshot.bookmarks) {
        const matched = bookMap.get(entry.bookKey);
        if (!matched) {
          stats.bookmarks.unmatched++;
          continue;
        }
        const rawTargetTrackId = resolveTrackId(entry.bookKey, entry.trackKey);
        const resolvedBm = resolveCrossEditionPosition(
          matched.bookId,
          userPreferredVersionByBook.get(matched.bookId) ?? null,
          rawTargetTrackId,
          entry.positionSec,
          entry.timeSec
        );
        const targetTrackId = resolvedBm.trackId;
        const targetPositionSec = resolvedBm.positionSec;
        const key = bookmarkDedupeKey(matched.bookId, entry.timeSec, entry.title);
        const existing =
          (entry.id ? existingById.get(entry.id) : undefined) ?? existingByKey.get(key);

        if (existing) {
          const srcBmMs = parseIsoMs(entry.updatedAt);
          const dstBmMs = parseIsoMs(existing.updatedAt);
          const bmDiffers =
            existing.title !== entry.title ||
            existing.trackId !== targetTrackId ||
            Math.round(existing.positionSec * 10) !== Math.round(targetPositionSec * 10) ||
            Math.round(existing.timeSec * 10) !== Math.round(entry.timeSec * 10);
          if (mode === 'overwrite' || (bmDiffers && srcBmMs > dstBmMs)) {
            stats.bookmarks.updated++;
            if (!dryRun) {
              deps.db
                .update(bookmarks)
                .set({
                  trackId: targetTrackId,
                  positionSec: targetPositionSec,
                  timeSec: entry.timeSec,
                  title: entry.title,
                  updatedAt: mode === 'overwrite' ? nowIso : entry.updatedAt,
                })
                .where(eq(bookmarks.id, existing.id))
                .run();
            }
          } else {
            stats.bookmarks.skipped++;
          }
          continue;
        }

        stats.bookmarks.created++;
        pushChange({
          category: 'bookmarks',
          action: 'created',
          label:
            targetBookTitleById.get(matched.bookId) ??
            snapshot.books[entry.bookKey]?.title ??
            'Book',
          bookId: matched.bookId,
          detail: `"${entry.title}" at ${formatPosBrief(entry.timeSec)}`,
        });
        const newId = entry.id && !globalBookmarkIds.has(entry.id) ? entry.id : generateId();
        globalBookmarkIds.add(newId);
        if (!dryRun) {
          const inserted = {
            id: newId,
            userId,
            bookId: matched.bookId,
            trackId: targetTrackId,
            positionSec: targetPositionSec,
            timeSec: entry.timeSec,
            title: entry.title,
            createdAt: entry.createdAt,
            updatedAt: entry.updatedAt,
          };
          deps.db.insert(bookmarks).values(inserted).onConflictDoNothing().run();
          existingById.set(newId, inserted);
          existingByKey.set(key, inserted);
        }
      }
    }

    // 6. Playback Position History
    if (categorySet.has('playbackHistory') && snapshot.playbackHistory) {
      const MAX_HISTORY_ENTRIES_PER_BOOK = 50;
      const userPreferredVersionByBook = new Map(
        deps.db
          .select({ bookId: progress.bookId, preferredVersionId: progress.preferredVersionId })
          .from(progress)
          .where(eq(progress.userId, userId))
          .all()
          .map((p) => [p.bookId, p.preferredVersionId ?? null])
      );

      if (mode === 'overwrite' && !dryRun) {
        const matchedHistoryBookIds = Array.from(
          new Set(
            snapshot.playbackHistory
              .map((e) => bookMap.get(e.bookKey)?.bookId)
              .filter((id): id is string => Boolean(id))
          )
        );
        for (const chunk of chunkArray(matchedHistoryBookIds)) {
          deps.db
            .delete(playbackPositionHistory)
            .where(
              and(
                eq(playbackPositionHistory.userId, userId),
                inArray(playbackPositionHistory.bookId, chunk)
              )
            )
            .run();
        }
      }

      const existingHistory = deps.db
        .select()
        .from(playbackPositionHistory)
        .where(eq(playbackPositionHistory.userId, userId))
        .all();
      const existingIds = new Set(existingHistory.map((h) => h.id));
      const globalHistoryIds = new Set(
        deps.db
          .select({ id: playbackPositionHistory.id })
          .from(playbackPositionHistory)
          .all()
          .map((h) => h.id)
      );
      const historyDedupeKey = (bookId: string, createdAt: string, positionSec: number) =>
        `${bookId}|${createdAt}|${Math.round(positionSec * 10)}`;
      const existingKeys = new Set(
        existingHistory.map((h) => historyDedupeKey(h.bookId, h.createdAt, h.positionSec))
      );
      const touchedHistoryBookIds = new Set<string>();
      const historyAddedCountByBook = new Map<string, number>();

      for (const entry of snapshot.playbackHistory) {
        const matched = bookMap.get(entry.bookKey);
        if (!matched) {
          stats.playbackHistory.unmatched++;
          continue;
        }
        const rawTargetTrackId = resolveTrackId(entry.bookKey, entry.trackKey);
        const resolvedHist = resolveCrossEditionPosition(
          matched.bookId,
          userPreferredVersionByBook.get(matched.bookId) ?? null,
          rawTargetTrackId,
          entry.positionSec,
          entry.overallPositionSec
        );
        // Hash post-remap positionSec so cross-edition syncs deduplicate accurately
        const key = historyDedupeKey(matched.bookId, entry.createdAt, resolvedHist.positionSec);
        if (
          mode === 'merge' &&
          ((entry.id && existingIds.has(entry.id)) || existingKeys.has(key))
        ) {
          stats.playbackHistory.skipped++;
          continue;
        }

        stats.playbackHistory.created++;
        historyAddedCountByBook.set(
          matched.bookId,
          (historyAddedCountByBook.get(matched.bookId) ?? 0) + 1
        );
        const newId = entry.id && !globalHistoryIds.has(entry.id) ? entry.id : generateId();
        globalHistoryIds.add(newId);
        existingKeys.add(key);
        touchedHistoryBookIds.add(matched.bookId);

        if (!dryRun) {
          deps.db
            .insert(playbackPositionHistory)
            .values({
              id: newId,
              userId,
              bookId: matched.bookId,
              trackId: resolvedHist.trackId,
              positionSec: resolvedHist.positionSec,
              chapterTitle: entry.chapterTitle ?? null,
              reason: entry.reason,
              createdAt: entry.createdAt,
            })
            .onConflictDoNothing()
            .run();
        }
      }

      for (const [bId, addedCount] of historyAddedCountByBook.entries()) {
        pushChange({
          category: 'playbackHistory',
          action: 'created',
          label: targetBookTitleById.get(bId) ?? 'Book',
          bookId: bId,
          detail: `+${addedCount} position${addedCount === 1 ? '' : 's'}`,
        });
      }

      if (!dryRun) {
        for (const bId of touchedHistoryBookIds) {
          const allForBook = deps.db
            .select({ id: playbackPositionHistory.id })
            .from(playbackPositionHistory)
            .where(
              and(
                eq(playbackPositionHistory.userId, userId),
                eq(playbackPositionHistory.bookId, bId)
              )
            )
            .orderBy(desc(playbackPositionHistory.createdAt))
            .all();
          if (allForBook.length > MAX_HISTORY_ENTRIES_PER_BOOK) {
            const toPrune = allForBook.slice(MAX_HISTORY_ENTRIES_PER_BOOK).map((r) => r.id);
            for (const chunk of chunkArray(toPrune)) {
              deps.db
                .delete(playbackPositionHistory)
                .where(inArray(playbackPositionHistory.id, chunk))
                .run();
            }
          }
        }
      }
    }

    // 7. Personal Notes
    if (categorySet.has('notes') && snapshot.notes) {
      const existingNote = deps.db
        .select()
        .from(userNotes)
        .where(eq(userNotes.userId, userId))
        .get();
      const srcMs = parseIsoMs(snapshot.notes.updatedAt);
      const dstMs = parseIsoMs(existingNote?.updatedAt);
      if (existingNote && mode === 'merge' && existingNote.content === snapshot.notes.content) {
        stats.notes.skipped++;
      } else {
        const shouldApply = !existingNote || mode === 'overwrite' || (srcMs > 0 && srcMs > dstMs);

        if (shouldApply) {
          if (existingNote) {
            stats.notes.updated++;
            pushChange({
              category: 'notes',
              action: 'updated',
              label: 'Personal Notes',
              detail: `${snapshot.notes.content.length} chars`,
            });
            if (!dryRun) {
              deps.db
                .update(userNotes)
                .set({
                  content: snapshot.notes.content,
                  updatedAt: snapshot.notes.updatedAt,
                })
                .where(eq(userNotes.userId, userId))
                .run();
            }
          } else {
            stats.notes.created++;
            pushChange({
              category: 'notes',
              action: 'created',
              label: 'Personal Notes',
              detail: `${snapshot.notes.content.length} chars`,
            });
            if (!dryRun) {
              deps.db
                .insert(userNotes)
                .values({
                  userId,
                  content: snapshot.notes.content,
                  updatedAt: snapshot.notes.updatedAt,
                })
                .run();
            }
          }
        } else {
          stats.notes.skipped++;
        }
      }
    }

    // 8. Personal Book Ratings & Reviews
    if (categorySet.has('readingProgress') && snapshot.readingProgress) {
      const existingRows = deps.db
        .select()
        .from(readingProgress)
        .where(eq(readingProgress.userId, userId))
        .all();
      const existingByBookId = new Map(existingRows.map((r) => [r.bookId, r]));

      for (const entry of snapshot.readingProgress) {
        const matched = bookMap.get(entry.bookKey);
        if (!matched) {
          stats.readingProgress.unmatched++;
          continue;
        }
        const localBookId = matched.bookId;
        const bookLabel = snapshot.books[entry.bookKey]?.title ?? localBookId;
        const existing = existingByBookId.get(localBookId);
        const srcMs = Math.max(
          parseIsoMs(entry.clientUpdatedAt),
          parseIsoMs(entry.serverUpdatedAt)
        );
        const dstMs = Math.max(
          parseIsoMs(existing?.clientUpdatedAt),
          parseIsoMs(existing?.serverUpdatedAt)
        );

        if (
          existing &&
          mode === 'merge' &&
          existing.cfi === entry.cfi &&
          Math.abs(existing.fraction - entry.fraction) < 0.0001
        ) {
          stats.readingProgress.skipped++;
          continue;
        }

        const shouldApply = !existing || mode === 'overwrite' || (srcMs > 0 && srcMs > dstMs);
        if (!shouldApply) {
          stats.readingProgress.skipped++;
          continue;
        }

        const pctLabel = `${Math.round(entry.fraction * 100)}%`;
        if (existing) {
          stats.readingProgress.updated++;
          pushChange({
            category: 'readingProgress',
            action: 'updated',
            label: bookLabel,
            detail: entry.chapterTitle ? `${entry.chapterTitle} (${pctLabel})` : pctLabel,
            bookId: localBookId,
          });
        } else {
          stats.readingProgress.created++;
          pushChange({
            category: 'readingProgress',
            action: 'created',
            label: bookLabel,
            detail: entry.chapterTitle ? `${entry.chapterTitle} (${pctLabel})` : pctLabel,
            bookId: localBookId,
          });
        }

        if (!dryRun) {
          deps.db
            .insert(readingProgress)
            .values({
              userId,
              bookId: localBookId,
              cfi: entry.cfi ?? null,
              fraction: entry.fraction,
              chapterIndex: entry.chapterIndex ?? null,
              chapterTitle: entry.chapterTitle ?? null,
              chapterFraction: entry.chapterFraction ?? null,
              ebookSha256: entry.ebookSha256 ?? null,
              clientUpdatedAt: entry.clientUpdatedAt,
              serverUpdatedAt: entry.serverUpdatedAt,
            })
            .onConflictDoUpdate({
              target: [readingProgress.userId, readingProgress.bookId],
              set: {
                cfi: entry.cfi ?? null,
                fraction: entry.fraction,
                chapterIndex: entry.chapterIndex ?? null,
                chapterTitle: entry.chapterTitle ?? null,
                chapterFraction: entry.chapterFraction ?? null,
                ebookSha256: entry.ebookSha256 ?? null,
                clientUpdatedAt: entry.clientUpdatedAt,
                serverUpdatedAt: entry.serverUpdatedAt,
              },
            })
            .run();
        }
      }
    }

    if (categorySet.has('userRatings') && snapshot.userRatings) {
      const existingRows = deps.db
        .select()
        .from(userBookRatings)
        .where(eq(userBookRatings.userId, userId))
        .all();
      const existingByBookId = new Map(existingRows.map((r) => [r.bookId, r]));

      for (const entry of snapshot.userRatings) {
        const matched = bookMap.get(entry.bookKey);
        if (!matched) {
          stats.userRatings.unmatched++;
          continue;
        }
        const localBookId = matched.bookId;
        const bookLabel = snapshot.books[entry.bookKey]?.title ?? localBookId;
        const existing = existingByBookId.get(localBookId);
        const srcMs = parseIsoMs(entry.updatedAt);
        const dstMs = parseIsoMs(existing?.updatedAt);

        if (
          existing &&
          mode === 'merge' &&
          existing.rating === entry.rating &&
          existing.review === entry.review
        ) {
          stats.userRatings.skipped++;
          continue;
        }

        const shouldApply = !existing || mode === 'overwrite' || (srcMs > 0 && srcMs > dstMs);
        if (!shouldApply) {
          stats.userRatings.skipped++;
          continue;
        }

        if (existing) {
          stats.userRatings.updated++;
          pushChange({
            category: 'userRatings',
            action: 'updated',
            label: bookLabel,
            detail: entry.rating != null ? `${entry.rating}★` : 'Review',
            bookId: localBookId,
          });
        } else {
          stats.userRatings.created++;
          pushChange({
            category: 'userRatings',
            action: 'created',
            label: bookLabel,
            detail: entry.rating != null ? `${entry.rating}★` : 'Review',
            bookId: localBookId,
          });
        }

        if (!dryRun) {
          deps.db
            .insert(userBookRatings)
            .values({
              userId,
              bookId: localBookId,
              rating: entry.rating,
              review: entry.review,
              createdAt: entry.createdAt,
              updatedAt: entry.updatedAt,
            })
            .onConflictDoUpdate({
              target: [userBookRatings.userId, userBookRatings.bookId],
              set: {
                rating: entry.rating,
                review: entry.review,
                updatedAt: entry.updatedAt,
              },
            })
            .run();
        }
      }
    }
  };

  // Pre-inspect local cover & author portrait files asynchronously BEFORE opening any SQLite write transaction.
  const preinspectedBookCovers =
    isAdmin &&
    categorySet.has('bookCovers') &&
    snapshot.bookCovers &&
    snapshot.bookCovers.length > 0
      ? await (async () => {
          const matchedTargetIds = Array.from(
            new Set(
              snapshot
                .bookCovers!.map((entry) => bookMap.get(entry.bookKey)?.bookId)
                .filter((id): id is string => Boolean(id))
            )
          );
          if (matchedTargetIds.length === 0) return new Map();
          const coverRows: Array<{
            id: string;
            coverPath: string | null;
            coverHash: string | null;
            coverMime: string | null;
          }> = [];
          for (let i = 0; i < matchedTargetIds.length; i += 400) {
            const chunk = matchedTargetIds.slice(i, i + 400);
            coverRows.push(
              ...deps.db
                .select({
                  id: books.id,
                  coverPath: books.coverPath,
                  coverHash: books.coverHash,
                  coverMime: books.coverMime,
                })
                .from(books)
                .where(inArray(books.id, chunk))
                .all()
            );
          }
          return preinspectSyncBookCovers(
            deps.config.coversDir,
            coverRows.filter((r) => Boolean(r.coverPath))
          );
        })()
      : undefined;

  const preinspectedAuthorImages =
    isAdmin &&
    categorySet.has('authorSeriesProfiles') &&
    snapshot.authorSeriesProfiles &&
    snapshot.authorSeriesProfiles.authors.some((a) => Boolean(a.imageHash))
      ? await preinspectSyncAuthorImages(
          deps.config.coversDir,
          deps.db
            .select({
              id: authors.id,
              imagePath: authors.imagePath,
              imageHash: authors.imageHash,
            })
            .from(authors)
            .all()
            .filter((a) => Boolean(a.imagePath))
        )
      : undefined;

  const sidecarSyncTargets = {
    metadataBookIds: new Set<string>(),
    chapterBookIds: new Set<string>(),
    loudnessBookIds: new Set<string>(),
  };

  const executeExtended = () => {
    const extendedNowIso = new Date().toISOString();
    importExtendedCategories({
      deps,
      userId,
      isAdmin,
      mode,
      dryRun,
      nowIso: extendedNowIso,
      categorySet,
      snapshot,
      bookMap,
      targetBookTitleById,
      stats,
      pushChange,
      neededBookCovers,
      neededAuthorImages,
      neededBookEbooks,
      neededBookEbookAlignments,
      preinspectedBookCovers,
      preinspectedAuthorImages,
      expectAssetTransfers: Boolean(options.expectAssetTransfers),
      sidecarSyncTargets,
    });
  };

  if (dryRun) {
    execute();
    executeExtended();
  } else {
    deps.sqlite.transaction(() => {
      execute();
      executeExtended();
    })();

    // Sync on-disk metadata.json sidecars after commit so subsequent scans/rescans never revert
    // synced book metadata, ratings, loudness, or chapters.
    const allSidecarIds = new Set<string>([
      ...sidecarSyncTargets.metadataBookIds,
      ...sidecarSyncTargets.loudnessBookIds,
    ]);
    if (allSidecarIds.size > 0) {
      await syncBookSidecars(deps, Array.from(allSidecarIds), {
        includeLoudness: sidecarSyncTargets.loudnessBookIds.size > 0,
      });
    }
    if (sidecarSyncTargets.chapterBookIds.size > 0 && getWriteSidecarMetadata(deps.db)) {
      const chapIds = Array.from(sidecarSyncTargets.chapterBookIds);
      const chapBooks = queryInChunks(chapIds, (chunk) =>
        deps.db.select().from(books).where(inArray(books.id, chunk)).all()
      );
      for (const cb of chapBooks) {
        if (cb.missingAt !== null || cb.trashedAt !== null) continue;
        const rootDir = getBookRootDir(deps.db, deps.config, cb);
        const sidecarPath = resolveSidecarMetadataPath(rootDir, cb.relativePath);
        if (sidecarPath) {
          const bookChaps = loadBookSidecarChapters(deps.db, cb.id);
          await writeSidecarChaptersAsync(sidecarPath, bookChaps);
        }
      }
    }

    if (updatedPreferencesPayload) {
      deps.events.emitPreferencesUpdated(
        userId,
        options.sessionId ?? '',
        updatedPreferencesPayload
      );
    }
    if (
      stats.bookMetadata.updated > 0 ||
      stats.chapters.created + stats.chapters.updated > 0 ||
      stats.ratings.created + stats.ratings.updated > 0 ||
      stats.loudness.created + stats.loudness.updated > 0 ||
      stats.authorSeriesProfiles.created + stats.authorSeriesProfiles.updated > 0
    ) {
      deps.events.emitLibraryUpdated('book_updated');
    }

    if (!options.skipActivityLog) {
      const durationMs = Date.now() - startedAtMs;
      const totalChanged = Object.values(stats).reduce((sum, s) => sum + s.created + s.updated, 0);
      recordActivity(deps.db, {
        category: 'sync',
        action: 'user_data_import',
        status: totalChanged > 0 ? 'completed' : 'info',
        summary: `Imported user data (${mode}, ${totalChanged} change${totalChanged === 1 ? '' : 's'}, ${bookMatching.matchedBooks}/${bookMatching.totalSourceBooks} books matched)${options.sourceLabel ? ` from ${options.sourceLabel}` : ''}`,
        actorUserId: userId,
        actorUsername: options.actorUsername ?? null,
        details: {
          trigger: 'json_import',
          mode,
          categories,
          sourceLabel: options.sourceLabel ?? null,
          durationMs,
          bookMatching,
          stats,
          changes: changeItems,
          totalChangeItems,
        },
      });
    }
  }

  return {
    dryRun,
    mode,
    categories,
    bookMatching,
    stats,
    changes: changeItems,
    totalChangeItems,
    ...(neededBookCovers.length > 0 ? { neededBookCovers } : {}),
    ...(neededAuthorImages.length > 0 ? { neededAuthorImages } : {}),
    ...(neededBookEbooks.length > 0 ? { neededBookEbooks } : {}),
    ...(neededBookEbookAlignments.length > 0 ? { neededBookEbookAlignments } : {}),
  };
}
