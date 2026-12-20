import { existsSync, readFileSync } from 'node:fs';
import { basename, extname, relative, resolve, sep } from 'node:path';
import type { Book, Track } from '../db/schema';
import type { BookRelationsDTO } from '../services/relations';
import { splitNames } from '../services/relations';
import { type ProbeResult, parseMetadataFromTags, probeAudioFile } from './ffprobe';
import {
  buildDatabaseMetadataSnapshot,
  buildFileMetadataSnapshotFromProbe,
  type MetadataSnapshot,
} from './file-metadata-sync';
import { readId3v2Metadata } from './id3v2';
import {
  type CoverImageInfo,
  extractEmbeddedCoverBytes,
  findExistingSidecarCoverPath,
  inspectImageBytes,
  inspectImageFile,
} from './image-info';
import { normalizeAuthorNames } from './metadata-utils';
import { resolveCoverPath } from './path-safety';
import { readSidecarMetadata, resolveSidecarMetadataPath } from './sidecar';

export type { MetadataSnapshot };

export interface MetadataSourcesResult {
  database: MetadataSnapshot;
  databaseCover: CoverImageInfo | null;
  sidecar: {
    exists: boolean;
    relativePath: string | null;
    fullPath: string | null;
    metadata: MetadataSnapshot | null;
    cover: CoverImageInfo | null;
    rawJson: string | null;
    error: string | null;
  };
  file: {
    trackId: string | null;
    filename: string | null;
    relativePath: string | null;
    fullPath: string | null;
    exists: boolean;
    metadata: MetadataSnapshot | null;
    cover: CoverImageInfo | null;
    rawTags: Record<string, string>;
    codec: string | null;
    bitrate: number | null;
    durationSec: number | null;
    chapterCount: number;
    error: string | null;
  };
}

function formatSeriesEntry(name: string, sequence: string | null | undefined): string {
  return sequence ? `${name} #${sequence}` : name;
}

function toPosix(p: string): string {
  return p.split(sep).join('/');
}

import { isInsideRoot } from './path-safety';

export async function inspectBookMetadataSources(params: {
  audiobooksDir: string;
  trackRootDir?: string;
  coversDir: string;
  book: Book;
  relations: BookRelationsDTO | undefined;
  track: Track | null;
}): Promise<MetadataSourcesResult> {
  const { audiobooksDir, coversDir, book, relations, track } = params;
  const effectiveTrackRootDir = params.trackRootDir ?? audiobooksDir;
  const baseDir = audiobooksDir.replace(/\/+$/, '');
  const trackBaseDir = effectiveTrackRootDir.replace(/\/+$/, '');
  const cacheBust = Date.now();

  // 1. Database Metadata Snapshot + Cached Cover Info
  let databaseCover: CoverImageInfo | null = null;
  const dbCoverAbs = resolveCoverPath(coversDir, book.coverPath);
  if (book.coverPath && dbCoverAbs) {
    const meta = inspectImageFile(dbCoverAbs);
    if (meta) {
      databaseCover = {
        exists: true,
        width: meta.width,
        height: meta.height,
        sizeBytes: meta.sizeBytes,
        format: meta.format,
        mimeType: meta.mimeType,
        sha256: meta.sha256,
        filename: book.coverPath,
        url: `/api/books/${book.id}/metadata-sources/cover?source=database&v=${cacheBust}`,
      };
    }
  }

  const database: MetadataSnapshot = buildDatabaseMetadataSnapshot(
    book,
    relations,
    databaseCover !== null
  );

  // 2. Sidecar metadata.json + Sidecar Cover Image (read live from disk)
  let sidecarCover: CoverImageInfo | null = null;
  const sidecarCoverAbs = findExistingSidecarCoverPath(audiobooksDir, book.relativePath);
  if (sidecarCoverAbs) {
    const meta = inspectImageFile(sidecarCoverAbs);
    if (meta) {
      sidecarCover = {
        exists: true,
        width: meta.width,
        height: meta.height,
        sizeBytes: meta.sizeBytes,
        format: meta.format,
        mimeType: meta.mimeType,
        sha256: meta.sha256,
        filename: basename(sidecarCoverAbs),
        url: `/api/books/${book.id}/metadata-sources/cover?source=sidecar&v=${cacheBust}`,
      };
    }
  }

  const sidecarAbsPath = resolveSidecarMetadataPath(audiobooksDir, book.relativePath);
  let sidecar: MetadataSourcesResult['sidecar'] = {
    exists: false,
    relativePath: null,
    fullPath: null,
    metadata: null,
    cover: sidecarCover,
    rawJson: null,
    error: null,
  };

  if (sidecarAbsPath) {
    const relPosix = toPosix(relative(resolve(audiobooksDir), resolve(sidecarAbsPath)));
    const fullPath = `${baseDir}/${relPosix.replace(/^\/+/, '')}`;

    if (existsSync(sidecarAbsPath)) {
      try {
        const rawJson = readFileSync(sidecarAbsPath, 'utf8');
        const parsed = readSidecarMetadata(sidecarAbsPath);
        if (!parsed) {
          sidecar = {
            exists: true,
            relativePath: relPosix,
            fullPath,
            metadata: null,
            cover: sidecarCover,
            rawJson,
            error: 'metadata.json exists but could not be parsed as a JSON object.',
          };
        } else {
          const scAuthors = normalizeAuthorNames(
            parsed.authors && parsed.authors.length > 0 ? parsed.authors : splitNames(parsed.author)
          );
          const scNarrators =
            parsed.narrators && parsed.narrators.length > 0
              ? parsed.narrators
              : splitNames(parsed.narrator);
          const scSeries =
            parsed.seriesList && parsed.seriesList.length > 0
              ? parsed.seriesList.map((s) => formatSeriesEntry(s.name, s.sequence))
              : parsed.series
                ? [formatSeriesEntry(parsed.series, parsed.seriesIndex)]
                : [];

          sidecar = {
            exists: true,
            relativePath: relPosix,
            fullPath,
            cover: sidecarCover,
            rawJson,
            error: null,
            metadata: {
              title: parsed.title ?? null,
              subtitle: parsed.subtitle ?? null,
              authors: scAuthors,
              narrators: scNarrators,
              series: scSeries,
              publisher: parsed.publisher ?? null,
              publishedYear: parsed.publishedYear ?? null,
              publishedDate: parsed.publishedDate ?? null,
              genres: parsed.genres ?? [],
              tags: parsed.tags ?? [],
              language: parsed.language ?? null,
              asin: parsed.asin ?? null,
              isbn: parsed.isbn ?? null,
              explicit: parsed.explicit ?? null,
              abridged: parsed.abridged ?? null,
              description: parsed.description ?? null,
              hasCover: sidecarCover !== null,
            },
          };
        }
      } catch (err) {
        sidecar = {
          exists: true,
          relativePath: relPosix,
          fullPath,
          metadata: null,
          cover: sidecarCover,
          rawJson: null,
          error: err instanceof Error ? err.message : 'Failed to read metadata.json',
        };
      }
    } else {
      sidecar = {
        exists: false,
        relativePath: relPosix,
        fullPath,
        metadata: null,
        cover: sidecarCover,
        rawJson: null,
        error: null,
      };
    }
  }

  // 3. Embedded Audio File Metadata Snapshot + Live Embedded Cover Info
  let file: MetadataSourcesResult['file'] = {
    trackId: track?.id ?? null,
    filename: track?.filename ?? null,
    relativePath: track?.relativePath ?? null,
    fullPath: track ? `${trackBaseDir}/${track.relativePath.replace(/^\/+/, '')}` : null,
    exists: false,
    metadata: null,
    cover: null,
    rawTags: {},
    codec: null,
    bitrate: null,
    durationSec: null,
    chapterCount: 0,
    error: null,
  };

  if (track) {
    const absTrackPath = resolve(effectiveTrackRootDir, track.relativePath);
    if (isInsideRoot(effectiveTrackRootDir, absTrackPath) && existsSync(absTrackPath)) {
      file.exists = true;
      try {
        // Fast path for MP3: read tags, chapters, and APIC cover art in a single buffered
        // ID3v2 header read without spawning ffprobe/ffmpeg or scanning MPEG audio frames.
        const isMp3 =
          extname(absTrackPath).toLowerCase() === '.mp3' || track.codec?.toLowerCase() === 'mp3';
        let probed: ProbeResult | null = null;
        let embeddedBytes: Uint8Array | null = null;

        if (isMp3) {
          const id3 = readId3v2Metadata(absTrackPath, { includeCover: true });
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
          probed = await probeAudioFile(absTrackPath);
          if (probed.hasEmbeddedCover) {
            embeddedBytes = await extractEmbeddedCoverBytes(absTrackPath);
          }
        }

        let fileCover: CoverImageInfo | null = null;
        if (embeddedBytes && embeddedBytes.byteLength > 0) {
          const meta = inspectImageBytes(embeddedBytes);
          fileCover = {
            exists: true,
            width: meta.width,
            height: meta.height,
            sizeBytes: meta.sizeBytes,
            format: meta.format,
            mimeType: meta.mimeType,
            sha256: meta.sha256,
            filename: track.filename,
            url: `/api/books/${book.id}/metadata-sources/cover?source=file&trackId=${encodeURIComponent(track.id)}&v=${cacheBust}`,
          };
        }

        file = {
          ...file,
          codec: probed.codec,
          bitrate: probed.bitrate,
          durationSec: probed.durationSec,
          chapterCount: probed.chapters.length,
          rawTags: probed.rawTags,
          cover: fileCover,
          metadata: buildFileMetadataSnapshotFromProbe({
            probed,
            isSingleFile: book.isSingleFile,
          }),
        };
      } catch (err) {
        file.error = err instanceof Error ? err.message : 'Failed to probe audio file';
      }
    } else {
      file.error = 'Audio file not found on disk.';
    }
  }

  return { database, databaseCover, sidecar, file };
}
