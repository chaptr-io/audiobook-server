import { describe, expect, it } from 'bun:test';
import {
  isValidLibraryMyRatingFilter,
  matchesBookMyRatingFilter,
} from '../src/lib/library-filters';
import { compareBooks, isValidLibrarySort } from '../src/lib/sort';
import type { BookSummary } from '../src/types/api';

function makeBook(overrides: Partial<BookSummary>): BookSummary {
  return {
    id: 'b1',
    libraryId: 'lib1',
    title: 'Book',
    subtitle: null,
    author: 'Author',
    narrator: null,
    series: null,
    seriesIndex: null,
    authors: [],
    narrators: [],
    seriesList: [],
    publisher: null,
    description: null,
    publishedYear: null,
    publishedDate: null,
    genres: [],
    tags: [],
    language: null,
    asin: null,
    isbn: null,
    explicit: false,
    abridged: false,
    durationSec: 3600,
    sizeBytes: 1000,
    chapterCount: 1,
    audioCodec: 'aac',
    isSingleFile: true,
    isOrganized: true,
    organizedAt: null,
    fileMetadataSynced: true,
    fileMetadataDiffCount: 0,
    hasCover: true,
    coverUrl: null,
    loudness: null,
    rating: null,
    ratingCount: null,
    ratingSource: null,
    isMatched: true,
    matchedSource: null,
    matchedMethod: null,
    matchedAt: null,
    missingAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    progress: null,
    ...overrides,
  };
}

describe('personal rating sort & filter', () => {
  it('validates my_rating sort and myRating filter values', () => {
    expect(isValidLibrarySort('my_rating')).toBe(true);
    expect(isValidLibraryMyRatingFilter('rated')).toBe(true);
    expect(isValidLibraryMyRatingFilter('has_review')).toBe(true);
    expect(isValidLibraryMyRatingFilter('4_plus')).toBe(true);
    expect(isValidLibraryMyRatingFilter('invalid')).toBe(false);
  });

  it('filters books by personal rating and review presence', () => {
    const fiveStar = { userRating: 5, userReview: 'Loved it!' };
    const threeHalf = { userRating: 3.5, userReview: null };
    const reviewOnly = { userRating: null, userReview: 'Interesting premise' };
    const unrated = { userRating: null, userReview: null };

    expect(matchesBookMyRatingFilter(fiveStar, 'rated')).toBe(true);
    expect(matchesBookMyRatingFilter(unrated, 'rated')).toBe(false);
    expect(matchesBookMyRatingFilter(unrated, 'unrated')).toBe(true);
    expect(matchesBookMyRatingFilter(reviewOnly, 'has_review')).toBe(true);
    expect(matchesBookMyRatingFilter(threeHalf, 'has_review')).toBe(false);
    expect(matchesBookMyRatingFilter(fiveStar, '5')).toBe(true);
    expect(matchesBookMyRatingFilter(threeHalf, '4_plus')).toBe(false);
    expect(matchesBookMyRatingFilter(threeHalf, '3_plus')).toBe(true);
  });

  it('sorts by my_rating descending and ascending with unrated books last', () => {
    const a = makeBook({ id: 'a', title: 'Alpha', userRating: 3.5 });
    const b = makeBook({ id: 'b', title: 'Beta', userRating: 5 });
    const c = makeBook({ id: 'c', title: 'Gamma', userRating: null });

    const desc = [c, a, b].sort((x, y) => compareBooks(x, y, 'my_rating', 'desc'));
    expect(desc.map((x) => x.id)).toEqual(['b', 'a', 'c']);

    const asc = [c, b, a].sort((x, y) => compareBooks(x, y, 'my_rating', 'asc'));
    expect(asc.map((x) => x.id)).toEqual(['a', 'b', 'c']);
  });
});
