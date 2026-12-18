import { basename, extname } from 'node:path';
import { asc, eq } from 'drizzle-orm';
import type { AppDatabase } from '../../db';
import { type Book, chapters } from '../../db/schema';
import { mapBookChaptersToTracks } from '../../lib/chapters';
import { resolveCueChaptersForTracks } from '../../lib/cue';
import type { ProbedChapter, ProbeResult } from '../../lib/ffprobe';
import { parseStringListJson, serializeStringListJson } from '../../lib/metadata-utils';
import {
  isPlaceholderAuthorTag,
  isPlaceholderTitleTag,
  isSeriesPlaceholderTitle,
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
      a.chapterIndex !== b.index ||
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
}> {
  const { db, group, trackPayloads, probeTrack, preloadedSidecar } = params;
  const chaptersToWriteByTrackId = new Map<string, ProbedChapter[]>();
  let chaptersChangedFromCue = false;

  // Sidecar metadata.json chapters take highest precedence when present so user-edited chapters survive rescans.
  if (!preloadedSidecar?.skippedUnchanged) {
    const sidecarPath = preloadedSidecar
      ? null
      : resolveSidecarMetadataPath(group.folderFullPath, group.bookRelPath);
    const sidecar = preloadedSidecar
      ? preloadedSidecar.sidecar
      : sidecarPath
        ? await readSidecarMetadataAsync(sidecarPath)
        : null;
    if (sidecar?.chapters && sidecar.chapters.length > 0) {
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
          chaptersChangedFromCue = true;
        }
      }
      return { chaptersToWriteByTrackId, chaptersChangedFromCue };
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

  return { chaptersToWriteByTrackId, chaptersChangedFromCue };
}

export function findExternalCover(
  group: BookGroup,
  imagesByDir: Map<string, string[]>
): string | null {
  // Standalone file book (e.g. "Dune.m4b" or "Author/Dune.m4b"): match "<stem>.jpg/.png/.webp"
  if (group.coverSearchDirs.length === 0 && group.files.length === 1) {
    const file = group.files[0]!;
    const imgs = imagesByDir.get(file.dirRelPath) ?? [];
    const expectedStem = basename(file.filename, file.ext).toLowerCase();
    const match = imgs.find((p) => basename(p, extname(p)).toLowerCase() === expectedStem);
    return match ?? null;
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
  const ext = extname(base).toLowerCase();
  if (AUDIO_EXTENSIONS.has(ext) && base.length > ext.length) {
    return base.slice(0, -ext.length);
  }
  return base || 'Untitled';
}

export function inferFolderFallback(
  group: BookGroup,
  knownAuthors?: string[]
): ResolvedPathFallback {
  return resolvePathFallbackMetadata({
    relativePath: group.bookRelPath,
    trackFilenames: group.files.map((f) => f.filename),
    isSingleFile: group.isSingleFile,
    knownAuthors,
  });
}

export function inferBookMetadata(
  group: BookGroup,
  probes: ProbeResult[],
  usePathFallback = true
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
} {
  const firstProbe = probes[0];
  const taggedAuthors = splitNames(firstProbe?.albumArtist ?? firstProbe?.artist).filter(
    (name) => !isPlaceholderAuthorTag(name)
  );
  const taggedAuthor = taggedAuthors.length > 0 ? taggedAuthors.join(', ') : null;

  const pathFallback = usePathFallback ? inferFolderFallback(group, taggedAuthors) : null;

  // For multi-file books prefer album tag; for single-file prefer title or album
  const rawTaggedTitle =
    group.files.length > 1
      ? (firstProbe?.album ?? firstProbe?.title ?? null)
      : (firstProbe?.title ?? firstProbe?.album ?? null);
  const effectiveTaggedTitle =
    rawTaggedTitle &&
    !isPlaceholderTitleTag(rawTaggedTitle) &&
    !(pathFallback && isSeriesPlaceholderTitle(rawTaggedTitle, pathFallback))
      ? rawTaggedTitle
      : null;

  const taggedNarrators = splitNames(firstProbe?.narrator).filter(
    (name) => !isPlaceholderAuthorTag(name)
  );
  const taggedNarrator = taggedNarrators.length > 0 ? taggedNarrators.join(', ') : null;
  const taggedSeriesList: SeriesEntryInput[] =
    firstProbe?.seriesList && firstProbe.seriesList.length > 0
      ? firstProbe.seriesList.map((s) => ({ name: s.name, sequence: s.sequence }))
      : firstProbe?.series
        ? [{ name: firstProbe.series, sequence: firstProbe.seriesIndex }]
        : [];
  const taggedSeriesIndex =
    taggedSeriesList.length > 0
      ? (taggedSeriesList[0]?.sequence ?? null)
      : (firstProbe?.seriesIndex ?? null);
  const resolvedSeriesList: SeriesEntryInput[] =
    taggedSeriesList.length > 0
      ? taggedSeriesList
      : pathFallback?.series
        ? [{ name: pathFallback.series, sequence: taggedSeriesIndex ?? pathFallback.seriesIndex }]
        : [];

  const lowerTagKeys = new Set(Object.keys(firstProbe?.rawTags ?? {}).map((k) => k.toLowerCase()));
  const hasAbridgedTag = lowerTagKeys.has('abridged');

  return {
    title: effectiveTaggedTitle || pathFallback?.title || getRawFallbackTitle(group.bookRelPath),
    subtitle: firstProbe?.subtitle ?? null,
    author: taggedAuthor || pathFallback?.author || null,
    narrator: taggedNarrator || pathFallback?.narrator || null,
    series: resolvedSeriesList[0]?.name ?? null,
    seriesIndex:
      resolvedSeriesList.length > 0
        ? (resolvedSeriesList[0]?.sequence ?? null)
        : (taggedSeriesIndex ?? pathFallback?.seriesIndex ?? null),
    seriesList: resolvedSeriesList,
    publisher: firstProbe?.publisher ?? null,
    description: firstProbe?.description ?? null,
    publishedYear: firstProbe?.publishedYear ?? pathFallback?.publishedYear ?? null,
    publishedDate: firstProbe?.publishedDate ?? null,
    genres: firstProbe?.genres ?? [],
    tags: firstProbe?.tags ?? [],
    language: firstProbe?.language ?? null,
    asin: firstProbe?.asin ?? pathFallback?.asin ?? null,
    isbn: firstProbe?.isbn ?? null,
    explicit: firstProbe?.explicit ?? false,
    abridged: hasAbridgedTag ? (firstProbe?.abridged ?? false) : (pathFallback?.abridged ?? false),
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
  finalMatchedSource: string | null;
  finalMatchedMethod: string | null;
  finalMatchedAt: string | null;
  finalLoudnessI: number | null;
  finalLoudnessTp: number | null;
  finalLoudnessLra: number | null;
  finalLoudnessAnalyzedAt: string | null;
}

export function resolveBookMetadata(params: {
  group: BookGroup;
  probes: ProbeResult[];
  sidecar: SidecarMetadata | null;
  targetBook: Book | null;
  existingRel: BookRelationsDTO | undefined;
  isNewBook: boolean;
  usePathFallback: boolean;
}): ResolvedBookMetadata {
  const { group, probes, sidecar, targetBook, existingRel, isNewBook, usePathFallback } = params;

  const hasSidecarMatch = Boolean(
    sidecar && (sidecar.matchedSource !== undefined || sidecar.matchedAt !== undefined)
  );

  // Audio files do not carry server match tracking, so adopt sidecar match info when present
  // and never wipe existing DB match status when a sidecar omits it.
  const resolvedMatch = hasSidecarMatch
    ? {
        finalMatchedSource: sidecar?.matchedSource ?? null,
        finalMatchedMethod: sidecar?.matchedMethod ?? null,
        finalMatchedAt: sidecar?.matchedAt ?? null,
      }
    : isNewBook
      ? {
          finalMatchedSource: null,
          finalMatchedMethod: null,
          finalMatchedAt: null,
        }
      : {
          finalMatchedSource: targetBook?.matchedSource ?? null,
          finalMatchedMethod: targetBook?.matchedMethod ?? null,
          finalMatchedAt: targetBook?.matchedAt ?? null,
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

  // Sidecar metadata.json -> embedded audio tags / folder fallback -> existing DB
  const inferred =
    probes.length > 0 || isNewBook ? inferBookMetadata(group, probes, usePathFallback) : null;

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

  const finalAuthors = sidecar?.authors
    ? sidecar.authors
    : inferred
      ? splitNames(baseAuthor)
      : existingRel && existingRel.authors.length > 0
        ? existingRel.authors.map((a) => a.name)
        : splitNames(baseAuthor);

  const finalNarrators = sidecar?.narrators
    ? sidecar.narrators
    : inferred
      ? splitNames(baseNarrator)
      : existingRel && existingRel.narrators.length > 0
        ? existingRel.narrators.map((n) => n.name)
        : splitNames(baseNarrator);

  const finalSeriesList: SeriesEntryInput[] = sidecar?.seriesList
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
    ...resolvedMatch,
    ...resolvedLoudness,
  };
}
