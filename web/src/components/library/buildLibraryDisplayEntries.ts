import type { LibraryFileMetadataFilter } from '../../lib/file-metadata-status';
import {
  buildCollapsedSeriesCoverBooks,
  compareDisplayEntries,
  computeSeriesRatingStats,
  type LibraryDisplayEntry,
  type MissingBookEntry,
  normalizeMissingPublishedSortKey,
  type SingleBookEntry,
  shouldFlattenSingleBookSeries,
} from '../../lib/library-display';
import {
  type LibraryIssueFilter,
  type LibraryMyRatingFilter,
  type LibraryRatingFilter,
  type LibraryStatusFilter,
  type LibraryTypeFilter,
  matchesBookRatingFilter,
} from '../../lib/library-filters';
import type { LibraryMatchFilter } from '../../lib/match-sources';
import type { LibraryOrganizationFilter } from '../../lib/organization-status';
import {
  compareSeriesSequence,
  computeUserRatingSortPrior,
  getBookLastPlayedKey,
  getBookPrimarySeries,
  getBookPublishedSortKey,
  type LibrarySort,
  type RatingSortPrior,
  type SortDirection,
} from '../../lib/sort';
import type { BookSummary, SeriesSummary } from '../../types/api';
import type { MissingBookPoolEntry } from './useLibraryFiltering';

export interface CanIncludeMissingInMainViewParams {
  effectiveShowMissing: boolean;
  selectedIssue: LibraryIssueFilter;
  statusFilter: LibraryStatusFilter;
  selectedMyRating: LibraryMyRatingFilter;
  selectedGenre: string;
  selectedTag: string;
  selectedMatch: LibraryMatchFilter;
  selectedOrganization: LibraryOrganizationFilter;
  selectedFileMetadata: LibraryFileMetadataFilter;
  selectedCodecsCount: number;
  selectedFormat?: 'all' | 'audio' | 'ebook' | 'audio_only' | 'ebook_only' | 'hybrid';
}

export function canIncludeMissingBooksInMainView({
  effectiveShowMissing,
  selectedIssue,
  statusFilter,
  selectedMyRating,
  selectedGenre,
  selectedTag,
  selectedMatch,
  selectedOrganization,
  selectedFileMetadata,
  selectedCodecsCount,
  selectedFormat = 'all',
}: CanIncludeMissingInMainViewParams): boolean {
  const formatCompatible =
    selectedFormat === 'all' || selectedFormat === 'audio' || selectedFormat === 'audio_only';
  return (
    effectiveShowMissing &&
    formatCompatible &&
    !selectedIssue &&
    statusFilter === 'all' &&
    !selectedMyRating &&
    !selectedGenre &&
    !selectedTag &&
    !selectedMatch &&
    !selectedOrganization &&
    !selectedFileMetadata &&
    selectedCodecsCount === 0
  );
}

export interface BuildLibraryDisplayEntriesParams {
  isShowingRecentUpcoming: boolean;
  effectiveShowMissing: boolean;
  allowMissingInLibrary: boolean;
  showMissingInLibrary: boolean;
  groupSeries: boolean;
  filteredBooks: BookSummary[];
  seriesList: SeriesSummary[];
  allMonitoredMissingEntries: MissingBookPoolEntry[];
  seriesIdByName: ReadonlyMap<string, string>;
  seriesBookCounts: ReadonlyMap<string, number>;
  seriesMissingReleasedCounts: ReadonlyMap<string, number>;
  seriesUpcomingReleaseDates: ReadonlyMap<string, string>;
  ratingPrior: RatingSortPrior;
  userRatingPrior?: RatingSortPrior;
  sort: LibrarySort;
  sortDir: SortDirection;
  search: string;
  selectedType: LibraryTypeFilter;
  selectedFormat?: 'all' | 'audio' | 'ebook' | 'audio_only' | 'ebook_only' | 'hybrid';
  selectedRating: LibraryRatingFilter;
  selectedMyRating: LibraryMyRatingFilter;
  selectedAuthor: string;
  selectedNarrator: string;
  selectedGenre: string;
  selectedTag: string;
  selectedMatch: LibraryMatchFilter;
  selectedOrganization: LibraryOrganizationFilter;
  selectedFileMetadata: LibraryFileMetadataFilter;
  selectedCodecsCount: number;
  selectedIssue: LibraryIssueFilter;
  statusFilter: LibraryStatusFilter;
}

export function buildLibraryDisplayEntries({
  isShowingRecentUpcoming,
  effectiveShowMissing,
  allowMissingInLibrary,
  showMissingInLibrary,
  groupSeries,
  filteredBooks,
  seriesList,
  allMonitoredMissingEntries,
  seriesIdByName,
  seriesBookCounts,
  seriesMissingReleasedCounts,
  seriesUpcomingReleaseDates,
  ratingPrior,
  userRatingPrior: userRatingPriorProp,
  sort,
  sortDir,
  search,
  selectedType,
  selectedFormat = 'all',
  selectedRating,
  selectedMyRating,
  selectedAuthor,
  selectedNarrator,
  selectedGenre,
  selectedTag,
  selectedMatch,
  selectedOrganization,
  selectedFileMetadata,
  selectedCodecsCount,
  selectedIssue,
  statusFilter,
}: BuildLibraryDisplayEntriesParams): LibraryDisplayEntry[] {
  if (isShowingRecentUpcoming) return [];

  const userRatingPrior =
    sort === 'my_rating'
      ? (userRatingPriorProp ?? computeUserRatingSortPrior(filteredBooks))
      : undefined;

  const canIncludeMissingInMainView = canIncludeMissingBooksInMainView({
    effectiveShowMissing,
    selectedIssue,
    statusFilter,
    selectedMyRating,
    selectedGenre,
    selectedTag,
    selectedMatch,
    selectedOrganization,
    selectedFileMetadata,
    selectedCodecsCount,
    selectedFormat,
  });

  const searchLower = search.trim().toLowerCase();
  const authorFilterLower = selectedAuthor.trim().toLowerCase();
  const narratorFilterLower = selectedNarrator.trim().toLowerCase();

  const monitoredEntries: MissingBookEntry[] = allMonitoredMissingEntries.map((entry) => ({
    kind: 'missing',
    key: entry.key,
    seriesId: entry.seriesId,
    seriesName: entry.seriesName,
    seriesHref: entry.seriesHref,
    seriesBookCount: entry.seriesBookCount,
    seriesMissingCount: entry.seriesMissingCount,
    trackedBookId: entry.trackedBookId,
    createdAt: entry.createdAt,
    missing: entry.missing,
  }));

  const monitoredMissingBySeriesId = new Map<string, MissingBookEntry[]>();
  for (const entry of monitoredEntries) {
    if (!entry.seriesId) continue;
    const list = monitoredMissingBySeriesId.get(entry.seriesId);
    if (list) list.push(entry);
    else monitoredMissingBySeriesId.set(entry.seriesId, [entry]);
  }

  const matchesMissingEntryFilters = (entry: MissingBookEntry): boolean => {
    const hasSeries = Boolean(entry.seriesId || entry.seriesName);
    if (selectedType === 'series' && !hasSeries) return false;
    if (selectedType === 'standalone' && hasSeries) return false;
    if (
      selectedRating &&
      !matchesBookRatingFilter({ rating: entry.missing.rating }, selectedRating)
    ) {
      return false;
    }
    if (authorFilterLower) {
      const authors = (entry.missing.authorLabel ?? '')
        .split(/,\s*/)
        .map((a) => a.trim().toLowerCase())
        .filter(Boolean);
      const matchesAuthor =
        (entry.missing.authorLabel ?? '').trim().toLowerCase() === authorFilterLower ||
        authors.includes(authorFilterLower);
      if (!matchesAuthor) return false;
    }
    if (narratorFilterLower) {
      const matchesNarrator = Boolean(
        entry.missing.narrators?.some((n) => n.trim().toLowerCase() === narratorFilterLower)
      );
      if (!matchesNarrator) return false;
    }
    if (searchLower) {
      const hay = [
        entry.missing.title,
        entry.missing.authorLabel ?? '',
        entry.seriesName ?? '',
        entry.missing.asin ?? '',
        (entry.missing.narrators ?? []).join(' '),
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(searchLower)) return false;
    }
    return true;
  };

  const dedupeMissingEntries = (entries: MissingBookEntry[]): MissingBookEntry[] => {
    const out: MissingBookEntry[] = [];
    const indexByAsin = new Map<string, number>();
    for (const entry of entries) {
      const asin = entry.missing.asin?.trim().toUpperCase();
      if (!asin) {
        out.push(entry);
        continue;
      }
      const existingIdx = indexByAsin.get(asin);
      if (existingIdx === undefined) {
        indexByAsin.set(asin, out.length);
        out.push(entry);
      } else if (!out[existingIdx]!.trackedBookId && entry.trackedBookId) {
        out[existingIdx] = entry;
      }
    }
    return out;
  };

  for (const [seriesId, list] of monitoredMissingBySeriesId.entries()) {
    monitoredMissingBySeriesId.set(seriesId, dedupeMissingEntries(list));
  }

  const buildEmptyTrackedSeriesEntry = (
    s: Pick<SeriesSummary, 'id' | 'name' | 'tracked' | 'trackedAuthorHint' | 'createdAt'>,
    seriesMissingEntries: MissingBookEntry[]
  ): LibraryDisplayEntry | null => {
    const derivedAuthor =
      s.trackedAuthorHint?.trim() ||
      seriesMissingEntries.find((m) => m.missing.authorLabel?.trim())?.missing.authorLabel ||
      null;

    if (searchLower) {
      const hayParts = [s.name, derivedAuthor ?? ''];
      for (const m of seriesMissingEntries) {
        hayParts.push(
          m.missing.title,
          m.missing.authorLabel ?? '',
          m.missing.asin ?? '',
          ...(m.missing.narrators ?? [])
        );
      }
      if (!hayParts.join(' ').toLowerCase().includes(searchLower)) return null;
    }
    if (authorFilterLower) {
      const authorMatches =
        derivedAuthor?.toLowerCase() === authorFilterLower ||
        seriesMissingEntries.some((m) =>
          (m.missing.authorLabel ?? '')
            .split(/,\s*/)
            .some((a) => a.trim().toLowerCase() === authorFilterLower)
        );
      if (!authorMatches) return null;
    }
    if (narratorFilterLower) {
      const narratorMatches = seriesMissingEntries.some((m) =>
        m.missing.narrators?.some((n) => n.trim().toLowerCase() === narratorFilterLower)
      );
      if (!narratorMatches) return null;
    }

    const { avgRating, weightedRating, totalRatingCount } = computeSeriesRatingStats(
      [],
      seriesMissingEntries.map((e) => e.missing)
    );
    if (selectedRating && !matchesBookRatingFilter({ rating: avgRating }, selectedRating)) {
      return null;
    }

    let minPublishedKey: string | null = null;
    let maxPublishedKey: string | null = null;
    let missingCount = 0;
    let upcomingCount = 0;
    for (const m of seriesMissingEntries) {
      if (m.missing.isUpcoming) upcomingCount++;
      else missingCount++;
      const pub = normalizeMissingPublishedSortKey(
        m.missing.publishedDate,
        m.missing.publishedYear
      );
      if (pub) {
        if (!minPublishedKey || pub < minPublishedKey) minPublishedKey = pub;
        if (!maxPublishedKey || pub > maxPublishedKey) maxPublishedKey = pub;
      }
    }

    const coverBooks = buildCollapsedSeriesCoverBooks(
      [],
      seriesMissingEntries.map((e) => ({
        asin: e.missing.asin,
        key: e.key,
        title: e.missing.title,
        coverUrl: e.missing.coverUrl,
        authorLabel: e.missing.authorLabel,
        sequence: e.missing.sequence,
      }))
    );

    return {
      kind: 'series',
      key: `series:${s.id}`,
      seriesId: s.id,
      name: s.name,
      author: derivedAuthor,
      tracked: Boolean(s.tracked),
      books: [],
      coverBooks,
      missingItems: seriesMissingEntries.length > 0 ? seriesMissingEntries : undefined,
      missingCount,
      upcomingCount,
      completedCount: 0,
      totalDurationSec: 0,
      totalSizeBytes: 0,
      minCreatedAt: s.createdAt,
      maxCreatedAt: s.createdAt,
      minPublishedKey,
      maxPublishedKey,
      maxLastPlayedKey: null,
      avgRating,
      weightedRating,
      totalRatingCount,
    };
  };

  if (!groupSeries) {
    const flatBooks: LibraryDisplayEntry[] = filteredBooks.map((book) => ({
      kind: 'book',
      key: book.id,
      book,
    }));
    if (!canIncludeMissingInMainView) {
      return flatBooks;
    }

    const combined: LibraryDisplayEntry[] = [
      ...flatBooks,
      ...dedupeMissingEntries(monitoredEntries.filter(matchesMissingEntryFilters)),
    ];

    if (selectedType !== 'standalone') {
      for (const s of seriesList) {
        if (!s.tracked || s.bookCount > 0) continue;
        const seriesMissing = monitoredMissingBySeriesId.get(s.id) ?? [];
        if (seriesMissing.length > 0) continue;
        const emptySeriesEntry = buildEmptyTrackedSeriesEntry(s, []);
        if (emptySeriesEntry) combined.push(emptySeriesEntry);
      }
    }

    combined.sort((a, b) =>
      compareDisplayEntries(
        a,
        b,
        sort,
        sortDir,
        seriesBookCounts,
        seriesMissingReleasedCounts,
        seriesUpcomingReleaseDates,
        ratingPrior,
        userRatingPrior
      )
    );
    return combined;
  }

  const includeMissingForSeries = allowMissingInLibrary
    ? showMissingInLibrary && canIncludeMissingInMainView
    : canIncludeMissingInMainView ||
      (!selectedIssue &&
        statusFilter === 'all' &&
        (selectedFormat === 'all' ||
          selectedFormat === 'audio' ||
          selectedFormat === 'audio_only'));
  const hasMissingFacetOrSearchFilter = Boolean(
    searchLower || authorFilterLower || narratorFilterLower || selectedRating
  );

  const groups = new Map<string, { id: string | null; name: string; books: BookSummary[] }>();
  const standalone: SingleBookEntry[] = [];

  for (const book of filteredBooks) {
    const primary = getBookPrimarySeries(book);
    if (!primary.name) {
      standalone.push({ kind: 'book', key: book.id, book });
      continue;
    }
    const key = primary.id ?? `name:${primary.name.toLowerCase()}`;
    const existing = groups.get(key);
    if (existing) {
      existing.books.push(book);
    } else {
      groups.set(key, {
        id: primary.id ?? seriesIdByName.get(primary.name.toLowerCase()) ?? null,
        name: primary.name,
        books: [book],
      });
    }
  }

  const combined: LibraryDisplayEntry[] = [...standalone];

  for (const [key, g] of groups.entries()) {
    const rawSeriesMissingEntries =
      g.id && includeMissingForSeries ? (monitoredMissingBySeriesId.get(g.id) ?? []) : [];
    const seriesMissingEntries = hasMissingFacetOrSearchFilter
      ? rawSeriesMissingEntries.filter(matchesMissingEntryFilters)
      : rawSeriesMissingEntries;
    const hasMissingBooks = seriesMissingEntries.length > 0;
    // In default "All" view, 1-book series render directly as a book card to avoid an extra click,
    // unless the series has monitored missing books (so it groups as a series card linking to SeriesDetailView).
    // When explicitly filtered to "Series" or sorting by "Missing Released Books",
    // keep 1-book series as series cards so they link straight to SeriesDetailView.
    if (g.books.length < 2 && shouldFlattenSingleBookSeries(selectedType, sort, hasMissingBooks)) {
      const only = g.books[0]!;
      combined.push({ kind: 'book', key: only.id, book: only });
      continue;
    }

    const ordered = [...g.books].sort((a, b) => {
      const seqA = getBookPrimarySeries(a).sequence;
      const seqB = getBookPrimarySeries(b).sequence;
      return compareSeriesSequence(seqA, seqB, a.title, b.title);
    });

    let completedCount = 0;
    let totalDurationSec = 0;
    let totalSizeBytes = 0;
    let minCreatedAt = ordered[0]!.createdAt;
    let maxCreatedAt = ordered[0]!.createdAt;
    let minPublishedKey: string | null = null;
    let maxPublishedKey: string | null = null;
    let maxLastPlayedKey: string | null = null;
    const authorsSet = new Set<string>();

    for (const b of ordered) {
      if (b.progress?.isFinished) completedCount++;
      totalDurationSec += b.durationSec || 0;
      totalSizeBytes += b.sizeBytes || 0;
      if (b.createdAt < minCreatedAt) minCreatedAt = b.createdAt;
      if (b.createdAt > maxCreatedAt) maxCreatedAt = b.createdAt;
      const pub = getBookPublishedSortKey(b);
      if (pub) {
        if (!minPublishedKey || pub < minPublishedKey) minPublishedKey = pub;
        if (!maxPublishedKey || pub > maxPublishedKey) maxPublishedKey = pub;
      }
      const played = getBookLastPlayedKey(b);
      if (played && (!maxLastPlayedKey || played > maxLastPlayedKey)) {
        maxLastPlayedKey = played;
      }
      if (b.author?.trim()) authorsSet.add(b.author.trim());
    }

    const authorList = Array.from(authorsSet);
    const authorLabel =
      authorList.length === 1
        ? authorList[0]!
        : authorList.length > 1
          ? `${authorList[0]} +${authorList.length - 1}`
          : null;

    let missingCount = 0;
    let upcomingCount = 0;
    for (const m of seriesMissingEntries) {
      if (m.missing.isUpcoming) upcomingCount++;
      else missingCount++;
    }

    const { avgRating, weightedRating, totalRatingCount, avgUserRating, userRatedCount } =
      computeSeriesRatingStats(
        ordered,
        seriesMissingEntries.map((e) => e.missing)
      );
    const coverBooks = buildCollapsedSeriesCoverBooks(
      ordered,
      seriesMissingEntries.map((e) => ({
        asin: e.missing.asin,
        key: e.key,
        title: e.missing.title,
        coverUrl: e.missing.coverUrl,
        authorLabel: e.missing.authorLabel,
        sequence: e.missing.sequence,
      }))
    );

    combined.push({
      kind: 'series',
      key: `series:${key}`,
      seriesId: g.id,
      name: g.name,
      author: authorLabel,
      books: ordered,
      coverBooks,
      missingItems:
        canIncludeMissingInMainView && seriesMissingEntries.length > 0
          ? seriesMissingEntries
          : undefined,
      missingCount: canIncludeMissingInMainView ? missingCount : undefined,
      upcomingCount: canIncludeMissingInMainView ? upcomingCount : undefined,
      completedCount,
      totalDurationSec,
      totalSizeBytes,
      minCreatedAt,
      maxCreatedAt,
      minPublishedKey,
      maxPublishedKey,
      maxLastPlayedKey,
      avgRating,
      weightedRating,
      totalRatingCount,
      avgUserRating,
      userRatedCount,
    });
  }

  if (canIncludeMissingInMainView) {
    const representedSeriesIds = new Set<string>();
    for (const entry of combined) {
      if (entry.kind === 'series' && entry.seriesId) {
        representedSeriesIds.add(entry.seriesId);
      }
    }

    if (selectedType !== 'standalone') {
      for (const s of seriesList) {
        if (!s.tracked || s.bookCount > 0 || representedSeriesIds.has(s.id)) continue;
        const rawSeriesMissing = monitoredMissingBySeriesId.get(s.id) ?? [];
        const seriesMissing = hasMissingFacetOrSearchFilter
          ? rawSeriesMissing.filter(matchesMissingEntryFilters)
          : rawSeriesMissing;
        if (
          hasMissingFacetOrSearchFilter &&
          rawSeriesMissing.length > 0 &&
          seriesMissing.length === 0
        ) {
          continue;
        }
        const emptyEntry = buildEmptyTrackedSeriesEntry(s, seriesMissing);
        if (emptyEntry) {
          combined.push(emptyEntry);
          representedSeriesIds.add(s.id);
        }
      }
    }

    const standaloneOrUnrepresented = dedupeMissingEntries(
      monitoredEntries.filter(
        (entry) =>
          (!entry.seriesId || !representedSeriesIds.has(entry.seriesId)) &&
          matchesMissingEntryFilters(entry)
      )
    );

    if (selectedType === 'standalone') {
      combined.push(...standaloneOrUnrepresented);
    } else {
      const seriesById = new Map<string, SeriesSummary>();
      for (const s of seriesList) {
        seriesById.set(s.id, s);
      }
      const unrepresentedBySeriesId = new Map<string, MissingBookEntry[]>();
      const ungroupedMissing: MissingBookEntry[] = [];

      for (const entry of standaloneOrUnrepresented) {
        if (!entry.seriesId) {
          ungroupedMissing.push(entry);
          continue;
        }
        const list = unrepresentedBySeriesId.get(entry.seriesId);
        if (list) list.push(entry);
        else unrepresentedBySeriesId.set(entry.seriesId, [entry]);
      }

      for (const [seriesId, entries] of unrepresentedBySeriesId.entries()) {
        // Group unrepresented series (e.g. secondary series whose owned books live under
        // another primary series) into a collapsed series card when there are 2+ missing
        // books, or when explicitly filtered to Series.
        if (entries.length < 2 && selectedType !== 'series') {
          ungroupedMissing.push(...entries);
          continue;
        }
        const meta = seriesById.get(seriesId);
        const ownedInSeries = filteredBooks
          .filter((b) => b.seriesList.some((s) => s.id === seriesId))
          .sort((a, b) => {
            const seqA = a.seriesList.find((s) => s.id === seriesId)?.sequence ?? null;
            const seqB = b.seriesList.find((s) => s.id === seriesId)?.sequence ?? null;
            return compareSeriesSequence(seqA, seqB, a.title, b.title);
          });

        if (ownedInSeries.length > 0) {
          let completedCount = 0;
          let totalDurationSec = 0;
          let totalSizeBytes = 0;
          let minCreatedAt = ownedInSeries[0]!.createdAt;
          let maxCreatedAt = ownedInSeries[0]!.createdAt;
          let minPublishedKey: string | null = null;
          let maxPublishedKey: string | null = null;
          let maxLastPlayedKey: string | null = null;
          const authorsSet = new Set<string>();

          for (const b of ownedInSeries) {
            if (b.progress?.isFinished) completedCount++;
            totalDurationSec += b.durationSec || 0;
            totalSizeBytes += b.sizeBytes || 0;
            if (b.createdAt < minCreatedAt) minCreatedAt = b.createdAt;
            if (b.createdAt > maxCreatedAt) maxCreatedAt = b.createdAt;
            const pub = getBookPublishedSortKey(b);
            if (pub) {
              if (!minPublishedKey || pub < minPublishedKey) minPublishedKey = pub;
              if (!maxPublishedKey || pub > maxPublishedKey) maxPublishedKey = pub;
            }
            const played = getBookLastPlayedKey(b);
            if (played && (!maxLastPlayedKey || played > maxLastPlayedKey)) {
              maxLastPlayedKey = played;
            }
            if (b.author?.trim()) authorsSet.add(b.author.trim());
          }

          const authorList = Array.from(authorsSet);
          const authorLabel =
            authorList.length === 1
              ? authorList[0]!
              : authorList.length > 1
                ? `${authorList[0]} +${authorList.length - 1}`
                : null;

          let missingCount = 0;
          let upcomingCount = 0;
          for (const m of entries) {
            if (m.missing.isUpcoming) upcomingCount++;
            else missingCount++;
          }

          const { avgRating, weightedRating, totalRatingCount, avgUserRating, userRatedCount } =
            computeSeriesRatingStats(
              ownedInSeries,
              entries.map((e) => e.missing)
            );
          const coverBooks = buildCollapsedSeriesCoverBooks(
            ownedInSeries,
            entries.map((e) => ({
              asin: e.missing.asin,
              key: e.key,
              title: e.missing.title,
              coverUrl: e.missing.coverUrl,
              authorLabel: e.missing.authorLabel,
              sequence: e.missing.sequence,
            }))
          );

          combined.push({
            kind: 'series',
            key: `series:${seriesId}`,
            seriesId,
            name: meta?.name ?? entries[0]!.seriesName ?? 'Unknown Series',
            author: authorLabel,
            books: ownedInSeries,
            coverBooks,
            missingItems: entries,
            missingCount,
            upcomingCount,
            completedCount,
            totalDurationSec,
            totalSizeBytes,
            minCreatedAt,
            maxCreatedAt,
            minPublishedKey,
            maxPublishedKey,
            maxLastPlayedKey,
            avgRating,
            weightedRating,
            totalRatingCount,
            avgUserRating,
            userRatedCount,
          });
          representedSeriesIds.add(seriesId);
          continue;
        }

        const seriesStub = meta ?? {
          id: seriesId,
          name: entries[0]!.seriesName ?? 'Unknown Series',
          tracked: false,
          trackedAuthorHint: null,
          createdAt: entries[0]!.createdAt ?? '',
        };
        const groupedEntry = buildEmptyTrackedSeriesEntry(seriesStub, entries);
        if (groupedEntry) {
          combined.push(groupedEntry);
          representedSeriesIds.add(seriesId);
        } else {
          ungroupedMissing.push(...entries);
        }
      }

      combined.push(...ungroupedMissing);
    }
  }

  combined.sort((a, b) =>
    compareDisplayEntries(
      a,
      b,
      sort,
      sortDir,
      seriesBookCounts,
      seriesMissingReleasedCounts,
      seriesUpcomingReleaseDates,
      ratingPrior,
      userRatingPrior
    )
  );
  return combined;
}
