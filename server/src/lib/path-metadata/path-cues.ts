import { basename, extname } from 'node:path';
import { extractSharedMultiFileStem } from './multi-file-stem';
import {
  cleanQueryTitle,
  extractEmbeddedAsin,
  extractPureSequenceValue,
  isBucketOrHiddenSegment,
  isPlaceholderTitleTag,
  knownAuthorsContainDifferentAuthor,
  knownAuthorsMatchDir,
  looksLikeAuthorSegment,
  normalizeForMatch,
  normalizePathPersonList,
  normalizeSequenceValue,
  stripAudioExtension,
} from './normalize';
import {
  parseSeriesCodePrefixedStem,
  parseSeriesPrefixedFolder,
  stripLeadingIndexFromStem,
} from './series-parsing';
import { extractInlineStemTokens, parseFilenameStem } from './stem-parser';
import {
  GENERIC_TRACK_STEM_REGEX,
  PATH_AUDIO_EXTENSIONS,
  type PathMetadataCues,
  type ResolvedPathFallback,
  SERIES_FOLDER_SUFFIX_REGEX,
} from './types-and-patterns';

function buildKnownNarratorCandidates(
  knownNarrators: string[] | undefined,
  cues: Pick<PathMetadataCues, 'filenameNarrator' | 'folderNarrator'>
): string[] {
  const out: string[] = [];
  if (knownNarrators) {
    for (const n of knownNarrators) {
      if (n.trim()) out.push(n.trim());
    }
  }
  for (const raw of [cues.filenameNarrator, cues.folderNarrator]) {
    if (!raw) continue;
    for (const part of raw.split(/[,;]+/)) {
      if (part.trim()) out.push(part.trim());
    }
  }
  return out;
}

function resolveSeriesDirFromAncestors(
  dirs: string[],
  startIndex: number,
  knownAuthors: string[] | undefined,
  folderAuthor: string | null,
  knownNarrators: string[] | undefined,
  cues: Pick<PathMetadataCues, 'filenameNarrator' | 'folderNarrator'>
): { seriesDir: string | null; skippedNarratorDir: string | null } {
  const narratorCandidates = buildKnownNarratorCandidates(knownNarrators, cues);
  let skippedNarratorDir: string | null = null;

  for (let idx = startIndex; idx >= 0; idx--) {
    const candidate = dirs[idx]!;
    if (narratorCandidates.length > 0 && knownAuthorsMatchDir(narratorCandidates, candidate)) {
      if (!skippedNarratorDir) skippedNarratorDir = candidate;
      continue;
    }

    if (skippedNarratorDir) {
      const matchesAuthor =
        knownAuthorsMatchDir(knownAuthors, candidate) ||
        (folderAuthor !== null &&
          normalizeForMatch(folderAuthor) === normalizeForMatch(candidate)) ||
        (idx === 0 && looksLikeAuthorSegment(candidate));
      if (matchesAuthor) {
        return { seriesDir: null, skippedNarratorDir };
      }
    }

    return { seriesDir: candidate, skippedNarratorDir };
  }

  return { seriesDir: null, skippedNarratorDir };
}

/**
 * Extracts structured metadata cues (ASIN, title, author, narrator, series, sequence,
 * publish year, abridged) from a book's relative path and track filename(s).
 *
 * Accepts either a single primary track filename or an array of all track filenames in
 * the book group (enabling shared stem extraction on multi-part .m4b/.mp3 books).
 */
export function extractPathMetadataCues(
  relativePath: string | null | undefined,
  trackFilenamesOrPrimary?: string | string[] | null,
  knownAuthors?: string[],
  knownNarrators?: string[]
): PathMetadataCues {
  const cues: PathMetadataCues = {
    asin: null,
    parentFolder: null,
    ancestorFolders: [],
    filenameTitle: null,
    filenameAuthor: null,
    filenameNarrator: null,
    filenameSeries: null,
    filenameSequence: null,
    filenameSequenceStrength: null,
    filenameYear: null,
    filenameAbridged: null,
    folderTitle: null,
    folderAuthor: null,
    folderNarrator: null,
    folderSeries: null,
    folderSequence: null,
    folderSequenceStrength: null,
    folderYear: null,
    folderAbridged: null,
  };

  const normalizedRel = (relativePath ?? '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  const rawSegments = normalizedRel ? normalizedRel.split('/').filter(Boolean) : [];

  const lastSeg = rawSegments[rawSegments.length - 1] ?? '';
  const relIsAudioFile =
    lastSeg.length > 0 && PATH_AUDIO_EXTENSIONS.has(extname(lastSeg).toLowerCase());
  const dirSegments = relIsAudioFile ? rawSegments.slice(0, -1) : rawSegments;

  // Resolve effective filename stem (single file OR shared multi-part stem)
  const trackFiles = Array.isArray(trackFilenamesOrPrimary)
    ? trackFilenamesOrPrimary.filter((f) => typeof f === 'string' && f.trim().length > 0)
    : trackFilenamesOrPrimary?.trim()
      ? [trackFilenamesOrPrimary.trim()]
      : relIsAudioFile
        ? [lastSeg]
        : [];

  let effectiveStem: string | null = null;
  if (trackFiles.length === 1) {
    const stem = stripAudioExtension(basename(trackFiles[0]!)).trim();
    if (stem && !GENERIC_TRACK_STEM_REGEX.test(stem) && !isPlaceholderTitleTag(stem)) {
      effectiveStem = stem;
    }
  } else if (trackFiles.length > 1) {
    effectiveStem = extractSharedMultiFileStem(trackFiles);
  }

  // Clean folder segments (skip leading-underscore/hidden/generic bucket folders & disc subdirs)
  const meaningfulDirs = dirSegments.filter((seg) => !isBucketOrHiddenSegment(seg));
  const immediateParentDir = relIsAudioFile
    ? (meaningfulDirs[meaningfulDirs.length - 1] ?? null)
    : meaningfulDirs.length >= 2
      ? (meaningfulDirs[meaningfulDirs.length - 2] ?? null)
      : null;
  cues.parentFolder = immediateParentDir;
  cues.ancestorFolders = relIsAudioFile ? meaningfulDirs : meaningfulDirs.slice(0, -1);

  // 1. Parse filename stem
  let filenameAsin: string | null = null;
  if (effectiveStem) {
    const parsedFn = parseFilenameStem(
      effectiveStem,
      meaningfulDirs,
      knownAuthors,
      immediateParentDir
    );
    cues.filenameTitle = parsedFn.title;
    cues.filenameAuthor = parsedFn.author;
    cues.filenameNarrator = parsedFn.narrator;
    cues.filenameSeries = parsedFn.series;
    cues.filenameSequence = parsedFn.sequence;
    cues.filenameSequenceStrength = parsedFn.sequenceStrength;
    cues.filenameYear = parsedFn.publishedYear;
    cues.filenameAbridged = parsedFn.abridged;
    filenameAsin = parsedFn.asin;
  } else {
    // Still check embedded ASIN in raw track filename(s) even if stem was generic
    for (const f of trackFiles) {
      const found = extractEmbeddedAsin(f);
      if (found) {
        filenameAsin = found;
        break;
      }
    }
  }

  // 2. Parse folder hierarchy
  let folderAsin: string | null = null;
  if (meaningfulDirs.length >= 1) {
    if (relIsAudioFile) {
      // Standalone file inside folders:
      // - Depth >= 2: Author/.../Series/Book.m4b (preserves immediate parent as series)
      // - Depth === 1: Author/Book.m4b OR Series/Book.m4b (disambiguated!)
      if (meaningfulDirs.length >= 2) {
        const firstDir = meaningfulDirs[0]!;
        const lastDir = meaningfulDirs[meaningfulDirs.length - 1]!;
        const candidateAuthor = normalizePathPersonList(firstDir);
        if (candidateAuthor && looksLikeAuthorSegment(candidateAuthor)) {
          cues.folderAuthor = candidateAuthor;
        }

        // In deep paths like "Author/Universe/Series/03 - Book Title/CODE0301.m4b",
        // an indexed immediate parent folder is a per-book wrapper rather than the series folder.
        const lastDirLeading =
          meaningfulDirs.length >= 3 ? stripLeadingIndexFromStem(lastDir) : null;
        if (lastDirLeading?.sequence) {
          const resolved = resolveSeriesDirFromAncestors(
            meaningfulDirs,
            meaningfulDirs.length - 2,
            knownAuthors,
            cues.folderAuthor,
            knownNarrators,
            cues
          );
          cues.folderSeries = resolved.seriesDir;
          if (resolved.skippedNarratorDir && !cues.folderNarrator) {
            cues.folderNarrator = normalizePathPersonList(resolved.skippedNarratorDir);
          }
          if (!cues.folderSequence) {
            cues.folderSequence = lastDirLeading.sequence;
            cues.folderSequenceStrength = 'strong';
          }
          const wrapperTokens = extractInlineStemTokens(lastDirLeading.rest);
          cues.folderTitle = wrapperTokens.working || lastDirLeading.rest;
        } else {
          const resolved = resolveSeriesDirFromAncestors(
            meaningfulDirs,
            meaningfulDirs.length - 1,
            knownAuthors,
            cues.folderAuthor,
            knownNarrators,
            cues
          );
          cues.folderSeries = resolved.seriesDir;
          if (resolved.skippedNarratorDir && !cues.folderNarrator) {
            cues.folderNarrator = normalizePathPersonList(resolved.skippedNarratorDir);
          }
        }
      } else {
        const onlyDir = meaningfulDirs[0]!;
        const normOnly = normalizeForMatch(onlyDir);
        const normFnSeries = normalizeForMatch(cues.filenameSeries);
        const fnSeriesPrefix =
          effectiveStem !== null ? parseSeriesPrefixedFolder(effectiveStem, onlyDir) : null;
        const fnCodePrefix =
          effectiveStem !== null ? parseSeriesCodePrefixedStem(effectiveStem, onlyDir) : null;
        const fnStartsWithDir =
          fnSeriesPrefix !== null || Boolean(fnCodePrefix?.matchedParentSeries);
        const fnHasDifferentAuthor =
          (Boolean(cues.filenameAuthor) && normalizeForMatch(cues.filenameAuthor) !== normOnly) ||
          knownAuthorsContainDifferentAuthor(knownAuthors, onlyDir);

        const onlyDirIsSeries =
          (normFnSeries.length > 0 && normOnly === normFnSeries) ||
          fnStartsWithDir ||
          SERIES_FOLDER_SUFFIX_REGEX.test(onlyDir) ||
          (Boolean(cues.filenameSequence) && fnHasDifferentAuthor);

        if (onlyDirIsSeries) {
          cues.folderSeries = onlyDir;
          if (fnSeriesPrefix) {
            if (fnSeriesPrefix.title && !cues.filenameSeries) {
              cues.filenameTitle = fnSeriesPrefix.title;
            }
            if (fnSeriesPrefix.sequence && !cues.filenameSequence) {
              cues.filenameSequence = fnSeriesPrefix.sequence;
              cues.filenameSequenceStrength = 'strong';
            }
          }
        } else if (looksLikeAuthorSegment(onlyDir)) {
          cues.folderAuthor = normalizePathPersonList(onlyDir);
        }
      }
    } else {
      // Folder-based book
      const bookDir = meaningfulDirs[meaningfulDirs.length - 1]!;
      const parentDir =
        meaningfulDirs.length >= 2 ? meaningfulDirs[meaningfulDirs.length - 2]! : null;
      const grandParentDir =
        meaningfulDirs.length >= 3 ? meaningfulDirs[meaningfulDirs.length - 3]! : null;

      // Extract inline folder tokens first ({Narrator}, [ASIN], (2025), (Unabridged)/(Abridged))
      const folderTokens = extractInlineStemTokens(bookDir);
      folderAsin = folderTokens.asin;
      cues.folderNarrator = folderTokens.narrator;
      cues.folderYear = folderTokens.publishedYear;
      cues.folderAbridged = folderTokens.abridged;

      const resolvedSeriesAncestor =
        meaningfulDirs.length >= 2
          ? resolveSeriesDirFromAncestors(
              meaningfulDirs,
              meaningfulDirs.length - 2,
              knownAuthors,
              cues.folderAuthor,
              knownNarrators,
              cues
            )
          : { seriesDir: null, skippedNarratorDir: null };
      if (resolvedSeriesAncestor.skippedNarratorDir && !cues.folderNarrator) {
        cues.folderNarrator = normalizePathPersonList(resolvedSeriesAncestor.skippedNarratorDir);
      }
      const effectiveSeriesParentDir = resolvedSeriesAncestor.seriesDir;

      const parentMatchesKnownAuthor =
        meaningfulDirs.length === 2 &&
        parentDir !== null &&
        knownAuthorsMatchDir(knownAuthors, parentDir);

      const resolveAuthorFromAncestors = (): string | null => {
        const candidates =
          meaningfulDirs.length >= 4
            ? [meaningfulDirs[0]!, grandParentDir].filter((d): d is string => Boolean(d))
            : grandParentDir
              ? [grandParentDir]
              : [];
        for (const dir of candidates) {
          if (SERIES_FOLDER_SUFFIX_REGEX.test(dir)) continue;
          const candidateAuthor = normalizePathPersonList(dir);
          if (candidateAuthor && looksLikeAuthorSegment(candidateAuthor)) {
            return candidateAuthor;
          }
        }
        return null;
      };

      let parsedSeriesFolder =
        parentDir && !parentMatchesKnownAuthor
          ? parseSeriesPrefixedFolder(folderTokens.working, parentDir)
          : null;
      if (!parsedSeriesFolder && meaningfulDirs.length >= 4) {
        // Check higher ancestor series folders (e.g. "Author/Universe/Series/BookWrapper/Series 3 - Title (1 of 6)")
        for (let i = meaningfulDirs.length - 3; i >= 1; i--) {
          const ancestor = meaningfulDirs[i]!;
          if (knownAuthorsMatchDir(knownAuthors, ancestor)) continue;
          const matched = parseSeriesPrefixedFolder(folderTokens.working, ancestor);
          if (matched) {
            parsedSeriesFolder = matched;
            break;
          }
        }
      }
      const parsedSeriesCodeFolder = !parsedSeriesFolder
        ? parseSeriesCodePrefixedStem(
            folderTokens.working,
            parentMatchesKnownAuthor ? null : parentDir
          )
        : null;
      const pureFolderSeq =
        !parsedSeriesFolder && !parsedSeriesCodeFolder && parentDir && !parentMatchesKnownAuthor
          ? extractPureSequenceValue(folderTokens.working)
          : null;

      if (parsedSeriesFolder) {
        cues.folderSeries = parsedSeriesFolder.series;
        cues.folderSequence = parsedSeriesFolder.sequence;
        cues.folderSequenceStrength = parsedSeriesFolder.sequence ? 'strong' : null;
        cues.folderTitle = parsedSeriesFolder.title;
        const ancestorAuthor = resolveAuthorFromAncestors();
        if (ancestorAuthor) {
          cues.folderAuthor = ancestorAuthor;
        }
      } else if (parsedSeriesCodeFolder?.matchedParentSeries) {
        cues.folderSeries = parsedSeriesCodeFolder.series;
        cues.folderSequence = parsedSeriesCodeFolder.sequence;
        cues.folderSequenceStrength = 'strong';
        if (parsedSeriesCodeFolder.title) {
          const parsedRemainder = parseFilenameStem(
            parsedSeriesCodeFolder.title,
            meaningfulDirs.slice(0, -1),
            knownAuthors
          );
          cues.folderTitle = parsedRemainder.title ?? parsedSeriesCodeFolder.title;
          if (parsedRemainder.author) cues.folderAuthor = parsedRemainder.author;
        } else {
          cues.folderTitle = null;
        }
        if (!cues.folderAuthor && grandParentDir && looksLikeAuthorSegment(grandParentDir)) {
          cues.folderAuthor = normalizePathPersonList(grandParentDir);
        }
      } else if (pureFolderSeq && effectiveSeriesParentDir) {
        // Pure-sequence folder inside a parent folder ("Discworld/09", "Discworld/Book 09", "Discworld/#9")
        cues.folderSeries = effectiveSeriesParentDir;
        cues.folderSequence = pureFolderSeq;
        cues.folderSequenceStrength = 'strong';
        cues.folderTitle = null;
        if (grandParentDir && looksLikeAuthorSegment(grandParentDir)) {
          cues.folderAuthor = normalizePathPersonList(grandParentDir);
        }
      } else {
        const confirmedSeriesForLeading =
          meaningfulDirs.length >= 3 && effectiveSeriesParentDir
            ? effectiveSeriesParentDir
            : effectiveSeriesParentDir &&
                cues.filenameSeries &&
                normalizeForMatch(effectiveSeriesParentDir) ===
                  normalizeForMatch(cues.filenameSeries)
              ? effectiveSeriesParentDir
              : null;

        let folderWorking = folderTokens.working;
        if (parsedSeriesCodeFolder) {
          cues.folderSequence = parsedSeriesCodeFolder.sequence;
          cues.folderSequenceStrength = 'strong';
          folderWorking = parsedSeriesCodeFolder.title ?? '';
        } else {
          const leading = stripLeadingIndexFromStem(folderWorking, confirmedSeriesForLeading);
          folderWorking = leading.rest;
          if (leading.sequence) {
            cues.folderSequence = leading.sequence;
            cues.folderSequenceStrength = 'strong';
          }
        }

        // Also check parenthetical series or author delimiter inside book folder name itself
        // e.g. "Homecoming (Broken Universe #1) - D.K. Landtroop"
        const folderParsed = parseFilenameStem(
          folderWorking,
          meaningfulDirs.slice(0, -1),
          knownAuthors
        );
        if (folderParsed.series) cues.folderSeries = folderParsed.series;
        if (folderParsed.sequence && !cues.folderSequence) {
          cues.folderSequence = folderParsed.sequence;
          cues.folderSequenceStrength = folderParsed.sequenceStrength;
        }
        if (folderParsed.author) cues.folderAuthor = folderParsed.author;
        cues.folderTitle = folderParsed.title;

        if (meaningfulDirs.length >= 3) {
          if (!cues.folderAuthor) {
            const ancestorAuthor = resolveAuthorFromAncestors();
            if (ancestorAuthor) {
              cues.folderAuthor = ancestorAuthor;
            }
          }
          if (!cues.folderSeries && effectiveSeriesParentDir) {
            cues.folderSeries = effectiveSeriesParentDir;
          }
        } else if (meaningfulDirs.length === 2 && effectiveSeriesParentDir) {
          const normParent = normalizeForMatch(effectiveSeriesParentDir);
          const normFnSeries = normalizeForMatch(cues.filenameSeries);
          const normFolderSeries = normalizeForMatch(cues.folderSeries);
          const hasExplicitDifferentAuthor =
            (Boolean(cues.filenameAuthor) &&
              normalizeForMatch(cues.filenameAuthor) !== normParent) ||
            (Boolean(cues.folderAuthor) && normalizeForMatch(cues.folderAuthor) !== normParent) ||
            knownAuthorsContainDifferentAuthor(knownAuthors, effectiveSeriesParentDir);

          const parentIsSeries =
            (normFnSeries.length > 0 && normParent === normFnSeries) ||
            (normFolderSeries.length > 0 && normParent === normFolderSeries) ||
            SERIES_FOLDER_SUFFIX_REGEX.test(effectiveSeriesParentDir) ||
            (Boolean(cues.folderSequence || cues.filenameSequence) && hasExplicitDifferentAuthor);

          if (parentIsSeries) {
            cues.folderSeries = effectiveSeriesParentDir;
          } else if (!cues.folderAuthor && looksLikeAuthorSegment(effectiveSeriesParentDir)) {
            cues.folderAuthor = normalizePathPersonList(effectiveSeriesParentDir);
          }
        }
      }
    }
  }

  cues.asin = filenameAsin ?? folderAsin ?? extractEmbeddedAsin(normalizedRel);
  return cues;
}

function selectPreferredPathSequence(cues: PathMetadataCues): string | null {
  if (cues.filenameSequence && cues.folderSequence) {
    if (cues.folderSequenceStrength === 'strong' && cues.filenameSequenceStrength !== 'strong') {
      return cues.folderSequence;
    }
    return cues.filenameSequence;
  }
  return cues.filenameSequence ?? cues.folderSequence ?? null;
}

function titleMatchesSeriesOrSeriesNumber(title: string, series: string): boolean {
  const normTitle = normalizeForMatch(title);
  const normSeries = normalizeForMatch(series);
  if (!normTitle || !normSeries || normSeries.length < 3) return false;
  if (normTitle === normSeries) return true;
  if (
    normTitle.startsWith(`${normSeries} `) &&
    /^(?:(?:book|bk|vol|volume|part|pt|tome)\s+)?\d+(?:\.\d+)?$/.test(
      normTitle.slice(normSeries.length + 1).trim()
    )
  ) {
    return true;
  }
  return false;
}

/**
 * Resolves unified scanner fallback metadata (title, author, narrator, series, sequence,
 * publishedYear, ASIN, abridged) from a book's folder path and track filename(s).
 */
export function resolvePathFallbackMetadata(opts: {
  relativePath: string;
  trackFilenames?: string[];
  isSingleFile?: boolean;
  knownAuthors?: string[];
  knownNarrators?: string[];
}): ResolvedPathFallback {
  const cues = extractPathMetadataCues(
    opts.relativePath,
    opts.trackFilenames,
    opts.knownAuthors,
    opts.knownNarrators
  );

  const normalizedRel = opts.relativePath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  const rawLastSeg = basename(normalizedRel);
  const rawStem = stripAudioExtension(rawLastSeg) || rawLastSeg;

  const series = cues.filenameSeries ?? cues.folderSeries ?? null;
  const seriesIndex = selectPreferredPathSequence(cues);
  const author = cues.filenameAuthor ?? cues.folderAuthor ?? null;
  const narrator = cues.filenameNarrator ?? cues.folderNarrator ?? null;
  const publishedYear = cues.filenameYear ?? cues.folderYear ?? null;
  const asin = cues.asin;
  const abridged = cues.filenameAbridged ?? cues.folderAbridged ?? null;

  // Choose the cleanest title from filename vs folder vs synthesized series+number / raw stem
  let title: string | null = null;
  if (cues.filenameTitle && cues.folderTitle) {
    const fnIsSeriesPlaceholder =
      series !== null && titleMatchesSeriesOrSeriesNumber(cues.filenameTitle, series);
    const folderIsSeriesPlaceholder =
      series !== null && titleMatchesSeriesOrSeriesNumber(cues.folderTitle, series);

    if (folderIsSeriesPlaceholder && !fnIsSeriesPlaceholder) {
      title = cues.filenameTitle;
    } else if (fnIsSeriesPlaceholder && !folderIsSeriesPlaceholder) {
      title = cues.folderTitle;
    } else if (
      cues.filenameSeries ||
      cues.filenameAuthor ||
      cues.filenameNarrator ||
      cues.filenameYear
    ) {
      // Filename had rich structured metadata (e.g. "Homecoming (Broken Universe #1) - D.K. Landtroop")
      title = cues.filenameTitle;
    } else {
      title = cues.folderTitle;
    }
  } else if (cues.folderTitle || cues.filenameTitle) {
    title = cues.folderTitle ?? cues.filenameTitle;
  } else if (series && seriesIndex) {
    title = `${series} Book ${seriesIndex}`;
  } else {
    title = cleanQueryTitle(rawStem) || rawStem;
  }

  if (!title?.trim()) {
    title = cleanQueryTitle(rawStem) || rawStem;
  }

  const hasDistinctBookTitle =
    series !== null &&
    title.trim().length >= 2 &&
    !titleMatchesSeriesOrSeriesNumber(title, series) &&
    normalizeForMatch(title) !== normalizeForMatch(series);

  return {
    title: title.trim(),
    author,
    narrator,
    series,
    seriesIndex,
    publishedYear,
    asin,
    abridged,
    hasDistinctBookTitle,
    cues,
  };
}

/**
 * Returns true when an embedded audio `title` tag is merely a placeholder repeating the
 * series name or "<Series> <Book #>" (e.g. "Broken Universe 01") while the book's path
 * and filename unambiguously identify a distinct book title ("Homecoming") in that series.
 */
export function isSeriesPlaceholderTitle(
  embeddedTitle: string | null | undefined,
  fallback: ResolvedPathFallback
): boolean {
  if (
    !embeddedTitle ||
    !fallback.hasDistinctBookTitle ||
    !fallback.series ||
    !fallback.seriesIndex
  ) {
    return false;
  }
  const normEmbedded = normalizeForMatch(embeddedTitle);
  const normSeries = normalizeForMatch(fallback.series);
  const normSeq = normalizeSequenceValue(fallback.seriesIndex);
  if (!normEmbedded || normSeries.length < 3 || !normSeq) return false;

  if (normEmbedded === normSeries) return true;

  if (normEmbedded.startsWith(`${normSeries} `)) {
    const rest = normEmbedded.slice(normSeries.length + 1).trim();
    if (rest === normSeq) return true;
    const explicitRest = rest.match(/^(?:book|bk|vol|volume|part|pt|tome)\s+(.+)$/);
    if (explicitRest?.[1] && normalizeSequenceValue(explicitRest[1]) === normSeq) {
      return true;
    }
  }

  return false;
}
