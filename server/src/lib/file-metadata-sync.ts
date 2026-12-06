import { existsSync } from 'node:fs';
import { extname } from 'node:path';
import type { Book, Track } from '../db/schema';
import type { BookRelationsDTO } from '../services/relations';
import { splitNames } from '../services/relations';
import {
  createAbortError,
  parseMetadataFromTags,
  probeAudioFile,
  type ProbeResult,
} from './ffprobe';
import { readId3v2MetadataAsync } from './id3v2';
import { extractEmbeddedCoverBytes, inspectImageBytes } from './image-info';
import { parseStringListJson } from './metadata-utils';

export interface MetadataSnapshot {
  title: string | null;
  subtitle: string | null;
  authors: string[];
  narrators: string[];
  series: string[];
  publisher: string | null;
  publishedYear: number | null;
  publishedDate: string | null;
  genres: string[];
  tags: string[];
  language: string | null;
  asin: string | null;
  isbn: string | null;
  explicit: boolean | null;
  abridged: boolean | null;
  description: string | null;
  hasCover: boolean | null;
}

export interface CachedFileCoverInfo {
  exists: boolean;
  width: number | null;
  height: number | null;
  sha256: string | null;
  hashToken: string | null;
}

export interface CachedFileMetadataSnapshot {
  v: 1;
  trackId: string;
  sizeBytes: number;
  mtimeMs: number;
  checkedAt: string;
  metadata: MetadataSnapshot;
  cover: CachedFileCoverInfo | null;
}

export interface FileMetadataSyncStatus {
  synced: boolean | null;
  diffCount: number | null;
  diffFields: string[];
}

function formatSeriesEntry(name: string, sequence: string | null | undefined): string {
  return sequence ? `${name} #${sequence}` : name;
}

function normalizeHashToken(sha256OrToken: string | null | undefined): string | null {
  if (!sha256OrToken) return null;
  const cleaned = sha256OrToken.trim().toLowerCase();
  return cleaned.length > 0 ? cleaned.slice(0, 16) : null;
}

function normalizeText(val: string | null | undefined): string {
  return (val ?? '').replace(/\r\n/g, '\n').trim();
}

function normalizeStringListForCompare(items: string[], unordered: boolean): string[] {
  const cleaned = items.map((s) => s.trim().toLowerCase()).filter(Boolean);
  return unordered ? cleaned.sort() : cleaned;
}

function areStringListsEqual(a: string[], b: string[], unordered: boolean): boolean {
  const normA = normalizeStringListForCompare(a, unordered);
  const normB = normalizeStringListForCompare(b, unordered);
  if (normA.length !== normB.length) return false;
  return normA.every((item, idx) => item === normB[idx]);
}

/**
 * `tone` requires a full YYYY-MM-DD DateTime value when embedding dates, so year-only DB books
 * (`publishedDate: null, publishedYear: YYYY`) are written as `YYYY-01-01` and month-only dates
 * (`YYYY-MM`) are written as `YYYY-MM-01`. Treat those padded forms as equivalent to avoid false diffs.
 */
export function isPublishedDateEquivalentForFile(
  dbDateRaw: string | null | undefined,
  dbYear: number | null | undefined,
  fileDateRaw: string | null | undefined
): boolean {
  const dbDate = normalizeText(dbDateRaw);
  const fileDate = normalizeText(fileDateRaw);
  if (dbDate === fileDate) return true;
  if (!dbDate && dbYear !== null && dbYear !== undefined) {
    const paddedYearDate = `${String(dbYear).padStart(4, '0')}-01-01`;
    if (fileDate === paddedYearDate) return true;
  }
  if (/^\d{4}-\d{2}$/.test(dbDate) && fileDate === `${dbDate}-01`) {
    return true;
  }
  return false;
}

export function buildDatabaseMetadataSnapshot(
  book: Book,
  relations: BookRelationsDTO | undefined,
  hasCoverOverride?: boolean
): MetadataSnapshot {
  const dbAuthors =
    relations && relations.authors.length > 0
      ? relations.authors.map((a) => a.name)
      : splitNames(book.author);
  const dbNarrators =
    relations && relations.narrators.length > 0
      ? relations.narrators.map((n) => n.name)
      : splitNames(book.narrator);
  const dbSeries =
    relations && relations.seriesList.length > 0
      ? relations.seriesList.map((s) => formatSeriesEntry(s.name, s.sequence))
      : book.series
        ? [formatSeriesEntry(book.series, book.seriesIndex)]
        : [];

  return {
    title: book.title,
    subtitle: book.subtitle ?? null,
    authors: dbAuthors,
    narrators: dbNarrators,
    series: dbSeries,
    publisher: book.publisher ?? null,
    publishedYear: book.publishedYear ?? null,
    publishedDate: book.publishedDate ?? null,
    genres: parseStringListJson(book.genresJson),
    tags: parseStringListJson(book.tagsJson),
    language: book.language ?? null,
    asin: book.asin ?? null,
    isbn: book.isbn ?? null,
    explicit: book.explicit,
    abridged: book.abridged,
    description: book.description ?? null,
    hasCover: hasCoverOverride !== undefined ? hasCoverOverride : book.coverPath !== null,
  };
}

export function buildFileMetadataSnapshotFromProbe(params: {
  probed: ProbeResult;
  isSingleFile: boolean;
}): MetadataSnapshot {
  const { probed, isSingleFile } = params;
  const fileTitle = isSingleFile
    ? (probed.title ?? probed.album ?? null)
    : (probed.album ?? probed.title ?? null);
  const fileAuthors = splitNames(probed.albumArtist ?? probed.artist);
  const fileNarrators = splitNames(probed.narrator);
  const fileSeries =
    probed.seriesList.length > 0
      ? probed.seriesList.map((s) => formatSeriesEntry(s.name, s.sequence))
      : probed.series
        ? [formatSeriesEntry(probed.series, probed.seriesIndex)]
        : [];

  const lowerTagKeys = new Set(Object.keys(probed.rawTags).map((k) => k.toLowerCase()));
  const hasExplicitTag =
    lowerTagKeys.has('explicit') ||
    lowerTagKeys.has('itunesadvisory') ||
    lowerTagKeys.has('rtng') ||
    lowerTagKeys.has('advisory');
  const hasAbridgedTag = lowerTagKeys.has('abridged');

  return {
    title: fileTitle,
    subtitle: probed.subtitle,
    authors: fileAuthors,
    narrators: fileNarrators,
    series: fileSeries,
    publisher: probed.publisher,
    publishedYear: probed.publishedYear,
    publishedDate: probed.publishedDate,
    genres: probed.genres,
    tags: probed.tags,
    language: probed.language,
    asin: probed.asin,
    isbn: probed.isbn,
    explicit: hasExplicitTag ? probed.explicit : null,
    abridged: hasAbridgedTag ? probed.abridged : null,
    description: probed.description,
    hasCover: probed.hasEmbeddedCover,
  };
}

export function buildCachedCoverInfoFromBytes(
  embeddedCoverBytes: Uint8Array | null | undefined
): CachedFileCoverInfo | null {
  if (!embeddedCoverBytes || embeddedCoverBytes.byteLength === 0) return null;
  const meta = inspectImageBytes(embeddedCoverBytes);
  return {
    exists: true,
    width: meta.width,
    height: meta.height,
    sha256: meta.sha256,
    hashToken: normalizeHashToken(meta.sha256),
  };
}

export function buildCachedFileMetadataSnapshotFromProbe(params: {
  probed: ProbeResult;
  embeddedCoverBytes: Uint8Array | null | undefined;
  track: Pick<Track, 'id' | 'sizeBytes' | 'mtimeMs'>;
  isSingleFile: boolean;
  checkedAt?: string;
}): CachedFileMetadataSnapshot {
  const { probed, embeddedCoverBytes, track, isSingleFile } = params;
  const cover = buildCachedCoverInfoFromBytes(embeddedCoverBytes);
  return {
    v: 1,
    trackId: track.id,
    sizeBytes: track.sizeBytes,
    mtimeMs: track.mtimeMs,
    checkedAt: params.checkedAt ?? new Date().toISOString(),
    metadata: buildFileMetadataSnapshotFromProbe({ probed, isSingleFile }),
    cover,
  };
}

export function buildCachedFileMetadataSnapshot(params: {
  track: Pick<Track, 'id' | 'sizeBytes' | 'mtimeMs'>;
  metadata: MetadataSnapshot;
  cover:
    | {
        exists: boolean;
        width: number | null;
        height: number | null;
        sha256: string | null;
      }
    | null
    | undefined;
  checkedAt?: string;
}): CachedFileMetadataSnapshot {
  const { track, metadata, cover } = params;
  return {
    v: 1,
    trackId: track.id,
    sizeBytes: track.sizeBytes,
    mtimeMs: track.mtimeMs,
    checkedAt: params.checkedAt ?? new Date().toISOString(),
    metadata,
    cover: cover?.exists
      ? {
          exists: true,
          width: cover.width,
          height: cover.height,
          sha256: cover.sha256,
          hashToken: normalizeHashToken(cover.sha256),
        }
      : null,
  };
}

export function serializeCachedFileMetadataSnapshot(snapshot: CachedFileMetadataSnapshot): string {
  return JSON.stringify(snapshot);
}

export function parseCachedFileMetadataSnapshot(
  json: string | null | undefined
): CachedFileMetadataSnapshot | null {
  if (!json) return null;
  try {
    const parsed = JSON.parse(json) as Partial<CachedFileMetadataSnapshot> | null;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      parsed.v !== 1 ||
      typeof parsed.trackId !== 'string' ||
      !parsed.metadata ||
      typeof parsed.metadata !== 'object'
    ) {
      return null;
    }
    return parsed as CachedFileMetadataSnapshot;
  } catch {
    return null;
  }
}

export function isCachedFileMetadataFresh(
  snapshot: CachedFileMetadataSnapshot | null,
  primaryTrack: Pick<Track, 'id' | 'sizeBytes' | 'mtimeMs'> | null | undefined
): boolean {
  if (!snapshot || !primaryTrack) return false;
  return (
    snapshot.trackId === primaryTrack.id &&
    snapshot.sizeBytes === primaryTrack.sizeBytes &&
    snapshot.mtimeMs === primaryTrack.mtimeMs
  );
}

/**
 * Probes an audio file on disk (using the fast ID3v2 header path for MP3s and ffprobe +
 * header-only cover extraction otherwise) and returns a cacheable metadata snapshot.
 */
export async function probeTrackFileMetadataSnapshot(params: {
  absTrackPath: string;
  track: Pick<Track, 'id' | 'codec' | 'durationSec' | 'bitrate' | 'sizeBytes' | 'mtimeMs'>;
  isSingleFile: boolean;
  signal?: AbortSignal;
}): Promise<CachedFileMetadataSnapshot> {
  const { absTrackPath, track, isSingleFile, signal } = params;
  if (signal?.aborted) {
    throw createAbortError('File metadata check cancelled');
  }
  if (!existsSync(absTrackPath)) {
    throw new Error('Audio file not found on disk');
  }

  const isMp3 =
    extname(absTrackPath).toLowerCase() === '.mp3' || track.codec?.toLowerCase() === 'mp3';
  let probed: ProbeResult | null = null;
  let embeddedBytes: Uint8Array | null = null;

  if (isMp3) {
    const id3 = await readId3v2MetadataAsync(absTrackPath, { includeCover: true });
    if (signal?.aborted) {
      throw createAbortError('File metadata check cancelled');
    }
    const hasMeaningfulId3 =
      id3 !== null &&
      !id3.hasUnsupportedFrame &&
      (id3.hasEmbeddedCover ||
        id3.chapters.length > 0 ||
        Object.keys(id3.rawTags).some((k) => k.toLowerCase() !== 'encoder'));

    if (hasMeaningfulId3 && id3) {
      const parsedMeta = parseMetadataFromTags(id3.rawTags);
      probed = {
        durationSec: track.durationSec,
        codec: track.codec ?? 'mp3',
        bitrate: track.bitrate ?? null,
        ...parsedMeta,
        hasEmbeddedCover: id3.hasEmbeddedCover,
        chapters: id3.chapters,
        rawTags: id3.rawTags,
      };
      embeddedBytes = id3.coverBytes;
    }
  }

  if (!probed) {
    probed = await probeAudioFile(absTrackPath, signal);
    if (signal?.aborted) {
      throw createAbortError('File metadata check cancelled');
    }
    if (probed.hasEmbeddedCover) {
      embeddedBytes = await extractEmbeddedCoverBytes(absTrackPath, signal);
    }
  }

  return buildCachedFileMetadataSnapshotFromProbe({
    probed,
    embeddedCoverBytes: embeddedBytes,
    track,
    isSingleFile,
  });
}

export function compareDatabaseToFileMetadata(params: {
  db: MetadataSnapshot;
  dbCover: { exists: boolean; hashToken: string | null };
  file: MetadataSnapshot;
  fileCover: CachedFileCoverInfo | null;
}): { synced: boolean; diffCount: number; diffFields: string[] } {
  const { db, dbCover, file, fileCover } = params;
  const diffFields: string[] = [];

  if (normalizeText(db.title) !== normalizeText(file.title)) diffFields.push('title');
  if (normalizeText(db.subtitle) !== normalizeText(file.subtitle)) diffFields.push('subtitle');
  if (!areStringListsEqual(db.authors, file.authors, false)) diffFields.push('authors');
  if (!areStringListsEqual(db.narrators, file.narrators, false)) diffFields.push('narrators');
  if (!areStringListsEqual(db.series, file.series, false)) diffFields.push('series');
  if (normalizeText(db.publisher) !== normalizeText(file.publisher)) diffFields.push('publisher');
  if ((db.publishedYear ?? null) !== (file.publishedYear ?? null)) diffFields.push('publish year');
  if (!isPublishedDateEquivalentForFile(db.publishedDate, db.publishedYear, file.publishedDate)) {
    diffFields.push('publish date');
  }
  if (!areStringListsEqual(db.genres, file.genres, true)) diffFields.push('genres');
  if (!areStringListsEqual(db.tags, file.tags, true)) diffFields.push('tags');
  if (normalizeText(db.language) !== normalizeText(file.language)) diffFields.push('language');
  if (normalizeText(db.asin) !== normalizeText(file.asin)) diffFields.push('ASIN');
  if (normalizeText(db.isbn) !== normalizeText(file.isbn)) diffFields.push('ISBN');

  const dbExplicit = Boolean(db.explicit);
  const fileExplicit = file.explicit === null ? false : Boolean(file.explicit);
  if (dbExplicit !== fileExplicit) diffFields.push('explicit');

  const dbAbridged = Boolean(db.abridged);
  const fileAbridged = file.abridged === null ? false : Boolean(file.abridged);
  if (dbAbridged !== fileAbridged) diffFields.push('abridged');

  const dbHasCover = dbCover.exists;
  const fileHasCover = fileCover ? fileCover.exists : Boolean(file.hasCover);
  if (dbHasCover !== fileHasCover) {
    diffFields.push('cover');
  } else if (dbHasCover && fileHasCover) {
    const dbToken = normalizeHashToken(dbCover.hashToken);
    const fileToken = normalizeHashToken(fileCover?.hashToken ?? fileCover?.sha256);
    if (dbToken && fileToken && dbToken !== fileToken) {
      diffFields.push('cover');
    }
  }

  if (normalizeText(db.description) !== normalizeText(file.description)) {
    diffFields.push('description');
  }

  return {
    synced: diffFields.length === 0,
    diffCount: diffFields.length,
    diffFields,
  };
}

/**
 * Pure in-memory comparison of a book's current DB metadata & coverHash against its cached
 * primary audio file metadata snapshot (`books.fileMetadataJson`). Zero filesystem I/O.
 */
export function evaluateBookFileMetadataStatus(
  book: Book,
  relations?: BookRelationsDTO
): FileMetadataSyncStatus {
  const cached = parseCachedFileMetadataSnapshot(book.fileMetadataJson);
  if (!cached) {
    return { synced: null, diffCount: null, diffFields: [] };
  }

  const dbSnapshot = buildDatabaseMetadataSnapshot(book, relations);
  const dbCover = {
    exists: book.coverPath !== null,
    hashToken: normalizeHashToken(book.coverHash),
  };

  return compareDatabaseToFileMetadata({
    db: dbSnapshot,
    dbCover,
    file: cached.metadata,
    fileCover: cached.cover,
  });
}
