import { LayoutGrid, List } from 'lucide-react';
import { runViewTransition } from '../../lib/view-transitions';

export type ViewMode = 'grid' | 'list';

export interface ViewModeToggleProps {
  value: ViewMode;
  onChange: (mode: ViewMode) => void;
}

export function ViewModeToggle({ value, onChange }: ViewModeToggleProps) {
  const selectMode = (nextMode: ViewMode) => {
    if (nextMode === value) return;
    runViewTransition(() => onChange(nextMode));
  };

  return (
    <div
      role="group"
      aria-label="View mode"
      className="inline-flex items-center rounded-xl border border-stone-800 bg-stone-900 p-0.5"
    >
      <button
        type="button"
        onClick={() => selectMode('grid')}
        aria-label="Grid view"
        aria-pressed={value === 'grid'}
        title="Grid view"
        className={`rounded-lg p-1.5 transition ${
          value === 'grid' ? 'bg-stone-800 text-amber-400' : 'text-stone-400 hover:text-stone-200'
        }`}
      >
        <LayoutGrid className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        onClick={() => selectMode('list')}
        aria-label="List view"
        aria-pressed={value === 'list'}
        title="Table / List view"
        className={`rounded-lg p-1.5 transition ${
          value === 'list' ? 'bg-stone-800 text-amber-400' : 'text-stone-400 hover:text-stone-200'
        }`}
      >
        <List className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
