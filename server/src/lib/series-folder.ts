import { statSync } from 'node:fs';
import { extname } from 'node:path';
import { naturalCompare } from './natural-sort';

const STANDALONE_AUDIO_EXTS = new Set([
  '.mp3',
  '.m4b',
  '.m4a',
  '.mp4',
  '.flac',
  '.ogg',
  '.opus',
  '.aac',
  '.wav',
  '.wma',
]);

export const STANDALONE_EBOOK_EXTS = new Set(['.epub']);

export interface FolderLocationDTO {
  folderId: string | null;
  folderFullPath: string;
  relativePath: string;
  fullPath: string;
  bookCount: number;
  bookIds?: string[];
}

export interface SeriesBookFolderInput {
  bookId?: string;
  folderId: string | null;
  folderFullPath: string;
  relativePath: string;
}

export interface ResolvedSeriesFolders {
  commonFolder: FolderLocationDTO | null;
  distinctFolders: FolderLocationDTO[];
}

export function isStandaloneAudioRelativePath(relativePath: string): boolean {
  const cleaned = relativePath.trim();
  if (!cleaned) return false;
  return STANDALONE_AUDIO_EXTS.has(extname(cleaned).toLowerCase());
}

export function isStandaloneEbookRelativePath(relativePath: string): boolean {
  const cleaned = relativePath.trim();
  if (!cleaned) return false;
  return STANDALONE_EBOOK_EXTS.has(extname(cleaned).toLowerCase());
}

export function isStandaloneBookFileRelativePath(relativePath: string): boolean {
  return isStandaloneAudioRelativePath(relativePath) || isStandaloneEbookRelativePath(relativePath);
}

function normalizeBookRelForKindCheck(relativePath: string): string {
  return relativePath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
}

/**
 * Determines whether a book's `relativePath` represents a standalone single-file
 * book rather than a folder-based book whose directory name happens to end in an
 * audio extension (e.g. `Author - Title.M4B/`).
 *
 * Authority order (only invoked when `relativePath` ends in an audio extension):
 * 1. `trackRelativePaths`: a standalone file book has a single track whose path
 *    equals `bookRelativePath`. Multiple tracks or a track nested inside
 *    `<bookRelativePath>/...` proves it is a folder book.
 * 2. `absBookPath`: if it exists on disk, `statSync(absBookPath).isDirectory()`
 *    definitively proves it is a folder book.
 * 3. Falls back to `true` (matching `isStandaloneAudioRelativePath`).
 */
export function isStandaloneFileBook(
  bookRelativePath: string,
  options?: {
    trackRelativePaths?: readonly string[];
    absBookPath?: string;
  }
): boolean {
  if (!isStandaloneBookFileRelativePath(bookRelativePath)) return false;

  const normBook = normalizeBookRelForKindCheck(bookRelativePath).toLowerCase();
  const trackPaths = options?.trackRelativePaths;
  if (trackPaths && trackPaths.length > 0) {
    if (trackPaths.length > 1) return false;
    const onlyTrack = normalizeBookRelForKindCheck(trackPaths[0] ?? '').toLowerCase();
    if (onlyTrack !== normBook) return false;
  }

  if (options?.absBookPath) {
    try {
      const st = statSync(options.absBookPath);
      if (st.isDirectory()) return false;
      if (st.isFile()) return true;
    } catch {
      // Path missing or inaccessible — fall through to track/extension determination
    }
  }

  return true;
}

function formatServerFullPath(folderFullPath: string, relativePath: string): string {
  const base = folderFullPath === '/' ? '/' : folderFullPath.replace(/\/+$/, '');
  const rel = relativePath.replace(/^\/+|\/+$/g, '');
  if (!rel) return base;
  return base === '/' ? `/${rel}` : `${base}/${rel}`;
}

function splitCleanRelativePath(relativePath: string): string[] {
  const cleaned = relativePath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!cleaned) return [];
  return cleaned.split('/').filter(Boolean);
}

function normalizeNameForMatch(value: string): string {
  return value
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function stripSeriesNoise(normalized: string): string {
  return normalized
    .replace(/^(?:the|a|an)\s+/i, '')
    .replace(/\s+(?:series|trilogy|books|audiobooks)$/i, '')
    .trim();
}

export function folderNameMatchesSeries(folderName: string, seriesName: string): boolean {
  const normFolder = normalizeNameForMatch(folderName);
  const normSeries = normalizeNameForMatch(seriesName);
  if (!normFolder || !normSeries) return false;
  if (normFolder === normSeries) return true;

  const strippedFolder = stripSeriesNoise(normFolder);
  const strippedSeries = stripSeriesNoise(normSeries);
  return Boolean(strippedFolder && strippedSeries && strippedFolder === strippedSeries);
}

interface ParsedEntry {
  bookId?: string;
  folderId: string | null;
  folderFullPath: string;
  rootKey: string;
  isFile: boolean;
  dirSegments: string[];
  parentSegments: string[];
}

function parseEntry(input: SeriesBookFolderInput): ParsedEntry {
  const normalizedRoot =
    input.folderFullPath === '/' ? '/' : input.folderFullPath.replace(/\/+$/, '');
  const segments = splitCleanRelativePath(input.relativePath);
  const isFile = isStandaloneBookFileRelativePath(input.relativePath);
  const dirSegments = isFile ? segments.slice(0, -1) : segments;
  const parentSegments = isFile ? dirSegments : segments.slice(0, -1);

  return {
    bookId: input.bookId,
    folderId: input.folderId,
    folderFullPath: normalizedRoot,
    rootKey: `${input.folderId ?? ''}::${normalizedRoot}`,
    isFile,
    dirSegments,
    parentSegments,
  };
}

function buildLocation(
  folderId: string | null,
  folderFullPath: string,
  segments: string[],
  bookCount: number,
  bookIds?: string[]
): FolderLocationDTO {
  const relativePath = segments.join('/');
  return {
    folderId,
    folderFullPath,
    relativePath,
    fullPath: formatServerFullPath(folderFullPath, relativePath),
    bookCount,
    ...(bookIds && bookIds.length > 0 ? { bookIds } : {}),
  };
}

/**
 * Resolves the common folder (if all books in a series share the same immediate parent directory
 * within the same library folder) and/or distinct folders containing books in the series.
 */
export function resolveSeriesFolders(
  seriesName: string,
  entries: SeriesBookFolderInput[]
): ResolvedSeriesFolders {
  if (entries.length === 0) {
    return { commonFolder: null, distinctFolders: [] };
  }

  const parsed = entries.map(parseEntry);

  // Single-book series: prefer parent folder if its name matches the series name
  // (e.g. Author/Mistborn/Book 1 -> Author/Mistborn), otherwise use the book's own directory.
  if (parsed.length === 1) {
    const only = parsed[0]!;
    const singleBookIds = only.bookId ? [only.bookId] : undefined;
    if (only.isFile) {
      if (only.dirSegments.length === 0) {
        return { commonFolder: null, distinctFolders: [] };
      }
      const loc = buildLocation(
        only.folderId,
        only.folderFullPath,
        only.dirSegments,
        1,
        singleBookIds
      );
      return { commonFolder: loc, distinctFolders: [loc] };
    }

    const parentBase =
      only.parentSegments.length > 0 ? only.parentSegments[only.parentSegments.length - 1]! : '';
    const targetSegments =
      only.parentSegments.length > 0 && folderNameMatchesSeries(parentBase, seriesName)
        ? only.parentSegments
        : only.dirSegments;

    if (targetSegments.length === 0) {
      return { commonFolder: null, distinctFolders: [] };
    }
    const loc = buildLocation(only.folderId, only.folderFullPath, targetSegments, 1, singleBookIds);
    return { commonFolder: loc, distinctFolders: [loc] };
  }

  // Multi-book series: group books by their immediate parent directory within their library folder.
  // All books are in the same series folder iff they share the exact same immediate parent directory.
  const buckets = new Map<
    string,
    {
      folderId: string | null;
      folderFullPath: string;
      segments: string[];
      count: number;
      bookIds: string[];
    }
  >();

  for (const item of parsed) {
    const parentSegs = item.parentSegments;
    const rel = parentSegs.join('/');
    const key = `${item.rootKey}::${rel}`;
    const existing = buckets.get(key);
    if (existing) {
      existing.count += 1;
      if (item.bookId) existing.bookIds.push(item.bookId);
    } else {
      buckets.set(key, {
        folderId: item.folderId,
        folderFullPath: item.folderFullPath,
        segments: parentSegs,
        count: 1,
        bookIds: item.bookId ? [item.bookId] : [],
      });
    }
  }

  const distinctFolders = Array.from(buckets.values())
    .map((b) => buildLocation(b.folderId, b.folderFullPath, b.segments, b.count, b.bookIds))
    .sort((a, b) => {
      if (b.bookCount !== a.bookCount) return b.bookCount - a.bookCount;
      return naturalCompare(a.fullPath, b.fullPath);
    });

  if (distinctFolders.length === 1) {
    const onlyLoc = distinctFolders[0]!;
    return {
      commonFolder: onlyLoc,
      distinctFolders,
    };
  }

  return {
    commonFolder: null,
    distinctFolders,
  };
}
