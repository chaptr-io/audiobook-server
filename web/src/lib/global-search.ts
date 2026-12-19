import type {
  AudibleMissingBook,
  AuthorSummary,
  BookSummary,
  CustomSearchLink,
  NarratorSummary,
  SeriesSummary,
  TrackedBookSummary,
} from '../types/api';
import {
  buildCustomSearchUrl,
  cleanSeriesSearchName,
  cleanShortBookTitle,
  readStoredCustomSearchLinks,
} from './external-links';
import {
  isUpcomingRelease,
  type MissingBookCustomLink,
  type MissingSeriesBookItem,
} from './series-missing';
import { naturalCompare } from './sort';

export interface GlobalSearchInput {
  books: BookSummary[];
  seriesList: SeriesSummary[];
  authorsList: AuthorSummary[];
  narratorsList: NarratorSummary[];
  trackedBooks?: TrackedBookSummary[];
}

export interface GlobalSearchOptions {
  limitPerGroup?: number;
  unmonitoredKeys?: ReadonlySet<string>;
  customSearchLinks?: CustomSearchLink[];
  todayIso?: string;
}

export interface GlobalSearchMissingBook {
  key: string;
  item: MissingSeriesBookItem;
  seriesId: string | null;
  seriesName: string | null;
  authorId: string | null;
  authorName: string | null;
  trackedBookId?: string | null;
  subtitle: string | null;
  narrators: string[];
}

export interface GlobalSearchResults {
  books: BookSummary[];
  totalBooks: number;
  upcomingBooks: GlobalSearchMissingBook[];
  totalUpcomingBooks: number;
  missingBooks: GlobalSearchMissingBook[];
  totalMissingBooks: number;
  series: SeriesSummary[];
  totalSeries: number;
  authors: AuthorSummary[];
  totalAuthors: number;
  narrators: NarratorSummary[];
  totalNarrators: number;
  totalCount: number;
}

function normalize(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase();
}

function scoreFieldMatch(
  field: string,
  fullQuery: string,
  tokens: string[],
  primaryWeight: number
): number {
  if (!field) return 0;
  if (field === fullQuery) return primaryWeight + 100;
  if (field.startsWith(fullQuery)) return primaryWeight + 60;
  if (field.includes(` ${fullQuery}`)) return primaryWeight + 40;
  if (field.includes(fullQuery)) return primaryWeight + 25;

  let tokenScore = 0;
  for (const token of tokens) {
    if (field === token) {
      tokenScore += 20;
    } else if (field.startsWith(token)) {
      tokenScore += 14;
    } else if (field.includes(` ${token}`)) {
      tokenScore += 10;
    } else if (field.includes(token)) {
      tokenScore += 6;
    }
  }
  return tokenScore > 0 ? primaryWeight + tokenScore : 0;
}

function matchesAllTokens(haystack: string, tokens: string[]): boolean {
  for (const token of tokens) {
    if (!haystack.includes(token)) return false;
  }
  return true;
}

function parseSequenceSortNumber(sequence: string | null | undefined): number {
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

function parsePublishedYear(publishedDate: string | null | undefined): number | null {
  if (!publishedDate) return null;
  const m = publishedDate.match(/^(\d{4})/);
  if (!m) return null;
  const year = Number.parseInt(m[1]!, 10);
  return Number.isFinite(year) ? year : null;
}

function getAudibleTldForRegion(region: string | null | undefined): string {
  switch (region) {
    case 'uk':
      return 'co.uk';
    case 'ca':
      return 'ca';
    case 'au':
      return 'com.au';
    case 'de':
      return 'de';
    case 'fr':
      return 'fr';
    case 'jp':
      return 'co.jp';
    case 'it':
      return 'it';
    case 'es':
      return 'es';
    case 'in':
      return 'in';
    default:
      return 'com';
  }
}

function normalizeDateForSort(publishedDate: string | null | undefined): string {
  if (!publishedDate) return '9999-12-31';
  const match = publishedDate.trim().match(/^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?/);
  if (!match) return '9999-12-31';
  return `${match[1]!}-${match[2] ?? '12'}-${match[3] ?? '31'}`;
}

export function buildMissingSearchItem(
  book: AudibleMissingBook,
  key: string,
  seriesName: string | null,
  customSearchLinks: CustomSearchLink[],
  todayIso?: string
): MissingSeriesBookItem {
  const shortTitle = cleanShortBookTitle(book.title);
  const cleanedSeries = seriesName ? cleanSeriesSearchName(seriesName) : '';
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

  return {
    key,
    sequence: book.sequence,
    sequenceSort: parseSequenceSortNumber(book.sequence),
    title: book.title,
    authorLabel: book.authors.length > 0 ? book.authors.join(', ') : null,
    coverUrl: book.coverUrl,
    publishedDate: book.publishedDate ?? null,
    publishedYear: parsePublishedYear(book.publishedDate),
    durationSec: book.durationSec,
    audibleUrl: book.audibleUrl,
    audibleTld: getAudibleTldForRegion(book.region),
    customSearchLinks: itemCustomLinks,
    source: 'audible',
    asin: book.asin,
    isUpcoming: isUpcomingRelease(book.publishedDate, todayIso),
    isUnmonitored: false,
  };
}

function searchMissingAndUpcomingBooks(
  input: GlobalSearchInput,
  fullQuery: string,
  tokens: string[],
  options?: GlobalSearchOptions
): {
  matchedUpcoming: Array<{ entry: GlobalSearchMissingBook; score: number }>;
  matchedMissing: Array<{ entry: GlobalSearchMissingBook; score: number }>;
} {
  const unmonitoredKeys = options?.unmonitoredKeys;
  const todayIso = options?.todayIso;
  let customSearchLinks: CustomSearchLink[] | null = options?.customSearchLinks ?? null;
  const getCustomSearchLinks = (): CustomSearchLink[] => {
    if (customSearchLinks === null) {
      customSearchLinks = readStoredCustomSearchLinks();
    }
    return customSearchLinks;
  };

  const ownedAsins = new Set<string>();
  for (const book of input.books) {
    const asin = normalize(book.asin);
    if (asin) ownedAsins.add(asin);
  }

  const seriesByName = new Map<
    string,
    { id: string; name: string; ignoreMissingReleased: boolean }
  >();
  for (const series of input.seriesList) {
    const key = normalize(series.name);
    if (key && !seriesByName.has(key)) {
      seriesByName.set(key, {
        id: series.id,
        name: series.name,
        ignoreMissingReleased: Boolean(series.ignoreMissingReleased),
      });
    }
  }

  const seenAsins = new Set<string>();
  const matchedUpcoming: Array<{ entry: GlobalSearchMissingBook; score: number }> = [];
  const matchedMissing: Array<{ entry: GlobalSearchMissingBook; score: number }> = [];

  const consider = (
    book: AudibleMissingBook,
    meta: {
      seriesId: string | null;
      seriesName: string | null;
      authorId: string | null;
      authorName: string | null;
      fallbackKeyPrefix: string;
    }
  ) => {
    const asin = book.asin?.trim() || null;
    const asinKey = asin ? asin.toLowerCase() : null;
    if (asinKey) {
      if (ownedAsins.has(asinKey) || seenAsins.has(asinKey)) return;
      if (unmonitoredKeys?.has(`asin:${asin}`)) return;
    }

    const titleNorm = normalize(book.title);
    const subtitleNorm = normalize(book.subtitle);
    const authorLabel = book.authors.length > 0 ? book.authors.join(', ') : meta.authorName;
    const authorNorm = normalize(authorLabel);
    const narratorNorm = (book.narrators ?? []).map(normalize).join(' ');
    const seriesNorm = normalize(meta.seriesName);
    const asinNorm = asinKey ?? '';
    const publishedDateNorm = normalize(book.publishedDate);

    const haystack = `${titleNorm} ${subtitleNorm} ${authorNorm} ${narratorNorm} ${seriesNorm} ${asinNorm} ${publishedDateNorm}`;
    if (!matchesAllTokens(haystack, tokens)) return;

    if (asinKey) seenAsins.add(asinKey);

    const score =
      Math.max(
        scoreFieldMatch(titleNorm, fullQuery, tokens, 100),
        scoreFieldMatch(subtitleNorm, fullQuery, tokens, 65),
        scoreFieldMatch(seriesNorm, fullQuery, tokens, 55),
        scoreFieldMatch(authorNorm, fullQuery, tokens, 50),
        scoreFieldMatch(narratorNorm, fullQuery, tokens, 40),
        scoreFieldMatch(asinNorm, fullQuery, tokens, 80),
        scoreFieldMatch(publishedDateNorm, fullQuery, tokens, 30)
      ) || 1;

    const key = asin ? `search-missing-asin-${asin}` : `${meta.fallbackKeyPrefix}-${book.title}`;
    const item = buildMissingSearchItem(
      book,
      key,
      meta.seriesName,
      getCustomSearchLinks(),
      todayIso
    );
    const entry: GlobalSearchMissingBook = {
      key,
      item,
      seriesId: meta.seriesId,
      seriesName: meta.seriesName,
      authorId: meta.authorId,
      authorName: meta.authorName ?? book.authors[0] ?? null,
      subtitle: book.subtitle ?? null,
      narrators: book.narrators ?? [],
    };

    if (item.isUpcoming) {
      matchedUpcoming.push({ entry, score });
    } else {
      matchedMissing.push({ entry, score });
    }
  };

  // 1. Series-level cached missing/upcoming books
  for (const series of input.seriesList) {
    if (series.ignoreMissingReleased) continue;
    const missing = series.audibleMissingBooks;
    if (!missing || missing.length === 0) continue;

    for (const book of missing) {
      consider(book, {
        seriesId: series.id,
        seriesName: series.name,
        authorId: null,
        authorName: null,
        fallbackKeyPrefix: `search-missing-series-${series.id}`,
      });
    }
  }

  // 2. Author-level cached missing/upcoming books (deduplicated by ASIN)
  for (const author of input.authorsList) {
    const missing = author.audibleMissingBooks;
    if (!missing || missing.length === 0) continue;

    for (const book of missing) {
      const matchedSeries = book.seriesName
        ? seriesByName.get(normalize(book.seriesName))
        : undefined;
      if (matchedSeries?.ignoreMissingReleased) continue;

      const resolvedSeriesName = matchedSeries?.name ?? book.seriesName ?? null;
      consider(book, {
        seriesId: matchedSeries?.id ?? null,
        seriesName: resolvedSeriesName,
        authorId: author.id,
        authorName: author.name,
        fallbackKeyPrefix: `search-missing-author-${author.id}`,
      });
    }
  }

  // 3. Tracked standalone & single series books
  for (const tb of input.trackedBooks ?? []) {
    const matchedSeries = tb.seriesName ? seriesByName.get(normalize(tb.seriesName)) : undefined;
    const resolvedSeriesName = matchedSeries?.name ?? tb.seriesName ?? null;
    const asin = tb.asin?.trim() || null;
    const asinKey = asin ? asin.toLowerCase() : null;
    if (asinKey && (ownedAsins.has(asinKey) || seenAsins.has(asinKey))) continue;
    const titleNorm = normalize(tb.title);
    const subtitleNorm = normalize(tb.subtitle);
    const authorNorm = normalize(tb.authors.join(', '));
    const narratorNorm = tb.narrators.map(normalize).join(' ');
    const seriesNorm = normalize(resolvedSeriesName);
    const asinNorm = asinKey ?? '';
    const pubDateNorm = normalize(tb.publishedDate);
    const haystack = `${titleNorm} ${subtitleNorm} ${authorNorm} ${narratorNorm} ${seriesNorm} ${asinNorm} ${pubDateNorm}`;
    if (!matchesAllTokens(haystack, tokens)) continue;
    if (asinKey) seenAsins.add(asinKey);

    const score =
      Math.max(
        scoreFieldMatch(titleNorm, fullQuery, tokens, 100),
        scoreFieldMatch(subtitleNorm, fullQuery, tokens, 65),
        scoreFieldMatch(seriesNorm, fullQuery, tokens, 55),
        scoreFieldMatch(authorNorm, fullQuery, tokens, 50),
        scoreFieldMatch(narratorNorm, fullQuery, tokens, 40),
        scoreFieldMatch(asinNorm, fullQuery, tokens, 80),
        scoreFieldMatch(pubDateNorm, fullQuery, tokens, 30)
      ) || 1;

    const key = `search-tracked-book-${tb.id}`;
    const item = buildMissingSearchItem(
      {
        asin: asin ?? '',
        title: tb.title,
        subtitle: tb.subtitle,
        authors: tb.authors,
        narrators: tb.narrators,
        sequence: tb.seriesSequence,
        coverUrl: tb.coverUrl,
        publishedDate: tb.publishedDate,
        durationSec: tb.durationSec,
        rating: tb.rating,
        ratingCount: tb.ratingCount,
        region: tb.region,
        audibleUrl: tb.audibleUrl ?? '',
      },
      key,
      resolvedSeriesName,
      getCustomSearchLinks(),
      todayIso
    );
    const entry: GlobalSearchMissingBook = {
      key,
      item,
      seriesId: matchedSeries?.id ?? tb.existingSeriesId ?? null,
      seriesName: resolvedSeriesName,
      authorId: null,
      authorName: tb.authors[0] ?? null,
      trackedBookId: tb.id,
      subtitle: tb.subtitle ?? null,
      narrators: tb.narrators,
    };
    if (item.isUpcoming) {
      matchedUpcoming.push({ entry, score });
    } else {
      matchedMissing.push({ entry, score });
    }
  }

  return { matchedUpcoming, matchedMissing };
}

export function searchLibraryEntities(
  input: GlobalSearchInput,
  rawQuery: string,
  options?: GlobalSearchOptions
): GlobalSearchResults {
  const fullQuery = normalize(rawQuery);
  if (!fullQuery) {
    return {
      books: [],
      totalBooks: 0,
      upcomingBooks: [],
      totalUpcomingBooks: 0,
      missingBooks: [],
      totalMissingBooks: 0,
      series: [],
      totalSeries: 0,
      authors: [],
      totalAuthors: 0,
      narrators: [],
      totalNarrators: 0,
      totalCount: 0,
    };
  }

  const tokens = fullQuery.split(/\s+/).filter(Boolean);
  const limit = options?.limitPerGroup;

  // Map books by seriesId so series search can also match authors/narrators of books in the series
  const seriesExtraText = new Map<string, string>();
  for (const book of input.books) {
    const extra = [book.author, book.narrator].filter(Boolean).join(' ').toLowerCase();
    if (!extra) continue;
    for (const s of book.seriesList) {
      const prev = seriesExtraText.get(s.id);
      seriesExtraText.set(s.id, prev ? `${prev} ${extra}` : extra);
    }
  }

  // 1. Owned Books
  const matchedBooks: Array<{ item: BookSummary; score: number }> = [];
  for (const book of input.books) {
    const title = normalize(book.title);
    const subtitle = normalize(book.subtitle);
    const author = normalize(book.author);
    const narrator = normalize(book.narrator);
    const seriesNames = book.seriesList.map((s) => normalize(s.name)).join(' ');
    const seriesText = `${normalize(book.series)} ${seriesNames}`.trim();
    const publisher = normalize(book.publisher);
    const genres = book.genres.map(normalize).join(' ');
    const tags = book.tags.map(normalize).join(' ');
    const asin = normalize(book.asin);
    const isbn = normalize(book.isbn);

    const haystack = `${title} ${subtitle} ${author} ${narrator} ${seriesText} ${publisher} ${genres} ${tags} ${asin} ${isbn}`;
    if (!matchesAllTokens(haystack, tokens)) continue;

    const score =
      Math.max(
        scoreFieldMatch(title, fullQuery, tokens, 100),
        scoreFieldMatch(subtitle, fullQuery, tokens, 65),
        scoreFieldMatch(seriesText, fullQuery, tokens, 55),
        scoreFieldMatch(author, fullQuery, tokens, 50),
        scoreFieldMatch(narrator, fullQuery, tokens, 40),
        scoreFieldMatch(asin, fullQuery, tokens, 80),
        scoreFieldMatch(isbn, fullQuery, tokens, 80),
        scoreFieldMatch(genres, fullQuery, tokens, 25),
        scoreFieldMatch(tags, fullQuery, tokens, 25),
        scoreFieldMatch(publisher, fullQuery, tokens, 20)
      ) || 1;

    matchedBooks.push({ item: book, score });
  }
  matchedBooks.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return naturalCompare(a.item.title, b.item.title);
  });

  // 2. Missing & Upcoming Books (filtered before building card items)
  const { matchedUpcoming, matchedMissing } = searchMissingAndUpcomingBooks(
    input,
    fullQuery,
    tokens,
    options
  );

  matchedUpcoming.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const dateA = normalizeDateForSort(a.entry.item.publishedDate);
    const dateB = normalizeDateForSort(b.entry.item.publishedDate);
    if (dateA !== dateB) return dateA.localeCompare(dateB);
    return naturalCompare(a.entry.item.title, b.entry.item.title);
  });

  matchedMissing.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return naturalCompare(a.entry.item.title, b.entry.item.title);
  });

  // 3. Series
  const matchedSeries: Array<{ item: SeriesSummary; score: number }> = [];
  for (const series of input.seriesList) {
    const name = normalize(series.name);
    const extra = seriesExtraText.get(series.id) ?? '';
    const haystack = `${name} ${extra}`;
    if (!matchesAllTokens(haystack, tokens)) continue;

    const score =
      Math.max(
        scoreFieldMatch(name, fullQuery, tokens, 100),
        scoreFieldMatch(extra, fullQuery, tokens, 35)
      ) || 1;

    matchedSeries.push({ item: series, score });
  }
  matchedSeries.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return naturalCompare(a.item.name, b.item.name);
  });

  // 4. Authors
  const matchedAuthors: Array<{ item: AuthorSummary; score: number }> = [];
  for (const author of input.authorsList) {
    const name = normalize(author.name);
    if (!matchesAllTokens(name, tokens)) continue;

    const score = scoreFieldMatch(name, fullQuery, tokens, 100) || 1;
    matchedAuthors.push({ item: author, score });
  }
  matchedAuthors.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return naturalCompare(a.item.name, b.item.name);
  });

  // 5. Narrators
  const matchedNarrators: Array<{ item: NarratorSummary; score: number }> = [];
  for (const narrator of input.narratorsList) {
    const name = normalize(narrator.name);
    if (!matchesAllTokens(name, tokens)) continue;

    const score = scoreFieldMatch(name, fullQuery, tokens, 100) || 1;
    matchedNarrators.push({ item: narrator, score });
  }
  matchedNarrators.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return naturalCompare(a.item.name, b.item.name);
  });

  const allBooks = matchedBooks.map((m) => m.item);
  const allUpcomingBooks = matchedUpcoming.map((m) => m.entry);
  const allMissingBooks = matchedMissing.map((m) => m.entry);
  const allSeries = matchedSeries.map((m) => m.item);
  const allAuthors = matchedAuthors.map((m) => m.item);
  const allNarrators = matchedNarrators.map((m) => m.item);

  return {
    books: limit ? allBooks.slice(0, limit) : allBooks,
    totalBooks: allBooks.length,
    upcomingBooks: limit ? allUpcomingBooks.slice(0, limit) : allUpcomingBooks,
    totalUpcomingBooks: allUpcomingBooks.length,
    missingBooks: limit ? allMissingBooks.slice(0, limit) : allMissingBooks,
    totalMissingBooks: allMissingBooks.length,
    series: limit ? allSeries.slice(0, limit) : allSeries,
    totalSeries: allSeries.length,
    authors: limit ? allAuthors.slice(0, limit) : allAuthors,
    totalAuthors: allAuthors.length,
    narrators: limit ? allNarrators.slice(0, limit) : allNarrators,
    totalNarrators: allNarrators.length,
    totalCount:
      allBooks.length +
      allUpcomingBooks.length +
      allMissingBooks.length +
      allSeries.length +
      allAuthors.length +
      allNarrators.length,
  };
}
