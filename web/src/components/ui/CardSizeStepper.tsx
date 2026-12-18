import { Minus, Plus } from 'lucide-react';
import { runViewTransition } from '../../lib/view-transitions';

export interface CardSizeStepperProps {
  value: number;
  canShrink: boolean;
  canGrow: boolean;
  onShrink: () => void;
  onGrow: () => void;
  /** Singular noun used in aria-labels (e.g. "book", "series", "author", "narrator"). */
  itemLabel?: string;
  className?: string;
}

export function CardSizeStepper({
  value,
  canShrink,
  canGrow,
  onShrink,
  onGrow,
  itemLabel = 'book',
  className = '',
}: CardSizeStepperProps) {
  return (
    <div
      title="Adjust card size"
      className={`hidden h-9 items-center rounded-xl border border-stone-800 bg-stone-900 p-0.5 sm:inline-flex ${className}`.trim()}
    >
      <button
        type="button"
        disabled={!canShrink}
        onClick={() => runViewTransition(onShrink)}
        aria-label={`Smaller ${itemLabel} cards`}
        className="inline-flex h-full items-center justify-center rounded-lg px-2 text-stone-400 transition hover:bg-stone-800 hover:text-stone-100 disabled:opacity-35"
      >
        <Minus className="h-3.5 w-3.5" />
      </button>
      <span className="min-w-[36px] text-center font-mono text-[11px] text-stone-400">{value}</span>
      <button
        type="button"
        disabled={!canGrow}
        onClick={() => runViewTransition(onGrow)}
        aria-label={`Larger ${itemLabel} cards`}
        className="inline-flex h-full items-center justify-center rounded-lg px-2 text-stone-400 transition hover:bg-stone-800 hover:text-stone-100 disabled:opacity-35"
      >
        <Plus className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
