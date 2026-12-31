import type {
  Book,
  Bookmark,
  Chapter,
  Library,
  LibraryFolder,
  Progress,
  Track,
  User,
} from '../../db/schema';
import { detectEbookFormat, getEbookExtension } from '../../lib/ebook-formats';
import type { AuthContext } from '../../types';

export const ABS_SERVER_VERSION = '2.26.0';

export function toUnixMs(iso: string | null | undefined): number {
  if (!iso) return 0;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function parseJsonStringArray(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter((v): v is string => typeof v === 'string');
    }
  } catch {
    // ignore malformed JSON
  }
  return [];
}

export function buildAbsServerSettings() {
  return {
    id: 'server-settings',
    scannerFindCovers: false,
    scannerCoverProvider: 'audible',
    scannerParseSubtitle: false,
    scannerPreferMatchedMetadata: false,
    scannerDisableWatcher: false,
    storeCoverWithItem: false,
    storeMetadataWithItem: false,
    metadataFileFormat: 'json',
    rateLimitLoginRequests: 10,
    rateLimitLoginWindow: 600000,
    backupSchedule: false,
    backupsToKeep: 2,
    maxBackupSize: 1,
    loggerDailyLogsToKeep: 7,
    loggerScannerLogsToKeep: 2,
    homeBookshelfView: 1,
    bookshelfView: 1,
    sortingIgnorePrefix: false,
    sortingPrefixes: ['the', 'a'],
    chromecastEnabled: false,
    dateFormat: 'MM/dd/yyyy',
    timeFormat: 'HH:mm',
    language: 'en-us',
    logLevel: 2,
    version: ABS_SERVER_VERSION,
  };
}

export function mapAbsLibrary(
  lib: Library,
  folders: LibraryFolder[],
  options?: { includeFullPath?: boolean }
) {
  const includeFullPath = options?.includeFullPath ?? false;
  return {
    id: lib.id,
    name: lib.name,
    folders: folders.map((f) => ({
      id: f.id,
      fullPath: includeFullPath ? f.fullPath : `/libraries/${lib.id}/${f.id}`,
      libraryId: f.libraryId,
      addedAt: toUnixMs(f.createdAt),
    })),
    displayOrder: lib.displayOrder,
    icon: lib.icon || 'audiobookshelf',
    mediaType: 'book',
    provider: 'audible',
    settings: {
      coverAspectRatio: 1,
      disableWatcher: false,
      skipMatchingMediaWithAsin: false,
      skipMatchingMediaWithIsbn: false,
      autoScanCronExpression: null,
    },
    createdAt: toUnixMs(lib.createdAt),
    lastUpdate: toUnixMs(lib.updatedAt),
  };
}

export function computeAbsOverallPositionSec(
  prog: Pick<Progress, 'trackId' | 'positionSec'> | null | undefined,
  bookTracks: readonly Pick<Track, 'id' | 'trackIndex' | 'durationSec'>[]
): number {
  if (!prog) return 0;
  const pos = Math.max(0, prog.positionSec ?? 0);
  if (!prog.trackId || bookTracks.length === 0) {
    return pos;
  }
  const sorted = [...bookTracks].sort((a, b) => a.trackIndex - b.trackIndex);
  let offset = 0;
  for (const t of sorted) {
    if (t.id === prog.trackId) {
      return offset + pos;
    }
    offset += Math.max(0, t.durationSec ?? 0);
  }
  return pos;
}

export function mapAbsMediaProgress(
  prog: Progress,
  book: Pick<Book, 'id' | 'durationSec'>,
  overallPositionSec?: number
) {
  const duration = Math.max(0, book.durationSec ?? 0);
  const currentTime = Math.max(0, overallPositionSec ?? prog.positionSec ?? 0);
  const progressRatio = prog.isFinished
    ? 1
    : duration > 0
      ? Math.min(1, Math.max(0, currentTime / duration))
      : 0;
  const lastUpdate = toUnixMs(prog.serverUpdatedAt || prog.clientUpdatedAt);
  return {
    id: prog.bookId,
    libraryItemId: prog.bookId,
    episodeId: null,
    duration,
    progress: progressRatio,
    currentTime,
    isFinished: Boolean(prog.isFinished),
    hideFromContinueListening: false,
    lastUpdate,
    startedAt: lastUpdate,
    finishedAt: prog.finishedAt ? toUnixMs(prog.finishedAt) : null,
  };
}

export function mapAbsBookmark(bm: Bookmark) {
  return {
    libraryItemId: bm.bookId,
    time: bm.timeSec ?? bm.positionSec ?? 0,
    title: bm.title,
    createdAt: toUnixMs(bm.createdAt),
  };
}

export function mapAbsUser(
  user: Pick<
    User,
    | 'id'
    | 'username'
    | 'email'
    | 'role'
    | 'isActive'
    | 'canAccessAllLibraries'
    | 'canDownload'
    | 'canAccessExplicit'
    | 'createdAt'
  >,
  token: string,
  allowedLibraryIds: string[],
  mediaProgress: ReturnType<typeof mapAbsMediaProgress>[],
  bookmarks: ReturnType<typeof mapAbsBookmark>[],
  refreshToken?: string,
  omitLegacyToken = false
) {
  const isAdmin = user.role === 'admin';
  return {
    id: user.id,
    username: user.username,
    email: user.email ?? null,
    type: isAdmin ? 'root' : 'user',
    ...(omitLegacyToken ? {} : { token }),
    accessToken: token,
    ...(refreshToken ? { refreshToken } : {}),
    mediaProgress,
    seriesHideFromContinueListening: [],
    bookmarks,
    isActive: user.isActive,
    isLocked: false,
    lastSeen: Date.now(),
    createdAt: toUnixMs(user.createdAt),
    permissions: {
      download: isAdmin || user.canDownload,
      update: isAdmin,
      delete: isAdmin,
      upload: isAdmin,
      accessAllLibraries: isAdmin || user.canAccessAllLibraries,
      accessAllTags: true,
      accessExplicitContent: isAdmin || user.canAccessExplicit,
    },
    librariesAccessible: isAdmin || user.canAccessAllLibraries ? [] : allowedLibraryIds,
    itemTagsSelected: [],
  };
}

export interface BookSeriesEntry {
  id: string;
  name: string;
  sequence: string | null;
}

export interface BookAuthorEntry {
  id: string;
  name: string;
}

export function mapAbsAudioFiles(book: Book, bookTracks: Track[]) {
  const sorted = [...bookTracks].sort((a, b) => a.trackIndex - b.trackIndex);
  return sorted.map((t, idx) => {
    const ext = t.filename.includes('.') ? `.${t.filename.split('.').pop()}` : '.mp3';
    const mimeType = t.mimeType ?? 'audio/mpeg';
    return {
      index: idx + 1,
      ino: t.id,
      metadata: {
        filename: t.filename,
        ext,
        path: t.relativePath,
        relPath: t.relativePath,
        size: t.sizeBytes ?? 0,
        mtimeMs: t.mtimeMs ?? toUnixMs(t.updatedAt),
        ctimeMs: toUnixMs(t.createdAt),
        birthtimeMs: toUnixMs(t.createdAt),
      },
      addedAt: toUnixMs(t.createdAt),
      updatedAt: toUnixMs(t.updatedAt),
      trackNumFromMeta: t.trackNumber ?? idx + 1,
      discNumFromMeta: t.discNumber ?? null,
      trackNumFromFilename: idx + 1,
      discNumFromFilename: null,
      manuallyVerified: false,
      exclude: false,
      error: null,
      format: t.codec ?? 'mp3',
      duration: t.durationSec ?? 0,
      bitRate: t.bitrate ?? 0,
      language: book.language ?? null,
      codec: t.codec ?? 'mp3',
      timeBase: '1/44100',
      channels: 2,
      channelLayout: 'stereo',
      chapters: [],
      embeddedCoverArt: null,
      metaTags: {
        tagAlbum: book.title,
        tagArtist: book.author ?? undefined,
        tagTitle: t.title ?? t.filename,
      },
      mimeType,
    };
  });
}

export function mapAbsChapters(bookChapters: Chapter[], bookTracks?: readonly Track[]) {
  const trackOrderById = new Map<string, number>();
  const trackOffsetById = new Map<string, number>();
  if (bookTracks && bookTracks.length > 0) {
    const sortedTracks = [...bookTracks].sort((a, b) => a.trackIndex - b.trackIndex);
    let offset = 0;
    for (let i = 0; i < sortedTracks.length; i++) {
      const t = sortedTracks[i]!;
      trackOrderById.set(t.id, i);
      trackOffsetById.set(t.id, offset);
      offset += Math.max(0, t.durationSec ?? 0);
    }
  }
  const sorted = [...bookChapters].sort((a, b) => {
    const orderA = trackOrderById.get(a.trackId) ?? 0;
    const orderB = trackOrderById.get(b.trackId) ?? 0;
    if (orderA !== orderB) return orderA - orderB;
    return a.chapterIndex - b.chapterIndex;
  });
  return sorted.map((ch, idx) => {
    const offset = trackOffsetById.get(ch.trackId) ?? 0;
    return {
      id: idx,
      start: offset + ch.startSec,
      end: offset + ch.endSec,
      title: ch.title || `Chapter ${idx + 1}`,
    };
  });
}

export function mapAbsLibraryItem(params: {
  book: Book;
  tracks: Track[];
  chapters: Chapter[];
  authors?: BookAuthorEntry[];
  narrators?: string[];
  series?: BookSeriesEntry[];
  progress?: Progress | null;
  expanded?: boolean;
  trackCount?: number;
  chapterCount?: number;
  sizeBytes?: number;
  durationSec?: number;
  overallPositionSec?: number;
  ebook?: {
    filename: string;
    relativePath: string;
    sizeBytes: number;
    mtimeMs: number;
  } | null;
}) {
  const { book, tracks: bookTracks, chapters: bookChapters, expanded = false } = params;
  const genres = parseJsonStringArray(book.genresJson);
  const tags = parseJsonStringArray(book.tagsJson);

  const authorEntries: BookAuthorEntry[] =
    params.authors && params.authors.length > 0
      ? params.authors
      : book.author
        ? [{ id: `author-${book.id}`, name: book.author }]
        : [];

  const narratorList: string[] =
    params.narrators && params.narrators.length > 0
      ? params.narrators
      : book.narrator
        ? [book.narrator]
        : [];

  const seriesEntries: BookSeriesEntry[] =
    params.series && params.series.length > 0
      ? params.series
      : book.series
        ? [{ id: `series-${book.id}`, name: book.series, sequence: book.seriesIndex ?? null }]
        : [];

  const authorName = authorEntries.map((a) => a.name).join(', ') || book.author || 'Unknown Author';
  const narratorName = narratorList.join(', ') || book.narrator || '';
  const seriesName = seriesEntries
    .map((s) => (s.sequence ? `${s.name} #${s.sequence}` : s.name))
    .join(', ');

  const numTracks = params.trackCount ?? bookTracks.length;
  const numChapters = params.chapterCount ?? bookChapters.length;
  const totalSize = params.sizeBytes ?? bookTracks.reduce((sum, t) => sum + (t.sizeBytes ?? 0), 0);
  const totalDuration =
    book.durationSec && book.durationSec > 0
      ? book.durationSec
      : (params.durationSec ?? bookTracks.reduce((sum, t) => sum + (t.durationSec ?? 0), 0));

  const audioFiles = expanded ? mapAbsAudioFiles(book, bookTracks) : [];
  const chapters = expanded ? mapAbsChapters(bookChapters, bookTracks) : [];

  const metadata = {
    title: book.title,
    titleIgnorePrefix: book.title,
    subtitle: book.subtitle ?? null,
    authors: authorEntries,
    authorName,
    authorNameLF: authorName,
    narrators: narratorList,
    narratorName,
    series: seriesEntries,
    seriesName,
    genres,
    publishedYear: book.publishedYear ? String(book.publishedYear) : null,
    publishedDate: book.publishedDate ?? null,
    publisher: book.publisher ?? null,
    description: book.description ?? null,
    isbn: book.isbn ?? null,
    asin: book.asin ?? null,
    language: book.language ?? null,
    explicit: Boolean(book.explicit),
    abridged: Boolean(book.abridged),
  };

  const media = expanded
    ? {
        id: book.id,
        libraryItemId: book.id,
        metadata,
        coverPath: book.coverPath ? `/abs/api/items/${book.id}/cover` : null,
        tags,
        audioFiles,
        chapters,
        duration: totalDuration,
        size: totalSize,
        tracks: audioFiles.map((af, idx) => {
          let startOffset = 0;
          for (let i = 0; i < idx; i++) {
            startOffset += audioFiles[i]?.duration ?? 0;
          }
          return {
            index: af.index,
            startOffset,
            duration: af.duration,
            title: af.metadata.filename,
            contentUrl: `/abs/api/items/${book.id}/file/${af.ino}`,
            mimeType: af.mimeType,
            codec: af.codec,
            metadata: af.metadata,
          };
        }),
        ebookFile: params.ebook
          ? {
              ino: `${book.id}-ebook`,
              metadata: {
                filename: params.ebook.filename,
                ext: getEbookExtension(params.ebook.filename) ?? '.epub',
                path: params.ebook.relativePath,
                relPath: params.ebook.relativePath,
                size: params.ebook.sizeBytes,
                mtimeMs: params.ebook.mtimeMs,
                ctimeMs: params.ebook.mtimeMs,
                birthtimeMs: params.ebook.mtimeMs,
              },
              ebookFormat: detectEbookFormat({ filename: params.ebook.filename }),
              addedAt: toUnixMs(book.createdAt),
              updatedAt: toUnixMs(book.updatedAt),
            }
          : null,
      }
    : {
        id: book.id,
        metadata,
        coverPath: book.coverPath ? `/abs/api/items/${book.id}/cover` : null,
        tags,
        numTracks,
        numAudioFiles: numTracks,
        numChapters,
        duration: totalDuration,
        size: totalSize,
        ebookFormat: params.ebook ? detectEbookFormat({ filename: params.ebook.filename }) : null,
      };

  const item: Record<string, unknown> = {
    id: book.id,
    ino: book.id,
    oldLibraryItemId: null,
    libraryId: book.libraryId ?? '',
    folderId: book.folderId ?? '',
    path: book.relativePath,
    relPath: book.relativePath,
    isFile: Boolean(book.isSingleFile),
    mtimeMs: toUnixMs(book.updatedAt),
    ctimeMs: toUnixMs(book.createdAt),
    birthtimeMs: toUnixMs(book.createdAt),
    addedAt: toUnixMs(book.createdAt),
    updatedAt: toUnixMs(book.updatedAt),
    isMissing: Boolean(book.missingAt),
    isInvalid: false,
    mediaType: 'book',
    media,
    numFiles: numTracks,
    size: totalSize,
  };

  if (params.progress) {
    const overallPos =
      params.overallPositionSec ?? computeAbsOverallPositionSec(params.progress, bookTracks);
    item.userMediaProgress = mapAbsMediaProgress(params.progress, book, overallPos);
  }

  return item;
}

export function mapAbsPlaybackSession(params: {
  sessionId: string;
  auth: AuthContext;
  book: Book;
  tracks: Track[];
  chapters: Chapter[];
  authors: BookAuthorEntry[];
  narrators: string[];
  series: BookSeriesEntry[];
  currentTime: number;
  deviceInfo?: Record<string, unknown>;
}) {
  const { sessionId, auth, book, tracks: bookTracks, chapters: bookChapters, currentTime } = params;
  const sortedTracks = [...bookTracks].sort((a, b) => a.trackIndex - b.trackIndex);
  const totalDuration =
    book.durationSec && book.durationSec > 0
      ? book.durationSec
      : sortedTracks.reduce((sum, t) => sum + (t.durationSec ?? 0), 0);

  let runningOffset = 0;
  const audioTracks = sortedTracks.map((t, idx) => {
    const startOffset = runningOffset;
    const duration = t.durationSec ?? 0;
    runningOffset += duration;
    const ext = t.filename.includes('.') ? `.${t.filename.split('.').pop()}` : '.mp3';
    const mimeType = t.mimeType || 'audio/mpeg';
    return {
      index: idx + 1,
      startOffset,
      duration,
      title: t.title || t.filename,
      contentUrl: `/abs/api/items/${book.id}/file/${t.id}`,
      mimeType,
      codec: t.codec || 'mp3',
      metadata: {
        filename: t.filename,
        ext,
        path: t.relativePath,
        relPath: t.relativePath,
        size: t.sizeBytes ?? 0,
        mtimeMs: t.mtimeMs ?? toUnixMs(t.updatedAt),
        ctimeMs: toUnixMs(t.createdAt),
        birthtimeMs: toUnixMs(t.createdAt),
      },
    };
  });

  const libraryItem = mapAbsLibraryItem({
    book,
    tracks: sortedTracks,
    chapters: bookChapters,
    authors: params.authors,
    narrators: params.narrators,
    series: params.series,
    expanded: true,
  });

  const mediaObj = libraryItem.media as { metadata: Record<string, unknown> };
  const nowMs = Date.now();

  return {
    id: sessionId,
    userId: auth.userId,
    libraryId: book.libraryId ?? '',
    libraryItemId: book.id,
    bookId: book.id,
    episodeId: null,
    mediaType: 'book',
    mediaMetadata: mediaObj.metadata,
    chapters: mapAbsChapters(bookChapters, bookTracks),
    displayTitle: book.title,
    displayAuthor: book.author || 'Unknown Author',
    coverPath: book.coverPath ? `/abs/api/items/${book.id}/cover` : null,
    duration: totalDuration,
    playMethod: 0, // DirectPlay
    mediaPlayer: 'unknown',
    deviceInfo: params.deviceInfo ?? {},
    serverVersion: ABS_SERVER_VERSION,
    date: new Date(nowMs).toISOString().slice(0, 10),
    dayOfWeek: new Date(nowMs).toLocaleDateString('en-US', { weekday: 'long' }),
    timeListening: 0,
    startTime: currentTime,
    currentTime,
    startedAt: nowMs,
    updatedAt: nowMs,
    audioTracks,
    videoTrack: null,
    libraryItem,
  };
}
