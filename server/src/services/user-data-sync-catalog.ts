// NOTE: `scheduled_tasks` and `scheduled_task_runs` are intentionally host-local
// (cron timing, backup targets, and scan schedules are specific to each server instance)
// and are excluded from server-to-server data sync.
import { and, eq, inArray, isNull, or } from 'drizzle-orm';
import {
  appSettings,
  archivedBookBookmarks,
  archivedBookCollections,
  archivedBookProgress,
  archivedReadingProgress,
  archivedUserBookRatings,
  archivedUserHardcoverBooks,
  authors,
  bookAuthors,
  bookEbookAlignments,
  bookEbooks,
  bookNarrators,
  bookSeries,
  books,
  bookVersions,
  chapters,
  collections,
  libraries,
  narrators,
  series,
  ssoProviders,
  trackedBooks,
  tracks,
  unmonitoredMissingBooks,
  userHardcoverBooks,
  userHardcoverSettings,
} from '../db/schema';
import {
  type AudibleAuthorBookItem,
  type AudibleSeriesBookItem,
  countReleasedMissingBooks,
  filterMissingAudibleAuthorBooks,
  filterMissingAudibleSeriesBooks,
} from '../lib/audible/missing-books';
import { validateAudioIdentifyBaseUrlSyntax } from '../lib/audio-identify';
import { mapBookChaptersToTracks } from '../lib/chapters';
import { buildTitleAuthorKey, normalizeAsinKey, normalizeIsbnKey } from '../lib/book-discovery';
import { generateId } from '../lib/crypto';
import { normalizeMatchSourceUrl } from '../lib/match-status';
import { queryInChunks } from '../lib/sql-chunks';
import type { AppDependencies } from '../types';
import {
  cleanupOrphanedEntities,
  loadBookRelationsMap,
  reconcileDeferredBookRelations,
  syncBookRelations,
} from './relations';
import {
  inspectLocalAuthorImage,
  inspectLocalBookCover,
  type SyncAssetFileInfo,
} from './user-data-sync-assets';
import type {
  CategorySyncStats,
  NeededAuthorImageTransfer,
  NeededBookCoverTransfer,
  PortableLibraryConfig,
  UserDataExportV1,
  UserDataSyncCategory,
  UserDataSyncChangeItem,
  UserDataSyncMode,
} from './user-data-sync-schemas';

import {
  AUDIO_IDENTIFY_SETTINGS_KEY,
  INBOX_CONFIG_KEY,
  SAFE_SYNC_APP_SETTING_KEYS,
  selectPrimaryTracksForBook,
  toGlobalBookChapters,
} from './user-data-sync-catalog-export';

function parseIsoMs(iso: string | null | undefined): number {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

function archivedIdentityKey(row: {
  asin: string | null;
  isbn: string | null;
  relativePath: string;
  normalizedTitle: string;
  normalizedAuthor: string | null;
}): string {
  if (row.asin) return `asin:${row.asin.trim().toUpperCase()}`;
  if (row.isbn) return `isbn:${row.isbn.replace(/[^0-9Xx]/g, '').toUpperCase()}`;
  if (row.relativePath) return `path:${row.relativePath.replace(/\\/g, '/').toLowerCase()}`;
  return `ta:${row.normalizedTitle.toLowerCase()}::${(row.normalizedAuthor ?? '').toLowerCase()}`;
}

function normalizeChaptersFingerprint(
  list: ReadonlyArray<{ title: string; startSec: number; endSec: number }>
): string {
  return list
    .map((c) => `${c.title.trim()}|${c.startSec.toFixed(2)}|${c.endSec.toFixed(2)}`)
    .join('\n');
}

export { exportExtendedCategories } from './user-data-sync-catalog-export';

export interface SidecarSyncTargets {
  metadataBookIds: Set<string>;
  chapterBookIds: Set<string>;
  loudnessBookIds: Set<string>;
}

export interface ImportExtendedContext {
  deps: AppDependencies;
  userId: string;
  isAdmin: boolean;
  mode: UserDataSyncMode;
  dryRun: boolean;
  nowIso: string;
  categorySet: ReadonlySet<UserDataSyncCategory>;
  snapshot: UserDataExportV1;
  bookMap: Map<string, { bookId: string; libraryId: string | null; method: string }>;
  targetBookTitleById: Map<string, string>;
  stats: Record<UserDataSyncCategory, CategorySyncStats>;
  pushChange: (item: UserDataSyncChangeItem) => void;
  neededBookCovers: NeededBookCoverTransfer[];
  neededAuthorImages: NeededAuthorImageTransfer[];
  neededBookEbooks?: import('./user-data-sync-schemas').NeededBookEbookTransfer[];
  neededBookEbookAlignments?: import('./user-data-sync-schemas').NeededBookEbookAlignmentTransfer[];
  preinspectedBookCovers?: ReadonlyMap<string, SyncAssetFileInfo | null>;
  preinspectedAuthorImages?: ReadonlyMap<string, SyncAssetFileInfo | null>;
  expectAssetTransfers?: boolean;
  sidecarSyncTargets?: SidecarSyncTargets;
}

export function importExtendedCategories(ctx: ImportExtendedContext): void {
  const {
    deps,
    userId,
    isAdmin,
    mode,
    dryRun,
    nowIso,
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
    expectAssetTransfers = false,
    sidecarSyncTargets,
  } = ctx;

  // 8. Archived User Data (per-user)
  if (categorySet.has('archivedUserData') && snapshot.archivedUserData) {
    const existingProg = deps.db
      .select()
      .from(archivedBookProgress)
      .where(eq(archivedBookProgress.userId, userId))
      .all();
    const progByIdentity = new Map<string, (typeof existingProg)[number]>();
    for (const p of existingProg) {
      const k = archivedIdentityKey(p);
      const prev = progByIdentity.get(k);
      if (!prev || parseIsoMs(p.serverUpdatedAt) > parseIsoMs(prev.serverUpdatedAt)) {
        progByIdentity.set(k, p);
      }
    }

    for (const entry of snapshot.archivedUserData.progress) {
      const k = archivedIdentityKey(entry);
      const existing = progByIdentity.get(k);
      if (!existing) {
        stats.archivedUserData.created++;
        pushChange({
          category: 'archivedUserData',
          action: 'created',
          label: entry.normalizedTitle,
          detail: 'Archived progress',
        });
        if (!dryRun) {
          const inserted = {
            id: generateId(),
            userId,
            asin: entry.asin ?? null,
            isbn: entry.isbn ?? null,
            normalizedTitle: entry.normalizedTitle,
            normalizedAuthor: entry.normalizedAuthor ?? null,
            relativePath: entry.relativePath,
            durationSec: entry.durationSec,
            trackIndex: entry.trackIndex ?? null,
            positionSec: entry.positionSec,
            overallPositionSec: entry.overallPositionSec ?? null,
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
            archivedAt: entry.archivedAt,
          };
          deps.db.insert(archivedBookProgress).values(inserted).run();
          progByIdentity.set(k, inserted);
        }
      } else {
        const srcMs = parseIsoMs(entry.serverUpdatedAt);
        const dstMs = parseIsoMs(existing.serverUpdatedAt);
        if (mode === 'overwrite' || srcMs > dstMs) {
          stats.archivedUserData.updated++;
          pushChange({
            category: 'archivedUserData',
            action: 'updated',
            label: entry.normalizedTitle,
            detail: 'Updated archived progress',
          });
          if (!dryRun) {
            deps.db
              .update(archivedBookProgress)
              .set({
                trackIndex: entry.trackIndex ?? null,
                positionSec: entry.positionSec,
                overallPositionSec: entry.overallPositionSec ?? null,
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
                archivedAt: entry.archivedAt,
              })
              .where(eq(archivedBookProgress.id, existing.id))
              .run();
          }
        } else {
          stats.archivedUserData.skipped++;
        }
      }
    }

    const existingBms = deps.db
      .select()
      .from(archivedBookBookmarks)
      .where(eq(archivedBookBookmarks.userId, userId))
      .all();
    const bmKeys = new Set(
      existingBms.map(
        (b) => `${archivedIdentityKey(b)}|${Math.round(b.timeSec * 10)}|${b.title.toLowerCase()}`
      )
    );

    for (const entry of snapshot.archivedUserData.bookmarks) {
      const k = `${archivedIdentityKey(entry)}|${Math.round(entry.timeSec * 10)}|${entry.title.toLowerCase()}`;
      if (bmKeys.has(k)) {
        stats.archivedUserData.skipped++;
        continue;
      }
      stats.archivedUserData.created++;
      bmKeys.add(k);
      pushChange({
        category: 'archivedUserData',
        action: 'created',
        label: entry.title || entry.normalizedTitle,
        detail: 'Archived bookmark',
      });
      if (!dryRun) {
        deps.db
          .insert(archivedBookBookmarks)
          .values({
            id: generateId(),
            userId,
            asin: entry.asin ?? null,
            isbn: entry.isbn ?? null,
            normalizedTitle: entry.normalizedTitle,
            normalizedAuthor: entry.normalizedAuthor ?? null,
            relativePath: entry.relativePath,
            durationSec: entry.durationSec,
            trackIndex: entry.trackIndex ?? null,
            positionSec: entry.positionSec,
            timeSec: entry.timeSec,
            title: entry.title,
            createdAt: entry.createdAt,
            updatedAt: entry.updatedAt,
            archivedAt: entry.archivedAt,
          })
          .run();
      }
    }

    const srcArchivedRatings = snapshot.archivedUserData.userRatings ?? [];
    if (srcArchivedRatings.length > 0) {
      const existingArchRatings = deps.db
        .select()
        .from(archivedUserBookRatings)
        .where(eq(archivedUserBookRatings.userId, userId))
        .all();
      const existingRatingByKey = new Map(
        existingArchRatings.map((r) => [archivedIdentityKey(r), r])
      );

      for (const entry of srcArchivedRatings) {
        const key = archivedIdentityKey({
          asin: entry.asin ?? null,
          isbn: entry.isbn ?? null,
          relativePath: entry.relativePath,
          normalizedTitle: entry.normalizedTitle,
          normalizedAuthor: entry.normalizedAuthor ?? null,
        });
        const existing = existingRatingByKey.get(key);
        if (!existing) {
          stats.archivedUserData.created++;
          pushChange({
            category: 'archivedUserData',
            action: 'created',
            label: entry.normalizedTitle,
            detail: 'Archived rating',
          });
          if (!dryRun) {
            const inserted = {
              id: generateId(),
              userId,
              asin: entry.asin ?? null,
              isbn: entry.isbn ?? null,
              normalizedTitle: entry.normalizedTitle,
              normalizedAuthor: entry.normalizedAuthor ?? null,
              relativePath: entry.relativePath,
              durationSec: entry.durationSec,
              rating: entry.rating ?? null,
              review: entry.review ?? null,
              createdAt: entry.createdAt,
              updatedAt: entry.updatedAt,
              archivedAt: entry.archivedAt,
            };
            deps.db.insert(archivedUserBookRatings).values(inserted).run();
            existingRatingByKey.set(key, inserted);
          }
        } else if (
          mode === 'overwrite' ||
          parseIsoMs(entry.updatedAt) > parseIsoMs(existing.updatedAt)
        ) {
          stats.archivedUserData.updated++;
          pushChange({
            category: 'archivedUserData',
            action: 'updated',
            label: entry.normalizedTitle,
            detail: 'Updated archived rating',
          });
          if (!dryRun) {
            deps.db
              .update(archivedUserBookRatings)
              .set({
                rating: entry.rating ?? null,
                review: entry.review ?? null,
                updatedAt: entry.updatedAt,
                archivedAt: entry.archivedAt,
              })
              .where(eq(archivedUserBookRatings.id, existing.id))
              .run();
          }
        } else {
          stats.archivedUserData.skipped++;
        }
      }
    }

    const srcArchivedCols = snapshot.archivedUserData.bookCollections ?? [];
    if (srcArchivedCols.length > 0) {
      const targetUserCols = deps.db
        .select({ id: collections.id, name: collections.name, userId: collections.userId })
        .from(collections)
        .where(or(eq(collections.userId, userId), eq(collections.isShared, true)))
        .all();
      const targetColIdByNameLower = new Map<string, string>();
      // Prefer user-owned collections over shared collections when names collide
      for (const c of targetUserCols) {
        const key = c.name.trim().toLowerCase();
        if (!targetColIdByNameLower.has(key) || c.userId === userId) {
          targetColIdByNameLower.set(key, c.id);
        }
      }
      const existingArchCols = deps.db
        .select()
        .from(archivedBookCollections)
        .where(eq(archivedBookCollections.userId, userId))
        .all();
      const archColKeys = new Set(
        existingArchCols.map((c) => `${c.collectionId}|${archivedIdentityKey(c)}`)
      );

      for (const entry of srcArchivedCols) {
        const targetColId = targetColIdByNameLower.get(entry.collectionName.trim().toLowerCase());
        if (!targetColId) {
          stats.archivedUserData.unmatched++;
          continue;
        }
        const k = `${targetColId}|${archivedIdentityKey({
          asin: entry.asin ?? null,
          isbn: entry.isbn ?? null,
          relativePath: entry.relativePath,
          normalizedTitle: entry.normalizedTitle,
          normalizedAuthor: entry.normalizedAuthor ?? null,
        })}`;
        if (archColKeys.has(k)) {
          stats.archivedUserData.skipped++;
          continue;
        }
        stats.archivedUserData.created++;
        archColKeys.add(k);
        pushChange({
          category: 'archivedUserData',
          action: 'created',
          label: entry.normalizedTitle,
          detail: `Archived collection (${entry.collectionName})`,
        });
        if (!dryRun) {
          deps.db
            .insert(archivedBookCollections)
            .values({
              id: generateId(),
              userId,
              collectionId: targetColId,
              asin: entry.asin ?? null,
              isbn: entry.isbn ?? null,
              normalizedTitle: entry.normalizedTitle,
              normalizedAuthor: entry.normalizedAuthor ?? null,
              relativePath: entry.relativePath,
              durationSec: entry.durationSec,
              sortOrder: entry.sortOrder,
              addedAt: entry.addedAt,
              archivedAt: entry.archivedAt,
            })
            .run();
        }
      }
    }

    const srcArchivedHc = snapshot.archivedUserData.hardcoverBooks ?? [];
    if (srcArchivedHc.length > 0) {
      const existingArchHc = deps.db
        .select()
        .from(archivedUserHardcoverBooks)
        .where(eq(archivedUserHardcoverBooks.userId, userId))
        .all();
      const existingHcByKey = new Map(existingArchHc.map((r) => [archivedIdentityKey(r), r]));

      for (const entry of srcArchivedHc) {
        const key = archivedIdentityKey({
          asin: entry.asin ?? null,
          isbn: entry.isbn ?? null,
          relativePath: entry.relativePath,
          normalizedTitle: entry.normalizedTitle,
          normalizedAuthor: entry.normalizedAuthor ?? null,
        });
        const existing = existingHcByKey.get(key);
        if (!existing) {
          stats.archivedUserData.created++;
          pushChange({
            category: 'archivedUserData',
            action: 'created',
            label: entry.normalizedTitle,
            detail: 'Archived Hardcover mapping',
          });
          if (!dryRun) {
            const inserted = {
              id: generateId(),
              userId,
              asin: entry.asin ?? null,
              isbn: entry.isbn ?? null,
              normalizedTitle: entry.normalizedTitle,
              normalizedAuthor: entry.normalizedAuthor ?? null,
              relativePath: entry.relativePath,
              durationSec: entry.durationSec,
              hardcoverBookId: entry.hardcoverBookId,
              hardcoverEditionId: entry.hardcoverEditionId ?? null,
              hardcoverSlug: entry.hardcoverSlug ?? null,
              hardcoverTitle: entry.hardcoverTitle ?? null,
              hardcoverUserBookId: entry.hardcoverUserBookId ?? null,
              hardcoverReadId: entry.hardcoverReadId ?? null,
              matchMethod: entry.matchMethod,
              editionAudioSeconds: entry.editionAudioSeconds ?? null,
              editionPages: entry.editionPages ?? null,
              lastSyncedPositionSec: entry.lastSyncedPositionSec ?? null,
              lastSyncedFinished: entry.lastSyncedFinished,
              lastSyncedRating: entry.lastSyncedRating ?? null,
              lastSyncedReview: entry.lastSyncedReview ?? null,
              lastSyncedAt: entry.lastSyncedAt ?? null,
              createdAt: entry.createdAt,
              updatedAt: entry.updatedAt,
              archivedAt: entry.archivedAt,
            };
            deps.db.insert(archivedUserHardcoverBooks).values(inserted).run();
            existingHcByKey.set(key, inserted);
          }
        } else if (
          mode === 'overwrite' ||
          parseIsoMs(entry.updatedAt) > parseIsoMs(existing.updatedAt)
        ) {
          stats.archivedUserData.updated++;
          pushChange({
            category: 'archivedUserData',
            action: 'updated',
            label: entry.normalizedTitle,
            detail: 'Updated archived Hardcover mapping',
          });
          if (!dryRun) {
            deps.db
              .update(archivedUserHardcoverBooks)
              .set({
                hardcoverBookId: entry.hardcoverBookId,
                hardcoverEditionId: entry.hardcoverEditionId ?? null,
                hardcoverSlug: entry.hardcoverSlug ?? null,
                hardcoverTitle: entry.hardcoverTitle ?? null,
                hardcoverUserBookId: entry.hardcoverUserBookId ?? null,
                hardcoverReadId: entry.hardcoverReadId ?? null,
                matchMethod: entry.matchMethod,
                editionAudioSeconds: entry.editionAudioSeconds ?? null,
                editionPages: entry.editionPages ?? null,
                lastSyncedPositionSec: entry.lastSyncedPositionSec ?? null,
                lastSyncedFinished: entry.lastSyncedFinished,
                lastSyncedRating: entry.lastSyncedRating ?? null,
                lastSyncedReview: entry.lastSyncedReview ?? null,
                lastSyncedAt: entry.lastSyncedAt ?? null,
                updatedAt: entry.updatedAt,
                archivedAt: entry.archivedAt,
              })
              .where(eq(archivedUserHardcoverBooks.id, existing.id))
              .run();
          }
        } else {
          stats.archivedUserData.skipped++;
        }
      }
    }

    const srcArchRp = snapshot.archivedUserData.readingProgress ?? [];
    if (srcArchRp.length > 0) {
      const archivedReadingKey = (entry: {
        ebookSha256?: string | null;
        asin?: string | null;
        isbn?: string | null;
        relativePathNorm?: string | null;
        titleNorm: string;
        authorNorm?: string | null;
      }): string => {
        if (entry.ebookSha256) return `sha256:${entry.ebookSha256.trim().toLowerCase()}`;
        if (entry.asin) return `asin:${entry.asin.trim().toUpperCase()}`;
        if (entry.isbn) return `isbn:${entry.isbn.trim().toUpperCase()}`;
        if (entry.relativePathNorm) return `path:${entry.relativePathNorm.trim().toLowerCase()}`;
        return `ta:${entry.titleNorm.trim().toLowerCase()}::${(entry.authorNorm ?? '').trim().toLowerCase()}`;
      };

      const existingRpRows = deps.db
        .select()
        .from(archivedReadingProgress)
        .where(eq(archivedReadingProgress.userId, userId))
        .all();
      const existingRpByKey = new Map<string, typeof archivedReadingProgress.$inferSelect>();
      for (const row of existingRpRows) {
        const key = archivedReadingKey(row);
        const prev = existingRpByKey.get(key);
        if (!prev || parseIsoMs(row.serverUpdatedAt) > parseIsoMs(prev.serverUpdatedAt)) {
          existingRpByKey.set(key, row);
        }
      }

      for (const entry of srcArchRp) {
        const key = archivedReadingKey(entry);
        const existing = existingRpByKey.get(key);
        if (!existing) {
          stats.archivedUserData.created++;
          pushChange({
            category: 'archivedUserData',
            action: 'created',
            label: entry.titleNorm,
            detail: 'Imported archived reading progress',
          });
          if (!dryRun) {
            const inserted = {
              id: generateId(),
              userId,
              asin: entry.asin ?? null,
              isbn: entry.isbn ?? null,
              ebookSha256: entry.ebookSha256 ?? null,
              titleNorm: entry.titleNorm,
              authorNorm: entry.authorNorm ?? null,
              relativePathNorm: entry.relativePathNorm ?? null,
              cfi: entry.cfi ?? null,
              fraction: entry.fraction,
              chapterIndex: entry.chapterIndex ?? null,
              chapterTitle: entry.chapterTitle ?? null,
              chapterFraction: entry.chapterFraction ?? null,
              clientUpdatedAt: entry.clientUpdatedAt,
              serverUpdatedAt: entry.serverUpdatedAt,
              archivedAt: entry.archivedAt,
            };
            deps.db.insert(archivedReadingProgress).values(inserted).run();
            existingRpByKey.set(key, inserted);
          }
        } else if (
          mode === 'overwrite' ||
          parseIsoMs(entry.serverUpdatedAt) > parseIsoMs(existing.serverUpdatedAt)
        ) {
          stats.archivedUserData.updated++;
          pushChange({
            category: 'archivedUserData',
            action: 'updated',
            label: entry.titleNorm,
            detail: 'Updated archived reading progress',
          });
          if (!dryRun) {
            deps.db
              .update(archivedReadingProgress)
              .set({
                asin: entry.asin ?? null,
                isbn: entry.isbn ?? null,
                ebookSha256: entry.ebookSha256 ?? null,
                titleNorm: entry.titleNorm,
                authorNorm: entry.authorNorm ?? null,
                relativePathNorm: entry.relativePathNorm ?? null,
                cfi: entry.cfi ?? null,
                fraction: entry.fraction,
                chapterIndex: entry.chapterIndex ?? null,
                chapterTitle: entry.chapterTitle ?? null,
                chapterFraction: entry.chapterFraction ?? null,
                clientUpdatedAt: entry.clientUpdatedAt,
                serverUpdatedAt: entry.serverUpdatedAt,
                archivedAt: entry.archivedAt,
              })
              .where(eq(archivedReadingProgress.id, existing.id))
              .run();
          }
        } else {
          stats.archivedUserData.skipped++;
        }
      }
    }
  }

  // 9. Hardcover Mappings & Non-Secret Prefs (per-user)
  if (categorySet.has('hardcoverMappings') && snapshot.hardcoverMappings) {
    const srcPrefs = snapshot.hardcoverMappings.prefs;
    if (srcPrefs) {
      const existingSettings = deps.db
        .select()
        .from(userHardcoverSettings)
        .where(eq(userHardcoverSettings.userId, userId))
        .get();
      const srcMs = parseIsoMs(srcPrefs.updatedAt);
      const dstMs = parseIsoMs(existingSettings?.updatedAt);
      const srcSyncReviews = Boolean(srcPrefs.syncReviews);
      const differs =
        !existingSettings ||
        Boolean(existingSettings.autoSync) !== srcPrefs.autoSync ||
        Boolean(existingSettings.syncReviews) !== srcSyncReviews ||
        existingSettings.minProgressPercent !== srcPrefs.minProgressPercent ||
        existingSettings.minMatchConfidence !== srcPrefs.minMatchConfidence;

      if (!existingSettings) {
        stats.hardcoverMappings.created++;
        pushChange({
          category: 'hardcoverMappings',
          action: 'created',
          label: 'Hardcover Sync Preferences',
          detail: `Auto-sync: ${srcPrefs.autoSync ? 'on' : 'off'}`,
        });
        if (!dryRun) {
          deps.db
            .insert(userHardcoverSettings)
            .values({
              userId,
              encryptedToken: null,
              hardcoverUserId: null,
              hardcoverUsername: null,
              enabled: false,
              autoSync: srcPrefs.autoSync,
              syncReviews: srcSyncReviews,
              minProgressPercent: srcPrefs.minProgressPercent,
              minMatchConfidence: srcPrefs.minMatchConfidence,
              lastSyncedAt: null,
              lastError: null,
              createdAt: srcPrefs.updatedAt,
              updatedAt: srcPrefs.updatedAt,
            })
            .run();
        }
      } else if (differs && (mode === 'overwrite' || srcMs > dstMs)) {
        stats.hardcoverMappings.updated++;
        pushChange({
          category: 'hardcoverMappings',
          action: 'updated',
          label: 'Hardcover Sync Preferences',
          detail: `Auto-sync: ${srcPrefs.autoSync ? 'on' : 'off'}`,
        });
        if (!dryRun) {
          deps.db
            .update(userHardcoverSettings)
            .set({
              autoSync: srcPrefs.autoSync,
              syncReviews: srcSyncReviews,
              minProgressPercent: srcPrefs.minProgressPercent,
              minMatchConfidence: srcPrefs.minMatchConfidence,
              updatedAt: mode === 'merge' ? srcPrefs.updatedAt : nowIso,
            })
            .where(eq(userHardcoverSettings.userId, userId))
            .run();
        }
      } else {
        stats.hardcoverMappings.skipped++;
      }
    }

    const existingHcBooks = deps.db
      .select()
      .from(userHardcoverBooks)
      .where(eq(userHardcoverBooks.userId, userId))
      .all();
    const hcByBookId = new Map(existingHcBooks.map((r) => [r.bookId, r]));

    for (const entry of snapshot.hardcoverMappings.books) {
      const matched = bookMap.get(entry.bookKey);
      if (!matched) {
        stats.hardcoverMappings.unmatched++;
        continue;
      }
      const existing = hcByBookId.get(matched.bookId);
      const bookLabel =
        targetBookTitleById.get(matched.bookId) ?? entry.hardcoverTitle ?? 'Hardcover Book';

      if (!existing) {
        stats.hardcoverMappings.created++;
        pushChange({
          category: 'hardcoverMappings',
          action: 'created',
          label: bookLabel,
          bookId: matched.bookId,
          detail: `Hardcover #${entry.hardcoverBookId} (${entry.matchMethod})`,
        });
        if (!dryRun) {
          const inserted = {
            id: generateId(),
            userId,
            bookId: matched.bookId,
            hardcoverBookId: entry.hardcoverBookId,
            hardcoverEditionId: entry.hardcoverEditionId ?? null,
            hardcoverSlug: entry.hardcoverSlug ?? null,
            hardcoverTitle: entry.hardcoverTitle ?? null,
            hardcoverUserBookId: entry.hardcoverUserBookId ?? null,
            hardcoverReadId: entry.hardcoverReadId ?? null,
            matchMethod: entry.matchMethod,
            editionAudioSeconds: entry.editionAudioSeconds ?? null,
            editionPages: entry.editionPages ?? null,
            lastSyncedPositionSec: entry.lastSyncedPositionSec ?? null,
            lastSyncedFinished: entry.lastSyncedFinished,
            lastSyncedAt: entry.lastSyncedAt ?? null,
            lastError: null,
            lastSyncedRating: entry.lastSyncedRating ?? null,
            lastSyncedReview: entry.lastSyncedReview ?? null,
            createdAt: entry.createdAt,
            updatedAt: entry.updatedAt,
          };
          deps.db.insert(userHardcoverBooks).values(inserted).run();
          hcByBookId.set(matched.bookId, inserted);
        }
      } else {
        const srcMs = parseIsoMs(entry.updatedAt);
        const dstMs = parseIsoMs(existing.updatedAt);
        const differs =
          existing.hardcoverBookId !== entry.hardcoverBookId ||
          (existing.hardcoverEditionId ?? null) !== (entry.hardcoverEditionId ?? null) ||
          (existing.hardcoverSlug ?? null) !== (entry.hardcoverSlug ?? null) ||
          (existing.hardcoverTitle ?? null) !== (entry.hardcoverTitle ?? null) ||
          (existing.hardcoverUserBookId ?? null) !== (entry.hardcoverUserBookId ?? null) ||
          (existing.hardcoverReadId ?? null) !== (entry.hardcoverReadId ?? null) ||
          (existing.editionAudioSeconds ?? null) !== (entry.editionAudioSeconds ?? null) ||
          (existing.editionPages ?? null) !== (entry.editionPages ?? null) ||
          existing.matchMethod !== entry.matchMethod ||
          (existing.lastSyncedPositionSec ?? null) !== (entry.lastSyncedPositionSec ?? null) ||
          Boolean(existing.lastSyncedFinished) !== entry.lastSyncedFinished ||
          (existing.lastSyncedRating ?? null) !== (entry.lastSyncedRating ?? null) ||
          (existing.lastSyncedReview ?? null) !== (entry.lastSyncedReview ?? null);
        const shouldUpdate =
          differs &&
          (mode === 'overwrite' ||
            srcMs > dstMs ||
            (srcMs === dstMs &&
              entry.matchMethod === 'manual' &&
              existing.matchMethod !== 'manual'));

        if (shouldUpdate) {
          stats.hardcoverMappings.updated++;
          pushChange({
            category: 'hardcoverMappings',
            action: 'updated',
            label: bookLabel,
            bookId: matched.bookId,
            detail: `Hardcover #${entry.hardcoverBookId} (${entry.matchMethod})`,
          });
          if (!dryRun) {
            deps.db
              .update(userHardcoverBooks)
              .set({
                hardcoverBookId: entry.hardcoverBookId,
                hardcoverEditionId: entry.hardcoverEditionId ?? null,
                hardcoverSlug: entry.hardcoverSlug ?? null,
                hardcoverTitle: entry.hardcoverTitle ?? null,
                hardcoverUserBookId: entry.hardcoverUserBookId ?? null,
                hardcoverReadId: entry.hardcoverReadId ?? null,
                matchMethod: entry.matchMethod,
                editionAudioSeconds: entry.editionAudioSeconds ?? null,
                editionPages: entry.editionPages ?? null,
                lastSyncedPositionSec: entry.lastSyncedPositionSec ?? null,
                lastSyncedFinished: entry.lastSyncedFinished,
                lastSyncedRating: entry.lastSyncedRating ?? null,
                lastSyncedReview: entry.lastSyncedReview ?? null,
                lastSyncedAt: entry.lastSyncedAt ?? null,
                updatedAt: mode === 'merge' ? entry.updatedAt : nowIso,
              })
              .where(eq(userHardcoverBooks.id, existing.id))
              .run();
          }
        } else {
          stats.hardcoverMappings.skipped++;
        }
      }
    }
  }

  // Remaining categories are catalog/server-wide and require admin privileges
  if (!isAdmin) return;

  // 10. Missing & Upcoming Books (Series + Authors + Unmonitored)
  if (categorySet.has('missingAndUpcoming') && snapshot.missingAndUpcoming) {
    const localSeriesRows = deps.db.select().from(series).all();
    const seriesByNameLower = new Map(localSeriesRows.map((s) => [s.nameLower, s]));
    const localLibraryIdByNameLower = new Map(
      deps.db
        .select({ id: libraries.id, name: libraries.name })
        .from(libraries)
        .all()
        .map((l) => [l.name.trim().toLowerCase(), l.id])
    );

    // Preload owned books per series for local re-filtering
    const seriesOwnedMap = new Map<
      string,
      Array<{ asin: string | null; sequence: string | null; title: string }>
    >();
    if (snapshot.missingAndUpcoming.series.length > 0) {
      const joined = deps.db
        .select({
          seriesId: bookSeries.seriesId,
          sequence: bookSeries.sequence,
          title: books.title,
          asin: books.asin,
        })
        .from(bookSeries)
        .innerJoin(
          books,
          and(eq(bookSeries.bookId, books.id), isNull(books.missingAt), isNull(books.trashedAt))
        )
        .all();
      for (const r of joined) {
        const list = seriesOwnedMap.get(r.seriesId);
        const item = { asin: r.asin ?? null, sequence: r.sequence ?? null, title: r.title };
        if (list) list.push(item);
        else seriesOwnedMap.set(r.seriesId, [item]);
      }
    }

    for (const srcSeries of snapshot.missingAndUpcoming.series) {
      const target = seriesByNameLower.get(srcSeries.nameLower);
      const resolvedTrackedLibraryId = srcSeries.trackedLibraryName
        ? (localLibraryIdByNameLower.get(srcSeries.trackedLibraryName.trim().toLowerCase()) ?? null)
        : null;

      if (!target) {
        if (!srcSeries.tracked) {
          stats.missingAndUpcoming.unmatched++;
          continue;
        }

        const newId = generateId();
        const nowIso = new Date().toISOString();
        const createdAt = srcSeries.updatedAt || nowIso;
        stats.missingAndUpcoming.created++;
        pushChange({
          category: 'missingAndUpcoming',
          action: 'created',
          label: `Series: ${srcSeries.name}`,
          detail: 'Added tracked series',
        });

        if (!dryRun) {
          deps.db
            .insert(series)
            .values({
              id: newId,
              name: srcSeries.name,
              nameLower: srcSeries.nameLower,
              audibleMissingCount: srcSeries.audibleMissingCount ?? null,
              audibleMissingJson: srcSeries.audibleMissingJson ?? null,
              audibleCheckedAt: srcSeries.audibleCheckedAt ?? null,
              audibleCheckedRegion: srcSeries.audibleCheckedRegion ?? null,
              ignoreMissingReleased: Boolean(srcSeries.ignoreMissingReleased),
              tracked: true,
              trackedLibraryId: resolvedTrackedLibraryId,
              trackedAuthorHint: srcSeries.trackedAuthorHint ?? null,
              createdAt,
              updatedAt: srcSeries.updatedAt || nowIso,
            })
            .run();
          const inserted = deps.db.select().from(series).where(eq(series.id, newId)).get();
          if (inserted) {
            seriesByNameLower.set(inserted.nameLower, inserted);
          }
        }
        continue;
      }

      const srcCheckedMs = parseIsoMs(srcSeries.audibleCheckedAt);
      const dstCheckedMs = parseIsoMs(target.audibleCheckedAt);
      const shouldUpdateCheck =
        Boolean(srcSeries.audibleCheckedAt) &&
        (mode === 'overwrite' || !target.audibleCheckedAt || srcCheckedMs > dstCheckedMs);

      const srcUpdatedMs = parseIsoMs(srcSeries.updatedAt);
      const dstUpdatedMs = parseIsoMs(target.updatedAt);
      const ignoreDiffers =
        Boolean(target.ignoreMissingReleased) !== Boolean(srcSeries.ignoreMissingReleased);
      const shouldUpdateIgnore =
        ignoreDiffers && (mode === 'overwrite' || srcUpdatedMs > dstUpdatedMs);

      const nextTrackedCandidate = Boolean(srcSeries.tracked);
      const trackedDiffers = Boolean(target.tracked) !== nextTrackedCandidate;
      const shouldUpdateTracked =
        trackedDiffers && (mode === 'overwrite' || srcUpdatedMs > dstUpdatedMs);
      const nextAuthorHintCandidate = srcSeries.trackedAuthorHint ?? null;
      const shouldUpdateAuthorHint =
        target.trackedAuthorHint !== nextAuthorHintCandidate &&
        (mode === 'overwrite' ||
          (!target.trackedAuthorHint && Boolean(nextAuthorHintCandidate)) ||
          srcUpdatedMs > dstUpdatedMs);
      // Preserve target's trackedLibraryId if source named a library that does not exist on target
      const nextTrackedLibraryId = srcSeries.trackedLibraryName
        ? (resolvedTrackedLibraryId ?? target.trackedLibraryId)
        : null;
      const shouldUpdateTrackedLib =
        target.trackedLibraryId !== nextTrackedLibraryId &&
        (mode === 'overwrite' ||
          (!target.trackedLibraryId && Boolean(nextTrackedLibraryId)) ||
          srcUpdatedMs > dstUpdatedMs);

      if (
        !shouldUpdateCheck &&
        !shouldUpdateIgnore &&
        !shouldUpdateTracked &&
        !shouldUpdateAuthorHint &&
        !shouldUpdateTrackedLib
      ) {
        stats.missingAndUpcoming.skipped++;
        continue;
      }

      let nextJson = target.audibleMissingJson;
      let nextCount = target.audibleMissingCount;
      let nextCheckedAt = target.audibleCheckedAt;
      let nextRegion = target.audibleCheckedRegion;

      if (shouldUpdateCheck) {
        nextCheckedAt = srcSeries.audibleCheckedAt ?? null;
        nextRegion = srcSeries.audibleCheckedRegion ?? null;
        if (srcSeries.audibleMissingJson) {
          try {
            const parsed = JSON.parse(srcSeries.audibleMissingJson) as AudibleSeriesBookItem[];
            if (Array.isArray(parsed)) {
              const owned = seriesOwnedMap.get(target.id) ?? [];
              const filtered = filterMissingAudibleSeriesBooks(parsed, owned);
              nextJson = JSON.stringify(filtered);
              nextCount = countReleasedMissingBooks(filtered);
            } else {
              nextJson = srcSeries.audibleMissingJson;
              nextCount = srcSeries.audibleMissingCount ?? null;
            }
          } catch {
            nextJson = srcSeries.audibleMissingJson;
            nextCount = srcSeries.audibleMissingCount ?? null;
          }
        } else {
          nextJson = null;
          nextCount = srcSeries.audibleMissingCount ?? null;
        }
      }

      const nextIgnore = shouldUpdateIgnore
        ? Boolean(srcSeries.ignoreMissingReleased)
        : Boolean(target.ignoreMissingReleased);
      const nextUpdatedAt =
        mode === 'merge' && srcUpdatedMs > dstUpdatedMs ? srcSeries.updatedAt : target.updatedAt;

      const isCreated = !target.audibleCheckedAt && shouldUpdateCheck;
      if (isCreated) stats.missingAndUpcoming.created++;
      else stats.missingAndUpcoming.updated++;

      pushChange({
        category: 'missingAndUpcoming',
        action: isCreated ? 'created' : 'updated',
        label: `Series: ${target.name}`,
        detail:
          nextCount !== null
            ? `${nextCount} missing released${nextIgnore ? ' (ignored)' : ''}`
            : nextIgnore
              ? 'Ignored missing releases'
              : 'Updated check',
      });

      if (!dryRun) {
        deps.db
          .update(series)
          .set({
            audibleMissingCount: nextCount,
            audibleMissingJson: nextJson,
            audibleCheckedAt: nextCheckedAt,
            audibleCheckedRegion: nextRegion,
            ignoreMissingReleased: nextIgnore,
            tracked: shouldUpdateTracked ? nextTrackedCandidate : Boolean(target.tracked),
            trackedLibraryId: shouldUpdateTrackedLib
              ? resolvedTrackedLibraryId
              : target.trackedLibraryId,
            trackedAuthorHint: shouldUpdateAuthorHint
              ? nextAuthorHintCandidate
              : target.trackedAuthorHint,
            updatedAt: nextUpdatedAt,
          })
          .where(eq(series.id, target.id))
          .run();
      }
    }

    // Authors missing & upcoming
    const localAuthorRows = deps.db.select().from(authors).all();
    const authorByNameLower = new Map(localAuthorRows.map((a) => [a.nameLower, a]));

    const authorOwnedMap = new Map<
      string,
      Array<{ asin: string | null; title: string; bookId: string }>
    >();
    const authorBookIds = new Set<string>();
    if (snapshot.missingAndUpcoming.authors.length > 0) {
      const joined = deps.db
        .select({
          authorId: bookAuthors.authorId,
          bookId: books.id,
          title: books.title,
          asin: books.asin,
        })
        .from(bookAuthors)
        .innerJoin(
          books,
          and(eq(bookAuthors.bookId, books.id), isNull(books.missingAt), isNull(books.trashedAt))
        )
        .all();
      for (const r of joined) {
        authorBookIds.add(r.bookId);
        const list = authorOwnedMap.get(r.authorId);
        const item = { asin: r.asin ?? null, title: r.title, bookId: r.bookId };
        if (list) list.push(item);
        else authorOwnedMap.set(r.authorId, [item]);
      }
    }
    const authorRelMap =
      authorBookIds.size > 0
        ? loadBookRelationsMap(deps.db, Array.from(authorBookIds), { includeMediaStats: false })
        : new Map();

    for (const srcAuthor of snapshot.missingAndUpcoming.authors) {
      const target = authorByNameLower.get(srcAuthor.nameLower);
      if (!target) {
        stats.missingAndUpcoming.unmatched++;
        continue;
      }

      const srcCheckedMs = parseIsoMs(srcAuthor.audibleCheckedAt);
      const dstCheckedMs = parseIsoMs(target.audibleCheckedAt);
      const shouldUpdate =
        Boolean(srcAuthor.audibleCheckedAt) &&
        (mode === 'overwrite' || !target.audibleCheckedAt || srcCheckedMs > dstCheckedMs);

      if (!shouldUpdate) {
        stats.missingAndUpcoming.skipped++;
        continue;
      }

      let nextJson = srcAuthor.audibleMissingJson ?? null;
      let nextCount = srcAuthor.audibleMissingCount ?? null;
      if (srcAuthor.audibleMissingJson) {
        try {
          const parsed = JSON.parse(srcAuthor.audibleMissingJson) as AudibleAuthorBookItem[];
          if (Array.isArray(parsed)) {
            const owned = (authorOwnedMap.get(target.id) ?? []).map((b) => ({
              asin: b.asin,
              title: b.title,
              series: (authorRelMap.get(b.bookId)?.seriesList ?? []).map(
                (s: { name: string; sequence: string | null }) => ({
                  name: s.name,
                  sequence: s.sequence,
                })
              ),
            }));
            const filtered = filterMissingAudibleAuthorBooks(parsed, owned);
            nextJson = JSON.stringify(filtered);
            nextCount = countReleasedMissingBooks(filtered);
          }
        } catch {
          // keep source json/count
        }
      }

      const isCreated = !target.audibleCheckedAt;
      if (isCreated) stats.missingAndUpcoming.created++;
      else stats.missingAndUpcoming.updated++;

      pushChange({
        category: 'missingAndUpcoming',
        action: isCreated ? 'created' : 'updated',
        label: `Author: ${target.name}`,
        detail: nextCount !== null ? `${nextCount} missing released` : 'Updated check',
      });

      if (!dryRun) {
        deps.db
          .update(authors)
          .set({
            audibleMissingCount: nextCount,
            audibleMissingJson: nextJson,
            audibleCheckedAt: srcAuthor.audibleCheckedAt ?? null,
            audibleCheckedRegion: srcAuthor.audibleCheckedRegion ?? null,
          })
          .where(eq(authors.id, target.id))
          .run();
      }
    }

    // Narrators
    const srcNarrators = snapshot.missingAndUpcoming.narrators ?? [];
    if (srcNarrators.length > 0) {
      const allNarrators = deps.db.select().from(narrators).all();
      const narratorByNameLower = new Map(allNarrators.map((n) => [n.nameLower, n]));
      const narratorOwnedRows = deps.db
        .select({
          narratorId: bookNarrators.narratorId,
          bookId: books.id,
          asin: books.asin,
          title: books.title,
        })
        .from(bookNarrators)
        .innerJoin(books, eq(books.id, bookNarrators.bookId))
        .where(and(isNull(books.missingAt), isNull(books.trashedAt)))
        .all();
      const narratorOwnedMap = new Map<
        string,
        Array<{ bookId: string; asin: string | null; title: string }>
      >();
      const narratorBookIds = new Set<string>();
      for (const r of narratorOwnedRows) {
        narratorBookIds.add(r.bookId);
        const arr = narratorOwnedMap.get(r.narratorId);
        if (arr) arr.push({ bookId: r.bookId, asin: r.asin, title: r.title });
        else
          narratorOwnedMap.set(r.narratorId, [{ bookId: r.bookId, asin: r.asin, title: r.title }]);
      }
      const narratorRelMap =
        narratorBookIds.size > 0
          ? loadBookRelationsMap(deps.db, Array.from(narratorBookIds), {
              includeMediaStats: false,
            })
          : new Map();

      for (const srcNarrator of srcNarrators) {
        const target = narratorByNameLower.get(srcNarrator.nameLower);
        if (!target) {
          stats.missingAndUpcoming.unmatched++;
          continue;
        }

        const srcCheckedMs = parseIsoMs(srcNarrator.audibleCheckedAt);
        const dstCheckedMs = parseIsoMs(target.audibleCheckedAt);
        const shouldUpdate =
          Boolean(srcNarrator.audibleCheckedAt) &&
          (mode === 'overwrite' || !target.audibleCheckedAt || srcCheckedMs > dstCheckedMs);

        if (!shouldUpdate) {
          stats.missingAndUpcoming.skipped++;
          continue;
        }

        let nextJson = srcNarrator.audibleMissingJson ?? null;
        let nextCount = srcNarrator.audibleMissingCount ?? null;
        if (srcNarrator.audibleMissingJson) {
          try {
            const parsed = JSON.parse(srcNarrator.audibleMissingJson) as AudibleAuthorBookItem[];
            if (Array.isArray(parsed)) {
              const owned = (narratorOwnedMap.get(target.id) ?? []).map((b) => ({
                asin: b.asin,
                title: b.title,
                series: (narratorRelMap.get(b.bookId)?.seriesList ?? []).map(
                  (s: { name: string; sequence: string | null }) => ({
                    name: s.name,
                    sequence: s.sequence,
                  })
                ),
              }));
              const filtered = filterMissingAudibleAuthorBooks(parsed, owned);
              nextJson = JSON.stringify(filtered);
              nextCount = countReleasedMissingBooks(filtered);
            }
          } catch {
            // keep source json/count
          }
        }

        const isCreated = !target.audibleCheckedAt;
        if (isCreated) stats.missingAndUpcoming.created++;
        else stats.missingAndUpcoming.updated++;

        pushChange({
          category: 'missingAndUpcoming',
          action: isCreated ? 'created' : 'updated',
          label: `Narrator: ${target.name}`,
          detail: nextCount !== null ? `${nextCount} missing released` : 'Updated check',
        });

        if (!dryRun) {
          deps.db
            .update(narrators)
            .set({
              audibleMissingCount: nextCount,
              audibleMissingJson: nextJson,
              audibleCheckedAt: srcNarrator.audibleCheckedAt ?? null,
              audibleCheckedRegion: srcNarrator.audibleCheckedRegion ?? null,
              audibleIncludeHardcover: srcNarrator.audibleIncludeHardcover ?? null,
            })
            .where(eq(narrators.id, target.id))
            .run();
        }
      }
    }

    // Unmonitored missing books
    const existingUnmonitored = deps.db.select().from(unmonitoredMissingBooks).all();
    const existingUnmonitoredKeys = new Set(existingUnmonitored.map((u) => u.key));

    for (const srcItem of snapshot.missingAndUpcoming.unmonitored) {
      const targetSeriesId = srcItem.seriesName
        ? (seriesByNameLower.get(srcItem.seriesName.trim().toLowerCase())?.id ?? null)
        : null;

      if (!existingUnmonitoredKeys.has(srcItem.key)) {
        stats.missingAndUpcoming.created++;
        existingUnmonitoredKeys.add(srcItem.key);
        pushChange({
          category: 'missingAndUpcoming',
          action: 'created',
          label: srcItem.title,
          detail: 'Unmonitored release',
        });
        if (!dryRun) {
          deps.db
            .insert(unmonitoredMissingBooks)
            .values({
              key: srcItem.key,
              asin: srcItem.asin ?? null,
              seriesId: targetSeriesId,
              sequence: srcItem.sequence ?? null,
              title: srcItem.title,
              authorLabel: srcItem.authorLabel ?? null,
              seriesName: srcItem.seriesName ?? null,
              createdAt: srcItem.createdAt,
            })
            .onConflictDoNothing()
            .run();
        }
      } else if (mode === 'overwrite') {
        stats.missingAndUpcoming.updated++;
        pushChange({
          category: 'missingAndUpcoming',
          action: 'updated',
          label: srcItem.title,
          detail: 'Updated unmonitored release',
        });
        if (!dryRun) {
          deps.db
            .update(unmonitoredMissingBooks)
            .set({
              asin: srcItem.asin ?? null,
              seriesId: targetSeriesId,
              sequence: srcItem.sequence ?? null,
              title: srcItem.title,
              authorLabel: srcItem.authorLabel ?? null,
              seriesName: srcItem.seriesName ?? null,
            })
            .where(eq(unmonitoredMissingBooks.key, srcItem.key))
            .run();
        }
      } else {
        stats.missingAndUpcoming.skipped++;
      }
    }

    // Tracked standalone & single series books
    const existingTrackedBooks = deps.db.select().from(trackedBooks).all();
    const matchExistingTracked = (src: {
      asin?: string | null;
      isbn?: string | null;
      externalId?: string | null;
      title: string;
      authors: string[];
    }) => {
      const asinKey = normalizeAsinKey(src.asin);
      const isbnKey = normalizeIsbnKey(src.isbn);
      const extKey = src.externalId?.trim() || null;
      const taKey = buildTitleAuthorKey(src.title, src.authors[0]);
      return existingTrackedBooks.find((row) => {
        if (asinKey && normalizeAsinKey(row.asin) === asinKey) return true;
        if (isbnKey && normalizeIsbnKey(row.isbn) === isbnKey) return true;
        if (extKey && row.externalId && row.externalId.trim() === extKey) return true;
        if (taKey) {
          let rowFirstAuthor: string | null = null;
          try {
            const parsed = JSON.parse(row.authorsJson);
            if (Array.isArray(parsed) && typeof parsed[0] === 'string') {
              rowFirstAuthor = parsed[0];
            }
          } catch {
            // ignore
          }
          const rowTa = buildTitleAuthorKey(row.title, rowFirstAuthor);
          if (rowTa && rowTa === taKey) return true;
        }
        return false;
      });
    };

    for (const srcTb of snapshot.missingAndUpcoming.trackedBooks ?? []) {
      const targetLibId = srcTb.libraryName
        ? (localLibraryIdByNameLower.get(srcTb.libraryName.trim().toLowerCase()) ?? null)
        : null;
      const existing = matchExistingTracked(srcTb);

      if (!existing) {
        stats.missingAndUpcoming.created++;
        pushChange({
          category: 'missingAndUpcoming',
          action: 'created',
          label: `Tracked Book: ${srcTb.title}`,
          detail: srcTb.seriesName
            ? `${srcTb.seriesName}${srcTb.seriesSequence ? ` #${srcTb.seriesSequence}` : ''}`
            : 'Tracked standalone book',
        });
        if (!dryRun) {
          const inserted = {
            id: generateId(),
            libraryId: targetLibId,
            title: srcTb.title,
            subtitle: srcTb.subtitle ?? null,
            authorsJson: JSON.stringify(srcTb.authors),
            narratorsJson: JSON.stringify(srcTb.narrators),
            seriesName: srcTb.seriesName ?? null,
            seriesSequence: srcTb.seriesSequence ?? null,
            description: srcTb.description ?? null,
            publishedDate: srcTb.publishedDate ?? null,
            publishedYear: srcTb.publishedYear ?? null,
            durationSec: srcTb.durationSec ?? null,
            coverUrl: srcTb.coverUrl ?? null,
            asin: srcTb.asin ?? null,
            isbn: srcTb.isbn ?? null,
            audibleUrl: srcTb.audibleUrl ?? null,
            region: srcTb.region || 'us',
            source: srcTb.source || 'audible',
            externalId: srcTb.externalId ?? null,
            rating: srcTb.rating ?? null,
            ratingCount: srcTb.ratingCount ?? null,
            createdAt: srcTb.createdAt,
            updatedAt: srcTb.updatedAt,
          };
          deps.db.insert(trackedBooks).values(inserted).run();
          existingTrackedBooks.push(inserted);
        }
      } else {
        const srcMs = parseIsoMs(srcTb.updatedAt);
        const dstMs = parseIsoMs(existing.updatedAt);
        const shouldUpdate = mode === 'overwrite' || srcMs > dstMs;
        if (shouldUpdate) {
          stats.missingAndUpcoming.updated++;
          pushChange({
            category: 'missingAndUpcoming',
            action: 'updated',
            label: `Tracked Book: ${srcTb.title}`,
            detail: 'Updated tracked book metadata',
          });
          if (!dryRun) {
            deps.db
              .update(trackedBooks)
              .set({
                libraryId: srcTb.libraryName === null ? null : (targetLibId ?? existing.libraryId),
                title: srcTb.title,
                subtitle: srcTb.subtitle ?? null,
                authorsJson: JSON.stringify(srcTb.authors),
                narratorsJson: JSON.stringify(srcTb.narrators),
                seriesName: srcTb.seriesName ?? null,
                seriesSequence: srcTb.seriesSequence ?? null,
                description: srcTb.description ?? null,
                publishedDate: srcTb.publishedDate ?? null,
                publishedYear: srcTb.publishedYear ?? null,
                durationSec: srcTb.durationSec ?? null,
                coverUrl: srcTb.coverUrl ?? null,
                asin: srcTb.asin ?? null,
                isbn: srcTb.isbn ?? null,
                audibleUrl: srcTb.audibleUrl ?? null,
                region: srcTb.region || existing.region,
                source: srcTb.source || existing.source,
                externalId: srcTb.externalId ?? null,
                rating: srcTb.rating ?? null,
                ratingCount: srcTb.ratingCount ?? null,
                updatedAt: mode === 'merge' ? srcTb.updatedAt : nowIso,
              })
              .where(eq(trackedBooks.id, existing.id))
              .run();
          }
        } else {
          stats.missingAndUpcoming.skipped++;
        }
      }
    }
  }

  // Batch load target books when any book-level catalog category is present
  const needsTargetBookRows =
    (categorySet.has('ratings') && Boolean(snapshot.ratings?.length)) ||
    (categorySet.has('loudness') && Boolean(snapshot.loudness?.length)) ||
    (categorySet.has('bookMetadata') && Boolean(snapshot.bookMetadata?.length)) ||
    (categorySet.has('chapters') && Boolean(snapshot.chapters?.length)) ||
    (categorySet.has('bookCovers') && Boolean(snapshot.bookCovers?.length));

  const targetBookRowById = new Map<string, typeof books.$inferSelect>();
  if (needsTargetBookRows) {
    const matchedIds = Array.from(new Set(Array.from(bookMap.values()).map((m) => m.bookId)));
    if (matchedIds.length > 0) {
      const rows = queryInChunks(matchedIds, (chunk) =>
        deps.db.select().from(books).where(inArray(books.id, chunk)).all()
      );
      for (const r of rows) targetBookRowById.set(r.id, r);
    }
  }

  // 11. Audible Ratings
  if (categorySet.has('ratings') && snapshot.ratings) {
    for (const entry of snapshot.ratings) {
      const matched = bookMap.get(entry.bookKey);
      if (!matched) {
        stats.ratings.unmatched++;
        continue;
      }
      const target = targetBookRowById.get(matched.bookId);
      if (!target) {
        stats.ratings.unmatched++;
        continue;
      }

      const identical =
        (target.rating ?? null) === (entry.rating ?? null) &&
        (target.ratingCount ?? null) === (entry.ratingCount ?? null) &&
        (target.ratingSource ?? null) === (entry.ratingSource ?? null) &&
        (target.ratingCheckedAt ?? null) === (entry.ratingCheckedAt ?? null);
      if (identical) {
        stats.ratings.skipped++;
        continue;
      }

      const srcMs = parseIsoMs(entry.ratingCheckedAt);
      const dstMs = parseIsoMs(target.ratingCheckedAt);
      const shouldApply =
        mode === 'overwrite' ||
        (target.rating === null && entry.rating !== null) ||
        (srcMs > 0 && srcMs > dstMs);

      if (!shouldApply) {
        stats.ratings.skipped++;
        continue;
      }

      const isCreated = target.rating === null && entry.rating !== null;
      if (isCreated) stats.ratings.created++;
      else stats.ratings.updated++;

      pushChange({
        category: 'ratings',
        action: isCreated ? 'created' : 'updated',
        label: target.title,
        bookId: target.id,
        detail:
          entry.rating !== null
            ? `${entry.rating.toFixed(1)}★ (${entry.ratingCount ?? 0})`
            : 'Updated rating',
      });

      if (!dryRun) {
        deps.db
          .update(books)
          .set({
            rating: entry.rating ?? null,
            ratingCount: entry.ratingCount ?? null,
            ratingSource: entry.ratingSource ?? null,
            ratingCheckedAt: entry.ratingCheckedAt ?? null,
            updatedAt: nowIso,
          })
          .where(eq(books.id, target.id))
          .run();
        sidecarSyncTargets?.metadataBookIds.add(target.id);
      }
    }
  }

  // 12. Loudness Analysis
  if (categorySet.has('loudness') && snapshot.loudness) {
    for (const entry of snapshot.loudness) {
      const matched = bookMap.get(entry.bookKey);
      if (!matched) {
        stats.loudness.unmatched++;
        continue;
      }
      const target = targetBookRowById.get(matched.bookId);
      if (!target) {
        stats.loudness.unmatched++;
        continue;
      }

      const identical =
        target.loudnessI === entry.loudnessI &&
        (target.loudnessTp ?? null) === (entry.loudnessTp ?? null) &&
        (target.loudnessLra ?? null) === (entry.loudnessLra ?? null);
      if (identical) {
        stats.loudness.skipped++;
        continue;
      }

      const srcMs = parseIsoMs(entry.loudnessAnalyzedAt);
      const dstMs = parseIsoMs(target.loudnessAnalyzedAt);
      const shouldApply =
        mode === 'overwrite' || target.loudnessI === null || (srcMs > 0 && srcMs > dstMs);

      if (!shouldApply) {
        stats.loudness.skipped++;
        continue;
      }

      const isCreated = target.loudnessI === null;
      if (isCreated) stats.loudness.created++;
      else stats.loudness.updated++;

      pushChange({
        category: 'loudness',
        action: isCreated ? 'created' : 'updated',
        label: target.title,
        bookId: target.id,
        detail: `${entry.loudnessI.toFixed(1)} LUFS`,
      });

      if (!dryRun) {
        deps.db
          .update(books)
          .set({
            loudnessI: entry.loudnessI,
            loudnessTp: entry.loudnessTp ?? null,
            loudnessLra: entry.loudnessLra ?? null,
            loudnessAnalyzedAt: entry.loudnessAnalyzedAt ?? null,
            updatedAt: nowIso,
          })
          .where(eq(books.id, target.id))
          .run();
        sidecarSyncTargets?.loudnessBookIds.add(target.id);
      }
    }
  }

  // 13. Book Metadata & Match Status
  if (categorySet.has('bookMetadata') && snapshot.bookMetadata) {
    const targetIds = Array.from(targetBookRowById.keys());
    const targetRelMap = loadBookRelationsMap(deps.db, targetIds, { includeMediaStats: false });
    const deferredAuthorIds = new Set<string>();
    const deferredSeriesIds = new Set<string>();
    const deferredBookIds = new Set<string>();

    for (const entry of snapshot.bookMetadata) {
      const matched = bookMap.get(entry.bookKey);
      if (!matched) {
        stats.bookMetadata.unmatched++;
        continue;
      }
      const target = targetBookRowById.get(matched.bookId);
      if (!target) {
        stats.bookMetadata.unmatched++;
        continue;
      }

      const srcMs = parseIsoMs(entry.updatedAt);
      const dstMs = parseIsoMs(target.updatedAt);
      const srcCuratedMs = parseIsoMs(entry.metadataUpdatedAt ?? entry.matchedAt ?? null);
      const dstCuratedMs = parseIsoMs(target.metadataUpdatedAt ?? target.matchedAt ?? null);
      if (mode === 'merge') {
        if (srcCuratedMs === 0 && dstCuratedMs > 0) {
          // Never allow an uncurated raw scan to overwrite curated/matched metadata
          stats.bookMetadata.skipped++;
          continue;
        }
        if (srcCuratedMs > 0 && dstCuratedMs > 0) {
          if (srcCuratedMs <= dstCuratedMs) {
            stats.bookMetadata.skipped++;
            continue;
          }
        } else if (srcCuratedMs === 0 && dstCuratedMs === 0 && srcMs <= dstMs) {
          stats.bookMetadata.skipped++;
          continue;
        }
      }

      const rel = targetRelMap.get(target.id);
      const nextGenresJson = JSON.stringify(entry.genres);
      const nextTagsJson = JSON.stringify(entry.tags);
      const curSeriesKey = (rel?.seriesList ?? [])
        .map((s) => `${s.name}::${s.sequence ?? ''}`)
        .join('|');
      const nextSeriesKey = entry.series.map((s) => `${s.name}::${s.sequence ?? ''}`).join('|');

      const incomingMatchedSourceUrl =
        entry.matchedSourceUrl !== undefined
          ? normalizeMatchSourceUrl(entry.matchedSourceUrl)
          : undefined;
      const nextMatchedSourceUrl =
        incomingMatchedSourceUrl !== undefined
          ? incomingMatchedSourceUrl
          : mode === 'overwrite' || (target.matchedSource ?? null) !== (entry.matchedSource ?? null)
            ? null
            : (target.matchedSourceUrl ?? null);

      const differs =
        target.title !== entry.title ||
        (target.subtitle ?? null) !== (entry.subtitle ?? null) ||
        (target.publisher ?? null) !== (entry.publisher ?? null) ||
        (target.description ?? null) !== (entry.description ?? null) ||
        (target.publishedYear ?? null) !== (entry.publishedYear ?? null) ||
        (target.publishedDate ?? null) !== (entry.publishedDate ?? null) ||
        target.genresJson !== nextGenresJson ||
        target.tagsJson !== nextTagsJson ||
        (target.language ?? null) !== (entry.language ?? null) ||
        (target.asin ?? null) !== (entry.asin ?? null) ||
        (target.isbn ?? null) !== (entry.isbn ?? null) ||
        Boolean(target.explicit) !== entry.explicit ||
        Boolean(target.abridged) !== entry.abridged ||
        Boolean(target.dramatized) !== entry.dramatized ||
        (target.matchedSource ?? null) !== (entry.matchedSource ?? null) ||
        (target.matchedSourceUrl ?? null) !== nextMatchedSourceUrl ||
        (target.matchedMethod ?? null) !== (entry.matchedMethod ?? null) ||
        (target.matchedAt ?? null) !== (entry.matchedAt ?? null) ||
        ((entry.audioTranscript !== undefined || mode === 'overwrite') &&
          (target.audioTranscript ?? null) !== (entry.audioTranscript ?? null)) ||
        (rel?.authors.map((a) => a.name) ?? []).join('|') !== entry.authors.join('|') ||
        (rel?.narrators.map((n) => n.name) ?? []).join('|') !== entry.narrators.join('|') ||
        curSeriesKey !== nextSeriesKey;

      if (!differs) {
        stats.bookMetadata.skipped++;
        continue;
      }

      stats.bookMetadata.updated++;
      pushChange({
        category: 'bookMetadata',
        action: 'updated',
        label: entry.title,
        bookId: target.id,
        detail: entry.matchedSource ? `Metadata (${entry.matchedSource})` : 'Updated metadata',
      });

      if (!dryRun) {
        const preservedUpdatedAt = mode === 'merge' ? entry.updatedAt : nowIso;
        const syncedRel = syncBookRelations(
          deps.db,
          target.id,
          {
            authors: entry.authors,
            narrators: entry.narrators,
            series: entry.series.map((s) => ({
              name: s.name,
              sequence: s.sequence ?? null,
            })),
          },
          preservedUpdatedAt,
          { updateEntityCasing: true, deferReconcile: true }
        );
        for (const aid of syncedRel.touchedAuthorIds) deferredAuthorIds.add(aid);
        for (const sid of syncedRel.touchedSeriesIds) deferredSeriesIds.add(sid);
        for (const sibId of syncedRel.siblingBookIds) {
          sidecarSyncTargets?.metadataBookIds.add(sibId);
        }
        sidecarSyncTargets?.metadataBookIds.add(target.id);
        deferredBookIds.add(target.id);

        deps.db
          .update(books)
          .set({
            title: entry.title,
            subtitle: entry.subtitle ?? null,
            author: syncedRel.authorSummary,
            narrator: syncedRel.narratorSummary,
            series: syncedRel.seriesSummary,
            seriesIndex: syncedRel.seriesIndexSummary,
            publisher: entry.publisher ?? null,
            description: entry.description ?? null,
            publishedYear: entry.publishedYear ?? null,
            publishedDate: entry.publishedDate ?? null,
            genresJson: nextGenresJson,
            tagsJson: nextTagsJson,
            language: entry.language ?? null,
            asin: entry.asin ?? null,
            isbn: entry.isbn ?? null,
            explicit: entry.explicit,
            abridged: entry.abridged,
            dramatized: entry.dramatized,
            matchedSource: entry.matchedSource ?? null,
            matchedSourceUrl: nextMatchedSourceUrl,
            matchedMethod: entry.matchedMethod ?? null,
            matchedAt: entry.matchedAt ?? null,
            audioTranscript:
              entry.audioTranscript !== undefined
                ? entry.audioTranscript
                : mode === 'overwrite'
                  ? null
                  : (target.audioTranscript ?? null),
            metadataUpdatedAt:
              entry.metadataUpdatedAt ?? entry.matchedAt ?? (mode === 'overwrite' ? nowIso : null),
            updatedAt: preservedUpdatedAt,
          })
          .where(eq(books.id, target.id))
          .run();
      }
    }
    if (
      !dryRun &&
      (deferredAuthorIds.size > 0 || deferredSeriesIds.size > 0 || deferredBookIds.size > 0)
    ) {
      reconcileDeferredBookRelations(deps.db, {
        authorIds: deferredAuthorIds,
        seriesIds: deferredSeriesIds,
        bookIds: deferredBookIds,
      });
      cleanupOrphanedEntities(deps.db);
    }
  }

  // 14. Book Chapters
  if (categorySet.has('chapters') && snapshot.chapters && snapshot.chapters.length > 0) {
    const matchedIds = Array.from(
      new Set(
        snapshot.chapters
          .map((c) => bookMap.get(c.bookKey)?.bookId)
          .filter((id): id is string => Boolean(id))
      )
    );

    const allTargetTracks = queryInChunks(matchedIds, (chunk) =>
      deps.db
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
        .all()
    );
    const allTargetVersions = queryInChunks(matchedIds, (chunk) =>
      deps.db
        .select({
          id: bookVersions.id,
          bookId: bookVersions.bookId,
          isPrimary: bookVersions.isPrimary,
        })
        .from(bookVersions)
        .where(and(inArray(bookVersions.bookId, chunk), isNull(bookVersions.trashedAt)))
        .all()
    );
    const primaryVersionByBook = new Map<string, string>();
    const activeVersionIdsByBook = new Map<string, string[]>();
    for (const v of allTargetVersions) {
      if (v.isPrimary) primaryVersionByBook.set(v.bookId, v.id);
      const list = activeVersionIdsByBook.get(v.bookId);
      if (list) list.push(v.id);
      else activeVersionIdsByBook.set(v.bookId, [v.id]);
    }
    const tracksByBook = new Map<string, typeof allTargetTracks>();
    for (const t of allTargetTracks) {
      const list = tracksByBook.get(t.bookId);
      if (list) list.push(t);
      else tracksByBook.set(t.bookId, [t]);
    }

    const existingChapters = queryInChunks(matchedIds, (chunk) =>
      deps.db
        .select({
          bookId: chapters.bookId,
          trackId: chapters.trackId,
          chapterIndex: chapters.chapterIndex,
          title: chapters.title,
          startSec: chapters.startSec,
          endSec: chapters.endSec,
        })
        .from(chapters)
        .where(inArray(chapters.bookId, chunk))
        .all()
    );
    const chaptersByBook = new Map<string, typeof existingChapters>();
    for (const ch of existingChapters) {
      const list = chaptersByBook.get(ch.bookId);
      if (list) list.push(ch);
      else chaptersByBook.set(ch.bookId, [ch]);
    }

    for (const entry of snapshot.chapters) {
      const matched = bookMap.get(entry.bookKey);
      if (!matched) {
        stats.chapters.unmatched++;
        continue;
      }
      const target = targetBookRowById.get(matched.bookId);
      if (!target) {
        stats.chapters.unmatched++;
        continue;
      }
      const primaryTracks = selectPrimaryTracksForBook(
        tracksByBook.get(target.id) ?? [],
        primaryVersionByBook.get(target.id) ?? null
      );
      if (primaryTracks.length === 0 || entry.chapters.length === 0) {
        stats.chapters.skipped++;
        continue;
      }

      const curGlobal = toGlobalBookChapters(primaryTracks, chaptersByBook.get(target.id) ?? []);
      const mapped = mapBookChaptersToTracks(
        entry.chapters.map((c) => ({ title: c.title, startSec: c.startSec, endSec: c.endSec })),
        primaryTracks.map((t) => ({
          id: t.id,
          trackIndex: t.trackIndex,
          durationSec: t.durationSec,
        }))
      );

      const curFp = normalizeChaptersFingerprint(curGlobal);
      const nextFp = normalizeChaptersFingerprint(mapped.normalizedBookChapters);
      if (curFp === nextFp) {
        stats.chapters.skipped++;
        continue;
      }

      const srcMs = parseIsoMs(entry.updatedAt);
      const dstMs = parseIsoMs(target.updatedAt);
      const srcChaptersMs = parseIsoMs(entry.chaptersUpdatedAt ?? null);
      const dstChaptersMs = parseIsoMs(target.chaptersUpdatedAt ?? null);
      let shouldApply = curGlobal.length === 0 || mode === 'overwrite';
      if (!shouldApply) {
        if (srcChaptersMs === 0 && dstChaptersMs > 0) {
          shouldApply = false;
        } else if (srcChaptersMs > 0) {
          shouldApply = dstChaptersMs === 0 || srcChaptersMs > dstChaptersMs;
        } else {
          shouldApply = srcMs > 0 && srcMs > dstMs;
        }
      }
      if (!shouldApply) {
        stats.chapters.skipped++;
        continue;
      }

      const isCreated = curGlobal.length === 0;
      if (isCreated) stats.chapters.created++;
      else stats.chapters.updated++;

      pushChange({
        category: 'chapters',
        action: isCreated ? 'created' : 'updated',
        label: target.title,
        bookId: target.id,
        detail: `${mapped.mapped.length} chapters`,
      });

      if (!dryRun) {
        // Apply synced chapters across ALL active versions (primary + alternate versions) so
        // listeners playing an alternate version receive the same synced chapters.
        const allBookTracks = (tracksByBook.get(target.id) ?? []).filter((t) => !t.missingAt);
        const primaryVerId = primaryVersionByBook.get(target.id) ?? null;
        const altVersionIds = (activeVersionIdsByBook.get(target.id) ?? []).filter(
          (vid) => vid !== primaryVerId
        );

        const mappedAll = [...mapped.mapped];
        const trackIdsToReplace = new Set<string>(primaryTracks.map((t) => t.id));
        for (const altVerId of altVersionIds) {
          const altTracks = allBookTracks
            .filter((t) => t.versionId === altVerId)
            .sort((a, b) => a.trackIndex - b.trackIndex);
          if (altTracks.length === 0) continue;
          for (const t of altTracks) trackIdsToReplace.add(t.id);
          const altMapped = mapBookChaptersToTracks(
            entry.chapters.map((c) => ({ title: c.title, startSec: c.startSec, endSec: c.endSec })),
            altTracks.map((t) => ({
              id: t.id,
              trackIndex: t.trackIndex,
              durationSec: t.durationSec,
            }))
          );
          mappedAll.push(...altMapped.mapped);
        }

        const replaceIds = Array.from(trackIdsToReplace);
        if (replaceIds.length > 0) {
          deps.db
            .delete(chapters)
            .where(and(eq(chapters.bookId, target.id), inArray(chapters.trackId, replaceIds)))
            .run();
        } else {
          deps.db.delete(chapters).where(eq(chapters.bookId, target.id)).run();
        }
        for (const ch of mappedAll) {
          deps.db
            .insert(chapters)
            .values({
              id: generateId(),
              bookId: target.id,
              trackId: ch.trackId,
              chapterIndex: ch.chapterIndex,
              title: ch.title,
              startSec: ch.startSec,
              endSec: ch.endSec,
            })
            .run();
        }
        const nextChaptersUpdatedAt =
          entry.chaptersUpdatedAt ?? (mode === 'overwrite' ? nowIso : entry.updatedAt);
        const currentUpdatedRow = deps.db
          .select({ updatedAt: books.updatedAt })
          .from(books)
          .where(eq(books.id, target.id))
          .get();
        const preservedUpdatedAt =
          currentUpdatedRow?.updatedAt &&
          parseIsoMs(currentUpdatedRow.updatedAt) > parseIsoMs(nextChaptersUpdatedAt)
            ? currentUpdatedRow.updatedAt
            : nextChaptersUpdatedAt;
        deps.db
          .update(books)
          .set({
            chaptersUpdatedAt: nextChaptersUpdatedAt,
            updatedAt: preservedUpdatedAt,
          })
          .where(eq(books.id, target.id))
          .run();
        sidecarSyncTargets?.chapterBookIds.add(target.id);
      }
    }
  }

  // 15. Book Covers (manifest diff — binaries transferred by remote sync)
  if (categorySet.has('bookCovers') && snapshot.bookCovers) {
    for (const entry of snapshot.bookCovers) {
      const matched = bookMap.get(entry.bookKey);
      if (!matched) {
        stats.bookCovers.unmatched++;
        continue;
      }
      const target = targetBookRowById.get(matched.bookId);
      if (!target) {
        stats.bookCovers.unmatched++;
        continue;
      }

      const localInfo = target.coverPath
        ? preinspectedBookCovers?.has(target.id)
          ? (preinspectedBookCovers.get(target.id) ?? null)
          : inspectLocalBookCover(
              deps.config.coversDir,
              target.coverPath,
              target.coverHash,
              target.coverMime
            )
        : null;

      if (localInfo && localInfo.hash === entry.coverHash) {
        stats.bookCovers.skipped++;
        continue;
      }

      const srcCoverMs = parseIsoMs(entry.coverUpdatedAt ?? null);
      const dstCoverMs = parseIsoMs(target.coverUpdatedAt ?? null);
      let shouldTransfer = !localInfo || mode === 'overwrite';
      if (!shouldTransfer && localInfo) {
        if (srcCoverMs === 0 && dstCoverMs > 0) {
          shouldTransfer = false;
        } else if (srcCoverMs > 0) {
          shouldTransfer = dstCoverMs === 0 || srcCoverMs > dstCoverMs;
        } else {
          shouldTransfer = entry.coverMtimeMs > localInfo.mtimeMs;
        }
      }
      if (!shouldTransfer) {
        stats.bookCovers.skipped++;
        continue;
      }

      const isCreated = !localInfo;
      if (dryRun || expectAssetTransfers) {
        if (isCreated) stats.bookCovers.created++;
        else stats.bookCovers.updated++;
      } else {
        stats.bookCovers.skipped++;
      }

      neededBookCovers.push({
        sourceBookKey: entry.bookKey,
        targetBookId: target.id,
        expectedHash: entry.coverHash,
        expectedMtimeMs: entry.coverMtimeMs,
        expectedMime: entry.coverMime ?? null,
        expectedCoverUpdatedAt: entry.coverUpdatedAt ?? null,
      });

      if (dryRun || expectAssetTransfers) {
        pushChange({
          category: 'bookCovers',
          action: isCreated ? 'created' : 'updated',
          label: target.title,
          bookId: target.id,
          detail: isCreated ? 'Cover image' : 'Updated cover image',
        });
      }
    }
  }

  // 15b. Managed Companion EPUBs & Whisper Alignments (manifest diff)
  if (
    (categorySet.has('bookMetadata') || categorySet.has('bookCovers')) &&
    snapshot.bookEbooks &&
    neededBookEbooks
  ) {
    const localEbooks = new Map(
      deps.db
        .select()
        .from(bookEbooks)
        .all()
        .map((e) => [e.bookId, e])
    );
    for (const entry of snapshot.bookEbooks) {
      const matched = bookMap.get(entry.bookKey);
      if (!matched) continue;
      const target = targetBookRowById.get(matched.bookId);
      if (!target) continue;
      const local = localEbooks.get(target.id);
      if (local && local.sha256 === entry.sha256) continue;
      if (local && mode === 'merge' && parseIsoMs(entry.updatedAt) <= parseIsoMs(local.updatedAt)) {
        continue;
      }
      neededBookEbooks.push({
        sourceBookKey: entry.bookKey,
        targetBookId: target.id,
        expectedSha256: entry.sha256,
        expectedFilename: entry.filename,
        expectedUpdatedAt: entry.updatedAt,
      });
    }
  }

  if (
    (categorySet.has('bookMetadata') || categorySet.has('bookCovers')) &&
    snapshot.bookEbookAlignments &&
    neededBookEbookAlignments
  ) {
    const localAlignments = new Map(
      deps.db
        .select()
        .from(bookEbookAlignments)
        .where(eq(bookEbookAlignments.status, 'ready'))
        .all()
        .map((a) => [a.bookId, a])
    );
    for (const entry of snapshot.bookEbookAlignments) {
      const matched = bookMap.get(entry.bookKey);
      if (!matched) continue;
      const target = targetBookRowById.get(matched.bookId);
      if (!target) continue;
      const local = localAlignments.get(target.id);
      if (
        local &&
        local.ebookSha256 === entry.ebookSha256 &&
        mode === 'merge' &&
        parseIsoMs(entry.updatedAt) <= parseIsoMs(local.updatedAt)
      ) {
        continue;
      }
      neededBookEbookAlignments.push({
        sourceBookKey: entry.bookKey,
        targetBookId: target.id,
        expectedEbookSha256: entry.ebookSha256,
        expectedVersionId: entry.versionId,
        expectedWhisperModel: entry.whisperModel ?? null,
        expectedDurationMs: entry.durationMs ?? null,
        expectedUpdatedAt: entry.updatedAt,
      });
    }
  }

  // 16. Author & Series Profiles (bios, portraits manifest diff, series descriptions)
  if (categorySet.has('authorSeriesProfiles') && snapshot.authorSeriesProfiles) {
    const localAuthors = deps.db.select().from(authors).all();
    const authorByNameLower = new Map(localAuthors.map((a) => [a.nameLower, a]));

    for (const srcAuthor of snapshot.authorSeriesProfiles.authors) {
      const target = authorByNameLower.get(srcAuthor.nameLower);
      if (!target) {
        stats.authorSeriesProfiles.unmatched++;
        continue;
      }

      let changed = false;
      const srcUpdatedMs = parseIsoMs(srcAuthor.updatedAt);
      const dstUpdatedMs = parseIsoMs(target.updatedAt);

      const srcBio = srcAuthor.bio ?? null;
      const dstBio = target.bio ?? null;
      if (
        srcBio !== dstBio &&
        ((!dstBio && Boolean(srcBio)) || mode === 'overwrite' || srcUpdatedMs > dstUpdatedMs)
      ) {
        changed = true;
        const isCreated = !dstBio && Boolean(srcBio);
        if (isCreated) stats.authorSeriesProfiles.created++;
        else stats.authorSeriesProfiles.updated++;

        pushChange({
          category: 'authorSeriesProfiles',
          action: isCreated ? 'created' : 'updated',
          label: `Author: ${target.name}`,
          detail: srcBio ? 'Bio' : 'Cleared bio',
        });

        if (!dryRun) {
          deps.db
            .update(authors)
            .set({
              bio: srcBio,
              updatedAt: mode === 'merge' ? srcAuthor.updatedAt : nowIso,
            })
            .where(eq(authors.id, target.id))
            .run();
        }
      }

      if (srcAuthor.imageHash) {
        const localImg = target.imagePath
          ? preinspectedAuthorImages?.has(target.id)
            ? (preinspectedAuthorImages.get(target.id) ?? null)
            : inspectLocalAuthorImage(deps.config.coversDir, target.imagePath, target.imageHash)
          : null;
        if (!localImg || localImg.hash !== srcAuthor.imageHash) {
          const srcMtime = srcAuthor.imageMtimeMs ?? 0;
          if (!localImg || mode === 'overwrite' || srcMtime > localImg.mtimeMs) {
            changed = true;
            const isCreated = !localImg;
            if (dryRun || expectAssetTransfers) {
              if (isCreated) stats.authorSeriesProfiles.created++;
              else stats.authorSeriesProfiles.updated++;
            }

            neededAuthorImages.push({
              sourceAuthorId: srcAuthor.sourceAuthorId,
              authorNameLower: srcAuthor.nameLower,
              targetAuthorId: target.id,
              expectedHash: srcAuthor.imageHash,
              expectedMtimeMs: srcMtime,
            });

            if (dryRun || expectAssetTransfers) {
              pushChange({
                category: 'authorSeriesProfiles',
                action: isCreated ? 'created' : 'updated',
                label: `Author: ${target.name}`,
                detail: 'Portrait image',
              });
            }
          }
        }
      }

      if (!changed) {
        stats.authorSeriesProfiles.skipped++;
      }
    }

    const localSeries = deps.db.select().from(series).all();
    const seriesByNameLower = new Map(localSeries.map((s) => [s.nameLower, s]));

    for (const srcSeries of snapshot.authorSeriesProfiles.series) {
      const target = seriesByNameLower.get(srcSeries.nameLower);
      if (!target) {
        stats.authorSeriesProfiles.unmatched++;
        continue;
      }

      const srcUpdatedMs = parseIsoMs(srcSeries.updatedAt);
      const dstUpdatedMs = parseIsoMs(target.updatedAt);
      const srcDesc = srcSeries.description ?? null;
      const dstDesc = target.description ?? null;
      if (
        srcDesc !== dstDesc &&
        ((!dstDesc && Boolean(srcDesc)) || mode === 'overwrite' || srcUpdatedMs > dstUpdatedMs)
      ) {
        const isCreated = !dstDesc && Boolean(srcDesc);
        if (isCreated) stats.authorSeriesProfiles.created++;
        else stats.authorSeriesProfiles.updated++;

        pushChange({
          category: 'authorSeriesProfiles',
          action: isCreated ? 'created' : 'updated',
          label: `Series: ${target.name}`,
          detail: srcDesc ? 'Description' : 'Cleared description',
        });

        if (!dryRun) {
          deps.db
            .update(series)
            .set({
              description: srcDesc,
              updatedAt: mode === 'merge' ? srcSeries.updatedAt : nowIso,
            })
            .where(eq(series.id, target.id))
            .run();
        }
      } else {
        stats.authorSeriesProfiles.skipped++;
      }
    }
  }

  // 17. Server & Organizer Config
  if (categorySet.has('serverConfig') && snapshot.serverConfig) {
    const safeKeySet = new Set<string>(SAFE_SYNC_APP_SETTING_KEYS);
    const existingSettings = deps.db
      .select()
      .from(appSettings)
      .where(
        inArray(appSettings.key, [
          ...SAFE_SYNC_APP_SETTING_KEYS,
          INBOX_CONFIG_KEY,
          AUDIO_IDENTIFY_SETTINGS_KEY,
        ])
      )
      .all();
    const settingByKey = new Map(existingSettings.map((r) => [r.key, r]));
    const enabledSsoCount = deps.db
      .select({ id: ssoProviders.id })
      .from(ssoProviders)
      .where(eq(ssoProviders.enabled, true))
      .all().length;

    for (const [key, entry] of Object.entries(snapshot.serverConfig.appSettings)) {
      if (!safeKeySet.has(key)) continue;
      let parsedValue: unknown;
      try {
        parsedValue = JSON.parse(entry.valueJson);
      } catch {
        stats.serverConfig.skipped++;
        continue;
      }
      if (key === 'disable_local_login' && parsedValue === true && enabledSsoCount === 0) {
        stats.serverConfig.skipped++;
        continue;
      }
      const existing = settingByKey.get(key);
      if (existing && existing.valueJson === entry.valueJson) {
        stats.serverConfig.skipped++;
        continue;
      }
      const srcMs = parseIsoMs(entry.updatedAt);
      const dstMs = parseIsoMs(existing?.updatedAt);
      if (existing && mode === 'merge' && srcMs <= dstMs) {
        stats.serverConfig.skipped++;
        continue;
      }

      const isCreated = !existing;
      if (isCreated) stats.serverConfig.created++;
      else stats.serverConfig.updated++;

      pushChange({
        category: 'serverConfig',
        action: isCreated ? 'created' : 'updated',
        label: `Setting: ${key}`,
      });

      if (!dryRun) {
        const nextUpdatedAt = mode === 'merge' ? entry.updatedAt : nowIso;
        deps.db
          .insert(appSettings)
          .values({ key, valueJson: entry.valueJson, updatedAt: nextUpdatedAt })
          .onConflictDoUpdate({
            target: appSettings.key,
            set: { valueJson: entry.valueJson, updatedAt: nextUpdatedAt },
          })
          .run();
      }
    }

    if (snapshot.serverConfig.audioIdentifySettings) {
      const srcAudioId = snapshot.serverConfig.audioIdentifySettings;
      const existingAudioIdRow = settingByKey.get(AUDIO_IDENTIFY_SETTINGS_KEY);
      let existingParsed: Record<string, unknown> = {};
      if (existingAudioIdRow) {
        try {
          existingParsed = JSON.parse(existingAudioIdRow.valueJson) as Record<string, unknown>;
        } catch {
          existingParsed = {};
        }
      }

      let safeOpenaiBaseUrl =
        typeof existingParsed.openaiBaseUrl === 'string' && existingParsed.openaiBaseUrl.trim()
          ? existingParsed.openaiBaseUrl.trim()
          : 'https://api.openai.com/v1';
      try {
        validateAudioIdentifyBaseUrlSyntax(srcAudioId.openaiBaseUrl);
        safeOpenaiBaseUrl = srcAudioId.openaiBaseUrl.trim();
      } catch (err) {
        console.warn(
          '[user-data-sync-catalog] Ignoring unsafe openaiBaseUrl from sync snapshot:',
          err instanceof Error ? err.message : String(err)
        );
      }

      const mergedAudioId = {
        ...existingParsed,
        enabled: Boolean(existingParsed.enabled),
        apiKeyEncrypted:
          typeof existingParsed.apiKeyEncrypted === 'string'
            ? existingParsed.apiKeyEncrypted
            : null,
        provider: srcAudioId.provider,
        geminiModel: srcAudioId.geminiModel,
        openaiBaseUrl: safeOpenaiBaseUrl,
        openaiModel: srcAudioId.openaiModel,
        introSeconds: Math.max(15, Math.min(180, Math.round(srcAudioId.introSeconds))),
        outroSeconds: Math.max(0, Math.min(120, Math.round(srcAudioId.outroSeconds))),
        autoFallbackInInbox: srcAudioId.autoFallbackInInbox,
      };
      const nextJson = JSON.stringify(mergedAudioId);
      const srcMs = parseIsoMs(srcAudioId.updatedAt);
      const dstMs = parseIsoMs(existingAudioIdRow?.updatedAt);

      if (existingAudioIdRow && existingAudioIdRow.valueJson === nextJson) {
        stats.serverConfig.skipped++;
      } else if (existingAudioIdRow && mode === 'merge' && srcMs <= dstMs) {
        stats.serverConfig.skipped++;
      } else {
        const isCreated = !existingAudioIdRow;
        if (isCreated) stats.serverConfig.created++;
        else stats.serverConfig.updated++;

        pushChange({
          category: 'serverConfig',
          action: isCreated ? 'created' : 'updated',
          label: 'Audio Identify Settings',
        });

        if (!dryRun) {
          const nextUpdatedAt = mode === 'merge' ? srcAudioId.updatedAt : nowIso;
          deps.db
            .insert(appSettings)
            .values({
              key: AUDIO_IDENTIFY_SETTINGS_KEY,
              valueJson: nextJson,
              updatedAt: nextUpdatedAt,
            })
            .onConflictDoUpdate({
              target: appSettings.key,
              set: { valueJson: nextJson, updatedAt: nextUpdatedAt },
            })
            .run();
        }
      }
    }

    const allLibs = deps.db.select().from(libraries).all();
    const libByNameLower = new Map(allLibs.map((l) => [l.name.trim().toLowerCase(), l]));

    // Inbox non-path settings
    if (snapshot.serverConfig.inboxSettings) {
      const srcInbox = snapshot.serverConfig.inboxSettings;
      const existingInboxRow = settingByKey.get(INBOX_CONFIG_KEY);
      let existingParsed: Record<string, unknown> = {};
      if (existingInboxRow) {
        try {
          existingParsed = JSON.parse(existingInboxRow.valueJson) as Record<string, unknown>;
        } catch {
          existingParsed = {};
        }
      }

      const mappedDefaultLibId = srcInbox.defaultLibraryName
        ? (libByNameLower.get(srcInbox.defaultLibraryName.trim().toLowerCase())?.id ??
          (typeof existingParsed.defaultLibraryId === 'string'
            ? existingParsed.defaultLibraryId
            : null))
        : null;
      const mappedRules = srcInbox.routingRules
        .map((r) => {
          const lib = libByNameLower.get(r.libraryName.trim().toLowerCase());
          if (!lib) return null;
          return {
            id: r.id,
            libraryId: lib.id,
            field: r.field,
            pattern: r.pattern,
            enabled: r.enabled,
          };
        })
        .filter((r): r is NonNullable<typeof r> => r !== null);

      const { writeSidecar: _legacyWriteSidecar, ...existingRest } = existingParsed;
      const mergedInbox = {
        ...existingRest,
        // Always preserve local machine's inboxPath (including explicit null)
        inboxPath:
          existingParsed.inboxPath === null
            ? null
            : typeof existingParsed.inboxPath === 'string'
              ? existingParsed.inboxPath
              : '',
        defaultLibraryId: mappedDefaultLibId,
        audibleRegion: srcInbox.audibleRegion,
        autoQuickMatch: srcInbox.autoQuickMatch,
        excludeTranslators: srcInbox.excludeTranslators,
        analyzeLoudness: srcInbox.analyzeLoudness,
        routingRules: mappedRules,
      };
      const nextJson = JSON.stringify(mergedInbox);
      const srcMs = parseIsoMs(srcInbox.updatedAt);
      const dstMs = parseIsoMs(existingInboxRow?.updatedAt);

      if (existingInboxRow && existingInboxRow.valueJson === nextJson) {
        stats.serverConfig.skipped++;
      } else if (existingInboxRow && mode === 'merge' && srcMs <= dstMs) {
        stats.serverConfig.skipped++;
      } else {
        const isCreated = !existingInboxRow;
        if (isCreated) stats.serverConfig.created++;
        else stats.serverConfig.updated++;

        pushChange({
          category: 'serverConfig',
          action: isCreated ? 'created' : 'updated',
          label: 'Inbox Settings',
        });

        if (!dryRun) {
          const nextUpdatedAt = mode === 'merge' ? srcInbox.updatedAt : nowIso;
          deps.db
            .insert(appSettings)
            .values({ key: INBOX_CONFIG_KEY, valueJson: nextJson, updatedAt: nextUpdatedAt })
            .onConflictDoUpdate({
              target: appSettings.key,
              set: { valueJson: nextJson, updatedAt: nextUpdatedAt },
            })
            .run();
        }
      }
    }

    // Library configs (icon, displayOrder, nullable organizationConfigJson)
    // Note: usePathFallback is now a global app_setting ('scan_use_path_fallback').
    const srcLibConfigs: PortableLibraryConfig[] =
      snapshot.serverConfig.libraryConfigs && snapshot.serverConfig.libraryConfigs.length > 0
        ? snapshot.serverConfig.libraryConfigs
        : snapshot.serverConfig.libraryOrganizerConfigs.map((c) => ({
            libraryName: c.libraryName,
            organizationConfigJson: c.organizationConfigJson,
            updatedAt: c.updatedAt,
          }));

    for (const libCfg of srcLibConfigs) {
      const targetLib = libByNameLower.get(libCfg.libraryName.trim().toLowerCase());
      if (!targetLib) {
        stats.serverConfig.unmatched++;
        continue;
      }
      const nextIcon = libCfg.icon ?? targetLib.icon;
      const nextDisplayOrder =
        libCfg.displayOrder !== undefined ? libCfg.displayOrder : targetLib.displayOrder;
      const nextOrgJson =
        libCfg.organizationConfigJson !== undefined
          ? libCfg.organizationConfigJson
          : targetLib.organizationConfigJson;

      const differs =
        targetLib.icon !== nextIcon ||
        targetLib.displayOrder !== nextDisplayOrder ||
        (targetLib.organizationConfigJson ?? null) !== (nextOrgJson ?? null);
      if (!differs) {
        stats.serverConfig.skipped++;
        continue;
      }
      const srcMs = parseIsoMs(libCfg.updatedAt);
      const dstMs = parseIsoMs(targetLib.updatedAt);
      // Only bypass the timestamp guard when bootstrapping a freshly created, never-edited target
      // library; if the target library was explicitly updated later (e.g. clearing custom
      // organization back to server default), an older source must not re-populate it in merge mode.
      const isUneditedTarget = targetLib.updatedAt === targetLib.createdAt;
      const onlyPopulatingOrg =
        isUneditedTarget && !targetLib.organizationConfigJson && Boolean(nextOrgJson);
      if (!onlyPopulatingOrg && mode === 'merge' && srcMs <= dstMs) {
        stats.serverConfig.skipped++;
        continue;
      }

      const isCreated = !targetLib.organizationConfigJson && Boolean(nextOrgJson);
      if (isCreated) stats.serverConfig.created++;
      else stats.serverConfig.updated++;

      pushChange({
        category: 'serverConfig',
        action: isCreated ? 'created' : 'updated',
        label: `Library Config: ${targetLib.name}`,
      });

      if (!dryRun) {
        deps.db
          .update(libraries)
          .set({
            icon: nextIcon,
            displayOrder: nextDisplayOrder,
            organizationConfigJson: nextOrgJson ?? null,
            updatedAt: mode === 'merge' ? libCfg.updatedAt : nowIso,
          })
          .where(eq(libraries.id, targetLib.id))
          .run();
      }
    }
  }
}
