import { basename, dirname, extname, posix } from 'node:path';
import { asc, eq } from 'drizzle-orm';
import type { AppDatabase } from '../../db';
import { chapters, type Book } from '../../db/schema';
import { mapBookChaptersToTracks } from '../../lib/chapters';
import { resolveCueChaptersForTracks } from '../../lib/cue';
import type { ProbedChapter, ProbeResult } from '../../lib/ffprobe';
import { isBookMatched } from '../../lib/match-status';
import { parseStringListJson, serializeStringListJson } from '../../lib/metadata-utils';
import { naturalCompare } from '../../lib/natural-sort';
import {
  isPlaceholderAuthorTag,
  isPlaceholderTitleTag,
  isSeriesPlaceholderTitle,
  resolvePathFallbackMetadata,
  type ResolvedPathFallback,
} from '../../lib/path-metadata';
import {
  readSidecarMetadataAsync,
  resolveSidecarMetadataPath,
  type SidecarMetadata,
} from '../../lib/sidecar';
import type { MetadataPrecedence } from '../libraries';
import { splitNames, type BookRelationsDTO, type SeriesEntryInput } from '../relations';
import {
  AUDIO_EXTENSIONS,
  PREFERRED_COVER_NAMES,
  type BookGroup,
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
}): Promise<{
  chaptersToWriteByTrackId: Map<string, ProbedChapter[]>;
  chaptersChangedFromCue: boolean;
}> {
  const { db, group, trackPayloads, probeTrack } = params;
  const chaptersToWriteByTrackId = new Map<string, ProbedChapter[]>();
  let chaptersChangedFromCue = false;

  // Sidecar metadata.json chapters take highest precedence when present so user-edited chapters survive rescans.
  const sidecarPath = resolveSidecarMetadataPath(group.folderFullPath, group.bookRelPath);
  if (sidecarPath) {
    const sidecar = await readSidecarMetadataAsync(sidecarPath);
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
    const match = imgs.find(
      (p) => basename(p, extname(p)).toLowerCase() === expectedStem
    );
    return match ?? null;
  }

  const candidates: string[] = [];
  for (const dir of group.coverSearchDirs) {
    const imgs = imagesByDir.get(dir);
    if (imgs) candidates.push(...imgs);
  }
  if (candidates.length === 0) return null;

  for (const pref of PREFERRED_COVER_NAMES) {
    const match = candidates.find(
      (p) => basename(p, extname(p)).toLowerCase() === pref
    );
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
}

export function resolveBookMetadata(params: {
  group: BookGroup;
  probes: ProbeResult[];
  sidecar: SidecarMetadata | null;
  targetBook: Book | null;
  existingRel: BookRelationsDTO | undefined;
  isNewBook: boolean;
  precedence: MetadataPrecedence;
  usePathFallback: boolean;
}): ResolvedBookMetadata {
  const {
    group,
    probes,
    sidecar,
    targetBook,
    existingRel,
    isNewBook,
    precedence,
    usePathFallback,
  } = params;

  const hasSidecarMatch = Boolean(
    sidecar && (sidecar.matchedSource !== undefined || sidecar.matchedAt !== undefined)
  );
  const dbHasMatch = Boolean(targetBook && isBookMatched(targetBook));

  // Audio files do not carry server match tracking, so adopt sidecar match info on new books,
  // respect precedence on existing books, and never wipe DB match status when a sidecar omits it.
  const resolvedMatch = isNewBook
    ? hasSidecarMatch
      ? {
          finalMatchedSource: sidecar?.matchedSource ?? null,
          finalMatchedMethod: sidecar?.matchedMethod ?? null,
          finalMatchedAt: sidecar?.matchedAt ?? null,
        }
      : {
          finalMatchedSource: null,
          finalMatchedMethod: null,
          finalMatchedAt: null,
        }
    : precedence === 'audio_first'
      ? dbHasMatch
        ? {
            finalMatchedSource: targetBook!.matchedSource,
            finalMatchedMethod: targetBook!.matchedMethod,
            finalMatchedAt: targetBook!.matchedAt,
          }
        : hasSidecarMatch
          ? {
              finalMatchedSource: sidecar?.matchedSource ?? null,
              finalMatchedMethod: sidecar?.matchedMethod ?? null,
              finalMatchedAt: sidecar?.matchedAt ?? null,
            }
          : {
              finalMatchedSource: null,
              finalMatchedMethod: null,
              finalMatchedAt: null,
            }
      : hasSidecarMatch
        ? {
            finalMatchedSource: sidecar?.matchedSource ?? null,
            finalMatchedMethod: sidecar?.matchedMethod ?? null,
            finalMatchedAt: sidecar?.matchedAt ?? null,
          }
        : {
            finalMatchedSource: targetBook?.matchedSource ?? null,
            finalMatchedMethod: targetBook?.matchedMethod ?? null,
            finalMatchedAt: targetBook?.matchedAt ?? null,
          };

  if (precedence === 'audio_first') {
    const firstProbe = probes[0] ?? null;
    const rawTaggedAuthors = firstProbe
      ? splitNames(firstProbe.albumArtist ?? firstProbe.artist).filter(
          (name) => !isPlaceholderAuthorTag(name)
        )
      : [];
    const pathFallback = usePathFallback ? inferFolderFallback(group, rawTaggedAuthors) : null;

    if (firstProbe) {
      const rawTaggedTitle =
        group.files.length > 1
          ? (firstProbe.album ?? firstProbe.title ?? null)
          : (firstProbe.title ?? firstProbe.album ?? null);
      const taggedTitle =
        rawTaggedTitle &&
        !isPlaceholderTitleTag(rawTaggedTitle) &&
        !(pathFallback && isSeriesPlaceholderTitle(rawTaggedTitle, pathFallback))
          ? rawTaggedTitle
          : null;
      const taggedAuthors = rawTaggedAuthors;
      const taggedNarrators = splitNames(firstProbe.narrator).filter(
        (name) => !isPlaceholderAuthorTag(name)
      );
      const taggedSeriesList: SeriesEntryInput[] =
        firstProbe.seriesList.length > 0
          ? firstProbe.seriesList.map((s) => ({ name: s.name, sequence: s.sequence }))
          : firstProbe.series
            ? [{ name: firstProbe.series, sequence: firstProbe.seriesIndex }]
            : [];
      const taggedSeriesIndex =
        taggedSeriesList.length > 0
          ? (taggedSeriesList[0]?.sequence ?? null)
          : firstProbe.seriesIndex;

      const lowerTagKeys = new Set(Object.keys(firstProbe.rawTags).map((k) => k.toLowerCase()));
      const hasExplicitTag =
        lowerTagKeys.has('explicit') ||
        lowerTagKeys.has('itunesadvisory') ||
        lowerTagKeys.has('rtng') ||
        lowerTagKeys.has('advisory');
      const hasAbridgedTag = lowerTagKeys.has('abridged');

      const finalAuthors =
        taggedAuthors.length > 0
          ? taggedAuthors
          : sidecar?.authors
            ? sidecar.authors
            : pathFallback
              ? splitNames(pathFallback.author)
              : [];

      const finalNarrators =
        taggedNarrators.length > 0
          ? taggedNarrators
          : sidecar?.narrators
            ? sidecar.narrators
            : pathFallback
              ? splitNames(pathFallback.narrator)
              : [];

      const finalSeriesList: SeriesEntryInput[] =
        taggedSeriesList.length > 0
          ? taggedSeriesList
          : sidecar?.seriesList
            ? sidecar.seriesList
            : pathFallback?.series
              ? [{ name: pathFallback.series, sequence: taggedSeriesIndex ?? pathFallback.seriesIndex }]
              : [];

      const finalTitle =
        taggedTitle || sidecar?.title || pathFallback?.title || getRawFallbackTitle(group.bookRelPath);
      const finalSubtitle =
        firstProbe.subtitle ?? (sidecar?.subtitle !== undefined ? sidecar.subtitle : null);
      const finalAuthor = finalAuthors.length > 0 ? finalAuthors.join(', ') : null;
      const finalNarrator = finalNarrators.length > 0 ? finalNarrators.join(', ') : null;
      const finalSeries = finalSeriesList[0]?.name ?? null;
      const finalSeriesIndex = finalSeriesList[0]?.sequence ?? null;
      const finalPublisher =
        firstProbe.publisher ?? (sidecar?.publisher !== undefined ? sidecar.publisher : null);
      const finalDescription =
        firstProbe.description ??
        (sidecar?.description !== undefined ? sidecar.description : null);
      const finalPublishedYear =
        firstProbe.publishedYear ??
        (sidecar?.publishedYear !== undefined
          ? sidecar.publishedYear
          : (pathFallback?.publishedYear ?? null));
      const finalPublishedDate =
        firstProbe.publishedDate ??
        (sidecar?.publishedDate !== undefined ? sidecar.publishedDate : null);
      const finalGenresJson = serializeStringListJson(
        firstProbe.genres.length > 0
          ? firstProbe.genres
          : sidecar?.genres !== undefined
            ? sidecar.genres
            : []
      );
      const finalTagsJson = serializeStringListJson(
        firstProbe.tags.length > 0
          ? firstProbe.tags
          : sidecar?.tags !== undefined
            ? sidecar.tags
            : []
      );
      const finalLanguage =
        firstProbe.language ?? (sidecar?.language !== undefined ? sidecar.language : null);
      const finalAsin =
        firstProbe.asin ??
        (sidecar?.asin !== undefined ? sidecar.asin : (pathFallback?.asin ?? null));
      const finalIsbn = firstProbe.isbn ?? (sidecar?.isbn !== undefined ? sidecar.isbn : null);
      const finalExplicit = hasExplicitTag
        ? firstProbe.explicit
        : sidecar?.explicit !== undefined
          ? sidecar.explicit
          : false;
      const finalAbridged = hasAbridgedTag
        ? firstProbe.abridged
        : sidecar?.abridged !== undefined
          ? sidecar.abridged
          : (pathFallback?.abridged ?? false);

      return {
        finalTitle,
        finalSubtitle,
        finalAuthors,
        finalAuthor,
        finalNarrators,
        finalNarrator,
        finalSeriesList,
        finalSeries,
        finalSeriesIndex,
        finalPublisher,
        finalDescription,
        finalPublishedYear,
        finalPublishedDate,
        finalGenresJson,
        finalTagsJson,
        finalLanguage,
        finalAsin,
        finalIsbn,
        finalExplicit,
        finalAbridged,
        ...resolvedMatch,
      };
    }

    // No probe available (tracks skipped on incremental scan): preserve existing DB values
    // ahead of sidecar so stale sidecar files don't clobber audio-derived DB metadata.
    if (!isNewBook && targetBook) {
      const dbAuthors =
        existingRel && existingRel.authors.length > 0
          ? existingRel.authors.map((a) => a.name)
          : splitNames(targetBook.author);
      const dbNarrators =
        existingRel && existingRel.narrators.length > 0
          ? existingRel.narrators.map((n) => n.name)
          : splitNames(targetBook.narrator);
      const dbSeriesList: SeriesEntryInput[] =
        existingRel && existingRel.seriesList.length > 0
          ? existingRel.seriesList.map((s) => ({ name: s.name, sequence: s.sequence }))
          : targetBook.series
            ? [{ name: targetBook.series, sequence: targetBook.seriesIndex }]
            : [];
      const dbGenres = parseStringListJson(targetBook.genresJson);
      const dbTags = parseStringListJson(targetBook.tagsJson);

      const finalAuthors =
        dbAuthors.length > 0 ? dbAuthors : sidecar?.authors ? sidecar.authors : [];
      const finalNarrators =
        dbNarrators.length > 0 ? dbNarrators : sidecar?.narrators ? sidecar.narrators : [];
      const finalSeriesList =
        dbSeriesList.length > 0 ? dbSeriesList : sidecar?.seriesList ? sidecar.seriesList : [];

      return {
        finalTitle:
          targetBook.title ||
          sidecar?.title ||
          pathFallback?.title ||
          getRawFallbackTitle(group.bookRelPath),
        finalSubtitle: targetBook.subtitle ?? (sidecar?.subtitle ?? null),
        finalAuthors,
        finalAuthor: finalAuthors.length > 0 ? finalAuthors.join(', ') : null,
        finalNarrators,
        finalNarrator: finalNarrators.length > 0 ? finalNarrators.join(', ') : null,
        finalSeriesList,
        finalSeries: finalSeriesList[0]?.name ?? null,
        finalSeriesIndex: finalSeriesList[0]?.sequence ?? null,
        finalPublisher: targetBook.publisher ?? (sidecar?.publisher ?? null),
        finalDescription: targetBook.description ?? (sidecar?.description ?? null),
        finalPublishedYear: targetBook.publishedYear ?? (sidecar?.publishedYear ?? null),
        finalPublishedDate: targetBook.publishedDate ?? (sidecar?.publishedDate ?? null),
        finalGenresJson: serializeStringListJson(
          dbGenres.length > 0 ? dbGenres : (sidecar?.genres ?? [])
        ),
        finalTagsJson: serializeStringListJson(
          dbTags.length > 0 ? dbTags : (sidecar?.tags ?? [])
        ),
        finalLanguage: targetBook.language ?? (sidecar?.language ?? null),
        finalAsin: targetBook.asin ?? (sidecar?.asin ?? null),
        finalIsbn: targetBook.isbn ?? (sidecar?.isbn ?? null),
        finalExplicit: targetBook.explicit,
        finalAbridged: targetBook.abridged,
        ...resolvedMatch,
      };
    }
  }

  // Default ('sidecar_first') or new book with no probes: sidecar -> embedded/folder -> existing DB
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
  const basePublishedYear = inferred
    ? inferred.publishedYear
    : (targetBook?.publishedYear ?? null);
  const basePublishedDate = inferred
    ? inferred.publishedDate
    : (targetBook?.publishedDate ?? null);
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
  };
}
