import type { Database } from 'bun:sqlite';
import { rmSync } from 'node:fs';
import { eq, inArray } from 'drizzle-orm';
import type { AppConfig } from '../config';
import type { AppDatabase } from '../db';
import { authors, bookAuthors, bookNarrators, narrators } from '../db/schema';
import { resolveAuthorImageFullPath, syncBookSidecars } from './sidecar-sync';
import { recordActivity } from './activity-log';
import { buildItemDetails, formatTruncatedList } from './batch/result-details';
import type { BatchJobHost } from './batch/runners/host';
import type { BookHistoryActor } from './book-history';
import type { BatchJobState } from './events';
import {
  reconcileAuthorAudibleMissing,
  reconcileNarratorAudibleMissing,
  refreshBookSummaries,
} from './relations';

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

export async function mergeAuthorGroup(
  ctx: MergeEntityContext,
  input: AuthorMergeGroupInput,
  options?: { actor?: BookHistoryActor | null; recordActivityEntry?: boolean }
): Promise<AuthorMergeGroupResult> {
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
      } else if (
        src.imagePath &&
        src.imagePath !== adoptedImagePath &&
        src.imagePath !== nextImagePath
      ) {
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
    reconcileAuthorAudibleMissing(ctx.db, [target.id]);
  });
  tx();

  await syncBookSidecars(ctx, affectedBookIds);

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

export async function mergeNarratorGroup(
  ctx: MergeEntityContext,
  input: NarratorMergeGroupInput,
  options?: { actor?: BookHistoryActor | null; recordActivityEntry?: boolean }
): Promise<NarratorMergeGroupResult> {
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

    // Preserve cached discovery results from a source narrator if the target has none
    if (!target.audibleCheckedAt) {
      const donor = sources.find((s) => Boolean(s.audibleCheckedAt));
      if (donor) {
        ctx.db
          .update(narrators)
          .set({
            audibleMissingCount: donor.audibleMissingCount,
            audibleMissingJson: donor.audibleMissingJson,
            audibleCheckedAt: donor.audibleCheckedAt,
            audibleCheckedRegion: donor.audibleCheckedRegion,
            audibleIncludeHardcover: donor.audibleIncludeHardcover,
            updatedAt: new Date().toISOString(),
          })
          .where(eq(narrators.id, target.id))
          .run();
      }
    }

    ctx.db.delete(bookNarrators).where(inArray(bookNarrators.narratorId, sourceIds)).run();
    ctx.db.delete(narrators).where(inArray(narrators.id, sourceIds)).run();
    reconcileNarratorAudibleMissing(ctx.db, [target.id]);

    affectedBookIds = Array.from(affectedSet);
    if (affectedBookIds.length > 0) {
      refreshBookSummaries(ctx.db, affectedBookIds, undefined, {
        actor: options?.actor ?? null,
        summary: `Merged narrator into "${target.name}"`,
      });
    }
  });
  tx();

  await syncBookSidecars(ctx, affectedBookIds);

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

interface NormalizedMergeGroup {
  targetId: string;
  sourceIds: string[];
}

interface NormalizedMergeResult {
  targetId: string;
  targetName: string;
  mergedIds: string[];
  affectedBookCount: number;
}

function startBatchMergeEntityJob(
  host: BatchJobHost,
  spec: {
    kind: 'merge_authors' | 'merge_narrators';
    singular: 'author' | 'narrator';
    plural: 'authors' | 'narrators';
    labelCap: 'Author' | 'Narrator';
    mergedCountDetailKey: 'mergedAuthorCount' | 'mergedNarratorCount';
    loadNames: (ids: string[]) => Array<{ id: string; name: string }>;
    mergeOne: (group: NormalizedMergeGroup) => Promise<NormalizedMergeResult>;
  },
  groups: NormalizedMergeGroup[],
  actor?: BookHistoryActor | null
): BatchJobState {
  const targetIds = Array.from(new Set(groups.map((m) => m.targetId)));
  const sourceIds = Array.from(new Set(groups.flatMap((m) => m.sourceIds)));
  const allEntityIds = Array.from(new Set([...targetIds, ...sourceIds]));
  const targetNameById = new Map<string, string>();
  if (allEntityIds.length > 0) {
    for (const row of spec.loadNames(allEntityIds)) {
      targetNameById.set(row.id, row.name);
    }
  }

  const firstTargetId = groups[0]?.targetId ?? null;
  const firstTargetName = firstTargetId
    ? (targetNameById.get(firstTargetId) ?? spec.labelCap)
    : null;

  return host.launchJob(
    spec.kind,
    groups.length,
    async (jobId, signal) => {
      const startedMs = Date.now();
      let totalMergedSources = 0;
      let totalAffectedBooks = 0;
      let cancelled = false;

      try {
        for (let i = 0; i < groups.length; i++) {
          if (signal.aborted) {
            cancelled = true;
            break;
          }

          const group = groups[i]!;
          const targetName = targetNameById.get(group.targetId) ?? spec.labelCap;
          const current = host.getJobRef(jobId)!;
          current.currentBookId = group.targetId;
          current.currentBookTitle = targetName;
          current.stage = `Merging into ${targetName}…`;
          host.events.emitBatchProgress(current);

          try {
            const res = await spec.mergeOne(group);
            totalMergedSources += res.mergedIds.length;
            totalAffectedBooks += res.affectedBookCount;

            const next = host.getJobRef(jobId)!;
            next.completedBooks++;
            next.succeededCount++;
            const sourceNames = res.mergedIds
              .map((id) => targetNameById.get(id))
              .filter((name): name is string => Boolean(name));
            const mergeDetails = buildItemDetails([
              { label: 'Duplicates merged', value: String(res.mergedIds.length) },
              { label: 'Books updated', value: String(res.affectedBookCount) },
              sourceNames.length > 0 && {
                label: 'Merged from',
                value: formatTruncatedList(sourceNames, 6),
                fullWidth: true,
              },
            ]);
            next.results.push({
              bookId: res.targetId,
              title: res.targetName,
              status: 'succeeded',
              message: `Merged ${res.mergedIds.length} duplicate ${res.mergedIds.length === 1 ? spec.singular : spec.plural} (${res.affectedBookCount} ${res.affectedBookCount === 1 ? 'book' : 'books'} updated)`,
              ...(mergeDetails ? { details: mergeDetails } : {}),
            });
            next.percent = Math.round((next.completedBooks / Math.max(1, groups.length)) * 100);
            host.events.emitBatchProgress(next);
          } catch (err) {
            const msg = err instanceof Error ? err.message : `Failed to merge ${spec.plural}`;
            const next = host.getJobRef(jobId)!;
            next.completedBooks++;
            next.failedCount++;
            if (!next.error) next.error = msg;
            const failDetails = buildItemDetails([
              { label: 'Target', value: targetName },
              { label: 'Source count', value: String(group.sourceIds.length) },
            ]);
            next.results.push({
              bookId: group.targetId,
              title: targetName,
              status: 'failed',
              message: msg,
              ...(failDetails ? { details: failDetails } : {}),
            });
            next.percent = Math.round((next.completedBooks / Math.max(1, groups.length)) * 100);
            host.events.emitBatchProgress(next);
          }

          // Yield between groups so SSE events flush and cancellation is responsive
          if (i < groups.length - 1) {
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
          done.percent = Math.round((done.completedBooks / Math.max(1, groups.length)) * 100);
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
          action: spec.kind,
          status:
            done.status === 'cancelled'
              ? 'cancelled'
              : done.status === 'failed'
                ? 'failed'
                : 'completed',
          summary:
            groups.length === 1 && done.succeededCount === 1
              ? `Merged ${totalMergedSources} ${spec.singular}(s) into "${done.results[0]?.title ?? spec.labelCap}" (${totalAffectedBooks} book(s) updated)`
              : `Merged ${totalMergedSources} duplicate ${spec.singular}(s) across ${done.succeededCount}/${groups.length} group(s) (${totalAffectedBooks} book(s) updated)`,
          actorUserId: actor?.userId ?? null,
          actorUsername: actor?.username ?? null,
          targetType: spec.singular,
          targetId: groups.length === 1 ? (groups[0]?.targetId ?? null) : null,
          targetLabel:
            groups.length === 1
              ? (done.results[0]?.title ?? firstTargetName)
              : `${groups.length} ${spec.singular} groups`,
          details: {
            durationMs: Date.now() - startedMs,
            groupCount: groups.length,
            succeededGroups: done.succeededCount,
            failedGroups: done.failedCount,
            [spec.mergedCountDetailKey]: totalMergedSources,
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
    firstTargetId ? { bookId: firstTargetId, bookTitle: firstTargetName } : undefined,
    {
      conflictingKinds: [
        'merge_authors',
        'merge_narrators',
        'organize',
        'move_library',
        'batch_delete',
        'convert',
        'rescan',
        'embed',
        'quick_match',
        'import_file_metadata',
        'refresh_ratings',
        'match_authors',
        'check_series_audible',
        'check_authors_audible',
        'check_narrators_audible',
        'recycle_restore',
        'recycle_delete',
        'prune_missing',
        'backup',
        'backup_restore',
      ],
      requiresNoAnyScan: true,
      requiresNoAnyOrganize: true,
    }
  );
}

export function startBatchMergeAuthorsJob(
  host: BatchJobHost,
  merges: AuthorMergeGroupInput[],
  actor?: BookHistoryActor | null
): BatchJobState {
  return startBatchMergeEntityJob(
    host,
    {
      kind: 'merge_authors',
      singular: 'author',
      plural: 'authors',
      labelCap: 'Author',
      mergedCountDetailKey: 'mergedAuthorCount',
      loadNames: (ids) =>
        host.db
          .select({ id: authors.id, name: authors.name })
          .from(authors)
          .where(inArray(authors.id, ids))
          .all(),
      mergeOne: async (group) => {
        const res = await mergeAuthorGroup(
          { db: host.db, sqlite: host.sqlite, config: host.config },
          { targetAuthorId: group.targetId, sourceAuthorIds: group.sourceIds },
          { actor, recordActivityEntry: false }
        );
        return {
          targetId: res.targetAuthorId,
          targetName: res.targetAuthorName,
          mergedIds: res.mergedAuthorIds,
          affectedBookCount: res.affectedBookCount,
        };
      },
    },
    merges.map((m) => ({ targetId: m.targetAuthorId, sourceIds: m.sourceAuthorIds })),
    actor
  );
}

export function startBatchMergeNarratorsJob(
  host: BatchJobHost,
  merges: NarratorMergeGroupInput[],
  actor?: BookHistoryActor | null
): BatchJobState {
  return startBatchMergeEntityJob(
    host,
    {
      kind: 'merge_narrators',
      singular: 'narrator',
      plural: 'narrators',
      labelCap: 'Narrator',
      mergedCountDetailKey: 'mergedNarratorCount',
      loadNames: (ids) =>
        host.db
          .select({ id: narrators.id, name: narrators.name })
          .from(narrators)
          .where(inArray(narrators.id, ids))
          .all(),
      mergeOne: async (group) => {
        const res = await mergeNarratorGroup(
          { db: host.db, sqlite: host.sqlite, config: host.config },
          { targetNarratorId: group.targetId, sourceNarratorIds: group.sourceIds },
          { actor, recordActivityEntry: false }
        );
        return {
          targetId: res.targetNarratorId,
          targetName: res.targetNarratorName,
          mergedIds: res.mergedNarratorIds,
          affectedBookCount: res.affectedBookCount,
        };
      },
    },
    merges.map((m) => ({ targetId: m.targetNarratorId, sourceIds: m.sourceNarratorIds })),
    actor
  );
}
