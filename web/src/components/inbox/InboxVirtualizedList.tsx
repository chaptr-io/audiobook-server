import type { ReactNode, RefObject } from 'react';
import type { InboxGroupMode } from '../../lib/inbox-helpers';
import type { useVariableWindowVirtualizer } from '../../lib/useWindowVirtualizer';
import type { InboxStagedItem, LibrarySummary } from '../../types/api';
import { InboxFolderGroup } from './InboxFolderGroup';
import { InboxNarratorGroup } from './InboxNarratorGroup';
import { InboxSeriesGroup } from './InboxSeriesGroup';
import { renderInboxStagedItemCard } from './InboxViewPrimitives';
import type { InboxItemSharedProps } from './inbox-view-types';
import type { FlattenedInboxRow, InboxGroupMeta } from './useInboxListView';

interface InboxVirtualizedListProps {
  inboxListRef: RefObject<HTMLDivElement | null>;
  inboxVirtual: ReturnType<typeof useVariableWindowVirtualizer>;
  virtualRows: FlattenedInboxRow[];
  groupMetaByKey: Map<string, InboxGroupMeta>;
  groupMode: InboxGroupMode;
  libraries: LibrarySummary[];
  libraryById: Map<string, LibrarySummary>;
  isInboxLocked: boolean;
  sharedItemProps: InboxItemSharedProps;
  onUpdateItemsAndPreview: (
    updater: (prevItems: InboxStagedItem[]) => InboxStagedItem[],
    debounceMs?: number
  ) => void;
}

export function InboxVirtualizedList({
  inboxListRef,
  inboxVirtual,
  virtualRows,
  groupMetaByKey,
  groupMode,
  libraries,
  libraryById,
  isInboxLocked,
  sharedItemProps,
  onUpdateItemsAndPreview,
}: InboxVirtualizedListProps) {
  return (
    <div ref={inboxListRef} className="relative" style={{ height: inboxVirtual.totalSize }}>
      {inboxVirtual.virtualItems.map((virtualRow) => {
        const row = virtualRows[virtualRow.index];
        if (!row) return null;

        let content: ReactNode;
        if (row.kind === 'standalone') {
          content = (
            <div className="pb-4">{renderInboxStagedItemCard(row.item, sharedItemProps)}</div>
          );
        } else if (row.kind === 'group-header') {
          const group = row.group;
          const meta = groupMetaByKey.get(row.groupKey);
          if (group.kind === 'folder') {
            content = (
              <InboxFolderGroup
                folderPath={group.folderPath}
                items={group.items}
                groupItemsAll={meta?.groupItemsAll}
                headerOnly
                libraries={libraries}
                libraryById={libraryById}
                locked={isInboxLocked}
                onUpdateItemsAndPreview={onUpdateItemsAndPreview}
              />
            );
          } else if (group.kind === 'narrator') {
            content = (
              <InboxNarratorGroup
                narratorName={group.narratorName}
                items={group.items}
                groupItemsAll={meta?.groupItemsAll}
                headerOnly
                libraries={libraries}
                libraryById={libraryById}
                locked={isInboxLocked}
                onUpdateItemsAndPreview={onUpdateItemsAndPreview}
              />
            );
          } else {
            const matchPrimaryNarrator = groupMode === 'series_narrator';
            content = (
              <InboxSeriesGroup
                seriesName={group.seriesName}
                matchPrimaryNarrator={matchPrimaryNarrator}
                items={group.items}
                groupItemsAll={meta?.groupItemsAll}
                headerOnly
                libraries={libraries}
                libraryById={libraryById}
                locked={isInboxLocked}
                onUpdateItemsAndPreview={onUpdateItemsAndPreview}
              />
            );
          }
        } else {
          const meta = groupMetaByKey.get(row.groupKey);
          content = (
            <div className={row.isLastInGroup ? 'pb-4' : undefined}>
              <div
                className={`border-x border-stone-800/80 bg-stone-950/35 px-2.5 pt-3 sm:px-3.5${
                  row.isLastInGroup ? ' rounded-b-2xl border-b pb-2.5 sm:pb-3.5' : ''
                }`}
              >
                {renderInboxStagedItemCard(row.item, sharedItemProps, meta?.cardGroupOptions)}
              </div>
            </div>
          );
        }

        return (
          <div
            key={virtualRow.key}
            ref={inboxVirtual.measureElement}
            data-index={virtualRow.index}
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: '100%',
              transform: `translateY(${virtualRow.start - inboxVirtual.scrollMargin}px)`,
            }}
          >
            {content}
          </div>
        );
      })}
    </div>
  );
}
