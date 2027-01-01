import { z } from 'zod';
import { nullableRef } from '../lib/schemas/helpers';
import { SmartCollectionRulesSchema } from './smart-collections';
import { UpdatePreferencesBodySchema } from '../lib/preferences-normalizers';

export const USER_DATA_EXPORT_FORMAT = 'audiobook-server-user-data' as const;
export const USER_DATA_EXPORT_VERSION = 1 as const;

export const LEGACY_USER_DATA_SYNC_CATEGORIES = [
  'preferences',
  'progress',
  'listeningSessions',
  'bookmarks',
  'playbackHistory',
  'collections',
  'notes',
] as const;

export const USER_DATA_SYNC_CATEGORIES = [
  'preferences',
  'progress',
  'readingProgress',
  'listeningSessions',
  'bookmarks',
  'playbackHistory',
  'collections',
  'notes',
  'userRatings',
  'archivedUserData',
  'hardcoverMappings',
  'missingAndUpcoming',
  'ratings',
  'loudness',
  'bookMetadata',
  'chapters',
  'bookCovers',
  'authorSeriesProfiles',
  'serverConfig',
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
  ebookSha256: z.string().nullable().optional(),
  ebookSha256s: z.array(z.string()).optional(),
  tracks: z.record(z.string(), PortableTrackRefSchema).optional(),
});
export type PortableBookRef = z.infer<typeof PortableBookRefSchema>;

export const PortablePreferencesSchema = UpdatePreferencesBodySchema.extend({
  // Accept arbitrary strings for theme/preset enums so snapshots exported from a newer server
  // with newly added built-in themes or presets do not fail validation on older peers;
  // buildPreferencesRow normalizes unknown values safely on import.
  theme: z.string().max(120).optional(),
  androidTheme: z.string().max(120).nullable().optional(),
  favoriteThemes: z.array(z.string().max(120)).max(200).optional(),
  eqPreset: z.string().max(64).optional(),
  sleepTimerResetTonePreset: z.string().max(64).optional(),
  sleepTimerWarningTonePreset: z.string().max(64).optional(),
  headsetRewindTonePreset: z.string().max(64).optional(),
  uiLocale: z.string().max(32).optional(),
  updatedAt: z.string().nullable().optional(),
});

export const PortablePreferredVersionSchema = z.object({
  isPrimary: z.boolean(),
  format: z.string(),
  codec: z.string().nullable().optional().default(null),
  bitrate: z.number().int().nullable().optional().default(null),
  mono: z.boolean().optional().default(false),
  label: z.string(),
});
export type PortablePreferredVersion = z.infer<typeof PortablePreferredVersionSchema>;

export const PortableProgressEntrySchema = z.object({
  bookKey: z.string().min(1),
  trackKey: z.string().nullable().optional().default(null),
  preferredVersion: PortablePreferredVersionSchema.nullable().optional(),
  positionSec: z.number().finite().min(0),
  overallPositionSec: z.number().finite().min(0).nullable().optional(),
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

export const PortableReadingProgressEntrySchema = z.object({
  bookKey: z.string().min(1),
  cfi: z.string().nullable().optional().default(null),
  fraction: z.number().finite().min(0).max(1),
  chapterIndex: z.number().int().min(0).nullable().optional().default(null),
  chapterTitle: z.string().nullable().optional().default(null),
  chapterFraction: z.number().finite().min(0).max(1).nullable().optional().default(null),
  ebookSha256: z.string().nullable().optional().default(null),
  ebookFilename: z.string().nullable().optional().default(null),
  ebookIsPrimary: z.boolean().optional(),
  clientUpdatedAt: z.string().min(1),
  serverUpdatedAt: z.string().min(1),
});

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

export const PortablePlaybackHistorySchema = z.object({
  id: z.string().min(1).optional(),
  bookKey: z.string().min(1),
  trackKey: z.string().nullable().optional().default(null),
  positionSec: z.number().finite().min(0),
  overallPositionSec: z.number().finite().min(0).nullable().optional(),
  chapterTitle: z.string().nullable().optional().default(null),
  reason: z.string().default('seek'),
  createdAt: z.string().min(1),
});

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
  isSmart: z.boolean().optional().default(false),
  smartRules: nullableRef(SmartCollectionRulesSchema).optional().default(null),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
  books: z.array(PortableCollectionBookSchema).default([]),
});

export const PortableNotesSchema = z.object({
  content: z.string(),
  updatedAt: z.string().min(1),
});

// ─── New User Data Categories ────────────────────────────────────────────────

export const PortableArchivedProgressSchema = z.object({
  asin: z.string().nullable().optional().default(null),
  isbn: z.string().nullable().optional().default(null),
  normalizedTitle: z.string().min(1),
  normalizedAuthor: z.string().nullable().optional().default(null),
  relativePath: z.string(),
  durationSec: z.number().finite().min(0).default(0),
  trackIndex: z.number().int().min(0).nullable().optional().default(null),
  positionSec: z.number().finite().min(0),
  overallPositionSec: z.number().finite().min(0).nullable().optional().default(null),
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
  archivedAt: z.string().min(1),
});

export const PortableArchivedBookmarkSchema = z.object({
  asin: z.string().nullable().optional().default(null),
  isbn: z.string().nullable().optional().default(null),
  normalizedTitle: z.string().min(1),
  normalizedAuthor: z.string().nullable().optional().default(null),
  relativePath: z.string(),
  durationSec: z.number().finite().min(0).default(0),
  trackIndex: z.number().int().min(0).nullable().optional().default(null),
  positionSec: z.number().finite().min(0),
  timeSec: z.number().finite().min(0),
  title: z.string(),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
  archivedAt: z.string().min(1),
});

export const PortableArchivedUserRatingSchema = z.object({
  asin: z.string().nullable().optional().default(null),
  isbn: z.string().nullable().optional().default(null),
  normalizedTitle: z.string().min(1),
  normalizedAuthor: z.string().nullable().optional().default(null),
  relativePath: z.string(),
  durationSec: z.number().finite().min(0).default(0),
  rating: z.number().finite().min(0.5).max(5).nullable().optional().default(null),
  review: z.string().nullable().optional().default(null),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
  archivedAt: z.string().min(1),
});

export const PortableUserRatingSchema = z.object({
  bookKey: z.string().min(1),
  rating: z.number().finite().min(0.5).max(5).nullable().optional().default(null),
  review: z.string().nullable().optional().default(null),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});

export const PortableArchivedBookCollectionSchema = z.object({
  collectionName: z.string().min(1),
  asin: z.string().nullable().optional().default(null),
  isbn: z.string().nullable().optional().default(null),
  normalizedTitle: z.string().min(1),
  normalizedAuthor: z.string().nullable().optional().default(null),
  relativePath: z.string(),
  durationSec: z.number().finite().min(0).default(0),
  sortOrder: z.number().int().min(0).default(0),
  addedAt: z.string().min(1),
  archivedAt: z.string().min(1),
});

export const PortableArchivedHardcoverBookSchema = z.object({
  asin: z.string().nullable().optional().default(null),
  isbn: z.string().nullable().optional().default(null),
  normalizedTitle: z.string().min(1),
  normalizedAuthor: z.string().nullable().optional().default(null),
  relativePath: z.string(),
  durationSec: z.number().finite().min(0).default(0),
  hardcoverBookId: z.number().int(),
  hardcoverEditionId: z.number().int().nullable().optional().default(null),
  hardcoverSlug: z.string().nullable().optional().default(null),
  hardcoverTitle: z.string().nullable().optional().default(null),
  hardcoverUserBookId: z.number().int().nullable().optional().default(null),
  hardcoverReadId: z.number().int().nullable().optional().default(null),
  matchMethod: z.string().min(1),
  editionAudioSeconds: z.number().int().nullable().optional().default(null),
  editionPages: z.number().int().nullable().optional().default(null),
  lastSyncedPositionSec: z.number().finite().nullable().optional().default(null),
  lastSyncedFinished: z.boolean().optional().default(false),
  lastSyncedRating: z.number().finite().nullable().optional().default(null),
  lastSyncedReview: z.string().nullable().optional().default(null),
  lastSyncedAt: z.string().nullable().optional().default(null),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
  archivedAt: z.string().min(1),
});

export const PortableArchivedReadingProgressSchema = z.object({
  asin: z.string().nullable().optional().default(null),
  isbn: z.string().nullable().optional().default(null),
  ebookSha256: z.string().nullable().optional().default(null),
  ebookFilename: z.string().nullable().optional().default(null),
  titleNorm: z.string().min(1),
  authorNorm: z.string().nullable().optional().default(null),
  relativePathNorm: z.string().nullable().optional().default(null),
  cfi: z.string().nullable().optional().default(null),
  fraction: z.number().finite().min(0).max(1).default(0),
  chapterIndex: z.number().int().min(0).nullable().optional().default(null),
  chapterTitle: z.string().nullable().optional().default(null),
  chapterFraction: z.number().finite().min(0).max(1).nullable().optional().default(null),
  clientUpdatedAt: z.string().min(1),
  serverUpdatedAt: z.string().min(1),
  archivedAt: z.string().min(1),
});

export const PortableArchivedUserDataSchema = z.object({
  progress: z.array(PortableArchivedProgressSchema).default([]),
  bookmarks: z.array(PortableArchivedBookmarkSchema).default([]),
  userRatings: z.array(PortableArchivedUserRatingSchema).optional().default([]),
  bookCollections: z.array(PortableArchivedBookCollectionSchema).optional().default([]),
  hardcoverBooks: z.array(PortableArchivedHardcoverBookSchema).optional().default([]),
  readingProgress: z.array(PortableArchivedReadingProgressSchema).optional().default([]),
});

export const PortableHardcoverPrefsSchema = z.object({
  autoSync: z.boolean(),
  syncReviews: z.boolean().optional().default(false),
  minProgressPercent: z.number().finite().min(0).max(100),
  minMatchConfidence: z.number().finite().min(0).max(1),
  updatedAt: z.string().min(1),
});

export const PortableHardcoverBookMappingSchema = z.object({
  bookKey: z.string().min(1),
  hardcoverBookId: z.number().int(),
  hardcoverEditionId: z.number().int().nullable().optional().default(null),
  hardcoverSlug: z.string().nullable().optional().default(null),
  hardcoverTitle: z.string().nullable().optional().default(null),
  hardcoverUserBookId: z.number().int().nullable().optional().default(null),
  hardcoverReadId: z.number().int().nullable().optional().default(null),
  matchMethod: z.string().min(1),
  editionAudioSeconds: z.number().int().nullable().optional().default(null),
  editionPages: z.number().int().nullable().optional().default(null),
  lastSyncedPositionSec: z.number().finite().nullable().optional().default(null),
  lastSyncedFinished: z.boolean().optional().default(false),
  lastSyncedRating: z.number().finite().nullable().optional().default(null),
  lastSyncedReview: z.string().nullable().optional().default(null),
  lastSyncedAt: z.string().nullable().optional().default(null),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});

export const PortableHardcoverMappingsSchema = z.object({
  prefs: PortableHardcoverPrefsSchema.nullable().optional().default(null),
  books: z.array(PortableHardcoverBookMappingSchema).default([]),
});

// ─── Catalog & Server Categories ─────────────────────────────────────────────

export const PortableSeriesMissingSchema = z.object({
  name: z.string().min(1),
  nameLower: z.string().min(1),
  audibleMissingCount: z.number().int().nullable().optional().default(null),
  audibleMissingJson: z.string().nullable().optional().default(null),
  audibleCheckedAt: z.string().nullable().optional().default(null),
  audibleCheckedRegion: z.string().nullable().optional().default(null),
  ignoreMissingReleased: z.boolean().optional().default(false),
  tracked: z.boolean().optional().default(false),
  trackedLibraryName: z.string().nullable().optional().default(null),
  trackedAuthorHint: z.string().nullable().optional().default(null),
  updatedAt: z.string().min(1),
});
export type PortableSeriesMissing = z.infer<typeof PortableSeriesMissingSchema>;

export const PortableAuthorMissingSchema = z.object({
  name: z.string().min(1),
  nameLower: z.string().min(1),
  audibleMissingCount: z.number().int().nullable().optional().default(null),
  audibleMissingJson: z.string().nullable().optional().default(null),
  audibleCheckedAt: z.string().nullable().optional().default(null),
  audibleCheckedRegion: z.string().nullable().optional().default(null),
  updatedAt: z.string().min(1),
});
export type PortableAuthorMissing = z.infer<typeof PortableAuthorMissingSchema>;

export const PortableNarratorMissingSchema = z.object({
  name: z.string().min(1),
  nameLower: z.string().min(1),
  audibleMissingCount: z.number().int().nullable().optional().default(null),
  audibleMissingJson: z.string().nullable().optional().default(null),
  audibleCheckedAt: z.string().nullable().optional().default(null),
  audibleCheckedRegion: z.string().nullable().optional().default(null),
  audibleIncludeHardcover: z.boolean().nullable().optional().default(null),
  updatedAt: z.string().min(1),
});
export type PortableNarratorMissing = z.infer<typeof PortableNarratorMissingSchema>;

export const PortableUnmonitoredMissingBookSchema = z.object({
  key: z.string().min(1),
  asin: z.string().nullable().optional().default(null),
  seriesName: z.string().nullable().optional().default(null),
  sequence: z.string().nullable().optional().default(null),
  title: z.string().min(1),
  authorLabel: z.string().nullable().optional().default(null),
  createdAt: z.string().min(1),
});

export const PortableTrackedBookSchema = z.object({
  title: z.string().min(1),
  subtitle: z.string().nullable().optional().default(null),
  authors: z.array(z.string()).default([]),
  narrators: z.array(z.string()).default([]),
  seriesName: z.string().nullable().optional().default(null),
  seriesSequence: z.string().nullable().optional().default(null),
  description: z.string().nullable().optional().default(null),
  publishedDate: z.string().nullable().optional().default(null),
  publishedYear: z.number().int().nullable().optional().default(null),
  durationSec: z.number().nonnegative().nullable().optional().default(null),
  coverUrl: z.string().nullable().optional().default(null),
  asin: z.string().nullable().optional().default(null),
  isbn: z.string().nullable().optional().default(null),
  audibleUrl: z.string().nullable().optional().default(null),
  region: z.string().default('us'),
  source: z.enum(['audible', 'hardcover', 'manual']).default('audible'),
  externalId: z.string().nullable().optional().default(null),
  rating: z.number().min(0).max(5).nullable().optional().default(null),
  ratingCount: z.number().int().nonnegative().nullable().optional().default(null),
  libraryName: z.string().nullable().optional().default(null),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});

export const PortableMissingAndUpcomingSchema = z.object({
  series: z.array(PortableSeriesMissingSchema).default([]),
  authors: z.array(PortableAuthorMissingSchema).default([]),
  narrators: z.array(PortableNarratorMissingSchema).optional().default([]),
  unmonitored: z.array(PortableUnmonitoredMissingBookSchema).default([]),
  trackedBooks: z.array(PortableTrackedBookSchema).default([]),
});

export const PortableBookRatingSchema = z.object({
  bookKey: z.string().min(1),
  rating: z.number().finite().nullable().optional().default(null),
  ratingCount: z.number().int().nullable().optional().default(null),
  ratingSource: z.string().nullable().optional().default(null),
  ratingCheckedAt: z.string().nullable().optional().default(null),
});
export type PortableBookRating = z.infer<typeof PortableBookRatingSchema>;

export const PortableBookLoudnessSchema = z.object({
  bookKey: z.string().min(1),
  loudnessI: z.number().finite(),
  loudnessTp: z.number().finite().nullable().optional().default(null),
  loudnessLra: z.number().finite().nullable().optional().default(null),
  loudnessAnalyzedAt: z.string().nullable().optional().default(null),
});
export type PortableBookLoudness = z.infer<typeof PortableBookLoudnessSchema>;

export const PortableBookMetadataSchema = z.object({
  bookKey: z.string().min(1),
  title: z.string().min(1),
  subtitle: z.string().nullable().optional().default(null),
  authors: z.array(z.string()).default([]),
  narrators: z.array(z.string()).default([]),
  series: z
    .array(
      z.object({
        name: z.string().min(1),
        sequence: z.string().nullable().optional().default(null),
      })
    )
    .default([]),
  publisher: z.string().nullable().optional().default(null),
  description: z.string().nullable().optional().default(null),
  publishedYear: z.number().int().nullable().optional().default(null),
  publishedDate: z.string().nullable().optional().default(null),
  genres: z.array(z.string()).default([]),
  tags: z.array(z.string()).default([]),
  language: z.string().nullable().optional().default(null),
  asin: z.string().nullable().optional().default(null),
  isbn: z.string().nullable().optional().default(null),
  explicit: z.boolean().optional().default(false),
  abridged: z.boolean().optional().default(false),
  dramatized: z.boolean().optional().default(false),
  matchedSource: z.string().nullable().optional().default(null),
  matchedSourceUrl: z.string().nullable().optional(),
  matchedMethod: z.string().nullable().optional().default(null),
  matchedAt: z.string().nullable().optional().default(null),
  audioTranscript: z.string().nullable().optional(),
  metadataUpdatedAt: z.string().nullable().optional(),
  updatedAt: z.string().min(1),
});
export type PortableBookMetadata = z.infer<typeof PortableBookMetadataSchema>;

export const PortableBookChapterItemSchema = z.object({
  title: z.string(),
  startSec: z.number().finite().min(0),
  endSec: z.number().finite().min(0),
});

export const PortableBookChaptersSchema = z.object({
  bookKey: z.string().min(1),
  updatedAt: z.string().min(1),
  chaptersUpdatedAt: z.string().nullable().optional(),
  chapters: z.array(PortableBookChapterItemSchema),
});
export type PortableBookChapters = z.infer<typeof PortableBookChaptersSchema>;

export const PortableBookCoverManifestSchema = z.object({
  bookKey: z.string().min(1),
  coverHash: z.string().min(1),
  coverMime: z.string().nullable().optional().default(null),
  coverMtimeMs: z.number().finite().min(0),
  coverUpdatedAt: z.string().nullable().optional(),
});
export type PortableBookCoverManifest = z.infer<typeof PortableBookCoverManifestSchema>;

export const PortableBookEbookManifestSchema = z.object({
  bookKey: z.string().min(1),
  sourceEbookId: z.string().min(1).optional(),
  sha256: z.string().min(1),
  filename: z.string().min(1),
  label: z.string().nullable().optional().default(null),
  isPrimary: z.boolean().optional(),
  mimeType: z.string().nullable().optional().default(null),
  sizeBytes: z.number().int().nonnegative(),
  updatedAt: z.string().min(1),
});
export type PortableBookEbookManifest = z.infer<typeof PortableBookEbookManifestSchema>;

export const PortableBookEbookAlignmentManifestSchema = z.object({
  bookKey: z.string().min(1),
  ebookSha256: z.string().min(1),
  versionId: z.string().min(1).default('primary'),
  cueCount: z.number().int().nonnegative(),
  matchedRatio: z.number().min(0).max(1),
  whisperModel: z.string().nullable().optional().default(null),
  durationMs: z.number().int().nonnegative().nullable().optional().default(null),
  updatedAt: z.string().min(1),
});
export type PortableBookEbookAlignmentManifest = z.infer<
  typeof PortableBookEbookAlignmentManifestSchema
>;

export const PortableAuthorProfileSchema = z.object({
  sourceAuthorId: z.string().min(1),
  name: z.string().min(1),
  nameLower: z.string().min(1),
  bio: z.string().nullable().optional().default(null),
  imageHash: z.string().nullable().optional().default(null),
  imageMtimeMs: z.number().finite().min(0).nullable().optional().default(null),
  updatedAt: z.string().min(1),
});
export type PortableAuthorProfile = z.infer<typeof PortableAuthorProfileSchema>;

export const PortableSeriesProfileSchema = z.object({
  name: z.string().min(1),
  nameLower: z.string().min(1),
  description: z.string().nullable().optional().default(null),
  updatedAt: z.string().min(1),
});
export type PortableSeriesProfile = z.infer<typeof PortableSeriesProfileSchema>;

export const PortableAuthorSeriesProfilesSchema = z.object({
  authors: z.array(PortableAuthorProfileSchema).default([]),
  series: z.array(PortableSeriesProfileSchema).default([]),
});

export const PortableInboxSettingsSchema = z.object({
  audibleRegion: z.string().optional().default('us'),
  autoQuickMatch: z.boolean().optional().default(true),
  excludeTranslators: z.boolean().optional().default(true),
  analyzeLoudness: z.boolean().optional().default(true),
  defaultLibraryName: z.string().nullable().optional().default(null),
  routingRules: z
    .array(
      z.object({
        id: z.string().min(1),
        libraryName: z.string().min(1),
        field: z.string().min(1),
        pattern: z.string(),
        enabled: z.boolean(),
      })
    )
    .default([]),
  updatedAt: z.string().min(1),
});
export type PortableInboxSettings = z.infer<typeof PortableInboxSettingsSchema>;

export const PortableAudioIdentifySettingsSchema = z.object({
  provider: z.enum(['gemini', 'openai_compatible']).optional().default('gemini'),
  geminiModel: z.string().min(1).max(120).optional().default('gemini-3.5-flash-lite'),
  openaiBaseUrl: z.string().min(1).max(300).optional().default('https://api.openai.com/v1'),
  openaiModel: z.string().min(1).max(120).optional().default('whisper-1'),
  introSeconds: z.number().int().min(10).max(300).optional().default(60),
  outroSeconds: z.number().int().min(0).max(300).optional().default(45),
  autoFallbackInInbox: z.boolean().optional().default(false),
  updatedAt: z.string().min(1),
});
export type PortableAudioIdentifySettings = z.infer<typeof PortableAudioIdentifySettingsSchema>;

export const PortableLibraryConfigSchema = z.object({
  libraryName: z.string().min(1),
  icon: z.string().min(1).optional(),
  usePathFallback: z.boolean().optional(),
  displayOrder: z.number().int().optional(),
  organizationConfigJson: z.string().nullable().optional(),
  updatedAt: z.string().min(1),
});
export type PortableLibraryConfig = z.infer<typeof PortableLibraryConfigSchema>;

export const PortableServerConfigSchema = z.object({
  appSettings: z
    .record(
      z.string(),
      z.object({
        valueJson: z.string(),
        updatedAt: z.string().min(1),
      })
    )
    .default({}),
  inboxSettings: PortableInboxSettingsSchema.nullable().optional().default(null),
  audioIdentifySettings: PortableAudioIdentifySettingsSchema.nullable().optional().default(null),
  libraryOrganizerConfigs: z
    .array(
      z.object({
        libraryName: z.string().min(1),
        organizationConfigJson: z.string(),
        updatedAt: z.string().min(1),
      })
    )
    .default([]),
  libraryConfigs: z.array(PortableLibraryConfigSchema).optional().default([]),
});

export const UserDataExportV1Schema = z.object({
  format: z.literal(USER_DATA_EXPORT_FORMAT),
  version: z.literal(USER_DATA_EXPORT_VERSION),
  exportedAt: z.string().min(1),
  supportedCategories: z.array(z.string()).optional(),
  source: z.object({
    username: z.string().min(1),
  }),
  books: z.record(z.string(), PortableBookRefSchema).default({}),
  preferences: PortablePreferencesSchema.nullable().optional(),
  progress: z.array(PortableProgressEntrySchema).optional(),
  readingProgress: z.array(PortableReadingProgressEntrySchema).optional(),
  listeningSessions: z.array(PortableListeningSessionSchema).optional(),
  bookmarks: z.array(PortableBookmarkSchema).optional(),
  playbackHistory: z.array(PortablePlaybackHistorySchema).optional(),
  collections: z.array(PortableCollectionSchema).optional(),
  notes: PortableNotesSchema.nullable().optional(),
  userRatings: z.array(PortableUserRatingSchema).optional(),
  archivedUserData: PortableArchivedUserDataSchema.optional(),
  hardcoverMappings: PortableHardcoverMappingsSchema.optional(),
  missingAndUpcoming: PortableMissingAndUpcomingSchema.optional(),
  ratings: z.array(PortableBookRatingSchema).optional(),
  loudness: z.array(PortableBookLoudnessSchema).optional(),
  bookMetadata: z.array(PortableBookMetadataSchema).optional(),
  chapters: z.array(PortableBookChaptersSchema).optional(),
  bookCovers: z.array(PortableBookCoverManifestSchema).optional(),
  bookEbooks: z.array(PortableBookEbookManifestSchema).optional(),
  bookEbookAlignments: z.array(PortableBookEbookAlignmentManifestSchema).optional(),
  authorSeriesProfiles: PortableAuthorSeriesProfilesSchema.optional(),
  serverConfig: PortableServerConfigSchema.optional(),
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

export interface NeededBookCoverTransfer {
  sourceBookKey: string;
  targetBookId: string;
  expectedHash: string;
  expectedMtimeMs: number;
  expectedMime: string | null;
  expectedCoverUpdatedAt?: string | null;
}

export interface NeededAuthorImageTransfer {
  sourceAuthorId: string;
  authorNameLower: string;
  targetAuthorId: string;
  expectedHash: string;
  expectedMtimeMs: number;
}

export interface NeededBookEbookTransfer {
  sourceBookKey: string;
  sourceEbookId?: string;
  targetBookId: string;
  expectedSha256: string;
  expectedFilename: string;
  expectedLabel?: string | null;
  expectedIsPrimary?: boolean;
  expectedUpdatedAt: string;
}

export interface NeededBookEbookAlignmentTransfer {
  sourceBookKey: string;
  targetBookId: string;
  expectedEbookSha256: string;
  expectedVersionId: string;
  expectedWhisperModel: string | null;
  expectedDurationMs: number | null;
  expectedUpdatedAt: string;
}

export interface UserDataImportResult {
  dryRun: boolean;
  mode: UserDataSyncMode;
  categories: UserDataSyncCategory[];
  bookMatching: BookMatchSummary;
  stats: Record<UserDataSyncCategory, CategorySyncStats>;
  changes?: UserDataSyncChangeItem[];
  totalChangeItems?: number;
  neededBookCovers?: NeededBookCoverTransfer[];
  neededAuthorImages?: NeededAuthorImageTransfer[];
  neededBookEbooks?: NeededBookEbookTransfer[];
  neededBookEbookAlignments?: NeededBookEbookAlignmentTransfer[];
}
