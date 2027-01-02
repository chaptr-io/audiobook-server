import { z } from '@hono/zod-openapi';
import { and, eq, inArray } from 'drizzle-orm';
import { type Progress, progress } from '../../db/schema';
import { queryInChunks } from '../../lib/sql-chunks';
import type { AppDependencies } from '../../types';
import { AudibleRegionSchema } from '../schemas';

export {
  countMonitoredReleasedMissingBooks,
  loadUnmonitoredMissingKeySet,
  type NormalizedCachedAudibleMissingBook,
  parseCachedAudibleMissingBooks,
} from '../../services/audible-missing-check';
export { resolveAuthorImageFullPath } from '../../services/sidecar-sync';

export const MAX_AUTHOR_IMAGE_BYTES = 15 * 1024 * 1024; // 15 MB

export function parseAudibleRegionOrNull(
  raw: string | null | undefined
): z.infer<typeof AudibleRegionSchema> | null {
  if (!raw) return null;
  const parsed = AudibleRegionSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export const idParam = z.object({ id: z.string().uuid() });
export const searchQuery = z.object({
  search: z.string().trim().optional(),
  libraryId: z.string().uuid().optional(),
});
export const libraryFilterQuery = z.object({
  libraryId: z.string().uuid().optional(),
});

export function getUserProgressMap(
  deps: AppDependencies,
  userId: string,
  bookIds?: string[]
): Map<string, Progress> {
  if (bookIds !== undefined) {
    if (bookIds.length === 0) return new Map();
    const rows = queryInChunks(bookIds, (chunk) =>
      deps.db
        .select()
        .from(progress)
        .where(and(eq(progress.userId, userId), inArray(progress.bookId, chunk)))
        .all()
    );
    return new Map(rows.map((r) => [r.bookId, r]));
  }
  const rows = deps.db.select().from(progress).where(eq(progress.userId, userId)).all();
  return new Map(rows.map((r) => [r.bookId, r]));
}
