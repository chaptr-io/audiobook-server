import { z } from '@hono/zod-openapi';
import { recordActivity } from '../../services/activity-log';
import {
  USER_DATA_SYNC_CATEGORIES,
  type UserDataSyncCategory,
  UserDataSyncCategorySchema,
  UserDataSyncModeSchema,
} from '../../services/user-data-sync';
import {
  type ExecuteRemoteSyncOutput,
  type UserDataRemoteDirection,
  UserDataRemoteDirectionSchema,
} from '../../services/user-remote-sync';
import type { AppDependencies } from '../../types';

export const RemoteSyncBodySchema = z.object({
  remoteUrl: z.string().min(1).max(500),
  username: z.string().min(1).max(200),
  password: z.string().min(1).max(500),
  direction: UserDataRemoteDirectionSchema,
  mode: UserDataSyncModeSchema.default('merge'),
  categories: z.array(UserDataSyncCategorySchema).min(1).optional(),
  dryRun: z.boolean().optional().default(false),
});

const CategorySyncStatsSchema = z
  .object({
    created: z.number().int().nonnegative(),
    updated: z.number().int().nonnegative(),
    skipped: z.number().int().nonnegative(),
    unmatched: z.number().int().nonnegative(),
  })
  .openapi('CategorySyncStats');

const BookMatchSummarySchema = z
  .object({
    totalSourceBooks: z.number().int().nonnegative(),
    matchedBooks: z.number().int().nonnegative(),
    unmatchedBooks: z.number().int().nonnegative(),
    matchBreakdown: z.object({
      fingerprint: z.number().int().nonnegative(),
      path: z.number().int().nonnegative(),
      asin: z.number().int().nonnegative(),
      isbn: z.number().int().nonnegative(),
      titleAuthor: z.number().int().nonnegative(),
    }),
    unmatchedSamples: z.array(
      z.object({
        title: z.string(),
        author: z.string().nullable(),
        relativePath: z.string(),
      })
    ),
  })
  .openapi('BookMatchSummary');

const UserDataSyncChangeItemSchema = z
  .object({
    category: UserDataSyncCategorySchema,
    action: z.enum(['created', 'updated']),
    label: z.string(),
    detail: z.string().optional(),
    bookId: z.string().optional(),
  })
  .openapi('UserDataSyncChangeItem');

const NeededBookCoverTransferSchema = z
  .object({
    sourceBookKey: z.string(),
    targetBookId: z.string(),
    expectedHash: z.string(),
    expectedMtimeMs: z.number(),
    expectedMime: z.string().nullable(),
    expectedCoverUpdatedAt: z.string().nullable().optional(),
  })
  .openapi('NeededBookCoverTransfer');

const NeededAuthorImageTransferSchema = z
  .object({
    sourceAuthorId: z.string(),
    authorNameLower: z.string(),
    targetAuthorId: z.string(),
    expectedHash: z.string(),
    expectedMtimeMs: z.number(),
  })
  .openapi('NeededAuthorImageTransfer');

const UserDataImportStatsSchema = z.object(
  Object.fromEntries(
    USER_DATA_SYNC_CATEGORIES.map((category) => [category, CategorySyncStatsSchema])
  ) as Record<UserDataSyncCategory, typeof CategorySyncStatsSchema>
);

const NeededBookEbookTransferSchema = z
  .object({
    sourceBookKey: z.string(),
    sourceEbookId: z.string().optional(),
    targetBookId: z.string(),
    expectedSha256: z.string(),
    expectedFilename: z.string(),
    expectedLabel: z.string().nullable().optional(),
    expectedIsPrimary: z.boolean().optional(),
    expectedUpdatedAt: z.string(),
  })
  .openapi('NeededBookEbookTransfer');

const NeededBookEbookAlignmentTransferSchema = z
  .object({
    sourceBookKey: z.string(),
    targetBookId: z.string(),
    expectedEbookSha256: z.string(),
    expectedVersionId: z.string(),
    expectedWhisperModel: z.string().nullable(),
    expectedDurationMs: z.number().int().nullable(),
    expectedUpdatedAt: z.string(),
  })
  .openapi('NeededBookEbookAlignmentTransfer');

export const UserDataImportResultSchema = z
  .object({
    dryRun: z.boolean(),
    mode: UserDataSyncModeSchema,
    categories: z.array(UserDataSyncCategorySchema),
    bookMatching: BookMatchSummarySchema,
    stats: UserDataImportStatsSchema,
    changes: z.array(UserDataSyncChangeItemSchema).optional(),
    totalChangeItems: z.number().int().nonnegative().optional(),
    neededBookCovers: z.array(NeededBookCoverTransferSchema).optional(),
    neededAuthorImages: z.array(NeededAuthorImageTransferSchema).optional(),
    neededBookEbooks: z.array(NeededBookEbookTransferSchema).optional(),
    neededBookEbookAlignments: z.array(NeededBookEbookAlignmentTransferSchema).optional(),
  })
  .openapi('UserDataImportResult');

export const RemoteUserDataSyncResponseSchema = z
  .object({
    direction: UserDataRemoteDirectionSchema,
    remoteUrl: z.string(),
    remoteUser: z.object({ username: z.string() }),
    pullResult: UserDataImportResultSchema.optional(),
    pushResult: UserDataImportResultSchema.optional(),
    result: UserDataImportResultSchema,
  })
  .openapi('RemoteUserDataSyncResponse');

export const UserAutoSyncSettingsSchema = z
  .object({
    connected: z.boolean(),
    remoteUrl: z.string().nullable(),
    remoteUsername: z.string().nullable(),
    direction: UserDataRemoteDirectionSchema,
    categories: z.array(UserDataSyncCategorySchema),
    autoSyncEnabled: z.boolean(),
    intervalMinutes: z.number().int().positive(),
    nextSyncAt: z.string().nullable(),
    lastSyncedAt: z.string().nullable(),
    lastStatus: z.enum(['completed', 'up_to_date', 'failed']).nullable(),
    lastSummary: z.string().nullable(),
    lastError: z.string().nullable(),
    isRunning: z.boolean(),
  })
  .openapi('UserAutoSyncSettings');

export function formatSyncDirectionShort(direction: UserDataRemoteDirection): string {
  if (direction === 'bidirectional') return 'Bi-directional';
  if (direction === 'push') return 'Push';
  return 'Pull';
}

export function formatSyncHost(rawUrl: string): string {
  try {
    return new URL(rawUrl).host;
  } catch {
    return rawUrl;
  }
}

export function recordOneOffRemoteSyncActivity(
  deps: AppDependencies,
  params: {
    userId: string;
    username: string;
    baseUrl: string;
    remoteUsername: string;
    direction: UserDataRemoteDirection;
    mode: 'merge' | 'overwrite';
    categories: UserDataSyncCategory[];
    durationMs: number;
    syncOut: ExecuteRemoteSyncOutput;
  }
): void {
  const { syncOut, direction, baseUrl, remoteUsername, mode, categories, durationMs } = params;
  const pulledChanges = Object.values(syncOut.pullResult?.stats ?? {}).reduce(
    (sum, s) => sum + (s?.created ?? 0) + (s?.updated ?? 0),
    0
  );
  const pushedChanges = Object.values(syncOut.pushResult?.stats ?? {}).reduce(
    (sum, s) => sum + (s?.created ?? 0) + (s?.updated ?? 0),
    0
  );
  const totalChanges = pulledChanges + pushedChanges;
  const action =
    direction === 'bidirectional'
      ? 'user_data_remote_bidirectional'
      : direction === 'pull'
        ? 'user_data_remote_pull'
        : 'user_data_remote_push';
  const summaryVerb =
    direction === 'bidirectional'
      ? `Bi-directionally synced user data with ${baseUrl} (@${remoteUsername}) (${pulledChanges} pulled, ${pushedChanges} pushed)`
      : direction === 'pull'
        ? `Pulled user data from ${baseUrl} (@${remoteUsername}) (${mode}, ${pulledChanges} changes)`
        : `Pushed user data to ${baseUrl} (@${remoteUsername}) (${mode}, ${pushedChanges} changes)`;

  recordActivity(deps.db, {
    category: 'sync',
    action,
    status: totalChanges > 0 ? 'completed' : 'info',
    summary: summaryVerb,
    actorUserId: params.userId,
    actorUsername: params.username,
    details: {
      trigger: 'manual',
      remoteUrl: baseUrl,
      remoteUsername,
      direction,
      mode,
      categories,
      durationMs,
      pulledChanges,
      pushedChanges,
      ...(syncOut.pullResult
        ? {
            pull: {
              bookMatching: syncOut.pullResult.bookMatching,
              stats: syncOut.pullResult.stats,
              changes: syncOut.pullResult.changes ?? [],
              totalChangeItems: syncOut.pullResult.totalChangeItems ?? 0,
            },
          }
        : {}),
      ...(syncOut.pushResult
        ? {
            push: {
              bookMatching: syncOut.pushResult.bookMatching,
              stats: syncOut.pushResult.stats,
              changes: syncOut.pushResult.changes ?? [],
              totalChangeItems: syncOut.pushResult.totalChangeItems ?? 0,
            },
          }
        : {}),
    },
  });
}
