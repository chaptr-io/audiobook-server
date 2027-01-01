import { and, eq, inArray, or } from 'drizzle-orm';
import { collectionBooks, collections, userPreferences } from '../../db/schema';
import { generateId } from '../../lib/crypto';
import {
  buildPreferencesRow,
  HOME_ALL_LIBRARIES_SECTION_IDS,
  serializePreferences,
  type UpdatePreferencesBody,
} from '../../lib/preferences-normalizers';
import { parseIsoMs } from './book-matching';
import {
  diffPreferenceKeys,
  type ImportCoreContext,
  type SerializedPreferencesPayload,
} from './import-core-context';

export function importCollectionsCategory(ctx: ImportCoreContext): void {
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
    stats,
    pushChange,
    collectionIdRemap,
    validTargetCollectionIds,
  } = ctx;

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
  for (const c of visibleCols) validTargetCollectionIds.add(c.id);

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
        (srcCol.id ? existingColById.get(srcCol.id) : undefined) ?? existingColByName.get(normName);

      const isSmartSrc = Boolean(srcCol.isSmart && srcCol.smartRules);
      const smartRulesJsonSrc = isSmartSrc ? JSON.stringify(srcCol.smartRules) : null;

      const matchedBooksForCol: Array<{ bookId: string; sortOrder: number; addedAt: string }> = [];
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
}

export function importPreferencesCategory(
  ctx: ImportCoreContext
): SerializedPreferencesPayload | null {
  const {
    deps,
    userId,
    mode,
    dryRun,
    nowIso,
    categorySet,
    snapshot,
    stats,
    pushChange,
    collectionIdRemap,
    validTargetCollectionIds,
  } = ctx;
  let updatedPreferencesPayload: SerializedPreferencesPayload | null = null;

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

  return updatedPreferencesPayload;
}
