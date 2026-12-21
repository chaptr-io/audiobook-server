import { Star, X } from 'lucide-react';
import { type KeyboardEvent, type MouseEvent, useState } from 'react';

interface StarRatingInputProps {
  value: number | null;
  onChange: (value: number | null) => void;
  disabled?: boolean;
  size?: 'sm' | 'md' | 'lg';
  showValueLabel?: boolean;
  ariaLabel?: string;
}

const SIZE_CLASSES = {
  sm: 'h-4 w-4',
  md: 'h-5 w-5',
  lg: 'h-6 w-6',
} as const;

export function StarRatingInput({
  value,
  onChange,
  disabled = false,
  size = 'md',
  showValueLabel = true,
  ariaLabel = 'My rating',
}: StarRatingInputProps) {
  const [hoverValue, setHoverValue] = useState<number | null>(null);
  const displayValue = hoverValue ?? value ?? 0;

  const computeHalfStarFromEvent = (
    starIndex: number,
    e: MouseEvent<HTMLButtonElement>
  ): number => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const isLeftHalf = rect.width > 0 && x < rect.width / 2;
    return isLeftHalf ? starIndex - 0.5 : starIndex;
  };

  const handleStarClick = (starIndex: number, e: MouseEvent<HTMLButtonElement>) => {
    if (disabled) return;
    const next = computeHalfStarFromEvent(starIndex, e);
    onChange(value === next ? null : next);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = Math.min(5, Math.round(((value ?? 0) + 0.5) * 2) / 2);
      onChange(next);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault();
      const current = value ?? 0;
      const next = current <= 0.5 ? null : Math.round((current - 0.5) * 2) / 2;
      onChange(next);
    } else if (e.key === 'Backspace' || e.key === 'Delete' || e.key === '0') {
      e.preventDefault();
      onChange(null);
    }
  };

  const iconClass = SIZE_CLASSES[size];

  return (
    <div className="inline-flex items-center gap-2">
      <div
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={ariaLabel}
        aria-valuemin={0}
        aria-valuemax={5}
        aria-valuenow={value ?? 0}
        aria-valuetext={value != null ? `${value} out of 5 stars` : 'Not rated'}
        onKeyDown={handleKeyDown}
        onMouseLeave={() => setHoverValue(null)}
        className="inline-flex items-center gap-0.5 rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
      >
        {[1, 2, 3, 4, 5].map((starIndex) => {
          const fillRatio = Math.max(0, Math.min(1, displayValue - (starIndex - 1)));
          return (
            <button
              key={starIndex}
              type="button"
              disabled={disabled}
              tabIndex={-1}
              onClick={(e) => handleStarClick(starIndex, e)}
              onMouseMove={(e) => {
                if (!disabled) setHoverValue(computeHalfStarFromEvent(starIndex, e));
              }}
              aria-label={`Rate ${starIndex} stars`}
              className="relative p-0.5 text-muted-foreground/35 transition-transform hover:scale-110 disabled:pointer-events-none disabled:opacity-50"
            >
              <span className={`relative block ${iconClass}`}>
                <Star className={iconClass} />
                {fillRatio > 0 && (
                  <span
                    className="pointer-events-none absolute inset-0 overflow-hidden text-amber-400"
                    style={{ width: `${fillRatio * 100}%` }}
                  >
                    <Star className={`${iconClass} fill-current`} />
                  </span>
                )}
              </span>
            </button>
          );
        })}
      </div>

      {showValueLabel && (
        <span className="min-w-[3.25rem] text-xs font-medium text-muted-foreground tabular-nums">
          {hoverValue != null
            ? `${hoverValue.toFixed(1)} / 5`
            : value != null
              ? `${value.toFixed(1)} / 5`
              : 'Not rated'}
        </span>
      )}

      {value != null && !disabled && (
        <button
          type="button"
          onClick={() => onChange(null)}
          title="Clear rating"
          aria-label="Clear rating"
          className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}
