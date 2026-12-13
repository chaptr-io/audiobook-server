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
}: ToolbarDisplaySectionProps) {
  return (
    <div className="space-y-1.5 px-3 py-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-stone-400">
          Layout
        </span>
        <ViewModeToggle value={viewMode} onChange={onViewModeChange} />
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
