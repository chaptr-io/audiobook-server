import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';
import type { ReactNode } from 'react';

export interface PaginationBarProps {
  currentPage: number;
  totalPages: number;
  totalItems: number;
  pageSize: number;
  rangeStart?: number;
  rangeEnd?: number;
  itemLabel?: string;
  onPageChange: (page: number) => void;
  pageSizeControl?: ReactNode;
  disabled?: boolean;
  className?: string;
}

export function PaginationBar({
  currentPage,
  totalPages,
  totalItems,
  pageSize,
  rangeStart,
  rangeEnd,
  itemLabel = 'items',
  onPageChange,
  pageSizeControl,
  disabled = false,
  className = '',
}: PaginationBarProps) {
  if (totalItems <= 0 || (totalPages <= 1 && !pageSizeControl)) return null;

  const clampedPage = Math.max(1, Math.min(currentPage, totalPages));
  const start = rangeStart ?? (clampedPage - 1) * pageSize + 1;
  const end = rangeEnd ?? Math.min(clampedPage * pageSize, totalItems);
  const isFirst = clampedPage <= 1;
  const isLast = clampedPage >= totalPages;

  const baseButtonClass =
    'items-center justify-center gap-1 rounded-lg border border-stone-700 bg-stone-900 px-2 py-1.5 text-xs font-medium text-stone-200 transition hover:border-stone-600 hover:bg-stone-800 disabled:cursor-not-allowed disabled:opacity-40 sm:px-2.5';

  return (
    <nav
      aria-label="Pagination"
      className={`flex items-center justify-between gap-2 rounded-xl border border-stone-800/80 bg-stone-900/50 px-2.5 py-1.5 sm:px-3 sm:py-2 ${className}`.trim()}
    >
      <div className="flex min-w-0 items-center gap-2">
        {totalPages > 1 ? (
          <>
            <span className="whitespace-nowrap text-xs text-stone-400 tabular-nums sm:hidden">
              {start}–{end} of {totalItems}
            </span>
            <span className="hidden whitespace-nowrap text-xs text-stone-400 tabular-nums sm:inline">
              Showing {start}–{end} of {totalItems} {itemLabel}
            </span>
          </>
        ) : (
          <span className="whitespace-nowrap text-xs text-stone-400 tabular-nums">
            {totalItems} {itemLabel}
          </span>
        )}
        {pageSizeControl}
      </div>

      {totalPages > 1 && (
        <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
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
            <span className="hidden sm:inline">Prev</span>
          </button>

          <span className="whitespace-nowrap px-1 text-xs font-medium text-stone-300 tabular-nums sm:px-2">
            <span className="sm:hidden">
              {clampedPage}/{totalPages}
            </span>
            <span className="hidden sm:inline">
              Page {clampedPage} of {totalPages}
            </span>
          </span>

          <button
            type="button"
            aria-label="Next page"
            disabled={isLast || disabled}
            onClick={() => onPageChange(clampedPage + 1)}
            className={`inline-flex ${baseButtonClass}`}
          >
            <span className="hidden sm:inline">Next</span>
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
      )}
    </nav>
  );
}
