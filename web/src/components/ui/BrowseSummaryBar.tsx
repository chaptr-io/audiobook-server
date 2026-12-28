import { ArrowDown, ArrowUp } from 'lucide-react';
import type { ReactNode } from 'react';
import type { SortDirection } from '../../lib/sort';
import type { SortDropdownOption } from './SortDropdown';

export interface BrowseSummarySortInfo<TSort extends string> {
  options: Array<SortDropdownOption<TSort>>;
  value: TSort;
  direction: SortDirection;
  onToggleDirection: () => void;
}

interface BrowseSummaryBarProps<TSort extends string> {
  summary: ReactNode;
  actions?: ReactNode;
  sort?: BrowseSummarySortInfo<TSort>;
}

/**
 * Top-of-body summary row for browse pages whose sort control lives inside the unified View menu.
 * Shows the item count/duration summary alongside the active sort label and direction,
 * with a one-tap toggle to reverse ascending/descending order.
 */
export function BrowseSummaryBar<TSort extends string>({
  summary,
  actions,
  sort,
}: BrowseSummaryBarProps<TSort>) {
  const activeSortLabel = sort
    ? (sort.options.find((opt) => opt.value === sort.value)?.label ?? sort.value)
    : null;
  const directionWord = sort?.direction === 'asc' ? 'ascending' : 'descending';

  const sortButton =
    sort && activeSortLabel ? (
      <button
        type="button"
        onClick={sort.onToggleDirection}
        aria-label={`Sorted by ${activeSortLabel} (${directionWord}). Click to reverse sort order.`}
        title={`Sorted by ${activeSortLabel} (${directionWord}) — click to reverse`}
        className="ml-auto inline-flex min-h-6 shrink-0 items-center gap-1 rounded-md py-1 text-xs font-medium text-stone-400 transition hover:text-stone-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/50"
      >
        <span>{activeSortLabel}</span>
        {sort.direction === 'asc' ? (
          <ArrowUp className="h-3.5 w-3.5 shrink-0 text-amber-400" aria-hidden="true" />
        ) : (
          <ArrowDown className="h-3.5 w-3.5 shrink-0 text-amber-400" aria-hidden="true" />
        )}
      </button>
    ) : null;

  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 text-xs font-medium text-stone-400">
      <p className="min-w-0">{summary}</p>
      {actions ? (
        <div className="ml-auto flex flex-wrap items-center gap-x-3 gap-y-1.5">
          {actions}
          {sortButton}
        </div>
      ) : (
        sortButton
      )}
    </div>
  );
}
