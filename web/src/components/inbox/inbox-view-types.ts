import type { InboxGroupMode } from '../../lib/inbox-helpers';
import type {
  AudibleRegion,
  CustomSearchLink,
  InboxStagedItem,
  LibrarySummary,
  SearchLinkLayoutItem,
} from '../../types/api';

export interface InboxItemSharedProps {
  allItems: InboxStagedItem[];
  getLinkedSeriesIds?: (itemId: string, groupMode: InboxGroupMode) => string[];
  groupMode: InboxGroupMode;
  libraries: LibrarySummary[];
  libraryById: Map<string, LibrarySummary>;
  inboxPath: string | null | undefined;
  defaultAudibleRegion: AudibleRegion | undefined;
  linksRegionOverride: AudibleRegion | null;
  customSearchLinks: CustomSearchLink[];
  searchLinksLayout?: SearchLinkLayoutItem[] | null;
  expandedTracksById: Set<string>;
  previewItemId: string | null;
  previewPlaying: boolean;
  previewLoading: boolean;
  previewTimeSec: number;
  previewError: { itemId: string; message: string } | null;
  disableDelete: boolean;
  locked: boolean;
  highlightedItemId: string | null;
  splittingItemId?: string | null;
  onJumpToItem: (itemId: string) => void;
  onSplitItem?: (item: InboxStagedItem) => void;
  onUpdateItemAndPreview: (
    itemId: string,
    updater: (item: InboxStagedItem) => InboxStagedItem,
    debounceMs?: number
  ) => void;
  onUpdateItemsAndPreview: (
    updater: (prevItems: InboxStagedItem[]) => InboxStagedItem[],
    debounceMs?: number
  ) => void;
  onToggleTracksExpanded: (id: string) => void;
  onToggleItemPreview: (item: InboxStagedItem) => void;
  onSeekItemPreview: (item: InboxStagedItem, deltaSec: number) => void;
  onOpenAudibleSearchModal: (item: InboxStagedItem) => void;
  onOpenEmbeddedMetadataModal: (item: InboxStagedItem) => void;
  onOpenEbookPreview?: (item: InboxStagedItem) => void;
  onOpenDeleteModal: (item: InboxStagedItem) => void;
  onOpenCoverLightbox: (cover: { src: string; title: string; subtitle?: string | null }) => void;
  onLinksRegionChange: (nextRegion: AudibleRegion) => void;
  onCustomSearchLinksChange: (links: CustomSearchLink[]) => void;
}
