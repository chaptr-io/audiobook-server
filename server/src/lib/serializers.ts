import type { Book, Progress } from '../db/schema';
import { EqBandsSchema, EqPresetSchema } from './schemas/player-and-preferences';
import type { BookRelationsDTO } from '../services/relations';
import { parseCoverPaletteJson } from './cover-palette';
import { evaluateBookFileMetadataStatus, type FileMetadataSyncStatus } from './file-metadata-sync';
import {
  isBookMatched,
  normalizeMatchMethod,
  normalizeMatchSource,
  normalizeMatchSourceUrl,
  normalizeMatchTimestamp,
} from './match-status';
import { parseStringListJson } from './metadata-utils';

export function toCoverHashToken(sha256: string | null | undefined): string | null {
  if (!sha256) return null;
  const cleaned = sha256.trim().toLowerCase();
  return cleaned.length > 0 ? cleaned.slice(0, 16) : null;
}

export function getBookCoverVersionToken(book: {
  coverPath: string | null | undefined;
  coverHash?: string | null | undefined;
  updatedAt?: string | null | undefined;
}): string | null {
  if (!book.coverPath) return null;
  if (book.coverHash) return book.coverHash;
  if (book.updatedAt) {
    const ms = Date.parse(book.updatedAt);
    if (Number.isFinite(ms)) {
      return `u-${ms.toString(36)}`;
    }
  }
  return null;
}

export function buildBookCoverUrl(
  bookId: string | null | undefined,
  coverPath: string | null | undefined,
  coverHash?: string | null,
  updatedAt?: string | null
): string | null {
  if (!bookId || !coverPath) return null;
  const token = getBookCoverVersionToken({ coverPath, coverHash, updatedAt });
  const base = `/api/books/${bookId}/cover`;
  return token ? `${base}?v=${encodeURIComponent(token)}` : base;
}

function parseOptionalEqBands(raw: string | null | undefined): number[] | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    const result = EqBandsSchema.safeParse(parsed);
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

export function serializeProgressRecord(p: Progress, trackOffsetSec = 0) {
  const parsedPreset = p.eqPreset ? EqPresetSchema.safeParse(p.eqPreset) : null;
  return {
    bookId: p.bookId,
    trackId: p.trackId,
    positionSec: p.positionSec,
    overallPositionSec: Math.max(0, trackOffsetSec + p.positionSec),
    isFinished: p.isFinished,
    finishedAt: p.finishedAt,
    playbackRate: p.playbackRate ?? null,
    volumeBoostDb: p.volumeBoostDb ?? null,
    autoNormalizeEnabled: p.autoNormalizeEnabled ?? null,
    drcEnabled: p.drcEnabled ?? null,
    eqPreset: parsedPreset?.success ? parsedPreset.data : null,
    eqBands: parseOptionalEqBands(p.eqBands),
    clientUpdatedAt: p.clientUpdatedAt,
    serverUpdatedAt: p.serverUpdatedAt,
  };
}

export function serializeProgress(p: Progress | null | undefined, trackOffsetSec = 0) {
  if (!p) return null;
  return serializeProgressRecord(p, trackOffsetSec);
}

export function serializeBookSummary(
  b: Book,
  userProgress: Progress | null | undefined,
  rel?: BookRelationsDTO,
  isOrganized?: boolean | null,
  fileMetadataStatus?: FileMetadataSyncStatus,
  options?: {
    omitDescription?: boolean;
    trackOffsetSec?: number;
    userRating?: { rating: number | null; review: string | null; updatedAt: string } | null;
    readingProgressSummary?: {
      ebookId: string;
      fraction: number;
      chapterIndex: number | null;
      chapterTitle: string | null;
      serverUpdatedAt: string;
    } | null;
  }
) {
  const hasCover = b.coverPath !== null;
  const resolvedFileMeta = fileMetadataStatus ?? evaluateBookFileMetadataStatus(b, rel);
  const trackCount = rel?.trackCount ?? 0;
  const hasAudio = rel?.trackCount !== undefined ? rel.trackCount > 0 : b.durationSec > 0;
  const hasEbook = rel?.hasEbook ?? false;
  const ebookCount = rel?.ebookCount ?? (hasEbook ? 1 : 0);
  const ebookFormats = rel?.ebookFormats ?? [];
  return {
    id: b.id,
    libraryId: b.libraryId,
    title: b.title,
    subtitle: b.subtitle,
    author: b.author,
    narrator: b.narrator,
    series: b.series,
    seriesIndex: b.seriesIndex,
    authors: rel?.authors ?? [],
    narrators: rel?.narrators ?? [],
    seriesList: rel?.seriesList ?? [],
    publisher: b.publisher,
    description: options?.omitDescription ? null : b.description,
    hasDescription: Boolean(b.description?.trim()),
    publishedYear: b.publishedYear,
    publishedDate: b.publishedDate,
    genres: parseStringListJson(b.genresJson),
    tags: parseStringListJson(b.tagsJson),
    language: b.language,
    asin: b.asin,
    isbn: b.isbn,
    explicit: b.explicit,
    abridged: b.abridged,
    dramatized: b.dramatized,
    durationSec: b.durationSec,
    sizeBytes: rel?.sizeBytes ?? 0,
    trackCount,
    hasAudio,
    hasEbook,
    ebookCount,
    ebookFormats,
    chapterCount: rel?.chapterCount ?? 0,
    audioCodec: rel?.audioCodec ?? null,
    isSingleFile: b.isSingleFile,
    isOrganized: isOrganized ?? null,
    organizedAt: b.organizedAt ?? null,
    fileMetadataSynced: resolvedFileMeta.synced,
    fileMetadataDiffCount: resolvedFileMeta.diffCount,
    hasCover,
    coverUrl: buildBookCoverUrl(b.id, b.coverPath, b.coverHash, b.updatedAt),
    coverPalette: hasCover ? parseCoverPaletteJson(b.coverPaletteJson) : null,
    isMatched: isBookMatched(b),
    matchedSource: normalizeMatchSource(b.matchedSource),
    matchedSourceUrl: normalizeMatchSourceUrl(b.matchedSourceUrl),
    matchedMethod: normalizeMatchMethod(b.matchedMethod),
    matchedAt: normalizeMatchTimestamp(b.matchedAt),
    audioTranscript: b.audioTranscript ?? null,
    rating:
      typeof b.rating === 'number' && Number.isFinite(b.rating) && b.rating > 0 && b.rating <= 5
        ? b.rating
        : null,
    ratingCount:
      typeof b.ratingCount === 'number' && Number.isFinite(b.ratingCount) && b.ratingCount > 0
        ? Math.round(b.ratingCount)
        : null,
    ratingSource: b.ratingSource ?? null,
    missingAt: b.missingAt,
    loudness:
      typeof b.loudnessI === 'number' &&
      Number.isFinite(b.loudnessI) &&
      typeof b.loudnessTp === 'number' &&
      Number.isFinite(b.loudnessTp) &&
      b.loudnessAnalyzedAt
        ? {
            integratedLufs: b.loudnessI,
            truePeakDb: b.loudnessTp,
            lra:
              typeof b.loudnessLra === 'number' && Number.isFinite(b.loudnessLra)
                ? b.loudnessLra
                : null,
            analyzedAt: b.loudnessAnalyzedAt,
          }
        : null,
    createdAt: b.createdAt,
    updatedAt: b.updatedAt,
    progress: serializeProgress(userProgress, options?.trackOffsetSec ?? 0),
    readingProgressSummary: options?.readingProgressSummary ?? null,
    userRating:
      typeof options?.userRating?.rating === 'number' &&
      Number.isFinite(options.userRating.rating) &&
      options.userRating.rating > 0 &&
      options.userRating.rating <= 5
        ? options.userRating.rating
        : null,
    userReview: options?.userRating?.review ?? null,
    userRatingUpdatedAt: options?.userRating?.updatedAt ?? null,
  };
}

export type SerializedBookSummary = ReturnType<typeof serializeBookSummary>;
