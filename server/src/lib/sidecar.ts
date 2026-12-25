import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { imageExtFromMime, inspectImageBytes } from './image-info';
import {
  type MatchMethod,
  normalizeMatchMethod,
  normalizeMatchSource,
  normalizeMatchTimestamp,
} from './match-status';
import {
  parseDelimitedStringList,
  parseLooseBoolean,
  parsePublishedDateString,
} from './metadata-utils';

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
  matchedSource?: string | null;
  matchedMethod?: MatchMethod | null;
  matchedAt?: string | null;
  audioTranscript?: string | null;
  loudness?: SidecarLoudness;
  chapters?: SidecarChapterEntry[];
}

import { AUDIO_EXTENSIONS } from './audio-formats';
import { isInsideRoot } from './path-safety';
import { isStandaloneFileBook } from './series-folder';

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

  const ext = extname(bookRelativePath).toLowerCase();
  const isFileBook =
    AUDIO_EXTENSIONS.has(ext) && isStandaloneFileBook(bookRelativePath, { absBookPath });

  if (isFileBook) {
    const dir = dirname(absBookPath);
    const stem = basename(absBookPath, extname(absBookPath));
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

  const ext = extname(bookRelativePath).toLowerCase();
  const isFileBook =
    AUDIO_EXTENSIONS.has(ext) && isStandaloneFileBook(bookRelativePath, { absBookPath });

  if (isFileBook) {
    const dir = dirname(absBookPath);
    const stem = basename(absBookPath, extname(absBookPath));
    const candidate = join(dir, `${stem}${imageExt}`);
    return isInsideRoot(audiobooksDir, candidate) ? candidate : null;
  }

  const candidate = join(absBookPath, `cover${imageExt}`);
  return isInsideRoot(audiobooksDir, candidate) ? candidate : null;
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
 * Writes a sidecar cover image alongside a book, removes stale alternate-extension
 * sidecar covers, and (when `cachedCoverPath` is provided) syncs the cached cover's
 * mtime so the next library scan will not redundantly refresh the cover.
 */
function writeFileAtomicSync(targetPath: string, data: string | Uint8Array): void {
  const dir = dirname(targetPath);
  mkdirSync(dir, { recursive: true });
  const tmpPath = join(
    dir,
    `.${basename(targetPath)}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`
  );
  try {
    if (typeof data === 'string') {
      writeFileSync(tmpPath, data, 'utf8');
    } else {
      writeFileSync(tmpPath, data);
    }
    renameSync(tmpPath, targetPath);
  } catch (err) {
    try {
      rmSync(tmpPath, { force: true });
    } catch {
      // ignore temp cleanup failure
    }
    throw err;
  }
}

export function writeSidecarCover(
  audiobooksDir: string,
  bookRelativePath: string,
  imageExt: SidecarCoverExtension,
  bytes: Uint8Array,
  cachedCoverPath?: string
): string | null {
  const sidecarCoverPath = resolveSidecarCoverPath(audiobooksDir, bookRelativePath, imageExt);
  if (!sidecarCoverPath) {
    return null;
  }

  try {
    writeFileAtomicSync(sidecarCoverPath, bytes);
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
  } catch {
    return null;
  }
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
}): string | null {
  const { audiobooksDir, bookRelativePath, rawBytes, cachedCoverPath } = params;
  const cachedPath = cachedCoverPath ?? undefined;

  if (rawBytes && rawBytes.byteLength > 0) {
    const imgMeta = inspectImageBytes(rawBytes);
    const ext = imageExtFromMime(imgMeta.mimeType);
    if (ext) {
      return writeSidecarCover(audiobooksDir, bookRelativePath, ext, rawBytes, cachedPath);
    }
  }

  if (cachedPath && existsSync(cachedPath)) {
    try {
      const cachedBytes = readFileSync(cachedPath);
      if (cachedBytes.byteLength > 0) {
        const imgMeta = inspectImageBytes(cachedBytes);
        const ext = imageExtFromMime(imgMeta.mimeType) ?? '.jpg';
        return writeSidecarCover(audiobooksDir, bookRelativePath, ext, cachedBytes, cachedPath);
      }
    } catch {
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

function parseNameList(val: unknown): string[] | undefined {
  if (typeof val === 'string') {
    const parts = val
      .split(/[,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    return parts.length > 0 ? parts : undefined;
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
    return items.length > 0 ? items : undefined;
  }
  return undefined;
}

function parseSingleSeriesString(input: string, fallbackIndex?: string): SidecarSeriesEntry | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const hashMatch = trimmed.match(/^(.+?)\s*#\s*([^#\s]+)$/);
  if (hashMatch?.[1] && hashMatch[2]) {
    return {
      name: hashMatch[1].trim(),
      sequence: fallbackIndex ?? hashMatch[2].trim(),
    };
  }
  return { name: trimmed, sequence: fallbackIndex ?? null };
}

function parseSeriesList(rawSeries: unknown, rawIndex: unknown): SidecarSeriesEntry[] | undefined {
  let explicitIndex: string | undefined;
  if (typeof rawIndex === 'number' && Number.isFinite(rawIndex)) {
    explicitIndex = String(rawIndex);
  } else if (typeof rawIndex === 'string') {
    explicitIndex = cleanString(rawIndex);
  }

  if (typeof rawSeries === 'string') {
    const entry = parseSingleSeriesString(rawSeries, explicitIndex);
    return entry ? [entry] : undefined;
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
    return entries.length > 0 ? entries : undefined;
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

function parseSidecarMetadataJson(rawText: string): SidecarMetadata | null {
  try {
    const parsed = JSON.parse(rawText) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }

    const title = cleanString(parsed['title']);
    const subtitle = cleanString(parsed['subtitle']);
    const authors = parseNameList(parsed['authors'] ?? parsed['author']);
    const narrators = parseNameList(parsed['narrators'] ?? parsed['narrator']);
    const seriesList = parseSeriesList(
      parsed['seriesList'] ?? parsed['series'],
      parsed['seriesIndex'] ?? parsed['seriesSequence'] ?? parsed['sequence']
    );
    const publisher = cleanString(parsed['publisher']);
    const description = cleanString(parsed['description'] ?? parsed['synopsis']);

    const rawPubDate = cleanString(
      parsed['publishedDate'] ?? parsed['published_date'] ?? parsed['releaseDate']
    );
    const parsedDateInfo = parsePublishedDateString(rawPubDate);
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

    const language = cleanString(parsed['language']);
    const asin = cleanString(parsed['asin']);
    const isbn = cleanString(parsed['isbn']);
    const explicit = parseLooseBoolean(parsed['explicit']);
    const abridged = parseLooseBoolean(parsed['abridged']);
    const matchedSource = normalizeMatchSource(parsed['matchedSource'] ?? parsed['matched_source']);
    const matchedMethod = normalizeMatchMethod(parsed['matchedMethod'] ?? parsed['matched_method']);
    const matchedAt = normalizeMatchTimestamp(parsed['matchedAt'] ?? parsed['matched_at']);
    const audioTranscript = cleanString(parsed['audioTranscript'] ?? parsed['audio_transcript']);
    const loudness = parseSidecarLoudness(parsed['loudness']);
    const chapters = parseSidecarChapters(parsed['chapters']);

    const result: SidecarMetadata = {};
    if (title !== undefined) result.title = title;
    if (subtitle !== undefined) result.subtitle = subtitle;
    if (authors !== undefined) {
      result.authors = authors;
      result.author = authors.join(', ');
    }
    if (narrators !== undefined) {
      result.narrators = narrators;
      result.narrator = narrators.join(', ');
    }
    if (seriesList !== undefined) {
      result.seriesList = seriesList;
      result.series = seriesList[0]?.name ?? null;
      result.seriesIndex = seriesList[0]?.sequence ?? null;
    }
    if (publisher !== undefined) result.publisher = publisher;
    if (description !== undefined) result.description = description;
    if (publishedYear !== undefined) result.publishedYear = publishedYear;
    if (publishedDate !== undefined) result.publishedDate = publishedDate;
    if (genres !== undefined) result.genres = genres;
    if (tags !== undefined) result.tags = tags;
    if (language !== undefined) result.language = language;
    if (asin !== undefined) result.asin = asin;
    if (isbn !== undefined) result.isbn = isbn;
    if (explicit !== undefined) result.explicit = explicit;
    if (abridged !== undefined) result.abridged = abridged;
    if (matchedSource !== null) result.matchedSource = matchedSource;
    if (matchedMethod !== null) result.matchedMethod = matchedMethod;
    if (matchedAt !== null) result.matchedAt = matchedAt;
    if (audioTranscript !== undefined) result.audioTranscript = audioTranscript;
    if (loudness !== undefined) result.loudness = loudness;
    if (chapters !== undefined) result.chapters = chapters;

    return result;
  } catch {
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
    return parseSidecarMetadataJson(rawText);
  } catch {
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
    return parseSidecarMetadataJson(rawText);
  } catch {
    return null;
  }
}

/**
 * Writes clean, portable metadata.json alongside the audiobook.
 * Always writes `series` as a string array (e.g. `["Series #1"]` or `[]`)
 * for Audiobookshelf compatibility.
 */
export function writeSidecarMetadata(
  sidecarPath: string,
  data: {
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
    matchedSource?: string | null;
    matchedMethod?: string | null;
    matchedAt?: string | null;
    audioTranscript?: string | null;
    loudness?: SidecarLoudness | null;
    chapters?: SidecarChapterEntry[];
  }
): boolean {
  try {
    mkdirSync(dirname(sidecarPath), { recursive: true });

    let existing: Record<string, unknown> = {};
    if (existsSync(sidecarPath)) {
      try {
        const parsed = JSON.parse(readFileSync(sidecarPath, 'utf8')) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          existing = parsed as Record<string, unknown>;
        }
      } catch {
        // Ignore malformed existing file
      }
    }

    const seriesEntries =
      data.seriesList !== undefined
        ? data.seriesList
        : data.series
          ? [{ name: data.series, sequence: data.seriesIndex }]
          : [];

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
    };

    delete payload['authors'];
    delete payload['narrators'];
    delete payload['seriesList'];
    delete payload['seriesIndex'];
    delete payload['seriesSequence'];
    delete payload['sequence'];
    delete payload['genre'];

    if (data.audioTranscript !== undefined) {
      delete payload['audio_transcript'];
      const cleanedTranscript = cleanString(data.audioTranscript);
      if (cleanedTranscript) {
        payload['audioTranscript'] = cleanedTranscript;
      } else {
        delete payload['audioTranscript'];
      }
    }

    const hasExplicitMatchArgs =
      data.matchedSource !== undefined ||
      data.matchedMethod !== undefined ||
      data.matchedAt !== undefined;
    if (hasExplicitMatchArgs) {
      delete payload['matched_source'];
      delete payload['matched_method'];
      delete payload['matched_at'];

      const nextMatchedSource = normalizeMatchSource(data.matchedSource);
      const nextMatchedMethod = normalizeMatchMethod(data.matchedMethod);
      const nextMatchedAt = normalizeMatchTimestamp(data.matchedAt);

      if (nextMatchedSource || nextMatchedAt) {
        if (nextMatchedSource) payload['matchedSource'] = nextMatchedSource;
        else delete payload['matchedSource'];
        if (nextMatchedMethod) payload['matchedMethod'] = nextMatchedMethod;
        else delete payload['matchedMethod'];
        if (nextMatchedAt) payload['matchedAt'] = nextMatchedAt;
        else delete payload['matchedAt'];
      } else {
        delete payload['matchedSource'];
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
      payload['chapters'] = data.chapters;
    }

    writeFileAtomicSync(sidecarPath, `${JSON.stringify(payload, null, 2)}\n`);
    return true;
  } catch {
    return false;
  }
}

/**
 * Updates only the `chapters` field in a book's metadata.json sidecar, preserving all other fields.
 */
export function writeSidecarChapters(
  sidecarPath: string,
  chapters: SidecarChapterEntry[]
): boolean {
  try {
    mkdirSync(dirname(sidecarPath), { recursive: true });
    let existing: Record<string, unknown> = {};
    if (existsSync(sidecarPath)) {
      try {
        const parsed = JSON.parse(readFileSync(sidecarPath, 'utf8')) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          existing = parsed as Record<string, unknown>;
        }
      } catch {
        // Ignore malformed existing file
      }
    }
    const payload: Record<string, unknown> = {
      ...existing,
      chapters: chapters.map((ch) => ({
        title: ch.title,
        startSec: Math.round(ch.startSec * 1000) / 1000,
        endSec: Math.round(ch.endSec * 1000) / 1000,
      })),
    };
    writeFileAtomicSync(sidecarPath, `${JSON.stringify(payload, null, 2)}\n`);
    return true;
  } catch {
    return false;
  }
}

/**
 * Updates only the `loudness` field in a book's metadata.json sidecar, preserving all other fields.
 */
export function writeSidecarLoudness(
  sidecarPath: string,
  loudness: SidecarLoudness | null
): boolean {
  try {
    mkdirSync(dirname(sidecarPath), { recursive: true });
    let existing: Record<string, unknown> = {};
    if (existsSync(sidecarPath)) {
      try {
        const parsed = JSON.parse(readFileSync(sidecarPath, 'utf8')) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          existing = parsed as Record<string, unknown>;
        }
      } catch {
        // Ignore malformed existing file
      }
    }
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
    writeFileAtomicSync(sidecarPath, `${JSON.stringify(payload, null, 2)}\n`);
    return true;
  } catch {
    return false;
  }
}
