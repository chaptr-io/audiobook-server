const BAYESIAN_RATING_EPSILON = 1e-9;

export interface RatingSortPrior {
  /** Baseline mean rating (C) to shrink low-review items toward. */
  mean: number;
  /** Confidence weight (m): number of prior "average" reviews blended in. */
  weight: number;
}

export const DEFAULT_RATING_SORT_PRIOR: RatingSortPrior = {
  mean: 4.3,
  weight: 50,
};

const MIN_RATING_PRIOR_WEIGHT = 20;
const MAX_RATING_PRIOR_WEIGHT = 100;

function getValidRating(rating: number | null | undefined): number | null {
  return typeof rating === 'number' && Number.isFinite(rating) && rating > 0 ? rating : null;
}

function getValidRatingCount(count: number | null | undefined): number {
  return typeof count === 'number' && Number.isFinite(count) && count > 0 ? count : 0;
}

/**
 * Derives a library-calibrated Bayesian prior (C, m) from rated books.
 * Matches web/src/lib/sort.ts so Smart Collections and Library rating sorts stay consistent:
 * - C (mean): unweighted mean rating across rated books (fallback 4.3 when < 3 rated books).
 * - m (weight): 25th percentile of positive review counts clamped to [20, 100]
 *   (fallback 50 when < 5 books have review counts).
 */
export function computeRatingSortPrior(
  books: ReadonlyArray<{ rating: number | null | undefined; ratingCount?: number | null }>
): RatingSortPrior {
  let ratingSum = 0;
  let ratedCount = 0;
  const counts: number[] = [];

  for (const book of books) {
    const rating = getValidRating(book.rating);
    if (rating === null) continue;
    ratingSum += rating;
    ratedCount += 1;
    const count = getValidRatingCount(book.ratingCount);
    if (count > 0) {
      counts.push(count);
    }
  }

  const mean = ratedCount >= 3 ? ratingSum / ratedCount : DEFAULT_RATING_SORT_PRIOR.mean;

  let weight = DEFAULT_RATING_SORT_PRIOR.weight;
  if (counts.length >= 5) {
    counts.sort((a, b) => a - b);
    const p25Index = Math.floor((counts.length - 1) * 0.25);
    const p25 = counts[p25Index]!;
    weight = Math.min(MAX_RATING_PRIOR_WEIGHT, Math.max(MIN_RATING_PRIOR_WEIGHT, Math.round(p25)));
  }

  return { mean, weight };
}

/**
 * Computes the IMDb-style Bayesian weighted rating:
 *   W = (v * R + m * C) / (v + m)
 * Returns null for unrated items (rating <= 0 or null).
 * Items with missing/zero ratingCount use v = 0, pulling them to the prior mean C.
 */
export function computeBayesianRating(
  rating: number | null | undefined,
  ratingCount: number | null | undefined,
  prior: RatingSortPrior = DEFAULT_RATING_SORT_PRIOR
): number | null {
  const validRating = getValidRating(rating);
  if (validRating === null) return null;
  const v = getValidRatingCount(ratingCount);
  const m = prior.weight > 0 ? prior.weight : DEFAULT_RATING_SORT_PRIOR.weight;
  return (v * validRating + m * prior.mean) / (v + m);
}

/**
 * Compares two rated items using Bayesian weighted scores.
 * Unrated items always sort last regardless of direction.
 * Ties break by ratingCount descending, then raw rating, then 0 (caller breaks by title).
 */
export function compareBayesianRatings(
  ratingA: number | null | undefined,
  countA: number | null | undefined,
  ratingB: number | null | undefined,
  countB: number | null | undefined,
  direction: 'asc' | 'desc',
  prior: RatingSortPrior = DEFAULT_RATING_SORT_PRIOR
): number {
  const scoreA = computeBayesianRating(ratingA, countA, prior);
  const scoreB = computeBayesianRating(ratingB, countB, prior);
  if (scoreA === null && scoreB === null) return 0;
  if (scoreA === null) return 1;
  if (scoreB === null) return -1;

  const mult = direction === 'asc' ? 1 : -1;
  if (Math.abs(scoreA - scoreB) > BAYESIAN_RATING_EPSILON) {
    return (scoreA - scoreB) * mult;
  }

  const safeCountA = getValidRatingCount(countA);
  const safeCountB = getValidRatingCount(countB);
  if (safeCountA !== safeCountB) return safeCountB - safeCountA;

  const validA = getValidRating(ratingA);
  const validB = getValidRating(ratingB);
  if (validA !== null && validB !== null && Math.abs(validA - validB) > BAYESIAN_RATING_EPSILON) {
    return (validA - validB) * mult;
  }

  return 0;
}
