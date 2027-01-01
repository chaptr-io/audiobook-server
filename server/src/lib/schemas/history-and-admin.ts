import { z } from '@hono/zod-openapi';

export const BookHistoryStatsSchema = z
  .object({
    totalEntries: z.number().int().nonnegative(),
    booksWithHistory: z.number().int().nonnegative(),
  })
  .openapi('BookHistoryStats');

export const BookHistoryChangeSchema = z
  .object({
    field: z.string(),
    before: z.unknown(),
    after: z.unknown(),
    revertible: z.boolean(),
  })
  .openapi('BookHistoryChange');

export const BookHistoryEntrySchema = z
  .object({
    id: z.string().uuid(),
    bookId: z.string().uuid(),
    action: z.string(),
    source: z.string(),
    summary: z.string(),
    changes: z.array(BookHistoryChangeSchema),
    actorUserId: z.string().uuid().nullable(),
    actorUsername: z.string().nullable(),
    scanRunId: z.string().uuid().nullable(),
    createdAt: z.string(),
  })
  .openapi('BookHistoryEntry');

export const BookHistoryResponseSchema = z
  .object({
    enabled: z.boolean(),
    entries: z.array(BookHistoryEntrySchema),
    total: z.number().int().nonnegative(),
    limit: z.number().int().positive(),
    offset: z.number().int().nonnegative(),
  })
  .openapi('BookHistoryResponse');

export const BookPathHistoryTrackChangeSchema = z
  .object({
    before: z.string(),
    after: z.string(),
  })
  .openapi('BookPathHistoryTrackChange');

export const BookPathHistoryEntrySchema = z
  .object({
    id: z.string(),
    action: z.string(),
    previousRelativePath: z.string().nullable(),
    newRelativePath: z.string(),
    trackChanges: z.array(BookPathHistoryTrackChangeSchema),
    actorUsername: z.string().nullable(),
    createdAt: z.string().datetime(),
  })
  .openapi('BookPathHistoryEntry');

export const BookPathHistoryResponseSchema = z
  .object({
    currentRelativePath: z.string(),
    currentTracks: z.array(
      z.object({
        relativePath: z.string(),
        filename: z.string(),
      })
    ),
    entries: z.array(BookPathHistoryEntrySchema),
  })
  .openapi('BookPathHistoryResponse');

export const RevertBookHistorySchema = z
  .object({
    fields: z.array(z.string().min(1)).optional(),
    writeSidecar: z.boolean().optional().default(true),
  })
  .openapi('RevertBookHistoryRequest');

export const InboxHistoryEntrySchema = z
  .object({
    id: z.string().uuid(),
    action: z.enum(['imported', 'failed', 'uploaded']),
    sourcePath: z.string(),
    title: z.string(),
    author: z.string().nullable(),
    bookId: z.string().uuid().nullable(),
    libraryId: z.string().uuid().nullable(),
    libraryName: z.string().nullable(),
    audibleMatched: z.boolean(),
    actorUserId: z.string().uuid().nullable(),
    actorUsername: z.string().nullable(),
    error: z.string().nullable(),
    createdAt: z.string(),
  })
  .openapi('InboxHistoryEntry');

export const InboxHistoryResponseSchema = z
  .object({
    entries: z.array(InboxHistoryEntrySchema),
    total: z.number().int().nonnegative(),
    limit: z.number().int().positive(),
    offset: z.number().int().nonnegative(),
  })
  .openapi('InboxHistoryResponse');

export const AdminSettingsSchema = z
  .object({
    allowRegistration: z.boolean(),
    disableLocalLogin: z.boolean(),
    bookHistoryEnabled: z.boolean(),
    bookHistoryStats: BookHistoryStatsSchema,
    scanUsePathFallback: z.boolean(),
    writeSidecarMetadata: z.boolean(),
    writeSidecarCover: z.boolean(),
  })
  .openapi('AdminSettings');

export const UpdateAdminSettingsSchema = z
  .object({
    allowRegistration: z.boolean().optional(),
    disableLocalLogin: z.boolean().optional(),
    bookHistoryEnabled: z.boolean().optional(),
    scanUsePathFallback: z.boolean().optional(),
    writeSidecarMetadata: z.boolean().optional(),
    writeSidecarCover: z.boolean().optional(),
  })
  .openapi('UpdateAdminSettingsRequest');
