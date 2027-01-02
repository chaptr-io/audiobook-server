import { normalizeSequenceValue } from '../path-metadata';
import { normalizeUnicodeWordKey } from '../text-search';
import type { HardcoverBookCandidate, HardcoverEdition, HardcoverUserBook } from './types';

const NON_AUTHOR_CONTRIBUTION_ROLES = [
  'narrat',
  'illustrat',
  'translat',
  'editor',
  'foreword',
  'introduction',
  'afterword',
  'cover artist',
  'cover design',
  'preface',
];

export function resolveHardcoverSeriesSequence(position: unknown, details: unknown): string | null {
  const posSeq =
    typeof position === 'number' && Number.isFinite(position)
      ? String(position)
      : typeof position === 'string' && position.trim().length > 0
        ? position.trim()
        : null;

  const rawDetails = typeof details === 'string' ? details.trim() : '';
  if (rawDetails) {
    const normalizedDetails = normalizeSequenceValue(rawDetails);
    if (normalizedDetails && (normalizedDetails.includes('-') || !posSeq)) {
      return normalizedDetails;
    }
  }

  return posSeq;
}

export function parseContributors(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const primaryAuthors: string[] = [];
  const allNames: string[] = [];
  for (const item of raw) {
    if (typeof item === 'string' && item.trim()) {
      const trimmed = item.trim();
      primaryAuthors.push(trimmed);
      allNames.push(trimmed);
    } else if (item && typeof item === 'object') {
      const obj = item as Record<string, unknown>;
      const author = obj.author as Record<string, unknown> | undefined;
      const name =
        (typeof author?.name === 'string' && author.name) ||
        (typeof obj.name === 'string' && obj.name) ||
        null;
      const trimmed = name?.trim();
      if (!trimmed) continue;
      allNames.push(trimmed);
      const contribution =
        typeof obj.contribution === 'string' ? obj.contribution.trim().toLowerCase() : '';
      const isNonAuthor =
        contribution.length > 0 &&
        !contribution.includes('author') &&
        !contribution.includes('writer') &&
        NON_AUTHOR_CONTRIBUTION_ROLES.some((role) => contribution.includes(role));
      if (!isNonAuthor) {
        primaryAuthors.push(trimmed);
      }
    }
  }
  const chosen = primaryAuthors.length > 0 ? primaryAuthors : allNames;
  return Array.from(new Set(chosen));
}

export function parseNarrators(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const names: string[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const contribution =
      typeof obj.contribution === 'string' ? obj.contribution.trim().toLowerCase() : '';
    if (!contribution.includes('narrat')) continue;
    const author = obj.author as Record<string, unknown> | undefined;
    const name =
      (typeof author?.name === 'string' && author.name) ||
      (typeof obj.name === 'string' && obj.name) ||
      null;
    if (name?.trim()) {
      names.push(name.trim());
    }
  }
  return Array.from(new Set(names));
}

export function mapEditionRow(
  row: Record<string, unknown>,
  fallbackBookId?: number
): HardcoverEdition {
  const readingFormat = row.reading_format as Record<string, unknown> | null | undefined;
  const publisherObj = row.publisher as Record<string, unknown> | null | undefined;
  const publisher =
    typeof publisherObj?.name === 'string' && publisherObj.name.trim()
      ? publisherObj.name.trim()
      : null;
  const imageObj = row.image as Record<string, unknown> | null | undefined;
  const coverUrl =
    typeof imageObj?.url === 'string' && imageObj.url.trim() ? imageObj.url.trim() : null;
  return {
    id: Number(row.id),
    bookId: Number(row.book_id ?? fallbackBookId ?? 0),
    title: typeof row.title === 'string' ? row.title : null,
    editionFormat:
      (typeof row.edition_format === 'string' && row.edition_format) ||
      (typeof readingFormat?.format === 'string' && readingFormat.format) ||
      null,
    isbn10: typeof row.isbn_10 === 'string' ? row.isbn_10 : null,
    isbn13: typeof row.isbn_13 === 'string' ? row.isbn_13 : null,
    asin: typeof row.asin === 'string' ? row.asin : null,
    audioSeconds:
      typeof row.audio_seconds === 'number' && Number.isFinite(row.audio_seconds)
        ? Math.round(row.audio_seconds)
        : null,
    pages:
      typeof row.pages === 'number' && Number.isFinite(row.pages) ? Math.round(row.pages) : null,
    publisher,
    narrators: parseNarrators(row.cached_contributors),
    coverUrl,
  };
}

export function mapEditionsByIdentifiersRows(
  rows: Array<Record<string, unknown>>
): HardcoverBookCandidate[] {
  const byBook = new Map<number, HardcoverBookCandidate>();

  for (const row of rows) {
    const bookObj = row.book as Record<string, unknown> | null | undefined;
    if (!bookObj || typeof bookObj.id !== 'number') continue;
    const edition = mapEditionRow(row, bookObj.id);
    let entry = byBook.get(bookObj.id);
    if (!entry) {
      const imageObj = bookObj.image as Record<string, unknown> | null | undefined;
      entry = {
        id: bookObj.id,
        title: typeof bookObj.title === 'string' ? bookObj.title : 'Untitled',
        slug: typeof bookObj.slug === 'string' ? bookObj.slug : null,
        authors: parseContributors(bookObj.cached_contributors),
        releaseYear: typeof bookObj.release_year === 'number' ? bookObj.release_year : null,
        rating: typeof bookObj.rating === 'number' ? bookObj.rating : null,
        ratingsCount: typeof bookObj.ratings_count === 'number' ? bookObj.ratings_count : null,
        coverUrl: typeof imageObj?.url === 'string' ? imageObj.url : null,
        editions: [],
      };
      byBook.set(bookObj.id, entry);
    }
    if (!entry.editions.some((e) => e.id === edition.id)) {
      entry.editions.push(edition);
    }
  }

  return Array.from(byBook.values());
}

export function parseSearchBookHits(rawResults: unknown): {
  orderedIds: number[];
  fallbackById: Map<number, HardcoverBookCandidate>;
} {
  const typed = rawResults as { hits?: Array<{ document?: Record<string, unknown> }> } | undefined;
  const hits = Array.isArray(typed?.hits) ? typed.hits : [];
  const orderedIds: number[] = [];
  const fallbackById = new Map<number, HardcoverBookCandidate>();

  for (const hit of hits) {
    const doc = hit.document;
    if (!doc) continue;
    const id = Number(doc.id);
    if (!Number.isFinite(id) || id <= 0) continue;
    if (!orderedIds.includes(id)) {
      orderedIds.push(id);
    }
    const imageObj = doc.image as Record<string, unknown> | null | undefined;
    const authorNames = Array.isArray(doc.author_names)
      ? doc.author_names.filter((a): a is string => typeof a === 'string' && a.trim().length > 0)
      : [];
    fallbackById.set(id, {
      id,
      title: typeof doc.title === 'string' ? doc.title : 'Untitled',
      slug: typeof doc.slug === 'string' ? doc.slug : null,
      authors: authorNames,
      releaseYear: typeof doc.release_year === 'number' ? doc.release_year : null,
      coverUrl:
        typeof imageObj?.url === 'string'
          ? imageObj.url
          : typeof doc.image === 'string'
            ? doc.image
            : null,
      editions: [],
    });
  }

  return { orderedIds, fallbackById };
}

export function mapBookWithEditionsRow(row: Record<string, unknown>): HardcoverBookCandidate {
  const bookId = Number(row.id);
  const imageObj = row.image as Record<string, unknown> | null | undefined;
  const rawEditions = Array.isArray(row.editions)
    ? (row.editions as Array<Record<string, unknown>>)
    : [];
  const rawSeries = Array.isArray(row.book_series)
    ? (row.book_series as Array<Record<string, unknown>>)
    : [];
  const seriesList: Array<{ name: string; sequence: string | null; slug?: string | null }> = [];
  for (const entry of rawSeries) {
    const seriesObj = entry.series as Record<string, unknown> | null | undefined;
    const name = typeof seriesObj?.name === 'string' ? seriesObj.name.trim() : '';
    if (!name) continue;
    const slug =
      typeof seriesObj?.slug === 'string' && seriesObj.slug.trim() ? seriesObj.slug.trim() : null;
    const sequence = resolveHardcoverSeriesSequence(entry.position, entry.details);
    seriesList.push(slug ? { name, sequence, slug } : { name, sequence });
  }

  const genres: string[] = [];
  if (row.cached_tags && typeof row.cached_tags === 'object' && !Array.isArray(row.cached_tags)) {
    const genreTags = (row.cached_tags as Record<string, unknown>).Genre;
    if (Array.isArray(genreTags)) {
      for (const g of genreTags) {
        const tagName =
          typeof g === 'string'
            ? g.trim()
            : g && typeof g === 'object' && typeof (g as Record<string, unknown>).tag === 'string'
              ? ((g as Record<string, unknown>).tag as string).trim()
              : '';
        if (tagName && !genres.includes(tagName)) genres.push(tagName);
      }
    }
  }

  return {
    id: bookId,
    title: typeof row.title === 'string' ? row.title : 'Untitled',
    subtitle: typeof row.subtitle === 'string' && row.subtitle.trim() ? row.subtitle.trim() : null,
    slug: typeof row.slug === 'string' ? row.slug : null,
    authors: parseContributors(row.cached_contributors),
    narrators: parseNarrators(row.cached_contributors),
    releaseYear: typeof row.release_year === 'number' ? row.release_year : null,
    releaseDate:
      typeof row.release_date === 'string' && row.release_date.trim()
        ? row.release_date.trim()
        : null,
    coverUrl: typeof imageObj?.url === 'string' ? imageObj.url : null,
    description:
      typeof row.description === 'string' && row.description.trim() ? row.description.trim() : null,
    seriesList,
    genres,
    rating: typeof row.rating === 'number' ? row.rating : null,
    ratingsCount: typeof row.ratings_count === 'number' ? row.ratings_count : null,
    editions: rawEditions.map((ed) => mapEditionRow(ed, bookId)),
  };
}

export function parseUserBookRow(
  meField:
    | Array<{ user_books?: Array<Record<string, unknown>> }>
    | { user_books?: Array<Record<string, unknown>> }
    | undefined
): HardcoverUserBook | null {
  const me = Array.isArray(meField) ? meField[0] : meField;
  const row = me?.user_books?.[0];
  if (!row || typeof row.id !== 'number') return null;

  const reads = Array.isArray(row.user_book_reads)
    ? (row.user_book_reads as Array<Record<string, unknown>>)
    : [];
  const latest = reads[0];

  const rawRating =
    typeof row.rating === 'number' && Number.isFinite(row.rating) ? row.rating : null;
  const rating =
    rawRating !== null && rawRating >= 0.5 && rawRating <= 5 ? Math.round(rawRating * 2) / 2 : null;

  const rawReview = typeof row.review_raw === 'string' ? row.review_raw.trim() : '';
  const reviewRaw = rawReview.length > 0 ? rawReview : null;

  return {
    id: row.id,
    statusId: Number(row.status_id ?? 0),
    editionId: typeof row.edition_id === 'number' ? row.edition_id : null,
    rating,
    reviewRaw,
    latestRead: latest
      ? {
          id: Number(latest.id),
          editionId: typeof latest.edition_id === 'number' ? latest.edition_id : null,
          progressSeconds:
            typeof latest.progress_seconds === 'number' ? latest.progress_seconds : null,
          progressPages: typeof latest.progress_pages === 'number' ? latest.progress_pages : null,
          startedAt: typeof latest.started_at === 'string' ? latest.started_at : null,
          finishedAt: typeof latest.finished_at === 'string' ? latest.finished_at : null,
        }
      : null,
  };
}

export interface RawBookReviewsBook {
  id?: number;
  slug?: string | null;
  rating?: number | null;
  ratings_count?: number | null;
  ratings_distribution?: Array<{ rating?: number | null; count?: number | null }> | null;
  user_books?: Array<{
    id?: number;
    rating?: number | null;
    review_raw?: string | null;
    reviewed_at?: string | null;
    likes_count?: number | null;
    user?: { username?: string | null; name?: string | null } | null;
  }>;
}

export function parseBookReviewsResponse(
  bookId: number,
  page: number,
  limit: number,
  book: RawBookReviewsBook | null | undefined
) {
  const rawItems = book?.user_books ?? [];
  const reviews = rawItems
    .filter((item) => typeof item.review_raw === 'string' && item.review_raw.trim().length > 0)
    .map((item, idx) => ({
      id: item.id != null ? `hc-${item.id}` : `hc-${bookId}-${page}-${idx}`,
      title: null,
      body: item.review_raw!.trim(),
      authorName:
        (typeof item.user?.name === 'string' && item.user.name.trim()) ||
        (typeof item.user?.username === 'string' && item.user.username.trim()) ||
        'Hardcover Reader',
      submissionDate: typeof item.reviewed_at === 'string' ? item.reviewed_at : null,
      overallRating:
        typeof item.rating === 'number' && Number.isFinite(item.rating) && item.rating > 0
          ? Math.round(item.rating * 100) / 100
          : null,
      performanceRating: null,
      storyRating: null,
      helpfulCount:
        typeof item.likes_count === 'number' &&
        Number.isFinite(item.likes_count) &&
        item.likes_count > 0
          ? Math.round(item.likes_count)
          : null,
    }));

  let starCounts: { 1: number; 2: number; 3: number; 4: number; 5: number } | null = null;
  if (Array.isArray(book?.ratings_distribution) && book.ratings_distribution.length > 0) {
    const buckets: { 1: number; 2: number; 3: number; 4: number; 5: number } = {
      1: 0,
      2: 0,
      3: 0,
      4: 0,
      5: 0,
    };
    let total = 0;
    for (const entry of book.ratings_distribution) {
      if (
        typeof entry?.rating === 'number' &&
        Number.isFinite(entry.rating) &&
        typeof entry?.count === 'number' &&
        Number.isFinite(entry.count) &&
        entry.count > 0
      ) {
        const star = Math.min(5, Math.max(1, Math.round(entry.rating))) as 1 | 2 | 3 | 4 | 5;
        buckets[star] += Math.round(entry.count);
        total += Math.round(entry.count);
      }
    }
    if (total > 0) starCounts = buckets;
  }

  return {
    slug: typeof book?.slug === 'string' ? book.slug : null,
    rating:
      typeof book?.rating === 'number' && Number.isFinite(book.rating) && book.rating > 0
        ? Math.round(book.rating * 100) / 100
        : null,
    ratingsCount:
      typeof book?.ratings_count === 'number' &&
      Number.isFinite(book.ratings_count) &&
      book.ratings_count > 0
        ? Math.round(book.ratings_count)
        : null,
    starCounts,
    page,
    hasMore: rawItems.length >= limit,
    reviews,
  };
}

export function findExactAuthorHitId(rawResults: unknown, nameQuery: string): number | null {
  const typed = rawResults as { hits?: Array<{ document?: Record<string, unknown> }> } | undefined;
  const hits = Array.isArray(typed?.hits) ? typed.hits : [];
  const targetKey = normalizeUnicodeWordKey(nameQuery);
  if (!targetKey) return null;

  for (const hit of hits) {
    const doc = hit.document;
    if (!doc) continue;
    const id = Number(doc.id);
    const name = typeof doc.name === 'string' ? doc.name : '';
    if (Number.isFinite(id) && id > 0 && normalizeUnicodeWordKey(name) === targetKey) {
      return id;
    }
  }
  return null;
}

export interface RawAuthorBook {
  id?: number;
  title?: string | null;
  subtitle?: string | null;
  slug?: string | null;
  release_year?: number | null;
  release_date?: string | null;
  rating?: number | null;
  ratings_count?: number | null;
  cached_contributors?: unknown;
  book_series?: Array<{
    position?: number | string | null;
    details?: string | null;
    series?: { name?: string | null } | null;
  }> | null;
  image?: { url?: string | null } | null;
  editions?: Array<{
    asin?: string | null;
    audio_seconds?: number | null;
    edition_format?: string | null;
    reading_format?: { format?: string | null } | null;
  }> | null;
}

export function mapAuthorBookRows(rawBooks: RawAuthorBook[], fallbackAuthor: string) {
  const seenBookIds = new Set<number>();
  const results: Array<{
    hardcoverBookId: number;
    asin: string | null;
    title: string;
    subtitle: string | null;
    slug: string | null;
    authors: string[];
    seriesName: string | null;
    sequence: string | null;
    coverUrl: string | null;
    publishedDate: string | null;
    durationSec: number | null;
    rating: number | null;
    ratingCount: number | null;
  }> = [];

  for (const b of rawBooks) {
    if (!b || typeof b.id !== 'number' || !Number.isFinite(b.id) || seenBookIds.has(b.id)) {
      continue;
    }
    const title = typeof b.title === 'string' ? b.title.trim() : '';
    if (!title) continue;
    seenBookIds.add(b.id);

    const editions = Array.isArray(b.editions) ? b.editions : [];
    const audioEdition =
      editions.find(
        (ed) =>
          (typeof ed.audio_seconds === 'number' && ed.audio_seconds > 0) ||
          ed.reading_format?.format?.toLowerCase() === 'audiobook' ||
          ed.edition_format?.toLowerCase().includes('audio')
      ) ?? editions.find((ed) => typeof ed.asin === 'string' && ed.asin.trim().length > 0);

    const asin =
      typeof audioEdition?.asin === 'string' && audioEdition.asin.trim().length > 0
        ? audioEdition.asin.trim().toUpperCase()
        : null;
    const durationSec =
      typeof audioEdition?.audio_seconds === 'number' &&
      Number.isFinite(audioEdition.audio_seconds) &&
      audioEdition.audio_seconds > 0
        ? Math.round(audioEdition.audio_seconds)
        : null;

    const primarySeries = Array.isArray(b.book_series)
      ? b.book_series.find((bs) => typeof bs.series?.name === 'string' && bs.series.name.trim())
      : null;
    const seriesName = primarySeries?.series?.name?.trim() || null;
    const sequence = resolveHardcoverSeriesSequence(
      primarySeries?.position,
      primarySeries?.details
    );

    const publishedDate =
      typeof b.release_date === 'string' && b.release_date.trim()
        ? b.release_date.trim()
        : typeof b.release_year === 'number' && Number.isFinite(b.release_year)
          ? `${b.release_year}`
          : null;

    const authorsList: string[] = [];
    if (Array.isArray(b.cached_contributors)) {
      for (const c of b.cached_contributors) {
        if (c && typeof c === 'object') {
          const authorObj = (c as { author?: { name?: unknown } }).author;
          const role = (c as { contribution?: unknown }).contribution;
          if (
            typeof authorObj?.name === 'string' &&
            authorObj.name.trim() &&
            (role == null ||
              role === '' ||
              (typeof role === 'string' && role.toLowerCase() === 'author'))
          ) {
            const n = authorObj.name.trim();
            if (!authorsList.includes(n)) authorsList.push(n);
          }
        }
      }
    }
    if (authorsList.length === 0) {
      authorsList.push(fallbackAuthor);
    }

    results.push({
      hardcoverBookId: b.id,
      asin,
      title,
      subtitle: typeof b.subtitle === 'string' && b.subtitle.trim() ? b.subtitle.trim() : null,
      slug: typeof b.slug === 'string' && b.slug.trim() ? b.slug.trim() : null,
      authors: authorsList,
      seriesName,
      sequence,
      coverUrl: typeof b.image?.url === 'string' && b.image.url.trim() ? b.image.url.trim() : null,
      publishedDate,
      durationSec,
      rating:
        typeof b.rating === 'number' && Number.isFinite(b.rating) && b.rating > 0
          ? Math.round(b.rating * 100) / 100
          : null,
      ratingCount:
        typeof b.ratings_count === 'number' &&
        Number.isFinite(b.ratings_count) &&
        b.ratings_count > 0
          ? Math.round(b.ratings_count)
          : null,
    });
  }

  return results;
}

export interface RawNarratorEdition {
  id?: number;
  asin?: string | null;
  audio_seconds?: number | null;
  edition_format?: string | null;
  release_date?: string | null;
  cached_contributors?: unknown;
  image?: { url?: string | null } | null;
  reading_format?: { format?: string | null } | null;
  book?: {
    id?: number;
    title?: string | null;
    subtitle?: string | null;
    slug?: string | null;
    release_year?: number | null;
    release_date?: string | null;
    rating?: number | null;
    ratings_count?: number | null;
    cached_contributors?: unknown;
    book_series?: Array<{
      position?: number | string | null;
      details?: string | null;
      series?: { name?: string | null } | null;
    }> | null;
    image?: { url?: string | null } | null;
  } | null;
}

export function mapNarratorEditionRows(
  rawEditions: RawNarratorEdition[],
  fallbackNarrator: string
) {
  const scoreEdition = (ed: RawNarratorEdition): number => {
    let score = 0;
    const fmt = (ed.edition_format ?? ed.reading_format?.format ?? '').toLowerCase();
    if (fmt.includes('audio')) score += 4;
    if (typeof ed.audio_seconds === 'number' && ed.audio_seconds > 0) score += 3;
    if (typeof ed.asin === 'string' && ed.asin.trim().length > 0) score += 2;
    if (typeof ed.image?.url === 'string' && ed.image.url.trim().length > 0) score += 1;
    return score;
  };

  const bestByBookId = new Map<number, { edition: RawNarratorEdition; score: number }>();
  for (const ed of rawEditions) {
    const b = ed?.book;
    if (!b || typeof b.id !== 'number' || !Number.isFinite(b.id)) continue;
    const title = typeof b.title === 'string' ? b.title.trim() : '';
    if (!title) continue;
    const score = scoreEdition(ed);
    const existing = bestByBookId.get(b.id);
    if (!existing || score > existing.score) {
      bestByBookId.set(b.id, { edition: ed, score });
    }
  }

  const results: Array<{
    hardcoverBookId: number;
    asin: string | null;
    title: string;
    subtitle: string | null;
    slug: string | null;
    authors: string[];
    narrators: string[];
    seriesName: string | null;
    sequence: string | null;
    coverUrl: string | null;
    publishedDate: string | null;
    durationSec: number | null;
    rating: number | null;
    ratingCount: number | null;
  }> = [];

  for (const { edition: ed } of bestByBookId.values()) {
    const b = ed.book!;
    const title = (b.title ?? '').trim();
    const asin =
      typeof ed.asin === 'string' && ed.asin.trim().length > 0
        ? ed.asin.trim().toUpperCase()
        : null;
    const durationSec =
      typeof ed.audio_seconds === 'number' &&
      Number.isFinite(ed.audio_seconds) &&
      ed.audio_seconds > 0
        ? Math.round(ed.audio_seconds)
        : null;

    const primarySeries = Array.isArray(b.book_series)
      ? b.book_series.find((bs) => typeof bs.series?.name === 'string' && bs.series.name.trim())
      : null;
    const seriesName = primarySeries?.series?.name?.trim() || null;
    const sequence = resolveHardcoverSeriesSequence(
      primarySeries?.position,
      primarySeries?.details
    );

    const publishedDate =
      typeof ed.release_date === 'string' && ed.release_date.trim()
        ? ed.release_date.trim()
        : typeof b.release_date === 'string' && b.release_date.trim()
          ? b.release_date.trim()
          : typeof b.release_year === 'number' && Number.isFinite(b.release_year)
            ? `${b.release_year}`
            : null;

    const authorsList = parseContributors(b.cached_contributors);
    const editionNarrators = parseNarrators(ed.cached_contributors);
    const bookNarratorsList =
      editionNarrators.length > 0 ? editionNarrators : parseNarrators(b.cached_contributors);
    const narratorsList = bookNarratorsList.length > 0 ? bookNarratorsList : [fallbackNarrator];

    const coverUrl =
      (typeof ed.image?.url === 'string' && ed.image.url.trim()) ||
      (typeof b.image?.url === 'string' && b.image.url.trim()) ||
      null;

    results.push({
      hardcoverBookId: b.id!,
      asin,
      title,
      subtitle: typeof b.subtitle === 'string' && b.subtitle.trim() ? b.subtitle.trim() : null,
      slug: typeof b.slug === 'string' && b.slug.trim() ? b.slug.trim() : null,
      authors: authorsList,
      narrators: narratorsList,
      seriesName,
      sequence,
      coverUrl,
      publishedDate,
      durationSec,
      rating:
        typeof b.rating === 'number' && Number.isFinite(b.rating) && b.rating > 0
          ? Math.round(b.rating * 100) / 100
          : null,
      ratingCount:
        typeof b.ratings_count === 'number' &&
        Number.isFinite(b.ratings_count) &&
        b.ratings_count > 0
          ? Math.round(b.ratings_count)
          : null,
    });
  }

  return results;
}
