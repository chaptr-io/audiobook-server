import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import type { AppDatabase } from '../../db';
import { books, bookVersions, chapters, libraryFolders, tracks } from '../../db/schema';
import { createConcurrencyLimiter } from '../../lib/concurrency';
import { generateId } from '../../lib/crypto';
import { probeAudioFile } from '../../lib/ffprobe';
import { MEDIA_PRIORITY_INTERACTIVE } from '../../lib/media-concurrency';
import { resolveRealPathInsideRoot } from '../../lib/path-safety';
import { ensurePrimaryVersionForBook, resolveBookVersion } from '../book-versions';
import {
  buildAudioCodecArgs,
  canStreamCopyToM4b,
  canStreamCopyToOpusM4b,
  runFfmpeg,
} from './ffmpeg';
import type {
  ConvertBitratePreset,
  ConvertPreviewResult,
  ConvertSourceInfo,
  ConvertTargetFormat,
} from './types';

export function resolveBookContext(db: AppDatabase, bookId: string, sourceVersionId?: string) {
  const book = db.select().from(books).where(eq(books.id, bookId)).get();
  if (!book) {
    throw new Error(`Book not found: ${bookId}`);
  }
  if (book.trashedAt !== null) {
    throw new Error(`Cannot convert a book in the Recycle Bin: ${book.title}`);
  }
  if (book.missingAt !== null) {
    throw new Error(`Cannot convert a missing book: ${book.title}`);
  }
  const folder = book.folderId
    ? db.select().from(libraryFolders).where(eq(libraryFolders.id, book.folderId)).get()
    : null;
  if (!folder) {
    throw new Error(`Library folder not found for book: ${book.title}`);
  }

  ensurePrimaryVersionForBook(db, bookId);
  const sourceVersion = resolveBookVersion(db, bookId, { requestedVersionId: sourceVersionId });
  if (!sourceVersion) {
    throw new Error(`Book has no audio versions: ${book.title}`);
  }
  if (sourceVersionId && sourceVersion.id !== sourceVersionId) {
    throw new Error(`Source version not found or is in Recycle Bin: ${sourceVersionId}`);
  }

  const bookTracks = db
    .select()
    .from(tracks)
    .where(
      and(
        eq(tracks.bookId, bookId),
        eq(tracks.versionId, sourceVersion.id),
        isNull(tracks.missingAt)
      )
    )
    .orderBy(asc(tracks.trackIndex))
    .all();
  if (bookTracks.length === 0) {
    throw new Error(`Book version has no audio tracks: ${book.title}`);
  }

  const trackOrderById = new Map(bookTracks.map((t, idx) => [t.id, idx]));
  const trackIds = bookTracks.map((t) => t.id);
  const bookChapters = db
    .select()
    .from(chapters)
    .where(inArray(chapters.trackId, trackIds))
    .orderBy(asc(chapters.chapterIndex))
    .all()
    .sort((a, b) => {
      const trackDiff =
        (trackOrderById.get(a.trackId) ?? Number.MAX_SAFE_INTEGER) -
        (trackOrderById.get(b.trackId) ?? Number.MAX_SAFE_INTEGER);
      return trackDiff !== 0 ? trackDiff : a.chapterIndex - b.chapterIndex;
    });

  const resolvedTracks = bookTracks.map((t) => {
    const absPath = resolveRealPathInsideRoot(folder.fullPath, t.relativePath, { strict: true });
    if (!absPath || !existsSync(absPath)) {
      throw new Error(`Track file missing on disk: ${t.relativePath}`);
    }
    return { ...t, absPath };
  });

  return { book, folder, sourceVersion, tracks: resolvedTracks, chapters: bookChapters };
}

/**
 * Returns technical audio metadata about a book's original file(s) (codec, bitrate,
 * channels/layout, sample rate, file count, and total size) for display in the Convert modal.
 */
export async function getConvertSourceInfo(
  db: AppDatabase,
  bookId: string,
  signal?: AbortSignal,
  sourceVersionId?: string
): Promise<ConvertSourceInfo> {
  const { tracks: bookTracks, book } = resolveBookContext(db, bookId, sourceVersionId);
  const fileCount = bookTracks.length;
  const totalBytes = bookTracks.reduce((sum, t) => sum + (t.sizeBytes || 0), 0);
  const totalDurationSec =
    book.durationSec > 0
      ? book.durationSec
      : bookTracks.reduce((sum, t) => sum + (t.durationSec || 0), 0);

  const extSet = new Set<string>();
  const codecSet = new Set<string>();
  const bitratesKbps: number[] = [];

  for (const t of bookTracks) {
    const ext = extname(t.filename || t.relativePath).toLowerCase();
    if (ext) extSet.add(ext);
    if (t.codec) codecSet.add(t.codec.toLowerCase());
    if (typeof t.bitrate === 'number' && t.bitrate > 0) {
      bitratesKbps.push(Math.round(t.bitrate > 1000 ? t.bitrate / 1000 : t.bitrate));
    }
  }

  let channels: number | null = null;
  let channelLayout: string | null = null;
  let sampleRate: number | null = null;
  let probedBitrateKbps: number | null = null;

  const primaryTrack = bookTracks[0];
  if (primaryTrack) {
    try {
      const probed = await probeAudioFile(primaryTrack.absPath, signal);
      if (probed.codec) codecSet.add(probed.codec.toLowerCase());
      if (typeof probed.channels === 'number' && probed.channels > 0) {
        channels = probed.channels;
      }
      if (probed.channelLayout) {
        channelLayout = probed.channelLayout;
      }
      if (typeof probed.sampleRate === 'number' && probed.sampleRate > 0) {
        sampleRate = probed.sampleRate;
      }
      if (typeof probed.bitrate === 'number' && probed.bitrate > 0) {
        probedBitrateKbps = Math.round(
          probed.bitrate > 1000 ? probed.bitrate / 1000 : probed.bitrate
        );
        if (bitratesKbps.length === 0) {
          bitratesKbps.push(probedBitrateKbps);
        }
      }
    } catch {
      // Fall back to DB-only metadata if probing fails
    }
  }

  const minBitrateKbps = bitratesKbps.length > 0 ? Math.min(...bitratesKbps) : null;
  const maxBitrateKbps = bitratesKbps.length > 0 ? Math.max(...bitratesKbps) : null;
  const effectiveBitrateKbps =
    totalDurationSec > 0 && totalBytes > 0
      ? Math.round((totalBytes * 8) / totalDurationSec / 1000)
      : (probedBitrateKbps ?? minBitrateKbps);

  return {
    fileCount,
    totalBytes,
    totalDurationSec,
    extensions: [...extSet],
    codecs: [...codecSet],
    effectiveBitrateKbps,
    minBitrateKbps,
    maxBitrateKbps,
    channels,
    channelLayout,
    sampleRate,
  };
}

/**
 * Fast DB-only batch summary of convert source info for multiple books (no ffprobe).
 * Uses each book's primary non-trashed version when available.
 */
export function getBatchConvertSourceInfo(
  db: AppDatabase,
  bookIds: string[]
): Record<string, ConvertSourceInfo> {
  const uniqueIds = Array.from(
    new Set(bookIds.filter((id) => typeof id === 'string' && id.length > 0))
  );
  if (uniqueIds.length === 0) return {};

  const bookRows = db
    .select({ id: books.id, durationSec: books.durationSec })
    .from(books)
    .where(inArray(books.id, uniqueIds))
    .all();
  if (bookRows.length === 0) return {};

  const foundIds = bookRows.map((b) => b.id);
  const versionRows = db
    .select({
      id: bookVersions.id,
      bookId: bookVersions.bookId,
      isPrimary: bookVersions.isPrimary,
    })
    .from(bookVersions)
    .where(and(inArray(bookVersions.bookId, foundIds), isNull(bookVersions.trashedAt)))
    .all();

  const primaryVersionByBook = new Map<string, string>();
  for (const v of versionRows) {
    if (v.isPrimary || !primaryVersionByBook.has(v.bookId)) {
      primaryVersionByBook.set(v.bookId, v.id);
    }
  }

  const trackRows = db
    .select({
      bookId: tracks.bookId,
      versionId: tracks.versionId,
      filename: tracks.filename,
      relativePath: tracks.relativePath,
      sizeBytes: tracks.sizeBytes,
      durationSec: tracks.durationSec,
      codec: tracks.codec,
      bitrate: tracks.bitrate,
    })
    .from(tracks)
    .where(and(inArray(tracks.bookId, foundIds), isNull(tracks.missingAt)))
    .all();

  const tracksByBook = new Map<string, typeof trackRows>();
  for (const t of trackRows) {
    const primaryVersionId = primaryVersionByBook.get(t.bookId);
    if (primaryVersionId && t.versionId !== null && t.versionId !== primaryVersionId) continue;
    const list = tracksByBook.get(t.bookId);
    if (list) list.push(t);
    else tracksByBook.set(t.bookId, [t]);
  }

  const result: Record<string, ConvertSourceInfo> = {};
  for (const book of bookRows) {
    const bookTracks = tracksByBook.get(book.id) ?? [];
    const fileCount = bookTracks.length;
    const totalBytes = bookTracks.reduce((sum, t) => sum + (t.sizeBytes || 0), 0);
    const totalDurationSec =
      book.durationSec > 0
        ? book.durationSec
        : bookTracks.reduce((sum, t) => sum + (t.durationSec || 0), 0);

    const extSet = new Set<string>();
    const codecSet = new Set<string>();
    const bitratesKbps: number[] = [];

    for (const t of bookTracks) {
      const ext = extname(t.filename || t.relativePath).toLowerCase();
      if (ext) extSet.add(ext);
      if (t.codec) codecSet.add(t.codec.toLowerCase());
      if (typeof t.bitrate === 'number' && t.bitrate > 0) {
        bitratesKbps.push(Math.round(t.bitrate > 1000 ? t.bitrate / 1000 : t.bitrate));
      }
    }

    const minBitrateKbps = bitratesKbps.length > 0 ? Math.min(...bitratesKbps) : null;
    const maxBitrateKbps = bitratesKbps.length > 0 ? Math.max(...bitratesKbps) : null;
    const effectiveBitrateKbps =
      totalDurationSec > 0 && totalBytes > 0
        ? Math.round((totalBytes * 8) / totalDurationSec / 1000)
        : minBitrateKbps;

    result[book.id] = {
      fileCount,
      totalBytes,
      totalDurationSec,
      extensions: [...extSet],
      codecs: [...codecSet],
      effectiveBitrateKbps,
      minBitrateKbps,
      maxBitrateKbps,
      channels: null,
      channelLayout: null,
      sampleRate: null,
    };
  }

  return result;
}

/**
 * Encodes a 30-second preview clip from the book using the requested format/bitrate
 * so the user can A/B compare Original vs. Converted quality before running a full job.
 */
const previewFfmpegLimiter = createConcurrencyLimiter(2);

export async function generateConvertPreview(
  db: AppDatabase,
  bookId: string,
  opts: {
    format: ConvertTargetFormat;
    bitrate: ConvertBitratePreset;
    mono?: boolean;
    sourceVersionId?: string;
    signal?: AbortSignal;
  }
): Promise<ConvertPreviewResult> {
  const { tracks: bookTracks, book } = resolveBookContext(db, bookId, opts.sourceVersionId);
  const totalDurationSec =
    book.durationSec > 0
      ? book.durationSec
      : bookTracks.reduce((sum, t) => sum + (t.durationSec || 0), 0);
  const originalTotalBytes = bookTracks.reduce((sum, t) => sum + (t.sizeBytes || 0), 0);

  // Pick a representative 30s window (~2 min in to skip intro silence, or 1/3 in for short books)
  const desiredStart = totalDurationSec > 150 ? 120 : Math.floor(Math.max(0, totalDurationSec / 3));
  let cumulative = 0;
  let targetTrack = bookTracks[0]!;
  let localOffsetSec = 0;
  for (const t of bookTracks) {
    const dur = Math.max(0, t.durationSec || 0);
    if (desiredStart < cumulative + dur || t === bookTracks[bookTracks.length - 1]) {
      targetTrack = t;
      localOffsetSec = Math.max(0, Math.min(desiredStart - cumulative, Math.max(0, dur - 5)));
      break;
    }
    cumulative += dur;
  }

  const startOffsetSec = Math.round(cumulative + localOffsetSec);
  const availableDur = Math.max(1, (targetTrack.durationSec || 30) - localOffsetSec);
  const previewDurationSec = Math.min(30, availableDur);

  const workDir = join(tmpdir(), `audiobook-preview-${generateId()}`);
  mkdirSync(workDir, { recursive: true });
  const outExt = '.m4b';
  const outPath = join(workDir, `preview${outExt}`);

  try {
    const allowCopy =
      opts.format === 'm4b'
        ? canStreamCopyToM4b([targetTrack])
        : !opts.mono && canStreamCopyToOpusM4b([targetTrack]);
    const codecArgs = buildAudioCodecArgs({
      format: opts.format,
      bitrate: opts.bitrate,
      mono: opts.mono,
      allowStreamCopy: allowCopy,
    });

    const args = [
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-ss',
      String(localOffsetSec),
      '-t',
      String(previewDurationSec),
      '-i',
      targetTrack.absPath,
      '-vn',
      '-map',
      '0:a:0',
      ...codecArgs,
      outPath,
    ];

    await previewFfmpegLimiter.run(
      () =>
        runFfmpeg(args, {
          signal: opts.signal,
          priority: MEDIA_PRIORITY_INTERACTIVE,
        }),
      opts.signal
    );
    const audioBuffer = Buffer.from(await Bun.file(outPath).arrayBuffer());
    const previewBytes = audioBuffer.byteLength;
    const isStreamCopy = opts.bitrate === 'auto' && allowCopy;
    const estimatedTotalBytes = isStreamCopy
      ? originalTotalBytes
      : previewDurationSec > 0 && totalDurationSec > 0
        ? Math.round((previewBytes / previewDurationSec) * totalDurationSec)
        : previewBytes;

    return {
      audioBuffer,
      mimeType: 'audio/mp4',
      format: opts.format,
      bitrate: opts.bitrate,
      mono: Boolean(opts.mono && opts.format === 'opus'),
      startOffsetSec,
      trackId: targetTrack.id,
      trackOffsetSec: Math.round(localOffsetSec),
      previewDurationSec,
      previewBytes,
      originalTotalBytes,
      estimatedTotalBytes,
      estimatedSavingsBytes: Math.max(0, originalTotalBytes - estimatedTotalBytes),
    };
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}
