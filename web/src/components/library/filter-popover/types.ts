import type { ReactNode } from 'react';
import type { LibraryFileMetadataFilter } from '../../../lib/file-metadata-status';
import type {
  LibraryFormatFilter,
  LibraryIssueFilter,
  LibraryMyRatingFilter,
  LibraryRatingFilter,
  LibraryTypeFilter,
} from '../../../lib/library-filters';
import type { LibraryMatchFilter } from '../../../lib/match-sources';
import type { LibraryOrganizationFilter } from '../../../lib/organization-status';
import type { SortDirection } from '../../../lib/sort';
import type { BrowseDisplayConfig } from '../../ui/BrowseViewMenu';
import type { SortDropdownOption } from '../../ui/SortDropdown';
import type { FilterSearchOption } from '../libraryFilterSearch';

export interface FilterOptionCount {
  value: string;
  label: string;
  count: number;
}

export interface LibraryViewDisplayConfig extends BrowseDisplayConfig {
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

export interface LibraryViewSortConfig {
  options: Array<SortDropdownOption<string>>;
  value: string;
  direction: SortDirection;
  onChange: (value: string, direction: SortDirection) => void;
}

export interface LibraryFilterPopoverProps {
  display?: LibraryViewDisplayConfig;
  sort?: LibraryViewSortConfig;
  authors: FilterOptionCount[];
  genres: FilterOptionCount[];
  tags: FilterOptionCount[];
  narrators: FilterOptionCount[];
  matchOptions: Array<{ value: Exclude<LibraryMatchFilter, ''>; label: string; count: number }>;
  organizationOptions: Array<{
    value: Exclude<LibraryOrganizationFilter, ''>;
    label: string;
    count: number;
  }>;
  fileMetadataOptions: Array<{
    value: Exclude<LibraryFileMetadataFilter, ''>;
    label: string;
    count: number;
  }>;
  codecOptions?: FilterOptionCount[];
  issues: Array<{ value: Exclude<LibraryIssueFilter, ''>; label: string; count: number }>;
  selectedAuthor: string;
  selectedGenre: string;
  selectedTag: string;
  selectedNarrator: string;
  selectedMatch: LibraryMatchFilter;
  selectedOrganization: LibraryOrganizationFilter;
  selectedFileMetadata: LibraryFileMetadataFilter;
  selectedCodecs?: string[];
  selectedIssue: LibraryIssueFilter;
  isAdmin: boolean;
  isCheckingFileMetadata?: boolean;
  onSelectAuthor: (value: string | null) => void;
  onSelectGenre: (value: string | null) => void;
  onSelectTag: (value: string | null) => void;
  onSelectNarrator: (value: string | null) => void;
  onSelectMatch: (value: LibraryMatchFilter | null) => void;
  onSelectOrganization: (value: LibraryOrganizationFilter | null) => void;
  onSelectFileMetadata: (value: LibraryFileMetadataFilter | null) => void;
  onToggleCodec?: (value: string) => void;
  onClearCodecs?: () => void;
  onSelectIssue: (value: LibraryIssueFilter | null) => void;
  onCheckFileMetadata?: (onlyUnchecked: boolean) => void;
  statusOptions?: FilterOptionCount[];
  selectedStatus?: string;
  onSelectStatus?: (value: string) => void;
  typeOptions?: Array<{ value: Exclude<LibraryTypeFilter, 'all'>; label: string; count: number }>;
  selectedType?: LibraryTypeFilter;
  onSelectType?: (value: LibraryTypeFilter) => void;
  formatOptions?: Array<{
    value: Exclude<LibraryFormatFilter, 'all'>;
    label: string;
    count: number;
  }>;
  selectedFormat?: LibraryFormatFilter;
  onSelectFormat?: (value: LibraryFormatFilter) => void;
  ratingOptions?: Array<{ value: Exclude<LibraryRatingFilter, ''>; label: string; count: number }>;
  selectedRating?: LibraryRatingFilter;
  onSelectRating?: (value: LibraryRatingFilter | null) => void;
  myRatingOptions?: Array<{
    value: Exclude<LibraryMyRatingFilter, ''>;
    label: string;
    count: number;
  }>;
  selectedMyRating?: LibraryMyRatingFilter;
  onSelectMyRating?: (value: LibraryMyRatingFilter | null) => void;
  onClearAll: () => void;
}

export type FilterCategory =
  | 'type'
  | 'format'
  | 'status'
  | 'rating'
  | 'myRating'
  | 'author'
  | 'genre'
  | 'tag'
  | 'narrator'
  | 'match'
  | 'organization'
  | 'fileMetadata'
  | 'codec'
  | 'issue';

export type PopoverSubView = FilterCategory | 'sort' | 'filters';

export interface ActiveFilterChip {
  category: FilterCategory;
  label: string;
  onClear: () => void;
}

export interface CategoryDescriptor {
  key: FilterCategory;
  label: string;
  pluralLabel: string;
  prefix?: string;
  searchableSubmenu?: boolean;
  multiSelect?: boolean;
  emptySearchText?: string;
  emptyMultiSelectText?: string;
  activeValue: string | null;
  activeChips: Array<{ label: string; onClear: () => void }>;
  onClearCategory: () => void;
  count: number;
  options: FilterSearchOption[];
  showInCategories: boolean;
  /** Raw selected value for single-select FilterOptionList rendering */
  selectedSingleValue?: string | null;
  /** Single-select callback for FilterOptionList rendering */
  onSelectSingle?: (value: string, isSelected: boolean) => void;
  renderFooter?: (close: () => void) => ReactNode;
}
