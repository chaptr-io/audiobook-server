import { AlertCircle, Loader2, PlusCircle, RefreshCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { formatHistoryChangeDisplay, getHistoryFieldLabel } from '../../lib/book-history-format';
import { useScrollVirtualizer } from '../../lib/useWindowVirtualizer';
import type { BatchJobItemDetail, ScanBookAction, ScanChangedBook } from '../../types/api';
import { ExpandableTaskItemRow } from './toasts/ExpandableTaskItemRow';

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
  onNavigate?: () => void;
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
  onNavigate,
  emptyWhenNoItemsText = 'No books in this category.',
  variant = 'toast',
}: ScanChangedBooksListProps) {
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(() => new Set());
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const toggleItem = (key: string) => {
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };
  const totalChanges = booksAdded + booksUpdated + booksMissing;
  const activeCategoryCount =
    (booksAdded > 0 ? 1 : 0) + (booksUpdated > 0 ? 1 : 0) + (booksMissing > 0 ? 1 : 0);
  const hasMultipleCategories = activeCategoryCount > 1;
  const keyedItems = items.map((item, origIdx) => ({
    item,
    rowKey: `${item.action}-${item.bookId ?? item.title}-${origIdx}`,
  }));
  const filteredItems =
    activeFilter === 'all'
      ? keyedItems
      : keyedItems.filter(({ item }) => item.action === activeFilter);

  const isPanel = variant === 'panel';
  const containerClass = isPanel
    ? 'mt-3 overflow-hidden rounded-xl border border-stone-800/80 bg-stone-950'
    : 'border-t border-stone-800 bg-stone-950/75';
  const pillTextClass = isPanel ? 'text-[11px]' : 'text-[10px]';
  const scrollClass = isPanel
    ? 'thin-scrollbar max-h-80 overflow-y-auto px-3.5 pt-2.5 pb-4'
    : 'thin-scrollbar max-h-56 overflow-y-auto px-3.5 pt-2.5 pb-5';

  const { virtualItems, totalSize, measureElement } = useScrollVirtualizer({
    count: filteredItems.length,
    estimateSize: (index) => {
      const entry = filteredItems[index];
      if (!entry) return isPanel ? 56 : 44;
      if (expandedKeys.has(entry.rowKey)) return 140;
      return isPanel ? 56 : 44;
    },
    scrollElementRef: scrollContainerRef,
    overscan: 6,
    gap: isPanel ? 8 : 4,
    getItemKey: (index) => filteredItems[index]?.rowKey ?? index,
    fallbackViewportHeight: isPanel ? 320 : 224,
  });

  useEffect(() => {
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }
  }, [activeFilter]);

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
                  ? 'theme-accent-2-pill'
                  : 'text-stone-400 hover:bg-stone-800/60 hover:text-stone-200'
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

      <div ref={scrollContainerRef} className={scrollClass}>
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
          <ul className={`relative ${isPanel ? 'text-xs' : ''}`} style={{ height: totalSize }}>
            {virtualItems.map((virtualRow) => {
              const entry = filteredItems[virtualRow.index];
              if (!entry) return null;
              const { item, rowKey } = entry;
              const badgeClass =
                item.action === 'updated'
                  ? 'bg-amber-500/15 text-amber-400'
                  : item.action === 'added'
                    ? 'theme-accent-2-pill'
                    : 'bg-rose-500/15 text-rose-400';
              const actionLabel =
                item.action === 'added'
                  ? 'Added'
                  : item.action === 'updated'
                    ? 'Updated'
                    : 'Missing';
              const details: BatchJobItemDetail[] = [
                {
                  label: 'Action',
                  value: actionLabel,
                  tone:
                    item.action === 'added'
                      ? 'positive'
                      : item.action === 'updated'
                        ? 'warning'
                        : 'danger',
                },
                ...(item.author ? [{ label: 'Author', value: item.author }] : []),
                ...(item.reasons.length > 0
                  ? [{ label: 'Reasons', value: item.reasons.join(' · '), fullWidth: true }]
                  : []),
              ];
              const previewText =
                item.reasons.length > 0 ? item.reasons.join(' · ') : (item.author ?? undefined);

              return (
                <ExpandableTaskItemRow
                  key={virtualRow.key}
                  rowMeasureRef={measureElement}
                  dataIndex={virtualRow.index}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    right: 0,
                    transform: `translateY(${virtualRow.start}px)`,
                  }}
                  icon={
                    item.action === 'updated' ? (
                      <RefreshCw className={isPanel ? 'h-3.5 w-3.5' : 'h-3 w-3'} />
                    ) : item.action === 'added' ? (
                      <PlusCircle className={isPanel ? 'h-3.5 w-3.5' : 'h-3 w-3'} />
                    ) : (
                      <AlertCircle className={isPanel ? 'h-3.5 w-3.5' : 'h-3 w-3'} />
                    )
                  }
                  iconClassName={badgeClass}
                  title={item.title}
                  entityLabel="Book"
                  statusLabel={
                    activeFilter === 'all' && hasMultipleCategories ? actionLabel : undefined
                  }
                  statusBadgeClassName={badgeClass}
                  previewText={previewText}
                  message={null}
                  details={details}
                  href={item.bookId ? `/books/${encodeURIComponent(item.bookId)}` : null}
                  linkLabel="View Book"
                  onNavigate={onNavigate}
                  directNavigate
                  isExpanded={expandedKeys.has(rowKey)}
                  onToggle={() => toggleItem(rowKey)}
                  compact={!isPanel}
                >
                  {item.changes && item.changes.length > 0 && (
                    <div className="space-y-1 border-t border-stone-800/60 pt-1.5">
                      <div className="text-[10px] font-medium uppercase tracking-wide text-stone-500">
                        Field changes
                      </div>
                      <ul className="space-y-1">
                        {item.changes.map((change, cIdx) => {
                          const formatted = formatHistoryChangeDisplay(change);
                          return (
                            <li
                              key={`${change.field}-${cIdx}`}
                              className="break-words text-[11px] leading-snug text-stone-300"
                            >
                              <span className="font-medium text-stone-400">
                                {getHistoryFieldLabel(change.field)}:
                              </span>{' '}
                              {formatted.kind === 'detail' ? (
                                <span className="text-stone-200">{formatted.value}</span>
                              ) : (
                                <>
                                  <span className="text-stone-500 line-through">
                                    {formatted.before}
                                  </span>{' '}
                                  → <span className="text-stone-200">{formatted.after}</span>
                                </>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  )}
                </ExpandableTaskItemRow>
              );
            })}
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
