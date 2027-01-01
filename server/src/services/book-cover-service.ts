import { randomUUID } from 'node:crypto';
import { renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import type { AppConfig } from '../config';
import type { AppDatabase } from '../db';
import { type Book, books } from '../db/schema';
import { getBookHistoryEnabled, getWriteSidecarCover } from '../lib/app-settings';
import { archiveBookCover } from '../lib/cover-history';
import {
  type CoverAmbientPalette,
  extractCoverPaletteFromFile,
  serializeCoverPalette,
} from '../lib/cover-palette';
import { getOrCreateCoverThumbnail, invalidateCoverThumbnail } from '../lib/cover-thumbs';
import { extractAndResizeCover } from '../lib/ffprobe';
import { inspectImageFile } from '../lib/image-info';
import { buildBookCoverUrl, toCoverHashToken } from '../lib/serializers';
import { syncCachedCoverMtime, writeSidecarCoverAsync } from '../lib/sidecar';
import { type BookHistoryAction, type BookHistorySource, recordBookDiff } from './book-history';
import type { EventBus } from './events';
import { getBookRootDir } from './libraries';

export interface BookCoverServiceDeps {
  db: AppDatabase;
  config: AppConfig;
  events: Pick<EventBus, 'emitLibraryUpdated'>;
}

export interface BookCoverHistoryOption {
  action: BookHistoryAction;
  source: BookHistorySource;
  summaryWithSidecar: string;
  summaryWithoutSidecar: string;
  actor: { userId: string; username: string };
  recordIfEmpty?: boolean;
}

export interface ActivateBookCoverResult {
  coverFilename: string;
  coverHash: string | null;
  coverUrl: string;
  coverPalette: CoverAmbientPalette | null;
  sidecarWritten: boolean;
  updatedAt: string;
}

async function activateBookCoverCore(params: {
  deps: BookCoverServiceDeps;
  book: Pick<Book, 'id' | 'libraryId' | 'folderId' | 'relativePath' | 'coverPath' | 'coverHash'>;
  inputPath: string;
  sidecarBytes?: { bytes: Uint8Array; ext: '.jpg' | '.png' | '.webp' } | null;
  writeSidecar?: boolean;
  syncMtimeFromPath?: string;
  warmThumbnail?: boolean;
  emitEvent?: boolean;
  recordHistory?: {
    beforeBook: Book;
    options: BookCoverHistoryOption;
  };
}): Promise<ActivateBookCoverResult | null> {
  const { deps, book, inputPath } = params;
  const runToken = randomUUID();
  const coverFilename = `${book.id}.jpg`;
  const cachedDestPath = join(deps.config.coversDir, coverFilename);
  const stagedDestPath = join(deps.config.coversDir, `${book.id}.cover-tmp-${runToken}.jpg`);

  try {
    const historyEnabled = getBookHistoryEnabled(deps.db);
    if (historyEnabled) {
      archiveBookCover(deps.config.coversDir, book.id, book.coverPath, book.coverHash);
    }

    const ok = await extractAndResizeCover(inputPath, stagedDestPath);
    if (!ok) {
      return null;
    }

    const cachedMeta = inspectImageFile(stagedDestPath);
    const coverHash = toCoverHashToken(cachedMeta?.sha256);
    const coverPalette = await extractCoverPaletteFromFile(stagedDestPath);
    const coverPaletteJson = coverPalette ? serializeCoverPalette(coverPalette) : null;
    const updatedAt = new Date().toISOString();

    deps.db
      .update(books)
      .set({
        coverPath: coverFilename,
        coverMime: cachedMeta?.mimeType ?? 'image/jpeg',
        coverHash,
        coverPaletteJson,
        coverUpdatedAt: updatedAt,
        updatedAt,
      })
      .where(eq(books.id, book.id))
      .run();

    renameSync(stagedDestPath, cachedDestPath);

    if (params.syncMtimeFromPath) {
      syncCachedCoverMtime(cachedDestPath, params.syncMtimeFromPath);
    }

    let sidecarWritten = false;
    if (params.writeSidecar && params.sidecarBytes && getWriteSidecarCover(deps.db)) {
      const bookRootDir = getBookRootDir(deps.db, deps.config, book);
      sidecarWritten =
        (await writeSidecarCoverAsync(
          bookRootDir,
          book.relativePath,
          params.sidecarBytes.ext,
          params.sidecarBytes.bytes,
          cachedDestPath
        )) !== null;
    }

    if (historyEnabled) {
      archiveBookCover(deps.config.coversDir, book.id, coverFilename, coverHash);
    }

    invalidateCoverThumbnail(deps.config.coversDir, book.id);
    if (params.warmThumbnail) {
      void getOrCreateCoverThumbnail(deps.config.coversDir, book.id, cachedDestPath).catch(
        () => {}
      );
    }

    if (params.recordHistory) {
      const updatedCoverBook = deps.db.select().from(books).where(eq(books.id, book.id)).get();
      if (updatedCoverBook) {
        const h = params.recordHistory.options;
        recordBookDiff(deps.db, {
          before: params.recordHistory.beforeBook,
          after: updatedCoverBook,
          action: h.action,
          source: h.source,
          summary: sidecarWritten ? h.summaryWithSidecar : h.summaryWithoutSidecar,
          actor: h.actor,
          recordIfEmpty: h.recordIfEmpty ?? true,
        });
      }
    }

    if (params.emitEvent) {
      deps.events.emitLibraryUpdated('cover_updated', book.id);
    }

    return {
      coverFilename,
      coverHash,
      coverUrl: buildBookCoverUrl(book.id, coverFilename, coverHash, updatedAt)!,
      coverPalette,
      sidecarWritten,
      updatedAt,
    };
  } finally {
    rmSync(stagedDestPath, { force: true });
  }
}

export async function activateBookCoverFromBytes(params: {
  deps: BookCoverServiceDeps;
  book: Pick<Book, 'id' | 'libraryId' | 'folderId' | 'relativePath' | 'coverPath' | 'coverHash'>;
  imageBytes: Uint8Array;
  ext: '.jpg' | '.png' | '.webp';
  tempPrefix: string;
  writeSidecar?: boolean;
  warmThumbnail?: boolean;
  emitEvent?: boolean;
  recordHistory?: {
    beforeBook: Book;
    options: BookCoverHistoryOption;
  };
}): Promise<ActivateBookCoverResult | null> {
  const tempPath = join(
    tmpdir(),
    `${params.tempPrefix}-${params.book.id}-${randomUUID()}${params.ext}`
  );
  try {
    writeFileSync(tempPath, params.imageBytes);
    return await activateBookCoverCore({
      deps: params.deps,
      book: params.book,
      inputPath: tempPath,
      sidecarBytes: { bytes: params.imageBytes, ext: params.ext },
      writeSidecar: params.writeSidecar ?? true,
      warmThumbnail: params.warmThumbnail ?? false,
      emitEvent: params.emitEvent ?? false,
      recordHistory: params.recordHistory,
    });
  } finally {
    rmSync(tempPath, { force: true });
  }
}

export async function activateBookCoverFromFile(params: {
  deps: BookCoverServiceDeps;
  book: Pick<Book, 'id' | 'libraryId' | 'folderId' | 'relativePath' | 'coverPath' | 'coverHash'>;
  sourceFilePath: string;
  syncMtimeFromPath?: string;
  warmThumbnail?: boolean;
  emitEvent?: boolean;
}): Promise<ActivateBookCoverResult | null> {
  return activateBookCoverCore({
    deps: params.deps,
    book: params.book,
    inputPath: params.sourceFilePath,
    sidecarBytes: null,
    writeSidecar: false,
    syncMtimeFromPath: params.syncMtimeFromPath,
    warmThumbnail: params.warmThumbnail ?? false,
    emitEvent: params.emitEvent ?? false,
  });
}
