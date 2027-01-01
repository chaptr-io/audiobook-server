import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { basename, extname, join, resolve } from 'node:path';
import { eq } from 'drizzle-orm';
import { recycledInboxItems } from '../../db/schema';
import { createConcurrencyLimiter } from '../../lib/concurrency';
import { findEbooksInBookDir } from '../../lib/ebook-files';
import { getEbookMimeType, isEbookFilename } from '../../lib/ebook-formats';
import { extractEbookMetadataFromFileAsync as extractEpubMetadataFromFileAsync } from '../../lib/ebook-metadata';
import { probeAudioFileFast } from '../../lib/fast-probe';
import {
  extractEmbeddedCoverBytes,
  findExistingSidecarCoverPath,
  inspectImageBytes,
} from '../../lib/image-info';
import { naturalCompare } from '../../lib/natural-sort';
import { isRealPathInsideAnyRoot, isStrictlyInsideRoot } from '../../lib/path-safety';
import type { AppDependencies } from '../../types';
import type {
  RecycledPlaybackChapter,
  RecycledPlaybackDetail,
  RecycledPlaybackTrack,
} from './preview-schema';
import {
  RECYCLED_INBOX_AUDIO_MIME_TYPES,
  type RecycleBinMediaKind,
  type RecycledInboxAudioFile,
} from './types';

async function dirHasAudioFileRecursive(dirPath: string): Promise<boolean> {
  let entries;
  try {
    entries = await readdir(dirPath, { withFileTypes: true });
  } catch {
    return false;
  }

  const subdirs: string[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const child = join(dirPath, entry.name);
    if (entry.isFile()) {
      if (RECYCLED_INBOX_AUDIO_MIME_TYPES[extname(entry.name).toLowerCase()]) {
        return true;
      }
    } else if (entry.isDirectory()) {
      subdirs.push(child);
    }
  }

  for (const subdir of subdirs) {
    if (await dirHasAudioFileRecursive(subdir)) return true;
  }
  return false;
}

export async function detectRecycledInboxMediaKind(item: {
  sourceKind: string;
  originalRelativePath: string;
  binRelativePath: string;
  inboxRootPath: string;
  filesMoved: boolean;
}): Promise<RecycleBinMediaKind> {
  if (item.sourceKind === 'file') {
    return isEbookFilename(item.originalRelativePath || item.binRelativePath)
      ? 'ebook'
      : 'audiobook';
  }

  if (!item.filesMoved) return 'audiobook';

  const storedInboxRoot = resolve(item.inboxRootPath);
  const currentAbs = resolve(storedInboxRoot, item.binRelativePath);
  if (!isStrictlyInsideRoot(storedInboxRoot, currentAbs) || !existsSync(currentAbs)) {
    return 'audiobook';
  }

  try {
    const st = await stat(currentAbs);
    if (!st.isDirectory()) {
      return isEbookFilename(currentAbs) ? 'ebook' : 'audiobook';
    }
    if (await dirHasAudioFileRecursive(currentAbs)) {
      return 'audiobook';
    }
    return findEbooksInBookDir(currentAbs).length > 0 ? 'ebook' : 'audiobook';
  } catch {
    return 'audiobook';
  }
}

export function hasRecycledInboxEbook(item: {
  sourceKind: string;
  originalRelativePath: string;
  binRelativePath: string;
  inboxRootPath: string;
  filesMoved: boolean;
}): boolean {
  if (!item.filesMoved) return false;
  const storedInboxRoot = resolve(item.inboxRootPath);
  const currentAbs = resolve(storedInboxRoot, item.binRelativePath);
  if (!isStrictlyInsideRoot(storedInboxRoot, currentAbs) || !existsSync(currentAbs)) {
    return false;
  }
  try {
    const st = statSync(currentAbs);
    if (st.isFile()) {
      return isEbookFilename(currentAbs);
    }
    if (st.isDirectory()) {
      return findEbooksInBookDir(currentAbs).length > 0;
    }
  } catch {
    return false;
  }
  return false;
}

export function resolveRecycledInboxEbookFile(
  deps: Pick<AppDependencies, 'db'>,
  itemId: string
): {
  filePath: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  mtimeMs: number;
} | null {
  const item = deps.db
    .select()
    .from(recycledInboxItems)
    .where(eq(recycledInboxItems.id, itemId))
    .get();

  if (!item?.filesMoved) return null;

  const storedInboxRoot = resolve(item.inboxRootPath);
  const currentAbs = resolve(storedInboxRoot, item.binRelativePath);
  if (!isStrictlyInsideRoot(storedInboxRoot, currentAbs) || !existsSync(currentAbs)) {
    return null;
  }

  try {
    const st = statSync(currentAbs);
    const epubPath = st.isFile()
      ? isEbookFilename(currentAbs)
        ? currentAbs
        : null
      : st.isDirectory()
        ? (findEbooksInBookDir(currentAbs)[0] ?? null)
        : null;
    if (!epubPath) return null;
    if (!isRealPathInsideAnyRoot([storedInboxRoot], epubPath)) {
      return null;
    }
    const epubStat = statSync(epubPath);
    if (!epubStat.isFile()) return null;
    return {
      filePath: epubPath,
      filename: basename(epubPath),
      mimeType: getEbookMimeType(epubPath),
      sizeBytes: epubStat.size,
      mtimeMs: epubStat.mtimeMs,
    };
  } catch {
    return null;
  }
}

function collectAudioFilesRecursive(dirPath: string, out: RecycledInboxAudioFile[]): void {
  let entries;
  try {
    entries = readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return;
  }

  entries.sort((a, b) => naturalCompare(a.name, b.name));

  const subdirs: string[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const child = join(dirPath, entry.name);
    if (entry.isFile()) {
      const mimeType = RECYCLED_INBOX_AUDIO_MIME_TYPES[extname(entry.name).toLowerCase()];
      if (mimeType) {
        let sizeBytes = 0;
        try {
          sizeBytes = statSync(child).size;
        } catch {
          // ignore
        }
        out.push({ filePath: child, mimeType, filename: entry.name, sizeBytes });
      }
    } else if (entry.isDirectory()) {
      subdirs.push(child);
    }
  }

  for (const subdir of subdirs) {
    collectAudioFilesRecursive(subdir, out);
  }
}

function listRecycledInboxAudioFilesForItem(
  item: typeof recycledInboxItems.$inferSelect
): RecycledInboxAudioFile[] {
  if (!item.filesMoved) return [];

  const storedInboxRoot = resolve(item.inboxRootPath);
  const currentAbs = resolve(storedInboxRoot, item.binRelativePath);
  if (
    !isStrictlyInsideRoot(storedInboxRoot, currentAbs) ||
    !isRealPathInsideAnyRoot([storedInboxRoot], currentAbs)
  ) {
    return [];
  }
  if (!existsSync(currentAbs)) return [];

  try {
    const st = statSync(currentAbs);
    if (st.isFile()) {
      const mimeType = RECYCLED_INBOX_AUDIO_MIME_TYPES[extname(currentAbs).toLowerCase()];
      if (!mimeType) return [];
      return [
        {
          filePath: currentAbs,
          mimeType,
          filename: basename(currentAbs),
          sizeBytes: st.size,
        },
      ];
    }
    if (st.isDirectory()) {
      const files: RecycledInboxAudioFile[] = [];
      collectAudioFilesRecursive(currentAbs, files);
      return files.filter((f) => isRealPathInsideAnyRoot([storedInboxRoot], f.filePath));
    }
  } catch {
    return [];
  }
  return [];
}

export function listRecycledInboxAudioFiles(
  deps: Pick<AppDependencies, 'db'>,
  itemId: string
): RecycledInboxAudioFile[] {
  const item = deps.db
    .select()
    .from(recycledInboxItems)
    .where(eq(recycledInboxItems.id, itemId))
    .get();

  if (!item) return [];
  return listRecycledInboxAudioFilesForItem(item);
}

export function resolveRecycledInboxPreviewFile(
  deps: Pick<AppDependencies, 'db'>,
  itemId: string,
  trackIndex = 0
): { filePath: string; mimeType: string } | null {
  if (!Number.isInteger(trackIndex) || trackIndex < 0) return null;
  const files = listRecycledInboxAudioFiles(deps, itemId);
  const target = files[trackIndex];
  if (!target) return null;
  return { filePath: target.filePath, mimeType: target.mimeType };
}

export async function getRecycledInboxPlaybackDetail(
  deps: Pick<AppDependencies, 'db'>,
  itemId: string
): Promise<RecycledPlaybackDetail | null> {
  const item = deps.db
    .select()
    .from(recycledInboxItems)
    .where(eq(recycledInboxItems.id, itemId))
    .get();

  if (!item?.filesMoved) return null;

  const audioFiles = listRecycledInboxAudioFilesForItem(item);
  if (audioFiles.length === 0) return null;

  const encodedId = encodeURIComponent(item.id);
  const coverUrl = `/api/admin/recycle-bin/inbox/${encodedId}/cover`;

  const tracksOut: RecycledPlaybackTrack[] = [];
  const chaptersOut: RecycledPlaybackChapter[] = [];
  let totalDurationSec = 0;
  let totalSizeBytes = 0;
  let chapterIdx = 0;

  const limitProbe = createConcurrencyLimiter(4);
  const probedResults = await Promise.all(
    audioFiles.map((file) =>
      limitProbe.run(async () => {
        try {
          return await probeAudioFileFast(file.filePath);
        } catch {
          return null;
        }
      })
    )
  );

  for (let i = 0; i < audioFiles.length; i++) {
    const file = audioFiles[i]!;
    const probed = probedResults[i];
    const trackId = `${item.id}:track:${i}`;
    let durationSec = 0;
    let codec: string | null = null;
    let bitrate: number | null = null;
    let trackTitle: string | null = basename(file.filename, extname(file.filename));

    if (probed) {
      durationSec =
        Number.isFinite(probed.durationSec) && probed.durationSec > 0 ? probed.durationSec : 0;
      codec = probed.codec ?? null;
      bitrate = probed.bitrate ?? null;
      if (probed.title?.trim()) {
        trackTitle = probed.title.trim();
      }
      if (probed.chapters && probed.chapters.length > 0) {
        for (const ch of probed.chapters) {
          chaptersOut.push({
            id: `${item.id}:ch:${chapterIdx}`,
            bookId: item.id,
            trackId,
            chapterIndex: chapterIdx,
            title: ch.title || `Chapter ${chapterIdx + 1}`,
            startSec: ch.startSec,
            endSec: ch.endSec,
          });
          chapterIdx++;
        }
      }
    } else if (audioFiles.length === 1 && item.durationSec > 0) {
      durationSec = item.durationSec;
    }

    if (durationSec <= 0 && audioFiles.length === 1 && item.durationSec > 0) {
      durationSec = item.durationSec;
    }

    totalDurationSec += durationSec;
    totalSizeBytes += file.sizeBytes;
    const streamUrl = `/api/admin/recycle-bin/inbox/${encodedId}/stream?track=${i}`;

    tracksOut.push({
      id: trackId,
      bookId: item.id,
      filename: file.filename,
      relativePath: file.filename,
      fullPath: file.filePath,
      title: trackTitle,
      trackIndex: i,
      discNumber: null,
      trackNumber: i + 1,
      durationSec,
      sizeBytes: file.sizeBytes,
      mimeType: file.mimeType,
      codec,
      bitrate,
      streamUrl,
      downloadUrl: streamUrl,
    });
  }

  return {
    id: item.id,
    libraryId: null,
    title: item.title,
    subtitle: null,
    author: item.author,
    narrator: null,
    series: null,
    seriesIndex: null,
    authors: [],
    narrators: [],
    seriesList: [],
    publisher: null,
    description: null,
    publishedYear: null,
    publishedDate: null,
    genres: [],
    tags: [],
    language: null,
    asin: null,
    isbn: null,
    explicit: false,
    abridged: false,
    durationSec: totalDurationSec > 0 ? totalDurationSec : item.durationSec,
    sizeBytes: totalSizeBytes > 0 ? totalSizeBytes : (item.sizeBytes ?? 0),
    chapterCount: chaptersOut.length,
    isSingleFile: audioFiles.length === 1,
    isOrganized: null,
    fileMetadataSynced: null,
    fileMetadataDiffCount: null,
    hasCover: true,
    coverUrl,
    isMatched: false,
    matchedSource: null,
    matchedSourceUrl: null,
    matchedMethod: null,
    matchedAt: null,
    missingAt: null,
    createdAt: item.trashedAt,
    updatedAt: item.trashedAt,
    progress: null,
    folderId: null,
    folderFullPath: item.inboxRootPath,
    relativePath: item.originalRelativePath,
    fullPath: resolve(item.inboxRootPath, item.binRelativePath),
    pathKind: item.sourceKind === 'file' ? 'file' : 'folder',
    tracks: tracksOut,
    chapters: chaptersOut,
    bookmarks: [],
  };
}

const COVER_IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp']);

function findFirstCoverImageInDir(dirPath: string): string | null {
  let entries;
  try {
    entries = readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return null;
  }
  entries.sort((a, b) => naturalCompare(a.name, b.name));
  for (const entry of entries) {
    if (!entry.isFile() || entry.name.startsWith('.')) continue;
    if (COVER_IMAGE_EXTS.has(extname(entry.name).toLowerCase())) {
      return join(dirPath, entry.name);
    }
  }
  return null;
}

export async function resolveRecycledInboxCover(
  deps: Pick<AppDependencies, 'db'>,
  itemId: string
): Promise<{ bytes: Uint8Array; mimeType: string; etag: string } | null> {
  const item = deps.db
    .select()
    .from(recycledInboxItems)
    .where(eq(recycledInboxItems.id, itemId))
    .get();

  if (!item?.filesMoved) return null;

  const storedInboxRoot = resolve(item.inboxRootPath);
  const currentAbs = resolve(storedInboxRoot, item.binRelativePath);
  if (
    !isStrictlyInsideRoot(storedInboxRoot, currentAbs) ||
    !isRealPathInsideAnyRoot([storedInboxRoot], currentAbs)
  ) {
    return null;
  }
  if (!existsSync(currentAbs)) return null;

  // 1. Check sidecar cover image alongside the recycled file or inside the recycled folder
  let coverFilePath = findExistingSidecarCoverPath(storedInboxRoot, item.binRelativePath);
  if (!coverFilePath && item.sourceKind === 'folder') {
    coverFilePath = findFirstCoverImageInDir(currentAbs);
  }

  let bytes: Uint8Array | null = null;
  if (
    coverFilePath &&
    existsSync(coverFilePath) &&
    isRealPathInsideAnyRoot([storedInboxRoot], coverFilePath)
  ) {
    try {
      bytes = new Uint8Array(readFileSync(coverFilePath));
    } catch {
      bytes = null;
    }
  }

  // 2. Fall back to embedded cover art in the first playable audio file
  if (!bytes || bytes.byteLength === 0) {
    const previewAudio = resolveRecycledInboxPreviewFile(deps, itemId);
    if (previewAudio) {
      try {
        bytes = await extractEmbeddedCoverBytes(previewAudio.filePath);
      } catch {
        bytes = null;
      }
    }
  }

  // 3. Fall back to embedded cover art in an EPUB file (single file or inside folder)
  if (!bytes || bytes.byteLength === 0) {
    try {
      const epubPath =
        item.sourceKind === 'file'
          ? extname(currentAbs).toLowerCase() === '.epub'
            ? currentAbs
            : null
          : (findEbooksInBookDir(currentAbs)[0] ?? null);
      if (epubPath && isRealPathInsideAnyRoot([storedInboxRoot], epubPath)) {
        const parsed = await extractEpubMetadataFromFileAsync(epubPath, { includeCover: true });
        if (parsed?.cover && parsed.cover.bytes.byteLength > 0) {
          bytes = parsed.cover.bytes;
        }
      }
    } catch {
      bytes = null;
    }
  }

  if (!bytes || bytes.byteLength === 0) return null;

  const meta = inspectImageBytes(bytes);
  const mimeType = meta.mimeType ?? 'image/jpeg';
  const etag = `"recycled-inbox-cover-${meta.sha256.slice(0, 16)}"`;
  return { bytes, mimeType, etag };
}
