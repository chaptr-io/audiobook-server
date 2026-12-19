import type { Database } from 'bun:sqlite';
import { rmSync } from 'node:fs';
import { eq, inArray } from 'drizzle-orm';
import type { AppConfig } from '../config';
import type { AppDatabase } from '../db';
import { authors, bookAuthors, bookNarrators, narrators } from '../db/schema';
import { resolveAuthorImageFullPath, syncBookSidecars } from '../routes/browse/shared';
import { recordActivity } from './activity-log';
import { buildItemDetails, formatTruncatedList } from './batch/result-details';
import type { BatchJobHost } from './batch/runners/host';
import type { BookHistoryActor } from './book-history';
import type { BatchJobState } from './events';
import { refreshBookSummaries } from './relations';

export class MergeEntityError extends Error {
  constructor(
    message: string,
    public readonly status: 400 | 404
  ) {
    super(message);
    this.name = 'MergeEntityError';
  }
}

export interface MergeEntityContext {
  db: AppDatabase;
  sqlite: Database;
  config: AppConfig;
}

export interface AuthorMergeGroupInput {
  targetAuthorId: string;
  sourceAuthorIds: string[];
}

export interface AuthorMergeGroupResult {
  targetAuthorId: string;
  targetAuthorName: string;
  mergedAuthorIds: string[];
  affectedBookCount: number;
}

export interface NarratorMergeGroupInput {
  targetNarratorId: string;
  sourceNarratorIds: string[];
}

export interface NarratorMergeGroupResult {
  targetNarratorId: string;
  targetNarratorName: string;
  mergedNarratorIds: string[];
  affectedBookCount: number;
}

export function mergeAuthorGroup(
  ctx: MergeEntityContext,
  input: AuthorMergeGroupInput,
  options?: { actor?: BookHistoryActor | null; recordActivityEntry?: boolean }
): AuthorMergeGroupResult {
  const sourceIds = Array.from(new Set(input.sourceAuthorIds));
  if (sourceIds.length === 0) {
    throw new MergeEntityError('At least one source author is required', 400);
  }
  if (sourceIds.includes(input.targetAuthorId)) {
    throw new MergeEntityError('Target author cannot also be a source author', 400);
  }

  const target = ctx.db.select().from(authors).where(eq(authors.id, input.targetAuthorId)).get();
  if (!target) {
    throw new MergeEntityError('Target author not found', 404);
  }

  const sources = ctx.db.select().from(authors).where(inArray(authors.id, sourceIds)).all();
  if (sources.length !== sourceIds.length) {
    throw new MergeEntityError('One or more source authors were not found', 404);
  }

  const nowIso = new Date().toISOString();
  let affectedBookIds: string[] = [];
  const unusedImagePaths: string[] = [];

  const tx = ctx.sqlite.transaction(() => {
    let nextBio = target.bio;
    let nextImagePath = target.imagePath;
    let nextImageHash = target.imageHash;
    let adoptedImagePath: string | null = null;

    for (const src of sources) {
      if (!nextBio?.trim() && src.bio?.trim()) {
        nextBio = src.bio;
      }
      if (!nextImagePath && src.imagePath) {
        nextImagePath = src.imagePath;
        nextImageHash = src.imageHash;
        adoptedImagePath = src.imagePath;
      } else if (src.imagePath && src.imagePath !== adoptedImagePath) {
        unusedImagePaths.push(src.imagePath);
      }
    }

    const targetBookLinks = new Set(
      ctx.db
        .select({ bookId: bookAuthors.bookId })
        .from(bookAuthors)
        .where(eq(bookAuthors.authorId, target.id))
        .all()
        .map((r) => r.bookId)
    );

    const sourceLinks = ctx.db
      .select({
        bookId: bookAuthors.bookId,
        authorId: bookAuthors.authorId,
        position: bookAuthors.position,
      })
      .from(bookAuthors)
      .where(inArray(bookAuthors.authorId, sourceIds))
      .all();

    const affectedSet = new Set<string>();
    for (const link of sourceLinks) {
      affectedSet.add(link.bookId);
      if (!targetBookLinks.has(link.bookId)) {
        ctx.db
          .insert(bookAuthors)
          .values({
            bookId: link.bookId,
            authorId: target.id,
            position: link.position,
          })
          .onConflictDoNothing()
          .run();
        targetBookLinks.add(link.bookId);
      }
    }

    ctx.db.delete(bookAuthors).where(inArray(bookAuthors.authorId, sourceIds)).run();
    ctx.db.delete(authors).where(inArray(authors.id, sourceIds)).run();

    if (
      nextBio !== target.bio ||
      nextImagePath !== target.imagePath ||
      nextImageHash !== target.imageHash
    ) {
      ctx.db
        .update(authors)
        .set({
          bio: nextBio,
          imagePath: nextImagePath,
          imageHash: nextImageHash,
          updatedAt: nowIso,
        })
        .where(eq(authors.id, target.id))
        .run();
    }

    affectedBookIds = Array.from(affectedSet);
    if (affectedBookIds.length > 0) {
      refreshBookSummaries(ctx.db, affectedBookIds, nowIso, {
        actor: options?.actor ?? null,
        summary: `Merged author into "${target.name}"`,
      });
    }
  });
  tx();

  syncBookSidecars(ctx, affectedBookIds);

  if (options?.recordActivityEntry !== false) {
    recordActivity(ctx.db, {
      category: 'convert',
      action: 'merge_authors',
      status: 'completed',
      summary: `Merged ${sourceIds.length} author(s) into "${target.name}" (${affectedBookIds.length} book(s) updated)`,
      actorUserId: options?.actor?.userId ?? null,
      actorUsername: options?.actor?.username ?? null,
      targetType: 'author',
      targetId: target.id,
      targetLabel: target.name,
      details: {
        targetAuthorId: target.id,
        mergedAuthorIds: sourceIds,
        affectedBookCount: affectedBookIds.length,
      },
    });
  }

  for (const imgPath of unusedImagePaths) {
    const fullImgPath = resolveAuthorImageFullPath(ctx.config.coversDir, imgPath);
    if (!fullImgPath) continue;
    try {
      rmSync(fullImgPath, { force: true });
    } catch {
      // ignore cleanup errors
    }
  }

  return {
    targetAuthorId: target.id,
    targetAuthorName: target.name,
    mergedAuthorIds: sourceIds,
    affectedBookCount: affectedBookIds.length,
  };
}

export function mergeNarratorGroup(
  ctx: MergeEntityContext,
  input: NarratorMergeGroupInput,
  options?: { actor?: BookHistoryActor | null; recordActivityEntry?: boolean }
): NarratorMergeGroupResult {
  const sourceIds = Array.from(new Set(input.sourceNarratorIds));
  if (sourceIds.length === 0) {
    throw new MergeEntityError('At least one source narrator is required', 400);
  }
  if (sourceIds.includes(input.targetNarratorId)) {
    throw new MergeEntityError('Target narrator cannot also be a source narrator', 400);
  }

  const target = ctx.db
    .select()
    .from(narrators)
    .where(eq(narrators.id, input.targetNarratorId))
    .get();
  if (!target) {
    throw new MergeEntityError('Target narrator not found', 404);
  }

  const sources = ctx.db.select().from(narrators).where(inArray(narrators.id, sourceIds)).all();
  if (sources.length !== sourceIds.length) {
    throw new MergeEntityError('One or more source narrators were not found', 404);
  }

  let affectedBookIds: string[] = [];

  const tx = ctx.sqlite.transaction(() => {
    const targetBookLinks = new Set(
      ctx.db
        .select({ bookId: bookNarrators.bookId })
        .from(bookNarrators)
        .where(eq(bookNarrators.narratorId, target.id))
        .all()
        .map((r) => r.bookId)
    );

    const sourceLinks = ctx.db
      .select({
        bookId: bookNarrators.bookId,
        narratorId: bookNarrators.narratorId,
        position: bookNarrators.position,
      })
      .from(bookNarrators)
      .where(inArray(bookNarrators.narratorId, sourceIds))
      .all();

    const affectedSet = new Set<string>();
    for (const link of sourceLinks) {
      affectedSet.add(link.bookId);
      if (!targetBookLinks.has(link.bookId)) {
        ctx.db
          .insert(bookNarrators)
          .values({
            bookId: link.bookId,
            narratorId: target.id,
            position: link.position,
          })
          .onConflictDoNothing()
          .run();
        targetBookLinks.add(link.bookId);
      }
    }

    ctx.db.delete(bookNarrators).where(inArray(bookNarrators.narratorId, sourceIds)).run();
    ctx.db.delete(narrators).where(inArray(narrators.id, sourceIds)).run();

    affectedBookIds = Array.from(affectedSet);
    if (affectedBookIds.length > 0) {
      refreshBookSummaries(ctx.db, affectedBookIds, undefined, {
        actor: options?.actor ?? null,
        summary: `Merged narrator into "${target.name}"`,
      });
    }
  });
  tx();

  syncBookSidecars(ctx, affectedBookIds);

  if (options?.recordActivityEntry !== false) {
    recordActivity(ctx.db, {
      category: 'convert',
      action: 'merge_narrators',
      status: 'completed',
      summary: `Merged ${sourceIds.length} narrator(s) into "${target.name}" (${affectedBookIds.length} book(s) updated)`,
      actorUserId: options?.actor?.userId ?? null,
      actorUsername: options?.actor?.username ?? null,
      targetType: 'narrator',
      targetId: target.id,
      targetLabel: target.name,
      details: {
        targetNarratorId: target.id,
        mergedNarratorIds: sourceIds,
        affectedBookCount: affectedBookIds.length,
      },
    });
  }

  return {
    targetNarratorId: target.id,
    targetNarratorName: target.name,
    mergedNarratorIds: sourceIds,
    affectedBookCount: affectedBookIds.length,
  };
}

export function startBatchMergeAuthorsJob(
  host: BatchJobHost,
  merges: AuthorMergeGroupInput[],
  actor?: BookHistoryActor | null
): BatchJobState {
  const targetIds = Array.from(new Set(merges.map((m) => m.targetAuthorId)));
  const sourceIds = Array.from(new Set(merges.flatMap((m) => m.sourceAuthorIds)));
  const allAuthorIds = Array.from(new Set([...targetIds, ...sourceIds]));
  const targetNameById = new Map<string, string>();
  if (allAuthorIds.length > 0) {
    const rows = host.db
      .select({ id: authors.id, name: authors.name })
      .from(authors)
      .where(inArray(authors.id, allAuthorIds))
      .all();
    for (const row of rows) {
      targetNameById.set(row.id, row.name);
    }
  }

  const firstTargetId = merges[0]?.targetAuthorId ?? null;
  const firstTargetName = firstTargetId ? (targetNameById.get(firstTargetId) ?? 'Author') : null;

  return host.launchJob(
    'merge_authors',
    merges.length,
    async (jobId, signal) => {
      const startedMs = Date.now();
      let totalMergedSources = 0;
      let totalAffectedBooks = 0;
      let cancelled = false;

      try {
        for (let i = 0; i < merges.length; i++) {
          if (signal.aborted) {
            cancelled = true;
            break;
          }

          const group = merges[i]!;
          const targetName = targetNameById.get(group.targetAuthorId) ?? 'Author';
          const current = host.getJobRef(jobId)!;
          current.currentBookId = group.targetAuthorId;
          current.currentBookTitle = targetName;
          current.stage = `Merging into ${targetName}…`;
          host.events.emitBatchProgress(current);

          try {
            const res = mergeAuthorGroup(
              { db: host.db, sqlite: host.sqlite, config: host.config },
              group,
              { actor, recordActivityEntry: false }
            );
            totalMergedSources += res.mergedAuthorIds.length;
            totalAffectedBooks += res.affectedBookCount;

            const next = host.getJobRef(jobId)!;
            next.completedBooks++;
            next.succeededCount++;
            const sourceNames = res.mergedAuthorIds
              .map((id) => targetNameById.get(id))
              .filter((name): name is string => Boolean(name));
            const mergeDetails = buildItemDetails([
              { label: 'Duplicates merged', value: String(res.mergedAuthorIds.length) },
              { label: 'Books updated', value: String(res.affectedBookCount) },
              sourceNames.length > 0 && {
                label: 'Merged from',
                value: formatTruncatedList(sourceNames, 6),
                fullWidth: true,
              },
            ]);
            next.results.push({
              bookId: res.targetAuthorId,
              title: res.targetAuthorName,
              status: 'succeeded',
              message: `Merged ${res.mergedAuthorIds.length} duplicate ${res.mergedAuthorIds.length === 1 ? 'author' : 'authors'} (${res.affectedBookCount} ${res.affectedBookCount === 1 ? 'book' : 'books'} updated)`,
              ...(mergeDetails ? { details: mergeDetails } : {}),
            });
            next.percent = Math.round((next.completedBooks / Math.max(1, merges.length)) * 100);
            host.events.emitBatchProgress(next);
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'Failed to merge authors';
            const next = host.getJobRef(jobId)!;
            next.completedBooks++;
            next.failedCount++;
            if (!next.error) next.error = msg;
            const failDetails = buildItemDetails([
              { label: 'Target', value: targetName },
              { label: 'Source count', value: String(group.sourceAuthorIds.length) },
            ]);
            next.results.push({
              bookId: group.targetAuthorId,
              title: targetName,
              status: 'failed',
              message: msg,
              ...(failDetails ? { details: failDetails } : {}),
            });
            next.percent = Math.round((next.completedBooks / Math.max(1, merges.length)) * 100);
            host.events.emitBatchProgress(next);
          }

          // Yield between groups so SSE events flush and cancellation is responsive
          if (i < merges.length - 1) {
            await Promise.resolve();
          }
        }

        const done = host.getJobRef(jobId)!;
        done.currentBookId = null;
        done.currentBookTitle = null;
        done.stage = null;
        done.finishedAt = new Date().toISOString();
        if (cancelled) {
          done.status = 'cancelled';
          done.percent = Math.round((done.completedBooks / Math.max(1, merges.length)) * 100);
        } else if (done.failedCount > 0 && done.succeededCount === 0) {
          done.status = 'failed';
          done.percent = 100;
        } else {
          done.status = 'completed';
          done.percent = 100;
        }
        host.events.emitBatchProgress(done);

        if (done.succeededCount > 0) {
          host.events.emitLibraryUpdated('entity_updated');
        }

        recordActivity(host.db, {
          category: 'convert',
          action: 'merge_authors',
          status:
            done.status === 'cancelled'
              ? 'cancelled'
              : done.status === 'failed'
                ? 'failed'
                : 'completed',
          summary:
            merges.length === 1 && done.succeededCount === 1
              ? `Merged ${totalMergedSources} author(s) into "${done.results[0]?.title ?? 'Author'}" (${totalAffectedBooks} book(s) updated)`
              : `Merged ${totalMergedSources} duplicate author(s) across ${done.succeededCount}/${merges.length} group(s) (${totalAffectedBooks} book(s) updated)`,
          actorUserId: actor?.userId ?? null,
          actorUsername: actor?.username ?? null,
          targetType: 'author',
          targetId: merges.length === 1 ? (merges[0]?.targetAuthorId ?? null) : null,
          targetLabel:
            merges.length === 1
              ? (done.results[0]?.title ?? firstTargetName)
              : `${merges.length} author groups`,
          details: {
            durationMs: Date.now() - startedMs,
            groupCount: merges.length,
            succeededGroups: done.succeededCount,
            failedGroups: done.failedCount,
            mergedAuthorCount: totalMergedSources,
            affectedBookCount: totalAffectedBooks,
          },
        });

        return host.cloneJob(done);
      } finally {
        host.cleanupActiveJob(jobId);
      }
    },
    undefined,
    null,
    firstTargetId ? { bookId: firstTargetId, bookTitle: firstTargetName } : undefined
  );
}

export function startBatchMergeNarratorsJob(
  host: BatchJobHost,
  merges: NarratorMergeGroupInput[],
  actor?: BookHistoryActor | null
): BatchJobState {
  const targetIds = Array.from(new Set(merges.map((m) => m.targetNarratorId)));
  const sourceIds = Array.from(new Set(merges.flatMap((m) => m.sourceNarratorIds)));
  const allNarratorIds = Array.from(new Set([...targetIds, ...sourceIds]));
  const targetNameById = new Map<string, string>();
  if (allNarratorIds.length > 0) {
    const rows = host.db
      .select({ id: narrators.id, name: narrators.name })
      .from(narrators)
      .where(inArray(narrators.id, allNarratorIds))
      .all();
    for (const row of rows) {
      targetNameById.set(row.id, row.name);
    }
  }

  const firstTargetId = merges[0]?.targetNarratorId ?? null;
  const firstTargetName = firstTargetId ? (targetNameById.get(firstTargetId) ?? 'Narrator') : null;

  return host.launchJob(
    'merge_narrators',
    merges.length,
    async (jobId, signal) => {
      const startedMs = Date.now();
      let totalMergedSources = 0;
      let totalAffectedBooks = 0;
      let cancelled = false;

      try {
        for (let i = 0; i < merges.length; i++) {
          if (signal.aborted) {
            cancelled = true;
            break;
          }

          const group = merges[i]!;
          const targetName = targetNameById.get(group.targetNarratorId) ?? 'Narrator';
          const current = host.getJobRef(jobId)!;
          current.currentBookId = group.targetNarratorId;
          current.currentBookTitle = targetName;
          current.stage = `Merging into ${targetName}…`;
          host.events.emitBatchProgress(current);

          try {
            const res = mergeNarratorGroup(
              { db: host.db, sqlite: host.sqlite, config: host.config },
              group,
              { actor, recordActivityEntry: false }
            );
            totalMergedSources += res.mergedNarratorIds.length;
            totalAffectedBooks += res.affectedBookCount;

            const next = host.getJobRef(jobId)!;
            next.completedBooks++;
            next.succeededCount++;
            const sourceNames = res.mergedNarratorIds
              .map((id) => targetNameById.get(id))
              .filter((name): name is string => Boolean(name));
            const mergeDetails = buildItemDetails([
              { label: 'Duplicates merged', value: String(res.mergedNarratorIds.length) },
              { label: 'Books updated', value: String(res.affectedBookCount) },
              sourceNames.length > 0 && {
                label: 'Merged from',
                value: formatTruncatedList(sourceNames, 6),
                fullWidth: true,
              },
            ]);
            next.results.push({
              bookId: res.targetNarratorId,
              title: res.targetNarratorName,
              status: 'succeeded',
              message: `Merged ${res.mergedNarratorIds.length} duplicate ${res.mergedNarratorIds.length === 1 ? 'narrator' : 'narrators'} (${res.affectedBookCount} ${res.affectedBookCount === 1 ? 'book' : 'books'} updated)`,
              ...(mergeDetails ? { details: mergeDetails } : {}),
            });
            next.percent = Math.round((next.completedBooks / Math.max(1, merges.length)) * 100);
            host.events.emitBatchProgress(next);
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'Failed to merge narrators';
            const next = host.getJobRef(jobId)!;
            next.completedBooks++;
            next.failedCount++;
            if (!next.error) next.error = msg;
            const failDetails = buildItemDetails([
              { label: 'Target', value: targetName },
              { label: 'Source count', value: String(group.sourceNarratorIds.length) },
            ]);
            next.results.push({
              bookId: group.targetNarratorId,
              title: targetName,
              status: 'failed',
              message: msg,
              ...(failDetails ? { details: failDetails } : {}),
            });
            next.percent = Math.round((next.completedBooks / Math.max(1, merges.length)) * 100);
            host.events.emitBatchProgress(next);
          }

          if (i < merges.length - 1) {
            await Promise.resolve();
          }
        }

        const done = host.getJobRef(jobId)!;
        done.currentBookId = null;
        done.currentBookTitle = null;
        done.stage = null;
        done.finishedAt = new Date().toISOString();
        if (cancelled) {
          done.status = 'cancelled';
          done.percent = Math.round((done.completedBooks / Math.max(1, merges.length)) * 100);
        } else if (done.failedCount > 0 && done.succeededCount === 0) {
          done.status = 'failed';
          done.percent = 100;
        } else {
          done.status = 'completed';
          done.percent = 100;
        }
        host.events.emitBatchProgress(done);

        if (done.succeededCount > 0) {
          host.events.emitLibraryUpdated('entity_updated');
        }

        recordActivity(host.db, {
          category: 'convert',
          action: 'merge_narrators',
          status:
            done.status === 'cancelled'
              ? 'cancelled'
              : done.status === 'failed'
                ? 'failed'
                : 'completed',
          summary:
            merges.length === 1 && done.succeededCount === 1
              ? `Merged ${totalMergedSources} narrator(s) into "${done.results[0]?.title ?? 'Narrator'}" (${totalAffectedBooks} book(s) updated)`
              : `Merged ${totalMergedSources} duplicate narrator(s) across ${done.succeededCount}/${merges.length} group(s) (${totalAffectedBooks} book(s) updated)`,
          actorUserId: actor?.userId ?? null,
          actorUsername: actor?.username ?? null,
          targetType: 'narrator',
          targetId: merges.length === 1 ? (merges[0]?.targetNarratorId ?? null) : null,
          targetLabel:
            merges.length === 1
              ? (done.results[0]?.title ?? firstTargetName)
              : `${merges.length} narrator groups`,
          details: {
            durationMs: Date.now() - startedMs,
            groupCount: merges.length,
            succeededGroups: done.succeededCount,
            failedGroups: done.failedCount,
            mergedNarratorCount: totalMergedSources,
            affectedBookCount: totalAffectedBooks,
          },
        });

        return host.cloneJob(done);
      } finally {
        host.cleanupActiveJob(jobId);
      }
    },
    undefined,
    null,
    firstTargetId ? { bookId: firstTargetId, bookTitle: firstTargetName } : undefined
  );
}
