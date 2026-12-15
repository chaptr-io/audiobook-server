import { Star } from 'lucide-react';
import { formatMatchSourceLabel } from '../../lib/match-sources';

export function formatRatingCount(count: number): string {
  if (count >= 1_000_000) {
    return `${(count / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  }
  if (count >= 1_000) {
    return `${(count / 1_000).toFixed(1).replace(/\.0$/, '')}k`;
  }
  return count.toLocaleString();
}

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
  className?: string;
}

export function RatingBadge({
  rating,
  ratingCount,
  ratingSource,
  compact = false,
  showSource = false,
  suffix,
  className = '',
}: RatingBadgeProps) {
  if (typeof rating !== 'number' || !Number.isFinite(rating) || rating <= 0) {
    return null;
  }

  const formattedScore = rating.toFixed(1);
  const formattedCount =
    typeof ratingCount === 'number' && Number.isFinite(ratingCount) && ratingCount > 0
      ? formatRatingCount(ratingCount)
      : null;
  const sourceLabel = ratingSource ? formatMatchSourceLabel(ratingSource) : null;

  const titleParts = [`${rating.toFixed(2).replace(/0$/, '')} / 5`];
  if (typeof ratingCount === 'number' && ratingCount > 0) {
    titleParts.push(`${ratingCount.toLocaleString()} ratings`);
  }
  if (sourceLabel) {
    titleParts.push(sourceLabel);
  }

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
      {formattedCount && (
        <span className={compact ? 'text-stone-400' : 'text-xs text-stone-400'}>
          ({formattedCount})
        </span>
      )}
      {suffix && (
        <span className={compact ? 'text-stone-400' : 'text-xs text-stone-400'}>{suffix}</span>
      )}
      {showSource && sourceLabel && <span className="text-xs text-stone-400">· {sourceLabel}</span>}
    </span>
  );
}
