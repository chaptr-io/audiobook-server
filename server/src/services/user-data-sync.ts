import { eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import { authors, bookEbooks, books, bookVersions, tracks, users } from '../db/schema';
import { getWriteSidecarMetadata } from '../lib/app-settings';
import {
  canAccessBook,
  loadUserAllowedLibraryIds,
  resolveEffectivePermissions,
} from '../lib/permissions';
import { resolveSidecarMetadataPath, writeSidecarChaptersAsync } from '../lib/sidecar';
import { queryInChunks } from '../lib/sql-chunks';
import type { AppDependencies, AuthContext } from '../types';
import { recordActivity } from './activity-log';
import { mapOverallPositionToVersion, resolveBookVersion } from './book-versions';
import { getBookRootDir } from './libraries';
import { loadBookSidecarChapters, syncBookSidecars } from './sidecar-sync';
import { preinspectSyncAuthorImages, preinspectSyncBookCovers } from './user-data-sync-assets';
import { importExtendedCategories } from './user-data-sync-catalog';
import {
  type CategorySyncStats,
  type NeededAuthorImageTransfer,
  type NeededBookCoverTransfer,
  type NeededBookEbookAlignmentTransfer,
  type NeededBookEbookTransfer,
  USER_DATA_SYNC_CATEGORIES,
  type UserDataExportV1,
  type UserDataImportResult,
  type UserDataSyncCategory,
  type UserDataSyncChangeItem,
  type UserDataSyncMode,
} from './user-data-sync-schemas';
import { matchPortableBooks } from './user-data-sync/book-matching';
import {
  importCollectionsCategory,
  importPreferencesCategory,
} from './user-data-sync/import-collections-and-prefs';
import {
  emptyStats,
  type ImportCoreContext,
  MAX_INLINE_CHANGE_ITEMS,
  type SerializedPreferencesPayload,
} from './user-data-sync/import-core-context';
import {
  importPersonalNotesCategory,
  importReadingProgressAndRatingsCategories,
} from './user-data-sync/import-notes-and-ratings';
import {
  importBookmarksCategory,
  importBookProgressCategory,
  importListeningSessionsCategory,
  importPlaybackHistoryCategory,
} from './user-data-sync/import-playback';

export { matchPortableBooks } from './user-data-sync/book-matching';
export { exportUserData } from './user-data-sync/export';
export {
  LEGACY_USER_DATA_SYNC_CATEGORIES,
  type NeededAuthorImageTransfer,
  type NeededBookCoverTransfer,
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
  const neededBookEbooks: NeededBookEbookTransfer[] = [];
  const neededBookEbookAlignments: NeededBookEbookAlignmentTransfer[] = [];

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

  const targetEbookShasByBook = new Map<string, string[]>();
  for (const eb of deps.db
    .select({ bookId: bookEbooks.bookId, sha256: bookEbooks.sha256 })
    .from(bookEbooks)
    .all()) {
    const list = targetEbookShasByBook.get(eb.bookId);
    if (list) list.push(eb.sha256);
    else targetEbookShasByBook.set(eb.bookId, [eb.sha256]);
  }
  const enrichedTargetBooks = targetBooks.map((b) => {
    const shas = targetEbookShasByBook.get(b.id) ?? [];
    return {
      ...b,
      ebookSha256: shas[0] ?? null,
      ebookSha256s: shas,
    };
  });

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

  let updatedPreferencesPayload: SerializedPreferencesPayload | null = null;

  const execute = () => {
    const coreCtx: ImportCoreContext = {
      deps,
      userId,
      isAdmin,
      mode,
      dryRun,
      nowIso: new Date().toISOString(),
      categorySet,
      snapshot,
      bookMap,
      targetBookTitleById,
      targetTracks,
      resolveTrackId,
      resolveCrossEditionPosition,
      stats,
      pushChange,
      collectionIdRemap: new Map<string, string>(),
      validTargetCollectionIds: new Set<string>(),
    };

    importCollectionsCategory(coreCtx);
    updatedPreferencesPayload = importPreferencesCategory(coreCtx);
    importBookProgressCategory(coreCtx);
    importListeningSessionsCategory(coreCtx);
    importBookmarksCategory(coreCtx);
    importPlaybackHistoryCategory(coreCtx);
    importPersonalNotesCategory(coreCtx);
    importReadingProgressAndRatingsCategories(coreCtx);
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
