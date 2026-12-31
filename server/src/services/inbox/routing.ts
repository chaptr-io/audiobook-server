import { and, asc, eq, isNotNull, isNull } from 'drizzle-orm';
import type { AppDatabase } from '../../db';
import {
  books,
  type Library,
  type LibraryFolder,
  libraries,
  libraryFolders,
  series,
} from '../../db/schema';
import type { InboxRoutingRule } from '../../lib/app-settings';
import { parseStringListJson } from '../../lib/metadata-utils';
import { normalizeForMatch } from '../../lib/path-metadata';
import { normalizeRelPosix } from '../../lib/path-safety';
import { loadBookRelationsMap, splitNames } from '../relations';
import {
  type DiscoveryLibrarySuggestion,
  type InboxLibrarySuggestion,
  InboxValidationError,
  type LibraryLookupContext,
  type SuggestTargetLibraryMetadata,
} from './types';

const GENERIC_LIBRARY_NAMES = new Set([
  'audiobooks',
  'audiobook',
  'books',
  'book',
  'library',
  'main',
  'default',
  'general',
  'misc',
  'miscellaneous',
  'other',
  'all',
]);

const LIBRARY_GENRE_ALIAS_GROUPS: ReadonlyArray<ReadonlyArray<string>> = [
  ['scifi', 'sci fi', 'science fiction'],
  ['nonfiction', 'non fiction'],
  ['ya', 'young adult'],
  ['litrpg', 'gamelit'],
  ['kids', 'children', 'childrens', 'children s audiobooks'],
  ['biography', 'biographies', 'memoir', 'memoirs'],
  ['self help', 'personal development'],
  ['mystery', 'mysteries'],
  ['thriller', 'thrillers'],
  ['classics', 'classic'],
  ['comics', 'graphic novels'],
];

const ALIAS_TO_GENRE_GROUP = new Map<string, ReadonlySet<string>>();
for (const group of LIBRARY_GENRE_ALIAS_GROUPS) {
  const normalizedSet = new Set(group.map((entry) => normalizeForMatch(entry)).filter(Boolean));
  for (const key of normalizedSet) {
    ALIAS_TO_GENRE_GROUP.set(key, normalizedSet);
  }
}

export interface SharedLibrarySnapshotForRouting {
  allLibraries: Library[];
  foldersByLibraryId: Map<string, LibraryFolder[]>;
  relMap: ReturnType<typeof loadBookRelationsMap>;
}

export function buildLibraryLookupContext(
  db: AppDatabase,
  shared?: SharedLibrarySnapshotForRouting
): LibraryLookupContext {
  const orderedLibraries =
    shared?.allLibraries ??
    db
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

  let foldersByLibraryId: Map<string, LibraryFolder[]>;
  if (shared?.foldersByLibraryId) {
    foldersByLibraryId = shared.foldersByLibraryId;
  } else {
    const allFolders = db
      .select()
      .from(libraryFolders)
      .orderBy(asc(libraryFolders.createdAt))
      .all();
    foldersByLibraryId = new Map<string, LibraryFolder[]>();
    for (const f of allFolders) {
      const list = foldersByLibraryId.get(f.libraryId) ?? [];
      list.push(f);
      foldersByLibraryId.set(f.libraryId, list);
    }
  }

  const activeBooks = db
    .select({
      id: books.id,
      libraryId: books.libraryId,
      series: books.series,
      author: books.author,
      genresJson: books.genresJson,
      tagsJson: books.tagsJson,
    })
    .from(books)
    .where(and(isNull(books.missingAt), isNull(books.trashedAt)))
    .all();
  const relMap =
    shared?.relMap ??
    (activeBooks.length > 0
      ? loadBookRelationsMap(db, undefined, { includeMediaStats: false })
      : new Map<
          string,
          ReturnType<typeof loadBookRelationsMap> extends Map<string, infer V> ? V : never
        >());

  const trackedSeriesRows = db
    .select({ name: series.name, trackedLibraryId: series.trackedLibraryId })
    .from(series)
    .where(and(eq(series.tracked, true), isNotNull(series.trackedLibraryId)))
    .all();
  const trackedSeriesLibraryByNorm = new Map<string, { libraryId: string; displayName: string }>();
  for (const row of trackedSeriesRows) {
    if (!row.trackedLibraryId || !libraryById.has(row.trackedLibraryId)) continue;
    const norm = normalizeForMatch(row.name);
    if (norm && !trackedSeriesLibraryByNorm.has(norm)) {
      trackedSeriesLibraryByNorm.set(norm, {
        libraryId: row.trackedLibraryId,
        displayName: row.name.trim(),
      });
    }
  }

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
    trackedSeriesLibraryByNorm,
    authorCountsByNorm,
    genreCountsByNorm,
  };
}

function isLibraryEligible(
  ctx: LibraryLookupContext,
  libId: string,
  requireFolders: boolean
): boolean {
  if (!ctx.libraryById.has(libId)) return false;
  if (!requireFolders) return true;
  const libFolders = ctx.foldersByLibraryId.get(libId);
  return Boolean(libFolders && libFolders.length > 0);
}

function pickWinningLibraryFromCounts(
  counts: Map<string, { displayName: string; count: number }> | undefined,
  ctx: LibraryLookupContext,
  requireFolders: boolean
): { libraryId: string; displayName: string } | null {
  if (!counts || counts.size === 0) return null;

  let bestLibId: string | null = null;
  let bestCount = -1;
  let bestOrder = Number.MAX_SAFE_INTEGER;
  let bestDisplay = '';

  const orderIndex = new Map(ctx.orderedLibraries.map((l, idx) => [l.id, idx]));

  for (const [libId, entry] of counts.entries()) {
    if (!isLibraryEligible(ctx, libId, requireFolders)) continue;
    const order = orderIndex.get(libId) ?? Number.MAX_SAFE_INTEGER;
    if (entry.count > bestCount || (entry.count === bestCount && order < bestOrder)) {
      bestLibId = libId;
      bestCount = entry.count;
      bestOrder = order;
      bestDisplay = entry.displayName;
    }
  }

  if (!bestLibId) return null;
  return { libraryId: bestLibId, displayName: bestDisplay };
}

function matchLibraryByNameToGenreTerms(
  ctx: LibraryLookupContext,
  candidateTerms: Map<string, string>,
  eligibleLibIds: string[]
): DiscoveryLibrarySuggestion | null {
  if (eligibleLibIds.length < 2 || candidateTerms.size === 0) return null;

  const matchedLibs = new Map<string, string>();

  for (const displayLabel of candidateTerms.values()) {
    const rawSegments = [displayLabel, ...displayLabel.split(/[,&/]+/)];
    for (const rawSeg of rawSegments) {
      const seg = rawSeg.trim();
      const normSeg = normalizeForMatch(seg);
      if (!normSeg) continue;
      const matchKeys = ALIAS_TO_GENRE_GROUP.get(normSeg) ?? new Set([normSeg]);

      for (const libId of eligibleLibIds) {
        const lib = ctx.libraryById.get(libId);
        if (!lib) continue;
        const normLib = normalizeForMatch(lib.name);
        if (!normLib || GENERIC_LIBRARY_NAMES.has(normLib)) continue;
        if (matchKeys.has(normLib) && !matchedLibs.has(libId)) {
          matchedLibs.set(libId, seg);
        }
      }
    }
  }

  if (matchedLibs.size !== 1) return null;
  const firstEntry = Array.from(matchedLibs.entries())[0];
  if (!firstEntry) return null;
  const [matchedLibId, matchedLabel] = firstEntry;
  const matchedLib = ctx.libraryById.get(matchedLibId);
  if (!matchedLib) return null;

  return {
    libraryId: matchedLib.id,
    reason: `Matches "${matchedLib.name}" library (${matchedLabel})`,
    matchType: 'genre',
  };
}

function matchLibraryByMetadata(
  ctx: LibraryLookupContext,
  routingRules: InboxRoutingRule[],
  metadata: SuggestTargetLibraryMetadata,
  opts: { requireFolders: boolean }
): DiscoveryLibrarySuggestion | null {
  // 1. Existing series match (owned books first, then tracked 0-book series)
  if (metadata.series) {
    const normSeries = normalizeForMatch(metadata.series);
    if (normSeries) {
      const winner = pickWinningLibraryFromCounts(
        ctx.seriesCountsByNorm.get(normSeries),
        ctx,
        opts.requireFolders
      );
      if (winner) {
        return {
          libraryId: winner.libraryId,
          reason: `Matches existing series "${winner.displayName}"`,
          matchType: 'series',
        };
      }
      const tracked = ctx.trackedSeriesLibraryByNorm.get(normSeries);
      if (tracked && isLibraryEligible(ctx, tracked.libraryId, opts.requireFolders)) {
        return {
          libraryId: tracked.libraryId,
          reason: `Matches tracked series "${tracked.displayName}"`,
          matchType: 'series',
        };
      }
    }
  }

  // 2. Ordered custom routing rules
  for (const rule of routingRules) {
    if (!rule.enabled) continue;
    if (!isLibraryEligible(ctx, rule.libraryId, opts.requireFolders)) continue;
    if (matchesRoutingRule(rule, metadata)) {
      return {
        libraryId: rule.libraryId,
        reason: `Matches rule: ${rule.field} "${rule.pattern}"`,
        matchType: 'rule',
      };
    }
  }

  // 3. Existing author match
  for (const authorName of metadata.authors) {
    const normAuthor = normalizeForMatch(authorName);
    if (!normAuthor) continue;
    const winner = pickWinningLibraryFromCounts(
      ctx.authorCountsByNorm.get(normAuthor),
      ctx,
      opts.requireFolders
    );
    if (winner) {
      return {
        libraryId: winner.libraryId,
        reason: `Matches existing author "${winner.displayName}"`,
        matchType: 'author',
      };
    }
  }

  const candidateTerms = new Map<string, string>();
  for (const rawTerm of [...(metadata.genres ?? []), ...(metadata.tags ?? [])]) {
    const norm = normalizeForMatch(rawTerm);
    if (norm && !candidateTerms.has(norm)) {
      candidateTerms.set(norm, rawTerm.trim());
    }
  }

  const eligibleLibIds = ctx.orderedLibraries
    .filter((lib) => isLibraryEligible(ctx, lib.id, opts.requireFolders))
    .map((lib) => lib.id);

  // 4. Automatic genre/tag affinity for brand-new authors across 2+ populated libraries
  const populatedLibIds = eligibleLibIds.filter(
    (libId) => (ctx.activeBookCountByLibId.get(libId) ?? 0) > 0
  );

  if (populatedLibIds.length >= 2 && candidateTerms.size > 0) {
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
        const topLabels = (topTermsByLib.get(bestLibId) ?? [])
          .sort((a, b) => b.weight - a.weight)
          .map((t) => t.label)
          .slice(0, 2);
        const detail = topLabels.length > 0 ? ` (${topLabels.join(', ')})` : '';
        return {
          libraryId: bestLibId,
          reason: `Matches ${bestLib?.name ?? 'library'} genres${detail}`,
          matchType: 'genre',
        };
      }
    }
  }

  // 5. Exact library-name ↔ genre/tag fallback (e.g. empty/new libraries like "scifi")
  return matchLibraryByNameToGenreTerms(ctx, candidateTerms, eligibleLibIds);
}

export function suggestLibraryForDiscovery(
  ctx: LibraryLookupContext,
  routingRules: InboxRoutingRule[],
  metadata: SuggestTargetLibraryMetadata
): DiscoveryLibrarySuggestion | null {
  if (ctx.orderedLibraries.length <= 1) return null;
  return matchLibraryByMetadata(ctx, routingRules, metadata, { requireFolders: false });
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

  // 2-5. Existing/tracked series, ordered rules, existing author, genre affinity, library name
  const metadataMatch = matchLibraryByMetadata(ctx, routingRules, metadata, {
    requireFolders: true,
  });
  if (metadataMatch) {
    return {
      libraryId: metadataMatch.libraryId,
      folderId: ctx.foldersByLibraryId.get(metadataMatch.libraryId)![0]!.id,
      reason: metadataMatch.reason,
      matchType: metadataMatch.matchType,
    };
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
