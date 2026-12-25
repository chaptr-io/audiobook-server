import type { ProbeResult } from '../ffprobe';
import {
  isPlaceholderAuthorTag,
  isPlaceholderTitleTag,
  isStudioOrPublisherAuthorTag,
  knownAuthorsMatchDir,
  normalizeForMatch,
  normalizeSequenceValue,
} from './normalize';
import { isSeriesPlaceholderTitle } from './path-cues';
import type { ResolvedPathFallback } from './types-and-patterns';

export interface CombinedSeriesEntry {
  name: string;
  sequence: string | null;
}

export interface CombineProbeAndPathInput {
  probe:
    | Pick<
        ProbeResult,
        | 'title'
        | 'album'
        | 'artist'
        | 'albumArtist'
        | 'narrator'
        | 'series'
        | 'seriesIndex'
        | 'seriesList'
        | 'publisher'
        | 'publishedYear'
        | 'asin'
        | 'abridged'
        | 'rawTags'
      >
    | null
    | undefined;
  isMultiFile: boolean;
  pathFallback: ResolvedPathFallback | null;
  rawFallbackTitle: string;
  splitNames: (raw: string | null | undefined) => string[];
}

export interface CombinedProbeAndPathMetadata {
  title: string;
  authors: string[];
  narrators: string[];
  seriesList: CombinedSeriesEntry[];
  seriesIndex: string | null;
  publisher: string | null;
  publishedYear: number | null;
  asin: string | null;
  abridged: boolean;
}

const SEGMENT_SERIES_SEQ_RE =
  /^(.+?)\s+(?:(?:books?|bk\.?|vol\.?|volumes?|tome)\s*#?\s*|#\s*)?(\d+(?:\.\d+)?(?:\s*[-–—]\s*\d+(?:\.\d+)?)?)$/i;

const NON_SERIES_PREFIX_RE = /^(?:part|pt\.?|disc|disk|cd|track|chapter|vol\.?|volume|book|\d+)$/i;

function canonicalizeSeriesWithAncestors(name: string, ancestorFolders: string[]): string {
  const normName = normalizeForMatch(name);
  const normNoArticle = normName.replace(/^the\s+/, '');
  if (!normName) return name;

  for (const folder of ancestorFolders) {
    const normFolder = normalizeForMatch(folder);
    if (!normFolder) continue;
    if (normFolder === normName || normFolder.replace(/^the\s+/, '') === normNoArticle) {
      return folder.trim();
    }
  }
  return name.trim();
}

/**
 * Extracts a `{ name, sequence }` series hint from structured embedded `album` or `title` tags
 * when dedicated `series`/`grouping`/`movementname` tags are absent — e.g.:
 * - "Cosmere: Stormlight Archive 3: Oathbringer (Graphic Audio)" -> { name: "The Stormlight Archive", sequence: "3" }
 * - "The Stormlight Archive 2: Words of Radiance (1 of 5)" -> { name: "The Stormlight Archive", sequence: "2" }
 * - "Mistborn 3 - The Hero of Ages (1 of 3)" -> { name: "Mistborn", sequence: "3" }
 */
export function extractSeriesFromTagTitle(
  rawTag: string | null | undefined,
  ancestorFolders: string[] = []
): CombinedSeriesEntry | null {
  if (!rawTag) return null;
  const trimmed = rawTag.trim();
  if (!trimmed) return null;

  const segments = trimmed
    .split(/\s*:\s*|\s+[-–—]\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  // Require at least 2 segments (e.g. "<Series> <N>: <Book Title>") so standalone book titles
  // ending in a number (e.g. "Ready Player 2") are never mistaken for a series.
  if (segments.length < 2) return null;

  // Check every segment except the final one (the book title segment)
  for (let i = 0; i < segments.length - 1; i++) {
    const seg = segments[i]!;
    const match = seg.match(SEGMENT_SERIES_SEQ_RE);
    if (!match?.[1] || !match[2]) continue;

    const rawName = match[1].replace(/[,:\-–—]+$/, '').trim();
    const seq = normalizeSequenceValue(match[2]);
    const parts = seq ? seq.split('-').map((p) => Number.parseFloat(p)) : [];
    const validSeq =
      parts.length > 0 &&
      parts.every((n) => Number.isFinite(n) && n > 0 && n <= 200) &&
      (parts.length === 1 || (parts.length === 2 && parts[1]! > parts[0]!));
    if (rawName.length < 3 || NON_SERIES_PREFIX_RE.test(rawName) || !seq || !validSeq) {
      continue;
    }

    return {
      name: canonicalizeSeriesWithAncestors(rawName, ancestorFolders),
      sequence: seq,
    };
  }

  return null;
}

/**
 * Combines embedded audio tag metadata (`ffprobe`) with filename/folder path fallback metadata
 * using consistent rules across both inbox and library scans.
 */
export function combineProbeAndPathMetadata(
  input: CombineProbeAndPathInput
): CombinedProbeAndPathMetadata {
  const { probe, isMultiFile, pathFallback, rawFallbackTitle, splitNames } = input;

  // 1. Authors: demote studio/publisher names ("GraphicAudio", "Full Cast") when path has a real author
  const rawTaggedAuthors = splitNames(probe?.albumArtist ?? probe?.artist).filter(
    (name) => !isPlaceholderAuthorTag(name)
  );
  const nonStudioTaggedAuthors = rawTaggedAuthors.filter(
    (name) => !isStudioOrPublisherAuthorTag(name)
  );
  const studioTaggedAuthors = rawTaggedAuthors.filter((name) => isStudioOrPublisherAuthorTag(name));
  const pathAuthors = pathFallback?.author ? splitNames(pathFallback.author) : [];

  let authors: string[];
  let demotedStudios: string[] = [];
  if (nonStudioTaggedAuthors.length > 0) {
    authors = nonStudioTaggedAuthors;
    demotedStudios = studioTaggedAuthors;
  } else if (pathAuthors.length > 0) {
    authors = pathAuthors;
    demotedStudios = studioTaggedAuthors;
  } else {
    authors = rawTaggedAuthors;
  }

  // 2. Title: prefer album for multi-file and title for single-file, falling through when
  // the primary tag is a placeholder or SKU code (e.g. "STORMLIGHT0201")
  const titleCandidates = isMultiFile ? [probe?.album, probe?.title] : [probe?.title, probe?.album];
  let effectiveTaggedTitle: string | null = null;
  for (const cand of titleCandidates) {
    if (
      cand &&
      !isPlaceholderTitleTag(cand) &&
      !(pathFallback && isSeriesPlaceholderTitle(cand, pathFallback))
    ) {
      effectiveTaggedTitle = cand;
      break;
    }
  }

  // 3. Narrators & Publisher: preserve demoted studio tags when narrator/publisher is empty
  const taggedNarrators = splitNames(probe?.narrator).filter(
    (name) => !isPlaceholderAuthorTag(name)
  );
  const pathNarrators = pathFallback?.narrator ? splitNames(pathFallback.narrator) : [];
  const narrators =
    taggedNarrators.length > 0
      ? taggedNarrators
      : pathNarrators.length > 0
        ? pathNarrators
        : demotedStudios;

  const publisher = probe?.publisher ?? demotedStudios[0] ?? null;

  // 4. Series & Sequence: embedded series tags -> clean path series+index -> structured album/title tag -> path series
  // Guard against narrator subfolders (e.g. "Author/Series/Suzy Jackson/02.3 Book") leaking into
  // pathFallback.series when a caller did not pass knownNarrators into resolvePathFallbackMetadata.
  const effectivePathSeries =
    pathFallback?.series &&
    (narrators.length === 0 || !knownAuthorsMatchDir(narrators, pathFallback.series))
      ? pathFallback.series
      : null;

  const taggedSeriesList: CombinedSeriesEntry[] =
    probe?.seriesList && probe.seriesList.length > 0
      ? probe.seriesList.map((s) => ({ name: s.name, sequence: s.sequence }))
      : probe?.series
        ? [{ name: probe.series, sequence: probe.seriesIndex }]
        : [];
  const taggedSeriesIndex =
    taggedSeriesList.length > 0
      ? (taggedSeriesList[0]?.sequence ?? null)
      : (probe?.seriesIndex ?? null);

  let seriesList: CombinedSeriesEntry[];
  if (taggedSeriesList.length > 0) {
    seriesList = taggedSeriesList;
  } else if (effectivePathSeries && pathFallback?.seriesIndex) {
    seriesList = [
      {
        name: effectivePathSeries,
        sequence: taggedSeriesIndex ?? pathFallback.seriesIndex,
      },
    ];
  } else {
    const ancestorFolders = pathFallback?.cues.ancestorFolders ?? [];
    const tagDerivedSeries =
      extractSeriesFromTagTitle(probe?.album, ancestorFolders) ??
      extractSeriesFromTagTitle(probe?.title, ancestorFolders);
    if (tagDerivedSeries) {
      seriesList = [
        {
          name: tagDerivedSeries.name,
          sequence:
            taggedSeriesIndex ?? tagDerivedSeries.sequence ?? pathFallback?.seriesIndex ?? null,
        },
      ];
    } else if (effectivePathSeries) {
      seriesList = [
        {
          name: effectivePathSeries,
          sequence: taggedSeriesIndex ?? pathFallback?.seriesIndex ?? null,
        },
      ];
    } else {
      seriesList = [];
    }
  }

  const seriesIndex =
    seriesList.length > 0
      ? (seriesList[0]?.sequence ?? null)
      : (taggedSeriesIndex ?? pathFallback?.seriesIndex ?? null);

  const lowerTagKeys = new Set(Object.keys(probe?.rawTags ?? {}).map((k) => k.toLowerCase()));
  const hasAbridgedTag = lowerTagKeys.has('abridged');

  return {
    title: effectiveTaggedTitle || pathFallback?.title || rawFallbackTitle,
    authors,
    narrators,
    seriesList,
    seriesIndex,
    publisher,
    publishedYear: probe?.publishedYear ?? pathFallback?.publishedYear ?? null,
    asin: probe?.asin ?? pathFallback?.asin ?? null,
    abridged: hasAbridgedTag ? (probe?.abridged ?? false) : (pathFallback?.abridged ?? false),
  };
}
