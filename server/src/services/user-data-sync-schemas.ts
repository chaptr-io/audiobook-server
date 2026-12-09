import { z } from 'zod';
import { UpdatePreferencesBodySchema } from '../routes/preferences';

export const USER_DATA_EXPORT_FORMAT = 'audiobook-server-user-data' as const;
export const USER_DATA_EXPORT_VERSION = 1 as const;

export const USER_DATA_SYNC_CATEGORIES = [
  'preferences',
  'progress',
  'listeningSessions',
  'bookmarks',
  'playbackHistory',
  'collections',
  'notes',
] as const;

export type UserDataSyncCategory = (typeof USER_DATA_SYNC_CATEGORIES)[number];
export type UserDataSyncMode = 'merge' | 'overwrite';
export type BookMatchMethod = 'fingerprint' | 'path' | 'asin' | 'isbn' | 'titleAuthor';

export const UserDataSyncCategorySchema = z.enum(USER_DATA_SYNC_CATEGORIES);
export const UserDataSyncModeSchema = z.enum(['merge', 'overwrite']);

export const PortableTrackRefSchema = z.object({
  fingerprint: z.string(),
  relativePath: z.string(),
  filename: z.string(),
  trackIndex: z.number().int().min(0),
});
export type PortableTrackRef = z.infer<typeof PortableTrackRefSchema>;

export const PortableBookRefSchema = z.object({
  relativePath: z.string(),
  asin: z.string().nullable().optional().default(null),
  isbn: z.string().nullable().optional().default(null),
  title: z.string(),
  author: z.string().nullable().optional().default(null),
  durationSec: z.number().finite().min(0).default(0),
  trackFingerprints: z.array(z.string()).default([]),
  tracks: z.record(z.string(), PortableTrackRefSchema).optional(),
});
export type PortableBookRef = z.infer<typeof PortableBookRefSchema>;

export const PortablePreferencesSchema = UpdatePreferencesBodySchema.extend({
  updatedAt: z.string().nullable().optional(),
});
export type PortablePreferences = z.infer<typeof PortablePreferencesSchema>;

export const PortableProgressEntrySchema = z.object({
  bookKey: z.string().min(1),
  trackKey: z.string().nullable().optional().default(null),
  positionSec: z.number().finite().min(0),
  isFinished: z.boolean(),
  finishedAt: z.string().nullable().optional().default(null),
  creditDuration: z.boolean().optional().default(true),
  playbackRate: z.number().finite().min(0.5).max(3).nullable().optional().default(null),
  volumeBoostDb: z.number().int().min(0).max(12).nullable().optional().default(null),
  autoNormalizeEnabled: z.boolean().nullable().optional().default(null),
  drcEnabled: z.boolean().nullable().optional().default(null),
  eqPreset: z.string().nullable().optional().default(null),
  eqBands: z.string().nullable().optional().default(null),
  clientUpdatedAt: z.string().min(1),
  serverUpdatedAt: z.string().min(1),
});
export type PortableProgressEntry = z.infer<typeof PortableProgressEntrySchema>;

export const PortableListeningSessionSchema = z.object({
  id: z.string().min(1).optional(),
  bookKey: z.string().nullable().optional().default(null),
  bookTitle: z.string().min(1),
  bookAuthor: z.string().nullable().optional().default(null),
  startedAt: z.string().min(1),
  endedAt: z.string().min(1),
  timeListeningSec: z.number().finite().min(0),
  startPositionSec: z.number().finite().min(0),
  endPositionSec: z.number().finite().min(0),
  playbackRate: z.number().finite().min(0.1).max(5).default(1),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});
export type PortableListeningSession = z.infer<typeof PortableListeningSessionSchema>;

export const PortableBookmarkSchema = z.object({
  id: z.string().min(1).optional(),
  bookKey: z.string().min(1),
  trackKey: z.string().nullable().optional().default(null),
  positionSec: z.number().finite().min(0),
  timeSec: z.number().finite().min(0),
  title: z.string(),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});
export type PortableBookmark = z.infer<typeof PortableBookmarkSchema>;

export const PortablePlaybackHistorySchema = z.object({
  id: z.string().min(1).optional(),
  bookKey: z.string().min(1),
  trackKey: z.string().nullable().optional().default(null),
  positionSec: z.number().finite().min(0),
  chapterTitle: z.string().nullable().optional().default(null),
  reason: z.string().default('seek'),
  createdAt: z.string().min(1),
});
export type PortablePlaybackHistory = z.infer<typeof PortablePlaybackHistorySchema>;

export const PortableCollectionBookSchema = z.object({
  bookKey: z.string().min(1),
  sortOrder: z.number().int().min(0),
  addedAt: z.string().min(1),
});

export const PortableCollectionSchema = z.object({
  id: z.string().min(1).optional(),
  name: z.string().min(1),
  description: z.string().nullable().optional().default(null),
  isShared: z.boolean().default(false),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
  books: z.array(PortableCollectionBookSchema).default([]),
});
export type PortableCollection = z.infer<typeof PortableCollectionSchema>;

export const PortableNotesSchema = z.object({
  content: z.string(),
  updatedAt: z.string().min(1),
});
export type PortableNotes = z.infer<typeof PortableNotesSchema>;

export const UserDataExportV1Schema = z.object({
  format: z.literal(USER_DATA_EXPORT_FORMAT),
  version: z.literal(USER_DATA_EXPORT_VERSION),
  exportedAt: z.string().min(1),
  source: z.object({
    username: z.string().min(1),
  }),
  books: z.record(z.string(), PortableBookRefSchema).default({}),
  preferences: PortablePreferencesSchema.nullable().optional(),
  progress: z.array(PortableProgressEntrySchema).optional(),
  listeningSessions: z.array(PortableListeningSessionSchema).optional(),
  bookmarks: z.array(PortableBookmarkSchema).optional(),
  playbackHistory: z.array(PortablePlaybackHistorySchema).optional(),
  collections: z.array(PortableCollectionSchema).optional(),
  notes: PortableNotesSchema.nullable().optional(),
});
export type UserDataExportV1 = z.infer<typeof UserDataExportV1Schema>;

export interface CategorySyncStats {
  created: number;
  updated: number;
  skipped: number;
  unmatched: number;
}

export interface BookMatchSummary {
  totalSourceBooks: number;
  matchedBooks: number;
  unmatchedBooks: number;
  matchBreakdown: Record<BookMatchMethod, number>;
  unmatchedSamples: Array<{
    title: string;
    author: string | null;
    relativePath: string;
  }>;
}

export interface UserDataSyncChangeItem {
  category: UserDataSyncCategory;
  action: 'created' | 'updated';
  label: string;
  detail?: string;
  bookId?: string;
}

export interface UserDataImportResult {
  dryRun: boolean;
  mode: UserDataSyncMode;
  categories: UserDataSyncCategory[];
  bookMatching: BookMatchSummary;
  stats: Record<UserDataSyncCategory, CategorySyncStats>;
  changes?: UserDataSyncChangeItem[];
  totalChangeItems?: number;
}
