import { AlertCircle, Loader2, PlusCircle, RefreshCw } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { ScanBookAction, ScanChangedBook } from '../../types/api';

export type ScanActionFilter = 'all' | ScanBookAction;

interface ScanChangedBooksListProps {
  items: ScanChangedBook[];
  booksAdded: number;
  booksUpdated: number;
  booksMissing: number;
  activeFilter: ScanActionFilter;
  onSelectFilter: (filter: ScanActionFilter) => void;
  isLoading: boolean;
  loadError?: string | null;
  truncated?: boolean;
  canLoadAll?: boolean;
  onLoadAll?: () => void;
  emptyWhenNoItemsText?: string;
  variant?: 'toast' | 'panel';
}

export function ScanChangedBooksList({
  items,
  booksAdded,
  booksUpdated,
  booksMissing,
  activeFilter,
  onSelectFilter,
  isLoading,
  loadError,
  truncated = false,
  canLoadAll = false,
  onLoadAll,
  emptyWhenNoItemsText = 'No books in this category.',
  variant = 'toast',
}: ScanChangedBooksListProps) {
  const totalChanges = booksAdded + booksUpdated + booksMissing;
  const activeCategoryCount =
    (booksAdded > 0 ? 1 : 0) + (booksUpdated > 0 ? 1 : 0) + (booksMissing > 0 ? 1 : 0);
  const hasMultipleCategories = activeCategoryCount > 1;
  const filteredItems =
    activeFilter === 'all' ? items : items.filter((item) => item.action === activeFilter);

  const isPanel = variant === 'panel';
  const containerClass = isPanel
    ? 'mt-3 overflow-hidden rounded-xl border border-stone-800/80 bg-stone-950'
    : 'border-t border-stone-800 bg-stone-950/75';
  const pillTextClass = isPanel ? 'text-[11px]' : 'text-[10px]';
  const scrollClass = isPanel
    ? 'max-h-80 overflow-y-auto px-3.5 pt-2.5 pb-4'
    : 'max-h-56 overflow-y-auto px-3.5 pt-2.5 pb-5';
  const iconClass = isPanel ? 'mt-0.5 h-3.5 w-3.5 shrink-0' : 'mt-0.5 h-3 w-3 shrink-0';
  const subTextClass = isPanel ? 'text-[11px]' : 'text-[10px]';

  const showLoadingState = isPanel ? isLoading : isLoading && filteredItems.length === 0;
  const showInlineErrorState = isPanel
    ? Boolean(loadError)
    : Boolean(loadError) && filteredItems.length === 0;

  return (
    <div className={containerClass}>
      {hasMultipleCategories && (
        <div className="flex flex-wrap items-center gap-1 border-b border-stone-800/80 px-3 py-2">
          <button
            type="button"
            onClick={() => onSelectFilter('all')}
            className={`rounded-md px-2 py-0.5 ${pillTextClass} font-medium transition ${
              activeFilter === 'all'
                ? 'bg-stone-800 text-stone-100'
                : 'text-stone-400 hover:bg-stone-800/60 hover:text-stone-200'
            }`}
          >
            All ({totalChanges})
          </button>
          {booksUpdated > 0 && (
            <button
              type="button"
              onClick={() => onSelectFilter('updated')}
              className={`rounded-md px-2 py-0.5 ${pillTextClass} font-medium transition ${
                activeFilter === 'updated'
                  ? 'bg-amber-500/20 text-amber-300'
                  : 'text-stone-400 hover:bg-stone-800/60 hover:text-amber-300'
              }`}
            >
              Updated ({booksUpdated})
            </button>
          )}
          {booksAdded > 0 && (
            <button
              type="button"
              onClick={() => onSelectFilter('added')}
              className={`rounded-md px-2 py-0.5 ${pillTextClass} font-medium transition ${
                activeFilter === 'added'
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : 'text-stone-400 hover:bg-stone-800/60 hover:text-emerald-300'
              }`}
            >
              Added ({booksAdded})
            </button>
          )}
          {booksMissing > 0 && (
            <button
              type="button"
              onClick={() => onSelectFilter('missing')}
              className={`rounded-md px-2 py-0.5 ${pillTextClass} font-medium transition ${
                activeFilter === 'missing'
                  ? 'bg-rose-500/20 text-rose-300'
                  : 'text-stone-400 hover:bg-stone-800/60 hover:text-rose-300'
              }`}
            >
              Missing ({booksMissing})
            </button>
          )}
        </div>
      )}

      <div className={scrollClass}>
        {showLoadingState ? (
          <div
            className={
              isPanel
                ? 'flex items-center justify-center gap-2 py-4 text-xs text-stone-400'
                : 'flex items-center justify-center gap-2 py-3 text-[11px] text-stone-400'
            }
          >
            <Loader2
              className={
                isPanel
                  ? 'h-4 w-4 animate-spin text-amber-400'
                  : 'h-3.5 w-3.5 animate-spin text-amber-400'
              }
            />
            Loading changed books…
          </div>
        ) : showInlineErrorState ? (
          <p className={isPanel ? 'py-2 text-xs text-rose-300' : 'py-1 text-[11px] text-rose-300'}>
            {loadError}
          </p>
        ) : filteredItems.length === 0 ? (
          <p
            className={isPanel ? 'py-2 text-xs text-stone-500' : 'py-1 text-[11px] text-stone-500'}
          >
            {items.length === 0 ? emptyWhenNoItemsText : 'No books in this category.'}
          </p>
        ) : (
          <ul className={`space-y-2 ${isPanel ? 'text-xs' : 'text-[11px]'}`}>
            {filteredItems.map((item, idx) => (
              <li
                key={`${item.action}-${item.bookId ?? item.title}-${idx}`}
                className="flex items-start gap-2"
              >
                {item.action === 'updated' ? (
                  <RefreshCw className={`${iconClass} text-amber-400`} />
                ) : item.action === 'added' ? (
                  <PlusCircle className={`${iconClass} text-emerald-400`} />
                ) : (
                  <AlertCircle className={`${iconClass} text-rose-400`} />
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-1.5">
                    {item.bookId ? (
                      <Link
                        to={`/books/${item.bookId}`}
                        title={item.author ? `${item.title} — ${item.author}` : item.title}
                        className="truncate font-medium text-stone-200 transition hover:text-amber-300"
                      >
                        {item.title}
                      </Link>
                    ) : (
                      <span
                        title={item.author ? `${item.title} — ${item.author}` : item.title}
                        className="truncate font-medium text-stone-300"
                      >
                        {item.title}
                      </span>
                    )}
                    {activeFilter === 'all' && hasMultipleCategories && (
                      <span
                        className={`shrink-0 text-[10px] font-medium ${
                          item.action === 'updated'
                            ? 'text-amber-400/90'
                            : item.action === 'added'
                              ? 'text-emerald-400/90'
                              : 'text-rose-400/90'
                        }`}
                      >
                        {item.action}
                      </span>
                    )}
                  </div>
                  {item.reasons.length > 0 ? (
                    <div className={`${subTextClass} leading-snug text-stone-400`}>
                      {item.reasons.join(' · ')}
                    </div>
                  ) : item.author ? (
                    <div className={`truncate ${subTextClass} text-stone-500`}>{item.author}</div>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}

        {truncated && (
          <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-stone-800/80 pt-2 text-[10px] text-stone-400">
            <span>
              Showing {items.length} of {totalChanges} books
            </span>
            {canLoadAll && onLoadAll && (
              <button
                type="button"
                disabled={isLoading}
                onClick={onLoadAll}
                className="inline-flex items-center gap-1 font-medium text-amber-400 transition hover:text-amber-300 disabled:opacity-50"
              >
                {isLoading && <Loader2 className="h-3 w-3 animate-spin" />}
                {isLoading ? 'Loading…' : `Load all (${totalChanges})`}
              </button>
            )}
          </div>
        )}
        {!isPanel && loadError && filteredItems.length > 0 && (
          <p className="mt-1.5 text-[10px] text-rose-300">{loadError}</p>
        )}
      </div>
    </div>
  );
}
