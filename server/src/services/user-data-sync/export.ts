import { and, asc, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import {
  authors,
  bookEbooks,
  bookmarks,
  books,
  bookVersions,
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
} from '../../db/schema';
import { queryInChunks } from '../../lib/sql-chunks';
import { serializePreferences } from '../../lib/preferences-normalizers';
import type { AppDependencies } from '../../types';
import { parseSmartRulesJson } from '../smart-collections';
import { preinspectSyncAuthorImages, preinspectSyncBookCovers } from '../user-data-sync-assets';
import { exportExtendedCategories } from '../user-data-sync-catalog';
import {
  type PortablePreferredVersion,
  type PortableTrackRef,
  USER_DATA_EXPORT_FORMAT,
  USER_DATA_EXPORT_VERSION,
  USER_DATA_SYNC_CATEGORIES,
  type UserDataExportV1,
  type UserDataSyncCategory,
} from '../user-data-sync-schemas';
import { computeTrackStartOffsetsByTrackId, normalizeRelPath } from './book-matching';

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
      .orderBy(asc(readingProgress.bookId), asc(readingProgress.ebookId))
      .all()
      .filter((row) => !trashedBookIds.has(row.bookId));
    const rpEbookIds = Array.from(new Set(rows.map((r) => r.ebookId)));
    const rpEbookMeta = new Map<string, { sha256: string; filename: string; isPrimary: boolean }>();
    if (rpEbookIds.length > 0) {
      for (const eb of queryInChunks(rpEbookIds, (chunk) =>
        deps.db
          .select({
            id: bookEbooks.id,
            sha256: bookEbooks.sha256,
            filename: bookEbooks.filename,
            isPrimary: bookEbooks.isPrimary,
          })
          .from(bookEbooks)
          .where(inArray(bookEbooks.id, chunk))
          .all()
      )) {
        rpEbookMeta.set(eb.id, {
          sha256: eb.sha256,
          filename: eb.filename,
          isPrimary: Boolean(eb.isPrimary),
        });
      }
    }
    exported.readingProgress = rows.map((row) => {
      referencedBookIds.add(row.bookId);
      const meta = rpEbookMeta.get(row.ebookId);
      return {
        bookKey: row.bookId,
        cfi: row.cfi,
        fraction: row.fraction,
        chapterIndex: row.chapterIndex,
        chapterTitle: row.chapterTitle,
        chapterFraction: row.chapterFraction,
        ebookSha256: row.ebookSha256 ?? meta?.sha256 ?? null,
        ebookFilename: meta?.filename ?? null,
        ...(meta ? { ebookIsPrimary: meta.isPrimary } : {}),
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

    const ebookShasByBook = new Map<string, string[]>();
    const primaryEbookShaByBook = new Map<string, string>();
    const exportBookIds = bookRows.map((b) => b.id);
    for (const eb of queryInChunks(exportBookIds, (chunk) =>
      deps.db
        .select({
          bookId: bookEbooks.bookId,
          sha256: bookEbooks.sha256,
          isPrimary: bookEbooks.isPrimary,
        })
        .from(bookEbooks)
        .where(inArray(bookEbooks.bookId, chunk))
        .all()
    )) {
      const list = ebookShasByBook.get(eb.bookId) ?? [];
      if (!list.includes(eb.sha256)) list.push(eb.sha256);
      ebookShasByBook.set(eb.bookId, list);
      if (eb.isPrimary || !primaryEbookShaByBook.has(eb.bookId)) {
        primaryEbookShaByBook.set(eb.bookId, eb.sha256);
      }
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
      const ebookSha256 = primaryEbookShaByBook.get(b.id) ?? null;
      const ebookSha256s = (ebookShasByBook.get(b.id) ?? []).slice().sort();
      exported.books[b.id] = {
        relativePath: normalizeRelPath(b.relativePath),
        asin: b.asin ?? null,
        isbn: b.isbn ?? null,
        title: b.title,
        author: b.author ?? null,
        durationSec: b.durationSec,
        trackFingerprints: Array.from(fpSet).sort(),
        ...(ebookSha256 ? { ebookSha256 } : {}),
        ...(ebookSha256s.length > 0 ? { ebookSha256s } : {}),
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
      for (const eb of exported.bookEbooks ?? []) retainedKeys.add(eb.bookKey);
      for (const al of exported.bookEbookAlignments ?? []) retainedKeys.add(al.bookKey);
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
