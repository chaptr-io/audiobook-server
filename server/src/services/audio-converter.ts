import { spawn } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join, posix, relative, resolve, sep } from 'node:path';
import { and, asc, eq } from 'drizzle-orm';
import type { AppDatabase } from '../db';
import { books, chapters, libraryFolders, progress, tracks } from '../db/schema';
import { getMimeTypeForExt } from '../lib/audio-formats';
import { computeFileFingerprint, generateId } from '../lib/crypto';
import { createAbortError, probeAudioFile } from '../lib/ffprobe';
import { copyFileWithProgress } from '../lib/file-transfer';
import { isInsideRoot, resolvePathInsideRoot } from '../lib/path-safety';
import { type BookHistoryActor, recordBookHistory } from './book-history';
import { RECYCLE_BIN_DIR_NAME } from './recycle-bin';

export type ConvertTargetFormat = 'm4b' | 'opus';
export type M4bBitratePreset = 'auto' | '64k' | '96k' | '128k';
export type OpusBitratePreset = '32k' | '48k' | '64k';
export type ConvertBitratePreset = M4bBitratePreset | OpusBitratePreset;

export interface ConvertBookProgress {
  stage: 'preparing' | 'converting' | 'copying' | 'finalizing';
  fraction: number; // 0..1
  currentFile?: string | null;
  transferredBytes?: number;
  totalBytes?: number;
  transferBytesPerSec?: number | null;
}

export interface ConvertBookOptions {
  format: ConvertTargetFormat;
  bitrate: ConvertBitratePreset;
  mono?: boolean;
  actor?: BookHistoryActor;
  signal?: AbortSignal;
  onProgress?: (progress: ConvertBookProgress) => void;
}

export interface ConvertBookResult {
  bookId: string;
  title: string;
  format: ConvertTargetFormat;
  bitrate: ConvertBitratePreset;
  mono: boolean;
  originalBytes: number;
  convertedBytes: number;
  savedBytes: number;
  originalTrackCount: number;
  outputRelativePath: string;
  recycleBinPath: string | null;
}

export interface ConvertSourceInfo {
  fileCount: number;
  totalBytes: number;
  totalDurationSec: number;
  extensions: string[];
  codecs: string[];
  effectiveBitrateKbps: number | null;
  minBitrateKbps: number | null;
  maxBitrateKbps: number | null;
  channels: number | null;
  channelLayout: string | null;
  sampleRate: number | null;
}

export interface ConvertPreviewResult {
  audioBuffer: Buffer;
  mimeType: string;
  format: ConvertTargetFormat;
  bitrate: ConvertBitratePreset;
  mono: boolean;
  startOffsetSec: number;
  trackId: string;
  trackOffsetSec: number;
  previewDurationSec: number;
  previewBytes: number;
  originalTotalBytes: number;
  estimatedTotalBytes: number;
  estimatedSavingsBytes: number;
}

export interface ChapterInput {
  title: string;
  startSec: number;
  endSec: number;
}

function escapeFfmetadataValue(value: string): string {
  return value.replace(/([=;#\\\n])/g, '\\$1');
}

/**
 * Generates an FFmpeg `;FFMETADATA1` document containing book metadata and chapters.
 */
export function buildFfmetadata(
  meta: { title?: string | null; author?: string | null; album?: string | null },
  chapterList: ChapterInput[]
): string {
  const lines: string[] = [';FFMETADATA1'];
  if (meta.title) lines.push(`title=${escapeFfmetadataValue(meta.title)}`);
  if (meta.author) lines.push(`artist=${escapeFfmetadataValue(meta.author)}`);
  if (meta.album) lines.push(`album=${escapeFfmetadataValue(meta.album)}`);

  for (const ch of chapterList) {
    const startMs = Math.max(0, Math.round(ch.startSec * 1000));
    const endMs = Math.max(startMs + 1, Math.round(ch.endSec * 1000));
    lines.push('');
    lines.push('[CHAPTER]');
    lines.push('TIMEBASE=1/1000');
    lines.push(`START=${startMs}`);
    lines.push(`END=${endMs}`);
    lines.push(`title=${escapeFfmetadataValue(ch.title || 'Chapter')}`);
  }
  lines.push('');
  return lines.join('\n');
}

/**
 * Generates an FFmpeg concat demuxer file list.
 */
export function buildConcatList(absPaths: string[]): string {
  return `${absPaths.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join('\n')}\n`;
}

/**
 * Parses a single line from FFmpeg `-progress pipe:1` output and returns a 0..1 fraction
 * when an `out_time_us` or `out_time_ms` line is encountered.
 */
export function parseFfmpegProgressLine(line: string, totalDurationSec: number): number | null {
  if (totalDurationSec <= 0) return null;
  const trimmed = line.trim();
  if (trimmed.startsWith('out_time_us=')) {
    const us = Number(trimmed.slice('out_time_us='.length));
    if (Number.isFinite(us) && us >= 0) {
      return Math.min(0.99, us / 1_000_000 / totalDurationSec);
    }
  } else if (trimmed.startsWith('out_time_ms=')) {
    const us = Number(trimmed.slice('out_time_ms='.length));
    if (Number.isFinite(us) && us >= 0) {
      return Math.min(0.99, us / 1_000_000 / totalDurationSec);
    }
  }
  return null;
}

export function canStreamCopyToM4b(
  sourceTracks: Array<{ codec?: string | null; filename: string }>
): boolean {
  if (sourceTracks.length === 0) return false;
  return sourceTracks.every((t) => {
    const codec = (t.codec ?? '').toLowerCase();
    const ext = extname(t.filename).toLowerCase();
    return codec === 'aac' || (codec === '' && (ext === '.m4b' || ext === '.m4a'));
  });
}

export function buildAudioCodecArgs(opts: {
  format: ConvertTargetFormat;
  bitrate: ConvertBitratePreset;
  mono?: boolean;
  allowStreamCopy?: boolean;
}): string[] {
  if (opts.format === 'm4b') {
    if (opts.bitrate === 'auto' && opts.allowStreamCopy) {
      return ['-c:a', 'copy', '-movflags', '+faststart', '-f', 'mp4'];
    }
    const targetBitrate = opts.bitrate === 'auto' ? '64k' : opts.bitrate;
    return ['-c:a', 'aac', '-b:a', targetBitrate, '-movflags', '+faststart', '-f', 'mp4'];
  }

  // .opus
  const targetBitrate = opts.bitrate === 'auto' ? '48k' : opts.bitrate;
  const args = ['-c:a', 'libopus', '-b:a', targetBitrate, '-vbr', 'on', '-application', 'audio'];
  if (opts.mono) {
    args.push('-ac', '1');
  }
  args.push('-f', 'ogg');
  return args;
}

function sanitizeOutputStem(name: string): string {
  const cleaned = name
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || 'audiobook';
}

function toPosixRelative(rootDir: string, absPath: string): string {
  const rel = relative(rootDir, absPath);
  return sep === '/' ? rel : rel.split(sep).join(posix.sep);
}

function moveFileSafe(src: string, dest: string): void {
  mkdirSync(dirname(dest), { recursive: true });
  try {
    renameSync(src, dest);
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'EXDEV' || code === 'EACCES' || code === 'EBUSY') {
      cpSync(src, dest, { force: true });
      rmSync(src, { force: true });
    } else {
      throw err;
    }
  }
}

async function runFfmpeg(
  args: string[],
  options: {
    totalDurationSec?: number;
    signal?: AbortSignal;
    onFraction?: (fraction: number) => void;
  } = {}
): Promise<void> {
  if (options.signal?.aborted) {
    throw createAbortError('Conversion cancelled');
  }

  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    let stdoutBuf = '';
    let lastEmitMs = 0;

    const onAbort = () => {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
      rejectPromise(createAbortError('Conversion cancelled'));
    };

    options.signal?.addEventListener('abort', onAbort, { once: true });

    child.stdout?.on('data', (chunk: Buffer) => {
      stdoutBuf += chunk.toString('utf8');
      const lines = stdoutBuf.split('\n');
      stdoutBuf = lines.pop() ?? '';
      if (options.onFraction && options.totalDurationSec) {
        for (const line of lines) {
          const frac = parseFfmpegProgressLine(line, options.totalDurationSec);
          if (frac !== null) {
            const now = Date.now();
            if (now - lastEmitMs >= 150) {
              lastEmitMs = now;
              options.onFraction(frac);
            }
          }
        }
      }
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < 8192) {
        stderr += chunk.toString('utf8');
      }
    });

    child.on('error', (err) => {
      options.signal?.removeEventListener('abort', onAbort);
      rejectPromise(err);
    });

    child.on('close', (code) => {
      options.signal?.removeEventListener('abort', onAbort);
      if (options.signal?.aborted) return;
      if (code === 0) {
        resolvePromise();
      } else {
        rejectPromise(new Error(`ffmpeg exited with code ${code}: ${stderr.trim().slice(-400)}`));
      }
    });
  });
}

function resolveBookContext(db: AppDatabase, bookId: string) {
  const book = db.select().from(books).where(eq(books.id, bookId)).get();
  if (!book) {
    throw new Error(`Book not found: ${bookId}`);
  }
  const folder = book.folderId
    ? db.select().from(libraryFolders).where(eq(libraryFolders.id, book.folderId)).get()
    : null;
  if (!folder) {
    throw new Error(`Library folder not found for book: ${book.title}`);
  }

  const bookTracks = db
    .select()
    .from(tracks)
    .where(eq(tracks.bookId, bookId))
    .orderBy(asc(tracks.trackIndex))
    .all();
  if (bookTracks.length === 0) {
    throw new Error(`Book has no audio tracks: ${book.title}`);
  }

  const bookChapters = db
    .select()
    .from(chapters)
    .where(eq(chapters.bookId, bookId))
    .orderBy(asc(chapters.chapterIndex))
    .all();

  const resolvedTracks = bookTracks.map((t) => {
    const absPath = resolvePathInsideRoot(folder.fullPath, t.relativePath);
    if (!absPath || !existsSync(absPath)) {
      throw new Error(`Track file missing on disk: ${t.relativePath}`);
    }
    return { ...t, absPath };
  });

  return { book, folder, tracks: resolvedTracks, chapters: bookChapters };
}

/**
 * Returns technical audio metadata about a book's original file(s) (codec, bitrate,
 * channels/layout, sample rate, file count, and total size) for display in the Convert modal.
 */
export async function getConvertSourceInfo(
  db: AppDatabase,
  bookId: string,
  signal?: AbortSignal
): Promise<ConvertSourceInfo> {
  const { tracks: bookTracks, book } = resolveBookContext(db, bookId);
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
 * Encodes a 30-second preview clip from the book using the requested format/bitrate
 * so the user can A/B compare Original vs. Converted quality before running a full job.
 */
export async function generateConvertPreview(
  db: AppDatabase,
  bookId: string,
  opts: {
    format: ConvertTargetFormat;
    bitrate: ConvertBitratePreset;
    mono?: boolean;
    signal?: AbortSignal;
  }
): Promise<ConvertPreviewResult> {
  const { tracks: bookTracks, book } = resolveBookContext(db, bookId);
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
  const outExt = opts.format === 'm4b' ? '.m4b' : '.opus';
  const outPath = join(workDir, `preview${outExt}`);

  try {
    const allowCopy = opts.format === 'm4b' && canStreamCopyToM4b([targetTrack]);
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

    await runFfmpeg(args, { signal: opts.signal });
    const audioBuffer = Buffer.from(await Bun.file(outPath).arrayBuffer());
    const previewBytes = audioBuffer.byteLength;
    const estimatedTotalBytes = allowCopy
      ? originalTotalBytes
      : previewDurationSec > 0 && totalDurationSec > 0
        ? Math.round((previewBytes / previewDurationSec) * totalDurationSec)
        : previewBytes;

    return {
      audioBuffer,
      mimeType: opts.format === 'm4b' ? 'audio/mp4' : 'audio/ogg',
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

/**
 * Merges and/or converts a book's audio tracks into a single `.m4b` or `.opus` file,
 * preserves/generates chapters, moves original tracks safely to the Recycle Bin,
 * and updates the database while keeping user progress and bookmarks intact.
 */
export async function convertBookAudio(
  db: AppDatabase,
  bookId: string,
  opts: ConvertBookOptions
): Promise<ConvertBookResult> {
  const {
    book,
    folder,
    tracks: bookTracks,
    chapters: bookChapters,
  } = resolveBookContext(db, bookId);
  const originalBytes = bookTracks.reduce((sum, t) => sum + (t.sizeBytes || 0), 0);
  const totalDurationSec =
    book.durationSec > 0
      ? book.durationSec
      : bookTracks.reduce((sum, t) => sum + (t.durationSec || 0), 0);

  opts.onProgress?.({ stage: 'preparing', fraction: 0.02, currentFile: book.title });

  // Build unified book-wide chapters
  const trackOffsetById = new Map<string, number>();
  let runningOffset = 0;
  for (const t of bookTracks) {
    trackOffsetById.set(t.id, runningOffset);
    runningOffset += Math.max(0, t.durationSec || 0);
  }

  const mergedChapters: ChapterInput[] = [];
  if (bookChapters.length > 0) {
    for (const ch of bookChapters) {
      const offset = trackOffsetById.get(ch.trackId) ?? 0;
      mergedChapters.push({
        title: ch.title,
        startSec: offset + ch.startSec,
        endSec: offset + ch.endSec,
      });
    }
  } else if (bookTracks.length > 1) {
    let cursor = 0;
    for (let i = 0; i < bookTracks.length; i++) {
      const t = bookTracks[i]!;
      const dur = Math.max(1, t.durationSec || 0);
      const rawTitle = basename(t.filename, extname(t.filename)).trim();
      mergedChapters.push({
        title: rawTitle || `Part ${i + 1}`,
        startSec: cursor,
        endSec: cursor + dur,
      });
      cursor += dur;
    }
  }

  const workDir = join(tmpdir(), `audiobook-convert-${generateId()}`);
  mkdirSync(workDir, { recursive: true });
  const outExt = opts.format === 'm4b' ? '.m4b' : '.opus';
  const tempOutPath = join(workDir, `output${outExt}`);
  const metaPath = join(workDir, 'ffmetadata.txt');
  const concatPath = join(workDir, 'concat.txt');

  try {
    writeFileSync(
      metaPath,
      buildFfmetadata(
        { title: book.title, author: book.author, album: book.series || book.title },
        mergedChapters
      ),
      'utf8'
    );

    const isMultiFile = bookTracks.length > 1;
    if (isMultiFile) {
      writeFileSync(concatPath, buildConcatList(bookTracks.map((t) => t.absPath)), 'utf8');
    }

    const allowCopy = opts.format === 'm4b' && canStreamCopyToM4b(bookTracks);
    const codecArgs = buildAudioCodecArgs({
      format: opts.format,
      bitrate: opts.bitrate,
      mono: opts.mono,
      allowStreamCopy: allowCopy,
    });

    const ffmpegArgs = [
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-progress',
      'pipe:1',
      '-nostats',
      ...(isMultiFile
        ? ['-f', 'concat', '-safe', '0', '-i', concatPath]
        : ['-i', bookTracks[0]!.absPath]),
      '-i',
      metaPath,
      '-vn',
      '-map',
      '0:a:0',
      '-map_metadata',
      '1',
      '-map_chapters',
      '1',
      ...codecArgs,
      tempOutPath,
    ];

    opts.onProgress?.({ stage: 'converting', fraction: 0.05, currentFile: book.title });
    await runFfmpeg(ffmpegArgs, {
      totalDurationSec,
      signal: opts.signal,
      onFraction: (frac) => {
        opts.onProgress?.({
          stage: 'converting',
          fraction: 0.05 + frac * 0.75,
          currentFile: book.title,
        });
      },
    });

    const outStat = statSync(tempOutPath);
    const convertedBytes = outStat.size;

    // Determine final destination path inside the book's library directory
    const firstTrackAbs = bookTracks[0]!.absPath;
    const targetDir = dirname(firstTrackAbs);
    const baseStem = sanitizeOutputStem(
      bookTracks.length === 1 ? basename(firstTrackAbs, extname(firstTrackAbs)) : book.title
    );
    let destFilename = `${baseStem}${outExt}`;
    let destAbsPath = resolve(targetDir, destFilename);

    // Avoid overwriting an unrelated file (if same path as source, write to temp sibling first)
    const sourceAbsSet = new Set(bookTracks.map((t) => t.absPath));
    const collidingWithSource = sourceAbsSet.has(destAbsPath);
    if (!collidingWithSource && existsSync(destAbsPath)) {
      destFilename = `${baseStem} (${opts.format})${outExt}`;
      destAbsPath = resolve(targetDir, destFilename);
    }

    if (!isInsideRoot(folder.fullPath, destAbsPath)) {
      throw new Error('Converted output path escapes library root');
    }

    const stagedDestAbs = collidingWithSource
      ? resolve(targetDir, `.convert-${generateId()}${outExt}`)
      : destAbsPath;

    opts.onProgress?.({
      stage: 'copying',
      fraction: 0.82,
      currentFile: destFilename,
      transferredBytes: 0,
      totalBytes: convertedBytes,
    });

    await copyFileWithProgress(
      tempOutPath,
      stagedDestAbs,
      convertedBytes,
      (frac, bytesPerSec, copiedBytes) => {
        opts.onProgress?.({
          stage: 'copying',
          fraction: 0.82 + frac * 0.14,
          currentFile: destFilename,
          transferredBytes: copiedBytes,
          totalBytes: convertedBytes,
          transferBytesPerSec: bytesPerSec ?? null,
        });
      },
      { flushIntervalBytes: 4 * 1024 * 1024, signal: opts.signal }
    );

    opts.onProgress?.({ stage: 'finalizing', fraction: 0.97, currentFile: destFilename });

    // Move original track files safely to the library Recycle Bin (never permanently deleted)
    const recycleDir = resolve(
      folder.fullPath,
      RECYCLE_BIN_DIR_NAME,
      `converted-${Date.now()}-${bookId.slice(0, 8)}`
    );
    for (const t of bookTracks) {
      if (existsSync(t.absPath)) {
        const destRecycle = resolve(recycleDir, basename(t.absPath));
        moveFileSafe(t.absPath, destRecycle);
      }
    }

    if (collidingWithSource) {
      renameSync(stagedDestAbs, destAbsPath);
    }

    // Probe the newly written file for accurate duration/codec/bitrate/chapters
    const probed = await probeAudioFile(destAbsPath).catch(() => null);
    const finalStat = statSync(destAbsPath);
    const finalDurationSec =
      probed && probed.durationSec > 0 ? probed.durationSec : totalDurationSec;
    const outputRelativePath = toPosixRelative(folder.fullPath, destAbsPath);
    const finalMime = getMimeTypeForExt(outExt);
    const newTrackId = generateId();
    const nowIso = new Date().toISOString();

    const finalChapters: ChapterInput[] =
      probed && probed.chapters.length > 0
        ? probed.chapters.map((c) => ({ title: c.title, startSec: c.startSec, endSec: c.endSec }))
        : mergedChapters;

    const finalFingerprint = await computeFileFingerprint(destAbsPath, finalStat.size);

    // Update DB atomically while preserving user progress & bookmarks
    db.transaction((tx) => {
      tx.delete(chapters).where(eq(chapters.bookId, bookId)).run();
      tx.delete(tracks).where(eq(tracks.bookId, bookId)).run();

      tx.insert(tracks)
        .values({
          id: newTrackId,
          bookId,
          folderId: folder.id,
          trackIndex: 0,
          relativePath: outputRelativePath,
          filename: destFilename,
          title: book.title,
          sizeBytes: finalStat.size,
          mtimeMs: Math.round(finalStat.mtimeMs),
          durationSec: finalDurationSec,
          fingerprint: finalFingerprint,
          mimeType: finalMime,
          codec: probed?.codec ?? (opts.format === 'm4b' ? 'aac' : 'opus'),
          bitrate: probed?.bitrate ?? null,
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        .run();

      for (let i = 0; i < finalChapters.length; i++) {
        const ch = finalChapters[i]!;
        tx.insert(chapters)
          .values({
            id: generateId(),
            bookId,
            trackId: newTrackId,
            chapterIndex: i,
            title: ch.title,
            startSec: ch.startSec,
            endSec: ch.endSec,
          })
          .run();
      }

      const isSingleFileBook =
        bookTracks.length === 1 && book.relativePath === bookTracks[0]!.relativePath;
      tx.update(books)
        .set({
          durationSec: finalDurationSec,
          ...(isSingleFileBook ? { relativePath: outputRelativePath } : {}),
          updatedAt: nowIso,
        })
        .where(eq(books.id, bookId))
        .run();

      // Update trackId and clamp any user progress slightly exceeding new duration
      const existingProgress = tx.select().from(progress).where(eq(progress.bookId, bookId)).all();
      for (const p of existingProgress) {
        const nextPos =
          p.positionSec > finalDurationSec && finalDurationSec > 0
            ? Math.max(0, finalDurationSec - 1)
            : p.positionSec;
        tx.update(progress)
          .set({ trackId: newTrackId, positionSec: nextPos })
          .where(and(eq(progress.userId, p.userId), eq(progress.bookId, p.bookId)))
          .run();
      }
    });

    recordBookHistory(db, {
      bookId,
      action: 'convert',
      source: 'converter',
      actor: opts.actor,
      changes: [
        {
          field: 'audioFormat',
          before: `${bookTracks.length} track(s) (${Math.round(originalBytes / (1024 * 1024))} MB)`,
          after: `${opts.format.toUpperCase()} ${opts.bitrate}${opts.mono ? ' mono' : ''} (${Math.round(convertedBytes / (1024 * 1024))} MB)`,
          revertible: false,
        },
      ],
    });

    opts.onProgress?.({ stage: 'finalizing', fraction: 1, currentFile: destFilename });

    return {
      bookId,
      title: book.title,
      format: opts.format,
      bitrate: opts.bitrate,
      mono: Boolean(opts.mono && opts.format === 'opus'),
      originalBytes,
      convertedBytes,
      savedBytes: originalBytes - convertedBytes,
      originalTrackCount: bookTracks.length,
      outputRelativePath,
      recycleBinPath: toPosixRelative(folder.fullPath, recycleDir),
    };
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}
