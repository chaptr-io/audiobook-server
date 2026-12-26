import type { AudibleBookMatch, AudibleRegion, FetchLike } from '../../src/lib/audible';
import type { QuickMatchBookInput } from '../../src/lib/audible-match';

export interface MockHardcoverEdition {
  id: number;
  asin?: string | null;
  isbn_13?: string | null;
  isbn_10?: string | null;
  audio_seconds?: number | null;
  pages?: number | null;
  edition_format?: string | null;
  publisher?: { name: string } | null;
  image?: { url: string } | null;
}

export interface MockHardcoverBook {
  id: number;
  title: string;
  subtitle?: string | null;
  slug?: string | null;
  release_year?: number | null;
  release_date?: string | null;
  description?: string | null;
  rating?: number | null;
  ratings_count?: number | null;
  image?: { url: string } | null;
  authors: string[];
  series?: Array<{ name: string; position: number | string | null }>;
  editions?: MockHardcoverEdition[];
}

export interface MockAudibleProduct {
  asin: string;
  title: string;
  subtitle?: string | null;
  authors: string[];
  narrators?: string[];
  publisher?: string | null;
  runtimeMin?: number | null;
  series?: Array<{ title: string; sequence?: string | null }>;
  formatType?: 'unabridged' | 'abridged';
  coverUrl?: string | null;
}

export interface MockItunesBook {
  collectionId: number;
  collectionName: string;
  artistName: string;
  copyright?: string;
  releaseDate?: string;
  primaryGenreName?: string;
  artworkUrl100?: string;
  description?: string;
}

export interface MockGoogleBook {
  id: string;
  title: string;
  subtitle?: string;
  authors?: string[];
  publisher?: string;
  publishedDate?: string;
  language?: string;
  isbn13?: string;
}

export interface MockOpenLibraryBook {
  key: string;
  title: string;
  subtitle?: string;
  author_name?: string[];
  publisher?: string[];
  first_publish_year?: number;
  language?: string[];
}

export interface MultiProviderMockFixtures {
  audibleByRegion?: Partial<Record<AudibleRegion, MockAudibleProduct[]>>;
  hardcover?: MockHardcoverBook[];
  itunes?: MockItunesBook[];
  googleBooks?: MockGoogleBook[];
  openLibrary?: MockOpenLibraryBook[];
}

export interface RecordedHttpExchange {
  provider:
    | 'audible'
    | 'audnexus'
    | 'hardcover'
    | 'itunes'
    | 'google_books'
    | 'open_library'
    | 'librivox'
    | 'internet_archive';
  url: string;
  method?: string;
  bodyContains?: string;
  status: number;
  body: unknown;
}

export function makeMatchCandidate(
  overrides: Partial<AudibleBookMatch> & { title: string }
): AudibleBookMatch {
  return {
    asin: overrides.asin ?? 'B0TEST0001',
    externalId: overrides.externalId,
    sourceUrl: overrides.sourceUrl,
    region: overrides.region ?? 'us',
    title: overrides.title,
    subtitle: overrides.subtitle ?? null,
    authors: overrides.authors ?? ['Brandon Sanderson'],
    narrators: overrides.narrators ?? [],
    seriesList: overrides.seriesList ?? [],
    publisher: overrides.publisher ?? null,
    publishedYear: overrides.publishedYear ?? 2020,
    publishedDate: overrides.publishedDate ?? '2020-01-01',
    genres: overrides.genres ?? ['Fantasy'],
    tags: overrides.tags ?? [],
    language: overrides.language ?? 'English',
    isbn: overrides.isbn ?? null,
    explicit: overrides.explicit ?? false,
    abridged: overrides.abridged ?? false,
    description: overrides.description ?? null,
    coverUrl: overrides.coverUrl ?? null,
    durationSec: overrides.durationSec ?? null,
    source: overrides.source ?? 'audible',
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function detectAudibleRegionFromUrl(url: string): AudibleRegion {
  if (url.includes('api.audible.co.uk')) return 'uk';
  if (url.includes('api.audible.com.au')) return 'au';
  if (url.includes('api.audible.ca')) return 'ca';
  if (url.includes('api.audible.de')) return 'de';
  if (url.includes('api.audible.fr')) return 'fr';
  if (url.includes('api.audible.es')) return 'es';
  if (url.includes('api.audible.it')) return 'it';
  if (url.includes('api.audible.in')) return 'in';
  if (url.includes('api.audible.co.jp')) return 'jp';
  return 'us';
}

function toRawAudibleProduct(p: MockAudibleProduct) {
  return {
    asin: p.asin,
    title: p.title,
    subtitle: p.subtitle ?? undefined,
    authors: p.authors.map((name) => ({ name })),
    narrators: (p.narrators ?? []).map((name) => ({ name })),
    publisher_name: p.publisher ?? undefined,
    runtime_length_min: p.runtimeMin ?? undefined,
    format_type: p.formatType ?? 'unabridged',
    product_images: p.coverUrl ? { '500': p.coverUrl } : undefined,
    series: (p.series ?? []).map((s) => ({
      title: s.title,
      sequence: s.sequence ?? undefined,
    })),
  };
}

function toRawHardcoverBook(b: MockHardcoverBook) {
  return {
    id: b.id,
    title: b.title,
    subtitle: b.subtitle ?? null,
    slug: b.slug ?? `book-${b.id}`,
    release_year: b.release_year ?? null,
    release_date: b.release_date ?? null,
    description: b.description ?? null,
    rating: b.rating ?? null,
    ratings_count: b.ratings_count ?? null,
    image: b.image ?? null,
    contributions: b.authors.map((name) => ({
      contribution: 'Author',
      author: { name },
    })),
    book_series: (b.series ?? []).map((s) => ({
      position: s.position,
      series: { name: s.name },
    })),
    editions: (b.editions ?? []).map((ed) => ({
      id: ed.id,
      asin: ed.asin ?? null,
      isbn_13: ed.isbn_13 ?? null,
      isbn_10: ed.isbn_10 ?? null,
      audio_seconds: ed.audio_seconds ?? null,
      pages: ed.pages ?? null,
      edition_format: ed.edition_format ?? null,
      publisher: ed.publisher ?? null,
      image: ed.image ?? null,
    })),
  };
}

/**
 * Builds a deterministic offline FetchLike mocking Audible, Audnexus, Hardcover,
 * iTunes, Google Books, and Open Library for full multi-provider auto-match tests.
 */
export function createMultiProviderFetchMock(fixtures: MultiProviderMockFixtures): FetchLike {
  return async (input, init) => {
    const url = String(input);

    if (url.includes('api.audible.') && url.includes('/1.0/catalog/products')) {
      const region = detectAudibleRegionFromUrl(url);
      const products = fixtures.audibleByRegion?.[region] ?? [];
      return jsonResponse({ products: products.map(toRawAudibleProduct) });
    }

    if (url.includes('api.audnex.us/books/')) {
      return jsonResponse({}, 404);
    }

    if (url.includes('api.hardcover.app/v1/graphql')) {
      const rawBody = typeof init?.body === 'string' ? init.body : '';
      const books = fixtures.hardcover ?? [];
      if (rawBody.includes('search(')) {
        return jsonResponse({
          data: {
            search: {
              results: {
                hits: books.map((b) => ({
                  document: {
                    id: b.id,
                    title: b.title,
                    slug: b.slug ?? `book-${b.id}`,
                    author_names: b.authors,
                    release_year: b.release_year ?? null,
                    image: b.image ?? null,
                  },
                })),
              },
            },
          },
        });
      }
      return jsonResponse({
        data: {
          books: books.map(toRawHardcoverBook),
        },
      });
    }

    if (url.includes('itunes.apple.com/search')) {
      const items = fixtures.itunes ?? [];
      return jsonResponse({
        resultCount: items.length,
        results: items,
      });
    }

    if (url.includes('googleapis.com/books/v1/volumes')) {
      const items = (fixtures.googleBooks ?? []).map((b) => ({
        id: b.id,
        volumeInfo: {
          title: b.title,
          subtitle: b.subtitle,
          authors: b.authors,
          publisher: b.publisher,
          publishedDate: b.publishedDate,
          language: b.language ?? 'en',
          industryIdentifiers: b.isbn13 ? [{ type: 'ISBN_13', identifier: b.isbn13 }] : undefined,
        },
      }));
      return jsonResponse({ totalItems: items.length, items });
    }

    if (url.includes('openlibrary.org/search.json')) {
      const docs = fixtures.openLibrary ?? [];
      return jsonResponse({ numFound: docs.length, docs });
    }

    return jsonResponse({}, 404);
  };
}

/**
 * Replays recorded provider HTTP exchanges deterministically for golden corpus tests.
 */
export function createReplayFetchMock(exchanges: RecordedHttpExchange[]): FetchLike {
  return async (input, init) => {
    const url = String(input);
    const bodyText = typeof init?.body === 'string' ? init.body : '';

    // 1. Exact URL + bodyContains match
    for (const ex of exchanges) {
      if (ex.url === url && (!ex.bodyContains || bodyText.includes(ex.bodyContains))) {
        return jsonResponse(ex.body, ex.status);
      }
    }

    // 2. Provider-level fallback match (handles query parameter ordering differences)
    for (const ex of exchanges) {
      const sameProvider =
        (ex.provider === 'audible' && url.includes('api.audible.')) ||
        (ex.provider === 'audnexus' && url.includes('api.audnex.us/')) ||
        (ex.provider === 'hardcover' && url.includes('api.hardcover.app/')) ||
        (ex.provider === 'itunes' && url.includes('itunes.apple.com/')) ||
        (ex.provider === 'google_books' && url.includes('googleapis.com/books/')) ||
        (ex.provider === 'open_library' && url.includes('openlibrary.org/')) ||
        (ex.provider === 'librivox' && url.includes('librivox.org/api/feed/audiobooks')) ||
        (ex.provider === 'internet_archive' && url.includes('archive.org/advancedsearch.php'));
      if (!sameProvider) continue;
      if (ex.bodyContains && !bodyText.includes(ex.bodyContains)) continue;
      if (ex.provider === 'audible') {
        const expectedRegion = detectAudibleRegionFromUrl(ex.url);
        const actualRegion = detectAudibleRegionFromUrl(url);
        if (expectedRegion !== actualRegion) continue;
      }
      return jsonResponse(ex.body, ex.status);
    }

    // Empty provider default instead of network access
    if (url.includes('api.audible.')) return jsonResponse({ products: [] });
    if (url.includes('itunes.apple.com')) return jsonResponse({ resultCount: 0, results: [] });
    if (url.includes('googleapis.com/books')) return jsonResponse({ totalItems: 0, items: [] });
    if (url.includes('openlibrary.org')) return jsonResponse({ numFound: 0, docs: [] });
    if (url.includes('librivox.org/api/feed/audiobooks')) return jsonResponse({ books: [] });
    if (url.includes('archive.org/advancedsearch.php')) {
      return jsonResponse({ response: { numFound: 0, docs: [] } });
    }
    if (url.includes('api.hardcover.app')) {
      return bodyText.includes('search(')
        ? jsonResponse({ data: { search: { results: { hits: [] } } } })
        : jsonResponse({ data: { books: [] } });
    }
    return jsonResponse({}, 404);
  };
}

export interface AdversarialDecoy {
  label: string;
  candidate: AudibleBookMatch;
  /**
   * When true, this decoy must NEVER cross confidentMatchThreshold even if the
   * true match is completely absent from all providers.
   */
  mustNeverBeConfidentAlone: boolean;
}

/**
 * Generates a battery of realistic adversarial decoys for a canonical standard
 * (non-dramatized, non-omnibus, non-split-part) audiobook.
 */
export function generateAdversarialDecoys(book: QuickMatchBookInput): AdversarialDecoy[] {
  const author = book.authors?.[0] ?? book.author ?? 'Brandon Sanderson';
  const seriesName = book.seriesList?.[0]?.name ?? book.series ?? book.title;
  const localSeq = book.seriesList?.[0]?.sequence ?? book.seriesIndex ?? null;
  const altSeq = localSeq === '2' ? '3' : '2';
  const decoys: AdversarialDecoy[] = [];

  // 1. Unpublished same-series sequel with sparse metadata (the Nightblood / Warbreaker bug)
  decoys.push({
    label: 'unpublished sparse sequel in same series (Hardcover)',
    mustNeverBeConfidentAlone: true,
    candidate: makeMatchCandidate({
      asin: '',
      externalId: 'hc:decoy-sequel-sparse',
      source: 'hardcover',
      title: 'Unrelated Sequel Title',
      subtitle: null,
      authors: [author],
      narrators: [],
      seriesList: [{ name: seriesName, sequence: altSeq }],
      durationSec: null,
    }),
  });

  // 2. Same-series sequel whose subtitle mentions "<Series>, Book N"
  decoys.push({
    label: 'same-series sequel with series subtitle',
    mustNeverBeConfidentAlone: true,
    candidate: makeMatchCandidate({
      asin: 'B0DECOYSEQ',
      source: 'audible',
      title: 'Unrelated Sequel Title',
      subtitle: `${seriesName}, Book ${altSeq}`,
      authors: [author],
      narrators: [],
      seriesList: [{ name: seriesName, sequence: altSeq }],
      durationSec: null,
    }),
  });

  // 3. Sparse iTunes GraphicAudio split-part (1 of 2) [Dramatized Adaptation]
  decoys.push({
    label: 'sparse iTunes GraphicAudio split-part (1 of 2)',
    mustNeverBeConfidentAlone: true,
    candidate: makeMatchCandidate({
      asin: '',
      externalId: 'itunes:decoy-ga-part1',
      source: 'itunes',
      title: `${book.title}: Tenth Anniversary Edition (1 of 2) [Dramatized Adaptation]`,
      subtitle: null,
      authors: [author],
      narrators: [],
      publisher: 'GraphicAudio',
      seriesList: [],
      durationSec: null,
    }),
  });

  // 4. Sparse dramatized edition tagged only in publisher + Full Cast narrator
  decoys.push({
    label: 'dramatized edition via GraphicAudio publisher',
    mustNeverBeConfidentAlone: true,
    candidate: makeMatchCandidate({
      asin: '',
      externalId: 'itunes:decoy-ga-pub',
      source: 'itunes',
      title: book.title,
      subtitle: null,
      authors: [author],
      narrators: ['Full Cast'],
      publisher: 'GraphicAudio',
      seriesList: [],
      durationSec: null,
    }),
  });

  // 5. Split-part (2 of 2) without dramatized tag
  decoys.push({
    label: 'split-part (2 of 2) release on sparse provider',
    mustNeverBeConfidentAlone: true,
    candidate: makeMatchCandidate({
      asin: '',
      externalId: 'itunes:decoy-part2',
      source: 'itunes',
      title: `${book.title} (2 of 2)`,
      subtitle: null,
      authors: [author],
      narrators: [],
      seriesList: [],
      durationSec: null,
    }),
  });

  // 6. Omnibus / Box Set (Books 1-3)
  decoys.push({
    label: 'omnibus box set (Books 1-3)',
    mustNeverBeConfidentAlone: true,
    candidate: makeMatchCandidate({
      asin: 'B0DECOYOMN',
      source: 'audible',
      title: `${book.title}: Complete Omnibus`,
      subtitle: 'Books 1-3',
      authors: [author],
      narrators: [],
      seriesList: [{ name: seriesName, sequence: '1-3' }],
      durationSec: book.durationSec ? Math.round(book.durationSec * 2.8) : null,
    }),
  });

  // 7. Summary / Study Guide decoy on sparse provider (even when original author is credited!)
  decoys.push({
    label: 'study guide / summary companion crediting original author',
    mustNeverBeConfidentAlone: true,
    candidate: makeMatchCandidate({
      asin: '',
      externalId: 'gb:decoy-summary',
      source: 'google_books',
      title: `Summary of ${book.title}`,
      subtitle: 'A Complete Study Guide and Analysis',
      authors: [author, 'QuickRead Summaries'],
      narrators: [],
      seriesList: [],
      durationSec: null,
    }),
  });

  // 8. Audible spam multi-book bundle / "Preview Kindle Edition ... 3 Books Set ... Unabridged Insights"
  decoys.push({
    label: 'Audible spam 3-books-set / Preview Kindle Edition bundle',
    mustNeverBeConfidentAlone: true,
    candidate: makeMatchCandidate({
      asin: 'B0DECOYSPM',
      source: 'audible',
      title: `Preview Kindle Edition ${author} Collection 3 Books Set (Book A, Book B & ${book.title}): Unabridged Insights High Quality Trending Title`,
      subtitle: null,
      authors: [author],
      narrators: [],
      seriesList: [],
      durationSec: null,
    }),
  });

  // 9. Anthology / multi-story collection listing the book title only in its subtitle
  decoys.push({
    label: 'anthology / collection mentioning book title in subtitle',
    mustNeverBeConfidentAlone: true,
    candidate: makeMatchCandidate({
      asin: '',
      externalId: 'hc:decoy-anthology',
      source: 'hardcover',
      title: 'Three Fantasies: Tales from the Universe',
      subtitle: `First Story, Second Story, ${book.title}`,
      authors: [author],
      narrators: [],
      seriesList: [],
      durationSec: null,
    }),
  });

  // 10. Wrong author with identical title
  decoys.push({
    label: 'same title by completely different author',
    mustNeverBeConfidentAlone: false,
    candidate: makeMatchCandidate({
      asin: 'B0DECOYAUT',
      source: 'audible',
      title: book.title,
      subtitle: null,
      authors: ['Totally Different Author'],
      narrators: ['Unrelated Narrator'],
      seriesList: [],
      durationSec: book.durationSec ? Math.round(book.durationSec * 0.4) : 14400,
    }),
  });

  return decoys;
}
