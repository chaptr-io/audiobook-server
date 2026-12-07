import { asc, isNull } from 'drizzle-orm';
import type { AppDatabase } from '../../db';
import {
  books,
  type Library,
  type LibraryFolder,
  libraries,
  libraryFolders,
} from '../../db/schema';
import type { InboxRoutingRule } from '../../lib/app-settings';
import { parseStringListJson } from '../../lib/metadata-utils';
import { normalizeForMatch } from '../../lib/path-metadata';
import { normalizeRelPosix } from '../../lib/path-safety';
import { loadBookRelationsMap, splitNames } from '../relations';
import {
  type InboxLibrarySuggestion,
  InboxValidationError,
  type LibraryLookupContext,
  type SuggestTargetLibraryMetadata,
} from './types';

export function buildLibraryLookupContext(db: AppDatabase): LibraryLookupContext {
  const orderedLibraries = db
    .select()
    .from(libraries)
    .orderBy(asc(libraries.displayOrder), asc(libraries.createdAt))
    .all();
  const libraryById = new Map(orderedLibraries.map((l) => [l.id, l]));
  const libraryByNormName = new Map<string, Library>();
  for (const lib of orderedLibraries) {
    const norm = normalizeForMatch(lib.name);
    if (norm && !libraryByNormName.has(norm)) {
      libraryByNormName.set(norm, lib);
    }
  }

  const allFolders = db.select().from(libraryFolders).orderBy(asc(libraryFolders.createdAt)).all();
  const foldersByLibraryId = new Map<string, LibraryFolder[]>();
  for (const f of allFolders) {
    const list = foldersByLibraryId.get(f.libraryId) ?? [];
    list.push(f);
    foldersByLibraryId.set(f.libraryId, list);
  }

  const activeBooks = db.select().from(books).where(isNull(books.missingAt)).all();
  const relMap = loadBookRelationsMap(
    db,
    activeBooks.map((b) => b.id)
  );

  const activeBookCountByLibId = new Map<string, number>();
  const seriesCountsByNorm = new Map<string, Map<string, { displayName: string; count: number }>>();
  const authorCountsByNorm = new Map<string, Map<string, { displayName: string; count: number }>>();
  const genreCountsByNorm = new Map<string, Map<string, { displayName: string; count: number }>>();

  for (const book of activeBooks) {
    if (!book.libraryId) continue;
    activeBookCountByLibId.set(
      book.libraryId,
      (activeBookCountByLibId.get(book.libraryId) ?? 0) + 1
    );
    const rel = relMap.get(book.id);

    const bookSeriesNames =
      rel && rel.seriesList.length > 0
        ? rel.seriesList.map((s) => s.name)
        : book.series
          ? [book.series]
          : [];

    for (const sName of bookSeriesNames) {
      const norm = normalizeForMatch(sName);
      if (!norm) continue;
      let libCounts = seriesCountsByNorm.get(norm);
      if (!libCounts) {
        libCounts = new Map();
        seriesCountsByNorm.set(norm, libCounts);
      }
      const prev = libCounts.get(book.libraryId);
      if (prev) {
        prev.count += 1;
      } else {
        libCounts.set(book.libraryId, { displayName: sName.trim(), count: 1 });
      }
    }

    const bookAuthorNames =
      rel && rel.authors.length > 0 ? rel.authors.map((a) => a.name) : splitNames(book.author);
    for (const aName of bookAuthorNames) {
      const norm = normalizeForMatch(aName);
      if (!norm) continue;
      let libCounts = authorCountsByNorm.get(norm);
      if (!libCounts) {
        libCounts = new Map();
        authorCountsByNorm.set(norm, libCounts);
      }
      const prev = libCounts.get(book.libraryId);
      if (prev) {
        prev.count += 1;
      } else {
        libCounts.set(book.libraryId, { displayName: aName.trim(), count: 1 });
      }
    }

    const bookGenresAndTags = new Map<string, string>();
    for (const rawTerm of [
      ...parseStringListJson(book.genresJson),
      ...parseStringListJson(book.tagsJson),
    ]) {
      const norm = normalizeForMatch(rawTerm);
      if (norm && !bookGenresAndTags.has(norm)) {
        bookGenresAndTags.set(norm, rawTerm.trim());
      }
    }
    for (const [norm, displayName] of bookGenresAndTags.entries()) {
      let libCounts = genreCountsByNorm.get(norm);
      if (!libCounts) {
        libCounts = new Map();
        genreCountsByNorm.set(norm, libCounts);
      }
      const prev = libCounts.get(book.libraryId);
      if (prev) {
        prev.count += 1;
      } else {
        libCounts.set(book.libraryId, { displayName, count: 1 });
      }
    }
  }

  return {
    orderedLibraries,
    libraryById,
    libraryByNormName,
    foldersByLibraryId,
    activeBookCountByLibId,
    seriesCountsByNorm,
    authorCountsByNorm,
    genreCountsByNorm,
  };
}

function pickWinningLibraryFromCounts(
  counts: Map<string, { displayName: string; count: number }> | undefined,
  ctx: LibraryLookupContext
): { libraryId: string; folderId: string; displayName: string } | null {
  if (!counts || counts.size === 0) return null;

  let bestLibId: string | null = null;
  let bestCount = -1;
  let bestOrder = Number.MAX_SAFE_INTEGER;
  let bestDisplay = '';

  const orderIndex = new Map(ctx.orderedLibraries.map((l, idx) => [l.id, idx]));

  for (const [libId, entry] of counts.entries()) {
    const libFolders = ctx.foldersByLibraryId.get(libId);
    if (!libFolders || libFolders.length === 0) continue;
    const order = orderIndex.get(libId) ?? Number.MAX_SAFE_INTEGER;
    if (entry.count > bestCount || (entry.count === bestCount && order < bestOrder)) {
      bestLibId = libId;
      bestCount = entry.count;
      bestOrder = order;
      bestDisplay = entry.displayName;
    }
  }

  if (!bestLibId) return null;
  const folderId = ctx.foldersByLibraryId.get(bestLibId)![0]!.id;
  return { libraryId: bestLibId, folderId, displayName: bestDisplay };
}

export function getTopLevelInboxSubfolder(relPath: string | null | undefined): string | null {
  if (!relPath) return null;
  const norm = normalizeRelPosix(relPath);
  const slashIdx = norm.indexOf('/');
  if (slashIdx <= 0) return null;
  return norm.slice(0, slashIdx).trim() || null;
}

export function matchesRoutingRule(
  rule: InboxRoutingRule,
  metadata: SuggestTargetLibraryMetadata
): boolean {
  const normPattern = normalizeForMatch(rule.pattern);
  if (!normPattern) return false;

  const haystackContains = (values: Array<string | null | undefined>): boolean =>
    values.some((v) => {
      if (!v) return false;
      const normVal = normalizeForMatch(v);
      return normVal.length > 0 && normVal.includes(normPattern);
    });

  switch (rule.field) {
    case 'title':
      return haystackContains([metadata.title]);
    case 'subtitle':
      return haystackContains([metadata.subtitle]);
    case 'genre':
      return haystackContains(metadata.genres ?? []);
    case 'tag':
      return haystackContains(metadata.tags ?? []);
    case 'author':
      return haystackContains(metadata.authors);
    case 'narrator':
      return haystackContains(metadata.narrators ?? []);
    case 'series':
      return haystackContains([metadata.series]);
    case 'publisher':
      return haystackContains([metadata.publisher]);
    case 'keyword':
      return haystackContains([
        metadata.title,
        metadata.subtitle,
        metadata.series,
        ...metadata.authors,
        ...(metadata.narrators ?? []),
        metadata.publisher,
        ...(metadata.genres ?? []),
        ...(metadata.tags ?? []),
        metadata.sourcePathForSubfolder,
      ]);
  }
}

export function suggestTargetLibrary(
  ctx: LibraryLookupContext,
  defaultLibraryId: string | null,
  routingRules: InboxRoutingRule[],
  metadata: SuggestTargetLibraryMetadata
): InboxLibrarySuggestion {
  // 1. Inbox subfolder matching a library name (e.g. inbox/Sci-Fi/...)
  const topSubfolder = getTopLevelInboxSubfolder(metadata.sourcePathForSubfolder);
  if (topSubfolder) {
    const matchedLib = ctx.libraryByNormName.get(normalizeForMatch(topSubfolder));
    if (matchedLib) {
      const libFolders = ctx.foldersByLibraryId.get(matchedLib.id);
      if (libFolders && libFolders.length > 0) {
        return {
          libraryId: matchedLib.id,
          folderId: libFolders[0]!.id,
          reason: `Inbox subfolder "${topSubfolder}"`,
          matchType: 'subfolder',
        };
      }
    }
  }

  // 2. Ordered custom routing rules
  for (const rule of routingRules) {
    if (!rule.enabled) continue;
    const libFolders = ctx.foldersByLibraryId.get(rule.libraryId);
    if (!libFolders || libFolders.length === 0) continue;
    if (matchesRoutingRule(rule, metadata)) {
      return {
        libraryId: rule.libraryId,
        folderId: libFolders[0]!.id,
        reason: `Matches rule: ${rule.field} "${rule.pattern}"`,
        matchType: 'rule',
      };
    }
  }

  // 3. Existing series match
  if (metadata.series) {
    const normSeries = normalizeForMatch(metadata.series);
    if (normSeries) {
      const winner = pickWinningLibraryFromCounts(ctx.seriesCountsByNorm.get(normSeries), ctx);
      if (winner) {
        return {
          libraryId: winner.libraryId,
          folderId: winner.folderId,
          reason: `Matches existing series "${winner.displayName}"`,
          matchType: 'series',
        };
      }
    }
  }

  // 4. Existing author match
  for (const authorName of metadata.authors) {
    const normAuthor = normalizeForMatch(authorName);
    if (!normAuthor) continue;
    const winner = pickWinningLibraryFromCounts(ctx.authorCountsByNorm.get(normAuthor), ctx);
    if (winner) {
      return {
        libraryId: winner.libraryId,
        folderId: winner.folderId,
        reason: `Matches existing author "${winner.displayName}"`,
        matchType: 'author',
      };
    }
  }

  // 5. Automatic genre/tag affinity for brand-new authors across 2+ populated libraries
  const populatedLibIds = ctx.orderedLibraries
    .filter(
      (lib) =>
        (ctx.foldersByLibraryId.get(lib.id)?.length ?? 0) > 0 &&
        (ctx.activeBookCountByLibId.get(lib.id) ?? 0) > 0
    )
    .map((lib) => lib.id);

  if (populatedLibIds.length >= 2) {
    const candidateTerms = new Map<string, string>();
    for (const rawTerm of [...(metadata.genres ?? []), ...(metadata.tags ?? [])]) {
      const norm = normalizeForMatch(rawTerm);
      if (norm && !candidateTerms.has(norm)) {
        candidateTerms.set(norm, rawTerm.trim());
      }
    }

    if (candidateTerms.size > 0) {
      const uniform = 1 / populatedLibIds.length;
      const scoresByLib = new Map<string, number>();
      const topTermsByLib = new Map<string, Array<{ label: string; weight: number }>>();

      for (const [normTerm, displayLabel] of candidateTerms.entries()) {
        const countsByLib = ctx.genreCountsByNorm.get(normTerm);
        if (!countsByLib) continue;

        const propByLib = new Map<string, { prop: number; count: number; label: string }>();
        let totalProp = 0;
        for (const libId of populatedLibIds) {
          const entry = countsByLib.get(libId);
          const totalInLib = ctx.activeBookCountByLibId.get(libId) ?? 0;
          if (!entry || entry.count <= 0 || totalInLib <= 0) continue;
          const prop = entry.count / totalInLib;
          totalProp += prop;
          propByLib.set(libId, {
            prop,
            count: entry.count,
            label: entry.displayName || displayLabel,
          });
        }

        if (totalProp <= 0) continue;

        for (const [libId, info] of propByLib.entries()) {
          const share = info.prop / totalProp;
          if (share <= uniform) continue;
          const contrib = (share - uniform) * Math.log2(1 + info.count);
          scoresByLib.set(libId, (scoresByLib.get(libId) ?? 0) + contrib);
          const list = topTermsByLib.get(libId) ?? [];
          list.push({ label: info.label, weight: contrib });
          topTermsByLib.set(libId, list);
        }
      }

      if (scoresByLib.size > 0) {
        const orderIndex = new Map(ctx.orderedLibraries.map((l, idx) => [l.id, idx]));
        const ranked = Array.from(scoresByLib.entries()).sort((a, b) => {
          if (b[1] !== a[1]) return b[1] - a[1];
          return (
            (orderIndex.get(a[0]) ?? Number.MAX_SAFE_INTEGER) -
            (orderIndex.get(b[0]) ?? Number.MAX_SAFE_INTEGER)
          );
        });
        const [bestLibId, bestScore] = ranked[0]!;
        const secondBestScore = ranked[1]?.[1] ?? 0;
        if (bestScore > 0.15 && (secondBestScore === 0 || bestScore >= secondBestScore * 1.35)) {
          const bestLib = ctx.libraryById.get(bestLibId);
          const folderId = ctx.foldersByLibraryId.get(bestLibId)![0]!.id;
          const topLabels = (topTermsByLib.get(bestLibId) ?? [])
            .sort((a, b) => b.weight - a.weight)
            .map((t) => t.label)
            .slice(0, 2);
          const detail = topLabels.length > 0 ? ` (${topLabels.join(', ')})` : '';
          return {
            libraryId: bestLibId,
            folderId,
            reason: `Matches ${bestLib?.name ?? 'library'} genres${detail}`,
            matchType: 'genre',
          };
        }
      }
    }
  }

  // 6. Default library fallback
  if (defaultLibraryId) {
    const defFolders = ctx.foldersByLibraryId.get(defaultLibraryId);
    if (defFolders && defFolders.length > 0) {
      return {
        libraryId: defaultLibraryId,
        folderId: defFolders[0]!.id,
        reason: 'Default library',
        matchType: 'default',
      };
    }
  }

  for (const lib of ctx.orderedLibraries) {
    const folders = ctx.foldersByLibraryId.get(lib.id);
    if (folders && folders.length > 0) {
      return {
        libraryId: lib.id,
        folderId: folders[0]!.id,
        reason: 'Default library',
        matchType: 'default',
      };
    }
  }

  throw new InboxValidationError('No libraries with folders are configured', 400);
}
