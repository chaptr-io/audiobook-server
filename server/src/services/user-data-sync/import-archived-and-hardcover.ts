import { eq, or } from 'drizzle-orm';
import {
  archivedBookBookmarks,
  archivedBookCollections,
  archivedBookProgress,
  archivedReadingProgress,
  archivedUserBookRatings,
  archivedUserHardcoverBooks,
  collections,
  userHardcoverBooks,
  userHardcoverSettings,
} from '../../db/schema';
import { generateId } from '../../lib/crypto';
import type { ImportExtendedContext } from '../user-data-sync-catalog';
import { parseIsoMs } from './book-matching';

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

export function importArchivedUserDataCategory(ctx: ImportExtendedContext): void {
  const { deps, userId, mode, dryRun, categorySet, snapshot, stats, pushChange } = ctx;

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
              ebookFilename: entry.ebookFilename ?? null,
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
                ebookFilename: entry.ebookFilename ?? null,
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
}

export function importHardcoverMappingsCategory(ctx: ImportExtendedContext): void {
  const {
    deps,
    userId,
    mode,
    dryRun,
    nowIso,
    categorySet,
    snapshot,
    bookMap,
    targetBookTitleById,
    stats,
    pushChange,
  } = ctx;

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
}
