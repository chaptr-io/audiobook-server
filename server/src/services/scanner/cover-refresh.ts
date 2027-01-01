import { renameSync, rmSync, statSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { extractCoverPaletteJsonFromFile } from '../../lib/cover-palette';
import { invalidateCoverThumbnail } from '../../lib/cover-thumbs';
import { createAbortError, extractAndResizeCover } from '../../lib/ffprobe';
import { inspectImageFile } from '../../lib/image-info';
import { resolveCoverPath } from '../../lib/path-safety';
import { toCoverHashToken } from '../../lib/serializers';
import { syncCachedCoverMtime, writeSidecarCoverFromBytesOrCacheAsync } from '../../lib/sidecar';
import { findExternalCover } from './metadata-resolver';
import type { BookGroup } from './walk-and-group';

export interface BookCoverState {
  coverPath: string | null;
  coverMime: string | null;
  coverHash: string | null;
  coverPaletteJson: string | null;
}

export interface RefreshBookCoverParams {
  coversDir: string;
  bookId: string;
  group: BookGroup;
  existingCover: BookCoverState;
  embeddedCoverTrackAbsPath: string | null;
  /** Optional fallback EPUB file path when no external or audio embedded cover exists. */
  embeddedCoverEpubAbsPath?: string | null;
  anyProbed: boolean;
  mergedIntoFolderBook?: boolean;
  forceCheck?: boolean;
  getPreExtractedBytes?: (coverSource: string) => Promise<Uint8Array | null>;
  runExtract?: (fn: () => Promise<boolean>) => Promise<boolean>;
  signal?: AbortSignal;
  abortMessage?: string;
  writeSidecarCover?: boolean;
  onSidecarWritten?: (writtenSidecarPath: string) => void;
}

export interface RefreshBookCoverResult extends BookCoverState {
  coverRefreshed: boolean;
  hasExternalCover: boolean;
}

export async function refreshBookCover(
  params: RefreshBookCoverParams
): Promise<RefreshBookCoverResult> {
  let { coverPath, coverMime, coverHash, coverPaletteJson } = params.existingCover;
  let coverRefreshed = false;

  const { group, coversDir, bookId, signal } = params;
  const allowSidecarCover = params.writeSidecarCover ?? true;
  const cachedCoverAbsPath = resolveCoverPath(coversDir, coverPath);
  const cachedCoverFile = cachedCoverAbsPath ? Bun.file(cachedCoverAbsPath) : null;
  const coverFileOnDisk = cachedCoverFile ? await cachedCoverFile.exists() : false;

  const externalCover = findExternalCover(group, group.imagesByDir);
  let externalCoverIsNewer = false;
  let externalCoverMtimeMs: number | undefined;
  if (externalCover) {
    if (!coverFileOnDisk || !cachedCoverAbsPath) {
      externalCoverIsNewer = true;
    } else {
      try {
        externalCoverMtimeMs = (await stat(externalCover)).mtimeMs;
        const cachedMtime = statSync(cachedCoverAbsPath).mtimeMs;
        if (externalCoverMtimeMs > cachedMtime) {
          externalCoverIsNewer = true;
        }
      } catch {
        // ignore stat error
      }
    }
  }

  // When an external cover already exists, is cached, and is not newer than the cached
  // cover, an audio file probe cannot change the effective cover (external takes precedence).
  const shouldRefreshCover =
    !coverFileOnDisk ||
    Boolean(params.mergedIntoFolderBook) ||
    externalCoverIsNewer ||
    (!externalCover && params.anyProbed) ||
    Boolean(params.forceCheck);

  const syncExternalMtime = async (destPath: string, sourcePath: string): Promise<void> => {
    if (externalCoverMtimeMs === undefined) {
      externalCoverMtimeMs = (await stat(sourcePath).catch(() => null))?.mtimeMs;
    }
    syncCachedCoverMtime(destPath, sourcePath, externalCoverMtimeMs);
  };

  if (shouldRefreshCover) {
    const coverSource =
      externalCover ?? params.embeddedCoverTrackAbsPath ?? params.embeddedCoverEpubAbsPath ?? null;

    if (coverSource) {
      if (signal?.aborted) {
        throw createAbortError(params.abortMessage ?? 'Library scan cancelled');
      }

      const coverFilename = `${bookId}.jpg`;
      const destPath = join(coversDir, coverFilename);
      const canStageAndCompare =
        coverFileOnDisk && cachedCoverAbsPath !== null && cachedCoverAbsPath === destPath;
      const existingHash = canStageAndCompare
        ? (coverHash ?? toCoverHashToken(inspectImageFile(destPath)?.sha256))
        : null;
      const extractTargetPath = canStageAndCompare
        ? join(
            coversDir,
            `.${bookId}.cover-check.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.jpg`
          )
        : destPath;

      const preExtractedBytes = params.getPreExtractedBytes
        ? await params.getPreExtractedBytes(coverSource)
        : null;
      const runExtract = params.runExtract ?? ((fn) => fn());

      let ok = false;
      try {
        ok = await runExtract(() =>
          extractAndResizeCover(coverSource, extractTargetPath, signal, preExtractedBytes)
        );
      } catch (err) {
        if (canStageAndCompare) {
          rmSync(extractTargetPath, { force: true });
        }
        throw err;
      }

      if (!ok) {
        if (canStageAndCompare) {
          rmSync(extractTargetPath, { force: true });
        }
      } else {
        const extractedMeta = inspectImageFile(extractTargetPath);
        const extractedMime = extractedMeta?.mimeType ?? 'image/jpeg';
        const extractedHash = toCoverHashToken(extractedMeta?.sha256);
        const coverUnchanged =
          canStageAndCompare &&
          existingHash !== null &&
          extractedHash !== null &&
          extractedHash === existingHash;

        if (coverUnchanged) {
          rmSync(extractTargetPath, { force: true });
          if (externalCover && coverSource === externalCover) {
            await syncExternalMtime(destPath, externalCover);
          } else if (!externalCover && allowSidecarCover) {
            const writtenSidecar = await writeSidecarCoverFromBytesOrCacheAsync({
              audiobooksDir: group.folderFullPath,
              bookRelativePath: group.bookRelPath,
              rawBytes: preExtractedBytes,
              cachedCoverPath: destPath,
            });
            if (writtenSidecar) {
              params.onSidecarWritten?.(writtenSidecar);
            }
          }
          coverPath = coverFilename;
          coverMime = coverMime ?? extractedMime;
          coverHash = existingHash;
          coverPaletteJson = coverPaletteJson ?? (await extractCoverPaletteJsonFromFile(destPath));
        } else {
          if (canStageAndCompare) {
            renameSync(extractTargetPath, destPath);
          }
          if (externalCover && coverSource === externalCover) {
            await syncExternalMtime(destPath, externalCover);
          } else if (allowSidecarCover) {
            const writtenSidecar = await writeSidecarCoverFromBytesOrCacheAsync({
              audiobooksDir: group.folderFullPath,
              bookRelativePath: group.bookRelPath,
              rawBytes: preExtractedBytes,
              cachedCoverPath: destPath,
            });
            if (writtenSidecar) {
              params.onSidecarWritten?.(writtenSidecar);
            }
          }
          invalidateCoverThumbnail(coversDir, bookId);
          coverPath = coverFilename;
          coverMime = extractedMime;
          coverHash = extractedHash;
          coverPaletteJson = await extractCoverPaletteJsonFromFile(destPath);
          coverRefreshed = true;
        }
      }
    }
  } else if (!externalCover && allowSidecarCover && coverFileOnDisk && cachedCoverAbsPath) {
    const writtenSidecar = await writeSidecarCoverFromBytesOrCacheAsync({
      audiobooksDir: group.folderFullPath,
      bookRelativePath: group.bookRelPath,
      cachedCoverPath: cachedCoverAbsPath,
    });
    if (writtenSidecar) {
      params.onSidecarWritten?.(writtenSidecar);
    }
  }

  return {
    coverPath,
    coverMime,
    coverHash,
    coverPaletteJson,
    coverRefreshed,
    hasExternalCover: Boolean(externalCover),
  };
}
