import { Layers } from 'lucide-react';
import { CardSizeStepper } from './CardSizeStepper';
import { ViewModeToggle } from './ViewModeToggle';

interface ToolbarDisplaySectionProps {
  viewMode: 'grid' | 'list';
  onViewModeChange: (mode: 'grid' | 'list') => void;
  cardSizePx: number;
  canShrink: boolean;
  canGrow: boolean;
  onShrink: () => void;
  onGrow: () => void;
  itemLabel: string;
  groupSeries?: {
    enabled: boolean;
    onToggle: () => void;
  };
}

export function ToolbarDisplaySection({
  viewMode,
  onViewModeChange,
  cardSizePx,
  canShrink,
  canGrow,
  onShrink,
  onGrow,
  itemLabel,
  groupSeries,
}: ToolbarDisplaySectionProps) {
  return (
    <div className="space-y-1.5 px-3 py-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-stone-400">
          Layout
        </span>
        <div className="flex items-center gap-1.5">
          {groupSeries && (
            <button
              type="button"
              aria-label="Group Series"
              aria-pressed={groupSeries.enabled}
              title={
                groupSeries.enabled
                  ? 'Group Series: On (click to show individual books)'
                  : 'Group Series: Off (click to group series together)'
              }
              onClick={groupSeries.onToggle}
              className={`inline-flex items-center justify-center rounded-xl border p-2 transition ${
                groupSeries.enabled
                  ? 'border-amber-500/40 bg-amber-500/15 text-amber-400'
                  : 'border-stone-800 bg-stone-900 text-stone-400 hover:border-stone-700 hover:text-stone-200'
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
            </button>
          )}
          <ViewModeToggle value={viewMode} onChange={onViewModeChange} />
        </div>
      </div>
      {viewMode === 'grid' && (
        <div className="hidden items-center justify-between gap-2 sm:flex">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-stone-400">
            Card Size
          </span>
          <CardSizeStepper
            value={cardSizePx}
            canShrink={canShrink}
            canGrow={canGrow}
            onShrink={onShrink}
            onGrow={onGrow}
            itemLabel={itemLabel}
          />
        </div>
      )}
    </div>
  );
}
