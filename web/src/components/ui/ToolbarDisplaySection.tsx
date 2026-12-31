import { Switch } from '@base-ui/react/switch';
import { BookDashed, Layers, LibraryBig, Loader2 } from 'lucide-react';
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
  showMissing?: {
    enabled: boolean;
    onToggle: () => void;
  };
  allLibraries?: {
    enabled: boolean;
    loading?: boolean;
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
  showMissing,
  allLibraries,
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
      {showMissing && (
        <Switch.Root
          checked={showMissing.enabled}
          onCheckedChange={() => showMissing.onToggle()}
          aria-label="Show Missing"
          title={
            showMissing.enabled
              ? 'Showing missing books and 0-book tracked series (click to hide)'
              : 'Hiding missing books and 0-book tracked series (click to show)'
          }
          render={<button type="button" />}
          nativeButton
          className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg py-1 text-left text-xs text-stone-300 transition hover:text-stone-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70"
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <BookDashed
              className={`h-3.5 w-3.5 shrink-0 ${showMissing.enabled ? 'text-amber-400' : 'text-stone-500'}`}
            />
            <span className="truncate text-[11px] font-semibold uppercase tracking-wider text-stone-400">
              Show Missing
            </span>
          </span>
          <span
            className={`relative inline-flex h-4.5 w-8 shrink-0 items-center rounded-full border transition-colors ${
              showMissing.enabled
                ? 'border-amber-400/60 bg-amber-500'
                : 'border-stone-700 bg-stone-800'
            }`}
          >
            <Switch.Thumb
              className={`inline-block h-3 w-3 transform rounded-full transition-transform ${
                showMissing.enabled ? 'translate-x-4 bg-stone-950' : 'translate-x-0.5 bg-stone-400'
              }`}
            />
          </span>
        </Switch.Root>
      )}
      {allLibraries && (
        <Switch.Root
          checked={allLibraries.enabled}
          onCheckedChange={() => allLibraries.onToggle()}
          aria-label="All Libraries"
          title={
            allLibraries.enabled
              ? 'Showing books from all libraries (click to show current library only)'
              : 'Showing current library only (click to show books from all libraries)'
          }
          render={<button type="button" />}
          nativeButton
          className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg py-1 text-left text-xs text-stone-300 transition hover:text-stone-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70"
        >
          <span className="flex min-w-0 items-center gap-1.5">
            {allLibraries.loading ? (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-amber-400" />
            ) : (
              <LibraryBig
                className={`h-3.5 w-3.5 shrink-0 ${allLibraries.enabled ? 'text-amber-400' : 'text-stone-500'}`}
              />
            )}
            <span className="truncate text-[11px] font-semibold uppercase tracking-wider text-stone-400">
              All Libraries
            </span>
          </span>
          <span
            className={`relative inline-flex h-4.5 w-8 shrink-0 items-center rounded-full border transition-colors ${
              allLibraries.enabled
                ? 'border-amber-400/60 bg-amber-500'
                : 'border-stone-700 bg-stone-800'
            }`}
          >
            <Switch.Thumb
              className={`inline-block h-3 w-3 transform rounded-full transition-transform ${
                allLibraries.enabled ? 'translate-x-4 bg-stone-950' : 'translate-x-0.5 bg-stone-400'
              }`}
            />
          </span>
        </Switch.Root>
      )}
    </div>
  );
}
