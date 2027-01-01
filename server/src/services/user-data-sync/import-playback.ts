import { and, asc, desc, eq, inArray, isNull } from 'drizzle-orm';
import {
  bookmarks,
  bookVersions,
  chapters,
  listeningSessions,
  playbackPositionHistory,
  progress,
} from '../../db/schema';
import { generateId } from '../../lib/crypto';
import { chunkArray, queryInChunks } from '../../lib/sql-chunks';
import type { PortablePreferredVersion } from '../user-data-sync-schemas';
import { parseIsoMs } from './book-matching';
import { formatPosBrief, type ImportCoreContext } from './import-core-context';

export function importBookProgressCategory(ctx: ImportCoreContext): void {
  const {
    deps,
    userId,
    mode,
    dryRun,
    categorySet,
    snapshot,
    bookMap,
    targetBookTitleById,
    targetTracks,
    resolveTrackId,
    resolveCrossEditionPosition,
    stats,
    pushChange,
  } = ctx;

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
}

export function importListeningSessionsCategory(ctx: ImportCoreContext): void {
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
          label: (matched ? targetBookTitleById.get(matched.bookId) : undefined) ?? entry.bookTitle,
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
}

export function importBookmarksCategory(ctx: ImportCoreContext): void {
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
    resolveTrackId,
    resolveCrossEditionPosition,
    stats,
    pushChange,
  } = ctx;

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
          targetBookTitleById.get(matched.bookId) ?? snapshot.books[entry.bookKey]?.title ?? 'Book',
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
}

export function importPlaybackHistoryCategory(ctx: ImportCoreContext): void {
  const {
    deps,
    userId,
    mode,
    dryRun,
    categorySet,
    snapshot,
    bookMap,
    targetBookTitleById,
    resolveTrackId,
    resolveCrossEditionPosition,
    stats,
    pushChange,
  } = ctx;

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
      if (mode === 'merge' && ((entry.id && existingIds.has(entry.id)) || existingKeys.has(key))) {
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
            and(eq(playbackPositionHistory.userId, userId), eq(playbackPositionHistory.bookId, bId))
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
}
