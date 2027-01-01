import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { open as openAsync, readFile as readFileAsync } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve, sep } from 'node:path';
import { and, eq, isNull } from 'drizzle-orm';
import { bookEbooks, books, libraries, libraryFolders } from '../../db/schema';
import { fetchAudibleCoverImage, fetchRemoteImage } from '../../lib/audible';
import { rewriteCueFileReferences } from '../../lib/cue';
import {
  disambiguateEbookFilename,
  findEbooksInBookDir,
  listBookEbooks,
  resolveBookEbookAbsPath,
  resolveBookFolderDirForSidecar,
  saveBookEbookBytesAsync,
  syncScannedBookEbooks,
} from '../../lib/ebook-files';
import { isEbookFilename, validateEbookBuffer } from '../../lib/ebook-formats';
import { createAbortError, isAbortError } from '../../lib/ffprobe';
import type { FileTransferProgress } from '../../lib/file-transfer';
import { validateAndNormalizeManualFolderPath } from '../../lib/organizer-template';
import { normalizeForMatch } from '../../lib/path-metadata';
import {
  isEmptyDir,
  isRealPathInsideAnyRoot,
  isStrictlyInsideRoot,
  normalizeRelPosix,
  pathsOverlapCaseInsensitive,
} from '../../lib/path-safety';
import { isStandaloneBookFileRelativePath } from '../../lib/series-folder';
import { getWriteSidecarCover, getWriteSidecarMetadata } from '../../lib/app-settings';
import {
  resolveSidecarCoverPath,
  resolveSidecarCuePath,
  resolveSidecarMetadataPath,
  SIDECAR_COVER_EXTENSIONS,
  writeSidecarCoverAsync,
  writeSidecarMetadataAsync,
} from '../../lib/sidecar';
import { isInternalTempName } from '../../lib/temp-names';
import {
  cleanupEmptyAncestorDirs,
  movePathSafe,
  restoreCueFileSnapshots,
} from '../organizer/fs-ops';
import { getTopLevelInboxSubfolder } from './routing';
import {
  AUDIO_EXTENSIONS,
  COVER_EXTENSIONS,
  type InboxDeps,
  type InboxImportItemProgressUpdate,
  type InboxStagedItem,
  PREFERRED_COVER_NAMES,
} from './types';

function resolveInboxCleanupFloor(
  db: InboxDeps['db'],
  inboxRoot: string,
  relativePath: string,
  preloadedLibraryNormNames?: Set<string>
): string {
  const topSubfolder = getTopLevelInboxSubfolder(relativePath);
  if (topSubfolder) {
    const normTop = normalizeForMatch(topSubfolder);
    const matchesLibraryName = preloadedLibraryNormNames
      ? Boolean(normTop && preloadedLibraryNormNames.has(normTop))
      : db
          .select({ name: libraries.name })
          .from(libraries)
          .all()
          .some((l) => normalizeForMatch(l.name) === normTop);
    if (matchesLibraryName) {
      const candidateRoot = resolve(inboxRoot, topSubfolder);
      if (isStrictlyInsideRoot(inboxRoot, candidateRoot)) {
        return candidateRoot;
      }
    }
  }
  return inboxRoot;
}

const COMPANION_ALLOWLIST_EXTENSIONS = new Set<string>([
  '.cue',
  '.nfo',
  '.opf',
  '.json',
  '.txt',
  ...COVER_EXTENSIONS,
]);

const OS_JUNK_FILENAMES = new Set<string>(['thumbs.db', '.ds_store', 'desktop.ini']);

function removeOsJunkFilesRecursive(dirAbs: string): void {
  let entries;
  try {
    entries = readdirSync(dirAbs, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const absPath = join(dirAbs, entry.name);
    if (entry.isDirectory()) {
      removeOsJunkFilesRecursive(absPath);
    } else if (entry.isFile() && OS_JUNK_FILENAMES.has(entry.name.toLowerCase())) {
      try {
        rmSync(absPath, { force: true });
      } catch {
        // ignore non-fatal OS junk cleanup error
      }
    }
  }
}

export function collectCompanionFilesRecursive(
  rootBookAbs: string,
  currentDirAbs: string,
  out: Array<{ absPath: string; relFromBook: string; ext: string }>
): void {
  let entries;
  try {
    entries = readdirSync(currentDirAbs, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name === '@eaDir' || isInternalTempName(entry.name))
      continue;
    const absPath = join(currentDirAbs, entry.name);
    if (entry.isDirectory()) {
      collectCompanionFilesRecursive(rootBookAbs, absPath, out);
    } else if (entry.isFile()) {
      const ext = extname(entry.name).toLowerCase();
      if (AUDIO_EXTENSIONS.has(ext) || isEbookFilename(entry.name)) continue;
      if (!COMPANION_ALLOWLIST_EXTENSIONS.has(ext)) continue;
      const rel = absPath.slice(rootBookAbs.length + 1);
      out.push({ absPath, relFromBook: rel, ext });
    }
  }
}

function isSafeSingleFilename(name: string | undefined | null): boolean {
  return Boolean(
    name &&
    name !== '.' &&
    name !== '..' &&
    !name.includes('/') &&
    !name.includes('\\') &&
    !name.includes('\0')
  );
}

const ZIP_ARCHIVE_EBOOK_EXTS = ['.fb2.zip', '.fbz', '.cbz'];

async function validateEbookFileOnDisk(
  absPath: string,
  filename: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  let st: ReturnType<typeof statSync>;
  try {
    st = statSync(absPath);
  } catch {
    return { ok: false, error: `Source ebook missing: ${filename}` };
  }
  if (!st.isFile()) {
    return { ok: false, error: `Source ebook is not a regular file: ${filename}` };
  }
  if (!isEbookFilename(absPath) || !isEbookFilename(filename)) {
    return { ok: false, error: `Unsupported ebook file extension: ${filename}` };
  }
  const lower = filename.toLowerCase();
  const needsFullBuffer = ZIP_ARCHIVE_EBOOK_EXTS.some((ext) => lower.endsWith(ext));
  let buf: Buffer;
  if (needsFullBuffer) {
    // ZIP-based archive formats (FBZ/FB2.ZIP/CBZ) require the central directory at EOF for unzipSync
    if (st.size > 200 * 1024 * 1024) {
      return { ok: false, error: `Ebook archive exceeds maximum size: ${filename}` };
    }
    buf = await readFileAsync(absPath);
  } else {
    const headBuf = Buffer.alloc(4096);
    let headLen = 0;
    const fh = await openAsync(absPath, 'r');
    try {
      const readRes = await fh.read(headBuf, 0, headBuf.length, 0);
      headLen = readRes.bytesRead;
    } finally {
      await fh.close();
    }
    buf = headBuf.subarray(0, headLen);
  }
  const valid = validateEbookBuffer(buf, filename);
  return valid.ok ? { ok: true } : { ok: false, error: valid.error };
}

function isEbookSourceContainedInItem(
  epubSrcRel: string,
  cleanSourceRel: string,
  sourceKind: 'folder' | 'file'
): boolean {
  if (epubSrcRel === cleanSourceRel) return true;
  if (sourceKind === 'folder') {
    return epubSrcRel.startsWith(`${cleanSourceRel}/`);
  }
  // For sourceKind === 'file' audiobook + stem-matched companion ebook pairs,
  // the companion ebook sits as a sibling in the same directory.
  const epubParent = dirname(epubSrcRel);
  const srcParent = dirname(cleanSourceRel);
  return epubParent === srcParent;
}

export async function executeInboxImportItem(
  deps: InboxDeps,
  options: {
    inboxPath: string;
    item: InboxStagedItem;
    signal?: AbortSignal;
    libraryNormNames?: Set<string>;
    prefetchedCover?: Promise<{ bytes: Uint8Array; ext: '.jpg' | '.png' | '.webp' } | null>;
    onProgress?: (update: InboxImportItemProgressUpdate) => void;
    /** Optional hook invoked after files & sidecars are moved, before deleting superseded inbox files.
     *  Throwing here triggers full rollback of moved files back into the inbox. */
    onAfterMove?: (info: {
      libraryId: string;
      targetRelativePath: string;
      existingBookId?: string;
    }) => Promise<void>;
  }
): Promise<{
  status: 'succeeded' | 'failed';
  libraryId: string;
  targetRelativePath: string;
  message: string;
}> {
  const { db } = deps;
  const fetchFn = deps.fetchFn ?? fetch;
  const { inboxPath, item, signal, prefetchedCover, onProgress, onAfterMove } = options;
  const writeSidecarMeta = getWriteSidecarMetadata(db);
  const writeSidecarImg = getWriteSidecarCover(db);

  if (signal?.aborted) {
    throw createAbortError('Inbox import cancelled');
  }

  const inboxRoot = resolve(inboxPath);
  const folderRow = db
    .select()
    .from(libraryFolders)
    .where(eq(libraryFolders.id, item.targetFolderId))
    .get();
  if (!folderRow || folderRow.libraryId !== item.targetLibraryId) {
    return {
      status: 'failed',
      libraryId: item.targetLibraryId,
      targetRelativePath: item.targetRelativePath,
      message: 'Target library folder not found',
    };
  }

  const targetRoot = resolve(folderRow.fullPath);
  const importAction = item.importAction ?? 'create';
  const isEbookOnlyCreate = importAction === 'create' && item.mediaKind === 'ebook';

  // Fast path: Attach an inbox EPUB to an existing library book
  if (importAction === 'attach_ebook') {
    if (!item.targetBookId || !item.ebook) {
      return {
        status: 'failed',
        libraryId: item.targetLibraryId,
        targetRelativePath: item.targetRelativePath,
        message: 'Attach EPUB requires a target book and an EPUB file',
      };
    }
    const targetBook = db
      .select()
      .from(books)
      .where(and(eq(books.id, item.targetBookId), isNull(books.trashedAt)))
      .get();
    if (!targetBook) {
      return {
        status: 'failed',
        libraryId: item.targetLibraryId,
        targetRelativePath: item.targetRelativePath,
        message: 'Target book no longer exists',
      };
    }
    const existingEbooksSnapshot = listBookEbooks(db, targetBook.id);
    const replaceTargetEbook = item.replaceExistingEbook
      ? (existingEbooksSnapshot[0] ?? null)
      : null;

    if (
      !isSafeSingleFilename(item.ebook.targetFilename) ||
      !isEbookFilename(item.ebook.targetFilename)
    ) {
      return {
        status: 'failed',
        libraryId: item.targetLibraryId,
        targetRelativePath: targetBook.relativePath,
        message: `Invalid target ebook filename: ${item.ebook.targetFilename}`,
      };
    }

    const epubSrcRel = normalizeRelPosix(item.ebook.sourceRelativePath);
    const epubSrcAbs = resolve(inboxRoot, epubSrcRel);
    if (
      !epubSrcRel ||
      epubSrcRel.split('/')[0]?.toLowerCase() === '.recycle-bin' ||
      !isStrictlyInsideRoot(inboxRoot, epubSrcAbs) ||
      !isRealPathInsideAnyRoot([inboxRoot], epubSrcAbs) ||
      !existsSync(epubSrcAbs)
    ) {
      return {
        status: 'failed',
        libraryId: item.targetLibraryId,
        targetRelativePath: targetBook.relativePath,
        message: `Source EPUB missing: ${item.ebook.filename}`,
      };
    }

    const valid = await validateEbookFileOnDisk(epubSrcAbs, item.ebook.filename);
    if (!valid.ok) {
      return {
        status: 'failed',
        libraryId: item.targetLibraryId,
        targetRelativePath: targetBook.relativePath,
        message: valid.error,
      };
    }

    const bookDirAbs = resolveBookFolderDirForSidecar(targetRoot, targetBook.relativePath);
    const movedBackups: Array<{ backupAbs: string; origAbs: string }> = [];
    let movedToLibraryAbs: string | null = null;
    let managedSaved = false;
    let savedManagedAbs: string | null = null;
    let savedNewEbookId: string | null = null;
    let existingManagedBackup: { absPath: string; content: Buffer } | null = null;
    let oldManagedToDeleteAbs: string | null = null;
    let dbMutated = false;

    if (replaceTargetEbook?.storageKind === 'managed') {
      const prevManagedAbs = resolveBookEbookAbsPath(
        db,
        deps.config,
        targetBook,
        replaceTargetEbook
      );
      if (prevManagedAbs && existsSync(prevManagedAbs)) {
        try {
          existingManagedBackup = {
            absPath: prevManagedAbs,
            content: readFileSync(prevManagedAbs),
          };
          oldManagedToDeleteAbs = prevManagedAbs;
        } catch {
          // best-effort snapshot
        }
      }
    }

    try {
      if (bookDirAbs && isRealPathInsideAnyRoot([targetRoot], bookDirAbs)) {
        // Back up replaced library ebook if explicit replace was requested
        if (replaceTargetEbook && replaceTargetEbook.storageKind === 'library') {
          const oldAbs = resolve(targetRoot, replaceTargetEbook.relativePath);
          if (existsSync(oldAbs) && isStrictlyInsideRoot(targetRoot, oldAbs)) {
            const backupAbs = `${oldAbs}.inbox-replace-bak-${Date.now()}`;
            await movePathSafe(oldAbs, backupAbs, { signal });
            movedBackups.push({ backupAbs, origAbs: oldAbs });
          }
        }
        const effectiveFilename = item.replaceExistingEbook
          ? item.ebook.targetFilename
          : disambiguateEbookFilename(item.ebook.targetFilename, (cand) =>
              existsSync(join(bookDirAbs, cand))
            );
        const dstEpubAbs = join(bookDirAbs, effectiveFilename);
        if (
          !isStrictlyInsideRoot(bookDirAbs, dstEpubAbs) ||
          !isRealPathInsideAnyRoot([targetRoot], dstEpubAbs)
        ) {
          throw new Error('Target ebook path escapes book folder');
        }
        if (existsSync(dstEpubAbs)) {
          const backupAbs = `${dstEpubAbs}.inbox-replace-bak-${Date.now()}`;
          await movePathSafe(dstEpubAbs, backupAbs, { signal });
          movedBackups.push({ backupAbs, origAbs: dstEpubAbs });
        }
        await movePathSafe(epubSrcAbs, dstEpubAbs, { signal });
        movedToLibraryAbs = dstEpubAbs;

        if (replaceTargetEbook?.storageKind === 'managed') {
          db.delete(bookEbooks).where(eq(bookEbooks.id, replaceTargetEbook.id)).run();
          dbMutated = true;
        }
        await syncScannedBookEbooks(
          db,
          targetBook.id,
          targetBook.folderId,
          targetRoot,
          targetBook.title,
          targetBook.relativePath,
          findEbooksInBookDir(bookDirAbs),
          deps.config
        );
        dbMutated = true;
      } else {
        // Standalone single-file audiobook or read-only folder: store in managed ebooks dir
        const fullEbookBytes = await readFileAsync(epubSrcAbs);
        const saved = await saveBookEbookBytesAsync(
          db,
          deps.config,
          targetBook,
          fullEbookBytes,
          item.ebook.targetFilename,
          {
            source: 'upload',
            replaceEbookId: replaceTargetEbook?.id ?? null,
          }
        );
        savedNewEbookId = saved.ebook.id;
        savedManagedAbs = resolveBookEbookAbsPath(db, deps.config, targetBook, saved.ebook);
        managedSaved = true;
        dbMutated = true;
      }

      if (onAfterMove) {
        await onAfterMove({
          libraryId: targetBook.libraryId ?? item.targetLibraryId,
          targetRelativePath: targetBook.relativePath,
          existingBookId: targetBook.id,
        });
      }

      if (managedSaved && existsSync(epubSrcAbs)) {
        rmSync(epubSrcAbs, { force: true });
      }
      // Clean up replaced managed ebook file on disk when transitioning from managed -> library
      if (movedToLibraryAbs && oldManagedToDeleteAbs && existsSync(oldManagedToDeleteAbs)) {
        try {
          rmSync(oldManagedToDeleteAbs, { force: true });
          const oldManagedDir = dirname(oldManagedToDeleteAbs);
          if (
            isStrictlyInsideRoot(deps.config.ebooksDir, oldManagedDir) &&
            isEmptyDir(oldManagedDir)
          ) {
            rmSync(oldManagedDir, { recursive: true, force: true });
          }
        } catch {
          // non-fatal managed ebook cleanup
        }
      }
    } catch (err) {
      if (dbMutated) {
        try {
          db.transaction((tx) => {
            if (savedNewEbookId && !replaceTargetEbook) {
              tx.delete(bookEbooks).where(eq(bookEbooks.id, savedNewEbookId)).run();
            } else {
              tx.delete(bookEbooks).where(eq(bookEbooks.bookId, targetBook.id)).run();
              for (const row of existingEbooksSnapshot) {
                tx.insert(bookEbooks).values(row).run();
              }
            }
          });
        } catch {
          // best-effort DB rollback
        }
      }
      if (managedSaved) {
        try {
          if (
            savedManagedAbs &&
            savedManagedAbs !== existingManagedBackup?.absPath &&
            existsSync(savedManagedAbs)
          ) {
            rmSync(savedManagedAbs, { force: true });
          }
          if (existingManagedBackup) {
            mkdirSync(dirname(existingManagedBackup.absPath), { recursive: true });
            writeFileSync(existingManagedBackup.absPath, existingManagedBackup.content);
          }
        } catch {
          // best-effort managed ebook rollback
        }
      }
      if (movedToLibraryAbs && existsSync(movedToLibraryAbs) && !existsSync(epubSrcAbs)) {
        try {
          await movePathSafe(movedToLibraryAbs, epubSrcAbs);
        } catch {
          // best-effort rollback
        }
      }
      for (let i = movedBackups.length - 1; i >= 0; i--) {
        const b = movedBackups[i]!;
        try {
          if (existsSync(b.backupAbs) && !existsSync(b.origAbs)) {
            await movePathSafe(b.backupAbs, b.origAbs);
          }
        } catch {
          // best-effort rollback
        }
      }
      return {
        status: 'failed',
        libraryId: item.targetLibraryId,
        targetRelativePath: targetBook.relativePath,
        message: err instanceof Error ? err.message : String(err),
      };
    }

    for (const b of movedBackups) {
      try {
        if (existsSync(b.backupAbs)) rmSync(b.backupAbs, { force: true });
      } catch {
        // ignore backup cleanup error
      }
    }

    // If attaching from an ebook-only inbox folder, clean up orphaned sidecars/covers/OS junk
    // so the inbox folder can be removed cleanly when no audio or other ebooks remain.
    const cleanupFloor = resolveInboxCleanupFloor(
      db,
      inboxRoot,
      item.sourceRelativePath,
      options.libraryNormNames
    );
    if (item.sourceKind === 'folder') {
      const srcDirAbs = dirname(epubSrcAbs);
      if (isStrictlyInsideRoot(cleanupFloor, srcDirAbs) && existsSync(srcDirAbs)) {
        try {
          const remainingEntries = readdirSync(srcDirAbs, { withFileTypes: true });
          const hasMediaRemaining = remainingEntries.some(
            (e) =>
              e.isDirectory() ||
              AUDIO_EXTENSIONS.has(extname(e.name).toLowerCase()) ||
              isEbookFilename(e.name)
          );
          if (!hasMediaRemaining) {
            for (const e of remainingEntries) {
              const lowerName = e.name.toLowerCase();
              const ext = extname(lowerName);
              if (
                lowerName === 'metadata.json' ||
                COVER_EXTENSIONS.has(ext) ||
                OS_JUNK_FILENAMES.has(lowerName)
              ) {
                rmSync(join(srcDirAbs, e.name), { force: true });
              }
            }
          }
        } catch {
          // non-fatal cleanup
        }
      }
    }
    cleanupEmptyAncestorDirs(dirname(epubSrcAbs), cleanupFloor);

    return {
      status: 'succeeded',
      libraryId: targetBook.libraryId ?? item.targetLibraryId,
      targetRelativePath: targetBook.relativePath,
      message: `Attached EPUB to "${targetBook.title}"`,
    };
  }

  const manualValidation = validateAndNormalizeManualFolderPath(item.targetRelativePath);
  if (manualValidation.error !== null) {
    return {
      status: 'failed',
      libraryId: item.targetLibraryId,
      targetRelativePath: item.targetRelativePath,
      message: manualValidation.error,
    };
  }
  const cleanTargetRel = manualValidation.normalizedPath;
  const targetAbs = resolve(targetRoot, cleanTargetRel);
  if (
    !isStrictlyInsideRoot(targetRoot, targetAbs) ||
    !isRealPathInsideAnyRoot([targetRoot], targetAbs)
  ) {
    return {
      status: 'failed',
      libraryId: item.targetLibraryId,
      targetRelativePath: cleanTargetRel,
      message: 'Target path resolves outside library root',
    };
  }

  if (importAction === 'create' && existsSync(targetAbs) && !isEmptyDir(targetAbs)) {
    return {
      status: 'failed',
      libraryId: item.targetLibraryId,
      targetRelativePath: cleanTargetRel,
      message: `Destination already exists: ${cleanTargetRel}`,
    };
  }

  // Re-check DB book path overlap right before creating targetAbs so queued imports
  // cannot nest a new book inside a book created by an earlier job in the queue.
  const existingFolderBooks = deps.db
    .select({ id: books.id, title: books.title, relativePath: books.relativePath })
    .from(books)
    .where(and(eq(books.folderId, item.targetFolderId), isNull(books.trashedAt)))
    .all();
  const overlappingBook = existingFolderBooks.find(
    (b) =>
      !(importAction === 'merge_audio' && item.targetBookId && b.id === item.targetBookId) &&
      pathsOverlapCaseInsensitive(cleanTargetRel, b.relativePath)
  );
  if (overlappingBook) {
    return {
      status: 'failed',
      libraryId: item.targetLibraryId,
      targetRelativePath: cleanTargetRel,
      message: `Destination overlaps existing book "${overlappingBook.title}" at "${overlappingBook.relativePath}"`,
    };
  }

  // Validate source media exists inside inboxRoot
  if (item.tracks.length === 0 && (!isEbookOnlyCreate || !item.ebook)) {
    return {
      status: 'failed',
      libraryId: item.targetLibraryId,
      targetRelativePath: cleanTargetRel,
      message: 'No audio tracks or EPUB file to import',
    };
  }

  const cleanSourceRel = normalizeRelPosix(item.sourceRelativePath);
  const srcItemAbs = resolve(inboxRoot, cleanSourceRel);
  if (
    !cleanSourceRel ||
    cleanSourceRel.split('/')[0]?.toLowerCase() === '.recycle-bin' ||
    !isStrictlyInsideRoot(inboxRoot, srcItemAbs) ||
    !isRealPathInsideAnyRoot([inboxRoot], srcItemAbs)
  ) {
    return {
      status: 'failed',
      libraryId: item.targetLibraryId,
      targetRelativePath: cleanTargetRel,
      message: 'Source path resolves outside inbox root',
    };
  }

  const trackSizes: number[] = [];
  for (const t of item.tracks) {
    const trackRel = normalizeRelPosix(t.sourceRelativePath);
    const srcTrackAbs = resolve(inboxRoot, trackRel);
    if (
      !trackRel ||
      trackRel.split('/')[0]?.toLowerCase() === '.recycle-bin' ||
      !isStrictlyInsideRoot(inboxRoot, srcTrackAbs) ||
      !isRealPathInsideAnyRoot([inboxRoot], srcTrackAbs) ||
      !existsSync(srcTrackAbs)
    ) {
      return {
        status: 'failed',
        libraryId: item.targetLibraryId,
        targetRelativePath: cleanTargetRel,
        message: `Source audio file missing: ${t.filename}`,
      };
    }
    if (item.sourceKind === 'file') {
      if (trackRel !== cleanSourceRel) {
        return {
          status: 'failed',
          libraryId: item.targetLibraryId,
          targetRelativePath: cleanTargetRel,
          message: 'Source track path does not match source file item',
        };
      }
    } else if (trackRel !== cleanSourceRel && !trackRel.startsWith(`${cleanSourceRel}/`)) {
      return {
        status: 'failed',
        libraryId: item.targetLibraryId,
        targetRelativePath: cleanTargetRel,
        message: 'Source track path is outside source book folder',
      };
    }
    try {
      trackSizes.push(statSync(srcTrackAbs).size);
    } catch {
      trackSizes.push(Math.max(0, t.sizeBytes ?? 0));
    }
  }
  const itemTotalBytes = trackSizes.reduce((sum, s) => sum + s, 0);

  // Always pre-fetch remote Audible cover BEFORE moving any files so a sidecar cover is written
  let remoteCover: { bytes: Uint8Array; ext: '.jpg' | '.png' | '.webp' } | null = null;
  if (item.coverUrl) {
    if (prefetchedCover) {
      try {
        remoteCover = await prefetchedCover;
      } catch (err) {
        if (isAbortError(err) || signal?.aborted) {
          throw createAbortError('Inbox import cancelled');
        }
        remoteCover = null;
      }
    } else {
      onProgress?.({
        stage: 'Downloading cover',
        currentFile: null,
        transferredBytes: 0,
        totalBytes: itemTotalBytes > 0 ? itemTotalBytes : null,
        transferBytesPerSec: null,
        bookFraction: 0.02,
      });
      try {
        const isAudibleSource =
          !item.matchedSource ||
          item.matchedSource.startsWith('audible') ||
          item.matchedSource === 'audnexus';
        remoteCover = isAudibleSource
          ? await fetchAudibleCoverImage(item.coverUrl, fetchFn, signal)
          : await fetchRemoteImage(item.coverUrl, fetchFn, signal);
      } catch (err) {
        if (isAbortError(err) || signal?.aborted) {
          throw createAbortError('Inbox import cancelled');
        }
        // Non-fatal: continue import without remote cover if download fails
        remoteCover = null;
      }
    }
  }

  if (signal?.aborted) {
    throw createAbortError('Inbox import cancelled');
  }

  const seenTargetFilenames = new Set<string>();
  for (const t of item.tracks) {
    if (!isSafeSingleFilename(t.targetFilename)) {
      throw new Error(`Invalid target track filename: ${t.targetFilename}`);
    }
    const lowerTarget = t.targetFilename.toLowerCase();
    if (seenTargetFilenames.has(lowerTarget)) {
      throw new Error(`Duplicate target track filename in import item: ${t.targetFilename}`);
    }
    seenTargetFilenames.add(lowerTarget);
  }

  // Validate primary/companion ebook upfront before creating targetAbs or moving any files
  let validatedEbookMove: { srcAbs: string; dstAbs: string } | null = null;
  if (item.ebook && (isEbookOnlyCreate || item.sourceKind === 'file')) {
    if (
      !isSafeSingleFilename(item.ebook.targetFilename) ||
      !isEbookFilename(item.ebook.targetFilename)
    ) {
      return {
        status: 'failed',
        libraryId: item.targetLibraryId,
        targetRelativePath: cleanTargetRel,
        message: `Invalid target ebook filename: ${item.ebook.targetFilename}`,
      };
    }
    const epubSrcRel = normalizeRelPosix(item.ebook.sourceRelativePath);
    const epubSrcAbs = resolve(inboxRoot, epubSrcRel);
    if (
      !epubSrcRel ||
      epubSrcRel.split('/')[0]?.toLowerCase() === '.recycle-bin' ||
      !isStrictlyInsideRoot(inboxRoot, epubSrcAbs) ||
      !isRealPathInsideAnyRoot([inboxRoot], epubSrcAbs) ||
      !isEbookSourceContainedInItem(epubSrcRel, cleanSourceRel, item.sourceKind) ||
      !existsSync(epubSrcAbs)
    ) {
      return {
        status: 'failed',
        libraryId: item.targetLibraryId,
        targetRelativePath: cleanTargetRel,
        message: `Source ebook missing or invalid path: ${item.ebook.filename}`,
      };
    }
    const ebookCheck = await validateEbookFileOnDisk(epubSrcAbs, item.ebook.filename);
    if (!ebookCheck.ok) {
      return {
        status: 'failed',
        libraryId: item.targetLibraryId,
        targetRelativePath: cleanTargetRel,
        message: ebookCheck.error,
      };
    }
    const dstEpubAbs = join(targetAbs, item.ebook.targetFilename);
    if (
      !isStrictlyInsideRoot(targetAbs, dstEpubAbs) ||
      !isRealPathInsideAnyRoot([targetRoot], dstEpubAbs)
    ) {
      return {
        status: 'failed',
        libraryId: item.targetLibraryId,
        targetRelativePath: cleanTargetRel,
        message: `Target ebook path escapes book folder: ${item.ebook.targetFilename}`,
      };
    }
    validatedEbookMove = { srcAbs: epubSrcAbs, dstAbs: dstEpubAbs };
  }

  const targetExistedBeforeImport = existsSync(targetAbs);
  mkdirSync(targetAbs, { recursive: true });

  const trackRenameMap = new Map<string, string>();
  const movedTrackParents: string[] = [];
  const movedFiles: Array<{ srcAbs: string; dstAbs: string }> = [];
  const cueSnapshots: Array<{ absPath: string; originalContent: Buffer }> = [];
  const createdSidecars: string[] = [];
  const sidecarBackups: Array<{ absPath: string; content: Buffer }> = [];
  const backedUpSidecarPaths = new Set<string>();
  const deferredDeleteMetadataPaths: string[] = [];
  const deferredDeleteCoverPaths: string[] = [];
  let completedBytes = 0;
  let promotedMergeTarget: {
    bookId: string;
    oldBookRelativePath: string;
    promotedEbooks: Array<{ id: string; oldRelativePath: string }>;
    oldEpubAbs: string;
    promotedEpubAbs: string;
  } | null = null;

  const snapshotPreexistingFile = (absPath: string) => {
    if (!targetExistedBeforeImport || backedUpSidecarPaths.has(absPath)) return;
    try {
      if (existsSync(absPath) && statSync(absPath).isFile()) {
        sidecarBackups.push({ absPath, content: readFileSync(absPath) });
        backedUpSidecarPaths.add(absPath);
      }
    } catch {
      // ignore unreadable preexisting sidecar
    }
  };

  try {
    // If merging audio into a standalone single-file `.epub` book, promote that `.epub` into `targetAbs` first
    if (importAction === 'merge_audio' && item.targetBookId) {
      const mergeTarget = db
        .select()
        .from(books)
        .where(and(eq(books.id, item.targetBookId), isNull(books.trashedAt)))
        .get();
      if (
        mergeTarget &&
        mergeTarget.folderId === folderRow.id &&
        isStandaloneBookFileRelativePath(mergeTarget.relativePath)
      ) {
        const oldEpubAbs = resolve(targetRoot, mergeTarget.relativePath);
        const promotedEpubName = basename(oldEpubAbs);
        const promotedEpubAbs = join(targetAbs, promotedEpubName);
        if (
          existsSync(oldEpubAbs) &&
          !existsSync(promotedEpubAbs) &&
          isStrictlyInsideRoot(targetRoot, oldEpubAbs) &&
          isRealPathInsideAnyRoot([targetRoot], oldEpubAbs)
        ) {
          const existingLibraryEbooks = db
            .select({
              id: bookEbooks.id,
              relativePath: bookEbooks.relativePath,
              filename: bookEbooks.filename,
            })
            .from(bookEbooks)
            .where(
              and(eq(bookEbooks.bookId, mergeTarget.id), eq(bookEbooks.storageKind, 'library'))
            )
            .all();
          const promotedEbooks: Array<{ id: string; oldRelativePath: string }> = [];
          await movePathSafe(oldEpubAbs, promotedEpubAbs, { signal });
          movedFiles.push({ srcAbs: oldEpubAbs, dstAbs: promotedEpubAbs });
          for (const eb of existingLibraryEbooks) {
            const ebSrcAbs = resolve(targetRoot, eb.relativePath);
            if (ebSrcAbs.toLowerCase() !== oldEpubAbs.toLowerCase() && existsSync(ebSrcAbs)) {
              const ebDstAbs = join(targetAbs, eb.filename);
              if (!existsSync(ebDstAbs)) {
                await movePathSafe(ebSrcAbs, ebDstAbs, { signal });
                movedFiles.push({ srcAbs: ebSrcAbs, dstAbs: ebDstAbs });
              }
            }
            promotedEbooks.push({ id: eb.id, oldRelativePath: eb.relativePath });
          }
          const nowIso = new Date().toISOString();
          db.transaction((tx) => {
            tx.update(books)
              .set({ relativePath: cleanTargetRel, updatedAt: nowIso })
              .where(eq(books.id, mergeTarget.id))
              .run();
            for (const eb of existingLibraryEbooks) {
              const dstName =
                resolve(targetRoot, eb.relativePath).toLowerCase() === oldEpubAbs.toLowerCase()
                  ? promotedEpubName
                  : eb.filename;
              tx.update(bookEbooks)
                .set({
                  relativePath: `${cleanTargetRel}/${dstName}`,
                  updatedAt: nowIso,
                })
                .where(eq(bookEbooks.id, eb.id))
                .run();
            }
          });
          promotedMergeTarget = {
            bookId: mergeTarget.id,
            oldBookRelativePath: mergeTarget.relativePath,
            promotedEbooks,
            oldEpubAbs,
            promotedEpubAbs,
          };
        }
      }
    }

    // Move primary EPUB for ebook-only creates (or stem-matched standalone file audiobook pairs)
    if (validatedEbookMove && !existsSync(validatedEbookMove.dstAbs)) {
      movedTrackParents.push(dirname(validatedEbookMove.srcAbs));
      await movePathSafe(validatedEbookMove.srcAbs, validatedEbookMove.dstAbs, { signal });
      movedFiles.push({ srcAbs: validatedEbookMove.srcAbs, dstAbs: validatedEbookMove.dstAbs });
    }

    for (let i = 0; i < item.tracks.length; i++) {
      const t = item.tracks[i]!;
      const trackSize = trackSizes[i] ?? 0;
      const srcTrackAbs = resolve(inboxRoot, normalizeRelPosix(t.sourceRelativePath));
      const dstTrackAbs = join(targetAbs, t.targetFilename);
      if (
        !isStrictlyInsideRoot(targetAbs, dstTrackAbs) ||
        !isRealPathInsideAnyRoot([targetRoot], dstTrackAbs)
      ) {
        throw new Error(`Target track path escapes book folder: ${t.targetFilename}`);
      }
      if (existsSync(dstTrackAbs)) {
        throw new Error(`Target track file already exists: ${t.targetFilename}`);
      }
      movedTrackParents.push(dirname(srcTrackAbs));
      onProgress?.({
        stage: 'Moving files',
        currentFile: t.filename,
        transferredBytes: completedBytes,
        totalBytes: itemTotalBytes > 0 ? itemTotalBytes : null,
        transferBytesPerSec: null,
        bookFraction: itemTotalBytes > 0 ? Math.min(0.95, completedBytes / itemTotalBytes) : 0,
      });
      await movePathSafe(srcTrackAbs, dstTrackAbs, {
        signal,
        onTransferProgress: onProgress
          ? (p: FileTransferProgress) => {
              const total = itemTotalBytes > 0 ? itemTotalBytes : p.totalBytes;
              const transferred = Math.min(
                total > 0 ? total : completedBytes + p.transferredBytes,
                completedBytes + p.transferredBytes
              );
              onProgress({
                stage: 'Copying files',
                currentFile: p.currentFile ?? t.filename,
                transferredBytes: transferred,
                totalBytes: total > 0 ? total : null,
                transferBytesPerSec: p.bytesPerSec,
                bookFraction: total > 0 ? Math.min(0.95, transferred / total) : 0,
              });
            }
          : undefined,
      });
      movedFiles.push({ srcAbs: srcTrackAbs, dstAbs: dstTrackAbs });
      completedBytes += trackSize;
      onProgress?.({
        stage: 'Moving files',
        currentFile: t.filename,
        transferredBytes: completedBytes,
        totalBytes: itemTotalBytes > 0 ? itemTotalBytes : null,
        transferBytesPerSec: null,
        bookFraction: itemTotalBytes > 0 ? Math.min(0.95, completedBytes / itemTotalBytes) : 0,
      });
      if (t.filename !== t.targetFilename) {
        trackRenameMap.set(t.filename.toLowerCase(), t.targetFilename);
      }
    }

    // Move companion files (covers, .cue, docs, or existing metadata.json when not overwriting)
    if (item.sourceKind === 'file') {
      const srcFileRel = cleanSourceRel;
      const srcMeta = resolveSidecarMetadataPath(inboxRoot, srcFileRel);
      if (srcMeta && existsSync(srcMeta) && isRealPathInsideAnyRoot([inboxRoot], srcMeta)) {
        if (writeSidecarMeta) {
          deferredDeleteMetadataPaths.push(srcMeta);
        } else {
          const dstMeta = join(targetAbs, 'metadata.json');
          if (!existsSync(dstMeta)) {
            await movePathSafe(srcMeta, dstMeta, { signal });
            movedFiles.push({ srcAbs: srcMeta, dstAbs: dstMeta });
          }
        }
      }

      const srcCue = resolveSidecarCuePath(inboxRoot, srcFileRel);
      if (
        item.tracks.length > 0 &&
        srcCue &&
        existsSync(srcCue) &&
        isRealPathInsideAnyRoot([inboxRoot], srcCue)
      ) {
        const targetStem = basename(
          item.tracks[0]!.targetFilename,
          extname(item.tracks[0]!.targetFilename)
        );
        const dstCue = join(targetAbs, `${targetStem}.cue`);
        if (!existsSync(dstCue)) {
          await movePathSafe(srcCue, dstCue, { signal });
          movedFiles.push({ srcAbs: srcCue, dstAbs: dstCue });
        }
        if (trackRenameMap.size > 0 && existsSync(dstCue)) {
          let origCue: Buffer | null = null;
          try {
            origCue = readFileSync(dstCue);
          } catch {
            // ignore
          }
          if (rewriteCueFileReferences(dstCue, trackRenameMap) && origCue !== null) {
            cueSnapshots.push({ absPath: dstCue, originalContent: origCue });
          }
        }
      }

      for (const imgExt of SIDECAR_COVER_EXTENSIONS) {
        const srcCover = resolveSidecarCoverPath(inboxRoot, srcFileRel, imgExt);
        if (srcCover && existsSync(srcCover) && isRealPathInsideAnyRoot([inboxRoot], srcCover)) {
          if (remoteCover && writeSidecarImg) {
            deferredDeleteCoverPaths.push(srcCover);
          } else {
            const dstCover = join(targetAbs, `cover${imgExt}`);
            if (!existsSync(dstCover)) {
              await movePathSafe(srcCover, dstCover, { signal });
              movedFiles.push({ srcAbs: srcCover, dstAbs: dstCover });
            }
          }
        }
      }
    } else {
      const srcBookAbs = srcItemAbs;
      if (
        isStrictlyInsideRoot(inboxRoot, srcBookAbs) &&
        isRealPathInsideAnyRoot([inboxRoot], srcBookAbs) &&
        existsSync(srcBookAbs)
      ) {
        const companions: Array<{ absPath: string; relFromBook: string; ext: string }> = [];
        collectCompanionFilesRecursive(srcBookAbs, srcBookAbs, companions);

        for (const comp of companions) {
          const baseLower = basename(comp.absPath).toLowerCase();
          if (baseLower === 'metadata.json' && writeSidecarMeta) {
            deferredDeleteMetadataPaths.push(comp.absPath);
            continue;
          }
          const isTopLevelImage = !comp.relFromBook.includes(sep) && COVER_EXTENSIONS.has(comp.ext);
          const isPreferredCover =
            isTopLevelImage &&
            PREFERRED_COVER_NAMES.includes(basename(comp.absPath, comp.ext).toLowerCase());
          if (remoteCover && writeSidecarImg && isPreferredCover) {
            deferredDeleteCoverPaths.push(comp.absPath);
            continue;
          }

          // Flatten companion cues/covers into targetAbs, disambiguating multi-disc CUE files
          // and defer-deleting redundant duplicate disc cover copies so multi-disc folders clean up.
          let dstCompAbs = join(targetAbs, basename(comp.absPath));
          if (existsSync(dstCompAbs)) {
            if (comp.ext === '.cue' && comp.relFromBook.includes(sep)) {
              const discPrefix = comp.relFromBook
                .slice(0, comp.relFromBook.lastIndexOf(sep))
                .replace(/[/\\]+/g, ' - ');
              const candidate = join(targetAbs, `${discPrefix} - ${basename(comp.absPath)}`);
              if (!existsSync(candidate)) {
                dstCompAbs = candidate;
              }
            } else if (COVER_EXTENSIONS.has(comp.ext) && comp.relFromBook.includes(sep)) {
              deferredDeleteCoverPaths.push(comp.absPath);
              continue;
            }
          }
          if (!existsSync(dstCompAbs)) {
            await movePathSafe(comp.absPath, dstCompAbs, { signal });
            movedFiles.push({ srcAbs: comp.absPath, dstAbs: dstCompAbs });
            if (comp.ext === '.cue' && trackRenameMap.size > 0 && existsSync(dstCompAbs)) {
              let origCue: Buffer | null = null;
              try {
                origCue = readFileSync(dstCompAbs);
              } catch {
                // ignore
              }
              if (rewriteCueFileReferences(dstCompAbs, trackRenameMap) && origCue !== null) {
                cueSnapshots.push({ absPath: dstCompAbs, originalContent: origCue });
              }
            }
          }
        }
      }
    }

    let sidecarWritten = false;
    if (writeSidecarMeta) {
      const sidecarPath = join(targetAbs, 'metadata.json');
      snapshotPreexistingFile(sidecarPath);
      sidecarWritten = await writeSidecarMetadataAsync(sidecarPath, {
        title: item.title,
        subtitle: item.subtitle,
        author: item.authors.join(', ') || null,
        authors: item.authors,
        narrator: item.narrators.join(', ') || null,
        narrators: item.narrators,
        series: item.series,
        seriesIndex: item.seriesIndex,
        seriesList: item.series ? [{ name: item.series, sequence: item.seriesIndex }] : [],
        publisher: item.publisher,
        description: item.description,
        publishedYear: item.publishedYear,
        publishedDate: item.publishedDate,
        genres: item.genres,
        tags: item.tags,
        language: item.language,
        asin: item.asin,
        isbn: item.isbn,
        explicit: item.explicit,
        abridged: item.abridged,
        dramatized: item.dramatized,
        matchedSource: item.matchedSource,
        matchedSourceUrl: item.matchedSourceUrl ?? null,
        matchedMethod: item.matchedMethod,
        matchedAt: item.matchedAt,
        audioTranscript: item.audioTranscript ?? null,
      });
      if (sidecarWritten && !backedUpSidecarPaths.has(sidecarPath)) {
        createdSidecars.push(sidecarPath);
      }
    }

    let remoteCoverWritten = false;
    if (remoteCover && writeSidecarImg) {
      // Snapshot all existing sidecar cover variants because writeSidecarCover removes alternate extensions
      for (const ext of SIDECAR_COVER_EXTENSIONS) {
        snapshotPreexistingFile(join(targetAbs, `cover${ext}`));
      }
      const coverPath = await writeSidecarCoverAsync(
        targetRoot,
        cleanTargetRel,
        remoteCover.ext,
        remoteCover.bytes
      );
      if (coverPath) {
        remoteCoverWritten = true;
        if (!backedUpSidecarPaths.has(coverPath)) {
          createdSidecars.push(coverPath);
        }
      }
    }

    if (onAfterMove) {
      await onAfterMove({
        libraryId: item.targetLibraryId,
        targetRelativePath: cleanTargetRel,
      });
    }

    // Only delete superseded inbox sidecar/cover files AFTER all moves, writes, and indexing succeed
    if (sidecarWritten) {
      for (const p of deferredDeleteMetadataPaths) {
        try {
          if (existsSync(p)) rmSync(p, { force: true });
        } catch {
          // non-fatal cleanup
        }
      }
    }
    if (remoteCoverWritten) {
      for (const p of deferredDeleteCoverPaths) {
        try {
          if (existsSync(p)) rmSync(p, { force: true });
        } catch {
          // non-fatal cleanup
        }
      }
    }
  } catch (err) {
    // Best-effort rollback of rewritten CUE contents, newly written sidecars, moved files, and DB promotion
    restoreCueFileSnapshots(cueSnapshots);
    for (const sidecarPath of createdSidecars) {
      try {
        if (existsSync(sidecarPath)) rmSync(sidecarPath, { force: true });
      } catch {
        // ignore
      }
    }
    for (const backup of sidecarBackups) {
      try {
        mkdirSync(dirname(backup.absPath), { recursive: true });
        writeFileSync(backup.absPath, backup.content);
      } catch {
        // best-effort restore of pre-existing sidecar
      }
    }
    let promotedDiskRolledBack = false;
    for (let i = movedFiles.length - 1; i >= 0; i--) {
      const { srcAbs, dstAbs } = movedFiles[i]!;
      try {
        if (existsSync(dstAbs) && !existsSync(srcAbs)) {
          mkdirSync(dirname(srcAbs), { recursive: true });
          await movePathSafe(dstAbs, srcAbs);
        }
        if (
          promotedMergeTarget &&
          srcAbs === promotedMergeTarget.oldEpubAbs &&
          dstAbs === promotedMergeTarget.promotedEpubAbs &&
          existsSync(srcAbs)
        ) {
          promotedDiskRolledBack = true;
        }
      } catch {
        // Best effort: continue rolling back remaining files
      }
    }
    if (promotedMergeTarget && promotedDiskRolledBack) {
      try {
        const rollbackIso = new Date().toISOString();
        const target = promotedMergeTarget;
        db.transaction((tx) => {
          tx.update(books)
            .set({ relativePath: target.oldBookRelativePath, updatedAt: rollbackIso })
            .where(eq(books.id, target.bookId))
            .run();
          for (const pe of target.promotedEbooks) {
            tx.update(bookEbooks)
              .set({ relativePath: pe.oldRelativePath, updatedAt: rollbackIso })
              .where(eq(bookEbooks.id, pe.id))
              .run();
          }
        });
      } catch {
        // best-effort DB rollback
      }
    }
    if (!targetExistedBeforeImport) {
      try {
        cleanupEmptyAncestorDirs(targetAbs, targetRoot);
      } catch {
        // ignore
      }
    }
    throw err;
  }

  // Clean up empty source folders strictly inside inboxRoot, preserving any top-level
  // library-named drop subfolder (e.g. inbox/Sci-Fi/) for future drops.
  const cleanupRootAbs = resolveInboxCleanupFloor(
    db,
    inboxRoot,
    item.tracks[0]?.sourceRelativePath ?? item.sourceRelativePath,
    options.libraryNormNames
  );

  for (const parentDir of movedTrackParents) {
    cleanupEmptyAncestorDirs(parentDir, cleanupRootAbs);
  }
  if (item.sourceKind === 'folder') {
    const srcBookAbs = resolve(inboxRoot, normalizeRelPosix(item.sourceRelativePath));
    if (isStrictlyInsideRoot(cleanupRootAbs, srcBookAbs)) {
      removeOsJunkFilesRecursive(srcBookAbs);
      cleanupEmptyAncestorDirs(srcBookAbs, cleanupRootAbs);
    }
  }

  return {
    status: 'succeeded',
    libraryId: item.targetLibraryId,
    targetRelativePath: cleanTargetRel,
    message: `Imported to ${cleanTargetRel}`,
  };
}
