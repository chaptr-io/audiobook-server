import { existsSync } from 'node:fs';
import { basename, extname, resolve } from 'node:path';
import { asc, inArray, isNull } from 'drizzle-orm';
import { books, type LibraryFolder, libraries, libraryFolders, tracks } from '../../db/schema';
import { getInboxConfig } from '../../lib/app-settings';
import {
  extractSequenceMaxInt,
  type LibraryOrganizationConfig,
  type OrganizeBookTemplateContext,
  parseLibraryOrganizationConfig,
  renderBookFolderPath,
  renderTrackFilename,
  validateAndNormalizeManualFolderPath,
} from '../../lib/organizer-template';
import { normalizeForMatch } from '../../lib/path-metadata';
import {
  isEmptyDir,
  isStrictlyDescendantCaseInsensitive,
  isStrictlyInsideRoot,
  normalizeRelPosix,
  pathsOverlapCaseInsensitive,
} from '../../lib/path-safety';
import { isStandaloneAudioRelativePath } from '../../lib/series-folder';
import { computeSeriesStatsFromBooks } from '../organizer/series-stats';
import { MAX_WINDOWS_PATH_WARNING, type SeriesAggregateStats } from '../organizer/types';
import { type BookRelationsDTO, loadBookRelationsMap, splitNames } from '../relations';
import { normalizeInboxAudioFilename } from './scan';
import {
  type InboxDeps,
  type InboxDuplicateWarning,
  type InboxPreviewInput,
  type InboxStagedItem,
  type InboxTrackInfo,
  InboxValidationError,
} from './types';
import { computeQuickFileFingerprint } from './upload';

const DRAMATIZED_EDITION_RE = /\bdramatized(?:\s+adaptation)?\b/i;
const NARRATOR_SERIES_DISAMBIGUATION_NOTE =
  'Added narrator to series name to resolve destination conflict';
const NARRATOR_TITLE_DISAMBIGUATION_NOTE =
  'Added narrator to title to resolve destination conflict';

export function getPrimaryNarrator(
  narrators: ReadonlyArray<string> | null | undefined,
  fallback?: string | null
): string | null {
  if (narrators) {
    for (const raw of narrators) {
      const trimmed = raw.trim();
      if (trimmed) return trimmed;
    }
  }
  if (fallback) {
    const parts = splitNames(fallback);
    if (parts[0]?.trim()) return parts[0].trim();
  }
  return null;
}

function appendNarratorInParens(value: string, narrator: string): string {
  const cleanValue = value.trim();
  const cleanNarrator = narrator.trim();
  if (!cleanValue || !cleanNarrator) return cleanValue;
  const suffix = `(${cleanNarrator})`;
  if (cleanValue.toLowerCase().endsWith(suffix.toLowerCase())) {
    return cleanValue;
  }
  return `${cleanValue} ${suffix}`;
}

export function appendNarratorToSeries(series: string, narrator: string): string {
  return appendNarratorInParens(series, narrator);
}

export function appendNarratorToTitle(title: string, narrator: string): string {
  return appendNarratorInParens(title, narrator);
}

interface SeriesEntryLike {
  name: string;
  seq: string | null;
}

interface EditionContext {
  title: string | null | undefined;
  subtitle: string | null | undefined;
  seriesEntries: SeriesEntryLike[];
  primaryNarrator?: string | null;
}

function normalizeSeriesIndex(raw: string | null | undefined): string | null {
  const trimmed = (raw ?? '').trim().replace(/^#\s*/, '');
  if (!trimmed) return null;
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    return String(Number(trimmed));
  }
  return trimmed.toLowerCase();
}

function isDramatizedEdition(ctx: EditionContext): boolean {
  if (ctx.title && DRAMATIZED_EDITION_RE.test(ctx.title)) return true;
  if (ctx.subtitle && DRAMATIZED_EDITION_RE.test(ctx.subtitle)) return true;
  return ctx.seriesEntries.some((s) => DRAMATIZED_EDITION_RE.test(s.name));
}

function isDistinctEditionOrSeriesEntry(a: EditionContext, b: EditionContext): boolean {
  // Dramatized adaptations and standard editions are distinct works (especially when
  // `dramatizedInSeries` moves `(Dramatized)` from the title into the series name).
  if (isDramatizedEdition(a) !== isDramatizedEdition(b)) {
    return true;
  }

  const normNarratorA = a.primaryNarrator ? normalizeForMatch(a.primaryNarrator) : '';
  const normNarratorB = b.primaryNarrator ? normalizeForMatch(b.primaryNarrator) : '';
  if (normNarratorA && normNarratorB && normNarratorA !== normNarratorB) {
    return true;
  }

  for (const sa of a.seriesEntries) {
    const aName = normalizeForMatch(sa.name);
    const aSeq = normalizeSeriesIndex(sa.seq);
    if (!aName || !aSeq) continue;
    const matching = b.seriesEntries.find((sb) => normalizeForMatch(sb.name) === aName);
    if (matching) {
      const bSeq = normalizeSeriesIndex(matching.seq);
      if (bSeq !== null && bSeq !== aSeq) {
        return true;
      }
    }
  }

  return false;
}

function extractAudioExtensions(filenames: ReadonlyArray<string>): string[] {
  const exts = new Set<string>();
  for (const filename of filenames) {
    const ext = extname(filename).trim().toLowerCase();
    if (ext) exts.add(ext);
  }
  return Array.from(exts).sort();
}

function formatExtensionDiffSuffix(
  itemExts: ReadonlyArray<string>,
  otherExts: ReadonlyArray<string>
): string {
  if (itemExts.length === 0 || otherExts.length === 0) return '';
  const itemKey = itemExts.join('/');
  const otherKey = otherExts.join('/');
  if (itemKey === otherKey) return '';
  return ` (different format: ${itemKey} vs ${otherKey})`;
}

export function previewInboxItems(deps: InboxDeps, inputs: InboxPreviewInput[]): InboxStagedItem[] {
  const { db } = deps;
  if (inputs.length === 0) return [];

  const allLibraries = db
    .select()
    .from(libraries)
    .orderBy(asc(libraries.displayOrder), asc(libraries.createdAt))
    .all();
  const libById = new Map(allLibraries.map((l) => [l.id, l]));

  const allFolders = db.select().from(libraryFolders).orderBy(asc(libraryFolders.createdAt)).all();
  const folderById = new Map(allFolders.map((f) => [f.id, f]));
  const foldersByLibId = new Map<string, LibraryFolder[]>();
  for (const f of allFolders) {
    const list = foldersByLibId.get(f.libraryId) ?? [];
    list.push(f);
    foldersByLibId.set(f.libraryId, list);
  }

  // Load only the columns needed for duplicate checks & folder collision checks
  const allDbBooks = db
    .select({
      id: books.id,
      libraryId: books.libraryId,
      folderId: books.folderId,
      relativePath: books.relativePath,
      title: books.title,
      subtitle: books.subtitle,
      author: books.author,
      narrator: books.narrator,
      series: books.series,
      seriesIndex: books.seriesIndex,
      asin: books.asin,
      isbn: books.isbn,
      missingAt: books.missingAt,
    })
    .from(books)
    .where(isNull(books.trashedAt))
    .all();
  const relMap: Map<string, BookRelationsDTO> =
    allDbBooks.length > 0
      ? loadBookRelationsMap(db, undefined, { includeMediaStats: false })
      : new Map();

  // Prefer active (non-missing) books first when building duplicate lookup maps
  const orderedDbBooks = [
    ...allDbBooks.filter((b) => b.missingAt === null),
    ...allDbBooks.filter((b) => b.missingAt !== null),
  ];

  const normalizeIsbn = (raw: string | null | undefined): string =>
    (raw ?? '').replace(/[^0-9a-zA-Z]/g, '').toUpperCase();

  const getDbBookPrimaryNarrator = (hit: (typeof orderedDbBooks)[number]): string | null => {
    const rel = relMap.get(hit.id);
    return getPrimaryNarrator(
      rel && rel.narrators.length > 0 ? rel.narrators.map((n) => n.name) : null,
      hit.narrator
    );
  };

  const getStagedEditionContext = (
    item: Pick<InboxPreviewInput, 'title' | 'subtitle' | 'series' | 'seriesIndex' | 'narrators'>
  ): EditionContext => ({
    title: item.title,
    subtitle: item.subtitle,
    seriesEntries: item.series?.trim()
      ? [{ name: item.series, seq: item.seriesIndex ?? null }]
      : [],
    primaryNarrator: getPrimaryNarrator(item.narrators),
  });

  const getDbBookEditionContext = (hit: (typeof orderedDbBooks)[number]): EditionContext => {
    const rel = relMap.get(hit.id);
    const seriesEntries =
      rel && rel.seriesList.length > 0
        ? rel.seriesList.map((s) => ({ name: s.name, seq: s.sequence }))
        : hit.series
          ? [{ name: hit.series, seq: hit.seriesIndex }]
          : [];
    return {
      title: hit.title,
      subtitle: hit.subtitle,
      seriesEntries,
      primaryNarrator: getDbBookPrimaryNarrator(hit),
    };
  };

  const buildSortedAuthorsKey = (authorsList: string[]): string => {
    const normalized = authorsList
      .map((a) => normalizeForMatch(a))
      .filter(Boolean)
      .sort();
    return normalized.join('|');
  };

  const dbByAsin = new Map<string, typeof orderedDbBooks>();
  const dbByIsbn = new Map<string, typeof orderedDbBooks>();
  const dbByTitleSortedAuthors = new Map<string, typeof orderedDbBooks>();
  const dbByTitlePrimaryAuthor = new Map<string, typeof orderedDbBooks>();

  for (const b of orderedDbBooks) {
    if (b.asin?.trim()) {
      const k = b.asin.trim().toUpperCase();
      const list = dbByAsin.get(k) ?? [];
      list.push(b);
      dbByAsin.set(k, list);
    }
    const cleanIsbn = normalizeIsbn(b.isbn);
    if (cleanIsbn) {
      const list = dbByIsbn.get(cleanIsbn) ?? [];
      list.push(b);
      dbByIsbn.set(cleanIsbn, list);
    }
    const normTitle = normalizeForMatch(b.title);
    if (normTitle) {
      const rel = relMap.get(b.id);
      const authorNames =
        rel && rel.authors.length > 0 ? rel.authors.map((a) => a.name) : splitNames(b.author);
      const primaryAuthor = authorNames[0] ?? '';
      const sortedAuthorsKey = buildSortedAuthorsKey(authorNames);

      const tsaKey = `${normTitle}::${sortedAuthorsKey}`;
      const tsaList = dbByTitleSortedAuthors.get(tsaKey) ?? [];
      tsaList.push(b);
      dbByTitleSortedAuthors.set(tsaKey, tsaList);

      const tpaKey = `${normTitle}::${normalizeForMatch(primaryAuthor)}`;
      const tpaList = dbByTitlePrimaryAuthor.get(tpaKey) ?? [];
      tpaList.push(b);
      dbByTitlePrimaryAuthor.set(tpaKey, tpaList);
    }
  }

  const dbBooksByFolderId = new Map<string, typeof allDbBooks>();
  const activeDbBooksByLibId = new Map<string, typeof allDbBooks>();
  for (const b of allDbBooks) {
    if (b.folderId) {
      const list = dbBooksByFolderId.get(b.folderId) ?? [];
      list.push(b);
      dbBooksByFolderId.set(b.folderId, list);
    }
    if (b.libraryId && b.missingAt === null) {
      const libList = activeDbBooksByLibId.get(b.libraryId) ?? [];
      libList.push(b);
      activeDbBooksByLibId.set(b.libraryId, libList);
    }
  }

  // Compute per-library organization configs and series stats augmented by staged items
  const orgConfigByLibId = new Map<string, LibraryOrganizationConfig>();
  const seriesStatsByLibId = new Map<string, Map<string, SeriesAggregateStats>>();

  for (const item of inputs) {
    const lib = libById.get(item.targetLibraryId);
    if (!lib) continue;
    if (!orgConfigByLibId.has(lib.id)) {
      orgConfigByLibId.set(lib.id, parseLibraryOrganizationConfig(lib.organizationConfigJson));
      seriesStatsByLibId.set(
        lib.id,
        computeSeriesStatsFromBooks(activeDbBooksByLibId.get(lib.id) ?? [], relMap)
      );
    }

    const seriesName = item.series?.trim();
    if (seriesName) {
      const statsMap = seriesStatsByLibId.get(lib.id)!;
      const key = seriesName.toLowerCase();
      const existing = statsMap.get(key);
      const seqMax = extractSequenceMaxInt(item.seriesIndex) ?? 0;
      const primaryAuthor = item.authors[0]?.trim() || null;
      if (existing) {
        if (seqMax > existing.maxSequenceInt) {
          existing.maxSequenceInt = seqMax;
        }
        if (!existing.canonicalAuthor && primaryAuthor) {
          existing.canonicalAuthor = primaryAuthor;
        }
      } else {
        statsMap.set(key, {
          maxSequenceInt: seqMax,
          canonicalAuthor: primaryAuthor,
        });
      }
    }
  }

  const evaluateItemPlacement = (
    item: InboxPreviewInput,
    lib: (typeof allLibraries)[number],
    targetFolder: LibraryFolder | null,
    overrides?: { series?: string | null; title?: string }
  ) => {
    const orgConfig =
      orgConfigByLibId.get(lib.id) ?? parseLibraryOrganizationConfig(lib.organizationConfigJson);
    const effectiveTitle = (overrides?.title ?? item.title).trim() || 'Untitled';
    const effectiveSeries =
      (overrides && 'series' in overrides ? overrides.series : item.series)?.trim() || null;
    const seriesStats = effectiveSeries
      ? seriesStatsByLibId.get(lib.id)?.get(effectiveSeries.toLowerCase())
      : undefined;

    const primaryAuthor = item.authors[0]?.trim() || null;
    const effectiveAuthor =
      effectiveSeries && orgConfig.groupMultiAuthorSeries && seriesStats?.canonicalAuthor
        ? seriesStats.canonicalAuthor
        : primaryAuthor;

    const templateCtx: OrganizeBookTemplateContext = {
      title: effectiveTitle,
      subtitle: item.subtitle ?? null,
      author: effectiveAuthor,
      bookAuthor: primaryAuthor,
      authors: item.authors,
      series: effectiveSeries,
      seriesIndex: item.seriesIndex?.trim() || null,
      seriesMaxInt: seriesStats?.maxSequenceInt ?? null,
      publishedYear: item.publishedYear ?? null,
      publishedDate: item.publishedDate ?? null,
      narrator: item.narrators[0]?.trim() || null,
      narrators: item.narrators,
      asin: item.asin?.trim() || null,
      publisher: item.publisher?.trim() || null,
      libraryName: lib.name,
    };

    const folderRender = renderBookFolderPath(orgConfig, templateCtx);
    const schemaTargetRel = folderRender.relativePath
      ? normalizeRelPosix(folderRender.relativePath)
      : '';

    const manualRelRaw = item.manualTargetRelativePath?.trim() || null;
    let targetRelativePath = schemaTargetRel;
    let effectiveFolderName = folderRender.folderName;
    let conflictReason: string | null = null;
    const warnings = [...folderRender.warnings];

    if (manualRelRaw) {
      const manualVal = validateAndNormalizeManualFolderPath(manualRelRaw);
      if (manualVal.error !== null) {
        targetRelativePath = manualRelRaw;
        conflictReason = manualVal.error;
      } else {
        targetRelativePath = manualVal.normalizedPath;
        effectiveFolderName = manualVal.folderName;
      }
    } else if (!targetRelativePath) {
      conflictReason = 'Organization template produced an empty destination path';
    }

    if (!targetFolder) {
      conflictReason = conflictReason ?? `Library "${lib.name}" has no folders configured`;
    } else if (targetRelativePath && !conflictReason) {
      const targetAbs = resolve(targetFolder.fullPath, targetRelativePath);
      if (!isStrictlyInsideRoot(targetFolder.fullPath, targetAbs)) {
        conflictReason = 'Destination folder resolves outside the target library root';
      }
    }

    // Compute target track filenames
    const seenTrackNames = new Set<string>();
    const tracksOut: InboxTrackInfo[] = [];
    let maxPathLen = targetFolder
      ? resolve(targetFolder.fullPath, targetRelativePath || 'book').length
      : 0;

    for (let idx = 0; idx < item.tracks.length; idx++) {
      const t = item.tracks[idx]!;
      const normalizedFilename = normalizeInboxAudioFilename(t.filename);
      let targetFilename = normalizedFilename;
      if (orgConfig.renameAudioFiles) {
        const rendered = renderTrackFilename(orgConfig, templateCtx, {
          trackIndex: idx,
          totalTracks: item.tracks.length,
          originalFilename: normalizedFilename,
          trackTitle: t.title ?? null,
          discNumber: t.discNumber ?? null,
          folderName: effectiveFolderName || basename(targetRelativePath || 'book'),
        });
        targetFilename = rendered.filename;
      }

      if (seenTrackNames.has(targetFilename.toLowerCase())) {
        // Disambiguate duplicate track names until a free filename is found
        const ext = extname(targetFilename);
        const stem = basename(targetFilename, ext);
        let suffix = 2;
        while (seenTrackNames.has(`${stem} (${suffix})${ext}`.toLowerCase())) {
          suffix++;
        }
        targetFilename = `${stem} (${suffix})${ext}`;
      }
      seenTrackNames.add(targetFilename.toLowerCase());

      if (targetFolder && targetRelativePath) {
        const absTrack = resolve(targetFolder.fullPath, targetRelativePath, targetFilename);
        if (absTrack.length > maxPathLen) maxPathLen = absTrack.length;
      }

      tracksOut.push({
        filename: t.filename,
        sourceRelativePath: normalizeRelPosix(t.sourceRelativePath),
        targetFilename,
        title: t.title ?? null,
        discNumber: t.discNumber ?? null,
        trackNumber: t.trackNumber ?? null,
        durationSec: t.durationSec,
        sizeBytes: t.sizeBytes,
      });
    }

    if (maxPathLen > MAX_WINDOWS_PATH_WARNING) {
      warnings.push(
        `Destination path is ${maxPathLen} characters (may exceed Windows 260-character MAX_PATH limit)`
      );
    }

    // Check against existing DB books & disk paths in the target folder
    let conflictingDbBook: (typeof allDbBooks)[number] | null = null;
    if (!conflictReason && targetFolder && targetRelativePath) {
      const folderBooks = dbBooksByFolderId.get(targetFolder.id) ?? [];
      for (const other of folderBooks) {
        const otherRel = normalizeRelPosix(other.relativePath);
        const otherIsFile = isStandaloneAudioRelativePath(otherRel);
        const overlaps = otherIsFile
          ? otherRel.toLowerCase() === targetRelativePath.toLowerCase() ||
            isStrictlyDescendantCaseInsensitive(otherRel, targetRelativePath)
          : pathsOverlapCaseInsensitive(targetRelativePath, otherRel);
        if (overlaps) {
          conflictingDbBook = other;
          conflictReason = other.missingAt
            ? `Destination conflicts with missing book "${other.title}"`
            : `Destination conflicts with existing book "${other.title}"`;
          break;
        }
      }

      if (!conflictReason) {
        const targetAbs = resolve(targetFolder.fullPath, targetRelativePath);
        if (existsSync(targetAbs) && !isEmptyDir(targetAbs)) {
          conflictReason = `Destination folder already exists on disk: ${targetRelativePath}`;
        }
      }
    }

    return {
      title: effectiveTitle,
      series: effectiveSeries,
      primaryAuthor,
      targetRelativePath,
      schemaTargetRelativePath: schemaTargetRel,
      manualTargetRelativePath: manualRelRaw,
      tracksOut,
      warnings,
      conflictReason,
      conflictingDbBook,
    };
  };

  const stagedItems: InboxStagedItem[] = [];
  const placementContextById = new Map<
    string,
    {
      input: InboxPreviewInput;
      lib: (typeof allLibraries)[number];
      targetFolder: LibraryFolder | null;
    }
  >();

  for (const item of inputs) {
    const lib = libById.get(item.targetLibraryId) ?? allLibraries[0] ?? null;
    if (!lib) {
      throw new InboxValidationError('No target library exists', 400);
    }

    const libFolders = foldersByLibId.get(lib.id) ?? [];
    const requestedFolder = item.targetFolderId ? folderById.get(item.targetFolderId) : undefined;
    const targetFolder =
      requestedFolder && requestedFolder.libraryId === lib.id
        ? requestedFolder
        : (libFolders[0] ?? null);

    placementContextById.set(item.id, { input: item, lib, targetFolder });

    let placement = evaluateItemPlacement(item, lib, targetFolder);

    // If destination conflicts with an existing library book that has a different narrator,
    // automatically append this book's first narrator to its series name (or title for standalones).
    if (placement.conflictingDbBook && !placement.manualTargetRelativePath) {
      const itemNarrator = getPrimaryNarrator(item.narrators);
      const otherNarrator = getDbBookPrimaryNarrator(placement.conflictingDbBook);
      if (
        itemNarrator &&
        otherNarrator &&
        normalizeForMatch(itemNarrator) !== normalizeForMatch(otherNarrator)
      ) {
        if (placement.series) {
          const disambiguatedSeries = appendNarratorToSeries(placement.series, itemNarrator);
          if (disambiguatedSeries !== placement.series) {
            const retry = evaluateItemPlacement(item, lib, targetFolder, {
              series: disambiguatedSeries,
            });
            if (!retry.conflictReason) {
              placement = {
                ...retry,
                warnings: retry.warnings.includes(NARRATOR_SERIES_DISAMBIGUATION_NOTE)
                  ? retry.warnings
                  : [...retry.warnings, NARRATOR_SERIES_DISAMBIGUATION_NOTE],
              };
            }
          }
        } else {
          const disambiguatedTitle = appendNarratorToTitle(placement.title, itemNarrator);
          if (disambiguatedTitle !== placement.title) {
            const retry = evaluateItemPlacement(item, lib, targetFolder, {
              title: disambiguatedTitle,
            });
            if (!retry.conflictReason) {
              placement = {
                ...retry,
                warnings: retry.warnings.includes(NARRATOR_TITLE_DISAMBIGUATION_NOTE)
                  ? retry.warnings
                  : [...retry.warnings, NARRATOR_TITLE_DISAMBIGUATION_NOTE],
              };
            }
          }
        }
      }
    }

    const {
      primaryAuthor,
      targetRelativePath,
      schemaTargetRelativePath: schemaTargetRel,
      manualTargetRelativePath: manualRelRaw,
      tracksOut,
      warnings,
      conflictReason,
    } = placement;

    // Duplicate detection against existing DB books (active and missing)
    let duplicate: InboxDuplicateWarning | null = null;
    const makeDbDuplicate = (
      hit: (typeof orderedDbBooks)[number],
      baseReason: string
    ): InboxDuplicateWarning => ({
      bookId: hit.id,
      libraryId: hit.libraryId,
      libraryName: hit.libraryId ? (libById.get(hit.libraryId)?.name ?? null) : null,
      title: hit.title,
      author: hit.author,
      reason: hit.missingAt !== null ? `${baseReason} (currently missing)` : baseReason,
    });

    const cleanAsin = item.asin?.trim().toUpperCase();
    if (cleanAsin) {
      const asinHits = dbByAsin.get(cleanAsin);
      if (asinHits && asinHits.length > 0) {
        duplicate = makeDbDuplicate(asinHits[0]!, `ASIN ${cleanAsin} already exists in library`);
      }
    }
    if (!duplicate) {
      const cleanIsbn = normalizeIsbn(item.isbn);
      if (cleanIsbn) {
        const isbnHits = dbByIsbn.get(cleanIsbn);
        if (isbnHits && isbnHits.length > 0) {
          duplicate = makeDbDuplicate(isbnHits[0]!, `ISBN ${cleanIsbn} already exists in library`);
        }
      }
    }
    if (!duplicate) {
      const normTitle = normalizeForMatch(item.title);
      if (normTitle) {
        const itemEdition = getStagedEditionContext({
          ...item,
          series: placement.series,
        });
        const tsaKey = `${normTitle}::${buildSortedAuthorsKey(item.authors)}`;
        const sortedHit = dbByTitleSortedAuthors
          .get(tsaKey)
          ?.find(
            (hit) => !isDistinctEditionOrSeriesEntry(itemEdition, getDbBookEditionContext(hit))
          );
        if (sortedHit) {
          duplicate = makeDbDuplicate(
            sortedHit,
            'Matching title & author already exist in library'
          );
        } else {
          const tpaKey = `${normTitle}::${normalizeForMatch(primaryAuthor)}`;
          const primaryHit = dbByTitlePrimaryAuthor
            .get(tpaKey)
            ?.find(
              (hit) => !isDistinctEditionOrSeriesEntry(itemEdition, getDbBookEditionContext(hit))
            );
          if (primaryHit) {
            duplicate = makeDbDuplicate(
              primaryHit,
              'Matching title & author already exist in library'
            );
          }
        }
      }
    }

    const totalDurationSec =
      item.durationSec ?? tracksOut.reduce((sum, t) => sum + t.durationSec, 0);
    const totalSizeBytes = item.sizeBytes ?? tracksOut.reduce((sum, t) => sum + t.sizeBytes, 0);

    const suggestedLibId = item.suggestedLibraryId || lib.id;
    const suggestedFoldId =
      item.suggestedFolderId ||
      (foldersByLibId.get(suggestedLibId)?.[0]?.id ?? targetFolder?.id ?? '');

    stagedItems.push({
      id: item.id,
      sourceRelativePath: normalizeRelPosix(item.sourceRelativePath),
      sourceKind: item.sourceKind,
      selected: item.selected ?? false,
      title: placement.title,
      subtitle: item.subtitle ?? null,
      authors: item.authors,
      narrators: item.narrators,
      series: placement.series,
      seriesIndex: item.seriesIndex?.trim() || null,
      publishedYear: item.publishedYear ?? null,
      publishedDate: item.publishedDate ?? null,
      publisher: item.publisher ?? null,
      description: item.description ?? null,
      genres: item.genres ?? [],
      tags: item.tags ?? [],
      language: item.language ?? null,
      asin: item.asin?.trim() || null,
      isbn: item.isbn?.trim() || null,
      explicit: item.explicit ?? false,
      abridged: item.abridged ?? false,
      durationSec: totalDurationSec,
      sizeBytes: totalSizeBytes,
      trackCount: tracksOut.length,
      hasLocalCover: item.hasLocalCover ?? false,
      coverUrl: item.coverUrl ?? null,
      matchStatus: item.matchStatus ?? 'unmatched',
      matchConfidence: item.matchConfidence ?? null,
      matchBreakdown: item.matchBreakdown ?? null,
      matchedSource: item.matchedSource ?? null,
      matchedMethod: item.matchedMethod ?? null,
      matchedAt: item.matchedAt ?? null,
      audioTranscript: item.audioTranscript ?? null,
      suggestedLibraryId: suggestedLibId,
      suggestedFolderId: suggestedFoldId,
      suggestionReason: item.suggestionReason ?? 'Default library',
      suggestionMatchType: item.suggestionMatchType ?? 'default',
      targetLibraryId: lib.id,
      targetFolderId: targetFolder?.id ?? '',
      targetRelativePath,
      schemaTargetRelativePath: schemaTargetRel,
      manualTargetRelativePath: manualRelRaw,
      status: conflictReason ? 'conflict' : 'ready',
      conflictReason,
      warnings,
      duplicate,
      tracks: tracksOut,
    });
  }

  // Enrich DB duplicate warnings when the staged item and existing library book use different audio formats
  const dbDuplicateBookIds = Array.from(
    new Set(
      stagedItems
        .map((item) => item.duplicate?.bookId)
        .filter((bookId): bookId is string => Boolean(bookId))
    )
  );
  if (dbDuplicateBookIds.length > 0) {
    const dbTrackRows = db
      .select({ bookId: tracks.bookId, filename: tracks.filename })
      .from(tracks)
      .where(inArray(tracks.bookId, dbDuplicateBookIds))
      .all();
    const filenamesByBookId = new Map<string, string[]>();
    for (const row of dbTrackRows) {
      const list = filenamesByBookId.get(row.bookId) ?? [];
      list.push(row.filename);
      filenamesByBookId.set(row.bookId, list);
    }
    const dbBookById = new Map(allDbBooks.map((b) => [b.id, b]));
    for (const item of stagedItems) {
      const dupBookId = item.duplicate?.bookId;
      if (!dupBookId || !item.duplicate) continue;
      const bookFilenames = filenamesByBookId.get(dupBookId) ?? [];
      if (bookFilenames.length === 0) {
        const dbBook = dbBookById.get(dupBookId);
        if (dbBook && isStandaloneAudioRelativePath(dbBook.relativePath)) {
          bookFilenames.push(dbBook.relativePath);
        }
      }
      const itemExts = extractAudioExtensions(item.tracks.map((t) => t.filename));
      const bookExts = extractAudioExtensions(bookFilenames);
      const diffSuffix = formatExtensionDiffSuffix(itemExts, bookExts);
      if (diffSuffix) {
        item.duplicate.reason = `${item.duplicate.reason}${diffSuffix}`;
      }
    }
  }

  // Intra-batch duplicate book detection among selected items
  const inboxCfgForPreview = getInboxConfig(db, deps.config);
  const previewInboxRoot = inboxCfgForPreview.inboxPath
    ? resolve(inboxCfgForPreview.inboxPath)
    : null;

  const batchByAsin = new Map<string, InboxStagedItem>();
  const batchByIsbn = new Map<string, InboxStagedItem>();
  const batchByTitleAuthors = new Map<string, InboxStagedItem[]>();
  const batchByFingerprint = new Map<string, InboxStagedItem>();

  const makeBatchDuplicate = (peer: InboxStagedItem, reason: string): InboxDuplicateWarning => ({
    bookId: '',
    peerItemId: peer.id,
    libraryId: null,
    libraryName: null,
    title: peer.title,
    author: peer.authors.join(', ') || null,
    reason,
  });

  // Pre-count selected items by (trackCount, primaryTrackSize) so we only read/hash
  // audio bytes on disk when 2+ selected items could possibly share a fingerprint.
  const getFingerprintCandidateKey = (item: InboxStagedItem): string | null => {
    if (item.tracks.length === 0) return null;
    const primarySize = item.tracks[0]!.sizeBytes;
    if (!Number.isFinite(primarySize) || primarySize <= 0) return 'unknown';
    return `${item.tracks.length}::${primarySize}`;
  };
  const fingerprintCandidateCounts = new Map<string, number>();
  for (const item of stagedItems) {
    if (!item.selected) continue;
    const key = getFingerprintCandidateKey(item);
    if (!key) continue;
    fingerprintCandidateCounts.set(key, (fingerprintCandidateCounts.get(key) ?? 0) + 1);
  }

  for (const item of stagedItems) {
    if (!item.selected) continue;

    const cleanAsin = item.asin?.trim().toUpperCase() || '';
    const cleanIsbn = normalizeIsbn(item.isbn);
    const normTitle = normalizeForMatch(item.title);
    const taKey = normTitle ? `${normTitle}::${buildSortedAuthorsKey(item.authors)}` : '';

    let fingerprint = '';
    const candidateKey = getFingerprintCandidateKey(item);
    const shouldComputeFingerprint =
      candidateKey !== null &&
      (candidateKey === 'unknown' || (fingerprintCandidateCounts.get(candidateKey) ?? 0) >= 2);
    if (shouldComputeFingerprint && previewInboxRoot && item.tracks.length > 0) {
      const primaryTrackAbs = resolve(
        previewInboxRoot,
        normalizeRelPosix(item.tracks[0]!.sourceRelativePath)
      );
      if (isStrictlyInsideRoot(previewInboxRoot, primaryTrackAbs)) {
        const fp = computeQuickFileFingerprint(primaryTrackAbs);
        if (fp) {
          fingerprint = `${item.tracks.length}::${fp}`;
        }
      }
    }

    let peer: InboxStagedItem | undefined;
    let peerReason = '';
    if (cleanAsin && batchByAsin.has(cleanAsin)) {
      peer = batchByAsin.get(cleanAsin);
      peerReason = `Duplicate ASIN ${cleanAsin} in this inbox batch`;
    } else if (cleanIsbn && batchByIsbn.has(cleanIsbn)) {
      peer = batchByIsbn.get(cleanIsbn);
      peerReason = `Duplicate ISBN ${cleanIsbn} in this inbox batch`;
    } else {
      if (taKey) {
        const candidates = batchByTitleAuthors.get(taKey);
        if (candidates) {
          const itemEdition = getStagedEditionContext(item);
          const matchingPeer = candidates.find(
            (candidate) =>
              !isDistinctEditionOrSeriesEntry(itemEdition, getStagedEditionContext(candidate))
          );
          if (matchingPeer) {
            peer = matchingPeer;
            peerReason = 'Duplicate title & author in this inbox batch';
          }
        }
      }
      if (!peer && fingerprint && batchByFingerprint.has(fingerprint)) {
        peer = batchByFingerprint.get(fingerprint);
        peerReason = 'Identical audio file content in this inbox batch';
      }
    }

    if (peer) {
      const itemExts = extractAudioExtensions(item.tracks.map((t) => t.filename));
      const peerExts = extractAudioExtensions(peer.tracks.map((t) => t.filename));
      if (!item.duplicate) {
        item.duplicate = makeBatchDuplicate(
          peer,
          `${peerReason}${formatExtensionDiffSuffix(itemExts, peerExts)}`
        );
      }
      if (!peer.duplicate) {
        peer.duplicate = makeBatchDuplicate(
          item,
          `${peerReason}${formatExtensionDiffSuffix(peerExts, itemExts)}`
        );
      }
    }

    if (cleanAsin && !batchByAsin.has(cleanAsin)) batchByAsin.set(cleanAsin, item);
    if (cleanIsbn && !batchByIsbn.has(cleanIsbn)) batchByIsbn.set(cleanIsbn, item);
    if (taKey) {
      const list = batchByTitleAuthors.get(taKey) ?? [];
      list.push(item);
      batchByTitleAuthors.set(taKey, list);
    }
    if (fingerprint && !batchByFingerprint.has(fingerprint))
      batchByFingerprint.set(fingerprint, item);
  }

  // Intra-batch destination collision check among selected items.
  // First, auto-disambiguate collisions caused by different narrators in the same series.
  const activeByFolderId = new Map<string, InboxStagedItem[]>();
  for (const item of stagedItems) {
    if (!item.selected || item.status !== 'ready' || !item.targetFolderId) continue;
    const list = activeByFolderId.get(item.targetFolderId) ?? [];
    list.push(item);
    activeByFolderId.set(item.targetFolderId, list);
  }

  const disambiguationByItemId = new Map<
    string,
    { series?: string | null; title?: string; note: string }
  >();
  for (const group of activeByFolderId.values()) {
    for (let i = 0; i < group.length; i++) {
      const a = group[i]!;
      for (let j = i + 1; j < group.length; j++) {
        const b = group[j]!;
        if (!pathsOverlapCaseInsensitive(a.targetRelativePath, b.targetRelativePath)) continue;
        if (a.manualTargetRelativePath || b.manualTargetRelativePath) {
          continue;
        }
        const narratorA = getPrimaryNarrator(a.narrators);
        const narratorB = getPrimaryNarrator(b.narrators);
        if (
          narratorA &&
          narratorB &&
          normalizeForMatch(narratorA) !== normalizeForMatch(narratorB)
        ) {
          const queueDisambiguation = (target: InboxStagedItem, narrator: string) => {
            if (target.series) {
              const nextSeries = appendNarratorToSeries(target.series, narrator);
              if (nextSeries !== target.series) {
                disambiguationByItemId.set(target.id, {
                  series: nextSeries,
                  note: NARRATOR_SERIES_DISAMBIGUATION_NOTE,
                });
              }
            } else {
              const nextTitle = appendNarratorToTitle(target.title, narrator);
              if (nextTitle !== target.title) {
                disambiguationByItemId.set(target.id, {
                  title: nextTitle,
                  note: NARRATOR_TITLE_DISAMBIGUATION_NOTE,
                });
              }
            }
          };
          queueDisambiguation(a, narratorA);
          queueDisambiguation(b, narratorB);
        }
      }
    }
  }

  if (disambiguationByItemId.size > 0) {
    for (const staged of stagedItems) {
      const change = disambiguationByItemId.get(staged.id);
      if (!change) continue;
      const ctx = placementContextById.get(staged.id);
      if (!ctx) continue;
      const updated = evaluateItemPlacement(ctx.input, ctx.lib, ctx.targetFolder, {
        series: 'series' in change ? change.series : staged.series,
        title: change.title ?? staged.title,
      });
      staged.title = updated.title;
      staged.series = updated.series;
      staged.targetRelativePath = updated.targetRelativePath;
      staged.schemaTargetRelativePath = updated.schemaTargetRelativePath;
      staged.tracks = updated.tracksOut;
      staged.status = updated.conflictReason ? 'conflict' : 'ready';
      staged.conflictReason = updated.conflictReason;
      staged.warnings = updated.warnings.includes(change.note)
        ? updated.warnings
        : [...updated.warnings, change.note];
    }
  }

  for (const group of activeByFolderId.values()) {
    for (let i = 0; i < group.length; i++) {
      const a = group[i]!;
      if (a.status !== 'ready') continue;
      for (let j = i + 1; j < group.length; j++) {
        const b = group[j]!;
        if (b.status !== 'ready') continue;
        if (pathsOverlapCaseInsensitive(a.targetRelativePath, b.targetRelativePath)) {
          if (a.status === 'ready') {
            a.status = 'conflict';
            a.conflictReason = `Destination conflicts with "${b.title}" in this batch`;
          }
          if (b.status === 'ready') {
            b.status = 'conflict';
            b.conflictReason = `Destination conflicts with "${a.title}" in this batch`;
          }
        }
      }
    }
  }

  return stagedItems;
}
