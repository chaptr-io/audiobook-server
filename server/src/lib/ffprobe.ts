import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, extname } from 'node:path';
import { FFMPEG_FILE_PROTOCOL_ARGS } from './ffmpeg-safety';
import { readId3v2MultiValueTagsAsync } from './id3v2';
import { extractEmbeddedCoverBytes, inspectImageBytes } from './image-info';
import { MEDIA_PRIORITY_BACKGROUND, mediaSubprocessLimiter } from './media-concurrency';
import {
  parseDelimitedStringList,
  parseLooseBoolean,
  parsePublishedDateString,
} from './metadata-utils';
import { FFMPEG_SINGLE_THREAD_ARGS, killSubprocessWithEscalation } from './spawn-utils';

const MAX_COVER_DIMENSION = 2400;
const IMAGE_FILE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp']);
export const DEFAULT_FFPROBE_TIMEOUT_MS = 60_000;
export const DEFAULT_COVER_FFMPEG_TIMEOUT_MS = 45_000;
export const MAX_FFPROBE_STDOUT_BYTES = 16 * 1024 * 1024;
export const MAX_FFPROBE_STDERR_BYTES = 256 * 1024;

async function readBoundedUtf8Stream(
  stream: ReadableStream<Uint8Array> | number | undefined,
  maxBytes: number,
  options: { failOnExceed: boolean; label: string }
): Promise<string> {
  if (!stream || typeof stream === 'number') return '';
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let keptBytes = 0;
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      totalBytes += value.byteLength;
      if (options.failOnExceed && totalBytes > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new Error(
          `${options.label} exceeded maximum allowed output size (${maxBytes} bytes)`
        );
      }
      if (keptBytes < maxBytes) {
        const remaining = maxBytes - keptBytes;
        const slice = value.byteLength > remaining ? value.subarray(0, remaining) : value;
        chunks.push(slice);
        keptBytes += slice.byteLength;
      }
    }
  } finally {
    reader.releaseLock();
  }
  if (chunks.length === 0) return '';
  const merged = new Uint8Array(keptBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}

export function createAbortError(message = 'Operation aborted'): Error {
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

export function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError';
}

export interface ProbedChapter {
  index: number;
  title: string;
  startSec: number;
  endSec: number;
}

export interface ParsedSeriesEntry {
  name: string;
  sequence: string | null;
}

export interface ProbeResult {
  durationSec: number;
  codec: string | null;
  bitrate: number | null;
  channels?: number | null;
  channelLayout?: string | null;
  sampleRate?: number | null;
  title: string | null;
  subtitle: string | null;
  album: string | null;
  artist: string | null;
  albumArtist: string | null;
  narrator: string | null;
  series: string | null;
  seriesIndex: string | null;
  seriesList: ParsedSeriesEntry[];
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
  trackNumber: number | null;
  discNumber: number | null;
  hasEmbeddedCover: boolean;
  hasAudioStream?: boolean;
  hasVideoStream?: boolean;
  chapters: ProbedChapter[];
  rawTags: Record<string, string>;
}

export function isAudioOnlyMedia(
  probe: Pick<ProbeResult, 'hasAudioStream' | 'hasVideoStream'>
): boolean {
  return probe.hasAudioStream === true && probe.hasVideoStream !== true;
}

interface RawFfprobeOutput {
  format?: {
    duration?: string;
    bit_rate?: string;
    tags?: Record<string, string>;
  };
  streams?: Array<{
    codec_type?: string;
    codec_name?: string;
    bit_rate?: string;
    channels?: number;
    channel_layout?: string;
    sample_rate?: string;
    tags?: Record<string, string>;
    disposition?: {
      attached_pic?: number;
    };
  }>;
  chapters?: Array<{
    id?: number;
    start_time?: string;
    end_time?: string;
    tags?: Record<string, string>;
  }>;
}

function normalizeTags(tags?: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  if (!tags) return out;
  for (const [k, v] of Object.entries(tags)) {
    const trimmed = typeof v === 'string' ? v.trim() : '';
    if (trimmed) {
      out[k.toLowerCase()] = trimmed;
    }
  }
  return out;
}

function parseSlashNumber(val?: string): number | null {
  if (!val) return null;
  const match = val.match(/^(\d+)/);
  if (!match?.[1]) return null;
  const num = Number.parseInt(match[1], 10);
  return Number.isFinite(num) ? num : null;
}

function parseYear(val?: string): number | null {
  if (!val) return null;
  const match = val.match(/\b(1\d{3}|20\d{2})\b/);
  if (!match?.[1]) return null;
  return Number.parseInt(match[1], 10);
}

export interface ParsedTagMetadata {
  title: string | null;
  subtitle: string | null;
  album: string | null;
  artist: string | null;
  albumArtist: string | null;
  narrator: string | null;
  series: string | null;
  seriesIndex: string | null;
  seriesList: ParsedSeriesEntry[];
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
  trackNumber: number | null;
  discNumber: number | null;
}

const SERIES_HASH_RE = /^(.+?)\s*#\s*([^#\s]+)$/;
const SERIES_BOOK_RE = /^(.+?)(?:,\s*|\s+)(?:book|vol\.?|volume|part)\s*(\d+(?:\.\d+)?)$/i;

function normalizeSeriesSequence(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let seq = raw.trim();
  if (!seq) return null;
  // Strip total count from "1/3" movement tags
  const slashMatch = seq.match(/^(\d+(?:\.\d+)?)\s*\/\s*\d+$/);
  if (slashMatch?.[1]) {
    seq = slashMatch[1];
  }
  return seq.replace(/^#/, '').trim() || null;
}

function parseSingleSeriesLabel(
  raw: string,
  fallbackIndex?: string | null
): ParsedSeriesEntry | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  let name = trimmed;
  let sequence: string | null = null;

  // Handle "Series Name #1" or "Series Name, Book 2" embedded inside a series/grouping tag
  const hashMatch = trimmed.match(SERIES_HASH_RE);
  const bookMatch = trimmed.match(SERIES_BOOK_RE);
  if (hashMatch?.[1] && hashMatch[2]) {
    name = hashMatch[1].trim();
    sequence = normalizeSeriesSequence(hashMatch[2]);
  } else if (bookMatch?.[1] && bookMatch[2]) {
    name = bookMatch[1].trim();
    sequence = normalizeSeriesSequence(bookMatch[2]);
  }

  if (!name) return null;
  if (!sequence && fallbackIndex) {
    sequence = normalizeSeriesSequence(fallbackIndex);
  }
  return { name, sequence };
}

function dedupeParsedSeries(entries: ParsedSeriesEntry[]): ParsedSeriesEntry[] {
  const seen = new Set<string>();
  const out: ParsedSeriesEntry[] = [];
  for (const entry of entries) {
    const name = entry.name.trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push({ name, sequence: normalizeSeriesSequence(entry.sequence) });
    }
  }
  return out;
}

function parseSeriesListFromTags(tags: Record<string, string>): {
  series: string | null;
  seriesIndex: string | null;
  seriesList: ParsedSeriesEntry[];
} {
  // Parse embedded series & sequence tags (Audible/Libation/Tone/iTunes/Audiobookshelf/mp3tag)
  const explicitSeriesRaw =
    tags['series'] ??
    tags['movementname'] ??
    tags['mvnm'] ??
    tags['©mvn'] ??
    tags['album_series'] ??
    null;

  const explicitIndexRaw =
    tags['series-part'] ??
    tags['series_part'] ??
    tags['series_index'] ??
    tags['seriesindex'] ??
    tags['part'] ??
    tags['txxx:part'] ??
    tags['movement'] ??
    tags['mvin'] ??
    tags['©mvi'] ??
    null;

  const explicitIndex = normalizeSeriesSequence(explicitIndexRaw);

  const groupingRaw = tags['grouping'] ?? tags['contentgroup'] ?? tags['grp1'] ?? null;

  const parseGroupingEntries = (fallbackFirstIndex: string | null): ParsedSeriesEntry[] => {
    if (!groupingRaw) return [];
    const parts = groupingRaw
      .split(/;+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const entries: ParsedSeriesEntry[] = [];
    for (let i = 0; i < parts.length; i++) {
      const parsed = parseSingleSeriesLabel(parts[i]!, i === 0 ? fallbackFirstIndex : null);
      if (parsed) entries.push(parsed);
    }
    return dedupeParsedSeries(entries);
  };

  let seriesList: ParsedSeriesEntry[] = [];

  if (explicitSeriesRaw) {
    const explicitParts = explicitSeriesRaw
      .split(/;+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const explicitIndexParts = explicitIndexRaw?.includes(';')
      ? explicitIndexRaw.split(/;+/).map((s) => normalizeSeriesSequence(s))
      : null;
    const looksLikeMultiSeriesExplicit =
      explicitParts.length > 1 &&
      (explicitIndexParts !== null ||
        !explicitIndexRaw ||
        explicitParts.some((p) => SERIES_HASH_RE.test(p) || SERIES_BOOK_RE.test(p)) ||
        /;\s+/.test(explicitSeriesRaw));

    if (looksLikeMultiSeriesExplicit) {
      const parsed: ParsedSeriesEntry[] = [];
      for (let i = 0; i < explicitParts.length; i++) {
        const partFallback = explicitIndexParts
          ? (explicitIndexParts[i] ?? null)
          : i === 0
            ? explicitIndex
            : null;
        const entry = parseSingleSeriesLabel(explicitParts[i]!, partFallback);
        if (entry) parsed.push(entry);
      }
      seriesList = dedupeParsedSeries(parsed);
    } else {
      const primaryEntry = parseSingleSeriesLabel(explicitSeriesRaw, explicitIndex);
      if (primaryEntry) {
        // When grouping carries a semicolon-delimited series list that includes the primary
        // series (matching our embed format & Audiobookshelf convention), use all series from
        // grouping while ignoring unrelated iTunes grouping tags (e.g. "Audiobooks; Fiction").
        const groupingEntries = groupingRaw?.includes(';') ? parseGroupingEntries(null) : [];
        const primaryNameLower = primaryEntry.name.toLowerCase();
        if (
          groupingEntries.length > 1 &&
          groupingEntries.some((entry) => entry.name.toLowerCase() === primaryNameLower)
        ) {
          seriesList = dedupeParsedSeries(
            groupingEntries.map((entry) =>
              entry.name.toLowerCase() === primaryNameLower &&
              !entry.sequence &&
              primaryEntry.sequence
                ? { name: entry.name, sequence: primaryEntry.sequence }
                : entry
            )
          );
        } else {
          seriesList = [primaryEntry];
        }
      }
    }
  } else if (groupingRaw) {
    seriesList = parseGroupingEntries(explicitIndex);
  }

  return {
    series: seriesList[0]?.name ?? null,
    seriesIndex: seriesList.length > 0 ? (seriesList[0]?.sequence ?? null) : explicitIndex,
    seriesList,
  };
}

export function parseMetadataFromTags(
  rawOrNormalizedTags: Record<string, string>
): ParsedTagMetadata {
  const tags = normalizeTags(rawOrNormalizedTags);

  const { series: seriesName, seriesIndex, seriesList } = parseSeriesListFromTags(tags);

  const dateInfo = parsePublishedDateString(
    tags['date'] ?? tags['year'] ?? tags['published_date'] ?? tags['creation_time']
  );

  const genres = parseDelimitedStringList(tags['genre'] ?? tags['genres'], { allowSlash: true });
  const embeddedTags = parseDelimitedStringList(tags['tags'] ?? tags['keywords']);

  const explicitVal =
    parseLooseBoolean(
      tags['explicit'] ?? tags['itunesadvisory'] ?? tags['rtng'] ?? tags['advisory']
    ) ?? false;
  const abridgedVal = parseLooseBoolean(tags['abridged']) ?? false;

  return {
    title: tags['title'] ?? null,
    subtitle: tags['subtitle'] ?? tags['tit3'] ?? null,
    album: tags['album'] ?? null,
    artist: tags['artist'] ?? null,
    albumArtist: tags['album_artist'] ?? tags['albumartist'] ?? null,
    narrator: tags['narrator'] ?? tags['txxx:narrator'] ?? tags['composer'] ?? tags['©nrt'] ?? null,
    series: seriesName,
    seriesIndex,
    seriesList,
    publisher: tags['publisher'] ?? tags['©pub'] ?? tags['tpub'] ?? null,
    description: tags['description'] ?? tags['synopsis'] ?? tags['comment'] ?? null,
    publishedYear:
      dateInfo.publishedYear ?? parseYear(tags['date'] ?? tags['year'] ?? tags['creation_time']),
    publishedDate: dateInfo.publishedDate,
    genres,
    tags: embeddedTags,
    language: tags['language'] ?? tags['tlan'] ?? null,
    asin: tags['asin'] ?? tags['audible_asin'] ?? tags['cde_content_id'] ?? null,
    isbn: tags['isbn'] ?? null,
    explicit: explicitVal,
    abridged: abridgedVal,
    trackNumber: parseSlashNumber(tags['track']),
    discNumber: parseSlashNumber(tags['disc']),
  };
}

export async function probeAudioFile(
  filePath: string,
  signal?: AbortSignal,
  timeoutMs = DEFAULT_FFPROBE_TIMEOUT_MS
): Promise<ProbeResult> {
  if (signal?.aborted) {
    throw createAbortError('Audio probe cancelled');
  }

  const { stdout, stderr, exitCode, timedOut } = await mediaSubprocessLimiter.run(
    async () => {
      if (signal?.aborted) {
        throw createAbortError('Audio probe cancelled');
      }
      const proc = Bun.spawn(
        [
          'ffprobe',
          '-v',
          'error',
          ...FFMPEG_FILE_PROTOCOL_ARGS,
          '-print_format',
          'json',
          '-show_format',
          '-show_streams',
          '-show_chapters',
          filePath,
        ],
        {
          stdout: 'pipe',
          stderr: 'pipe',
        }
      );

      let timedOut = false;
      let clearKillEscalation: () => void = () => {};
      let terminated = false;
      const terminate = () => {
        if (!terminated) {
          terminated = true;
          clearKillEscalation = killSubprocessWithEscalation(proc);
        }
      };
      const onAbort = () => terminate();
      signal?.addEventListener('abort', onAbort, { once: true });
      if (signal?.aborted) terminate();

      const timeoutTimer =
        timeoutMs > 0
          ? setTimeout(() => {
              timedOut = true;
              terminate();
            }, timeoutMs)
          : null;
      timeoutTimer?.unref?.();

      try {
        const [outResult, errResult, code] = await Promise.allSettled([
          readBoundedUtf8Stream(proc.stdout, MAX_FFPROBE_STDOUT_BYTES, {
            failOnExceed: true,
            label: 'ffprobe stdout',
          }),
          readBoundedUtf8Stream(proc.stderr, MAX_FFPROBE_STDERR_BYTES, {
            failOnExceed: false,
            label: 'ffprobe stderr',
          }),
          proc.exited,
        ]);
        if (outResult.status === 'rejected') {
          terminate();
          await proc.exited.catch(() => {});
          throw outResult.reason;
        }
        return {
          stdout: outResult.value,
          stderr: errResult.status === 'fulfilled' ? errResult.value : '',
          exitCode: code.status === 'fulfilled' ? code.value : -1,
          timedOut,
        };
      } finally {
        if (timeoutTimer) clearTimeout(timeoutTimer);
        clearKillEscalation();
        signal?.removeEventListener('abort', onAbort);
      }
    },
    signal,
    MEDIA_PRIORITY_BACKGROUND
  );

  if (signal?.aborted) {
    throw createAbortError('Audio probe cancelled');
  }
  if (timedOut) {
    throw new Error(`ffprobe timed out after ${timeoutMs}ms for ${filePath}`);
  }

  if (exitCode !== 0) {
    throw new Error(`ffprobe failed for ${filePath} (exit ${exitCode}): ${stderr.trim()}`);
  }

  const parsed = JSON.parse(stdout) as RawFfprobeOutput;
  const format = parsed.format ?? {};
  const streams = parsed.streams ?? [];

  const audioStream = streams.find((s) => s.codec_type === 'audio');
  // Merge audio stream tags (used by Ogg/Opus Vorbis comments) underneath format tags
  const streamTags = normalizeTags(audioStream?.tags);
  if (streamTags['language']?.toLowerCase() === 'und') {
    delete streamTags['language'];
  }
  const tags: Record<string, string> = {
    ...streamTags,
    ...normalizeTags(format.tags),
  };
  const rawTags: Record<string, string> = {};
  for (const [k, v] of Object.entries(audioStream?.tags ?? {})) {
    if (typeof v === 'string' && v.trim() !== '') {
      if (k.toLowerCase() === 'language' && v.trim().toLowerCase() === 'und') continue;
      rawTags[k] = v;
    }
  }
  for (const [k, v] of Object.entries(format.tags ?? {})) {
    if (typeof v === 'string' && v.trim() !== '') {
      rawTags[k] = v;
    }
  }

  // ffprobe truncates null-separated ID3v2.4 multi-value text frames (e.g. TXXX TAGS, TCON genre)
  // at the first \0 byte. Recover complete multi-value frames directly from the ID3v2 header.
  if (audioStream?.codec_name === 'mp3' || extname(filePath).toLowerCase() === '.mp3') {
    const id3Multi = await readId3v2MultiValueTagsAsync(filePath);
    if (id3Multi.length > 0) {
      const rawKeyByLower = new Map<string, string>();
      for (const k of Object.keys(rawTags)) {
        rawKeyByLower.set(k.toLowerCase(), k);
      }
      for (const entry of id3Multi) {
        const joined = entry.values.join('; ');
        let matchedRawKey: string | undefined;
        for (const lowerKey of entry.candidateLowerKeys) {
          if (lowerKey in tags) {
            tags[lowerKey] = joined;
          }
          if (!matchedRawKey) {
            matchedRawKey = rawKeyByLower.get(lowerKey);
          }
        }
        const primaryLower = entry.candidateLowerKeys[0];
        if (primaryLower && !(primaryLower in tags)) {
          tags[primaryLower] = joined;
        }
        const rawKey = matchedRawKey ?? entry.defaultKey;
        rawTags[rawKey] = joined;
        rawKeyByLower.set(rawKey.toLowerCase(), rawKey);
      }
    }
  }

  const hasEmbeddedCover = streams.some(
    (s) =>
      s.disposition?.attached_pic === 1 ||
      (s.codec_type === 'video' &&
        (s.codec_name === 'mjpeg' || s.codec_name === 'png' || s.codec_name === 'webp'))
  );
  const hasAudioStream = Boolean(audioStream);
  const hasVideoStream = streams.some(
    (s) =>
      s.codec_type === 'video' &&
      s.disposition?.attached_pic !== 1 &&
      s.codec_name !== 'mjpeg' &&
      s.codec_name !== 'png' &&
      s.codec_name !== 'webp'
  );

  const durationRaw = Number.parseFloat(format.duration ?? '0');
  const durationSec = Number.isFinite(durationRaw) && durationRaw >= 0 ? durationRaw : 0;

  const bitrateRaw = Number.parseInt(audioStream?.bit_rate ?? format.bit_rate ?? '', 10);
  const bitrate = Number.isFinite(bitrateRaw) && bitrateRaw > 0 ? bitrateRaw : null;

  const chapters: ProbedChapter[] = (parsed.chapters ?? []).map((ch, idx) => {
    const chTags = normalizeTags(ch.tags);
    const start = Number.parseFloat(ch.start_time ?? '0');
    const end = Number.parseFloat(ch.end_time ?? '0');
    return {
      index: idx,
      title: chTags['title'] ?? `Chapter ${idx + 1}`,
      startSec: Number.isFinite(start) ? start : 0,
      endSec: Number.isFinite(end) ? end : 0,
    };
  });

  const parsedMeta = parseMetadataFromTags(tags);

  return {
    durationSec,
    codec: audioStream?.codec_name ?? null,
    bitrate,
    channels:
      typeof audioStream?.channels === 'number' && Number.isFinite(audioStream.channels)
        ? audioStream.channels
        : null,
    channelLayout:
      typeof audioStream?.channel_layout === 'string' && audioStream.channel_layout.trim() !== ''
        ? audioStream.channel_layout.trim()
        : null,
    sampleRate: audioStream?.sample_rate ? Number(audioStream.sample_rate) || null : null,
    ...parsedMeta,
    hasEmbeddedCover,
    hasAudioStream,
    hasVideoStream,
    chapters,
    rawTags,
  };
}

/**
 * Extracts embedded cover art from an audio file OR caches an external image file.
 * Preserves exact original bytes untouched when the image is already JPEG/PNG/WebP
 * at <= 2400x2400 (so Database, Sidecar, and Embedded Audio File covers stay byte-identical),
 * and downscales with ffmpeg only if larger than 2400x2400 or in an uncommon format.
 */
export async function extractAndResizeCover(
  sourcePath: string,
  outputJpgPath: string,
  signal?: AbortSignal,
  preExtractedBytes?: Uint8Array | null,
  timeoutMs = DEFAULT_COVER_FFMPEG_TIMEOUT_MS
): Promise<boolean> {
  if (signal?.aborted) {
    throw createAbortError('Cover extraction cancelled');
  }

  mkdirSync(dirname(outputJpgPath), { recursive: true });

  const ext = extname(sourcePath).toLowerCase();
  let rawBytes: Uint8Array | null = preExtractedBytes ?? null;
  try {
    if (!rawBytes) {
      if (IMAGE_FILE_EXTENSIONS.has(ext)) {
        rawBytes = new Uint8Array(await readFile(sourcePath));
      } else {
        rawBytes = await extractEmbeddedCoverBytes(sourcePath, signal);
      }
    }

    if (signal?.aborted) {
      throw createAbortError('Cover extraction cancelled');
    }

    if (rawBytes && rawBytes.byteLength > 0) {
      const meta = inspectImageBytes(rawBytes);
      const isWebSafe =
        meta.mimeType === 'image/jpeg' ||
        meta.mimeType === 'image/png' ||
        meta.mimeType === 'image/webp';
      if (
        isWebSafe &&
        meta.width !== null &&
        meta.height !== null &&
        meta.width <= MAX_COVER_DIMENSION &&
        meta.height <= MAX_COVER_DIMENSION
      ) {
        if (signal?.aborted) {
          throw createAbortError('Cover extraction cancelled');
        }
        const fastTmp = `${outputJpgPath}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
        try {
          writeFileSync(fastTmp, rawBytes);
          renameSync(fastTmp, outputJpgPath);
        } catch (writeErr) {
          rmSync(fastTmp, { force: true });
          throw writeErr;
        }
        return true;
      }
    }
  } catch (err) {
    if (isAbortError(err) || signal?.aborted) {
      throw createAbortError('Cover extraction cancelled');
    }
    rawBytes = null;
    // Fall through to ffmpeg extraction/resize
  }

  if (signal?.aborted) {
    throw createAbortError('Cover extraction cancelled');
  }

  const tmpBase = `${outputJpgPath}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
  const tmpPath = `${tmpBase}.jpg`;
  let localSrcPath: string | null = null;
  let ffmpegInputPath = sourcePath;

  // When raw image bytes were already read/extracted (e.g. from an SMB share or MP4/ID3 header),
  // resize them from a local temp file instead of re-reading the media file over SMB.
  if (rawBytes && rawBytes.byteLength > 0) {
    localSrcPath = `${tmpBase}.src`;
    try {
      writeFileSync(localSrcPath, rawBytes);
      ffmpegInputPath = localSrcPath;
    } catch {
      rmSync(localSrcPath, { force: true });
      localSrcPath = null;
      ffmpegInputPath = sourcePath;
    }
  }

  let renamedTmp = false;
  let exitCode: number;
  let timedOut = false;
  try {
    try {
      const spawnRes = await mediaSubprocessLimiter.run(
        async () => {
          if (signal?.aborted) {
            throw createAbortError('Cover extraction cancelled');
          }
          const proc = Bun.spawn(
            [
              'ffmpeg',
              '-nostdin',
              '-y',
              '-v',
              'error',
              ...FFMPEG_SINGLE_THREAD_ARGS,
              ...FFMPEG_FILE_PROTOCOL_ARGS,
              '-i',
              ffmpegInputPath,
              '-map',
              '0:v:0',
              '-an',
              '-frames:v',
              '1',
              '-vf',
              `scale='min(${MAX_COVER_DIMENSION},iw)':'min(${MAX_COVER_DIMENSION},ih)':force_original_aspect_ratio=decrease`,
              '-q:v',
              '2',
              tmpPath,
            ],
            {
              stdout: 'ignore',
              stderr: 'ignore',
            }
          );

          let localTimedOut = false;
          let clearKillEscalation: () => void = () => {};
          let terminated = false;
          const terminate = () => {
            if (!terminated) {
              terminated = true;
              clearKillEscalation = killSubprocessWithEscalation(proc);
            }
          };
          const onAbort = () => terminate();
          signal?.addEventListener('abort', onAbort, { once: true });
          if (signal?.aborted) terminate();

          const timeoutTimer =
            timeoutMs > 0
              ? setTimeout(() => {
                  localTimedOut = true;
                  terminate();
                }, timeoutMs)
              : null;
          timeoutTimer?.unref?.();

          try {
            const code = await proc.exited;
            return { exitCode: code, timedOut: localTimedOut };
          } finally {
            if (timeoutTimer) clearTimeout(timeoutTimer);
            clearKillEscalation();
            signal?.removeEventListener('abort', onAbort);
          }
        },
        signal,
        MEDIA_PRIORITY_BACKGROUND
      );
      exitCode = spawnRes.exitCode;
      timedOut = spawnRes.timedOut;
    } finally {
      if (localSrcPath) {
        rmSync(localSrcPath, { force: true });
      }
    }

    if (signal?.aborted) {
      throw createAbortError('Cover extraction cancelled');
    }

    if (timedOut || exitCode !== 0) {
      return false;
    }

    const outFile = Bun.file(tmpPath);
    const ok = (await outFile.exists()) && outFile.size > 0;
    if (!ok) {
      return false;
    }

    if (signal?.aborted) {
      throw createAbortError('Cover extraction cancelled');
    }

    renameSync(tmpPath, outputJpgPath);
    renamedTmp = true;
    return true;
  } finally {
    if (!renamedTmp) {
      rmSync(tmpPath, { force: true });
    }
  }
}
