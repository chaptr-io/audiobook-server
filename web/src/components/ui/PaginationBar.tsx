import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';

export interface PaginationBarProps {
  currentPage: number;
  totalPages: number;
  totalItems: number;
  pageSize: number;
  itemLabel?: string;
  onPageChange: (page: number) => void;
  disabled?: boolean;
  className?: string;
}

export function PaginationBar({
  currentPage,
  totalPages,
  totalItems,
  pageSize,
  itemLabel = 'items',
  onPageChange,
  disabled = false,
  className = '',
}: PaginationBarProps) {
  if (totalPages <= 1 || totalItems <= 0) return null;

  const clampedPage = Math.max(1, Math.min(currentPage, totalPages));
  const start = (clampedPage - 1) * pageSize + 1;
  const end = Math.min(clampedPage * pageSize, totalItems);
  const isFirst = clampedPage <= 1;
  const isLast = clampedPage >= totalPages;

  const baseButtonClass =
    'items-center gap-1 rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1.5 text-xs font-medium text-stone-200 transition hover:border-stone-600 hover:bg-stone-800 disabled:cursor-not-allowed disabled:opacity-40';

  return (
    <nav
      aria-label="Pagination"
      className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border border-stone-800/80 bg-stone-900/50 px-3 py-2.5 ${className}`.trim()}
    >
      <span className="text-xs text-stone-400">
        Showing {start}–{end} of {totalItems} {itemLabel}
      </span>

      <div className="flex items-center gap-1.5">
        <button
          type="button"
          aria-label="First page"
          disabled={isFirst || disabled}
          onClick={() => onPageChange(1)}
          className={`hidden sm:inline-flex ${baseButtonClass}`}
        >
          <ChevronsLeft className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          aria-label="Previous page"
          disabled={isFirst || disabled}
          onClick={() => onPageChange(clampedPage - 1)}
          className={`inline-flex ${baseButtonClass}`}
        >
          <ChevronLeft className="h-3.5 w-3.5" />
          <span>Prev</span>
        </button>

        <span className="whitespace-nowrap px-2 text-xs font-medium text-stone-300 tabular-nums">
          Page {clampedPage} of {totalPages}
        </span>

        <button
          type="button"
          aria-label="Next page"
          disabled={isLast || disabled}
          onClick={() => onPageChange(clampedPage + 1)}
          className={`inline-flex ${baseButtonClass}`}
        >
          <span>Next</span>
          <ChevronRight className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          aria-label="Last page"
          disabled={isLast || disabled}
          onClick={() => onPageChange(totalPages)}
          className={`hidden sm:inline-flex ${baseButtonClass}`}
        >
          <ChevronsRight className="h-3.5 w-3.5" />
        </button>
      </div>
    </nav>
  );
}
