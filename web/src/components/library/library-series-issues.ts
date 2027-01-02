import {
  bookSupportsEmbeddedFileMetadata,
  LIBRARY_FILE_METADATA_LABELS,
} from '../../lib/file-metadata-status';
import {
  LIBRARY_FORMAT_LABELS,
  LIBRARY_ISSUE_LABELS,
  LIBRARY_MY_RATING_LABELS,
  LIBRARY_MY_RATING_ORDER,
  LIBRARY_RATING_LABELS,
  LIBRARY_RATING_ORDER,
  LIBRARY_TYPE_LABELS,
  type LibraryFormatFilter,
  type LibraryMyRatingFilter,
  type LibraryRatingFilter,
  matchesBookFormatFilter,
  matchesBookMyRatingFilter,
  matchesBookRatingFilter,
  normalizeLibraryCodecKey,
} from '../../lib/library-filters';
import { libraryPaths } from '../../lib/library-routes';
import { LIBRARY_MATCH_LABELS } from '../../lib/match-sources';
import { LIBRARY_ORGANIZATION_LABELS } from '../../lib/organization-status';
import { formatAudioCodecLabel } from '../../lib/series-metadata';
import {
  buildTrackedBookMissingItem,
  type MissingSeriesBookItem,
  mergeSeriesBooksWithMissing,
} from '../../lib/series-missing';
import { detectSeriesSequenceGaps, getBookPrimarySeries, naturalCompare } from '../../lib/sort';
import type {
  AudibleRegion,
  BookSummary,
  CustomSearchLink,
  SeriesSummary,
  TrackedBookSummary,
} from '../../types/api';
import type { FilterOptionCount } from './filter-popover/types';

export interface MissingBookPoolEntry {
  key: string;
  seriesId: string | null;
  seriesName: string | null;
  seriesHref: string | null;
  seriesBookCount: number;
  seriesMissingCount: number;
  trackedBookId?: string | null;
  createdAt?: string | null;
  missing: MissingSeriesBookItem;
}

export interface SeriesIssueSets {
  splitFolders: Set<string>;
  sequenceGaps: Set<string>;
}

export interface ComputeMissingBookPoolInput {
  seriesList: SeriesSummary[];
  trackedBooks: TrackedBookSummary[];
  catalogBooks: BookSummary[];
  audibleRegion: AudibleRegion;
  customSearchLinks: CustomSearchLink[];
  libraryId: string | null;
  resolveSeriesLibraryId?: (seriesId: string) => string | null;
  unmonitoredKeys: Set<string>;
  includeUnmonitoredInPool: boolean;
}

export interface MissingBookPoolResult {
  seriesMissingReleasedCounts: Map<string, number>;
  seriesUpcomingReleaseDates: Map<string, string>;
  allMissingReleasedBooks: MissingBookPoolEntry[];
  allUpcomingBooks: MissingBookPoolEntry[];
  allMonitoredMissingEntries: MissingBookPoolEntry[];
  totalUnmonitoredMissingCount: number;
}

export function computeMissingBookPool({
  seriesList,
  trackedBooks,
  catalogBooks,
  audibleRegion,
  customSearchLinks,
  libraryId,
  resolveSeriesLibraryId,
  unmonitoredKeys,
  includeUnmonitoredInPool,
}: ComputeMissingBookPoolInput): MissingBookPoolResult {
  const counts = new Map<string, number>();
  const upcomingDates = new Map<string, string>();
  const bookAuthorBySeriesId = new Map<string, string>();
  for (const b of catalogBooks) {
    const authorName = b.authors[0]?.name ?? b.author?.trim() ?? '';
    if (!authorName) continue;
    for (const s of b.seriesList) {
      if (s.id && !bookAuthorBySeriesId.has(s.id)) {
        bookAuthorBySeriesId.set(s.id, authorName);
      }
    }
  }

  const missingItems: MissingBookPoolEntry[] = [];
  const upcomingItems: MissingBookPoolEntry[] = [];
  let unmonitoredTotal = 0;

  const trackedBySeriesId = new Map<string, TrackedBookSummary[]>();
  const trackedBySeriesName = new Map<string, TrackedBookSummary[]>();
  for (const tb of trackedBooks) {
    if (tb.existingSeriesId) {
      const list = trackedBySeriesId.get(tb.existingSeriesId);
      if (list) list.push(tb);
      else trackedBySeriesId.set(tb.existingSeriesId, [tb]);
    }
    const nameKey = tb.seriesName?.trim().toLowerCase();
    if (nameKey) {
      const list = trackedBySeriesName.get(nameKey);
      if (list) list.push(tb);
      else trackedBySeriesName.set(nameKey, [tb]);
    }
  }

  for (const s of seriesList) {
    if (s.ignoreMissingReleased) continue;
    const missingSequences = detectSeriesSequenceGaps(s.books.map((b) => b.sequence));
    const seriesNameLower = s.name.trim().toLowerCase();
    const seriesTrackedById = trackedBySeriesId.get(s.id) ?? [];
    const seriesTrackedByName = trackedBySeriesName.get(seriesNameLower) ?? [];
    const seriesTracked =
      seriesTrackedById.length === 0
        ? seriesTrackedByName
        : seriesTrackedByName.length === 0
          ? seriesTrackedById
          : Array.from(
              new Map(
                [...seriesTrackedById, ...seriesTrackedByName].map((tb) => [tb.id, tb])
              ).values()
            );
    const merged = mergeSeriesBooksWithMissing(
      [],
      missingSequences,
      s.audibleMissingBooks ?? null,
      { name: s.name, author: bookAuthorBySeriesId.get(s.id) ?? null },
      audibleRegion,
      customSearchLinks,
      {
        seriesId: s.id,
        unmonitoredKeys,
        includeUnmonitored: includeUnmonitoredInPool,
        trackedBooks: seriesTracked,
      }
    );
    unmonitoredTotal += merged.unmonitoredCount;
    const count = merged.missingCount;
    if (count > 0) {
      counts.set(s.id, count);
      const nameKey = `name:${seriesNameLower}`;
      const existing = counts.get(nameKey) ?? 0;
      if (count > existing) counts.set(nameKey, count);
    }

    const targetSeriesLibId = resolveSeriesLibraryId?.(s.id) ?? libraryId;
    const seriesHref = libraryPaths(targetSeriesLibId).seriesDetail(s.id);
    const seriesCreatedAt = s.audibleCheckedAt ?? s.createdAt ?? null;
    const seriesTrackedByKey =
      seriesTracked.length > 0 ? new Map(seriesTracked.map((tb) => [tb.id, tb])) : null;
    for (const item of merged.items) {
      if (item.kind !== 'missing') continue;
      const trackedId = item.missing.trackedBookId ?? null;
      const matchedTracked = trackedId ? seriesTrackedByKey?.get(trackedId) : undefined;
      const entry: MissingBookPoolEntry = {
        key: `${s.id}:${item.missing.key}`,
        seriesId: s.id,
        seriesName: s.name,
        seriesHref,
        seriesBookCount: s.bookCount,
        seriesMissingCount: count,
        trackedBookId: trackedId,
        createdAt: matchedTracked?.createdAt ?? seriesCreatedAt,
        missing: item.missing,
      };
      if (item.missing.isUpcoming) {
        upcomingItems.push(entry);
        if (!item.missing.isUnmonitored) {
          const pub = item.missing.publishedDate?.trim() || null;
          if (pub) {
            const existingById = upcomingDates.get(s.id);
            if (!existingById || pub < existingById) upcomingDates.set(s.id, pub);
            const nameKey = `name:${seriesNameLower}`;
            const existingByName = upcomingDates.get(nameKey);
            if (!existingByName || pub < existingByName) upcomingDates.set(nameKey, pub);
          }
        }
      } else if (count > 0 || item.missing.isUnmonitored) {
        missingItems.push(entry);
      }
    }
  }

  // Merge tracked standalone & single series books (enriching matching series missing entries)
  if (trackedBooks.length > 0) {
    const byTrackedId = new Map<string, { list: MissingBookPoolEntry[]; index: number }>();
    const byAsin = new Map<string, { list: MissingBookPoolEntry[]; index: number }>();
    const byTitleAuthor = new Map<string, { list: MissingBookPoolEntry[]; index: number }>();
    const normKey = (v: string | null | undefined) =>
      (v ?? '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
    const indexEntry = (list: MissingBookPoolEntry[], index: number) => {
      const existing = list[index]!;
      const trackedId = existing.trackedBookId ?? existing.missing.trackedBookId;
      if (trackedId && !byTrackedId.has(trackedId)) byTrackedId.set(trackedId, { list, index });
      const asin = existing.missing.asin?.trim().toUpperCase();
      if (asin && !byAsin.has(asin)) byAsin.set(asin, { list, index });
      const ta = `${normKey(existing.missing.title)}|${normKey(existing.missing.authorLabel)}`;
      if (ta !== '|' && !byTitleAuthor.has(ta)) byTitleAuthor.set(ta, { list, index });
    };
    for (let i = 0; i < missingItems.length; i++) indexEntry(missingItems, i);
    for (let i = 0; i < upcomingItems.length; i++) indexEntry(upcomingItems, i);
    const seriesByNameLower = new Map(seriesList.map((s) => [s.name.trim().toLowerCase(), s]));

    for (const tb of trackedBooks) {
      const asin = tb.asin?.trim().toUpperCase() || null;
      const authorLabel = tb.authors.length > 0 ? tb.authors.join(', ') : null;
      const ta = `${normKey(tb.title)}|${normKey(authorLabel)}`;
      const match =
        byTrackedId.get(tb.id) ??
        (asin ? byAsin.get(asin) : undefined) ??
        (ta !== '|' ? byTitleAuthor.get(ta) : undefined);
      if (match) {
        const existing = match.list[match.index]!;
        match.list[match.index] = {
          ...existing,
          trackedBookId: existing.trackedBookId ?? tb.id,
          createdAt: tb.createdAt ?? existing.createdAt ?? null,
          missing: {
            ...existing.missing,
            trackedBookId: existing.missing.trackedBookId ?? tb.id,
            narrators: existing.missing.narrators?.length
              ? existing.missing.narrators
              : tb.narrators,
          },
        };
        continue;
      }

      const missingItem = buildTrackedBookMissingItem(tb, customSearchLinks);
      const matchedSeries = tb.seriesName
        ? seriesByNameLower.get(tb.seriesName.trim().toLowerCase())
        : undefined;
      const resolvedSeriesId = matchedSeries?.id ?? tb.existingSeriesId ?? null;
      const resolvedSeriesName = matchedSeries?.name ?? tb.seriesName ?? null;
      const entry: MissingBookPoolEntry = {
        key: `tracked-book:${tb.id}`,
        seriesId: resolvedSeriesId,
        seriesName: resolvedSeriesName,
        seriesHref: resolvedSeriesId
          ? libraryPaths(resolveSeriesLibraryId?.(resolvedSeriesId) ?? libraryId).seriesDetail(
              resolvedSeriesId
            )
          : null,
        seriesBookCount: matchedSeries?.bookCount ?? 0,
        seriesMissingCount: 1,
        trackedBookId: tb.id,
        createdAt: tb.createdAt ?? null,
        missing: missingItem,
      };
      if (missingItem.isUpcoming) {
        upcomingItems.push(entry);
        indexEntry(upcomingItems, upcomingItems.length - 1);
      } else {
        missingItems.push(entry);
        indexEntry(missingItems, missingItems.length - 1);
      }
    }
  }

  upcomingItems.sort((a, b) => {
    const da = a.missing.publishedDate ?? '9999-12-31';
    const db = b.missing.publishedDate ?? '9999-12-31';
    if (da !== db) return da.localeCompare(db);
    return a.missing.title.localeCompare(b.missing.title);
  });

  const monitoredEntries = [...missingItems, ...upcomingItems].filter(
    (entry) => !entry.missing.isUnmonitored
  );

  return {
    seriesMissingReleasedCounts: counts,
    seriesUpcomingReleaseDates: upcomingDates,
    allMissingReleasedBooks: missingItems,
    allUpcomingBooks: upcomingItems,
    allMonitoredMissingEntries: monitoredEntries,
    totalUnmonitoredMissingCount: unmonitoredTotal,
  };
}

/**
 * Computes series-level hygiene issue lookup sets (Split Folders, Sequence Gaps)
 * keyed by both series id and normalized `name:<lower>` key.
 */
export function computeSeriesIssueSets(seriesList: SeriesSummary[]): SeriesIssueSets {
  const splitFolders = new Set<string>();
  const sequenceGaps = new Set<string>();
  for (const s of seriesList) {
    const nameKey = `name:${s.name.trim().toLowerCase()}`;
    if (s.hasSplitFolders) {
      splitFolders.add(s.id);
      splitFolders.add(nameKey);
    }
    if (detectSeriesSequenceGaps(s.books.map((b) => b.sequence)).length > 0) {
      sequenceGaps.add(s.id);
      sequenceGaps.add(nameKey);
    }
  }
  return { splitFolders, sequenceGaps };
}

export interface ComputeLibraryFacetOptionsInput {
  catalogBooks: BookSummary[];
  allMissingReleasedBooks: MissingBookPoolEntry[];
  showUnmonitoredMissing: boolean;
  allMonitoredMissingEntries: MissingBookPoolEntry[];
  seriesIssueSets: SeriesIssueSets;
  seriesList: SeriesSummary[];
  showMissingInLibrary: boolean;
}

export function computeLibraryFacetOptions({
  catalogBooks,
  allMissingReleasedBooks,
  showUnmonitoredMissing,
  allMonitoredMissingEntries,
  seriesIssueSets,
  seriesList,
  showMissingInLibrary,
}: ComputeLibraryFacetOptionsInput) {
  const authorMap = new Map<string, { label: string; count: number }>();
  const authorIds = new Map<string, string>();
  const genreMap = new Map<string, { label: string; count: number }>();
  const tagMap = new Map<string, { label: string; count: number }>();
  const narratorMap = new Map<string, { label: string; count: number }>();
  const codecMap = new Map<string, number>();
  const distinctSeriesKeys = new Set<string>();
  let standaloneCount = 0;
  const ratingCounts: Record<Exclude<LibraryRatingFilter, ''>, number> = {
    '4.5_plus': 0,
    '4_plus': 0,
    '3.5_plus': 0,
    '3_plus': 0,
    below_3: 0,
    unrated: 0,
  };
  const myRatingCounts: Record<Exclude<LibraryMyRatingFilter, ''>, number> = {
    rated: 0,
    unrated: 0,
    has_review: 0,
    '5': 0,
    '4_plus': 0,
    '3_plus': 0,
    '2_plus': 0,
    '1_plus': 0,
  };
  let matchedCount = 0;
  let unmatchedCount = 0;
  let organizedCount = 0;
  let unorganizedCount = 0;
  let fileMetaOutOfSyncCount = 0;
  let fileMetaInSyncCount = 0;
  let fileMetaUncheckedCount = 0;
  let splitFoldersCount = 0;
  let sequenceGapsCount = 0;
  let missingSequenceCount = 0;
  let missingCover = 0;
  let noAsin = 0;
  let noSeries = 0;
  let noNarrator = 0;
  let noGenres = 0;
  let noChapters = 0;

  for (const b of catalogBooks) {
    const seenA = new Set<string>();
    const bookAuthors =
      b.authors.length > 0
        ? b.authors.map((a) => {
            const key = a.name.trim().toLowerCase();
            if (key && !authorIds.has(key)) authorIds.set(key, a.id);
            return a.name;
          })
        : b.author
          ? [b.author]
          : [];
    for (const a of bookAuthors) {
      const key = a.trim().toLowerCase();
      if (!key || seenA.has(key)) continue;
      seenA.add(key);
      const existing = authorMap.get(key);
      if (existing) existing.count++;
      else authorMap.set(key, { label: a.trim(), count: 1 });
    }

    const seenG = new Set<string>();
    for (const g of b.genres) {
      const key = g.trim().toLowerCase();
      if (!key || seenG.has(key)) continue;
      seenG.add(key);
      const existing = genreMap.get(key);
      if (existing) existing.count++;
      else genreMap.set(key, { label: g.trim(), count: 1 });
    }

    const seenT = new Set<string>();
    for (const t of b.tags) {
      const key = t.trim().toLowerCase();
      if (!key || seenT.has(key)) continue;
      seenT.add(key);
      const existing = tagMap.get(key);
      if (existing) existing.count++;
      else tagMap.set(key, { label: t.trim(), count: 1 });
    }

    const seenN = new Set<string>();
    const bookNarrators =
      b.narrators.length > 0 ? b.narrators.map((n) => n.name) : b.narrator ? [b.narrator] : [];
    for (const n of bookNarrators) {
      const key = n.trim().toLowerCase();
      if (!key || seenN.has(key)) continue;
      seenN.add(key);
      const existing = narratorMap.get(key);
      if (existing) existing.count++;
      else narratorMap.set(key, { label: n.trim(), count: 1 });
    }

    const primarySeries = getBookPrimarySeries(b);
    if (primarySeries.name) {
      const seriesKey = primarySeries.id ?? `name:${primarySeries.name.toLowerCase()}`;
      distinctSeriesKeys.add(seriesKey);
      if (seriesIssueSets.splitFolders.has(seriesKey)) splitFoldersCount++;
      if (seriesIssueSets.sequenceGaps.has(seriesKey)) sequenceGapsCount++;
      if (!primarySeries.sequence?.trim()) missingSequenceCount++;
    } else {
      standaloneCount++;
    }

    if (b.isMatched) matchedCount++;
    else unmatchedCount++;
    if (b.isOrganized === true) organizedCount++;
    else if (b.isOrganized === false) unorganizedCount++;
    if (bookSupportsEmbeddedFileMetadata(b)) {
      if (b.fileMetadataSynced === false) fileMetaOutOfSyncCount++;
      else if (b.fileMetadataSynced === true) fileMetaInSyncCount++;
      else fileMetaUncheckedCount++;
    }
    const codecKey = normalizeLibraryCodecKey(b.audioCodec);
    codecMap.set(codecKey, (codecMap.get(codecKey) ?? 0) + 1);
    if (!b.hasCover) missingCover++;
    if (!b.asin) noAsin++;
    if (b.seriesList.length === 0 && !b.series?.trim()) noSeries++;
    if (b.narrators.length === 0 && !b.narrator?.trim()) noNarrator++;
    if (b.genres.length === 0) noGenres++;
    if ((b.chapterCount ?? 0) === 0) noChapters++;
    for (const bucket of LIBRARY_RATING_ORDER) {
      if (matchesBookRatingFilter(b, bucket)) ratingCounts[bucket]++;
    }
    for (const bucket of LIBRARY_MY_RATING_ORDER) {
      if (matchesBookMyRatingFilter(b, bucket)) myRatingCounts[bucket]++;
    }
  }

  if (showMissingInLibrary) {
    const missingSeriesIdsWithEntries = new Set<string>();
    for (const entry of allMonitoredMissingEntries) {
      if (entry.seriesId) missingSeriesIdsWithEntries.add(entry.seriesId);
    }

    for (const s of seriesList) {
      if (!s.tracked || s.bookCount > 0) continue;
      distinctSeriesKeys.add(s.id);
      if (missingSeriesIdsWithEntries.has(s.id)) continue;
      const hintAuthor = s.trackedAuthorHint?.trim();
      if (hintAuthor) {
        const key = hintAuthor.toLowerCase();
        const existing = authorMap.get(key);
        if (existing) existing.count++;
        else authorMap.set(key, { label: hintAuthor, count: 1 });
      }
    }

    const seenMissingRatingAsins = new Set<string>();
    for (const entry of allMonitoredMissingEntries) {
      if (!entry.seriesId && !entry.seriesName) {
        standaloneCount++;
      }
      const asinKey = entry.missing.asin?.trim().toUpperCase();
      if (!asinKey || !seenMissingRatingAsins.has(asinKey)) {
        if (asinKey) seenMissingRatingAsins.add(asinKey);
        for (const bucket of LIBRARY_RATING_ORDER) {
          if (matchesBookRatingFilter({ rating: entry.missing.rating }, bucket)) {
            ratingCounts[bucket]++;
          }
        }
      }
      const seenA = new Set<string>();
      const authorNames = (entry.missing.authorLabel ?? '')
        .split(/,\s*/)
        .map((a) => a.trim())
        .filter(Boolean);
      for (const a of authorNames) {
        const key = a.toLowerCase();
        if (!key || seenA.has(key)) continue;
        seenA.add(key);
        const existing = authorMap.get(key);
        if (existing) existing.count++;
        else authorMap.set(key, { label: a, count: 1 });
      }

      const seenN = new Set<string>();
      for (const n of entry.missing.narrators ?? []) {
        const cleaned = n.trim();
        const key = cleaned.toLowerCase();
        if (!key || seenN.has(key)) continue;
        seenN.add(key);
        const existing = narratorMap.get(key);
        if (existing) existing.count++;
        else narratorMap.set(key, { label: cleaned, count: 1 });
      }
    }
  }

  const toSortedList = (m: Map<string, { label: string; count: number }>): FilterOptionCount[] =>
    Array.from(m.values())
      .map((v) => ({ value: v.label, label: v.label, count: v.count }))
      .sort((a, b) => naturalCompare(a.label, b.label));

  const formatCounts: Record<Exclude<LibraryFormatFilter, 'all'>, number> = {
    audio: 0,
    ebook: 0,
    hybrid: 0,
    ebook_only: 0,
    audio_only: 0,
  };
  for (const b of catalogBooks) {
    if (matchesBookFormatFilter(b, 'audio')) formatCounts.audio++;
    if (matchesBookFormatFilter(b, 'ebook')) formatCounts.ebook++;
    if (matchesBookFormatFilter(b, 'hybrid')) formatCounts.hybrid++;
    if (matchesBookFormatFilter(b, 'ebook_only')) formatCounts.ebook_only++;
    if (matchesBookFormatFilter(b, 'audio_only')) formatCounts.audio_only++;
  }

  return {
    typeOptions: [
      {
        value: 'series' as const,
        label: LIBRARY_TYPE_LABELS.series,
        count: distinctSeriesKeys.size,
      },
      {
        value: 'standalone' as const,
        label: LIBRARY_TYPE_LABELS.standalone,
        count: standaloneCount,
      },
    ],
    formatOptions: (['audio', 'ebook', 'hybrid', 'ebook_only', 'audio_only'] as const)
      .filter((value) => formatCounts[value] > 0)
      .map((value) => ({
        value,
        label: LIBRARY_FORMAT_LABELS[value],
        count: formatCounts[value],
      })),
    ratingOptions: LIBRARY_RATING_ORDER.map((value) => ({
      value,
      label: LIBRARY_RATING_LABELS[value],
      count: ratingCounts[value],
    })),
    myRatingOptions: LIBRARY_MY_RATING_ORDER.map((value) => ({
      value,
      label: LIBRARY_MY_RATING_LABELS[value],
      count: myRatingCounts[value],
    })),
    authorOptions: toSortedList(authorMap),
    authorIdByName: authorIds,
    genreOptions: toSortedList(genreMap),
    tagOptions: toSortedList(tagMap),
    narratorOptions: toSortedList(narratorMap),
    matchOptions: [
      {
        value: 'matched' as const,
        label: LIBRARY_MATCH_LABELS.matched,
        count: matchedCount,
      },
      {
        value: 'unmatched' as const,
        label: LIBRARY_MATCH_LABELS.unmatched,
        count: unmatchedCount,
      },
    ],
    organizationOptions: [
      {
        value: 'organized' as const,
        label: LIBRARY_ORGANIZATION_LABELS.organized,
        count: organizedCount,
      },
      {
        value: 'unorganized' as const,
        label: LIBRARY_ORGANIZATION_LABELS.unorganized,
        count: unorganizedCount,
      },
    ],
    fileMetadataOptions: [
      {
        value: 'out_of_sync' as const,
        label: LIBRARY_FILE_METADATA_LABELS.out_of_sync,
        count: fileMetaOutOfSyncCount,
      },
      {
        value: 'in_sync' as const,
        label: LIBRARY_FILE_METADATA_LABELS.in_sync,
        count: fileMetaInSyncCount,
      },
      {
        value: 'unchecked' as const,
        label: LIBRARY_FILE_METADATA_LABELS.unchecked,
        count: fileMetaUncheckedCount,
      },
    ],
    uncheckedFileMetadataCount: fileMetaUncheckedCount,
    codecOptions: Array.from(codecMap.entries())
      .map(([value, count]) => ({
        value,
        label: formatAudioCodecLabel(value),
        count,
      }))
      .sort((a, b) => {
        if (a.value === 'unknown' && b.value !== 'unknown') return 1;
        if (b.value === 'unknown' && a.value !== 'unknown') return -1;
        if (b.count !== a.count) return b.count - a.count;
        return naturalCompare(a.label, b.label);
      }),
    issueOptions: [
      {
        value: 'missing_released' as const,
        label: LIBRARY_ISSUE_LABELS.missing_released,
        count: showUnmonitoredMissing
          ? allMissingReleasedBooks.length
          : allMissingReleasedBooks.filter((e) => !e.missing.isUnmonitored).length,
      },
      {
        value: 'split_folders' as const,
        label: LIBRARY_ISSUE_LABELS.split_folders,
        count: splitFoldersCount,
      },
      {
        value: 'sequence_gaps' as const,
        label: LIBRARY_ISSUE_LABELS.sequence_gaps,
        count: sequenceGapsCount,
      },
      {
        value: 'missing_sequence' as const,
        label: LIBRARY_ISSUE_LABELS.missing_sequence,
        count: missingSequenceCount,
      },
      {
        value: 'missing_cover' as const,
        label: LIBRARY_ISSUE_LABELS.missing_cover,
        count: missingCover,
      },
      { value: 'no_asin' as const, label: LIBRARY_ISSUE_LABELS.no_asin, count: noAsin },
      { value: 'no_series' as const, label: LIBRARY_ISSUE_LABELS.no_series, count: noSeries },
      {
        value: 'no_narrator' as const,
        label: LIBRARY_ISSUE_LABELS.no_narrator,
        count: noNarrator,
      },
      { value: 'no_genres' as const, label: LIBRARY_ISSUE_LABELS.no_genres, count: noGenres },
      {
        value: 'no_chapters' as const,
        label: LIBRARY_ISSUE_LABELS.no_chapters,
        count: noChapters,
      },
    ],
  };
}
