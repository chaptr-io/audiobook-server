import { extname } from 'node:path';
import { parseFile } from 'music-metadata';
import {
  createAbortError,
  isAbortError,
  type ProbeResult,
  parseMetadataFromTags,
  probeAudioFile,
} from './ffprobe';
import { readId3v2MetadataAsync } from './id3v2';
import { extractEmbeddedCoverBytes } from './image-info';

/**
 * Shared async MP3 ID3v2 fast-path + `probeAudioFile` fallback used when inspecting or
 * importing metadata from an existing scanned track.
 */
export async function probeTrackWithId3FastPath(params: {
  absTrackPath: string;
  track: { durationSec: number; codec: string | null; bitrate: number | null };
  includeCover: boolean;
  signal?: AbortSignal;
}): Promise<{ probed: ProbeResult; embeddedCoverBytes: Uint8Array | null }> {
  const { absTrackPath, track, includeCover, signal } = params;
  const isMp3 =
    extname(absTrackPath).toLowerCase() === '.mp3' || track.codec?.toLowerCase() === 'mp3';

  if (isMp3) {
    const id3 = await readId3v2MetadataAsync(absTrackPath, { includeCover });
    if (signal?.aborted) {
      throw createAbortError('Audio probe cancelled');
    }
    const hasMeaningfulId3 =
      id3 !== null &&
      !id3.hasUnsupportedFrame &&
      (id3.hasEmbeddedCover ||
        id3.chapters.length > 0 ||
        Object.keys(id3.rawTags).some((k) => k.toLowerCase() !== 'encoder'));

    if (hasMeaningfulId3 && id3) {
      const parsedMeta = parseMetadataFromTags(id3.rawTags);
      return {
        probed: {
          durationSec: track.durationSec,
          codec: track.codec ?? 'mp3',
          bitrate: track.bitrate ?? null,
          ...parsedMeta,
          hasEmbeddedCover: id3.hasEmbeddedCover,
          chapters: id3.chapters,
          rawTags: id3.rawTags,
        },
        embeddedCoverBytes: includeCover ? id3.coverBytes : null,
      };
    }
  }

  const probed = await probeAudioFile(absTrackPath, signal);
  if (signal?.aborted) {
    throw createAbortError('Audio probe cancelled');
  }
  const embeddedCoverBytes =
    includeCover && probed.hasEmbeddedCover
      ? await extractEmbeddedCoverBytes(absTrackPath, signal)
      : null;
  return { probed, embeddedCoverBytes };
}

function stringifyNativeValue(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed || null;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if (typeof obj.text === 'string' && obj.text.trim()) {
      return obj.text.trim();
    }
    if (typeof obj.description === 'string' && typeof obj.value === 'string' && obj.value.trim()) {
      return obj.value.trim();
    }
  }
  return null;
}

/**
 * Fast in-process MP3 probing using music-metadata to avoid spawning an ffprobe
 * subprocess for every track in multi-file MP3 audiobooks.
 *
 * Returns null if the file is not an MP3, duration cannot be reliably determined,
 * or parsing fails—signaling the caller to fall back to ffprobe.
 */
export async function probeMp3InProcess(
  filePath: string,
  signal?: AbortSignal
): Promise<ProbeResult | null> {
  if (extname(filePath).toLowerCase() !== '.mp3') {
    return null;
  }
  if (signal?.aborted) {
    throw createAbortError('MP3 probe cancelled');
  }

  try {
    let meta = await parseFile(filePath, {
      duration: false,
      skipCovers: true,
      skipPostHeaders: true,
    });

    if (signal?.aborted) {
      throw createAbortError('MP3 probe cancelled');
    }

    // Fall back to reading post-headers (ID3v1/APE) only when no leading tags (e.g. ID3v2) were found
    if (Object.keys(meta.native).length === 0) {
      meta = await parseFile(filePath, {
        duration: false,
        skipCovers: true,
        skipPostHeaders: false,
      });

      if (signal?.aborted) {
        throw createAbortError('MP3 probe cancelled');
      }
    }

    const durationSec =
      typeof meta.format.duration === 'number' &&
      Number.isFinite(meta.format.duration) &&
      meta.format.duration > 0
        ? meta.format.duration
        : 0;

    if (durationSec <= 0) {
      return null;
    }

    const rawTags: Record<string, string> = {};
    const common = meta.common as unknown as Record<string, unknown>;

    const str = (v: unknown): string | null =>
      typeof v === 'string' && v.trim() ? v.trim() : null;
    const strList = (v: unknown): string | null => {
      if (Array.isArray(v)) {
        const items = v.map((x) => str(x)).filter((x): x is string => Boolean(x));
        return items.length > 0 ? items.join('; ') : null;
      }
      return str(v);
    };

    const title = str(common.title);
    if (title) rawTags['title'] = title;
    const album = str(common.album);
    if (album) rawTags['album'] = album;
    const artist = str(common.artist);
    if (artist) rawTags['artist'] = artist;
    const albumArtist = str(common.albumArtist ?? common.albumartist);
    if (albumArtist) rawTags['album_artist'] = albumArtist;
    const composer = strList(common.composers ?? common.composer);
    if (composer) rawTags['composer'] = composer;
    const grouping = str(common.grouping);
    if (grouping) rawTags['grouping'] = grouping;
    const publisher = strList(common.labels ?? common.label);
    if (publisher) rawTags['publisher'] = publisher;
    if (typeof common.year === 'number' && Number.isFinite(common.year)) {
      rawTags['date'] = String(common.year);
    }
    const dateStr = str(common.date);
    if (dateStr) rawTags['date'] = dateStr;
    const language = str(common.language);
    if (language) rawTags['language'] = language;
    const genre = strList(common.genres ?? common.genre);
    if (genre) rawTags['genre'] = genre;

    const trackObj = common.track as { no?: number | null; of?: number | null } | undefined;
    if (trackObj?.no) {
      rawTags['track'] = trackObj.of ? `${trackObj.no}/${trackObj.of}` : String(trackObj.no);
    } else if (typeof common.trackNumber === 'number' && Number.isFinite(common.trackNumber)) {
      rawTags['track'] = String(common.trackNumber);
    }

    const diskObj = (common.disk ?? common.disc) as
      | { no?: number | null; of?: number | null }
      | undefined;
    if (diskObj?.no) {
      rawTags['disc'] = diskObj.of ? `${diskObj.no}/${diskObj.of}` : String(diskObj.no);
    } else if (typeof common.discNumber === 'number' && Number.isFinite(common.discNumber)) {
      rawTags['disc'] = String(common.discNumber);
    }

    const commentsRaw = common.comments ?? common.comment;
    if (Array.isArray(commentsRaw)) {
      const firstComment = commentsRaw
        .map((c: unknown) =>
          typeof c === 'string'
            ? c.trim()
            : c && typeof c === 'object' && typeof (c as { text?: unknown }).text === 'string'
              ? (c as { text: string }).text.trim()
              : ''
        )
        .find((t: string) => t.length > 0);
      if (firstComment) rawTags['comment'] = firstComment;
    }

    const movementName = str(common.movementName ?? common.movement);
    if (movementName) rawTags['movementname'] = movementName;
    const movementIndex = common.movementIndex as { no?: number | null } | number | undefined;
    if (typeof movementIndex === 'number' && Number.isFinite(movementIndex)) {
      rawTags['movement'] = String(movementIndex);
    } else if (movementIndex && typeof movementIndex === 'object' && movementIndex.no) {
      rawTags['movement'] = String(movementIndex.no);
    }

    // Harvest native TXXX / custom ID3 frames (e.g. series, series-part, narrator, asin, isbn, subtitle)
    for (const frames of Object.values(meta.native)) {
      for (const frame of frames) {
        const id = frame.id;
        if (id.startsWith('TXXX:')) {
          const key = id.slice(5).trim().toLowerCase();
          const val = stringifyNativeValue(frame.value);
          if (key && val && !rawTags[key]) {
            rawTags[key] = val;
          }
        } else if (id === 'TIT3') {
          const val = stringifyNativeValue(frame.value);
          if (val && !rawTags['subtitle']) rawTags['subtitle'] = val;
        } else if (id === 'TPUB') {
          const val = stringifyNativeValue(frame.value);
          if (val && !rawTags['publisher']) rawTags['publisher'] = val;
        }
      }
    }

    // Preserve multi-value ID3v2.3/2.4 frames and detect embedded cover presence without
    // allocating full APIC image buffers during parseFile().
    let hasEmbeddedCover = false;
    const hasId3v2 =
      'ID3v2.2' in meta.native || 'ID3v2.3' in meta.native || 'ID3v2.4' in meta.native;
    let id3Chapters: ProbeResult['chapters'] = [];
    if (hasId3v2) {
      const id3Meta = await readId3v2MetadataAsync(filePath, { includeCover: false }).catch(
        () => null
      );
      if (id3Meta) {
        hasEmbeddedCover = id3Meta.hasEmbeddedCover;
        if (id3Meta.chapters.length > 0) {
          id3Chapters = id3Meta.chapters;
        }
        // Merge full ID3v2.3/2.4 multi-value tags (already genre-resolved) without re-opening the file.
        for (const [k, v] of Object.entries(id3Meta.rawTags)) {
          if (!v) continue;
          const lower = k.toLowerCase();
          if (v.includes('; ') || !rawTags[lower]) {
            rawTags[lower] = v;
          }
        }
      }
    }

    const parsedMeta = parseMetadataFromTags(rawTags);
    const bitrate =
      typeof meta.format.bitrate === 'number' && Number.isFinite(meta.format.bitrate)
        ? Math.round(meta.format.bitrate)
        : null;
    const channels =
      typeof meta.format.numberOfChannels === 'number' &&
      Number.isFinite(meta.format.numberOfChannels) &&
      meta.format.numberOfChannels > 0
        ? Math.round(meta.format.numberOfChannels)
        : null;
    const channelLayout =
      channels === 1
        ? 'mono'
        : channels === 2
          ? 'stereo'
          : channels !== null
            ? `${channels} channels`
            : null;
    const sampleRate =
      typeof meta.format.sampleRate === 'number' &&
      Number.isFinite(meta.format.sampleRate) &&
      meta.format.sampleRate > 0
        ? Math.round(meta.format.sampleRate)
        : null;

    return {
      durationSec,
      codec:
        meta.format.codec?.toLowerCase().includes('mp3') ||
        meta.format.codec?.toLowerCase().includes('mpeg')
          ? 'mp3'
          : (meta.format.codec?.toLowerCase() ?? 'mp3'),
      bitrate,
      channels,
      channelLayout,
      sampleRate,
      ...parsedMeta,
      hasEmbeddedCover,
      hasAudioStream: true,
      hasVideoStream: false,
      chapters: id3Chapters,
      rawTags,
    };
  } catch (err) {
    if (isAbortError(err) || signal?.aborted) {
      throw createAbortError('MP3 probe cancelled');
    }
    return null;
  }
}

/**
 * Probes an audio file using the fast in-process MP3 parser when applicable,
 * falling back to ffprobe for M4B/M4A or any MP3 that fails fast probing.
 */
export async function probeAudioFileFast(
  filePath: string,
  signal?: AbortSignal
): Promise<ProbeResult> {
  if (extname(filePath).toLowerCase() === '.mp3') {
    const fast = await probeMp3InProcess(filePath, signal);
    if (fast) return fast;
  }
  return probeAudioFile(filePath, signal);
}
