import {
  closeSync,
  copyFileSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { access, copyFile, mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { AUDIO_EXTENSIONS } from './audio-formats';
import { stripBookFileExtension } from './ebook-formats';
import { imageExtFromMime, inspectImageBytes } from './image-info';
import {
  type MatchMethod,
  normalizeMatchMethod,
  normalizeMatchSource,
  normalizeMatchSourceUrl,
  normalizeMatchTimestamp,
} from './match-status';
import {
  parseDelimitedStringList,
  parseLooseBoolean,
  parsePublishedDateString,
} from './metadata-utils';
import { isInsideRoot } from './path-safety';
import { isStandaloneFileBook } from './series-folder';
import { SIDECAR_TMP_PREFIX } from './temp-names';

export interface SidecarSeriesEntry {
  name: string;
  sequence: string | null;
}

export interface SidecarChapterEntry {
  title: string;
  startSec: number;
  endSec: number;
}

export interface SidecarLoudness {
  integratedLufs: number;
  truePeakDb: number;
  lra: number | null;
  analyzedAt: string | null;
}

export interface SidecarRating {
  rating: number | null;
  ratingCount: number | null;
  ratingSource: string | null;
  ratingCheckedAt: string | null;
}

export interface SidecarMetadata {
  title?: string | null;
  subtitle?: string | null;
  author?: string | null;
  authors?: string[];
  narrator?: string | null;
  narrators?: string[];
  series?: string | null;
  seriesIndex?: string | null;
  seriesList?: SidecarSeriesEntry[];
  publisher?: string | null;
  description?: string | null;
  publishedYear?: number | null;
  publishedDate?: string | null;
  genres?: string[];
  tags?: string[];
  language?: string | null;
  asin?: string | null;
  isbn?: string | null;
  explicit?: boolean;
  abridged?: boolean;
  dramatized?: boolean;
  matchedSource?: string | null;
  matchedSourceUrl?: string | null;
  matchedMethod?: MatchMethod | null;
  matchedAt?: string | null;
  audioTranscript?: string | null;
  rating?: SidecarRating;
  loudness?: SidecarLoudness;
  chapters?: SidecarChapterEntry[];
}

const TRANSIENT_RENAME_CODES = new Set(['EBUSY', 'EACCES', 'EPERM', 'ETXTBSY']);
const SIDECAR_SLEEP_BUF = new Int32Array(new SharedArrayBuffer(4));

function sleepSyncMs(ms: number): void {
  try {
    Atomics.wait(SIDECAR_SLEEP_BUF, 0, 0, ms);
  } catch {
    // Fallback busy-wait only if Atomics.wait is disallowed
    const end = Date.now() + ms;
    while (Date.now() < end) {
      // spin
    }
  }
}

/**
 * Resolves the sidecar metadata.json path for a book:
 * - Folder-based book (e.g. "Author/Dune"): <AUDIOBOOKS_DIR>/Author/Dune/metadata.json
 * - Standalone single-file book (e.g. "Dune.m4b" or "Author/Dune.m4b"):
 *   <AUDIOBOOKS_DIR>/[Author/]Dune.metadata.json
 */
export function resolveSidecarMetadataPath(
  audiobooksDir: string,
  bookRelativePath: string
): string | null {
  const absBookPath = resolve(audiobooksDir, bookRelativePath);
  if (!isInsideRoot(audiobooksDir, absBookPath)) {
    return null;
  }

  const isFileBook = isStandaloneFileBook(bookRelativePath, { absBookPath });

  if (isFileBook) {
    const dir = dirname(absBookPath);
    const stem = stripBookFileExtension(absBookPath);
    const candidate = join(dir, `${stem}.metadata.json`);
    return isInsideRoot(audiobooksDir, candidate) ? candidate : null;
  }

  const candidate = join(absBookPath, 'metadata.json');
  return isInsideRoot(audiobooksDir, candidate) ? candidate : null;
}

/**
 * Resolves the sidecar `.cue` path for a standalone single-file book:
 * - Standalone single-file book (e.g. "Dune.mp3" or "Author/Dune.mp3"):
 *   `<AUDIOBOOKS_DIR>/[Author/]Dune.cue`
 * - Folder-based books return `null` (they discover `.cue` files inside their folders).
 */
export function resolveSidecarCuePath(
  audiobooksDir: string,
  bookRelativePath: string
): string | null {
  const ext = extname(bookRelativePath).toLowerCase();
  if (!AUDIO_EXTENSIONS.has(ext)) {
    return null;
  }

  const absBookPath = resolve(audiobooksDir, bookRelativePath);
  if (!isInsideRoot(audiobooksDir, absBookPath)) {
    return null;
  }
  if (!isStandaloneFileBook(bookRelativePath, { absBookPath })) {
    return null;
  }

  const dir = dirname(absBookPath);
  const stem = basename(absBookPath, extname(absBookPath));
  const candidate = join(dir, `${stem}.cue`);
  return isInsideRoot(audiobooksDir, candidate) ? candidate : null;
}

export type SidecarCoverExtension = '.jpg' | '.jpeg' | '.png' | '.webp';

export const SIDECAR_COVER_EXTENSIONS: readonly SidecarCoverExtension[] = [
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
];

/**
 * Resolves the destination path for a sidecar cover image alongside a book.
 */
export function resolveSidecarCoverPath(
  audiobooksDir: string,
  bookRelativePath: string,
  imageExt: SidecarCoverExtension
): string | null {
  const absBookPath = resolve(audiobooksDir, bookRelativePath);
  if (!isInsideRoot(audiobooksDir, absBookPath)) {
    return null;
  }

  const isFileBook = isStandaloneFileBook(bookRelativePath, { absBookPath });

  if (isFileBook) {
    const dir = dirname(absBookPath);
    const stem = stripBookFileExtension(absBookPath);
    const candidate = join(dir, `${stem}${imageExt}`);
    return isInsideRoot(audiobooksDir, candidate) ? candidate : null;
  }

  const candidate = join(absBookPath, `cover${imageExt}`);
  return isInsideRoot(audiobooksDir, candidate) ? candidate : null;
}

/**
 * Removes all sidecar cover files (`cover.*` or `<stem>.*`) for a book.
 */
export function deleteSidecarCover(audiobooksDir: string, bookRelativePath: string): boolean {
  let deletedAny = false;
  for (const ext of SIDECAR_COVER_EXTENSIONS) {
    const p = resolveSidecarCoverPath(audiobooksDir, bookRelativePath, ext);
    if (p && existsSync(p)) {
      try {
        rmSync(p, { force: true });
        deletedAny = true;
      } catch (err) {
        console.warn(`[sidecar] Failed to delete sidecar cover ${p}:`, err);
      }
    }
  }
  return deletedAny;
}

/**
 * Ensures a cached cover file's modification time is never older than a reference
 * external/sidecar cover file. Prevents library scans from falsely treating a
 * server-written or already-imported sidecar cover as newly modified.
 */
export function syncCachedCoverMtime(
  cachedCoverPath: string,
  referenceCoverPath: string,
  referenceMtimeMs?: number
): void {
  try {
    const refMtimeMs = referenceMtimeMs ?? statSync(referenceCoverPath).mtimeMs;
    const cachedStat = statSync(cachedCoverPath);
    if (cachedStat.mtimeMs < refMtimeMs) {
      const targetDate = new Date(Math.ceil(refMtimeMs));
      utimesSync(cachedCoverPath, targetDate, targetDate);
    }
  } catch {
    // non-fatal
  }
}

/**
 * Atomically writes a sidecar file using a non-dot temp filename (so Samba/SMB never sets the
 * Windows DOS Hidden attribute), fsyncs the temp file, and retries transient SMB rename locks.
 */
function writeFileAtomicSync(
  targetPath: string,
  data: string | Uint8Array,
  options?: { allowCreateDir?: boolean }
): void {
  const dir = dirname(targetPath);
  if (!existsSync(dir)) {
    if (!options?.allowCreateDir) {
      throw new Error(`Parent directory does not exist: ${dir}`);
    }
    mkdirSync(dir, { recursive: true });
  }
  const tmpPath = join(
    dir,
    `${SIDECAR_TMP_PREFIX}${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${basename(targetPath)}`
  );
  try {
    const fd = openSync(tmpPath, 'w');
    try {
      if (typeof data === 'string') {
        writeFileSync(fd, data, 'utf8');
      } else {
        writeFileSync(fd, data);
      }
      try {
        fsyncSync(fd);
      } catch {
        // Ignore fsync errors on filesystems that do not support it
      }
    } finally {
      closeSync(fd);
    }

    let lastErr: unknown;
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        renameSync(tmpPath, targetPath);
        return;
      } catch (err) {
        lastErr = err;
        const code = (err as NodeJS.ErrnoException)?.code;
        if (!code || !TRANSIENT_RENAME_CODES.has(code) || attempt === 3) {
          throw err;
        }
        sleepSyncMs(25 * (attempt + 1));
      }
    }
    throw lastErr;
  } catch (err) {
    try {
      rmSync(tmpPath, { force: true });
    } catch {
      // ignore temp cleanup failure
    }
    throw err;
  }
}

/**
 * Non-blocking async variant of `writeFileAtomicSync` using `fs/promises` + `setTimeout`
 * backoff so transient SMB rename retries never block Bun's event loop with `Atomics.wait`.
 */
export async function writeFileAtomicAsync(
  targetPath: string,
  data: string | Uint8Array,
  options?: { allowCreateDir?: boolean }
): Promise<void> {
  const dir = dirname(targetPath);
  let dirExists = true;
  try {
    await access(dir);
  } catch {
    dirExists = false;
  }
  if (!dirExists) {
    if (!options?.allowCreateDir) {
      throw new Error(`Parent directory does not exist: ${dir}`);
    }
    await mkdir(dir, { recursive: true });
  }
  const tmpPath = join(
    dir,
    `${SIDECAR_TMP_PREFIX}${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${basename(targetPath)}`
  );
  try {
    const fh = await open(tmpPath, 'w');
    try {
      if (typeof data === 'string') {
        await fh.writeFile(data, 'utf8');
      } else {
        await fh.writeFile(data);
      }
      try {
        await fh.datasync();
      } catch {
        // Ignore datasync errors on filesystems that do not support it
      }
    } finally {
      await fh.close();
    }

    let lastErr: unknown;
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        await rename(tmpPath, targetPath);
        return;
      } catch (err) {
        lastErr = err;
        const code = (err as NodeJS.ErrnoException)?.code;
        if (!code || !TRANSIENT_RENAME_CODES.has(code) || attempt === 3) {
          throw err;
        }
        await new Promise<void>((r) => setTimeout(r, 25 * (attempt + 1)));
      }
    }
    throw lastErr;
  } catch (err) {
    try {
      await rm(tmpPath, { force: true });
    } catch {
      // ignore temp cleanup failure
    }
    throw err;
  }
}

async function readExistingSidecarObjectForMergeAsync(
  sidecarPath: string
): Promise<Record<string, unknown>> {
  let raw: string;
  try {
    raw = await readFile(sidecarPath, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return {};
    return {};
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch (err) {
    const backupPath = `${sidecarPath}.corrupt-${Date.now()}`;
    try {
      await copyFile(sidecarPath, backupPath);
      console.warn(
        `[sidecar] Malformed JSON in ${sidecarPath}; backed up to ${backupPath} before rewriting:`,
        err
      );
    } catch {
      console.warn(`[sidecar] Malformed JSON in ${sidecarPath}; overwriting:`, err);
    }
  }
  return {};
}

function readExistingSidecarObjectForMerge(sidecarPath: string): Record<string, unknown> {
  if (!existsSync(sidecarPath)) return {};
  try {
    const parsed = JSON.parse(readFileSync(sidecarPath, 'utf8')) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch (err) {
    const backupPath = `${sidecarPath}.corrupt-${Date.now()}`;
    try {
      copyFileSync(sidecarPath, backupPath);
      console.warn(
        `[sidecar] Malformed JSON in ${sidecarPath}; backed up to ${backupPath} before rewriting:`,
        err
      );
    } catch {
      console.warn(`[sidecar] Malformed JSON in ${sidecarPath} (backup failed):`, err);
    }
  }
  return {};
}

export function writeSidecarCover(
  audiobooksDir: string,
  bookRelativePath: string,
  imageExt: SidecarCoverExtension,
  bytes: Uint8Array,
  cachedCoverPath?: string,
  options?: { allowCreateDir?: boolean }
): string | null {
  const sidecarCoverPath = resolveSidecarCoverPath(audiobooksDir, bookRelativePath, imageExt);
  if (!sidecarCoverPath) {
    return null;
  }

  try {
    writeFileAtomicSync(sidecarCoverPath, bytes, options);
    // Remove stale alternate-extension covers only AFTER the new cover is atomically in place
    for (const otherExt of SIDECAR_COVER_EXTENSIONS) {
      if (otherExt !== imageExt) {
        const otherPath = resolveSidecarCoverPath(audiobooksDir, bookRelativePath, otherExt);
        if (otherPath) {
          rmSync(otherPath, { force: true });
        }
      }
    }
    if (cachedCoverPath) {
      syncCachedCoverMtime(cachedCoverPath, sidecarCoverPath);
    }
    return sidecarCoverPath;
  } catch (err) {
    console.warn(`[sidecar] Failed to write sidecar cover ${sidecarCoverPath}:`, err);
    return null;
  }
}

/**
 * Non-blocking async variant of `writeSidecarCover` backed by `writeFileAtomicAsync`
 * so SMB rename retries never stall Bun's event loop with `Atomics.wait`.
 */
export async function writeSidecarCoverAsync(
  audiobooksDir: string,
  bookRelativePath: string,
  imageExt: SidecarCoverExtension,
  bytes: Uint8Array,
  cachedCoverPath?: string,
  options?: { allowCreateDir?: boolean }
): Promise<string | null> {
  const sidecarCoverPath = resolveSidecarCoverPath(audiobooksDir, bookRelativePath, imageExt);
  if (!sidecarCoverPath) {
    return null;
  }

  try {
    await writeFileAtomicAsync(sidecarCoverPath, bytes, options);
    // Remove stale alternate-extension covers only AFTER the new cover is atomically in place
    for (const otherExt of SIDECAR_COVER_EXTENSIONS) {
      if (otherExt !== imageExt) {
        const otherPath = resolveSidecarCoverPath(audiobooksDir, bookRelativePath, otherExt);
        if (otherPath) {
          await rm(otherPath, { force: true });
        }
      }
    }
    if (cachedCoverPath) {
      syncCachedCoverMtime(cachedCoverPath, sidecarCoverPath);
    }
    return sidecarCoverPath;
  } catch (err) {
    console.warn(`[sidecar] Failed to write sidecar cover ${sidecarCoverPath}:`, err);
    return null;
  }
}

/**
 * Non-blocking async variant of `writeSidecarCoverFromBytesOrCache`.
 */
export async function writeSidecarCoverFromBytesOrCacheAsync(params: {
  audiobooksDir: string;
  bookRelativePath: string;
  rawBytes?: Uint8Array | null;
  cachedCoverPath?: string | null;
  allowCreateDir?: boolean;
}): Promise<string | null> {
  const { audiobooksDir, bookRelativePath, rawBytes, cachedCoverPath, allowCreateDir } = params;
  const cachedPath = cachedCoverPath ?? undefined;

  if (rawBytes && rawBytes.byteLength > 0) {
    const imgMeta = inspectImageBytes(rawBytes);
    const ext = imageExtFromMime(imgMeta.mimeType);
    if (ext) {
      return writeSidecarCoverAsync(audiobooksDir, bookRelativePath, ext, rawBytes, cachedPath, {
        allowCreateDir,
      });
    }
  }

  if (cachedPath && existsSync(cachedPath)) {
    try {
      const cachedBytes = await readFile(cachedPath);
      if (cachedBytes.byteLength > 0) {
        const imgMeta = inspectImageBytes(cachedBytes);
        const ext = imageExtFromMime(imgMeta.mimeType) ?? '.jpg';
        return writeSidecarCoverAsync(
          audiobooksDir,
          bookRelativePath,
          ext,
          cachedBytes,
          cachedPath,
          { allowCreateDir }
        );
      }
    } catch (err) {
      console.warn(`[sidecar] Failed to read cached cover ${cachedPath}:`, err);
      return null;
    }
  }

  return null;
}

/**
 * Writes a sidecar cover image alongside a book from raw cover bytes (when they are
 * a supported JPEG/PNG/WebP image), falling back to the resized cached cover file
 * on disk. Always syncs the cached cover's mtime when `cachedCoverPath` is provided.
 */
export function writeSidecarCoverFromBytesOrCache(params: {
  audiobooksDir: string;
  bookRelativePath: string;
  rawBytes?: Uint8Array | null;
  cachedCoverPath?: string | null;
  allowCreateDir?: boolean;
}): string | null {
  const { audiobooksDir, bookRelativePath, rawBytes, cachedCoverPath, allowCreateDir } = params;
  const cachedPath = cachedCoverPath ?? undefined;

  if (rawBytes && rawBytes.byteLength > 0) {
    const imgMeta = inspectImageBytes(rawBytes);
    const ext = imageExtFromMime(imgMeta.mimeType);
    if (ext) {
      return writeSidecarCover(audiobooksDir, bookRelativePath, ext, rawBytes, cachedPath, {
        allowCreateDir,
      });
    }
  }

  if (cachedPath && existsSync(cachedPath)) {
    try {
      const cachedBytes = readFileSync(cachedPath);
      if (cachedBytes.byteLength > 0) {
        const imgMeta = inspectImageBytes(cachedBytes);
        const ext = imageExtFromMime(imgMeta.mimeType) ?? '.jpg';
        return writeSidecarCover(audiobooksDir, bookRelativePath, ext, cachedBytes, cachedPath, {
          allowCreateDir,
        });
      }
    } catch (err) {
      console.warn(`[sidecar] Failed to read cached cover ${cachedPath}:`, err);
      return null;
    }
  }

  return null;
}

function cleanString(val: unknown): string | undefined {
  if (typeof val !== 'string') return undefined;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function parseNameList(val: unknown, preserveExplicitEmpty = false): string[] | undefined {
  if (val === null) {
    return preserveExplicitEmpty ? [] : undefined;
  }
  if (typeof val === 'string') {
    const parts = val
      .split(/[,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    return parts.length > 0 ? parts : preserveExplicitEmpty ? [] : undefined;
  }
  if (Array.isArray(val)) {
    const items = val
      .map((item) => {
        if (typeof item === 'string') return cleanString(item);
        if (item && typeof item === 'object' && 'name' in item) {
          return cleanString((item as { name?: unknown }).name);
        }
        return undefined;
      })
      .filter((s): s is string => Boolean(s));
    return items.length > 0 ? items : preserveExplicitEmpty ? [] : undefined;
  }
  return undefined;
}

function parseSingleSeriesString(input: string, fallbackIndex?: string): SidecarSeriesEntry | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  // Prefer space-delimited `#` so sequences with spaces (e.g. "Series #1 - 3") round-trip intact
  const spacedHashMatch = trimmed.match(/^(.+?)\s+#\s*([^#]+)$/);
  if (spacedHashMatch?.[1] && spacedHashMatch[2]) {
    return {
      name: spacedHashMatch[1].trim(),
      sequence: fallbackIndex ?? spacedHashMatch[2].trim(),
    };
  }
  const compactHashMatch = trimmed.match(/^(.+?)\s*#\s*([^#\s]+)$/);
  if (compactHashMatch?.[1] && compactHashMatch[2]) {
    return {
      name: compactHashMatch[1].trim(),
      sequence: fallbackIndex ?? compactHashMatch[2].trim(),
    };
  }
  return { name: trimmed, sequence: fallbackIndex ?? null };
}

function parseSeriesList(
  rawSeries: unknown,
  rawIndex: unknown,
  preserveExplicitEmpty = false
): SidecarSeriesEntry[] | undefined {
  if (rawSeries === null) {
    return preserveExplicitEmpty ? [] : undefined;
  }

  let explicitIndex: string | undefined;
  if (typeof rawIndex === 'number' && Number.isFinite(rawIndex)) {
    explicitIndex = String(rawIndex);
  } else if (typeof rawIndex === 'string') {
    explicitIndex = cleanString(rawIndex);
  }

  if (typeof rawSeries === 'string') {
    const entry = parseSingleSeriesString(rawSeries, explicitIndex);
    return entry ? [entry] : preserveExplicitEmpty ? [] : undefined;
  }

  if (Array.isArray(rawSeries)) {
    const entries: SidecarSeriesEntry[] = [];
    for (let i = 0; i < rawSeries.length; i++) {
      const item = rawSeries[i];
      if (typeof item === 'string') {
        const entry = parseSingleSeriesString(item, i === 0 ? explicitIndex : undefined);
        if (entry) entries.push(entry);
      } else if (item && typeof item === 'object') {
        const obj = item as { name?: unknown; sequence?: unknown };
        const name = cleanString(obj.name);
        if (name) {
          let seq: string | null = null;
          if (typeof obj.sequence === 'number' && Number.isFinite(obj.sequence)) {
            seq = String(obj.sequence);
          } else {
            seq = cleanString(obj.sequence) ?? (i === 0 ? (explicitIndex ?? null) : null);
          }
          entries.push({ name, sequence: seq });
        }
      }
    }
    return entries.length > 0 ? entries : preserveExplicitEmpty ? [] : undefined;
  }

  return undefined;
}

function parsePublishedYear(val: unknown): number | undefined {
  if (typeof val === 'number' && Number.isInteger(val) && val >= 1000 && val <= 2999) {
    return val;
  }
  if (typeof val === 'string') {
    const match = val.match(/\b(1\d{3}|2\d{3})\b/);
    if (match?.[1]) {
      return Number.parseInt(match[1], 10);
    }
  }
  return undefined;
}

function parseSidecarLoudness(raw: unknown): SidecarLoudness | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const iRaw = obj['integratedLufs'] ?? obj['integrated_lufs'] ?? obj['loudnessI'];
  const tpRaw = obj['truePeakDb'] ?? obj['true_peak_db'] ?? obj['loudnessTp'];
  const lraRaw = obj['lra'] ?? obj['loudnessLra'];
  const atRaw = obj['analyzedAt'] ?? obj['analyzed_at'] ?? obj['loudnessAnalyzedAt'];

  if (typeof iRaw !== 'number' || !Number.isFinite(iRaw)) return undefined;
  if (typeof tpRaw !== 'number' || !Number.isFinite(tpRaw)) return undefined;

  const lra = typeof lraRaw === 'number' && Number.isFinite(lraRaw) ? lraRaw : null;
  const analyzedAt = normalizeMatchTimestamp(atRaw);

  return {
    integratedLufs: Math.round(iRaw * 100) / 100,
    truePeakDb: Math.round(tpRaw * 100) / 100,
    lra: lra !== null ? Math.round(lra * 100) / 100 : null,
    analyzedAt,
  };
}

function parseSidecarRating(parsed: Record<string, unknown>): SidecarRating | undefined {
  const hasAny =
    'rating' in parsed ||
    'ratingCount' in parsed ||
    'rating_count' in parsed ||
    'ratingSource' in parsed ||
    'rating_source' in parsed ||
    'ratingCheckedAt' in parsed ||
    'rating_checked_at' in parsed;
  if (!hasAny) return undefined;

  const rawRating = parsed['rating'];
  const rating =
    typeof rawRating === 'number' && Number.isFinite(rawRating) && rawRating >= 0 && rawRating <= 5
      ? Math.round(rawRating * 100) / 100
      : null;
  const rawCount = parsed['ratingCount'] ?? parsed['rating_count'];
  const ratingCount =
    typeof rawCount === 'number' && Number.isInteger(rawCount) && rawCount >= 0 ? rawCount : null;
  const ratingSource = cleanString(parsed['ratingSource'] ?? parsed['rating_source']) ?? null;
  const ratingCheckedAt = normalizeMatchTimestamp(
    parsed['ratingCheckedAt'] ?? parsed['rating_checked_at']
  );

  return {
    rating,
    ratingCount,
    ratingSource,
    ratingCheckedAt,
  };
}

function parseSidecarChapters(raw: unknown): SidecarChapterEntry[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const parsed: SidecarChapterEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const startRaw = obj['startSec'] ?? obj['start'];
    const endRaw = obj['endSec'] ?? obj['end'];
    const startSec = typeof startRaw === 'number' && Number.isFinite(startRaw) ? startRaw : null;
    const endSec = typeof endRaw === 'number' && Number.isFinite(endRaw) ? endRaw : null;
    if (startSec === null || startSec < 0) continue;
    const title = cleanString(obj['title']) ?? `Chapter ${parsed.length + 1}`;
    parsed.push({
      title,
      startSec: Math.round(startSec * 1000) / 1000,
      endSec:
        endSec !== null && endSec >= startSec
          ? Math.round(endSec * 1000) / 1000
          : Math.round(startSec * 1000) / 1000,
    });
  }
  return parsed;
}

function hasAnyKey(obj: Record<string, unknown>, keys: readonly string[]): boolean {
  return keys.some((k) => k in obj);
}

function parseSidecarMetadataJson(rawText: string, sourcePath?: string): SidecarMetadata | null {
  try {
    const parsed = JSON.parse(rawText) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }

    const title = cleanString(parsed['title']);
    const subtitlePresent = 'subtitle' in parsed;
    const subtitle = cleanString(parsed['subtitle']);

    const authorsPresent = hasAnyKey(parsed, ['authors', 'author']);
    const authors = parseNameList(
      'authors' in parsed ? parsed['authors'] : parsed['author'],
      authorsPresent
    );

    const narratorsPresent = hasAnyKey(parsed, ['narrators', 'narrator']);
    const narrators = parseNameList(
      'narrators' in parsed ? parsed['narrators'] : parsed['narrator'],
      narratorsPresent
    );

    const seriesPresent = hasAnyKey(parsed, ['seriesEntries', 'seriesList', 'series']);
    const seriesList = parseSeriesList(
      'seriesEntries' in parsed
        ? parsed['seriesEntries']
        : 'seriesList' in parsed
          ? parsed['seriesList']
          : parsed['series'],
      parsed['seriesIndex'] ?? parsed['seriesSequence'] ?? parsed['sequence'],
      seriesPresent
    );

    const publisherPresent = 'publisher' in parsed;
    const publisher = cleanString(parsed['publisher']);

    const descriptionPresent = hasAnyKey(parsed, ['description', 'synopsis']);
    const description = cleanString(parsed['description'] ?? parsed['synopsis']);

    const pubDatePresent = hasAnyKey(parsed, ['publishedDate', 'published_date', 'releaseDate']);
    const rawPubDate = cleanString(
      parsed['publishedDate'] ?? parsed['published_date'] ?? parsed['releaseDate']
    );
    const parsedDateInfo = parsePublishedDateString(rawPubDate);

    const pubYearPresent = hasAnyKey(parsed, ['publishedYear', 'published_year', 'year']);
    const publishedYear =
      parsePublishedYear(parsed['publishedYear'] ?? parsed['published_year'] ?? parsed['year']) ??
      parsedDateInfo.publishedYear ??
      undefined;
    const publishedDate = parsedDateInfo.publishedDate ?? undefined;

    const genres =
      parsed['genres'] !== undefined || parsed['genre'] !== undefined
        ? parseDelimitedStringList(
            (parsed['genres'] ?? parsed['genre']) as string[] | string | null | undefined,
            { allowSlash: true }
          )
        : undefined;
    const tags =
      parsed['tags'] !== undefined
        ? parseDelimitedStringList(parsed['tags'] as string[] | string | null | undefined)
        : undefined;

    const languagePresent = 'language' in parsed;
    const language = cleanString(parsed['language']);

    const asinPresent = 'asin' in parsed;
    const asin = cleanString(parsed['asin']);

    const isbnPresent = 'isbn' in parsed;
    const isbn = cleanString(parsed['isbn']);

    const explicit = parseLooseBoolean(parsed['explicit']);
    const abridged = parseLooseBoolean(parsed['abridged']);
    const dramatized = parseLooseBoolean(parsed['dramatized']);
    const matchedSource = normalizeMatchSource(parsed['matchedSource'] ?? parsed['matched_source']);
    const matchedSourceUrl = normalizeMatchSourceUrl(
      parsed['matchedSourceUrl'] ?? parsed['matched_source_url']
    );
    const matchedMethod = normalizeMatchMethod(parsed['matchedMethod'] ?? parsed['matched_method']);
    const matchedAt = normalizeMatchTimestamp(parsed['matchedAt'] ?? parsed['matched_at']);

    const transcriptPresent = hasAnyKey(parsed, ['audioTranscript', 'audio_transcript']);
    const audioTranscript = cleanString(parsed['audioTranscript'] ?? parsed['audio_transcript']);

    const rating = parseSidecarRating(parsed);
    const loudness = parseSidecarLoudness(parsed['loudness']);
    const chapters = parseSidecarChapters(parsed['chapters']);

    const result: SidecarMetadata = {};
    if (title !== undefined) result.title = title;
    if (subtitle !== undefined) result.subtitle = subtitle;
    else if (subtitlePresent) result.subtitle = null;

    if (authors !== undefined) {
      result.authors = authors;
      result.author = authors.length > 0 ? authors.join(', ') : null;
    }
    if (narrators !== undefined) {
      result.narrators = narrators;
      result.narrator = narrators.length > 0 ? narrators.join(', ') : null;
    }
    if (seriesList !== undefined) {
      result.seriesList = seriesList;
      result.series = seriesList[0]?.name ?? null;
      result.seriesIndex = seriesList[0]?.sequence ?? null;
    }

    if (publisher !== undefined) result.publisher = publisher;
    else if (publisherPresent) result.publisher = null;

    if (description !== undefined) result.description = description;
    else if (descriptionPresent) result.description = null;

    if (publishedYear !== undefined) result.publishedYear = publishedYear;
    else if (pubYearPresent) result.publishedYear = null;

    if (publishedDate !== undefined) result.publishedDate = publishedDate;
    else if (pubDatePresent) result.publishedDate = null;

    if (genres !== undefined) result.genres = genres;
    if (tags !== undefined) result.tags = tags;

    if (language !== undefined) result.language = language;
    else if (languagePresent) result.language = null;

    if (asin !== undefined) result.asin = asin;
    else if (asinPresent) result.asin = null;

    if (isbn !== undefined) result.isbn = isbn;
    else if (isbnPresent) result.isbn = null;

    if (explicit !== undefined) result.explicit = explicit;
    if (abridged !== undefined) result.abridged = abridged;
    if (dramatized !== undefined) result.dramatized = dramatized;
    if (matchedSource !== null) result.matchedSource = matchedSource;
    if (matchedSourceUrl !== null) result.matchedSourceUrl = matchedSourceUrl;
    if (matchedMethod !== null) result.matchedMethod = matchedMethod;
    if (matchedAt !== null) result.matchedAt = matchedAt;

    if (audioTranscript !== undefined) result.audioTranscript = audioTranscript;
    else if (transcriptPresent) result.audioTranscript = null;

    if (rating !== undefined) result.rating = rating;
    if (loudness !== undefined) result.loudness = loudness;
    if (chapters !== undefined) result.chapters = chapters;

    return result;
  } catch (err) {
    console.warn(
      `[sidecar] Failed to parse sidecar JSON${sourcePath ? ` (${sourcePath})` : ''}:`,
      err
    );
    return null;
  }
}

/**
 * Reads and normalizes an optional metadata.json sidecar file.
 * Supports flat keys, Audiobookshelf array keys, and multi-series arrays.
 */
export function readSidecarMetadata(sidecarPath: string): SidecarMetadata | null {
  if (!existsSync(sidecarPath)) return null;

  try {
    const rawText = readFileSync(sidecarPath, 'utf8');
    return parseSidecarMetadataJson(rawText, sidecarPath);
  } catch (err) {
    console.warn(`[sidecar] Failed to read ${sidecarPath}:`, err);
    return null;
  }
}

/**
 * Async variant of `readSidecarMetadata` that opens directly without a separate `existsSync`
 * stat round-trip and does not block the event loop during SMB scans.
 */
export async function readSidecarMetadataAsync(
  sidecarPath: string
): Promise<SidecarMetadata | null> {
  try {
    const rawText = await readFile(sidecarPath, 'utf8');
    return parseSidecarMetadataJson(rawText, sidecarPath);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code !== 'ENOENT') {
      console.warn(`[sidecar] Failed to read ${sidecarPath}:`, err);
    }
    return null;
  }
}

/**
 * Writes clean, portable metadata.json alongside the audiobook.
 * Always writes `series` as a string array (e.g. `["Series #1"]` or `[]`)
 * for Audiobookshelf compatibility, plus lossless `authors`/`narrators`/`seriesEntries`
 * when needed to preserve commas in names or spaces in sequences.
 */
export interface WriteSidecarMetadataInput {
  title: string;
  subtitle: string | null;
  author: string | null;
  authors?: string[];
  narrator: string | null;
  narrators?: string[];
  series: string | null;
  seriesIndex: string | null;
  seriesList?: SidecarSeriesEntry[];
  publisher: string | null;
  description: string | null;
  publishedYear: number | null;
  publishedDate: string | null;
  genres: string[];
  tags: string[];
  language: string | null;
  asin: string | null;
  isbn: string | null;
  explicit: boolean;
  abridged: boolean;
  dramatized?: boolean;
  matchedSource?: string | null;
  matchedSourceUrl?: string | null;
  matchedMethod?: string | null;
  matchedAt?: string | null;
  audioTranscript?: string | null;
  rating?: SidecarRating | null;
  loudness?: SidecarLoudness | null;
  chapters?: SidecarChapterEntry[];
}

function buildSidecarMetadataPayload(
  existing: Record<string, unknown>,
  data: WriteSidecarMetadataInput
): Record<string, unknown> {
  const seriesEntries =
    data.seriesList !== undefined
      ? data.seriesList
      : data.series
        ? [{ name: data.series, sequence: data.seriesIndex }]
        : [];

  const authorsList =
    data.authors !== undefined
      ? data.authors.map((s) => s.trim()).filter(Boolean)
      : (parseNameList(data.author) ?? []);
  const narratorsList =
    data.narrators !== undefined
      ? data.narrators.map((s) => s.trim()).filter(Boolean)
      : (parseNameList(data.narrator) ?? []);

  const needsLosslessAuthors = authorsList.some((a) => a.includes(','));
  const needsLosslessNarrators = narratorsList.some((n) => n.includes(','));
  const needsLosslessSeries = seriesEntries.some((s) =>
    Boolean(s.sequence && /\s/.test(s.sequence))
  );

  const payload: Record<string, unknown> = {
    ...existing,
    title: data.title,
    subtitle: data.subtitle,
    author: data.author,
    narrator: data.narrator,
    series: seriesEntries.map((s) => (s.sequence ? `${s.name} #${s.sequence}` : s.name)),
    publisher: data.publisher,
    description: data.description,
    publishedYear: data.publishedYear,
    publishedDate: data.publishedDate,
    genres: data.genres,
    tags: data.tags,
    language: data.language,
    asin: data.asin,
    isbn: data.isbn,
    explicit: data.explicit,
    abridged: data.abridged,
    dramatized: Boolean(data.dramatized),
  };

  if (needsLosslessAuthors) payload['authors'] = authorsList;
  else delete payload['authors'];

  if (needsLosslessNarrators) payload['narrators'] = narratorsList;
  else delete payload['narrators'];

  if (needsLosslessSeries) {
    payload['seriesEntries'] = seriesEntries.map((s) => ({
      name: s.name,
      sequence: s.sequence ?? null,
    }));
  } else {
    delete payload['seriesEntries'];
  }

  delete payload['seriesList'];
  delete payload['seriesIndex'];
  delete payload['seriesSequence'];
  delete payload['sequence'];
  delete payload['genre'];

  if (data.audioTranscript !== undefined) {
    delete payload['audio_transcript'];
    const cleanedTranscript = cleanString(data.audioTranscript);
    payload['audioTranscript'] = cleanedTranscript ?? null;
  }

  if (data.rating !== undefined) {
    delete payload['rating_count'];
    delete payload['rating_source'];
    delete payload['rating_checked_at'];
    if (data.rating && (data.rating.rating !== null || data.rating.ratingCheckedAt !== null)) {
      payload['rating'] = data.rating.rating;
      payload['ratingCount'] = data.rating.ratingCount;
      payload['ratingSource'] = data.rating.ratingSource;
      payload['ratingCheckedAt'] = normalizeMatchTimestamp(data.rating.ratingCheckedAt);
    } else {
      delete payload['rating'];
      delete payload['ratingCount'];
      delete payload['ratingSource'];
      delete payload['ratingCheckedAt'];
    }
  }

  const hasExplicitMatchArgs =
    data.matchedSource !== undefined ||
    data.matchedSourceUrl !== undefined ||
    data.matchedMethod !== undefined ||
    data.matchedAt !== undefined;
  if (hasExplicitMatchArgs) {
    delete payload['matched_source'];
    delete payload['matched_source_url'];
    delete payload['matched_method'];
    delete payload['matched_at'];

    const nextMatchedSource = normalizeMatchSource(data.matchedSource);
    const nextMatchedSourceUrl = normalizeMatchSourceUrl(data.matchedSourceUrl);
    const nextMatchedMethod = normalizeMatchMethod(data.matchedMethod);
    const nextMatchedAt = normalizeMatchTimestamp(data.matchedAt);

    if (nextMatchedSource || nextMatchedAt) {
      if (nextMatchedSource) payload['matchedSource'] = nextMatchedSource;
      else delete payload['matchedSource'];
      if (nextMatchedSourceUrl) payload['matchedSourceUrl'] = nextMatchedSourceUrl;
      else delete payload['matchedSourceUrl'];
      if (nextMatchedMethod) payload['matchedMethod'] = nextMatchedMethod;
      else delete payload['matchedMethod'];
      if (nextMatchedAt) payload['matchedAt'] = nextMatchedAt;
      else delete payload['matchedAt'];
    } else {
      delete payload['matchedSource'];
      delete payload['matchedSourceUrl'];
      delete payload['matchedMethod'];
      delete payload['matchedAt'];
    }
  }

  if (data.loudness !== undefined) {
    if (
      data.loudness !== null &&
      Number.isFinite(data.loudness.integratedLufs) &&
      Number.isFinite(data.loudness.truePeakDb)
    ) {
      payload['loudness'] = {
        integratedLufs: Math.round(data.loudness.integratedLufs * 100) / 100,
        truePeakDb: Math.round(data.loudness.truePeakDb * 100) / 100,
        lra:
          typeof data.loudness.lra === 'number' && Number.isFinite(data.loudness.lra)
            ? Math.round(data.loudness.lra * 100) / 100
            : null,
        analyzedAt: normalizeMatchTimestamp(data.loudness.analyzedAt),
      };
    } else {
      delete payload['loudness'];
    }
  }

  if (data.chapters !== undefined) {
    payload['chapters'] = data.chapters.map((ch) => ({
      title: ch.title,
      startSec: Math.round(ch.startSec * 1000) / 1000,
      endSec: Math.round(ch.endSec * 1000) / 1000,
    }));
  }

  return payload;
}

export function writeSidecarMetadata(
  sidecarPath: string,
  data: WriteSidecarMetadataInput,
  options?: { allowCreateDir?: boolean }
): boolean {
  try {
    const existing = readExistingSidecarObjectForMerge(sidecarPath);
    const payload = buildSidecarMetadataPayload(existing, data);
    writeFileAtomicSync(sidecarPath, `${JSON.stringify(payload, null, 2)}\n`, options);
    return true;
  } catch (err) {
    console.warn(`[sidecar] Failed to write metadata sidecar ${sidecarPath}:`, err);
    return false;
  }
}

export async function writeSidecarMetadataAsync(
  sidecarPath: string,
  data: WriteSidecarMetadataInput,
  options?: { allowCreateDir?: boolean }
): Promise<boolean> {
  try {
    const existing = await readExistingSidecarObjectForMergeAsync(sidecarPath);
    const payload = buildSidecarMetadataPayload(existing, data);
    await writeFileAtomicAsync(sidecarPath, `${JSON.stringify(payload, null, 2)}\n`, options);
    return true;
  } catch (err) {
    console.warn(`[sidecar] Failed to write metadata sidecar ${sidecarPath}:`, err);
    return false;
  }
}

/**
 * Updates only the `chapters` field in a book's metadata.json sidecar, preserving all other fields.
 */
function buildSidecarChaptersPayload(
  existing: Record<string, unknown>,
  chapters: SidecarChapterEntry[]
): Record<string, unknown> {
  return {
    ...existing,
    chapters: chapters.map((ch) => ({
      title: ch.title,
      startSec: Math.round(ch.startSec * 1000) / 1000,
      endSec: Math.round(ch.endSec * 1000) / 1000,
    })),
  };
}

export function writeSidecarChapters(
  sidecarPath: string,
  chapters: SidecarChapterEntry[],
  options?: { allowCreateDir?: boolean }
): boolean {
  try {
    const existing = readExistingSidecarObjectForMerge(sidecarPath);
    const payload = buildSidecarChaptersPayload(existing, chapters);
    writeFileAtomicSync(sidecarPath, `${JSON.stringify(payload, null, 2)}\n`, options);
    return true;
  } catch (err) {
    console.warn(`[sidecar] Failed to write chapters sidecar ${sidecarPath}:`, err);
    return false;
  }
}

export async function writeSidecarChaptersAsync(
  sidecarPath: string,
  chapters: SidecarChapterEntry[],
  options?: { allowCreateDir?: boolean }
): Promise<boolean> {
  try {
    const existing = await readExistingSidecarObjectForMergeAsync(sidecarPath);
    const payload = buildSidecarChaptersPayload(existing, chapters);
    await writeFileAtomicAsync(sidecarPath, `${JSON.stringify(payload, null, 2)}\n`, options);
    return true;
  } catch (err) {
    console.warn(`[sidecar] Failed to write chapters sidecar ${sidecarPath}:`, err);
    return false;
  }
}

/**
 * Updates only the `loudness` field in a book's metadata.json sidecar, preserving all other fields.
 */
function buildSidecarLoudnessPayload(
  existing: Record<string, unknown>,
  loudness: SidecarLoudness | null
): Record<string, unknown> {
  const payload: Record<string, unknown> = { ...existing };
  if (
    loudness !== null &&
    Number.isFinite(loudness.integratedLufs) &&
    Number.isFinite(loudness.truePeakDb)
  ) {
    payload['loudness'] = {
      integratedLufs: Math.round(loudness.integratedLufs * 100) / 100,
      truePeakDb: Math.round(loudness.truePeakDb * 100) / 100,
      lra:
        typeof loudness.lra === 'number' && Number.isFinite(loudness.lra)
          ? Math.round(loudness.lra * 100) / 100
          : null,
      analyzedAt: normalizeMatchTimestamp(loudness.analyzedAt),
    };
  } else {
    delete payload['loudness'];
  }
  return payload;
}

export function writeSidecarLoudness(
  sidecarPath: string,
  loudness: SidecarLoudness | null,
  options?: { allowCreateDir?: boolean }
): boolean {
  try {
    const existing = readExistingSidecarObjectForMerge(sidecarPath);
    const payload = buildSidecarLoudnessPayload(existing, loudness);
    writeFileAtomicSync(sidecarPath, `${JSON.stringify(payload, null, 2)}\n`, options);
    return true;
  } catch (err) {
    console.warn(`[sidecar] Failed to write loudness sidecar ${sidecarPath}:`, err);
    return false;
  }
}

export async function writeSidecarLoudnessAsync(
  sidecarPath: string,
  loudness: SidecarLoudness | null,
  options?: { allowCreateDir?: boolean }
): Promise<boolean> {
  try {
    const existing = await readExistingSidecarObjectForMergeAsync(sidecarPath);
    const payload = buildSidecarLoudnessPayload(existing, loudness);
    await writeFileAtomicAsync(sidecarPath, `${JSON.stringify(payload, null, 2)}\n`, options);
    return true;
  } catch (err) {
    console.warn(`[sidecar] Failed to write loudness sidecar ${sidecarPath}:`, err);
    return false;
  }
}
