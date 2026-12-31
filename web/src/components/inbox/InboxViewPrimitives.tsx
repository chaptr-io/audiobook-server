import { Fragment, useEffect, useRef } from 'react';
import {
  type InboxSelectionState,
  type summarizeSeriesLibraryState,
} from '../../lib/inbox-helpers';
import type { InboxStagedItem, LibrarySummary } from '../../types/api';
import { LibrarySuggestionBadge } from '../ui/LibrarySuggestionBadge';
import { Select } from '../ui/Select';
import { InboxStagedItemCard } from './InboxStagedItemCard';
import type { InboxItemSharedProps } from './inbox-view-types';

export interface InboxGroupDetailRow {
  label: string;
  value: string;
}

export function InboxGroupDetails({
  countLabel,
  metadataRows,
  libraries,
  librarySummary,
  targetFolders,
  librarySelectId,
  folderSelectId,
  libraryAriaLabel,
  folderAriaLabel,
  locked = false,
  onLibraryChange,
  onFolderChange,
}: {
  countLabel: string;
  metadataRows: InboxGroupDetailRow[];
  libraries: LibrarySummary[];
  librarySummary: ReturnType<typeof summarizeSeriesLibraryState>;
  targetFolders: LibrarySummary['folders'];
  librarySelectId: string;
  folderSelectId: string;
  libraryAriaLabel: string;
  folderAriaLabel: string;
  locked?: boolean;
  onLibraryChange: (nextLibId: string) => void;
  onFolderChange: (nextFolderId: string) => void;
}) {
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-2.5 gap-y-1.5 border-t border-stone-800/60 pt-2 text-xs">
      <dt className="shrink-0 text-[11px] font-medium text-stone-400">Books:</dt>
      <dd className="min-w-0">
        <span className="inline-flex rounded-full bg-stone-800/90 px-2 py-0.5 text-[11px] font-medium text-stone-300">
          {countLabel}
        </span>
      </dd>

      {metadataRows.map((row) => (
        <Fragment key={row.label}>
          <dt className="shrink-0 text-[11px] font-medium text-stone-400">{row.label}:</dt>
          <dd className="min-w-0 truncate text-stone-300" title={row.value}>
            {row.value}
          </dd>
        </Fragment>
      ))}

      {libraries.length > 0 && (
        <>
          <dt className="shrink-0 text-[11px] font-medium text-stone-400">Library:</dt>
          <dd className="flex min-w-0 flex-wrap items-center gap-1.5">
            <label htmlFor={librarySelectId} className="sr-only">
              {libraryAriaLabel}
            </label>
            <Select
              id={librarySelectId}
              ariaLabel={libraryAriaLabel}
              value={librarySummary.sharedLibraryId ?? ''}
              placeholder="Mixed libraries"
              disabled={locked}
              onChange={onLibraryChange}
              size="sm"
              triggerClassName="font-medium"
              menuHeader={
                librarySummary.sharedSuggestion ? (
                  <LibrarySuggestionBadge
                    matchType={librarySummary.sharedSuggestion.matchType}
                    reason={librarySummary.sharedSuggestion.reason}
                  />
                ) : undefined
              }
              options={libraries.map((lib) => ({ value: lib.id, label: lib.name }))}
            />

            {!librarySummary.isMixedLibrary && targetFolders.length > 1 && (
              <Select
                id={folderSelectId}
                ariaLabel={folderAriaLabel}
                value={librarySummary.sharedFolderId ?? ''}
                placeholder="Mixed folders"
                disabled={locked}
                onChange={onFolderChange}
                size="xs"
                className="max-w-full"
                triggerClassName="rounded-lg font-mono text-stone-300"
                options={targetFolders.map((f) => ({ value: f.id, label: f.fullPath }))}
              />
            )}
          </dd>
        </>
      )}
    </dl>
  );
}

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
      allItems={shared.getLinkedSeriesIds ? undefined : shared.allItems}
      getLinkedSeriesIds={shared.getLinkedSeriesIds}
      groupMode={shared.groupMode}
      libraries={shared.libraries}
      libraryById={shared.libraryById}
      inboxPath={shared.inboxPath}
      defaultAudibleRegion={shared.defaultAudibleRegion}
      linksRegionOverride={shared.linksRegionOverride}
      customSearchLinks={shared.customSearchLinks}
      searchLinksLayout={shared.searchLinksLayout}
      tracksExpanded={shared.expandedTracksById.has(item.id)}
      previewItemId={item.id === shared.previewItemId ? shared.previewItemId : null}
      previewPlaying={item.id === shared.previewItemId && shared.previewPlaying}
      previewLoading={item.id === shared.previewItemId && shared.previewLoading}
      previewTimeSec={item.id === shared.previewItemId ? shared.previewTimeSec : 0}
      previewError={shared.previewError?.itemId === item.id ? shared.previewError : null}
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
      onOpenEbookPreview={shared.onOpenEbookPreview}
      onOpenDeleteModal={shared.onOpenDeleteModal}
      onOpenCoverLightbox={shared.onOpenCoverLightbox}
      onLinksRegionChange={shared.onLinksRegionChange}
      onCustomSearchLinksChange={shared.onCustomSearchLinksChange}
    />
  );
}
