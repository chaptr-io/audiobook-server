// NOTE: `scheduled_tasks` and `scheduled_task_runs` are intentionally host-local
// (cron timing, backup targets, and scan schedules are specific to each server instance)
// and are excluded from server-to-server data sync.
import { inArray } from 'drizzle-orm';
import { books } from '../db/schema';
import { queryInChunks } from '../lib/sql-chunks';
import type { AppDependencies } from '../types';
import type { SyncAssetFileInfo } from './user-data-sync-assets';
import type {
  CategorySyncStats,
  NeededAuthorImageTransfer,
  NeededBookCoverTransfer,
  NeededBookEbookAlignmentTransfer,
  NeededBookEbookTransfer,
  UserDataExportV1,
  UserDataSyncCategory,
  UserDataSyncChangeItem,
  UserDataSyncMode,
} from './user-data-sync-schemas';
import {
  importArchivedUserDataCategory,
  importHardcoverMappingsCategory,
} from './user-data-sync/import-archived-and-hardcover';
import {
  importAuthorSeriesProfilesCategory,
  importBookCoversCategory,
} from './user-data-sync/import-assets-and-profiles';
import {
  importAudibleRatingsCategory,
  importBookChaptersCategory,
  importBookMetadataCategory,
  importLoudnessCategory,
  type TargetBookRowMap,
} from './user-data-sync/import-book-enrichment';
import { importMissingAndUpcomingCategory } from './user-data-sync/import-missing-and-upcoming';
import { importServerConfigCategory } from './user-data-sync/import-server-config';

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
  neededBookEbooks?: NeededBookEbookTransfer[];
  neededBookEbookAlignments?: NeededBookEbookAlignmentTransfer[];
  preinspectedBookCovers?: ReadonlyMap<string, SyncAssetFileInfo | null>;
  preinspectedAuthorImages?: ReadonlyMap<string, SyncAssetFileInfo | null>;
  expectAssetTransfers?: boolean;
  sidecarSyncTargets?: SidecarSyncTargets;
}

export function importExtendedCategories(ctx: ImportExtendedContext): void {
  const { deps, isAdmin, categorySet, snapshot, bookMap } = ctx;

  importArchivedUserDataCategory(ctx);
  importHardcoverMappingsCategory(ctx);

  // Remaining categories are catalog/server-wide and require admin privileges
  if (!isAdmin) return;

  importMissingAndUpcomingCategory(ctx);

  // Batch load target books when any book-level catalog category is present
  const needsTargetBookRows =
    (categorySet.has('ratings') && Boolean(snapshot.ratings?.length)) ||
    (categorySet.has('loudness') && Boolean(snapshot.loudness?.length)) ||
    (categorySet.has('bookMetadata') && Boolean(snapshot.bookMetadata?.length)) ||
    (categorySet.has('chapters') && Boolean(snapshot.chapters?.length)) ||
    (categorySet.has('bookCovers') && Boolean(snapshot.bookCovers?.length));

  const targetBookRowById: TargetBookRowMap = new Map();
  if (needsTargetBookRows) {
    const matchedIds = Array.from(new Set(Array.from(bookMap.values()).map((m) => m.bookId)));
    if (matchedIds.length > 0) {
      const rows = queryInChunks(matchedIds, (chunk) =>
        deps.db.select().from(books).where(inArray(books.id, chunk)).all()
      );
      for (const r of rows) targetBookRowById.set(r.id, r);
    }
  }

  importAudibleRatingsCategory(ctx, targetBookRowById);
  importLoudnessCategory(ctx, targetBookRowById);
  importBookMetadataCategory(ctx, targetBookRowById);
  importBookChaptersCategory(ctx, targetBookRowById);
  importBookCoversCategory(ctx, targetBookRowById);
  importAuthorSeriesProfilesCategory(ctx);
  importServerConfigCategory(ctx);
}
