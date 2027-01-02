import { rmSync } from 'node:fs';
import { and, eq, inArray } from 'drizzle-orm';
import { authors, bookAuthors } from '../../db/schema';
import { invalidateCoverThumbnail } from '../../lib/cover-thumbs';
import { isTranslatorAuthor, normalizeAuthorRole } from '../../lib/metadata-utils';
import type { AppDependencies } from '../../types';
import { recordActivity } from '../activity-log';
import { resolveAuthorImageFullPath, syncBookSidecars } from '../sidecar-sync';
import { refreshBookSummaries } from '../relations';

export interface AuthorRoleNormalizationChange {
  id: string;
  from: string;
  to: string;
  action: 'rename' | 'merge' | 'remove';
  bookCount: number;
}

export interface NormalizeAuthorRolesResult {
  dryRun: boolean;
  renamedCount: number;
  mergedCount: number;
  removedCount: number;
  affectedBookCount: number;
  changes: AuthorRoleNormalizationChange[];
}

export async function normalizeAuthorRoles(
  deps: Pick<AppDependencies, 'db' | 'sqlite' | 'config' | 'events'>,
  options: {
    dryRun: boolean;
    removeTranslators: boolean;
    actor: { userId: string; username: string };
  }
): Promise<NormalizeAuthorRolesResult> {
  const { dryRun, removeTranslators, actor } = options;

  const allAuthors = deps.db
    .select({
      id: authors.id,
      name: authors.name,
      nameLower: authors.nameLower,
      bio: authors.bio,
      imagePath: authors.imagePath,
    })
    .from(authors)
    .all();

  const allLinks = deps.db
    .select({ bookId: bookAuthors.bookId, authorId: bookAuthors.authorId })
    .from(bookAuthors)
    .all();

  const bookCountByAuthorId = new Map<string, number>();
  const authorIdsByBookId = new Map<string, string[]>();
  for (const row of allLinks) {
    bookCountByAuthorId.set(row.authorId, (bookCountByAuthorId.get(row.authorId) ?? 0) + 1);
    const list = authorIdsByBookId.get(row.bookId) ?? [];
    list.push(row.authorId);
    authorIdsByBookId.set(row.bookId, list);
  }

  const authorById = new Map(allAuthors.map((a) => [a.id, a]));
  const translatorAuthorIds = new Set(
    allAuthors.filter((a) => isTranslatorAuthor(a.name)).map((a) => a.id)
  );

  const removableBookIdsByAuthorId = new Map<string, string[]>();
  if (removeTranslators) {
    for (const link of allLinks) {
      if (!translatorAuthorIds.has(link.authorId)) continue;
      const bookAuthorIds = authorIdsByBookId.get(link.bookId) ?? [];
      const hasNonTranslator = bookAuthorIds.some(
        (aid) => aid !== link.authorId && !translatorAuthorIds.has(aid) && authorById.has(aid)
      );
      if (hasNonTranslator) {
        const list = removableBookIdsByAuthorId.get(link.authorId) ?? [];
        list.push(link.bookId);
        removableBookIdsByAuthorId.set(link.authorId, list);
      }
    }
  }

  const existingByLower = new Map<string, string>();
  for (const a of allAuthors) {
    existingByLower.set(a.nameLower, a.id);
  }

  const plannedTargets = new Set<string>();
  const candidates: Array<{
    author: (typeof allAuthors)[number];
    to: string;
    action: 'rename' | 'merge' | 'remove';
    bookCount: number;
    removableBookIds?: string[];
  }> = [];

  for (const author of allAuthors) {
    if (removeTranslators && translatorAuthorIds.has(author.id)) {
      const removableBookIds = removableBookIdsByAuthorId.get(author.id) ?? [];
      const totalBooks = bookCountByAuthorId.get(author.id) ?? 0;
      if (removableBookIds.length > 0 || totalBooks === 0) {
        candidates.push({
          author,
          to: '',
          action: 'remove',
          bookCount: removableBookIds.length,
          removableBookIds,
        });
        if (removableBookIds.length === totalBooks) {
          continue;
        }
      }
    }

    const normalized = normalizeAuthorRole(author.name);
    if (!normalized || normalized === author.name) continue;
    const targetLower = normalized.toLowerCase();
    const existingId = existingByLower.get(targetLower);
    const willMerge =
      (existingId !== undefined && existingId !== author.id) || plannedTargets.has(targetLower);
    plannedTargets.add(targetLower);
    const removedHere =
      removeTranslators && translatorAuthorIds.has(author.id)
        ? (removableBookIdsByAuthorId.get(author.id)?.length ?? 0)
        : 0;
    const remainingBookCount = Math.max(0, (bookCountByAuthorId.get(author.id) ?? 0) - removedHere);
    candidates.push({
      author,
      to: normalized,
      action: willMerge ? 'merge' : 'rename',
      bookCount: remainingBookCount,
    });
  }

  const changes: AuthorRoleNormalizationChange[] = candidates.map((item) => ({
    id: item.author.id,
    from: item.author.name,
    to: item.to,
    action: item.action,
    bookCount: item.bookCount,
  }));

  const renamedCount = changes.filter((ch) => ch.action === 'rename').length;
  const mergedCount = changes.filter((ch) => ch.action === 'merge').length;
  const removedCount = changes.filter((ch) => ch.action === 'remove').length;

  if (dryRun || candidates.length === 0) {
    const dryRunAffectedBooks = new Set<string>();
    for (const item of candidates) {
      if (item.action === 'remove') {
        for (const bid of item.removableBookIds ?? []) dryRunAffectedBooks.add(bid);
      } else {
        const linkedRows = deps.db
          .select({ bookId: bookAuthors.bookId })
          .from(bookAuthors)
          .where(eq(bookAuthors.authorId, item.author.id))
          .all();
        for (const row of linkedRows) dryRunAffectedBooks.add(row.bookId);
      }
    }
    return {
      dryRun,
      renamedCount,
      mergedCount,
      removedCount,
      affectedBookCount: dryRunAffectedBooks.size,
      changes,
    };
  }

  const nowIso = new Date().toISOString();
  const affectedBookSet = new Set<string>();
  const unusedImagePaths: string[] = [];

  const tx = deps.sqlite.transaction(() => {
    for (const item of candidates) {
      const current = deps.db
        .select({
          id: authors.id,
          name: authors.name,
          nameLower: authors.nameLower,
          bio: authors.bio,
          imagePath: authors.imagePath,
          imageHash: authors.imageHash,
        })
        .from(authors)
        .where(eq(authors.id, item.author.id))
        .get();
      if (!current) continue;

      if (item.action === 'remove') {
        const removableBookIds = item.removableBookIds ?? [];
        if (removableBookIds.length > 0) {
          deps.db
            .delete(bookAuthors)
            .where(
              and(
                eq(bookAuthors.authorId, current.id),
                inArray(bookAuthors.bookId, removableBookIds)
              )
            )
            .run();
          for (const bookId of removableBookIds) {
            affectedBookSet.add(bookId);
          }
        }
        const remaining = deps.db
          .select({ bookId: bookAuthors.bookId })
          .from(bookAuthors)
          .where(eq(bookAuthors.authorId, current.id))
          .get();
        if (!remaining) {
          deps.db.delete(authors).where(eq(authors.id, current.id)).run();
          if (current.imagePath) {
            unusedImagePaths.push(current.imagePath);
          }
        }
        continue;
      }

      const targetLower = item.to.toLowerCase();
      const existingTarget = deps.db
        .select({
          id: authors.id,
          name: authors.name,
          bio: authors.bio,
          imagePath: authors.imagePath,
          imageHash: authors.imageHash,
        })
        .from(authors)
        .where(eq(authors.nameLower, targetLower))
        .get();

      const currentLinks = deps.db
        .select({
          bookId: bookAuthors.bookId,
          position: bookAuthors.position,
        })
        .from(bookAuthors)
        .where(eq(bookAuthors.authorId, current.id))
        .all();

      for (const link of currentLinks) {
        affectedBookSet.add(link.bookId);
      }

      if (existingTarget && existingTarget.id !== current.id) {
        const targetBookIds = new Set(
          deps.db
            .select({ bookId: bookAuthors.bookId })
            .from(bookAuthors)
            .where(eq(bookAuthors.authorId, existingTarget.id))
            .all()
            .map((r) => r.bookId)
        );

        for (const link of currentLinks) {
          if (!targetBookIds.has(link.bookId)) {
            deps.db
              .insert(bookAuthors)
              .values({
                bookId: link.bookId,
                authorId: existingTarget.id,
                position: link.position,
              })
              .onConflictDoNothing()
              .run();
            targetBookIds.add(link.bookId);
          }
        }

        deps.db.delete(bookAuthors).where(eq(bookAuthors.authorId, current.id)).run();
        deps.db.delete(authors).where(eq(authors.id, current.id)).run();

        const nextBio = existingTarget.bio?.trim() ? existingTarget.bio : current.bio;
        let nextImagePath = existingTarget.imagePath;
        let nextImageHash = existingTarget.imageHash;
        if (!nextImagePath && current.imagePath) {
          nextImagePath = current.imagePath;
          nextImageHash = current.imageHash;
        } else if (current.imagePath && current.imagePath !== nextImagePath) {
          unusedImagePaths.push(current.imagePath);
        }

        if (
          nextBio !== existingTarget.bio ||
          nextImagePath !== existingTarget.imagePath ||
          nextImageHash !== existingTarget.imageHash
        ) {
          deps.db
            .update(authors)
            .set({
              bio: nextBio,
              imagePath: nextImagePath,
              imageHash: nextImageHash,
              updatedAt: nowIso,
            })
            .where(eq(authors.id, existingTarget.id))
            .run();
        }
      } else {
        deps.db
          .update(authors)
          .set({
            name: item.to,
            nameLower: targetLower,
            updatedAt: nowIso,
          })
          .where(eq(authors.id, current.id))
          .run();
      }
    }

    const affectedBookIds = Array.from(affectedBookSet);
    if (affectedBookIds.length > 0) {
      refreshBookSummaries(deps.db, affectedBookIds, nowIso, {
        actor,
        summary: 'Normalized author role suffixes',
      });
    }
  });
  tx();

  const affectedBookIds = Array.from(affectedBookSet);
  await syncBookSidecars(deps, affectedBookIds);

  for (const imgPath of unusedImagePaths) {
    const fullImgPath = resolveAuthorImageFullPath(deps.config.coversDir, imgPath);
    if (!fullImgPath) continue;
    try {
      rmSync(fullImgPath, { force: true });
    } catch {
      // ignore cleanup errors
    }
    const match = /^authors\/([^/]+)\.[^.]+$/.exec(imgPath);
    if (match?.[1]) {
      invalidateCoverThumbnail(deps.config.coversDir, `author-${match[1]}`);
    }
  }

  recordActivity(deps.db, {
    category: 'admin',
    action: 'authors.normalize_roles',
    status: 'completed',
    summary: `Normalized author roles (${renamedCount} renamed, ${mergedCount} merged, ${removedCount} removed)`,
    actorUserId: actor.userId,
    actorUsername: actor.username,
    targetType: 'authors',
    details: {
      renamedCount,
      mergedCount,
      removedCount,
      affectedBookCount: affectedBookIds.length,
      removeTranslators,
    },
  });

  deps.events.emitLibraryUpdated('entity_updated');
  return {
    dryRun: false,
    renamedCount,
    mergedCount,
    removedCount,
    affectedBookCount: affectedBookIds.length,
    changes,
  };
}
