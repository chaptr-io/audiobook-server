import { Star } from 'lucide-react';
import { formatRatingCount } from '../../lib/format';
import { formatMatchSourceLabel } from '../../lib/match-sources';

export { formatRatingCount };

export interface RatingBadgeProps {
  rating: number | null | undefined;
  ratingCount?: number | null;
  ratingSource?: string | null;
  /** Compact style for cards, table cells, and match candidates. */
  compact?: boolean;
  /** Show provider source label (e.g. "Audible", "Hardcover"). */
  showSource?: boolean;
  /** Optional suffix after the score (e.g. "avg (5 books)"). */
  suffix?: string;
  /** Render the parenthesized count after `suffix` instead of immediately after the score. */
  countAfterSuffix?: boolean;
  /** Optional singular/plural unit label rendered inside the parentheses and tooltip (e.g. ['review', 'reviews']). */
  countUnit?: readonly [singular: string, plural: string];
  className?: string;
}

export function RatingBadge({
  rating,
  ratingCount,
  ratingSource,
  compact = false,
  showSource = false,
  suffix,
  countAfterSuffix = false,
  countUnit,
  className = '',
}: RatingBadgeProps) {
  if (typeof rating !== 'number' || !Number.isFinite(rating) || rating <= 0) {
    return null;
  }

  const formattedScore = rating.toFixed(1);
  const validRatingCount =
    typeof ratingCount === 'number' && Number.isFinite(ratingCount) && ratingCount > 0
      ? ratingCount
      : null;
  const formattedCount = validRatingCount !== null ? formatRatingCount(validRatingCount) : null;
  const countUnitLabel =
    validRatingCount !== null && countUnit
      ? validRatingCount === 1
        ? countUnit[0]
        : countUnit[1]
      : null;
  const countDisplay =
    formattedCount !== null
      ? countUnitLabel
        ? `(${formattedCount} ${countUnitLabel})`
        : `(${formattedCount})`
      : null;
  const sourceLabel = ratingSource ? formatMatchSourceLabel(ratingSource) : null;

  const titleParts = [`${rating.toFixed(2).replace(/0$/, '')} / 5`];
  if (validRatingCount !== null) {
    titleParts.push(`${validRatingCount.toLocaleString()} ${countUnitLabel ?? 'ratings'}`);
  }
  if (sourceLabel) {
    titleParts.push(sourceLabel);
  }

  const countNode = countDisplay ? (
    <span className={compact ? 'text-stone-400' : 'text-xs text-stone-400'}>{countDisplay}</span>
  ) : null;
  const suffixNode = suffix ? (
    <span className={compact ? 'text-stone-400' : 'text-xs text-stone-400'}>{suffix}</span>
  ) : null;

  return (
    <span
      title={titleParts.join(' · ')}
      className={`inline-flex items-center gap-1 tabular-nums ${
        compact ? 'text-[11px] text-stone-300' : 'text-sm text-stone-200'
      } ${className}`}
    >
      <Star
        className={`${compact ? 'h-3 w-3' : 'h-3.5 w-3.5'} shrink-0 fill-amber-400 text-amber-400`}
        aria-hidden="true"
      />
      <span className="font-semibold text-stone-100">{formattedScore}</span>
      {countAfterSuffix ? (
        <>
          {suffixNode}
          {countNode}
        </>
      ) : (
        <>
          {countNode}
          {suffixNode}
        </>
      )}
      {showSource && sourceLabel && <span className="text-xs text-stone-400">· {sourceLabel}</span>}
    </span>
  );
}
