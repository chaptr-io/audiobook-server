import { statSync } from 'node:fs';
import { asc, eq } from 'drizzle-orm';
import type { AppConfig } from '../../config';
import type { AppDatabase } from '../../db';
import { type Book, type Library, libraryFolders } from '../../db/schema';
import type { ScanProgressState } from '../events';
import { SCAN_PROGRESS_THROTTLE_MS } from './types';
import {
  type BookGroup,
  type DiscoveredFile,
  groupFilesIntoBooks,
  pathKey,
  walkAudioFiles,
} from './walk-and-group';

export function isPathUnderSkippedInaccessibleDir(
  skippedInaccessibleDirsByFolder: ReadonlyMap<string, string[]>,
  folderId: string | null,
  relPath: string
): boolean {
  if (!folderId) return false;
  const prefixes = skippedInaccessibleDirsByFolder.get(folderId);
  if (!prefixes || prefixes.length === 0) return false;
  const normRel = relPath.replace(/\/+$/, '');
  return prefixes.some((prefix) => normRel === prefix || normRel.startsWith(`${prefix}/`));
}

type ValidateAndDiscoverResult =
  | { ok: false; status: 'cancelled'; folderPaths: string[] }
  | { ok: false; status: 'aborted'; error: string; folderPaths: string[] }
  | {
      ok: true;
      folderPaths: string[];
      allAudioFiles: DiscoveredFile[];
      bookGroups: BookGroup[];
      dirMtimeByPathKey: Map<string, number>;
      skippedInaccessibleDirsByFolder: Map<string, string[]>;
      discoveredDirs: number;
    };

export async function validateAndDiscoverLibrary(params: {
  db: AppDatabase;
  config: AppConfig;
  library: Library;
  activeExistingBooks: Book[];
  force?: boolean;
  signal: AbortSignal;
  updateProgress: (patch: Partial<ScanProgressState>, emit?: boolean) => void;
}): Promise<ValidateAndDiscoverResult> {
  const { db, config, library, activeExistingBooks, force, signal, updateProgress } = params;

  const folders = db
    .select()
    .from(libraryFolders)
    .where(eq(libraryFolders.libraryId, library.id))
    .orderBy(asc(libraryFolders.createdAt))
    .all();
  const folderPaths = folders.map((f) => f.fullPath);

  if (folders.length === 0) {
    return {
      ok: false,
      status: 'aborted',
      error: `Library "${library.name}" has no folders configured.`,
      folderPaths,
    };
  }

  // 1. Validate every configured folder in this library exists and is readable
  for (const folder of folders) {
    if (signal.aborted) {
      return { ok: false, status: 'cancelled', folderPaths };
    }
    try {
      const rootStat = statSync(folder.fullPath);
      if (!rootStat.isDirectory()) {
        return {
          ok: false,
          status: 'aborted',
          error: `Library folder is not a directory: ${folder.fullPath}`,
          folderPaths,
        };
      }
    } catch {
      return {
        ok: false,
        status: 'aborted',
        error: `Library folder is missing or unreadable: ${folder.fullPath}`,
        folderPaths,
      };
    }
  }

  const allAudioFiles: DiscoveredFile[] = [];
  let totalDiscoveredEpubs = 0;
  const bookGroups: BookGroup[] = [];
  const dirMtimeByPathKey = new Map<string, number>();
  const skippedInaccessibleDirsByFolder = new Map<string, string[]>();

  let discoveredDirsBase = 0;
  let discoveredFilesBase = 0;
  let lastDiscoveryEmitAt = 0;

  for (const folder of folders) {
    if (signal.aborted) {
      return { ok: false, status: 'cancelled', folderPaths };
    }
    const activeInFolder = activeExistingBooks.filter((b) => b.folderId === folder.id);

    let folderDirsCount = 0;
    let folderFilesCount = 0;
    const {
      audioFiles,
      imagesByDir,
      cueFilesByDir,
      epubsByDir,
      metadataDirs,
      sidecarPathByLower,
      dirMtimeByRelPath,
      skippedInaccessibleDirs,
    } = await walkAudioFiles(
      folder.fullPath,
      folder.id,
      folder.fullPath,
      signal,
      config.SCAN_WALK_CONCURRENCY,
      undefined,
      undefined,
      (info) => {
        folderDirsCount = info.dirsScanned;
        folderFilesCount = info.filesFound;
        const nowMs = Date.now();
        if (nowMs - lastDiscoveryEmitAt >= SCAN_PROGRESS_THROTTLE_MS) {
          lastDiscoveryEmitAt = nowMs;
          updateProgress({
            libraryId: library.id,
            libraryName: library.name,
            phase: 'discovering',
            discoveredDirs: discoveredDirsBase + info.dirsScanned,
            discoveredFiles: discoveredFilesBase + info.filesFound,
            currentDir: info.currentDir,
          });
        }
      }
    );
    discoveredDirsBase += folderDirsCount;
    discoveredFilesBase += Math.max(folderFilesCount, audioFiles.length);
    if (skippedInaccessibleDirs.length > 0) {
      skippedInaccessibleDirsByFolder.set(folder.id, skippedInaccessibleDirs);
    }
    if (signal.aborted) {
      return { ok: false, status: 'cancelled', folderPaths };
    }

    for (const [relDir, mtimeMs] of dirMtimeByRelPath) {
      dirMtimeByPathKey.set(pathKey(folder.id, relDir), mtimeMs);
    }

    let folderEpubCount = 0;
    for (const list of epubsByDir.values()) {
      folderEpubCount += list.length;
    }
    totalDiscoveredEpubs += folderEpubCount;

    // 2a. Per-folder empty-mount guardrail
    if (audioFiles.length === 0 && folderEpubCount === 0 && activeInFolder.length > 0 && !force) {
      return {
        ok: false,
        status: 'aborted',
        error:
          `Library directory "${folder.fullPath}" appears empty while ${activeInFolder.length} active book(s) exist in database. ` +
          'Aborting to prevent accidental data loss (pass force=true to override).',
        folderPaths,
      };
    }

    allAudioFiles.push(...audioFiles);
    bookGroups.push(
      ...groupFilesIntoBooks(
        audioFiles,
        folder.id,
        folder.fullPath,
        imagesByDir,
        metadataDirs,
        sidecarPathByLower,
        cueFilesByDir,
        epubsByDir
      )
    );
  }

  if (signal.aborted) {
    return { ok: false, status: 'cancelled', folderPaths };
  }

  // 2b. Whole-library empty-mount guardrail
  if (
    allAudioFiles.length === 0 &&
    totalDiscoveredEpubs === 0 &&
    activeExistingBooks.length > 0 &&
    !force
  ) {
    return {
      ok: false,
      status: 'aborted',
      error:
        `Library "${library.name}" appears empty while ${activeExistingBooks.length} active book(s) exist in database. ` +
        'Aborting to prevent accidental data loss (pass force=true to override).',
      folderPaths,
    };
  }

  return {
    ok: true,
    folderPaths,
    allAudioFiles,
    bookGroups,
    dirMtimeByPathKey,
    skippedInaccessibleDirsByFolder,
    discoveredDirs: discoveredDirsBase,
  };
}
