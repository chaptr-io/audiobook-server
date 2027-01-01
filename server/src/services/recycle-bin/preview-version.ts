import { existsSync } from 'node:fs';
import { basename, extname, resolve } from 'node:path';
import { and, asc, eq, inArray, isNotNull } from 'drizzle-orm';
import { books, bookVersions, chapters, libraryFolders, tracks } from '../../db/schema';
import {
  isRealPathInsideAnyRoot,
  isStrictlyInsideRoot,
  resolvePathInsideRoot,
} from '../../lib/path-safety';
import type { AppDependencies } from '../../types';
import type { RecycledPlaybackDetail } from './preview-schema';
import { getBookRootDir } from '../libraries';
import { RECYCLED_INBOX_AUDIO_MIME_TYPES } from './types';

function resolveRecycledVersionContext(
  deps: Pick<AppDependencies, 'db' | 'config'>,
  versionId: string
) {
  const row = deps.db
    .select({
      version: bookVersions,
      book: books,
      folderPath: libraryFolders.fullPath,
    })
    .from(bookVersions)
    .innerJoin(books, eq(bookVersions.bookId, books.id))
    .leftJoin(libraryFolders, eq(books.folderId, libraryFolders.id))
    .where(and(eq(bookVersions.id, versionId), isNotNull(bookVersions.trashedAt)))
    .get();

  if (!row?.version.trashedRecycleDir) return null;

  const rootDir = resolve(row.folderPath ?? getBookRootDir(deps.db, deps.config, row.book));
  const recycleAbsDir = resolvePathInsideRoot(rootDir, row.version.trashedRecycleDir);
  if (
    !recycleAbsDir ||
    !isStrictlyInsideRoot(rootDir, recycleAbsDir) ||
    !isRealPathInsideAnyRoot([rootDir], recycleAbsDir)
  ) {
    return null;
  }

  return {
    version: row.version,
    book: row.book,
    rootDir,
    recycleAbsDir,
  };
}

export function resolveRecycledVersionPreviewFile(
  deps: Pick<AppDependencies, 'db' | 'config'>,
  versionId: string,
  trackIndex = 0
): { filePath: string; mimeType: string } | null {
  if (!Number.isInteger(trackIndex) || trackIndex < 0) return null;
  const ctx = resolveRecycledVersionContext(deps, versionId);
  if (!ctx) return null;

  const versionTracks = deps.db
    .select()
    .from(tracks)
    .where(eq(tracks.versionId, versionId))
    .orderBy(asc(tracks.trackIndex))
    .all();

  const target = versionTracks[trackIndex];
  if (!target) return null;

  const filePath = resolvePathInsideRoot(ctx.rootDir, target.relativePath);
  if (
    !filePath ||
    !isStrictlyInsideRoot(ctx.recycleAbsDir, filePath) ||
    !existsSync(filePath) ||
    !isRealPathInsideAnyRoot([ctx.recycleAbsDir], filePath)
  ) {
    return null;
  }

  const mimeType =
    target.mimeType ||
    RECYCLED_INBOX_AUDIO_MIME_TYPES[extname(filePath).toLowerCase()] ||
    'audio/mpeg';
  return { filePath, mimeType };
}

export function getRecycledVersionPlaybackDetail(
  deps: Pick<AppDependencies, 'db' | 'config'>,
  versionId: string
): RecycledPlaybackDetail | null {
  const ctx = resolveRecycledVersionContext(deps, versionId);
  if (!ctx || !existsSync(ctx.recycleAbsDir)) return null;

  const { version, book, rootDir, recycleAbsDir } = ctx;
  const versionTracks = deps.db
    .select()
    .from(tracks)
    .where(eq(tracks.versionId, versionId))
    .orderBy(asc(tracks.trackIndex))
    .all();

  const existingEntries: Array<{
    track: (typeof versionTracks)[number];
    origIdx: number;
    filePath: string;
  }> = [];
  for (let i = 0; i < versionTracks.length; i++) {
    const t = versionTracks[i]!;
    const filePath = resolvePathInsideRoot(rootDir, t.relativePath);
    if (
      filePath &&
      isStrictlyInsideRoot(recycleAbsDir, filePath) &&
      existsSync(filePath) &&
      isRealPathInsideAnyRoot([recycleAbsDir], filePath)
    ) {
      existingEntries.push({ track: t, origIdx: i, filePath });
    }
  }
  if (existingEntries.length === 0) return null;

  const trackOrderById = new Map(existingEntries.map((e, idx) => [e.track.id, idx]));
  const versionChapters = deps.db
    .select()
    .from(chapters)
    .where(
      inArray(
        chapters.trackId,
        existingEntries.map((e) => e.track.id)
      )
    )
    .orderBy(asc(chapters.chapterIndex))
    .all()
    .sort((a, b) => {
      const trackDiff =
        (trackOrderById.get(a.trackId) ?? Number.MAX_SAFE_INTEGER) -
        (trackOrderById.get(b.trackId) ?? Number.MAX_SAFE_INTEGER);
      return trackDiff !== 0 ? trackDiff : a.chapterIndex - b.chapterIndex;
    });

  const encodedId = encodeURIComponent(version.id);
  const coverUrl = book.coverPath
    ? `/api/books/${encodeURIComponent(book.id)}/cover${
        book.coverHash ? `?v=${encodeURIComponent(book.coverHash)}` : ''
      }`
    : null;

  let totalDurationSec = 0;
  let totalSizeBytes = 0;
  const tracksOut = existingEntries.map(({ track: t, origIdx, filePath }, i) => {
    totalDurationSec += t.durationSec;
    totalSizeBytes += t.sizeBytes;
    const streamUrl = `/api/admin/recycle-bin/versions/${encodedId}/stream?track=${origIdx}`;
    const mimeType =
      t.mimeType ||
      RECYCLED_INBOX_AUDIO_MIME_TYPES[extname(filePath).toLowerCase()] ||
      'audio/mpeg';
    return {
      id: t.id,
      bookId: version.id,
      filename: t.filename,
      relativePath: t.relativePath,
      fullPath: filePath,
      title: t.title || basename(t.filename, extname(t.filename)),
      trackIndex: i,
      discNumber: t.discNumber,
      trackNumber: t.trackNumber ?? i + 1,
      durationSec: t.durationSec,
      sizeBytes: t.sizeBytes,
      mimeType,
      codec: t.codec,
      bitrate: t.bitrate,
      streamUrl,
      downloadUrl: streamUrl,
    };
  });

  const chaptersOut = versionChapters.map((ch) => ({
    id: ch.id,
    bookId: version.id,
    trackId: ch.trackId,
    chapterIndex: ch.chapterIndex,
    title: ch.title,
    startSec: ch.startSec,
    endSec: ch.endSec,
  }));

  return {
    id: version.id,
    libraryId: book.libraryId,
    title: `${book.title} (${version.label})`,
    subtitle: book.subtitle,
    author: book.author,
    narrator: book.narrator,
    series: book.series,
    seriesIndex: book.seriesIndex,
    authors: [],
    narrators: [],
    seriesList: [],
    publisher: book.publisher,
    description: null,
    publishedYear: book.publishedYear,
    publishedDate: book.publishedDate,
    genres: [],
    tags: [],
    language: book.language,
    asin: book.asin,
    isbn: book.isbn,
    explicit: book.explicit,
    abridged: book.abridged,
    durationSec: totalDurationSec > 0 ? totalDurationSec : version.durationSec || book.durationSec,
    sizeBytes: totalSizeBytes > 0 ? totalSizeBytes : version.totalSizeBytes,
    chapterCount: chaptersOut.length,
    isSingleFile: existingEntries.length === 1,
    isOrganized: null,
    fileMetadataSynced: null,
    fileMetadataDiffCount: null,
    hasCover: Boolean(book.coverPath),
    coverUrl,
    isMatched: false,
    matchedSource: null,
    matchedSourceUrl: null,
    matchedMethod: null,
    matchedAt: null,
    missingAt: null,
    createdAt: version.createdAt,
    updatedAt: version.updatedAt,
    progress: null,
    folderId: book.folderId,
    folderFullPath: rootDir,
    relativePath: version.trashedRecycleDir,
    fullPath: recycleAbsDir,
    pathKind: 'folder',
    tracks: tracksOut,
    chapters: chaptersOut,
    bookmarks: [],
  };
}
