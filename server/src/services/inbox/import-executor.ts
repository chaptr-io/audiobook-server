import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { open as openAsync, readFile as readFileAsync } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve, sep } from 'node:path';
import { and, eq, isNull } from 'drizzle-orm';
import { bookEbooks, books, libraries, libraryFolders } from '../../db/schema';
import { fetchAudibleCoverImage, fetchRemoteImage } from '../../lib/audible';
import { rewriteCueFileReferences } from '../../lib/cue';
import {
  resolveBookFolderDirForSidecar,
  saveBookEbookBytes,
  syncScannedBookEbook,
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
  writeSidecarCover,
  writeSidecarMetadata,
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
  relativePath: string
): string {
  const topSubfolder = getTopLevelInboxSubfolder(relativePath);
  if (topSubfolder) {
    const normTop = normalizeForMatch(topSubfolder);
    const matchesLibraryName = db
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
      const rel = absPath.slice(rootBookAbs.length + 1);
      out.push({ absPath, relFromBook: rel, ext });
    }
  }
}

export async function executeInboxImportItem(
  deps: InboxDeps,
  options: {
    inboxPath: string;
    item: InboxStagedItem;
    signal?: AbortSignal;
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
    const existingEbookRow = db
      .select()
      .from(bookEbooks)
      .where(eq(bookEbooks.bookId, targetBook.id))
      .get();
    if (existingEbookRow && !item.replaceExistingEbook) {
      return {
        status: 'failed',
        libraryId: item.targetLibraryId,
        targetRelativePath: targetBook.relativePath,
        message: 'Target book already has an EPUB attached',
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

    // Validate magic header asynchronously without loading large PDF/CBZ/EPUB files into RAM up front
    const headBuf = Buffer.alloc(4096);
    let headLen = 0;
    const fh = await openAsync(epubSrcAbs, 'r');
    try {
      const readRes = await fh.read(headBuf, 0, headBuf.length, 0);
      headLen = readRes.bytesRead;
    } finally {
      await fh.close();
    }
    const valid = validateEbookBuffer(headBuf.subarray(0, headLen), item.ebook.filename);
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
    let dbMutated = false;

    try {
      if (bookDirAbs && isRealPathInsideAnyRoot([targetRoot], bookDirAbs)) {
        const dstEpubAbs = join(bookDirAbs, item.ebook.targetFilename);
        if (
          !isStrictlyInsideRoot(bookDirAbs, dstEpubAbs) ||
          !isRealPathInsideAnyRoot([targetRoot], dstEpubAbs)
        ) {
          throw new Error('Target EPUB path escapes book folder');
        }
        // Back up any existing library EPUB if replacing
        if (existingEbookRow && existingEbookRow.storageKind === 'library') {
          const oldAbs = resolve(targetRoot, existingEbookRow.relativePath);
          if (existsSync(oldAbs) && isStrictlyInsideRoot(targetRoot, oldAbs)) {
            const backupAbs = `${oldAbs}.inbox-replace-bak-${Date.now()}`;
            await movePathSafe(oldAbs, backupAbs, { signal });
            movedBackups.push({ backupAbs, origAbs: oldAbs });
          }
        }
        if (existsSync(dstEpubAbs)) {
          const backupAbs = `${dstEpubAbs}.inbox-replace-bak-${Date.now()}`;
          await movePathSafe(dstEpubAbs, backupAbs, { signal });
          movedBackups.push({ backupAbs, origAbs: dstEpubAbs });
        }
        await movePathSafe(epubSrcAbs, dstEpubAbs, { signal });
        movedToLibraryAbs = dstEpubAbs;

        if (existingEbookRow?.storageKind === 'managed') {
          db.delete(bookEbooks).where(eq(bookEbooks.bookId, targetBook.id)).run();
          dbMutated = true;
        }
        await syncScannedBookEbook(
          db,
          targetBook.id,
          targetBook.folderId,
          targetRoot,
          targetBook.title,
          targetBook.relativePath,
          [dstEpubAbs],
          deps.config
        );
        dbMutated = true;
      } else {
        // Standalone single-file audiobook or read-only folder: store in managed ebooks dir
        const fullEbookBytes = await readFileAsync(epubSrcAbs);
        saveBookEbookBytes(
          db,
          deps.config,
          targetBook,
          fullEbookBytes,
          item.ebook.targetFilename,
          'upload'
        );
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
    } catch (err) {
      if (dbMutated) {
        try {
          db.transaction((tx) => {
            tx.delete(bookEbooks).where(eq(bookEbooks.bookId, targetBook.id)).run();
            if (existingEbookRow) {
              tx.insert(bookEbooks).values(existingEbookRow).run();
            }
          });
        } catch {
          // best-effort DB rollback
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

    // Clean up empty inbox source directory (preserving top-level library-named drop folder)
    const cleanupFloor = resolveInboxCleanupFloor(db, inboxRoot, item.sourceRelativePath);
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
    if (
      !t.targetFilename ||
      t.targetFilename === '.' ||
      t.targetFilename === '..' ||
      t.targetFilename.includes('/') ||
      t.targetFilename.includes('\\') ||
      t.targetFilename.includes('\0')
    ) {
      throw new Error(`Invalid target track filename: ${t.targetFilename}`);
    }
    const lowerTarget = t.targetFilename.toLowerCase();
    if (seenTargetFilenames.has(lowerTarget)) {
      throw new Error(`Duplicate target track filename in import item: ${t.targetFilename}`);
    }
    seenTargetFilenames.add(lowerTarget);
  }

  mkdirSync(targetAbs, { recursive: true });

  const trackRenameMap = new Map<string, string>();
  const movedTrackParents: string[] = [];
  const movedFiles: Array<{ srcAbs: string; dstAbs: string }> = [];
  const cueSnapshots: Array<{ absPath: string; originalContent: Buffer }> = [];
  const createdSidecars: string[] = [];
  const deferredDeleteMetadataPaths: string[] = [];
  const deferredDeleteCoverPaths: string[] = [];
  let completedBytes = 0;
  let promotedMergeTarget: {
    bookId: string;
    oldBookRelativePath: string;
    oldEbookRelativePath: string | null;
  } | null = null;

  try {
    // If merging audio into a standalone single-file `.epub` book, promote that `.epub` into `targetAbs` first
    if (importAction === 'merge_audio' && item.targetBookId) {
      const mergeTarget = db
        .select()
        .from(books)
        .where(and(eq(books.id, item.targetBookId), isNull(books.trashedAt)))
        .get();
      if (mergeTarget && isStandaloneBookFileRelativePath(mergeTarget.relativePath)) {
        const oldEpubAbs = resolve(targetRoot, mergeTarget.relativePath);
        const promotedEpubName = basename(oldEpubAbs);
        const promotedEpubAbs = join(targetAbs, promotedEpubName);
        if (existsSync(oldEpubAbs) && isStrictlyInsideRoot(targetRoot, oldEpubAbs)) {
          const existingLibraryEbook = db
            .select({ relativePath: bookEbooks.relativePath })
            .from(bookEbooks)
            .where(
              and(eq(bookEbooks.bookId, mergeTarget.id), eq(bookEbooks.storageKind, 'library'))
            )
            .get();
          await movePathSafe(oldEpubAbs, promotedEpubAbs, { signal });
          movedFiles.push({ srcAbs: oldEpubAbs, dstAbs: promotedEpubAbs });
          const nowIso = new Date().toISOString();
          db.transaction((tx) => {
            tx.update(books)
              .set({ relativePath: cleanTargetRel, updatedAt: nowIso })
              .where(eq(books.id, mergeTarget.id))
              .run();
            tx.update(bookEbooks)
              .set({
                relativePath: `${cleanTargetRel}/${promotedEpubName}`,
                updatedAt: nowIso,
              })
              .where(
                and(eq(bookEbooks.bookId, mergeTarget.id), eq(bookEbooks.storageKind, 'library'))
              )
              .run();
          });
          promotedMergeTarget = {
            bookId: mergeTarget.id,
            oldBookRelativePath: mergeTarget.relativePath,
            oldEbookRelativePath: existingLibraryEbook?.relativePath ?? null,
          };
        }
      }
    }

    // Move primary EPUB for ebook-only creates (or stem-matched standalone file audiobook pairs)
    if (item.ebook && (isEbookOnlyCreate || item.sourceKind === 'file')) {
      const epubSrcRel = normalizeRelPosix(item.ebook.sourceRelativePath);
      const epubSrcAbs = resolve(inboxRoot, epubSrcRel);
      if (
        epubSrcRel &&
        isStrictlyInsideRoot(inboxRoot, epubSrcAbs) &&
        isRealPathInsideAnyRoot([inboxRoot], epubSrcAbs) &&
        existsSync(epubSrcAbs)
      ) {
        const dstEpubAbs = join(targetAbs, item.ebook.targetFilename);
        if (
          !isStrictlyInsideRoot(targetAbs, dstEpubAbs) ||
          !isRealPathInsideAnyRoot([targetRoot], dstEpubAbs)
        ) {
          throw new Error(`Target EPUB path escapes book folder: ${item.ebook.targetFilename}`);
        }
        if (!existsSync(dstEpubAbs)) {
          movedTrackParents.push(dirname(epubSrcAbs));
          await movePathSafe(epubSrcAbs, dstEpubAbs, { signal });
          movedFiles.push({ srcAbs: epubSrcAbs, dstAbs: dstEpubAbs });
        }
      }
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

          // Flatten companion cues/covers directly into targetAbs without auto-renaming collisions
          const dstCompAbs = join(targetAbs, basename(comp.absPath));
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
      sidecarWritten = writeSidecarMetadata(sidecarPath, {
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
      if (sidecarWritten) createdSidecars.push(sidecarPath);
    }

    let remoteCoverWritten = false;
    if (remoteCover && writeSidecarImg) {
      const coverPath = writeSidecarCover(
        targetRoot,
        cleanTargetRel,
        remoteCover.ext,
        remoteCover.bytes
      );
      if (coverPath) {
        remoteCoverWritten = true;
        createdSidecars.push(coverPath);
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
    // Best-effort rollback of DB promotion, rewritten CUE contents, newly written sidecars, and moved files
    if (promotedMergeTarget) {
      try {
        const rollbackIso = new Date().toISOString();
        const target = promotedMergeTarget;
        db.transaction((tx) => {
          tx.update(books)
            .set({ relativePath: target.oldBookRelativePath, updatedAt: rollbackIso })
            .where(eq(books.id, target.bookId))
            .run();
          if (target.oldEbookRelativePath !== null) {
            tx.update(bookEbooks)
              .set({ relativePath: target.oldEbookRelativePath, updatedAt: rollbackIso })
              .where(
                and(eq(bookEbooks.bookId, target.bookId), eq(bookEbooks.storageKind, 'library'))
              )
              .run();
          }
        });
      } catch {
        // best-effort DB rollback
      }
    }
    restoreCueFileSnapshots(cueSnapshots);
    for (const sidecarPath of createdSidecars) {
      try {
        if (existsSync(sidecarPath)) rmSync(sidecarPath, { force: true });
      } catch {
        // ignore
      }
    }
    for (let i = movedFiles.length - 1; i >= 0; i--) {
      const { srcAbs, dstAbs } = movedFiles[i]!;
      try {
        if (existsSync(dstAbs) && !existsSync(srcAbs)) {
          mkdirSync(dirname(srcAbs), { recursive: true });
          await movePathSafe(dstAbs, srcAbs);
        }
      } catch {
        // Best effort: continue rolling back remaining files
      }
    }
    try {
      cleanupEmptyAncestorDirs(targetAbs, targetRoot);
    } catch {
      // ignore
    }
    throw err;
  }

  // Clean up empty source folders strictly inside inboxRoot, preserving any top-level
  // library-named drop subfolder (e.g. inbox/Sci-Fi/) for future drops.
  const cleanupRootAbs = resolveInboxCleanupFloor(
    db,
    inboxRoot,
    item.tracks[0]?.sourceRelativePath ?? item.sourceRelativePath
  );

  for (const parentDir of movedTrackParents) {
    cleanupEmptyAncestorDirs(parentDir, cleanupRootAbs);
  }
  if (item.sourceKind === 'folder') {
    const srcBookAbs = resolve(inboxRoot, normalizeRelPosix(item.sourceRelativePath));
    if (isStrictlyInsideRoot(cleanupRootAbs, srcBookAbs)) {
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
