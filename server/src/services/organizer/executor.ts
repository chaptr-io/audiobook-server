import type { Database } from 'bun:sqlite';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { eq } from 'drizzle-orm';
import type { AppDatabase } from '../../db';
import { books } from '../../db/schema';
import { getWriteSidecarCover } from '../../lib/app-settings';
import { isAbortError } from '../../lib/ffprobe';
import { findExistingSidecarCoverPath } from '../../lib/image-info';
import {
  isEmptyDir,
  normalizeRelPosix,
  pathsOverlapCaseInsensitive,
  resolveCoverPath,
} from '../../lib/path-safety';
import { writeSidecarCoverFromBytesOrCacheAsync } from '../../lib/sidecar';
import { buildItemDetails } from '../batch/result-details';
import type { MetadataEmbedder } from '../embedder';
import type { BatchJobItemResult } from '../events';
import { updateBookAndTracksInDb } from './db-update';
import { cleanupEmptyAncestorDirs, movePathSafe } from './fs-ops';
import { executeSingleBookMove, type OrganizeMoveOverrideSource } from './single-move';
import { stageBookFolderToTemp } from './staging';
import type {
  InternalOrganizePlan,
  OrganizeBookPlanItem,
  OrganizeBookProgressUpdate,
} from './types';

export { executeSingleBookMove } from './single-move';

/**
 * Executes an approved organize plan using topological dependency ordering and
 * temporary staging to break path-swap cycles, reporting per-book progress and
 * honoring AbortSignal cancellation between units of work.
 */
function buildOrganizeItemDetails(item: OrganizeBookPlanItem) {
  return buildItemDetails([
    item.currentRelativePath && {
      label: 'From',
      value: item.currentRelativePath,
      mono: true,
      fullWidth: true,
    },
    item.targetRelativePath && {
      label: 'To',
      value: item.targetRelativePath,
      mono: true,
      fullWidth: true,
    },
    item.libraryChanged && { label: 'Library move', value: 'Yes' },
    item.trackRenameCount > 0 && {
      label: 'Tracks renamed',
      value: String(item.trackRenameCount),
    },
    item.warnings.length > 0 && {
      label: 'Warnings',
      value: item.warnings.join('; '),
      tone: 'warning',
      fullWidth: true,
    },
  ]);
}

export async function executeOrganizePlan(params: {
  db: AppDatabase;
  sqlite: Database;
  embedder: MetadataEmbedder;
  coversDir?: string;
  internalPlan: InternalOrganizePlan;
  selectedBookIds?: ReadonlySet<string>;
  signal?: AbortSignal;
  onStartBook: (bookId: string, title: string) => void;
  onBookProgress?: (bookId: string, update: OrganizeBookProgressUpdate) => void;
  onFinishBook: (result: BatchJobItemResult) => void;
}): Promise<{ cancelled: boolean; succeededCount: number; modifiedLibraryIds: Set<string> }> {
  const {
    db,
    sqlite,
    embedder,
    coversDir,
    internalPlan,
    selectedBookIds,
    signal,
    onStartBook,
    onBookProgress,
    onFinishBook,
  } = params;

  const movableItems: OrganizeBookPlanItem[] = [];
  const deselectedIds = new Set<string>();

  for (const item of internalPlan.plan.items) {
    if (item.status !== 'move') continue;
    if (selectedBookIds && !selectedBookIds.has(item.bookId)) {
      deselectedIds.add(item.bookId);
      continue;
    }
    movableItems.push(item);
  }

  // If the admin deselected some books from the preview, ensure remaining books
  // don't try to move into a path occupied by a deselected stationary book.
  if (deselectedIds.size > 0) {
    const deselectedItems = internalPlan.plan.items.filter((it) => deselectedIds.has(it.bookId));
    const filtered: OrganizeBookPlanItem[] = [];
    for (const item of movableItems) {
      const blockedByDeselected = deselectedItems.find(
        (d) =>
          d.folderId === item.targetFolderId &&
          d.folderFullPath === item.targetFolderFullPath &&
          pathsOverlapCaseInsensitive(item.targetRelativePath, d.currentRelativePath)
      );
      if (blockedByDeselected) {
        const orgDetails = buildOrganizeItemDetails(item);
        onStartBook(item.bookId, item.title);
        onFinishBook({
          bookId: item.bookId,
          title: item.title,
          status: 'skipped',
          message: `Skipped: destination occupied by deselected book "${blockedByDeselected.title}"`,
          ...(orgDetails ? { details: orgDetails } : {}),
        });
      } else {
        filtered.push(item);
      }
    }
    movableItems.length = 0;
    movableItems.push(...filtered);
  }

  // Build dependency graph: A depends on B if A's target path overlaps B's source path in the same folder root
  const byId = new Map(movableItems.map((it) => [it.bookId, it]));
  const dependents = new Map<string, Set<string>>(); // B -> set of A that wait on B
  const inDegree = new Map<string, number>();

  for (const item of movableItems) {
    dependents.set(item.bookId, new Set());
    inDegree.set(item.bookId, 0);
  }

  interface IndexedSourceItem {
    item: OrganizeBookPlanItem;
    currentLower: string;
  }
  const sourceByFolderKey = new Map<string, IndexedSourceItem[]>();
  const sourceByFolderAndLower = new Map<string, Map<string, IndexedSourceItem[]>>();
  for (const b of movableItems) {
    const key = `${b.folderId ?? ''}::${b.folderFullPath}`;
    const currentLower = normalizeRelPosix(b.currentRelativePath).toLowerCase();
    const entry: IndexedSourceItem = { item: b, currentLower };
    const list = sourceByFolderKey.get(key) ?? [];
    list.push(entry);
    sourceByFolderKey.set(key, list);

    let lowerMap = sourceByFolderAndLower.get(key);
    if (!lowerMap) {
      lowerMap = new Map();
      sourceByFolderAndLower.set(key, lowerMap);
    }
    const bucket = lowerMap.get(currentLower) ?? [];
    bucket.push(entry);
    lowerMap.set(currentLower, bucket);
  }
  for (const list of sourceByFolderKey.values()) {
    list.sort((x, y) =>
      x.currentLower < y.currentLower ? -1 : x.currentLower > y.currentLower ? 1 : 0
    );
  }

  const lowerBoundSource = (list: readonly IndexedSourceItem[], target: string): number => {
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (list[mid]!.currentLower < target) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    return lo;
  };

  for (const a of movableItems) {
    const dstKey = `${a.targetFolderId ?? ''}::${a.targetFolderFullPath}`;
    const srcList = sourceByFolderKey.get(dstKey);
    const lowerMap = sourceByFolderAndLower.get(dstKey);
    if (!srcList || !lowerMap) continue;

    const targetLower = normalizeRelPosix(a.targetRelativePath).toLowerCase();
    const matchedIds = new Set<string>();
    const addMatch = (b: OrganizeBookPlanItem) => {
      if (b.bookId === a.bookId || matchedIds.has(b.bookId)) return;
      matchedIds.add(b.bookId);
      dependents.get(b.bookId)!.add(a.bookId);
      inDegree.set(a.bookId, (inDegree.get(a.bookId) ?? 0) + 1);
    };

    // Exact match
    for (const entry of lowerMap.get(targetLower) ?? []) {
      addMatch(entry.item);
    }
    // Ancestors of targetLower
    if (targetLower !== '') {
      for (const entry of lowerMap.get('') ?? []) {
        addMatch(entry.item);
      }
      let slashIdx = targetLower.indexOf('/');
      while (slashIdx !== -1) {
        for (const entry of lowerMap.get(targetLower.slice(0, slashIdx)) ?? []) {
          addMatch(entry.item);
        }
        slashIdx = targetLower.indexOf('/', slashIdx + 1);
      }
    }
    // Descendants of targetLower
    const descPrefix = targetLower ? `${targetLower}/` : '';
    const startIdx = descPrefix ? lowerBoundSource(srcList, descPrefix) : 0;
    for (let idx = startIdx; idx < srcList.length; idx++) {
      const entry = srcList[idx]!;
      if (descPrefix && !entry.currentLower.startsWith(descPrefix)) break;
      addMatch(entry.item);
    }
  }

  // Kahn's topological queue
  const queue: string[] = [];
  for (const item of movableItems) {
    if ((inDegree.get(item.bookId) ?? 0) === 0) {
      queue.push(item.bookId);
    }
  }

  const processed = new Set<string>();
  const modifiedLibraryIds = new Set<string>();
  let succeededCount = 0;
  let cancelled = false;

  const runBook = async (
    item: OrganizeBookPlanItem,
    overrideSource?: OrganizeMoveOverrideSource,
    ignoreAbort = false
  ) => {
    onStartBook(item.bookId, item.title);
    onBookProgress?.(item.bookId, {
      stage: item.libraryChanged ? 'Moving to library' : 'Moving files',
      currentFile: null,
      transferredBytes: null,
      totalBytes: null,
      transferBytesPerSec: null,
      bookFraction: 0,
    });
    try {
      const outcome = await executeSingleBookMove({
        db,
        sqlite,
        embedder,
        item,
        cleanEmptyFolders: internalPlan.cleanEmptyFoldersByBookId.get(item.bookId) ?? true,
        srcHasNestedOtherBooks:
          internalPlan.srcHasNestedOtherBooksByBookId.get(item.bookId) ?? false,
        signal: ignoreAbort ? undefined : signal,
        moveOptions: onBookProgress
          ? {
              onTransferProgress: (p) => {
                onBookProgress(item.bookId, {
                  stage: 'Copying files',
                  currentFile: p.currentFile,
                  transferredBytes: p.transferredBytes,
                  totalBytes: p.totalBytes,
                  transferBytesPerSec: p.bytesPerSec,
                  bookFraction:
                    p.totalBytes > 0 ? Math.min(0.99, p.transferredBytes / p.totalBytes) : 0,
                });
              },
            }
          : undefined,
        overrideSource,
      });
      if (outcome.status === 'succeeded') {
        succeededCount++;
        if (coversDir && getWriteSidecarCover(db)) {
          const movedBook = db
            .select({ coverPath: books.coverPath, relativePath: books.relativePath })
            .from(books)
            .where(eq(books.id, item.bookId))
            .get();
          if (
            movedBook?.coverPath &&
            !findExistingSidecarCoverPath(item.targetFolderFullPath, movedBook.relativePath)
          ) {
            const safeCachedCoverPath = resolveCoverPath(coversDir, movedBook.coverPath);
            if (safeCachedCoverPath) {
              await writeSidecarCoverFromBytesOrCacheAsync({
                audiobooksDir: item.targetFolderFullPath,
                bookRelativePath: movedBook.relativePath,
                cachedCoverPath: safeCachedCoverPath,
              });
            }
          }
        }
        if (item.libraryId) modifiedLibraryIds.add(item.libraryId);
        if (item.targetLibraryId) modifiedLibraryIds.add(item.targetLibraryId);
      }
      const orgDetails = buildOrganizeItemDetails(item);
      onFinishBook({
        bookId: item.bookId,
        title: item.title,
        status: outcome.status,
        message: outcome.message,
        ...(orgDetails ? { details: orgDetails } : {}),
      });
      return outcome.status === 'succeeded';
    } catch (err) {
      if (isAbortError(err) || signal?.aborted) {
        cancelled = true;
        return false;
      }
      const orgDetails = buildOrganizeItemDetails(item);
      onFinishBook({
        bookId: item.bookId,
        title: item.title,
        status: 'failed',
        message: err instanceof Error ? err.message : String(err),
        ...(orgDetails ? { details: orgDetails } : {}),
      });
      return false;
    }
  };

  // Drain acyclic ready nodes, breaking any remaining swap cycles via temp staging
  const stagedOverrides = new Map<string, OrganizeMoveOverrideSource>();

  while (processed.size < movableItems.length) {
    // Yield to the event loop between books so streaming, SSE, and cancel requests stay responsive
    await new Promise<void>((resolveTick) => setTimeout(resolveTick, 0));

    if (signal?.aborted) {
      cancelled = true;
      break;
    }

    if (queue.length > 0) {
      const bookId = queue.shift()!;
      if (processed.has(bookId)) continue;
      processed.add(bookId);

      const item = byId.get(bookId)!;
      await runBook(item, stagedOverrides.get(bookId));
      stagedOverrides.delete(bookId);
      if (cancelled) {
        break;
      }

      for (const depId of dependents.get(bookId) ?? []) {
        const nextDeg = (inDegree.get(depId) ?? 1) - 1;
        inDegree.set(depId, nextDeg);
        if (nextDeg === 0 && !processed.has(depId)) {
          queue.push(depId);
        }
      }
      continue;
    }

    // Remaining unprocessed nodes contain at least one dependency cycle (e.g. Book 1 <-> Book 2 swap).
    // Pick an unstaged node that actually blocks at least one other unprocessed node.
    const cycleBreaker = movableItems.find(
      (it) =>
        !processed.has(it.bookId) &&
        !stagedOverrides.has(it.bookId) &&
        Array.from(dependents.get(it.bookId) ?? []).some((depId) => !processed.has(depId))
    );
    if (!cycleBreaker) {
      // Fallback safety: break out for any remaining unprocessed node to guarantee termination
      const fallback = movableItems.find((it) => !processed.has(it.bookId));
      if (!fallback) break;
      processed.add(fallback.bookId);
      await runBook(fallback, stagedOverrides.get(fallback.bookId));
      stagedOverrides.delete(fallback.bookId);
      continue;
    }

    try {
      const staged = await stageBookFolderToTemp(
        db,
        sqlite,
        cycleBreaker,
        internalPlan.srcHasNestedOtherBooksByBookId.get(cycleBreaker.bookId) ?? false,
        signal ? { signal } : undefined
      );
      stagedOverrides.set(cycleBreaker.bookId, {
        currentRelativePath: staged.stagedBookRel,
        currentPathKind: staged.stagedPathKind,
        tracks: staged.stagedTracks,
        originalSourceDirForCleanup: dirname(
          resolve(cycleBreaker.folderFullPath, cycleBreaker.currentRelativePath)
        ),
        movedToTemp: staged.movedToTemp,
        explicitAltMoves: staged.explicitAltMoves,
      });

      // Its original path is now vacated — release all dependents waiting on cycleBreaker!
      for (const depId of dependents.get(cycleBreaker.bookId) ?? []) {
        const nextDeg = (inDegree.get(depId) ?? 1) - 1;
        inDegree.set(depId, nextDeg);
        if (nextDeg === 0 && !processed.has(depId)) {
          queue.push(depId);
        }
      }

      // If cycleBreaker itself now has 0 inDegree, enqueue it too
      if ((inDegree.get(cycleBreaker.bookId) ?? 0) === 0) {
        queue.push(cycleBreaker.bookId);
      }
    } catch (err) {
      // Failed to stage cycle breaker — mark it failed and skip cycle release
      processed.add(cycleBreaker.bookId);
      const cycleDetails = buildOrganizeItemDetails(cycleBreaker);
      onStartBook(cycleBreaker.bookId, cycleBreaker.title);
      onFinishBook({
        bookId: cycleBreaker.bookId,
        title: cycleBreaker.title,
        status: 'failed',
        message: err instanceof Error ? err.message : String(err),
        ...(cycleDetails ? { details: cycleDetails } : {}),
      });
      for (const depId of dependents.get(cycleBreaker.bookId) ?? []) {
        const nextDeg = (inDegree.get(depId) ?? 1) - 1;
        inDegree.set(depId, nextDeg);
        if (nextDeg === 0 && !processed.has(depId)) {
          queue.push(depId);
        }
      }
    }
  }

  // If cancellation happened while a cycle-breaker book was staged in a temp directory,
  // try moving it to its target first; if the target is still occupied (e.g. another cycle
  // member wasn't moved due to cancellation), roll it back to its original source path
  // so nothing stays stranded in `__org-tmp-*`.
  for (const [bookId, override] of stagedOverrides.entries()) {
    if (!processed.has(bookId)) {
      const item = byId.get(bookId);
      if (item) {
        processed.add(bookId);
        const origFolderRoot = resolve(item.folderFullPath);
        const origAbs = resolve(origFolderRoot, item.currentRelativePath);
        const targetAbs = resolve(item.targetFolderFullPath, item.targetRelativePath);
        const targetOccupied = existsSync(targetAbs) && !isEmptyDir(targetAbs);
        if (targetOccupied) {
          try {
            const stagedAbs = resolve(origFolderRoot, override.currentRelativePath);
            if (override.movedToTemp && override.movedToTemp.length > 0) {
              // Standalone single-file or nested-siblings book: reverse individual file/version moves
              for (let i = override.movedToTemp.length - 1; i >= 0; i--) {
                const m = override.movedToTemp[i]!;
                if (existsSync(m.to) && !existsSync(m.from)) {
                  mkdirSync(dirname(m.from), { recursive: true });
                  await movePathSafe(m.to, m.from);
                }
              }
              cleanupEmptyAncestorDirs(stagedAbs, origFolderRoot);
              const reverseAltMoves = override.explicitAltMoves?.map((a) => ({
                versionId: a.versionId,
                oldSubdir: a.newSubdir,
                newSubdir: a.oldSubdir,
              }));
              updateBookAndTracksInDb(
                db,
                sqlite,
                item.bookId,
                item.currentRelativePath,
                item.tracks.map((t) => ({
                  trackId: t.trackId,
                  oldRelPath:
                    override.tracks.find((s) => s.trackId === t.trackId)?.currentRelativePath ??
                    t.currentRelativePath,
                  newRelPath: t.currentRelativePath,
                  newFilename: t.currentFilename,
                  absPath: resolve(origFolderRoot, t.currentRelativePath),
                })),
                undefined,
                reverseAltMoves && reverseAltMoves.length > 0
                  ? { explicitAlternateVersionMoves: reverseAltMoves }
                  : { rewriteNonPrimaryVersions: false }
              );
              continue;
            } else if (!existsSync(origAbs)) {
              mkdirSync(dirname(origAbs), { recursive: true });
              await movePathSafe(stagedAbs, origAbs);
              updateBookAndTracksInDb(
                db,
                sqlite,
                item.bookId,
                item.currentRelativePath,
                item.tracks.map((t) => ({
                  trackId: t.trackId,
                  oldRelPath:
                    override.tracks.find((s) => s.trackId === t.trackId)?.currentRelativePath ??
                    t.currentRelativePath,
                  newRelPath: t.currentRelativePath,
                  newFilename: t.currentFilename,
                  absPath: resolve(origFolderRoot, t.currentRelativePath),
                }))
              );
              continue;
            }
          } catch {
            // Fall through to runBook attempt
          }
        }
        await runBook(item, override, true);
      }
    }
  }

  return { cancelled, succeededCount, modifiedLibraryIds };
}
