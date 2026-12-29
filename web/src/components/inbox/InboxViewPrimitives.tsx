import { useEffect, useRef } from 'react';
import type { InboxSelectionState } from '../../lib/inbox-helpers';
import type { InboxStagedItem } from '../../types/api';
import { InboxStagedItemCard } from './InboxStagedItemCard';
import type { InboxItemSharedProps } from './inbox-view-types';

export function InboxTriStateCheckbox({
  id,
  name,
  state,
  disabled = false,
  ariaLabel,
  onChange,
}: {
  id: string;
  name: string;
  state: InboxSelectionState;
  disabled?: boolean;
  ariaLabel: string;
  onChange: () => void;
}) {
  const ref = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (ref.current) {
      ref.current.indeterminate = state === 'some';
    }
  }, [state]);

  return (
    <input
      ref={ref}
      id={id}
      name={name}
      type="checkbox"
      checked={state === 'all'}
      disabled={disabled}
      onChange={onChange}
      onClick={(e) => e.stopPropagation()}
      aria-label={ariaLabel}
      className="h-4 w-4 shrink-0 cursor-pointer rounded border-stone-600 bg-stone-950 text-amber-500 accent-amber-500 focus:ring-amber-500 disabled:cursor-not-allowed disabled:opacity-50"
    />
  );
}

export function renderInboxStagedItemCard(
  item: InboxStagedItem,
  shared: InboxItemSharedProps,
  options?: {
    libraryManagedByGroup?: boolean;
    hideSuggestionBadge?: boolean;
  }
) {
  return (
    <InboxStagedItemCard
      key={item.id}
      item={item}
      allItems={shared.allItems}
      groupMode={shared.groupMode}
      libraries={shared.libraries}
      libraryById={shared.libraryById}
      inboxPath={shared.inboxPath}
      defaultAudibleRegion={shared.defaultAudibleRegion}
      linksRegionOverride={shared.linksRegionOverride}
      customSearchLinks={shared.customSearchLinks}
      searchLinksLayout={shared.searchLinksLayout}
      tracksExpanded={shared.expandedTracksById.has(item.id)}
      previewItemId={shared.previewItemId}
      previewPlaying={shared.previewPlaying}
      previewLoading={shared.previewLoading}
      previewTimeSec={item.id === shared.previewItemId ? shared.previewTimeSec : 0}
      previewError={shared.previewError}
      disableDelete={shared.disableDelete}
      locked={shared.locked}
      isHighlighted={shared.highlightedItemId === item.id}
      isSplitting={shared.splittingItemId === item.id}
      libraryManagedByGroup={options?.libraryManagedByGroup}
      hideSuggestionBadge={options?.hideSuggestionBadge}
      onJumpToItem={shared.onJumpToItem}
      onSplitItem={shared.onSplitItem}
      onUpdateItemAndPreview={shared.onUpdateItemAndPreview}
      onUpdateItemsAndPreview={shared.onUpdateItemsAndPreview}
      onToggleTracksExpanded={shared.onToggleTracksExpanded}
      onToggleItemPreview={shared.onToggleItemPreview}
      onSeekItemPreview={shared.onSeekItemPreview}
      onOpenAudibleSearchModal={shared.onOpenAudibleSearchModal}
      onOpenEmbeddedMetadataModal={shared.onOpenEmbeddedMetadataModal}
      onOpenDeleteModal={shared.onOpenDeleteModal}
      onOpenCoverLightbox={shared.onOpenCoverLightbox}
      onLinksRegionChange={shared.onLinksRegionChange}
      onCustomSearchLinksChange={shared.onCustomSearchLinksChange}
    />
  );
}
