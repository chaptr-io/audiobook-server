import { readdir, stat } from 'node:fs/promises';
import { basename, dirname, extname, join, posix, relative, resolve, sep } from 'node:path';
import type { Track } from '../../db/schema';
import {
  AUDIO_EXTENSIONS,
  getMimeTypeForExt,
  STANDALONE_AUDIO_EXTENSIONS,
} from '../../lib/audio-formats';
import { createConcurrencyLimiter } from '../../lib/concurrency';
import { pickPrimaryEpubFile } from '../../lib/ebook-files';
import { isEbookFilename, stripEbookExtension } from '../../lib/ebook-formats';
import { createAbortError, isAbortError, type ProbeResult } from '../../lib/ffprobe';
import { naturalCompare } from '../../lib/natural-sort';
import { isInternalTempName } from '../../lib/temp-names';

export { AUDIO_EXTENSIONS, getMimeTypeForExt };
export const COVER_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp']);
export const PREFERRED_COVER_NAMES = ['cover', 'folder', 'front', 'album', 'artwork'];
const DISC_FOLDER_REGEX = /^(cd|disc|disk|part)\s*\d+$/i;

export function toPosixRelative(rootDir: string, absPath: string): string {
  const rel = relative(rootDir, absPath);
  return sep === '/' ? rel : rel.split(sep).join(posix.sep);
}

export function pathKey(folderId: string | null | undefined, relPath: string): string {
  return `${folderId ?? ''}::${relPath}`;
}

export interface DiscoveredFile {
  folderId: string;
  folderFullPath: string;
  absPath: string;
  relPath: string;
  dirRelPath: string;
  filename: string;
  ext: string;
  sizeBytes: number;
  mtimeMs: number;
}

export interface BookGroup {
  folderId: string;
  folderFullPath: string;
  bookRelPath: string;
  isSingleFile: boolean;
  coverSearchDirs: string[];
  files: DiscoveredFile[];
  imagesByDir: Map<string, string[]>;
  cueFilesByDir?: Map<string, string[]>;
  epubsByDir?: Map<string, string[]>;
  /** Absolute paths of `.epub` files owned by this book group (for both hybrid and ebook-only books). */
  epubFiles?: string[];
  sidecarPathByLower?: Map<string, string>;
}

export interface PreparedTrack {
  existingTrack: Track | null;
  wasMoved: boolean;
  wasSkipped: boolean;
  file: DiscoveredFile;
  fingerprint: string;
  probe: ProbeResult | null;
}

export async function runWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>,
  signal?: AbortSignal
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIdx = 0;

  const runners = Array.from({ length: Math.min(limit, Math.max(1, items.length)) }, async () => {
    while (!signal?.aborted && nextIdx < items.length) {
      const idx = nextIdx++;
      results[idx] = await worker(items[idx]!);
    }
  });

  await Promise.all(runners);
  if (signal?.aborted) {
    throw createAbortError('Library scan cancelled');
  }
  return results;
}

const PART_LABEL_WORD =
  '(?:part|pt\\.?|cd|disc|disk|track|trk|chapter|ch\\.?|chap\\.?|section|sec\\.?|file|segment|seg\\.?|side)';
const EXPLICIT_PART_STEM_REGEX = new RegExp(
  `^(?:(?:${PART_LABEL_WORD}\\s*[-–_.:#]?\\s*)?\\d+(?:\\s*(?:of|\\/)\\s*\\d+)?|\\d+\\s*[-–_.:)]+\\s*(?:${PART_LABEL_WORD}|prologue|epilogue|intro|introduction|outro|opening|closing|credits)\\b.*)$`,
  'i'
);
const LEADING_NUMBER_STEM_REGEX = /^(\d+)\s*[-–_.:)]+\s*(.+)$/;
const TRAILING_EXPLICIT_PART_REGEX = new RegExp(
  `^(.+?)(?:\\s*[-–_,.:]+\\s*|\\s+|\\s*[(\\[]\\s*)(?:${PART_LABEL_WORD}\\s*[-–_.:#]?\\s*(\\d+)(?:\\s*(?:of|\\/)\\s*\\d+)?|(\\d+)\\s*(?:of|\\/)\\s*\\d+)\\s*[)\\]]?$`,
  'i'
);
const TRAILING_DELIMITED_NUMBER_REGEX = /^(.+?)\s*[-–_.]+\s*(\d+)$/;
const TRAILING_BRACKET_NUMBER_REGEX = /^(.+?)\s*(?:\((\d+)\)|\[(\d+)\])$/;
const TRAILING_SPACE_NUMBER_REGEX = /^(.+?)\s+(\d+)$/;
const TRAILING_COMPACT_NUMBER_REGEX = /^(.*[^\s\d])(\d+)$/;
const TRAILING_BOOK_KEYWORD_REGEX = /(?:^|[\s\-–_,.:([])(?:book|bk\.?|vol\.?|volume|tome|#)\s*$/i;
const YEAR_PREFIXED_BOOK_STEM_REGEX = /^((?:18|19|20)\d{2})\s*[-–_.:)]\s*(.+)$/;

function normalizeMatchBase(value: string): string {
  return value.toLowerCase().replace(/\s+/g, ' ').trim();
}

function hasGenericFolderCover(images: string[] | undefined): boolean {
  if (!images || images.length === 0) return false;
  return images.some((p) => PREFERRED_COVER_NAMES.includes(basename(p, extname(p)).toLowerCase()));
}

/**
 * Detects whether multiple audio filenames in the same directory represent
 * sequential parts/tracks of a single audiobook (e.g. "Title - 01.m4b",
 * "Title - 02.m4b", "Title (Part 1 of 3).m4b", "01.m4b", "02.m4b"), while
 * avoiding false positives on distinct books sharing a folder (e.g.
 * "Book1.m4b", "Book2.m4b", "Mistborn Book 1.m4b", "01 - The Final Empire.m4b").
 */
export function areSequentialBookPartFiles(filenames: string[]): boolean {
  if (filenames.length < 2) return false;

  const stems = filenames.map((name) => basename(name, extname(name)).trim());
  if (stems.some((s) => s.length === 0)) return false;

  // 1. All stems are pure numbers or explicit part/chapter/track/disc labels
  if (stems.every((s) => EXPLICIT_PART_STEM_REGEX.test(s))) {
    return true;
  }

  // 2. Leading sequential number + identical non-empty remainder (e.g. "01 - Dune.m4b", "02 - Dune.m4b")
  {
    const bases = new Set<string>();
    const nums = new Set<number>();
    let allMatched = true;
    for (const stem of stems) {
      const m = stem.match(LEADING_NUMBER_STEM_REGEX);
      if (!m?.[1] || !m[2]) {
        allMatched = false;
        break;
      }
      const base = normalizeMatchBase(m[2]);
      if (!base) {
        allMatched = false;
        break;
      }
      bases.add(base);
      nums.add(Number.parseInt(m[1], 10));
    }
    if (allMatched && bases.size === 1 && nums.size >= 2) {
      return true;
    }
  }

  // 3. Identical non-empty base + explicit part/disc/chapter/track or "N of M" suffix
  {
    const bases = new Set<string>();
    const nums = new Set<number>();
    let allMatched = true;
    for (const stem of stems) {
      const m = stem.match(TRAILING_EXPLICIT_PART_REGEX);
      const rawBase = m?.[1];
      const rawNum = m?.[2] ?? m?.[3];
      if (!rawBase || !rawNum) {
        allMatched = false;
        break;
      }
      const base = normalizeMatchBase(rawBase);
      if (!base) {
        allMatched = false;
        break;
      }
      bases.add(base);
      nums.add(Number.parseInt(rawNum, 10));
    }
    if (allMatched && bases.size === 1 && nums.size >= 2) {
      return true;
    }
  }

  // 4. Identical non-empty base + trailing separator/brackets + number (e.g. "Title - 01.m4b", "Title (01).m4b")
  {
    const bases = new Set<string>();
    const nums = new Set<number>();
    let allMatched = true;
    for (const stem of stems) {
      const m =
        stem.match(TRAILING_DELIMITED_NUMBER_REGEX) ?? stem.match(TRAILING_BRACKET_NUMBER_REGEX);
      const rawBase = m?.[1];
      const rawNum = m?.[2] ?? m?.[3];
      if (!rawBase || !rawNum || TRAILING_BOOK_KEYWORD_REGEX.test(rawBase)) {
        allMatched = false;
        break;
      }
      const base = normalizeMatchBase(rawBase);
      if (!base) {
        allMatched = false;
        break;
      }
      bases.add(base);
      nums.add(Number.parseInt(rawNum, 10));
    }
    if (allMatched && bases.size === 1 && nums.size >= 2) {
      return true;
    }
  }

  // 5. Identical non-empty base + whitespace + zero-padded number (e.g. "Dune 01.m4b", ..., "Dune 10.m4b")
  //    (Leaves non-zero-padded "Harry Potter 1.m4b", "Harry Potter 2.m4b" as separate books)
  {
    const bases = new Set<string>();
    const nums = new Set<number>();
    let hasZeroPadded = false;
    let allMatched = true;
    for (const stem of stems) {
      const m = stem.match(TRAILING_SPACE_NUMBER_REGEX);
      const rawBase = m?.[1];
      const rawNum = m?.[2];
      if (!rawBase || !rawNum || TRAILING_BOOK_KEYWORD_REGEX.test(rawBase)) {
        allMatched = false;
        break;
      }
      const base = normalizeMatchBase(rawBase);
      if (!base) {
        allMatched = false;
        break;
      }
      if (/^0\d+$/.test(rawNum)) {
        hasZeroPadded = true;
      }
      bases.add(base);
      nums.add(Number.parseInt(rawNum, 10));
    }
    if (allMatched && hasZeroPadded && bases.size === 1 && nums.size >= 2) {
      return true;
    }
  }

  // 6. Identical non-empty base + compact (no separator) zero-padded number
  //    (e.g. "MISTBORN0301.m4b", "MISTBORN0302.m4b", "Dune01.m4b", "MISTBORN1001.m4b")
  //    (Leaves non-zero-padded "Book1.m4b"/"Book2.m4b", "HarryPotter1.m4b"/"HarryPotter2.m4b" separate)
  {
    const bases = new Set<string>();
    const nums = new Set<number>();
    const rawNums: string[] = [];
    let hasZeroPadded = false;
    let allMatched = true;
    for (const stem of stems) {
      const m = stem.match(TRAILING_COMPACT_NUMBER_REGEX);
      const rawBase = m?.[1];
      const rawNum = m?.[2];
      if (!rawBase || !rawNum || TRAILING_BOOK_KEYWORD_REGEX.test(rawBase)) {
        allMatched = false;
        break;
      }
      const base = normalizeMatchBase(rawBase);
      if (!base) {
        allMatched = false;
        break;
      }
      if (/^0\d+$/.test(rawNum)) {
        hasZeroPadded = true;
      }
      bases.add(base);
      nums.add(Number.parseInt(rawNum, 10));
      rawNums.push(rawNum);
    }
    const hasZeroPaddedFixedWidthTail =
      rawNums.length >= 2 &&
      rawNums.every((n) => n.length === rawNums[0]!.length && n.length >= 4) &&
      new Set(rawNums.map((n) => n.slice(0, -2))).size === 1 &&
      rawNums.some((n) => /^0\d$/.test(n.slice(-2)));
    if (
      allMatched &&
      (hasZeroPadded || hasZeroPaddedFixedWidthTail) &&
      bases.size === 1 &&
      nums.size >= 2
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Detects whether multiple audio files in the same directory are distinct
 * year-prefixed standalone works (e.g. "2001 - Story A.mp3", "2009 - Story B.mp3",
 * "2012 - Story C.mp3") rather than tracks of a single book.
 */
export function areDistinctYearPrefixedBooks(filenames: string[]): boolean {
  if (filenames.length < 2) return false;

  const years = new Set<string>();
  for (const name of filenames) {
    const stem = basename(name, extname(name)).trim();
    const match = stem.match(YEAR_PREFIXED_BOOK_STEM_REGEX);
    const year = match?.[1];
    const remainder = match?.[2]?.trim();
    if (!year || !remainder || EXPLICIT_PART_STEM_REGEX.test(remainder)) {
      return false;
    }
    years.add(year);
  }

  return years.size >= 2;
}

const SKIPPABLE_WALK_ERROR_CODES = new Set(['ENOENT', 'ENOTDIR', 'ESTALE', 'EACCES', 'EPERM']);
const INACCESSIBLE_WALK_ERROR_CODES = new Set(['ESTALE', 'EACCES', 'EPERM']);

function getFsErrorCode(err: unknown): string | undefined {
  if (typeof err === 'object' && err !== null && 'code' in err) {
    const code = (err as { code?: unknown }).code;
    return typeof code === 'string' ? code : undefined;
  }
  return undefined;
}

export interface WalkDirentLike {
  name: string;
  isDirectory(): boolean;
  isFile(): boolean;
}

export interface WalkStatLike {
  size: number;
  mtimeMs: number;
}

export interface WalkFsOps {
  readdir: (dir: string, options: { withFileTypes: true }) => Promise<WalkDirentLike[]>;
  stat: (filePath: string) => Promise<WalkStatLike>;
}

const DEFAULT_WALK_FS_OPS: WalkFsOps = {
  readdir: (dir, options) => readdir(dir, options),
  stat: (filePath) => stat(filePath),
};

export interface WalkProgressInfo {
  dirsScanned: number;
  filesFound: number;
  currentDir: string;
}

export async function walkAudioFiles(
  rootDir: string,
  folderId: string,
  startDir: string = rootDir,
  signal?: AbortSignal,
  concurrency = 24,
  fsOps: WalkFsOps = DEFAULT_WALK_FS_OPS,
  audioExtensions: ReadonlySet<string> = AUDIO_EXTENSIONS,
  onProgress?: (info: WalkProgressInfo) => void
): Promise<{
  audioFiles: DiscoveredFile[];
  imagesByDir: Map<string, string[]>;
  cueFilesByDir: Map<string, string[]>;
  epubsByDir: Map<string, string[]>;
  metadataDirs: Set<string>;
  sidecarPathByLower: Map<string, string>;
  dirMtimeByRelPath: Map<string, number>;
  skippedInaccessibleDirs: string[];
}> {
  const audioFiles: DiscoveredFile[] = [];
  const imagesByDir = new Map<string, string[]>();
  const cueFilesByDir = new Map<string, string[]>();
  const epubsByDir = new Map<string, string[]>();
  const metadataDirs = new Set<string>();
  const sidecarPathByLower = new Map<string, string>();
  const dirMtimeByRelPath = new Map<string, number>();
  const skippedInaccessibleDirs: string[] = [];
  let dirsScanned = 0;

  const dirLimiter = createConcurrencyLimiter(Math.max(4, Math.min(32, concurrency)));
  const statLimiter = createConcurrencyLimiter(Math.max(6, Math.min(64, concurrency)));

  const walkAbort = new AbortController();
  const onOuterAbort = () => walkAbort.abort();
  signal?.addEventListener('abort', onOuterAbort, { once: true });
  if (signal?.aborted) walkAbort.abort();
  const walkSignal = walkAbort.signal;

  async function visit(currentDir: string): Promise<void> {
    if (walkSignal.aborted) {
      throw createAbortError('Library scan cancelled');
    }

    const currentDirRelPath = currentDir === rootDir ? '' : toPosixRelative(rootDir, currentDir);

    // Hold the dirLimiter slot ONLY for the readdir syscall (never across recursive children)
    // so deep directory trees can never deadlock the limiter.
    let entries: WalkDirentLike[];
    try {
      entries = await dirLimiter.run(
        () => fsOps.readdir(currentDir, { withFileTypes: true }),
        walkSignal
      );
    } catch (err) {
      if (isAbortError(err) || walkSignal.aborted) {
        throw err;
      }
      const code = getFsErrorCode(err);
      if (currentDir !== startDir && code && SKIPPABLE_WALK_ERROR_CODES.has(code)) {
        if (INACCESSIBLE_WALK_ERROR_CODES.has(code) && currentDirRelPath) {
          skippedInaccessibleDirs.push(currentDirRelPath);
        }
        console.warn(
          `[scanner] Skipping inaccessible or vanished directory (${code}): ${currentDir}`
        );
        return;
      }
      throw err;
    }

    if (walkSignal.aborted) {
      throw createAbortError('Library scan cancelled');
    }

    dirsScanned++;
    onProgress?.({
      dirsScanned,
      filesFound: audioFiles.length,
      currentDir: currentDirRelPath || basename(rootDir) || rootDir,
    });

    const subDirs: string[] = [];
    const pendingAudio: Array<{
      absPath: string;
      relPath: string;
      dirRelPath: string;
      filename: string;
      ext: string;
    }> = [];

    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.name === '@eaDir' || isInternalTempName(entry.name))
        continue;
      const absPath = join(currentDir, entry.name);

      if (entry.isDirectory()) {
        subDirs.push(absPath);
      } else if (entry.isFile()) {
        const ext = extname(entry.name).toLowerCase();
        const relPath = toPosixRelative(rootDir, absPath);
        const dirRelPath = dirname(relPath) === '.' ? '' : dirname(relPath);

        if (audioExtensions.has(ext)) {
          pendingAudio.push({
            absPath,
            relPath,
            dirRelPath,
            filename: entry.name,
            ext,
          });
        } else if (COVER_EXTENSIONS.has(ext)) {
          const list = imagesByDir.get(dirRelPath) ?? [];
          list.push(absPath);
          imagesByDir.set(dirRelPath, list);
        } else if (ext === '.cue') {
          const list = cueFilesByDir.get(dirRelPath) ?? [];
          list.push(absPath);
          cueFilesByDir.set(dirRelPath, list);
        } else if (isEbookFilename(entry.name)) {
          const list = epubsByDir.get(dirRelPath) ?? [];
          list.push(absPath);
          epubsByDir.set(dirRelPath, list);
        } else {
          const lowerName = entry.name.toLowerCase();
          if (lowerName === 'metadata.json') {
            metadataDirs.add(dirRelPath);
            sidecarPathByLower.set(resolve(absPath).toLowerCase(), absPath);
          } else if (lowerName.endsWith('.metadata.json')) {
            sidecarPathByLower.set(resolve(absPath).toLowerCase(), absPath);
          }
        }
      }
    }

    const childTasks: Promise<void>[] = [];

    for (const item of pendingAudio) {
      childTasks.push(
        statLimiter.run(async () => {
          let st: WalkStatLike;
          try {
            st = await fsOps.stat(item.absPath);
          } catch (err) {
            if (isAbortError(err) || walkSignal.aborted) {
              throw err;
            }
            const code = getFsErrorCode(err);
            if (code && SKIPPABLE_WALK_ERROR_CODES.has(code)) {
              console.warn(
                `[scanner] Skipping inaccessible or vanished file (${code}): ${item.absPath}`
              );
              return;
            }
            throw err;
          }
          audioFiles.push({
            folderId,
            folderFullPath: rootDir,
            absPath: item.absPath,
            relPath: item.relPath,
            dirRelPath: item.dirRelPath,
            filename: item.filename,
            ext: item.ext,
            sizeBytes: st.size,
            mtimeMs: Math.trunc(st.mtimeMs),
          });
          onProgress?.({
            dirsScanned,
            filesFound: audioFiles.length,
            currentDir: currentDirRelPath || basename(rootDir) || rootDir,
          });
        }, walkSignal)
      );
    }

    if (
      (pendingAudio.length > 0 || (epubsByDir.get(currentDirRelPath)?.length ?? 0) > 0) &&
      currentDirRelPath !== '' &&
      !dirMtimeByRelPath.has(currentDirRelPath)
    ) {
      childTasks.push(
        statLimiter.run(async () => {
          try {
            const dirStat = await fsOps.stat(currentDir);
            dirMtimeByRelPath.set(currentDirRelPath, Math.trunc(dirStat.mtimeMs));
          } catch {
            // ignore dir stat failure; quick scan will simply fall back to full walk for this dir
          }
        }, walkSignal)
      );
    }

    for (const subDir of subDirs) {
      childTasks.push(visit(subDir));
    }

    if (childTasks.length > 0) {
      await Promise.all(childTasks);
    }
  }

  try {
    await visit(startDir);
  } catch (err) {
    walkAbort.abort();
    if (signal?.aborted) {
      throw createAbortError('Library scan cancelled');
    }
    throw err;
  } finally {
    signal?.removeEventListener('abort', onOuterAbort);
  }

  // Deterministic ordering across async directory traversal
  audioFiles.sort((a, b) => naturalCompare(a.relPath, b.relPath));
  for (const list of imagesByDir.values()) {
    list.sort((a, b) => naturalCompare(a, b));
  }
  for (const list of cueFilesByDir.values()) {
    list.sort((a, b) => naturalCompare(a, b));
  }
  for (const list of epubsByDir.values()) {
    list.sort((a, b) => naturalCompare(a, b));
  }

  return {
    audioFiles,
    imagesByDir,
    cueFilesByDir,
    epubsByDir,
    metadataDirs,
    sidecarPathByLower,
    dirMtimeByRelPath,
    skippedInaccessibleDirs,
  };
}

export function groupFilesIntoBooks(
  audioFiles: DiscoveredFile[],
  folderId: string,
  folderFullPath: string,
  imagesByDir: Map<string, string[]>,
  metadataDirs: Set<string> = new Set(),
  sidecarPathByLower?: Map<string, string>,
  cueFilesByDir?: Map<string, string[]>,
  epubsByDir?: Map<string, string[]>,
  options?: { separateEbooks?: boolean }
): BookGroup[] {
  const separateEbooks = options?.separateEbooks === true;
  const byDir = new Map<string, DiscoveredFile[]>();
  for (const file of audioFiles) {
    const list = byDir.get(file.dirRelPath) ?? [];
    list.push(file);
    byDir.set(file.dirRelPath, list);
  }

  // Merge CD1/Disc 2 subdirectories into their parent book folder
  const mergedByBookDir = new Map<string, { files: DiscoveredFile[]; dirs: Set<string> }>();
  const standaloneGroups: BookGroup[] = [];
  const claimedEpubs = new Set<string>();

  const claimMatchingStemEpub = (file: DiscoveredFile): string[] | undefined => {
    if (separateEbooks) return undefined;
    const dirEpubs = epubsByDir?.get(file.dirRelPath);
    if (!dirEpubs || dirEpubs.length === 0) return undefined;
    const stemLower = basename(file.filename, file.ext).toLowerCase();
    const matched = dirEpubs.filter(
      (p) => !claimedEpubs.has(p) && stripEbookExtension(p).toLowerCase() === stemLower
    );
    if (matched.length === 0) return undefined;
    for (const p of matched) {
      claimedEpubs.add(p);
    }
    return matched;
  };

  for (const [dirRelPath, files] of byDir.entries()) {
    // Root-level files are always standalone single-file books
    if (dirRelPath === '') {
      for (const f of files) {
        const matchedEpubs = claimMatchingStemEpub(f);
        standaloneGroups.push({
          folderId,
          folderFullPath,
          bookRelPath: f.relPath,
          isSingleFile: true,
          coverSearchDirs: [],
          files: [f],
          imagesByDir,
          cueFilesByDir,
          epubsByDir: separateEbooks ? undefined : epubsByDir,
          epubFiles: separateEbooks ? [] : matchedEpubs,
          sidecarPathByLower,
        });
      }
      continue;
    }

    const folderName = basename(dirRelPath);
    const parentDir = dirname(dirRelPath);
    const isDiscSubfolder =
      DISC_FOLDER_REGEX.test(folderName) && parentDir !== '.' && parentDir !== '';

    // Multiple standalone files sharing a folder (e.g. Author/Book1.m4b, Author/Book2.m4b)
    // or distinct year-prefixed standalone works (e.g. Short Stories/2001 - A.mp3, 2009 - B.mp3)
    // -> treat each file as its own standalone book, UNLESS the folder looks like a single
    // multi-part audiobook:
    //   - inside a disc/part subfolder (CD1, Disc 2, Part 1, ...)
    //   - contains a folder-level metadata.json sidecar
    //   - contains a generic folder cover (cover.jpg, folder.jpg, etc.)
    //   - contains a .cue sheet
    //   - filenames follow a sequential part/track naming pattern
    const allStandalone = files.every((f) => STANDALONE_AUDIO_EXTENSIONS.has(f.ext));
    const hasCueFiles = (cueFilesByDir?.get(dirRelPath)?.length ?? 0) > 0;
    const filenames = files.map((f) => f.filename);
    const isSingleMultiPartBook =
      isDiscSubfolder ||
      metadataDirs.has(dirRelPath) ||
      hasGenericFolderCover(imagesByDir.get(dirRelPath)) ||
      hasCueFiles ||
      areSequentialBookPartFiles(filenames);

    if (
      files.length > 1 &&
      !isSingleMultiPartBook &&
      (allStandalone || areDistinctYearPrefixedBooks(filenames))
    ) {
      for (const f of files) {
        const matchedEpubs = claimMatchingStemEpub(f);
        standaloneGroups.push({
          folderId,
          folderFullPath,
          bookRelPath: f.relPath,
          isSingleFile: true,
          coverSearchDirs: [],
          files: [f],
          imagesByDir,
          cueFilesByDir,
          epubsByDir: separateEbooks ? undefined : epubsByDir,
          epubFiles: separateEbooks ? [] : matchedEpubs,
          sidecarPathByLower,
        });
      }
      continue;
    }

    const targetDir = isDiscSubfolder ? parentDir : dirRelPath;

    const bucket = mergedByBookDir.get(targetDir) ?? {
      files: [],
      dirs: new Set<string>(),
    };
    bucket.files.push(...files);
    bucket.dirs.add(targetDir);
    bucket.dirs.add(dirRelPath);
    mergedByBookDir.set(targetDir, bucket);
  }

  const folderGroups: BookGroup[] = [];
  const audioOwnedDirs = new Set<string>(byDir.keys());
  for (const [bookRelPath, bucket] of mergedByBookDir.entries()) {
    const ownedEpubs: string[] = [];
    for (const dir of bucket.dirs) {
      audioOwnedDirs.add(dir);
      if (separateEbooks) continue;
      const list = epubsByDir?.get(dir);
      if (!list) continue;
      for (const epubAbs of list) {
        if (!claimedEpubs.has(epubAbs)) {
          claimedEpubs.add(epubAbs);
          ownedEpubs.push(epubAbs);
        }
      }
    }
    folderGroups.push({
      folderId,
      folderFullPath,
      bookRelPath,
      isSingleFile: bucket.files.length === 1,
      coverSearchDirs: Array.from(bucket.dirs),
      files: bucket.files,
      imagesByDir,
      cueFilesByDir,
      epubsByDir: separateEbooks ? undefined : epubsByDir,
      epubFiles: separateEbooks ? [] : ownedEpubs.length > 0 ? ownedEpubs : undefined,
      sidecarPathByLower,
    });
  }

  // Ebook-only groups: directories or standalone `.epub` files with no audio tracks
  const ebookOnlyGroups: BookGroup[] = [];
  if (epubsByDir) {
    for (const [dirRelPath, epubList] of epubsByDir.entries()) {
      const unclaimed = epubList.filter((p) => !claimedEpubs.has(p));
      if (unclaimed.length === 0) continue;

      const dirHasAudio = audioOwnedDirs.has(dirRelPath);
      const isSingleFolderEbookBook =
        dirRelPath !== '' &&
        !dirHasAudio &&
        (unclaimed.length === 1 ||
          metadataDirs.has(dirRelPath) ||
          hasGenericFolderCover(imagesByDir.get(dirRelPath)));

      if (isSingleFolderEbookBook) {
        ebookOnlyGroups.push({
          folderId,
          folderFullPath,
          bookRelPath: dirRelPath,
          isSingleFile: true,
          coverSearchDirs: [dirRelPath],
          files: [],
          imagesByDir,
          cueFilesByDir,
          epubsByDir,
          epubFiles: unclaimed,
          sidecarPathByLower,
        });
      } else if (separateEbooks) {
        for (const epubAbs of unclaimed) {
          const epubRelPath = toPosixRelative(folderFullPath, epubAbs);
          ebookOnlyGroups.push({
            folderId,
            folderFullPath,
            bookRelPath: epubRelPath,
            isSingleFile: true,
            coverSearchDirs: [],
            files: [],
            imagesByDir,
            cueFilesByDir,
            epubsByDir,
            epubFiles: [epubAbs],
            sidecarPathByLower,
          });
        }
      } else {
        // In a shared folder (e.g. Author/Dune.epub + Author/Dune.pdf + Author/Dune Messiah.epub),
        // group same-stem multi-format files into one book while keeping distinct stems separate.
        const byStem = new Map<string, string[]>();
        for (const epubAbs of unclaimed) {
          const stemKey = stripEbookExtension(epubAbs).toLowerCase();
          const bucket = byStem.get(stemKey);
          if (bucket) bucket.push(epubAbs);
          else byStem.set(stemKey, [epubAbs]);
        }
        for (const stemFiles of byStem.values()) {
          const primaryAbs =
            pickPrimaryEpubFile(stemFiles, '', basename(dirRelPath)) ?? stemFiles[0]!;
          const epubRelPath = toPosixRelative(folderFullPath, primaryAbs);
          ebookOnlyGroups.push({
            folderId,
            folderFullPath,
            bookRelPath: epubRelPath,
            isSingleFile: true,
            coverSearchDirs: [],
            files: [],
            imagesByDir,
            cueFilesByDir,
            epubsByDir,
            epubFiles: stemFiles,
            sidecarPathByLower,
          });
        }
      }
    }
  }

  return [...standaloneGroups, ...folderGroups, ...ebookOnlyGroups];
}
