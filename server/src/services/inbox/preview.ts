import { existsSync } from 'node:fs';
import { basename, extname, resolve } from 'node:path';
import { asc, inArray } from 'drizzle-orm';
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
import { computeLibrarySeriesStats } from '../organizer/series-stats';
import { MAX_WINDOWS_PATH_WARNING, type SeriesAggregateStats } from '../organizer/types';
import { loadBookRelationsMap, splitNames } from '../relations';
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

  // Load existing books for duplicate checks & folder collision checks
  const allDbBooks = db.select().from(books).all();
  const relMap = loadBookRelationsMap(
    db,
    allDbBooks.map((b) => b.id)
  );

  // Prefer active (non-missing) books first when building duplicate lookup maps
  const orderedDbBooks = [
    ...allDbBooks.filter((b) => b.missingAt === null),
    ...allDbBooks.filter((b) => b.missingAt !== null),
  ];

  const normalizeIsbn = (raw: string | null | undefined): string =>
    (raw ?? '').replace(/[^0-9a-zA-Z]/g, '').toUpperCase();

  const normalizeSeriesIndex = (raw: string | null | undefined): string | null => {
    const trimmed = (raw ?? '').trim().replace(/^#\s*/, '');
    if (!trimmed) return null;
    if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
      return String(Number(trimmed));
    }
    return trimmed.toLowerCase();
  };

  const isDifferentSeriesEntry = (
    item: InboxPreviewInput,
    hit: (typeof orderedDbBooks)[number]
  ): boolean => {
    const itemSeriesNorm = normalizeForMatch(item.series);
    const itemSeq = normalizeSeriesIndex(item.seriesIndex);
    if (!itemSeriesNorm || !itemSeq) return false;

    const rel = relMap.get(hit.id);
    const hitSeries =
      rel && rel.seriesList.length > 0
        ? rel.seriesList.map((s) => ({
            name: normalizeForMatch(s.name),
            seq: normalizeSeriesIndex(s.sequence),
          }))
        : hit.series
          ? [{ name: normalizeForMatch(hit.series), seq: normalizeSeriesIndex(hit.seriesIndex) }]
          : [];

    const matchingSeries = hitSeries.find((s) => s.name === itemSeriesNorm);
    return Boolean(matchingSeries && matchingSeries.seq !== null && matchingSeries.seq !== itemSeq);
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
  for (const b of allDbBooks) {
    if (!b.folderId) continue;
    const list = dbBooksByFolderId.get(b.folderId) ?? [];
    list.push(b);
    dbBooksByFolderId.set(b.folderId, list);
  }

  // Compute per-library organization configs and series stats augmented by staged items
  const orgConfigByLibId = new Map<string, LibraryOrganizationConfig>();
  const seriesStatsByLibId = new Map<string, Map<string, SeriesAggregateStats>>();

  for (const item of inputs) {
    const lib = libById.get(item.targetLibraryId);
    if (!lib) continue;
    if (!orgConfigByLibId.has(lib.id)) {
      orgConfigByLibId.set(lib.id, parseLibraryOrganizationConfig(lib.organizationConfigJson));
      seriesStatsByLibId.set(lib.id, computeLibrarySeriesStats(db, lib.id));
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

  const stagedItems: InboxStagedItem[] = [];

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

    const orgConfig =
      orgConfigByLibId.get(lib.id) ?? parseLibraryOrganizationConfig(lib.organizationConfigJson);
    const seriesStats = item.series?.trim()
      ? seriesStatsByLibId.get(lib.id)?.get(item.series.trim().toLowerCase())
      : undefined;

    const primaryAuthor = item.authors[0]?.trim() || null;
    const effectiveAuthor =
      item.series?.trim() && orgConfig.groupMultiAuthorSeries && seriesStats?.canonicalAuthor
        ? seriesStats.canonicalAuthor
        : primaryAuthor;

    const templateCtx: OrganizeBookTemplateContext = {
      title: item.title.trim() || 'Untitled',
      subtitle: item.subtitle ?? null,
      author: effectiveAuthor,
      bookAuthor: primaryAuthor,
      authors: item.authors,
      series: item.series?.trim() || null,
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
        const tsaKey = `${normTitle}::${buildSortedAuthorsKey(item.authors)}`;
        const sortedHit = dbByTitleSortedAuthors
          .get(tsaKey)
          ?.find((hit) => !isDifferentSeriesEntry(item, hit));
        if (sortedHit) {
          duplicate = makeDbDuplicate(
            sortedHit,
            'Matching title & author already exist in library'
          );
        } else {
          const tpaKey = `${normTitle}::${normalizeForMatch(primaryAuthor)}`;
          const primaryHit = dbByTitlePrimaryAuthor
            .get(tpaKey)
            ?.find((hit) => !isDifferentSeriesEntry(item, hit));
          if (primaryHit) {
            duplicate = makeDbDuplicate(
              primaryHit,
              'Matching title & author already exist in library'
            );
          }
        }
      }
    }

    // Check against existing DB books & disk paths in the target folder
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
      selected: item.selected ?? true,
      title: item.title.trim() || 'Untitled',
      subtitle: item.subtitle ?? null,
      authors: item.authors,
      narrators: item.narrators,
      series: item.series?.trim() || null,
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
  const batchByTitleAuthors = new Map<string, InboxStagedItem>();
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

  for (const item of stagedItems) {
    if (!item.selected) continue;

    const cleanAsin = item.asin?.trim().toUpperCase() || '';
    const cleanIsbn = normalizeIsbn(item.isbn);
    const normTitle = normalizeForMatch(item.title);
    const taKey = normTitle ? `${normTitle}::${buildSortedAuthorsKey(item.authors)}` : '';

    let fingerprint = '';
    if (previewInboxRoot && item.tracks.length > 0) {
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
    } else if (taKey && batchByTitleAuthors.has(taKey)) {
      peer = batchByTitleAuthors.get(taKey);
      peerReason = 'Duplicate title & author in this inbox batch';
    } else if (fingerprint && batchByFingerprint.has(fingerprint)) {
      peer = batchByFingerprint.get(fingerprint);
      peerReason = 'Identical audio file content in this inbox batch';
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
    if (taKey && !batchByTitleAuthors.has(taKey)) batchByTitleAuthors.set(taKey, item);
    if (fingerprint && !batchByFingerprint.has(fingerprint))
      batchByFingerprint.set(fingerprint, item);
  }

  // Intra-batch destination collision check among selected items
  const activeByFolderId = new Map<string, InboxStagedItem[]>();
  for (const item of stagedItems) {
    if (!item.selected || item.status !== 'ready' || !item.targetFolderId) continue;
    const list = activeByFolderId.get(item.targetFolderId) ?? [];
    list.push(item);
    activeByFolderId.set(item.targetFolderId, list);
  }

  for (const group of activeByFolderId.values()) {
    for (let i = 0; i < group.length; i++) {
      const a = group[i]!;
      for (let j = i + 1; j < group.length; j++) {
        const b = group[j]!;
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
