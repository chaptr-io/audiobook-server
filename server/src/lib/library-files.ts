import { readdir, realpath, stat } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { isEbookFilename, stripBookFileExtension } from './ebook-formats';
import { isInsideRoot, isRealPathInsideAnyRoot, toPosixRelative } from './path-safety';
import { isInternalTempName } from './temp-names';

export type LibraryFileType = 'audio' | 'image' | 'metadata' | 'document' | 'unknown';

export interface LibraryFileItem {
  filename: string;
  relativePath: string;
  fullPath: string;
  sizeBytes: number;
  fileType: LibraryFileType;
  downloadUrl: string;
}

export interface LibraryDirectoryEntry {
  name: string;
  relativePath: string;
  fullPath: string;
  kind: 'directory' | 'file';
  sizeBytes: number | null;
  fileType: LibraryFileType | null;
}

export interface LibraryParentDirectory {
  name: string;
  relativePath: string;
  fullPath: string;
  entries: LibraryDirectoryEntry[];
}

const AUDIO_EXTS = new Set([
  '.m4b',
  '.m4a',
  '.mp4',
  '.mp3',
  '.flac',
  '.ogg',
  '.opus',
  '.aac',
  '.wav',
  '.wma',
]);
const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp']);
const METADATA_EXTS = new Set(['.json', '.nfo', '.opf', '.cue', '.xml', '.txt', '.ffmetadata']);
const DOCUMENT_EXTS = new Set(['.pdf', '.epub', '.mobi', '.azw3', '.azw', '.fb2', '.fbz', '.cbz']);
const STANDALONE_COVER_EXTS = ['.jpg', '.jpeg', '.png', '.webp'] as const;

const naturalCompare = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare;

const FILE_TYPE_ORDER: Record<LibraryFileType, number> = {
  audio: 0,
  metadata: 1,
  image: 2,
  document: 3,
  unknown: 4,
};

export function classifyLibraryFileType(filename: string): LibraryFileType {
  if (isEbookFilename(filename)) return 'document';
  const ext = extname(filename).toLowerCase();
  if (AUDIO_EXTS.has(ext)) return 'audio';
  if (IMAGE_EXTS.has(ext)) return 'image';
  if (METADATA_EXTS.has(ext)) return 'metadata';
  if (DOCUMENT_EXTS.has(ext)) return 'document';
  return 'unknown';
}

function formatFullPath(audiobooksDir: string, relativePath: string): string {
  const base = audiobooksDir.replace(/\/+$/, '');
  const rel = relativePath.replace(/^\/+/, '');
  return `${base}/${rel}`;
}

async function buildItem(
  audiobooksDir: string,
  bookId: string,
  absPath: string,
  displayFilename?: string
): Promise<LibraryFileItem | null> {
  if (!isRealPathInsideAnyRoot([audiobooksDir], absPath)) {
    return null;
  }
  let fileStat;
  try {
    fileStat = await stat(absPath);
  } catch {
    return null;
  }
  if (!fileStat.isFile()) return null;

  const relPosix = toPosixRelative(resolve(audiobooksDir), resolve(absPath));
  if (!relPosix || relPosix.startsWith('..')) return null;

  const name = displayFilename ?? basename(absPath);
  return {
    filename: name,
    relativePath: relPosix,
    fullPath: formatFullPath(audiobooksDir, relPosix),
    sizeBytes: fileStat.size,
    fileType: classifyLibraryFileType(name),
    downloadUrl: `/api/books/${bookId}/files/download?path=${encodeURIComponent(relPosix)}`,
  };
}

/**
 * Lists all files belonging to a book on disk:
 * - Folder-based book: recursively lists all files inside the book's folder (excluding hidden dotfiles and @eaDir).
 * - Standalone file book: lists the audio file itself plus matching `<stem>.metadata.json` / `<stem>.{jpg,png,webp}` sidecars.
 */
export interface BookLibraryFileScopeOptions {
  /** Other books' relativePaths in the same library folder so parent-folder books never cross into nested book folders. */
  siblingBookRelativePaths?: readonly string[];
  /** Indexed track relativePaths for this book (used when bookFolderPath === "" to avoid scanning the entire library root). */
  ownedTrackRelativePaths?: readonly string[];
}

function normalizeRelPath(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
}

function buildExcludedPathSet(
  bookFolderPath: string,
  siblingBookRelativePaths?: readonly string[]
): Set<string> {
  const out = new Set<string>();
  if (!siblingBookRelativePaths) return out;
  const selfNorm = normalizeRelPath(bookFolderPath);
  for (const raw of siblingBookRelativePaths) {
    const norm = normalizeRelPath(raw);
    if (!norm || norm === selfNorm) continue;
    out.add(norm);
  }
  return out;
}

function isPathInsideAnyExcluded(relPath: string, excluded: ReadonlySet<string>): boolean {
  if (excluded.size === 0) return false;
  if (excluded.has(relPath)) return true;
  for (const ex of excluded) {
    if (relPath.startsWith(`${ex}/`)) return true;
  }
  return false;
}

function buildStandaloneSidecarAbsPaths(absFilePath: string): string[] {
  const dir = dirname(absFilePath);
  const stem = stripBookFileExtension(absFilePath);
  return [
    join(dir, `${stem}.metadata.json`),
    join(dir, `${stem}.cue`),
    ...STANDALONE_COVER_EXTS.map((imgExt) => join(dir, `${stem}${imgExt}`)),
  ];
}

export async function listBookLibraryFiles(
  audiobooksDir: string,
  bookId: string,
  bookFolderPath: string,
  options?: BookLibraryFileScopeOptions
): Promise<LibraryFileItem[]> {
  const absBookPath = resolve(audiobooksDir, bookFolderPath);
  if (!isRealPathInsideAnyRoot([audiobooksDir], absBookPath)) {
    return [];
  }

  let bookStat;
  try {
    bookStat = await stat(absBookPath);
  } catch {
    return [];
  }

  const items: LibraryFileItem[] = [];
  const excludedPaths = buildExcludedPathSet(bookFolderPath, options?.siblingBookRelativePaths);
  const isRootFolderBook =
    normalizeRelPath(bookFolderPath) === '' || absBookPath === resolve(audiobooksDir);

  if (bookStat.isDirectory()) {
    if (isRootFolderBook) {
      // Never recurse into subdirectories when a book sits at the library root;
      // restrict to this book's indexed tracks (+ matching sidecars), or top-level
      // non-sibling files if ownedTrackRelativePaths is unavailable.
      if (options?.ownedTrackRelativePaths && options.ownedTrackRelativePaths.length > 0) {
        const seenAbs = new Set<string>();
        const candidates: string[] = [];
        for (const rawTrackRel of options.ownedTrackRelativePaths) {
          const trackRel = normalizeRelPath(rawTrackRel);
          if (!trackRel || trackRel.includes('/')) continue;
          const absTrack = resolve(audiobooksDir, trackRel);
          candidates.push(absTrack, ...buildStandaloneSidecarAbsPaths(absTrack));
        }
        for (const candidateAbs of candidates) {
          if (seenAbs.has(candidateAbs)) continue;
          seenAbs.add(candidateAbs);
          if (!isInsideRoot(audiobooksDir, candidateAbs)) continue;
          const item = await buildItem(audiobooksDir, bookId, candidateAbs);
          if (item) items.push(item);
        }
      } else {
        const entries = await readdir(absBookPath, { withFileTypes: true }).catch(() => []);
        for (const entry of entries) {
          if (
            entry.name.startsWith('.') ||
            entry.name === '@eaDir' ||
            isInternalTempName(entry.name)
          )
            continue;
          if (!entry.isFile()) continue;
          const abs = join(absBookPath, entry.name);
          if (!isRealPathInsideAnyRoot([audiobooksDir], abs)) continue;
          const relFromRoot = toPosixRelative(audiobooksDir, abs);
          if (isPathInsideAnyExcluded(relFromRoot, excludedPaths)) continue;
          const item = await buildItem(audiobooksDir, bookId, abs, entry.name);
          if (item) items.push(item);
        }
      }
    } else {
      const visit = async (dir: string) => {
        let entries;
        try {
          entries = await readdir(dir, { withFileTypes: true });
        } catch {
          return;
        }
        for (const entry of entries) {
          // Skip hidden dotfiles (e.g. temp files) and Synology @eaDir
          if (
            entry.name.startsWith('.') ||
            entry.name === '@eaDir' ||
            isInternalTempName(entry.name)
          )
            continue;
          const abs = join(dir, entry.name);
          if (!isRealPathInsideAnyRoot([audiobooksDir], abs)) {
            continue;
          }
          const relFromRoot = toPosixRelative(audiobooksDir, abs);
          if (isPathInsideAnyExcluded(relFromRoot, excludedPaths)) {
            continue;
          }
          if (entry.isDirectory()) {
            await visit(abs);
          } else if (entry.isFile()) {
            const relInBook = toPosixRelative(absBookPath, abs);
            const item = await buildItem(audiobooksDir, bookId, abs, relInBook);
            if (item) items.push(item);
          }
        }
      };
      await visit(absBookPath);
    }
  } else if (bookStat.isFile()) {
    const mainItem = await buildItem(audiobooksDir, bookId, absBookPath);
    if (mainItem) items.push(mainItem);

    for (const sidecarAbs of buildStandaloneSidecarAbsPaths(absBookPath)) {
      if (isInsideRoot(audiobooksDir, sidecarAbs)) {
        const sidecarItem = await buildItem(audiobooksDir, bookId, sidecarAbs);
        if (sidecarItem) items.push(sidecarItem);
      }
    }
  }

  // Sort audio files first, then remaining files naturally by path
  items.sort((a, b) => {
    const orderDiff = FILE_TYPE_ORDER[a.fileType] - FILE_TYPE_ORDER[b.fileType];
    if (orderDiff !== 0) return orderDiff;
    return naturalCompare(a.filename, b.filename);
  });

  return items;
}

/**
 * Reads immediate subdirectories and files inside a directory relative to audiobooksDir.
 * Skips hidden dotfiles and Synology @eaDir. Returns null if the path is invalid or not a directory.
 */
async function readLibraryDirectoryEntries(
  audiobooksDir: string,
  relPosix: string
): Promise<LibraryDirectoryEntry[] | null> {
  const rootResolved = resolve(audiobooksDir);
  const absDir = resolve(audiobooksDir, relPosix);
  if (!isRealPathInsideAnyRoot([audiobooksDir], absDir)) {
    return null;
  }

  let dirStat;
  try {
    dirStat = await stat(absDir);
  } catch {
    return null;
  }
  if (!dirStat.isDirectory()) {
    return null;
  }

  let rawEntries;
  try {
    rawEntries = await readdir(absDir, { withFileTypes: true });
  } catch {
    return null;
  }

  const entries: LibraryDirectoryEntry[] = [];
  for (const entry of rawEntries) {
    // Skip hidden dotfiles and Synology @eaDir
    if (entry.name.startsWith('.') || entry.name === '@eaDir' || isInternalTempName(entry.name))
      continue;

    const absChild = join(absDir, entry.name);
    if (!isRealPathInsideAnyRoot([audiobooksDir], absChild)) continue;

    let childStat;
    try {
      childStat = await stat(absChild);
    } catch {
      continue;
    }

    const childRelPosix = toPosixRelative(rootResolved, resolve(absChild));
    if (!childRelPosix || childRelPosix.startsWith('..')) continue;

    if (childStat.isDirectory()) {
      entries.push({
        name: entry.name,
        relativePath: childRelPosix,
        fullPath: formatFullPath(audiobooksDir, childRelPosix),
        kind: 'directory',
        sizeBytes: null,
        fileType: null,
      });
    } else if (childStat.isFile()) {
      entries.push({
        name: entry.name,
        relativePath: childRelPosix,
        fullPath: formatFullPath(audiobooksDir, childRelPosix),
        kind: 'file',
        sizeBytes: childStat.size,
        fileType: classifyLibraryFileType(entry.name),
      });
    }
  }

  entries.sort((a, b) => {
    if (a.kind !== b.kind) {
      return a.kind === 'directory' ? -1 : 1;
    }
    if (a.kind === 'file' && b.kind === 'file' && a.fileType && b.fileType) {
      const orderDiff = FILE_TYPE_ORDER[a.fileType] - FILE_TYPE_ORDER[b.fileType];
      if (orderDiff !== 0) return orderDiff;
    }
    return naturalCompare(a.name, b.name);
  });

  return entries;
}

/**
 * Lists every parent directory from the first folder under the library root down
 * to the book's immediate parent directory, along with each directory's immediate
 * children (subfolders and files, without recursively expanding sibling folders).
 * Returns [] for books located directly in the library root.
 */
export async function listBookParentDirectories(
  audiobooksDir: string,
  bookRelativePath: string
): Promise<LibraryParentDirectory[]> {
  const segments = bookRelativePath.replace(/\\/g, '/').split('/').filter(Boolean);
  if (segments.length <= 1) {
    return [];
  }

  const parents: LibraryParentDirectory[] = [];

  for (let i = 0; i < segments.length - 1; i++) {
    const relPosix = segments.slice(0, i + 1).join('/');
    const entries = await readLibraryDirectoryEntries(audiobooksDir, relPosix);
    if (!entries) continue;

    parents.push({
      name: segments[i]!,
      relativePath: relPosix,
      fullPath: formatFullPath(audiobooksDir, relPosix),
      entries,
    });
  }

  return parents;
}

/**
 * Lists immediate contents of a directory scoped within the first folder under
 * the library root for the given book. Returns null if the book is at the library
 * root, the path escapes the book's top-level folder, or the directory does not exist.
 */
export async function listBookScopedDirectory(
  audiobooksDir: string,
  bookRelativePath: string,
  requestedRelativePath: string
): Promise<LibraryParentDirectory | null> {
  const bookSegments = bookRelativePath.replace(/\\/g, '/').split('/').filter(Boolean);
  if (bookSegments.length <= 1) {
    return null;
  }

  const topFolder = bookSegments[0]!;
  const normalizedReq = requestedRelativePath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!normalizedReq || normalizedReq.split('/').some((seg) => seg === '.' || seg === '..')) {
    return null;
  }
  if (normalizedReq !== topFolder && !normalizedReq.startsWith(`${topFolder}/`)) {
    return null;
  }

  const topAbs = resolve(audiobooksDir, topFolder);
  const targetAbs = resolve(audiobooksDir, normalizedReq);
  if (
    !isInsideRoot(audiobooksDir, topAbs) ||
    !isInsideRoot(topAbs, targetAbs) ||
    !isRealPathInsideAnyRoot([audiobooksDir], topAbs) ||
    !isRealPathInsideAnyRoot([topAbs], targetAbs)
  ) {
    return null;
  }

  const entries = await readLibraryDirectoryEntries(audiobooksDir, normalizedReq);
  if (!entries) {
    return null;
  }

  return {
    name: basename(targetAbs),
    relativePath: normalizedReq,
    fullPath: formatFullPath(audiobooksDir, normalizedReq),
    entries,
  };
}

/**
 * Safely resolves a requested relative file path ONLY if it is owned by this book.
 */
export async function resolveBookOwnedFile(
  audiobooksDir: string,
  bookId: string,
  bookFolderPath: string,
  requestedRelativePath: string,
  options?: BookLibraryFileScopeOptions
): Promise<{ item: LibraryFileItem; absPath: string } | null> {
  const normalized = requestedRelativePath.replace(/\\/g, '/').replace(/^\/+/, '');
  const segments = normalized.split('/');
  if (
    !normalized ||
    segments.some(
      (seg) =>
        !seg ||
        seg === '.' ||
        seg === '..' ||
        seg.startsWith('.') ||
        seg === '@eaDir' ||
        isInternalTempName(seg)
    )
  ) {
    return null;
  }

  const absBookPath = resolve(audiobooksDir, bookFolderPath);
  const absPath = resolve(audiobooksDir, normalized);
  if (
    !isRealPathInsideAnyRoot([audiobooksDir], absBookPath) ||
    !isRealPathInsideAnyRoot([audiobooksDir], absPath)
  ) {
    return null;
  }

  let bookStat;
  let targetStat;
  try {
    [bookStat, targetStat] = await Promise.all([stat(absBookPath), stat(absPath)]);
  } catch {
    return null;
  }
  if (!targetStat.isFile()) return null;

  const excludedPaths = buildExcludedPathSet(bookFolderPath, options?.siblingBookRelativePaths);
  const isRootFolderBook =
    normalizeRelPath(bookFolderPath) === '' || absBookPath === resolve(audiobooksDir);

  let relInBook: string | undefined;
  if (bookStat.isDirectory()) {
    if (
      !isInsideRoot(absBookPath, absPath) ||
      absPath === absBookPath ||
      !isRealPathInsideAnyRoot([absBookPath], absPath)
    ) {
      return null;
    }
    let realBookRel: string;
    try {
      const realRoot = await realpath(audiobooksDir);
      const realTarget = await realpath(absPath);
      if (!isInsideRoot(realRoot, realTarget)) return null;
      realBookRel = toPosixRelative(realRoot, realTarget);
    } catch {
      return null;
    }
    if (isRootFolderBook) {
      // Root-level books may only access top-level files they own, never subdirectories.
      if (normalized.includes('/') || realBookRel.includes('/')) {
        return null;
      }
      if (options?.ownedTrackRelativePaths && options.ownedTrackRelativePaths.length > 0) {
        const allowedAbs = new Set<string>();
        for (const rawTrackRel of options.ownedTrackRelativePaths) {
          const trackRel = normalizeRelPath(rawTrackRel);
          if (!trackRel || trackRel.includes('/')) continue;
          const absTrack = resolve(audiobooksDir, trackRel);
          allowedAbs.add(absTrack);
          for (const sidecarAbs of buildStandaloneSidecarAbsPaths(absTrack)) {
            allowedAbs.add(sidecarAbs);
          }
        }
        if (!allowedAbs.has(absPath)) return null;
      } else if (
        isPathInsideAnyExcluded(normalized, excludedPaths) ||
        isPathInsideAnyExcluded(realBookRel, excludedPaths)
      ) {
        return null;
      }
      relInBook = normalized;
    } else {
      if (
        isPathInsideAnyExcluded(normalized, excludedPaths) ||
        isPathInsideAnyExcluded(realBookRel, excludedPaths)
      ) {
        return null;
      }
      relInBook = toPosixRelative(absBookPath, absPath);
    }
  } else if (bookStat.isFile()) {
    const allowedAbs = new Set<string>([
      absBookPath,
      ...buildStandaloneSidecarAbsPaths(absBookPath),
    ]);
    if (!allowedAbs.has(absPath)) {
      return null;
    }
  } else {
    return null;
  }

  const item = await buildItem(audiobooksDir, bookId, absPath, relInBook);
  if (!item || item.relativePath !== normalized) return null;

  return { item, absPath };
}
