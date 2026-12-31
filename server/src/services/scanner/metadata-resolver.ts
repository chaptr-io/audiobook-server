import { basename, dirname, extname, resolve } from 'node:path';
import { asc, eq } from 'drizzle-orm';
import type { AppDatabase } from '../../db';
import { type Book, chapters } from '../../db/schema';
import { mapBookChaptersToTracks } from '../../lib/chapters';
import { resolveCueChaptersForTracks } from '../../lib/cue';
import { detectDramatizedMetadata } from '../../lib/dramatized';
import { isEbookFilename, stripEbookExtension } from '../../lib/ebook-formats';
import type { EpubParsedMetadata } from '../../lib/epub-metadata';
import type { ProbedChapter, ProbeResult } from '../../lib/ffprobe';
import { parseStringListJson, serializeStringListJson } from '../../lib/metadata-utils';
import {
  combineProbeAndPathMetadata,
  isPlaceholderAuthorTag,
  isStudioOrPublisherAuthorTag,
  type ResolvedPathFallback,
  resolvePathFallbackMetadata,
} from '../../lib/path-metadata';
import {
  readSidecarMetadataAsync,
  resolveSidecarMetadataPath,
  type SidecarMetadata,
} from '../../lib/sidecar';
import { type BookRelationsDTO, type SeriesEntryInput, splitNames } from '../relations';
import {
  AUDIO_EXTENSIONS,
  type BookGroup,
  PREFERRED_COVER_NAMES,
  type PreparedTrack,
} from './walk-and-group';

export function collectCandidateCuePaths(group: BookGroup): string[] {
  const cueFilesByDir = group.cueFilesByDir;
  if (!cueFilesByDir || cueFilesByDir.size === 0) return [];

  if (AUDIO_EXTENSIONS.has(extname(group.bookRelPath).toLowerCase())) {
    const file = group.files[0];
    if (!file) return [];
    const expectedStem = basename(file.filename, file.ext).toLowerCase();
    return (cueFilesByDir.get(file.dirRelPath) ?? []).filter(
      (p) => basename(p, extname(p)).toLowerCase() === expectedStem
    );
  }

  const dirs = new Set<string>([group.bookRelPath]);
  for (const f of group.files) {
    dirs.add(f.dirRelPath);
  }

  const seen = new Set<string>();
  const paths: string[] = [];
  for (const dir of dirs) {
    for (const p of cueFilesByDir.get(dir) ?? []) {
      if (!seen.has(p)) {
        seen.add(p);
        paths.push(p);
      }
    }
  }
  return paths;
}

export function areChapterListsEqual(
  existing: Array<{ chapterIndex: number; title: string; startSec: number; endSec: number }>,
  next: ProbedChapter[]
): boolean {
  if (existing.length !== next.length) return false;
  for (let i = 0; i < existing.length; i++) {
    const a = existing[i]!;
    const b = next[i]!;
    if (
      a.title !== b.title ||
      Math.abs(a.startSec - b.startSec) >= 0.01 ||
      Math.abs(a.endSec - b.endSec) >= 0.01
    ) {
      return false;
    }
  }
  return true;
}

export async function resolveEffectiveChaptersForBook(params: {
  db: AppDatabase;
  group: BookGroup;
  trackPayloads: Array<{
    id: string;
    durationSec: number;
    prep: PreparedTrack;
  }>;
  probeTrack: (absPath: string) => Promise<ProbeResult>;
  preloadedSidecar?: {
    skippedUnchanged: boolean;
    sidecar: SidecarMetadata | null;
  };
}): Promise<{
  chaptersToWriteByTrackId: Map<string, ProbedChapter[]>;
  chaptersChangedFromCue: boolean;
  chaptersChangedFromSidecar: boolean;
}> {
  const { db, group, trackPayloads, probeTrack, preloadedSidecar } = params;
  const chaptersToWriteByTrackId = new Map<string, ProbedChapter[]>();
  let chaptersChangedFromCue = false;
  let chaptersChangedFromSidecar = false;

  // Sidecar metadata.json chapters take highest precedence when explicitly present
  // (including an intentionally empty `chapters: []`) so user-edited/cleared chapters survive rescans.
  if (!preloadedSidecar?.skippedUnchanged) {
    const sidecarPath = preloadedSidecar
      ? null
      : resolveSidecarMetadataPath(group.folderFullPath, group.bookRelPath);
    const actualSidecarPath = sidecarPath
      ? group.sidecarPathByLower
        ? (group.sidecarPathByLower.get(resolve(sidecarPath).toLowerCase()) ?? null)
        : sidecarPath
      : null;
    const sidecar = preloadedSidecar
      ? preloadedSidecar.sidecar
      : actualSidecarPath
        ? await readSidecarMetadataAsync(actualSidecarPath)
        : null;
    if (sidecar?.chapters !== undefined) {
      if (sidecar.chapters.length > 0) {
        const totalDurationSec = trackPayloads.reduce(
          (sum, tp) => sum + Math.max(0, tp.durationSec),
          0
        );
        const maxSidecarSec = sidecar.chapters.reduce(
          (max, c) => Math.max(max, c.endSec, c.startSec),
          0
        );
        if (
          totalDurationSec > 0 &&
          maxSidecarSec > totalDurationSec * 1.5 &&
          maxSidecarSec - totalDurationSec > 600
        ) {
          const embeddedByTrack = new Map<string, ProbedChapter[]>();
          let totalEmbedded = 0;
          let tinyEmbedded = 0;
          let embeddedInRange = true;

          for (const tp of trackPayloads) {
            const trackEmbedded = tp.prep.probe
              ? tp.prep.probe.chapters
              : (await probeTrack(tp.prep.file.absPath)).chapters;
            embeddedByTrack.set(tp.id, trackEmbedded);
            totalEmbedded += trackEmbedded.length;

            const maxAllowedSec = Math.max(tp.durationSec, totalDurationSec) * 1.1 + 60;
            for (const ch of trackEmbedded) {
              if (Math.max(ch.startSec, ch.endSec) > maxAllowedSec) {
                embeddedInRange = false;
                break;
              }
              if (ch.endSec - ch.startSec <= 0.05) {
                tinyEmbedded++;
              }
            }
            if (!embeddedInRange) break;
          }

          if (embeddedInRange && totalEmbedded >= 1 && tinyEmbedded / totalEmbedded < 0.5) {
            for (const tp of trackPayloads) {
              const trackEmbedded = embeddedByTrack.get(tp.id) ?? [];
              if (tp.prep.probe) {
                chaptersToWriteByTrackId.set(tp.id, trackEmbedded);
                continue;
              }
              const existingDbChapters = db
                .select({
                  chapterIndex: chapters.chapterIndex,
                  title: chapters.title,
                  startSec: chapters.startSec,
                  endSec: chapters.endSec,
                })
                .from(chapters)
                .where(eq(chapters.trackId, tp.id))
                .orderBy(asc(chapters.chapterIndex))
                .all();
              if (!areChapterListsEqual(existingDbChapters, trackEmbedded)) {
                chaptersToWriteByTrackId.set(tp.id, trackEmbedded);
                chaptersChangedFromSidecar = true;
              }
            }
            return {
              chaptersToWriteByTrackId,
              chaptersChangedFromCue,
              chaptersChangedFromSidecar,
            };
          }
        }
      }

      const { byTrackId } = mapBookChaptersToTracks(
        sidecar.chapters,
        trackPayloads.map((tp) => ({ id: tp.id, durationSec: tp.durationSec }))
      );
      for (const tp of trackPayloads) {
        const sidecarTrackChapters = byTrackId.get(tp.id) ?? [];
        if (tp.prep.probe) {
          chaptersToWriteByTrackId.set(tp.id, sidecarTrackChapters);
          continue;
        }
        const existingDbChapters = db
          .select({
            chapterIndex: chapters.chapterIndex,
            title: chapters.title,
            startSec: chapters.startSec,
            endSec: chapters.endSec,
          })
          .from(chapters)
          .where(eq(chapters.trackId, tp.id))
          .orderBy(asc(chapters.chapterIndex))
          .all();
        if (!areChapterListsEqual(existingDbChapters, sidecarTrackChapters)) {
          chaptersToWriteByTrackId.set(tp.id, sidecarTrackChapters);
          chaptersChangedFromSidecar = true;
        }
      }
      return { chaptersToWriteByTrackId, chaptersChangedFromCue, chaptersChangedFromSidecar };
    }
  }

  const candidateCuePaths = collectCandidateCuePaths(group);
  const cueChaptersByTrackId =
    candidateCuePaths.length > 0
      ? await resolveCueChaptersForTracks(
          candidateCuePaths,
          trackPayloads.map((tp) => ({
            id: tp.id,
            absPath: tp.prep.file.absPath,
            filename: tp.prep.file.filename,
            durationSec: tp.durationSec,
          }))
        )
      : new Map<string, ProbedChapter[]>();

  for (const tp of trackPayloads) {
    if (tp.prep.probe) {
      const effective =
        tp.prep.probe.chapters.length > 0
          ? tp.prep.probe.chapters
          : (cueChaptersByTrackId.get(tp.id) ?? []);
      chaptersToWriteByTrackId.set(tp.id, effective);
      continue;
    }

    const cueChapters = cueChaptersByTrackId.get(tp.id);
    if (!cueChapters || cueChapters.length === 0) {
      continue;
    }

    const existingDbChapters = db
      .select({
        chapterIndex: chapters.chapterIndex,
        title: chapters.title,
        startSec: chapters.startSec,
        endSec: chapters.endSec,
      })
      .from(chapters)
      .where(eq(chapters.trackId, tp.id))
      .orderBy(asc(chapters.chapterIndex))
      .all();

    if (existingDbChapters.length === 0) {
      chaptersToWriteByTrackId.set(tp.id, cueChapters);
      chaptersChangedFromCue = true;
    } else if (!areChapterListsEqual(existingDbChapters, cueChapters)) {
      const probed = await probeTrack(tp.prep.file.absPath);
      if (probed.chapters.length > 0) {
        if (!areChapterListsEqual(existingDbChapters, probed.chapters)) {
          chaptersToWriteByTrackId.set(tp.id, probed.chapters);
        }
      } else {
        chaptersToWriteByTrackId.set(tp.id, cueChapters);
        chaptersChangedFromCue = true;
      }
    }
  }

  return { chaptersToWriteByTrackId, chaptersChangedFromCue, chaptersChangedFromSidecar };
}

export function getGroupEpubPaths(group: BookGroup): string[] {
  if (group.epubFiles !== undefined) {
    return group.epubFiles;
  }
  return group.epubsByDir?.get(group.bookRelPath) ?? [];
}

export function findExternalCover(
  group: BookGroup,
  imagesByDir: Map<string, string[]>
): string | null {
  // Standalone file book (e.g. "Dune.m4b", "Author/Dune.epub"): match "<stem>.jpg/.png/.webp"
  if (group.coverSearchDirs.length === 0) {
    if (group.files.length === 1) {
      const file = group.files[0]!;
      const imgs = imagesByDir.get(file.dirRelPath) ?? [];
      const expectedStem = basename(file.filename, file.ext).toLowerCase();
      const match = imgs.find((p) => basename(p, extname(p)).toLowerCase() === expectedStem);
      return match ?? null;
    }
    const epubs = getGroupEpubPaths(group);
    if (epubs.length === 1) {
      const epubBase = basename(epubs[0]!);
      const epubDirRel = dirname(group.bookRelPath) === '.' ? '' : dirname(group.bookRelPath);
      const imgs = imagesByDir.get(epubDirRel) ?? [];
      const expectedStem = stripEbookExtension(epubBase).toLowerCase();
      const match = imgs.find((p) => basename(p, extname(p)).toLowerCase() === expectedStem);
      return match ?? null;
    }
  }

  const candidates: string[] = [];
  for (const dir of group.coverSearchDirs) {
    const imgs = imagesByDir.get(dir);
    if (imgs) candidates.push(...imgs);
  }
  if (candidates.length === 0) return null;

  for (const pref of PREFERRED_COVER_NAMES) {
    const match = candidates.find((p) => basename(p, extname(p)).toLowerCase() === pref);
    if (match) return match;
  }

  return candidates[0] ?? null;
}

export function getRawFallbackTitle(bookRelPath: string): string {
  const base = basename(bookRelPath);
  if (isEbookFilename(base)) {
    return stripEbookExtension(base) || 'Untitled';
  }
  const ext = extname(base).toLowerCase();
  if (AUDIO_EXTENSIONS.has(ext) && base.length > ext.length) {
    return base.slice(0, -ext.length);
  }
  return base || 'Untitled';
}

export function inferFolderFallback(
  group: BookGroup,
  knownAuthors?: string[],
  knownNarrators?: string[]
): ResolvedPathFallback {
  const filenames =
    group.files.length > 0
      ? group.files.map((f) => f.filename)
      : getGroupEpubPaths(group).map((p) => basename(p));
  return resolvePathFallbackMetadata({
    relativePath: group.bookRelPath,
    trackFilenames: filenames,
    isSingleFile: group.isSingleFile,
    knownAuthors,
    knownNarrators,
  });
}

function buildProbeFromEpubMetadata(epub: EpubParsedMetadata): ProbeResult {
  return {
    durationSec: 0,
    codec: null,
    bitrate: null,
    sampleRate: null,
    channels: null,
    title: epub.title,
    album: epub.title,
    subtitle: epub.subtitle,
    artist: epub.authors.length > 0 ? epub.authors.join(', ') : null,
    albumArtist: epub.authors.length > 0 ? epub.authors.join(', ') : null,
    narrator: null,
    series: epub.series,
    seriesIndex: epub.seriesIndex,
    seriesList: epub.series ? [{ name: epub.series, sequence: epub.seriesIndex }] : [],
    publisher: epub.publisher,
    description: epub.description,
    publishedYear: epub.publishedYear,
    publishedDate: epub.publishedDate,
    genres: epub.genres,
    tags: [],
    language: epub.language,
    asin: epub.asin,
    isbn: epub.isbn,
    explicit: false,
    abridged: false,
    discNumber: null,
    trackNumber: null,
    hasEmbeddedCover: Boolean(epub.coverZipPath),
    chapters: [],
    rawTags: {},
  };
}

export function inferBookMetadata(
  group: BookGroup,
  probes: ProbeResult[],
  usePathFallback = true,
  epubMeta: EpubParsedMetadata | null = null
): {
  title: string;
  subtitle: string | null;
  author: string | null;
  narrator: string | null;
  series: string | null;
  seriesIndex: string | null;
  seriesList: SeriesEntryInput[];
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
  dramatized: boolean;
} {
  const firstProbe = probes[0] ?? (epubMeta ? buildProbeFromEpubMetadata(epubMeta) : undefined);
  const knownTaggedAuthors = splitNames(firstProbe?.albumArtist ?? firstProbe?.artist).filter(
    (name) => !isPlaceholderAuthorTag(name) && !isStudioOrPublisherAuthorTag(name)
  );
  const knownTaggedNarrators = splitNames(firstProbe?.narrator).filter(
    (name) => !isPlaceholderAuthorTag(name)
  );

  const pathFallback = usePathFallback
    ? inferFolderFallback(group, knownTaggedAuthors, knownTaggedNarrators)
    : null;

  const combined = combineProbeAndPathMetadata({
    probe: firstProbe,
    isMultiFile: group.files.length > 1,
    pathFallback,
    rawFallbackTitle: getRawFallbackTitle(group.bookRelPath),
    splitNames,
  });

  return {
    title: combined.title,
    subtitle: firstProbe?.subtitle ?? null,
    author: combined.authors.length > 0 ? combined.authors.join(', ') : null,
    narrator: combined.narrators.length > 0 ? combined.narrators.join(', ') : null,
    series: combined.seriesList[0]?.name ?? null,
    seriesIndex: combined.seriesIndex,
    seriesList: combined.seriesList,
    publisher: combined.publisher,
    description: firstProbe?.description ?? null,
    publishedYear: combined.publishedYear,
    publishedDate: firstProbe?.publishedDate ?? null,
    genres: firstProbe?.genres ?? [],
    tags: firstProbe?.tags ?? [],
    language: firstProbe?.language ?? null,
    asin: combined.asin,
    isbn: firstProbe?.isbn ?? null,
    explicit: firstProbe?.explicit ?? false,
    abridged: combined.abridged,
    dramatized: detectDramatizedMetadata({
      title: combined.title,
      subtitle: firstProbe?.subtitle ?? null,
      publisher: combined.publisher,
      narrators: combined.narrators,
      seriesNames: combined.seriesList.map((s) => s.name),
      relativePath: group.bookRelPath,
    }),
  };
}

interface ResolvedBookMetadata {
  finalTitle: string;
  finalSubtitle: string | null;
  finalAuthors: string[];
  finalAuthor: string | null;
  finalNarrators: string[];
  finalNarrator: string | null;
  finalSeriesList: SeriesEntryInput[];
  finalSeries: string | null;
  finalSeriesIndex: string | null;
  finalPublisher: string | null;
  finalDescription: string | null;
  finalPublishedYear: number | null;
  finalPublishedDate: string | null;
  finalGenresJson: string;
  finalTagsJson: string;
  finalLanguage: string | null;
  finalAsin: string | null;
  finalIsbn: string | null;
  finalExplicit: boolean;
  finalAbridged: boolean;
  finalDramatized: boolean;
  finalMatchedSource: string | null;
  finalMatchedSourceUrl: string | null;
  finalMatchedMethod: string | null;
  finalMatchedAt: string | null;
  finalAudioTranscript: string | null;
  finalRating: number | null;
  finalRatingCount: number | null;
  finalRatingSource: string | null;
  finalRatingCheckedAt: string | null;
  finalLoudnessI: number | null;
  finalLoudnessTp: number | null;
  finalLoudnessLra: number | null;
  finalLoudnessAnalyzedAt: string | null;
}

export function resolveBookMetadata(params: {
  group: BookGroup;
  probes: ProbeResult[];
  epubMeta?: EpubParsedMetadata | null;
  sidecar: SidecarMetadata | null;
  targetBook: Book | null;
  existingRel: BookRelationsDTO | undefined;
  isNewBook: boolean;
  usePathFallback: boolean;
}): ResolvedBookMetadata {
  const {
    group,
    probes,
    epubMeta = null,
    sidecar,
    targetBook,
    existingRel,
    isNewBook,
    usePathFallback,
  } = params;

  const hasSidecarMatch = Boolean(
    sidecar && (sidecar.matchedSource !== undefined || sidecar.matchedAt !== undefined)
  );

  // Audio files do not carry server match tracking, so adopt sidecar match info when present
  // and never wipe existing DB match status when a sidecar omits it.
  const resolvedMatch = hasSidecarMatch
    ? {
        finalMatchedSource: sidecar?.matchedSource ?? null,
        finalMatchedSourceUrl: sidecar?.matchedSourceUrl ?? null,
        finalMatchedMethod: sidecar?.matchedMethod ?? null,
        finalMatchedAt: sidecar?.matchedAt ?? null,
      }
    : isNewBook
      ? {
          finalMatchedSource: null,
          finalMatchedSourceUrl: null,
          finalMatchedMethod: null,
          finalMatchedAt: null,
        }
      : {
          finalMatchedSource: targetBook?.matchedSource ?? null,
          finalMatchedSourceUrl: targetBook?.matchedSourceUrl ?? null,
          finalMatchedMethod: targetBook?.matchedMethod ?? null,
          finalMatchedAt: targetBook?.matchedAt ?? null,
        };

  // Adopt external rating from sidecar when present; preserve existing DB rating when omitted.
  const resolvedRating = sidecar?.rating
    ? {
        finalRating: sidecar.rating.rating,
        finalRatingCount: sidecar.rating.ratingCount,
        finalRatingSource: sidecar.rating.ratingSource,
        finalRatingCheckedAt: sidecar.rating.ratingCheckedAt,
      }
    : isNewBook
      ? {
          finalRating: null,
          finalRatingCount: null,
          finalRatingSource: null,
          finalRatingCheckedAt: null,
        }
      : {
          finalRating: targetBook?.rating ?? null,
          finalRatingCount: targetBook?.ratingCount ?? null,
          finalRatingSource: targetBook?.ratingSource ?? null,
          finalRatingCheckedAt: targetBook?.ratingCheckedAt ?? null,
        };

  // Adopt loudness measurement from sidecar when present; never wipe existing DB loudness when omitted.
  const resolvedLoudness = sidecar?.loudness
    ? {
        finalLoudnessI: sidecar.loudness.integratedLufs,
        finalLoudnessTp: sidecar.loudness.truePeakDb,
        finalLoudnessLra: sidecar.loudness.lra,
        finalLoudnessAnalyzedAt:
          sidecar.loudness.analyzedAt ?? targetBook?.loudnessAnalyzedAt ?? new Date().toISOString(),
      }
    : isNewBook
      ? {
          finalLoudnessI: null,
          finalLoudnessTp: null,
          finalLoudnessLra: null,
          finalLoudnessAnalyzedAt: null,
        }
      : {
          finalLoudnessI: targetBook?.loudnessI ?? null,
          finalLoudnessTp: targetBook?.loudnessTp ?? null,
          finalLoudnessLra: targetBook?.loudnessLra ?? null,
          finalLoudnessAnalyzedAt: targetBook?.loudnessAnalyzedAt ?? null,
        };

  // Sidecar metadata.json -> embedded audio tags / EPUB OPF / folder fallback -> existing DB
  const inferred =
    probes.length > 0 || Boolean(epubMeta) || isNewBook
      ? inferBookMetadata(group, probes, usePathFallback, epubMeta)
      : null;

  const baseTitle = inferred?.title ?? targetBook?.title ?? getRawFallbackTitle(group.bookRelPath);
  const baseSubtitle = inferred ? inferred.subtitle : (targetBook?.subtitle ?? null);
  const baseAuthor = inferred ? inferred.author : (targetBook?.author ?? null);
  const baseNarrator = inferred ? inferred.narrator : (targetBook?.narrator ?? null);
  const baseSeries = inferred ? inferred.series : (targetBook?.series ?? null);
  const baseSeriesIndex = inferred ? inferred.seriesIndex : (targetBook?.seriesIndex ?? null);
  const basePublisher = inferred ? inferred.publisher : (targetBook?.publisher ?? null);
  const baseDescription = inferred ? inferred.description : (targetBook?.description ?? null);
  const basePublishedYear = inferred ? inferred.publishedYear : (targetBook?.publishedYear ?? null);
  const basePublishedDate = inferred ? inferred.publishedDate : (targetBook?.publishedDate ?? null);
  const baseGenres = inferred ? inferred.genres : parseStringListJson(targetBook?.genresJson);
  const baseTags = inferred ? inferred.tags : parseStringListJson(targetBook?.tagsJson);
  const baseLanguage = inferred ? inferred.language : (targetBook?.language ?? null);
  const baseAsin = inferred ? inferred.asin : (targetBook?.asin ?? null);
  const baseIsbn = inferred ? inferred.isbn : (targetBook?.isbn ?? null);
  const baseExplicit = inferred ? inferred.explicit : (targetBook?.explicit ?? false);
  const baseAbridged = inferred ? inferred.abridged : (targetBook?.abridged ?? false);
  const baseDramatized = inferred ? inferred.dramatized : (targetBook?.dramatized ?? false);

  const finalAuthors =
    sidecar?.authors !== undefined
      ? sidecar.authors
      : inferred
        ? splitNames(baseAuthor)
        : existingRel && existingRel.authors.length > 0
          ? existingRel.authors.map((a) => a.name)
          : splitNames(baseAuthor);

  const finalNarrators =
    sidecar?.narrators !== undefined
      ? sidecar.narrators
      : inferred
        ? splitNames(baseNarrator)
        : existingRel && existingRel.narrators.length > 0
          ? existingRel.narrators.map((n) => n.name)
          : splitNames(baseNarrator);

  const finalSeriesList: SeriesEntryInput[] =
    sidecar?.seriesList !== undefined
      ? sidecar.seriesList
      : inferred
        ? inferred.seriesList
        : existingRel && existingRel.seriesList.length > 0
          ? existingRel.seriesList.map((s) => ({ name: s.name, sequence: s.sequence }))
          : baseSeries
            ? [{ name: baseSeries, sequence: baseSeriesIndex }]
            : [];

  return {
    finalTitle: sidecar?.title ?? baseTitle,
    finalSubtitle: sidecar?.subtitle !== undefined ? sidecar.subtitle : baseSubtitle,
    finalAuthors,
    finalAuthor: finalAuthors.length > 0 ? finalAuthors.join(', ') : null,
    finalNarrators,
    finalNarrator: finalNarrators.length > 0 ? finalNarrators.join(', ') : null,
    finalSeriesList,
    finalSeries: finalSeriesList[0]?.name ?? null,
    finalSeriesIndex: finalSeriesList[0]?.sequence ?? null,
    finalPublisher: sidecar?.publisher !== undefined ? sidecar.publisher : basePublisher,
    finalDescription: sidecar?.description !== undefined ? sidecar.description : baseDescription,
    finalPublishedYear:
      sidecar?.publishedYear !== undefined ? sidecar.publishedYear : basePublishedYear,
    finalPublishedDate:
      sidecar?.publishedDate !== undefined ? sidecar.publishedDate : basePublishedDate,
    finalGenresJson: serializeStringListJson(
      sidecar?.genres !== undefined ? sidecar.genres : baseGenres
    ),
    finalTagsJson: serializeStringListJson(sidecar?.tags !== undefined ? sidecar.tags : baseTags),
    finalLanguage: sidecar?.language !== undefined ? sidecar.language : baseLanguage,
    finalAsin: sidecar?.asin !== undefined ? sidecar.asin : baseAsin,
    finalIsbn: sidecar?.isbn !== undefined ? sidecar.isbn : baseIsbn,
    finalExplicit: sidecar?.explicit !== undefined ? sidecar.explicit : baseExplicit,
    finalAbridged: sidecar?.abridged !== undefined ? sidecar.abridged : baseAbridged,
    finalDramatized: sidecar?.dramatized !== undefined ? sidecar.dramatized : baseDramatized,
    ...resolvedMatch,
    finalAudioTranscript:
      sidecar?.audioTranscript !== undefined
        ? sidecar.audioTranscript
        : isNewBook
          ? null
          : (targetBook?.audioTranscript ?? null),
    ...resolvedRating,
    ...resolvedLoudness,
  };
}
