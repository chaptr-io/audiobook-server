import { z } from '@hono/zod-openapi';

export const RecycledPlaybackTrackSchema = z.object({
  id: z.string(),
  bookId: z.string(),
  filename: z.string(),
  relativePath: z.string(),
  fullPath: z.string(),
  title: z.string().nullable(),
  trackIndex: z.number().int(),
  discNumber: z.number().int().nullable(),
  trackNumber: z.number().int().nullable(),
  durationSec: z.number(),
  sizeBytes: z.number(),
  mimeType: z.string(),
  codec: z.string().nullable(),
  bitrate: z.number().nullable(),
  streamUrl: z.string(),
  downloadUrl: z.string(),
});

export const RecycledPlaybackChapterSchema = z.object({
  id: z.string(),
  bookId: z.string(),
  trackId: z.string(),
  chapterIndex: z.number().int(),
  title: z.string(),
  startSec: z.number(),
  endSec: z.number(),
});

export type RecycledPlaybackTrack = z.infer<typeof RecycledPlaybackTrackSchema>;
export type RecycledPlaybackChapter = z.infer<typeof RecycledPlaybackChapterSchema>;

export const RecycledPlaybackDetailSchema = z
  .object({
    id: z.string(),
    libraryId: z.string().nullable(),
    title: z.string(),
    subtitle: z.string().nullable(),
    author: z.string().nullable(),
    narrator: z.string().nullable(),
    series: z.string().nullable(),
    seriesIndex: z.string().nullable(),
    authors: z.array(z.unknown()),
    narrators: z.array(z.unknown()),
    seriesList: z.array(z.unknown()),
    publisher: z.string().nullable(),
    description: z.string().nullable(),
    publishedYear: z.number().int().nullable(),
    publishedDate: z.string().nullable(),
    genres: z.array(z.string()),
    tags: z.array(z.string()),
    language: z.string().nullable(),
    asin: z.string().nullable(),
    isbn: z.string().nullable(),
    explicit: z.boolean(),
    abridged: z.boolean(),
    durationSec: z.number(),
    sizeBytes: z.number(),
    chapterCount: z.number().int(),
    isSingleFile: z.boolean(),
    isOrganized: z.boolean().nullable(),
    fileMetadataSynced: z.boolean().nullable(),
    fileMetadataDiffCount: z.number().int().nullable(),
    hasCover: z.boolean(),
    coverUrl: z.string().nullable(),
    isMatched: z.boolean(),
    matchedSource: z.string().nullable(),
    matchedSourceUrl: z.string().nullable(),
    matchedMethod: z.string().nullable(),
    matchedAt: z.string().nullable(),
    missingAt: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
    progress: z.null(),
    folderId: z.string().nullable(),
    folderFullPath: z.string(),
    relativePath: z.string().nullable(),
    fullPath: z.string(),
    pathKind: z.enum(['file', 'folder']),
    tracks: z.array(RecycledPlaybackTrackSchema),
    chapters: z.array(RecycledPlaybackChapterSchema),
    bookmarks: z.array(z.unknown()),
  })
  .openapi('RecycledPlaybackDetail');

export type RecycledPlaybackDetail = z.infer<typeof RecycledPlaybackDetailSchema>;
