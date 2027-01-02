import type {
  AudibleAuthorMissingBook,
  AudibleMissingBook,
  AudibleRegion,
  BookSummary,
  CustomSearchLink,
  MissingBookDetailPreview,
  SeriesSummary,
  TrackedBookSummary,
} from '../types/api';
import {
  buildAudibleSeriesBookSearchUrl,
  buildCustomSearchUrl,
  cleanSeriesSearchName,
  cleanShortBookTitle,
  getAudibleTldForRegion,
  getPrimaryAuthor,
  readStoredCustomSearchLinks,
  sanitizeHttpUrl,
  type SeriesExternalLinkInput,
} from './external-links';

export type SeriesBookWithSequence = BookSummary & { sequence: string | null };

export interface MissingBookCustomLink {
  id: string;
  label: string;
  href: string;
}

export interface MissingSeriesBookItem {
  key: string;
  sequence: string | null;
  sequenceSort: number;
  title: string;
  authorLabel: string | null;
  narrators?: string[];
  coverUrl: string | null;
  publishedDate: string | null;
  publishedYear: number | null;
  durationSec: number | null;
  rating?: number | null;
  ratingCount?: number | null;
  audibleUrl: string;
  audibleTld: string;
  customSearchLinks: MissingBookCustomLink[];
  source: 'gap' | 'audible';
  asin: string | null;
  dramatized?: boolean;
  trackedBookId?: string | null;
  isUpcoming: boolean;
  isUnmonitored?: boolean;
}

export function getMissingBookUnmonitorKey(
  item: Pick<MissingSeriesBookItem, 'asin' | 'sequence' | 'key'>,
  seriesId?: string | null
): string {
  if (item.asin) return `asin:${item.asin}`;
  if (seriesId && item.sequence) return `series-gap:${seriesId}:${item.sequence}`;
  return item.key;
}

export function buildMissingBookDetailHref(params: {
  trackedBookId?: string | null;
  asin?: string | null;
  seriesId?: string | null;
  authorId?: string | null;
  sequence?: string | null;
  libraryId?: string | null;
}): string | undefined {
  const trackedId = params.trackedBookId?.trim();
  if (trackedId) {
    return `/tracked-books/${encodeURIComponent(trackedId)}`;
  }

  const basePrefix = params.libraryId ? `/library/${encodeURIComponent(params.libraryId)}` : '';
  const asin = params.asin?.trim().toUpperCase();
  if (asin) {
    const qs = new URLSearchParams();
    if (params.seriesId) qs.set('seriesId', params.seriesId);
    if (params.authorId) qs.set('authorId', params.authorId);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return `${basePrefix}/missing-books/${encodeURIComponent(asin)}${suffix}`;
  }

  const seriesId = params.seriesId?.trim();
  const sequence = params.sequence?.trim();
  if (seriesId && sequence) {
    return `${basePrefix}/missing-books/gap/${encodeURIComponent(seriesId)}/${encodeURIComponent(sequence)}`;
  }

  return undefined;
}

export function buildMissingBookDetailPreview(
  item: MissingSeriesBookItem,
  context?: { seriesId?: string | null; seriesName?: string | null }
): MissingBookDetailPreview {
  return {
    title: item.title,
    authorLabel: item.authorLabel,
    narrators: item.narrators,
    coverUrl: item.coverUrl,
    publishedDate: item.publishedDate,
    publishedYear: item.publishedYear,
    durationSec: item.durationSec,
    rating: item.rating ?? null,
    ratingCount: item.ratingCount ?? null,
    asin: item.asin,
    audibleUrl: item.audibleUrl,
    sequence: item.sequence,
    seriesId: context?.seriesId ?? null,
    seriesName: context?.seriesName ?? null,
    source: item.source,
    isUpcoming: item.isUpcoming,
    isUnmonitored: item.isUnmonitored,
  };
}

export function isUpcomingRelease(
  publishedDate: string | null | undefined,
  todayIso: string = new Date().toISOString().slice(0, 10)
): boolean {
  if (!publishedDate) return false;
  const trimmed = publishedDate.trim();
  const match = trimmed.match(/^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?/);
  if (!match) return false;
  const year = match[1]!;
  const month = match[2] ?? '01';
  const day = match[3] ?? '01';
  const normalized = `${year}-${month}-${day}`;
  return normalized > todayIso;
}

export interface AuthorMissingBookEntry {
  key: string;
  seriesName: string | null;
  missing: MissingSeriesBookItem;
}

export function buildAuthorMissingBookItems(
  audibleMissing: AudibleAuthorMissingBook[] | null | undefined,
  customSearchLinks: CustomSearchLink[] = readStoredCustomSearchLinks(),
  options?: { unmonitoredKeys?: ReadonlySet<string>; includeUnmonitored?: boolean }
): AuthorMissingBookEntry[] {
  if (!audibleMissing || audibleMissing.length === 0) return [];
  const unmonitoredKeys = options?.unmonitoredKeys;
  const includeUnmonitored = Boolean(options?.includeUnmonitored);
  const results: AuthorMissingBookEntry[] = [];
  for (const book of audibleMissing) {
    const isUnmonitored = Boolean(unmonitoredKeys?.has(`asin:${book.asin}`));
    if (isUnmonitored && !includeUnmonitored) continue;
    const seqNum = parseSequenceSortNumber(book.sequence);
    const shortTitle = cleanShortBookTitle(book.title);
    const cleanedSeries = book.seriesName ? cleanSeriesSearchName(book.seriesName) : '';
    const itemCustomLinks: MissingBookCustomLink[] = customSearchLinks.map((custom) => ({
      id: custom.id,
      label: custom.label,
      href: buildCustomSearchUrl(custom.urlTemplate, {
        title: shortTitle,
        author: book.authors[0] ?? '',
        series: cleanedSeries,
        sequence: book.sequence ?? '',
      }),
    }));
    const key = `author-missing-${book.asin}`;
    results.push({
      key,
      seriesName: book.seriesName ?? null,
      missing: {
        key,
        sequence: book.sequence,
        sequenceSort: seqNum,
        title: book.title,
        authorLabel: book.authors.length > 0 ? book.authors.join(', ') : null,
        narrators: book.narrators,
        coverUrl: book.coverUrl,
        publishedDate: book.publishedDate ?? null,
        publishedYear: parsePublishedYear(book.publishedDate),
        durationSec: book.durationSec,
        rating: book.rating ?? null,
        ratingCount: book.ratingCount ?? null,
        audibleUrl:
          sanitizeHttpUrl(book.audibleUrl) ??
          `https://www.audible.${getAudibleTldForRegion(book.region)}/pd/${encodeURIComponent(book.asin)}`,
        audibleTld:
          book.region === 'uk'
            ? 'co.uk'
            : book.region === 'ca'
              ? 'ca'
              : book.region === 'au'
                ? 'com.au'
                : book.region === 'de'
                  ? 'de'
                  : book.region === 'fr'
                    ? 'fr'
                    : book.region === 'jp'
                      ? 'co.jp'
                      : book.region === 'it'
                        ? 'it'
                        : book.region === 'es'
                          ? 'es'
                          : book.region === 'in'
                            ? 'in'
                            : 'com',
        customSearchLinks: itemCustomLinks,
        source: 'audible',
        asin: book.asin,
        trackedBookId: book.trackedBookId ?? null,
        isUpcoming: isUpcomingRelease(book.publishedDate),
        isUnmonitored,
      },
    });
  }
  return results;
}

export function buildTrackedBookMissingItem(
  tracked: TrackedBookSummary,
  customSearchLinks: CustomSearchLink[] = readStoredCustomSearchLinks(),
  todayIso?: string
): MissingSeriesBookItem {
  const shortTitle = cleanShortBookTitle(tracked.title);
  const cleanedSeries = tracked.seriesName ? cleanSeriesSearchName(tracked.seriesName) : '';
  const primaryAuthor = tracked.authors[0] ?? '';
  const itemCustomLinks: MissingBookCustomLink[] = customSearchLinks.map((custom) => ({
    id: custom.id,
    label: custom.label,
    href: buildCustomSearchUrl(custom.urlTemplate, {
      title: shortTitle,
      author: primaryAuthor,
      series: cleanedSeries,
      sequence: tracked.seriesSequence ?? '',
    }),
  }));
  const tld = getAudibleTldForRegion(tracked.region);
  const fallbackSearchUrl = `https://www.audible.${tld}/search?keywords=${encodeURIComponent(
    [tracked.title, primaryAuthor].filter(Boolean).join(' ')
  )}`;

  return {
    key: `tracked-book-${tracked.id}`,
    sequence: tracked.seriesSequence ?? null,
    sequenceSort: parseSequenceSortNumber(tracked.seriesSequence),
    title: tracked.title,
    authorLabel: tracked.authors.length > 0 ? tracked.authors.join(', ') : null,
    narrators: tracked.narrators,
    coverUrl: tracked.coverUrl ?? null,
    publishedDate: tracked.publishedDate ?? null,
    publishedYear: tracked.publishedYear ?? parsePublishedYear(tracked.publishedDate),
    durationSec: tracked.durationSec ?? null,
    rating: tracked.rating ?? null,
    ratingCount: tracked.ratingCount ?? null,
    audibleUrl: sanitizeHttpUrl(tracked.audibleUrl) || fallbackSearchUrl,
    audibleTld: tld,
    customSearchLinks: itemCustomLinks,
    source: tracked.asin ? 'audible' : 'gap',
    asin: tracked.asin ?? null,
    trackedBookId: tracked.id,
    isUpcoming: isUpcomingRelease(tracked.publishedDate, todayIso),
    isUnmonitored: false,
  };
}

export type SeriesGridItem =
  | {
      kind: 'owned';
      key: string;
      book: SeriesBookWithSequence;
      sequenceSort: number;
      originalIndex: number;
    }
  | {
      kind: 'missing';
      key: string;
      missing: MissingSeriesBookItem;
      sequenceSort: number;
      originalIndex: number;
    };

export function parseSequenceSortNumber(sequence: string | null | undefined): number {
  if (!sequence) return Number.POSITIVE_INFINITY;
  const cleaned = sequence
    .trim()
    .replace(/^#/, '')
    .replace(/^book\s*/i, '')
    .trim();
  if (!cleaned) return Number.POSITIVE_INFINITY;
  const match = cleaned.match(/^(\d+(?:\.\d+)?)/);
  if (!match) return Number.POSITIVE_INFINITY;
  const num = Number.parseFloat(match[1]!);
  return Number.isFinite(num) ? num : Number.POSITIVE_INFINITY;
}

export function parsePublishedYear(publishedDate: string | null | undefined): number | null {
  if (!publishedDate) return null;
  const m = publishedDate.match(/^(\d{4})/);
  if (!m) return null;
  const year = Number.parseInt(m[1]!, 10);
  return Number.isFinite(year) ? year : null;
}

/**
 * Merges owned books in a series with locally detected sequence gaps and any
 * Audible-discovered missing books, returning a single sequence-ordered list
 * for rendering in the series detail grid.
 */
export function mergeSeriesBooksWithMissing(
  ownedBooks: SeriesBookWithSequence[],
  missingSequences: number[],
  audibleMissing: AudibleMissingBook[] | null,
  seriesInput: SeriesExternalLinkInput,
  region: AudibleRegion,
  customSearchLinks: CustomSearchLink[] = readStoredCustomSearchLinks(),
  options?: {
    seriesId?: string | null;
    unmonitoredKeys?: ReadonlySet<string>;
    includeUnmonitored?: boolean;
    trackedBooks?: ReadonlyArray<TrackedBookSummary>;
  }
): {
  items: SeriesGridItem[];
  missingCount: number;
  upcomingCount: number;
  unmonitoredCount: number;
} {
  const missingBySeq = new Map<number, MissingSeriesBookItem>();
  const extraMissing: MissingSeriesBookItem[] = [];
  const cleanedSeriesName = cleanSeriesSearchName(seriesInput.name);
  const seriesAuthor = getPrimaryAuthor(seriesInput) ?? '';

  // 1. Seed with Audible-discovered missing books (rich metadata + direct ASIN links)
  if (audibleMissing && audibleMissing.length > 0) {
    for (const book of audibleMissing) {
      const seqNum = parseSequenceSortNumber(book.sequence);
      const shortTitle = cleanShortBookTitle(book.title);
      const itemCustomLinks: MissingBookCustomLink[] = customSearchLinks.map((custom) => ({
        id: custom.id,
        label: custom.label,
        href: buildCustomSearchUrl(custom.urlTemplate, {
          title: shortTitle,
          author: book.authors[0] ?? '',
          series: cleanedSeriesName,
          sequence: book.sequence ?? '',
        }),
      }));
      const item: MissingSeriesBookItem = {
        key: `missing-asin-${book.asin}`,
        sequence: book.sequence,
        sequenceSort: seqNum,
        title: book.title,
        authorLabel: book.authors.length > 0 ? book.authors.join(', ') : null,
        narrators: book.narrators,
        coverUrl: book.coverUrl,
        publishedDate: book.publishedDate ?? null,
        publishedYear: parsePublishedYear(book.publishedDate),
        durationSec: book.durationSec,
        rating: book.rating ?? null,
        ratingCount: book.ratingCount ?? null,
        audibleUrl:
          sanitizeHttpUrl(book.audibleUrl) ??
          `https://www.audible.${getAudibleTldForRegion(book.region ?? region)}/pd/${encodeURIComponent(book.asin)}`,
        audibleTld: getAudibleTldForRegion(book.region ?? region),
        customSearchLinks: itemCustomLinks,
        source: 'audible',
        asin: book.asin,
        dramatized: Boolean(book.dramatized),
        isUpcoming: isUpcomingRelease(book.publishedDate),
      };
      if (Number.isFinite(seqNum) && Number.isInteger(seqNum) && !missingBySeq.has(seqNum)) {
        missingBySeq.set(seqNum, item);
      } else {
        extraMissing.push(item);
      }
    }
  }

  // 1.5. Merge tracked books for this series before generating synthetic gap
  // placeholders so a tracked book for sequence #N replaces "Book #N" instead
  // of appearing alongside it.
  if (options?.trackedBooks && options.trackedBooks.length > 0) {
    const normTitle = (v: string | null | undefined) =>
      (v ?? '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();

    for (const tb of options.trackedBooks) {
      const tbAsin = tb.asin?.trim().toUpperCase() || null;
      const tbTitle = normTitle(tb.title);

      let matched = false;
      for (const [seq, existing] of missingBySeq) {
        if (
          (tbAsin && existing.asin?.trim().toUpperCase() === tbAsin) ||
          (Boolean(tbTitle) && normTitle(existing.title) === tbTitle)
        ) {
          missingBySeq.set(seq, {
            ...existing,
            trackedBookId: existing.trackedBookId ?? tb.id,
            narrators: existing.narrators?.length ? existing.narrators : tb.narrators,
          });
          matched = true;
          break;
        }
      }
      if (matched) continue;

      const extraIdx = extraMissing.findIndex(
        (existing) =>
          (tbAsin && existing.asin?.trim().toUpperCase() === tbAsin) ||
          (Boolean(tbTitle) && normTitle(existing.title) === tbTitle)
      );
      if (extraIdx !== -1) {
        const existing = extraMissing[extraIdx]!;
        extraMissing[extraIdx] = {
          ...existing,
          trackedBookId: existing.trackedBookId ?? tb.id,
          narrators: existing.narrators?.length ? existing.narrators : tb.narrators,
        };
        continue;
      }

      const trackedItem = buildTrackedBookMissingItem(tb, customSearchLinks);
      const seqNum = trackedItem.sequenceSort;
      if (Number.isFinite(seqNum) && Number.isInteger(seqNum) && !missingBySeq.has(seqNum)) {
        missingBySeq.set(seqNum, trackedItem);
      } else {
        extraMissing.push(trackedItem);
      }
    }
  }

  // 2. Fill any remaining local sequence gaps that Audible or tracked books didn't cover
  for (const seq of missingSequences) {
    if (missingBySeq.has(seq)) continue;
    const { href, tld } = buildAudibleSeriesBookSearchUrl(seriesInput, seq, region);
    const gapCustomLinks: MissingBookCustomLink[] = customSearchLinks.map((custom) => ({
      id: custom.id,
      label: custom.label,
      href: buildCustomSearchUrl(custom.urlTemplate, {
        series: cleanedSeriesName,
        author: seriesAuthor,
        sequence: seq,
      }),
    }));
    missingBySeq.set(seq, {
      key: `missing-gap-${seq}`,
      sequence: String(seq),
      sequenceSort: seq,
      title: `Book #${seq}`,
      authorLabel: seriesInput.authors?.[0]?.name ?? seriesInput.author ?? null,
      coverUrl: null,
      publishedDate: null,
      publishedYear: null,
      durationSec: null,
      audibleUrl: href,
      audibleTld: tld,
      customSearchLinks: gapCustomLinks,
      source: 'gap',
      asin: null,
      isUpcoming: false,
    });
  }

  const unmonitoredKeys = options?.unmonitoredKeys;
  const includeUnmonitored = Boolean(options?.includeUnmonitored);
  const seriesId = options?.seriesId ?? null;

  const allMissing = [...missingBySeq.values(), ...extraMissing].map((item) => {
    if (item.trackedBookId) return item;
    const unmonitorKey = getMissingBookUnmonitorKey(item, seriesId);
    const isUnmonitored = Boolean(unmonitoredKeys?.has(unmonitorKey));
    return isUnmonitored ? { ...item, isUnmonitored: true } : item;
  });

  let missingCount = 0;
  let upcomingCount = 0;
  let unmonitoredCount = 0;
  const visibleMissing: MissingSeriesBookItem[] = [];
  for (const item of allMissing) {
    if (item.isUnmonitored) {
      unmonitoredCount++;
      if (includeUnmonitored) visibleMissing.push(item);
      continue;
    }
    visibleMissing.push(item);
    if (item.isUpcoming) {
      upcomingCount++;
    } else {
      missingCount++;
    }
  }

  if (visibleMissing.length === 0) {
    return {
      items: ownedBooks.map((book, idx) => ({
        kind: 'owned',
        key: book.id,
        book,
        sequenceSort: parseSequenceSortNumber(book.sequence),
        originalIndex: idx,
      })),
      missingCount: 0,
      upcomingCount: 0,
      unmonitoredCount,
    };
  }

  const combined: SeriesGridItem[] = [
    ...ownedBooks.map((book, idx) => ({
      kind: 'owned' as const,
      key: book.id,
      book,
      sequenceSort: parseSequenceSortNumber(book.sequence),
      originalIndex: idx,
    })),
    ...visibleMissing.map((missing, idx) => ({
      kind: 'missing' as const,
      key: missing.key,
      missing,
      sequenceSort: missing.sequenceSort,
      originalIndex: ownedBooks.length + idx,
    })),
  ];

  combined.sort((a, b) => {
    if (a.sequenceSort !== b.sequenceSort) {
      return a.sequenceSort - b.sequenceSort;
    }
    // Owned books before missing placeholders at the exact same sort key
    if (a.kind !== b.kind) {
      return a.kind === 'owned' ? -1 : 1;
    }
    return a.originalIndex - b.originalIndex;
  });

  return { items: combined, missingCount, upcomingCount, unmonitoredCount };
}

export interface UpcomingSeriesReleaseEntry {
  seriesId: string;
  seriesName: string;
  item: MissingSeriesBookItem;
}

export function normalizePublishedDateForSort(publishedDate: string | null | undefined): string {
  if (!publishedDate) return '9999-12-31';
  const match = publishedDate.trim().match(/^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?/);
  if (!match) return '9999-12-31';
  const year = match[1]!;
  const month = match[2] ?? '12';
  const day = match[3] ?? '31';
  return `${year}-${month}-${day}`;
}

/**
 * Collects all monitored upcoming Audible releases across the provided series,
 * deduplicated by ASIN and sorted chronologically (soonest release first).
 */
export function collectUpcomingSeriesReleases(
  seriesList: ReadonlyArray<
    Pick<SeriesSummary, 'id' | 'name' | 'audibleMissingBooks' | 'ignoreMissingReleased'>
  >,
  customSearchLinks: CustomSearchLink[] = readStoredCustomSearchLinks(),
  options?: {
    unmonitoredKeys?: ReadonlySet<string>;
    todayIso?: string;
  }
): UpcomingSeriesReleaseEntry[] {
  const unmonitoredKeys = options?.unmonitoredKeys;
  const todayIso = options?.todayIso;
  const seenAsins = new Set<string>();
  const results: UpcomingSeriesReleaseEntry[] = [];

  for (const series of seriesList) {
    if (series.ignoreMissingReleased) continue;
    const missingBooks = series.audibleMissingBooks;
    if (!missingBooks || missingBooks.length === 0) continue;

    const cleanedSeriesName = cleanSeriesSearchName(series.name);

    for (const book of missingBooks) {
      if (!book.asin || seenAsins.has(book.asin)) continue;
      if (unmonitoredKeys?.has(`asin:${book.asin}`)) continue;
      if (!isUpcomingRelease(book.publishedDate, todayIso)) continue;

      seenAsins.add(book.asin);
      const seqNum = parseSequenceSortNumber(book.sequence);
      const shortTitle = cleanShortBookTitle(book.title);
      const itemCustomLinks: MissingBookCustomLink[] = customSearchLinks.map((custom) => ({
        id: custom.id,
        label: custom.label,
        href: buildCustomSearchUrl(custom.urlTemplate, {
          title: shortTitle,
          author: book.authors[0] ?? '',
          series: cleanedSeriesName,
          sequence: book.sequence ?? '',
        }),
      }));

      results.push({
        seriesId: series.id,
        seriesName: series.name,
        item: {
          key: `upcoming-asin-${book.asin}`,
          sequence: book.sequence,
          sequenceSort: seqNum,
          title: book.title,
          authorLabel: book.authors.length > 0 ? book.authors.join(', ') : null,
          coverUrl: book.coverUrl,
          publishedDate: book.publishedDate ?? null,
          publishedYear: parsePublishedYear(book.publishedDate),
          durationSec: book.durationSec,
          audibleUrl: sanitizeHttpUrl(book.audibleUrl) ?? '',
          audibleTld: getAudibleTldForRegion(book.region),
          customSearchLinks: itemCustomLinks,
          source: 'audible',
          asin: book.asin,
          isUpcoming: true,
          isUnmonitored: false,
        },
      });
    }
  }

  results.sort((a, b) => {
    const dateA = normalizePublishedDateForSort(a.item.publishedDate);
    const dateB = normalizePublishedDateForSort(b.item.publishedDate);
    if (dateA !== dateB) return dateA.localeCompare(dateB);
    return a.item.title.localeCompare(b.item.title);
  });

  return results;
}

export type SeriesBookFilter = 'all' | 'missing' | 'upcoming';

export interface SeriesGridFilterCounts {
  all: number;
  missing: number;
  upcoming: number;
}

export function countSeriesGridItems(items: SeriesGridItem[]): SeriesGridFilterCounts {
  let missing = 0;
  let upcoming = 0;

  for (const item of items) {
    if (item.kind === 'missing') {
      if (item.missing.isUpcoming) {
        upcoming += 1;
      } else {
        missing += 1;
      }
    }
  }

  return {
    all: items.length,
    missing,
    upcoming,
  };
}

export function filterSeriesGridItems(
  items: SeriesGridItem[],
  filter: SeriesBookFilter
): SeriesGridItem[] {
  if (filter === 'all') return items;
  return items.filter((item) => {
    switch (filter) {
      case 'missing':
        return item.kind === 'missing' && !item.missing.isUpcoming;
      case 'upcoming':
        return item.kind === 'missing' && item.missing.isUpcoming;
      default:
        return true;
    }
  });
}
