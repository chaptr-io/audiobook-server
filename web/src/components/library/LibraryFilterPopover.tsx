import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Filter,
  Loader2,
  RefreshCw,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  isValidLibraryFileMetadataFilter,
  LIBRARY_FILE_METADATA_LABELS,
  type LibraryFileMetadataFilter,
} from '../../lib/file-metadata-status';
import {
  isValidLibraryIssueFilter,
  isValidLibraryRatingFilter,
  isValidLibraryTypeFilter,
  LIBRARY_ISSUE_LABELS,
  LIBRARY_RATING_LABELS,
  LIBRARY_TYPE_LABELS,
  type LibraryIssueFilter,
  type LibraryRatingFilter,
  type LibraryTypeFilter,
} from '../../lib/library-filters';
import {
  isValidLibraryMatchFilter,
  LIBRARY_MATCH_LABELS,
  type LibraryMatchFilter,
} from '../../lib/match-sources';
import {
  isValidLibraryOrganizationFilter,
  LIBRARY_ORGANIZATION_LABELS,
  type LibraryOrganizationFilter,
} from '../../lib/organization-status';
import { formatAudioCodecLabel } from '../../lib/series-metadata';
import type { SortDirection } from '../../lib/sort';
import { useLockWindowScrollOnKeyboard } from '../../lib/useLockWindowScrollOnKeyboard';
import { usePopoverPosition } from '../../lib/usePopoverPosition';
import type { BrowseDisplayConfig } from '../ui/BrowseViewMenu';
import { ClearableInput } from '../ui/ClearableInput';
import type { SortDropdownOption } from '../ui/SortDropdown';
import { ToolbarDisplaySection } from '../ui/ToolbarDisplaySection';
import { type FilterSearchCategoryInput, searchFilterCategories } from './libraryFilterSearch';

export {
  isValidLibraryFileMetadataFilter,
  isValidLibraryIssueFilter,
  isValidLibraryMatchFilter,
  isValidLibraryOrganizationFilter,
  isValidLibraryRatingFilter,
  isValidLibraryTypeFilter,
  LIBRARY_FILE_METADATA_LABELS,
  LIBRARY_ISSUE_LABELS,
  LIBRARY_MATCH_LABELS,
  LIBRARY_ORGANIZATION_LABELS,
  LIBRARY_RATING_LABELS,
  LIBRARY_TYPE_LABELS,
  type LibraryFileMetadataFilter,
  type LibraryIssueFilter,
  type LibraryMatchFilter,
  type LibraryOrganizationFilter,
  type LibraryRatingFilter,
  type LibraryTypeFilter,
};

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
}

export interface LibraryViewSortConfig {
  options: Array<SortDropdownOption<string>>;
  value: string;
  direction: SortDirection;
  onChange: (value: string, direction: SortDirection) => void;
}

interface LibraryFilterPopoverProps {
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
  ratingOptions?: Array<{ value: Exclude<LibraryRatingFilter, ''>; label: string; count: number }>;
  selectedRating?: LibraryRatingFilter;
  onSelectRating?: (value: LibraryRatingFilter | null) => void;
  onClearAll: () => void;
}

type FilterCategory =
  | 'type'
  | 'status'
  | 'rating'
  | 'author'
  | 'genre'
  | 'tag'
  | 'narrator'
  | 'match'
  | 'organization'
  | 'fileMetadata'
  | 'codec'
  | 'issue';

type PopoverSubView = FilterCategory | 'sort' | 'filters';

interface CategoryMeta {
  key: FilterCategory;
  label: string;
  pluralLabel: string;
  activeValue: string | null;
  count: number;
}

export function LibraryFilterPopover({
  display,
  sort,
  authors,
  genres,
  tags,
  narrators,
  matchOptions,
  organizationOptions,
  fileMetadataOptions,
  codecOptions = [],
  issues,
  selectedAuthor,
  selectedGenre,
  selectedTag,
  selectedNarrator,
  selectedMatch,
  selectedOrganization,
  selectedFileMetadata,
  selectedCodecs = [],
  selectedIssue,
  isAdmin,
  isCheckingFileMetadata = false,
  onSelectAuthor,
  onSelectGenre,
  onSelectTag,
  onSelectNarrator,
  onSelectMatch,
  onSelectOrganization,
  onSelectFileMetadata,
  onToggleCodec,
  onClearCodecs,
  onSelectIssue,
  onCheckFileMetadata,
  statusOptions,
  selectedStatus,
  onSelectStatus,
  typeOptions,
  selectedType = 'all',
  onSelectType,
  ratingOptions,
  selectedRating = '',
  onSelectRating,
  onClearAll,
}: LibraryFilterPopoverProps) {
  const [open, setOpen] = useState(false);
  const [activeCategory, setActiveCategory] = useState<PopoverSubView | null>(null);
  const [query, setQuery] = useState('');
  const [filterQuery, setFilterQuery] = useState('');
  const hasViewControls = Boolean(display || sort);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const filterSearchInputRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);

  const categories = useMemo<CategoryMeta[]>(() => {
    const list: CategoryMeta[] = [];
    if (typeOptions && typeOptions.length > 0 && onSelectType) {
      list.push({
        key: 'type',
        label: 'Type',
        pluralLabel: 'types',
        activeValue: selectedType !== 'all' ? LIBRARY_TYPE_LABELS[selectedType] : null,
        count: typeOptions.filter((t) => t.count > 0).length,
      });
    }
    if (statusOptions && statusOptions.length > 0 && onSelectStatus) {
      const activeStatusOpt =
        selectedStatus && selectedStatus !== 'all'
          ? statusOptions.find((o) => o.value === selectedStatus)
          : null;
      list.push({
        key: 'status',
        label: 'Status',
        pluralLabel: 'statuses',
        activeValue:
          activeStatusOpt?.label ??
          (selectedStatus && selectedStatus !== 'all' ? selectedStatus : null),
        count: statusOptions.length,
      });
    }
    if (ratingOptions && ratingOptions.length > 0 && onSelectRating) {
      list.push({
        key: 'rating',
        label: 'Rating',
        pluralLabel: 'ratings',
        activeValue: selectedRating ? LIBRARY_RATING_LABELS[selectedRating] : null,
        count: ratingOptions.filter((r) => r.count > 0).length,
      });
    }
    if (authors.length > 0 || selectedAuthor) {
      list.push({
        key: 'author',
        label: 'Author',
        pluralLabel: 'authors',
        activeValue: selectedAuthor || null,
        count: authors.length,
      });
    }
    if (narrators.length > 0 || selectedNarrator) {
      list.push({
        key: 'narrator',
        label: 'Narrator',
        pluralLabel: 'narrators',
        activeValue: selectedNarrator || null,
        count: narrators.length,
      });
    }
    if (genres.length > 0 || selectedGenre) {
      list.push({
        key: 'genre',
        label: 'Genre',
        pluralLabel: 'genres',
        activeValue: selectedGenre || null,
        count: genres.length,
      });
    }
    if (tags.length > 0 || selectedTag) {
      list.push({
        key: 'tag',
        label: 'Tag',
        pluralLabel: 'tags',
        activeValue: selectedTag ? `#${selectedTag}` : null,
        count: tags.length,
      });
    }
    if (isAdmin) {
      const matchOptionCount = matchOptions.filter((m) => m.count > 0).length;
      list.push({
        key: 'match',
        label: 'Match Status',
        pluralLabel: 'statuses',
        activeValue: selectedMatch ? LIBRARY_MATCH_LABELS[selectedMatch] : null,
        count: matchOptionCount,
      });

      const orgOptionCount = organizationOptions.filter((o) => o.count > 0).length;
      list.push({
        key: 'organization',
        label: 'Organization',
        pluralLabel: 'statuses',
        activeValue: selectedOrganization
          ? LIBRARY_ORGANIZATION_LABELS[selectedOrganization]
          : null,
        count: orgOptionCount,
      });

      const fileMetaOptionCount = fileMetadataOptions.filter((f) => f.count > 0).length;
      list.push({
        key: 'fileMetadata',
        label: 'File Metadata',
        pluralLabel: 'statuses',
        activeValue: selectedFileMetadata
          ? LIBRARY_FILE_METADATA_LABELS[selectedFileMetadata]
          : null,
        count: fileMetaOptionCount,
      });

      if (onToggleCodec && (codecOptions.length > 0 || selectedCodecs.length > 0)) {
        const codecLabels = selectedCodecs.map((c) => formatAudioCodecLabel(c));
        const codecActiveValue =
          codecLabels.length === 0
            ? null
            : codecLabels.length <= 2
              ? codecLabels.join(', ')
              : `${codecLabels.length} selected`;
        list.push({
          key: 'codec',
          label: 'Audio Encoding',
          pluralLabel: 'codecs',
          activeValue: codecActiveValue,
          count: codecOptions.filter((c) => c.count > 0).length,
        });
      }

      const issueCount = issues.filter((i) => i.count > 0).length;
      list.push({
        key: 'issue',
        label: 'Metadata',
        pluralLabel: 'issues',
        activeValue: selectedIssue ? LIBRARY_ISSUE_LABELS[selectedIssue] : null,
        count: issueCount,
      });
    }
    return list;
  }, [
    authors.length,
    codecOptions,
    fileMetadataOptions,
    genres.length,
    isAdmin,
    issues,
    matchOptions,
    narrators.length,
    onToggleCodec,
    organizationOptions,
    selectedAuthor,
    selectedCodecs,
    selectedFileMetadata,
    selectedGenre,
    selectedIssue,
    selectedMatch,
    selectedStatus,
    selectedType,
    selectedRating,
    statusOptions,
    typeOptions,
    ratingOptions,
    onSelectStatus,
    onSelectType,
    onSelectRating,
    selectedNarrator,
    selectedOrganization,
    selectedTag,
    tags.length,
  ]);

  const activeFilters = useMemo(() => {
    const items: Array<{ category: FilterCategory; label: string; onClear: () => void }> = [];
    if (selectedType && selectedType !== 'all' && onSelectType) {
      items.push({
        category: 'type',
        label: LIBRARY_TYPE_LABELS[selectedType],
        onClear: () => onSelectType('all'),
      });
    }
    if (selectedStatus && selectedStatus !== 'all' && onSelectStatus) {
      const statusOpt = statusOptions?.find((o) => o.value === selectedStatus);
      items.push({
        category: 'status',
        label: statusOpt?.label ?? selectedStatus,
        onClear: () => onSelectStatus('all'),
      });
    }
    if (selectedRating && onSelectRating) {
      items.push({
        category: 'rating',
        label: `Rating: ${LIBRARY_RATING_LABELS[selectedRating]}`,
        onClear: () => onSelectRating(null),
      });
    }
    if (selectedAuthor) {
      items.push({
        category: 'author',
        label: `Author: ${selectedAuthor}`,
        onClear: () => onSelectAuthor(null),
      });
    }
    if (selectedGenre) {
      items.push({
        category: 'genre',
        label: `Genre: ${selectedGenre}`,
        onClear: () => onSelectGenre(null),
      });
    }
    if (selectedTag) {
      items.push({
        category: 'tag',
        label: `Tag: #${selectedTag}`,
        onClear: () => onSelectTag(null),
      });
    }
    if (selectedNarrator) {
      items.push({
        category: 'narrator',
        label: `Narrator: ${selectedNarrator}`,
        onClear: () => onSelectNarrator(null),
      });
    }
    if (selectedMatch) {
      items.push({
        category: 'match',
        label: LIBRARY_MATCH_LABELS[selectedMatch],
        onClear: () => onSelectMatch(null),
      });
    }
    if (selectedOrganization) {
      items.push({
        category: 'organization',
        label: LIBRARY_ORGANIZATION_LABELS[selectedOrganization],
        onClear: () => onSelectOrganization(null),
      });
    }
    if (selectedFileMetadata) {
      items.push({
        category: 'fileMetadata',
        label: `File: ${LIBRARY_FILE_METADATA_LABELS[selectedFileMetadata]}`,
        onClear: () => onSelectFileMetadata(null),
      });
    }
    if (isAdmin && onToggleCodec && selectedCodecs.length > 0) {
      for (const codec of selectedCodecs) {
        items.push({
          category: 'codec',
          label: `Encoding: ${formatAudioCodecLabel(codec)}`,
          onClear: () => onToggleCodec(codec),
        });
      }
    }
    if (selectedIssue) {
      items.push({
        category: 'issue',
        label: LIBRARY_ISSUE_LABELS[selectedIssue],
        onClear: () => onSelectIssue(null),
      });
    }
    return items;
  }, [
    isAdmin,
    onSelectAuthor,
    onSelectFileMetadata,
    onSelectGenre,
    onSelectIssue,
    onSelectMatch,
    onSelectNarrator,
    onSelectOrganization,
    onSelectRating,
    onSelectStatus,
    onSelectTag,
    onSelectType,
    onToggleCodec,
    selectedAuthor,
    selectedCodecs,
    selectedFileMetadata,
    selectedGenre,
    selectedIssue,
    selectedMatch,
    selectedNarrator,
    selectedOrganization,
    selectedRating,
    selectedStatus,
    selectedTag,
    selectedType,
    statusOptions,
  ]);

  const activeCount = activeFilters.length;
  const singleActiveFilter = activeCount === 1 ? activeFilters[0]! : null;
  const popoverStyle = usePopoverPosition({
    open,
    anchorRef: containerRef,
    panelRef,
    align: 'right',
    side: 'bottom',
    offset: 6,
    recomputeKey: `${activeCategory ?? 'root'}:${activeCount}:${query.length}:${filterQuery.length}`,
  });

  const isFilterMenuOpen =
    open &&
    (activeCategory === 'filters' ||
      (!hasViewControls && activeCategory === null && categories.length > 0));

  const isSearchableCategory =
    activeCategory === 'author' ||
    activeCategory === 'genre' ||
    activeCategory === 'tag' ||
    activeCategory === 'narrator';

  // Prevent mobile browser / Android WebView IME auto-scroll from shifting the page body
  // behind the popover whenever a filter search input opens the virtual keyboard.
  useLockWindowScrollOnKeyboard(open && (isSearchableCategory || isFilterMenuOpen), panelRef);

  // Close on outside pointer down or Escape
  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (e: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (isFilterMenuOpen && filterQuery.length > 0) {
          setFilterQuery('');
          return;
        }
        if (activeCategory !== null) {
          if (hasViewControls && activeCategory !== 'sort' && activeCategory !== 'filters') {
            setActiveCategory('filters');
          } else {
            setActiveCategory(null);
            setFilterQuery('');
          }
          setQuery('');
        } else {
          setOpen(false);
        }
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [activeCategory, filterQuery, hasViewControls, isFilterMenuOpen, open]);

  // Auto-focus search input on pointer-fine (desktop) devices when opening a searchable view.
  // Skip on coarse-pointer (touch/mobile) devices so tapping a category doesn't immediately pop up
  // the soft keyboard and obscure the filter list.
  useEffect(() => {
    if (!open || (!isSearchableCategory && !isFilterMenuOpen)) return;
    const isCoarsePointer =
      typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
    if (isCoarsePointer) return;
    const targetRef = isSearchableCategory ? searchInputRef : filterSearchInputRef;
    const id = window.setTimeout(() => {
      targetRef.current?.focus({ preventScroll: true });
    }, 0);
    return () => window.clearTimeout(id);
  }, [isFilterMenuOpen, isSearchableCategory, open]);

  const searchableCategories = useMemo<FilterSearchCategoryInput<FilterCategory>[]>(() => {
    if (!open) return [];
    const list: FilterSearchCategoryInput<FilterCategory>[] = [];
    if (typeOptions && typeOptions.length > 0 && onSelectType) {
      list.push({
        key: 'type',
        label: 'Type',
        pluralLabel: 'types',
        options: typeOptions.map((item) => {
          const isSelected = selectedType === item.value;
          return {
            value: item.value,
            label: item.label,
            count: item.count,
            isSelected,
            onSelect: () => onSelectType(isSelected ? 'all' : item.value),
          };
        }),
      });
    }
    if (statusOptions && statusOptions.length > 0 && onSelectStatus) {
      list.push({
        key: 'status',
        label: 'Status',
        pluralLabel: 'statuses',
        options: statusOptions.map((item) => {
          const isSelected = selectedStatus === item.value;
          return {
            value: item.value,
            label: item.label,
            count: item.count,
            isSelected,
            onSelect: () => onSelectStatus(isSelected ? 'all' : item.value),
          };
        }),
      });
    }
    if (ratingOptions && ratingOptions.length > 0 && onSelectRating) {
      list.push({
        key: 'rating',
        label: 'Rating',
        pluralLabel: 'ratings',
        options: ratingOptions.map((item) => {
          const isSelected = selectedRating === item.value;
          return {
            value: item.value,
            label: item.label,
            count: item.count,
            isSelected,
            onSelect: () => onSelectRating(isSelected ? null : item.value),
          };
        }),
      });
    }
    if (authors.length > 0) {
      list.push({
        key: 'author',
        label: 'Author',
        pluralLabel: 'authors',
        searchableSubmenu: true,
        options: authors.map((item) => {
          const isSelected = selectedAuthor.toLowerCase() === item.value.toLowerCase();
          return {
            value: item.value,
            label: item.label,
            count: item.count,
            isSelected,
            onSelect: () => onSelectAuthor(isSelected ? null : item.value),
          };
        }),
      });
    }
    if (narrators.length > 0) {
      list.push({
        key: 'narrator',
        label: 'Narrator',
        pluralLabel: 'narrators',
        searchableSubmenu: true,
        options: narrators.map((item) => {
          const isSelected = selectedNarrator.toLowerCase() === item.value.toLowerCase();
          return {
            value: item.value,
            label: item.label,
            count: item.count,
            isSelected,
            onSelect: () => onSelectNarrator(isSelected ? null : item.value),
          };
        }),
      });
    }
    if (genres.length > 0) {
      list.push({
        key: 'genre',
        label: 'Genre',
        pluralLabel: 'genres',
        searchableSubmenu: true,
        options: genres.map((item) => {
          const isSelected = selectedGenre.toLowerCase() === item.value.toLowerCase();
          return {
            value: item.value,
            label: item.label,
            count: item.count,
            isSelected,
            onSelect: () => onSelectGenre(isSelected ? null : item.value),
          };
        }),
      });
    }
    if (tags.length > 0) {
      list.push({
        key: 'tag',
        label: 'Tag',
        pluralLabel: 'tags',
        prefix: '#',
        searchableSubmenu: true,
        options: tags.map((item) => {
          const isSelected = selectedTag.toLowerCase() === item.value.toLowerCase();
          return {
            value: item.value,
            label: item.label,
            count: item.count,
            isSelected,
            onSelect: () => onSelectTag(isSelected ? null : item.value),
          };
        }),
      });
    }
    if (isAdmin) {
      if (matchOptions.length > 0) {
        list.push({
          key: 'match',
          label: 'Match Status',
          pluralLabel: 'statuses',
          options: matchOptions.map((item) => {
            const isSelected = selectedMatch === item.value;
            return {
              value: item.value,
              label: item.label,
              count: item.count,
              isSelected,
              onSelect: () => onSelectMatch(isSelected ? null : item.value),
            };
          }),
        });
      }
      if (organizationOptions.length > 0) {
        list.push({
          key: 'organization',
          label: 'Organization',
          pluralLabel: 'statuses',
          options: organizationOptions.map((item) => {
            const isSelected = selectedOrganization === item.value;
            return {
              value: item.value,
              label: item.label,
              count: item.count,
              isSelected,
              onSelect: () => onSelectOrganization(isSelected ? null : item.value),
            };
          }),
        });
      }
      if (fileMetadataOptions.length > 0) {
        list.push({
          key: 'fileMetadata',
          label: 'File Metadata',
          pluralLabel: 'statuses',
          options: fileMetadataOptions.map((item) => {
            const isSelected = selectedFileMetadata === item.value;
            return {
              value: item.value,
              label: item.label,
              count: item.count,
              isSelected,
              onSelect: () => onSelectFileMetadata(isSelected ? null : item.value),
            };
          }),
        });
      }
      if (onToggleCodec && codecOptions.length > 0) {
        list.push({
          key: 'codec',
          label: 'Audio Encoding',
          pluralLabel: 'codecs',
          multiSelect: true,
          options: codecOptions.map((item) => {
            const isSelected = selectedCodecs.includes(item.value);
            return {
              value: item.value,
              label: item.label,
              count: item.count,
              isSelected,
              onSelect: () => onToggleCodec(item.value),
            };
          }),
        });
      }
      if (issues.length > 0) {
        list.push({
          key: 'issue',
          label: 'Metadata',
          pluralLabel: 'issues',
          options: issues.map((item) => {
            const isSelected = selectedIssue === item.value;
            return {
              value: item.value,
              label: item.label,
              count: item.count,
              isSelected,
              onSelect: () => onSelectIssue(isSelected ? null : item.value),
            };
          }),
        });
      }
    }
    return list;
  }, [
    authors,
    codecOptions,
    fileMetadataOptions,
    genres,
    isAdmin,
    issues,
    matchOptions,
    narrators,
    onSelectAuthor,
    onSelectFileMetadata,
    onSelectGenre,
    onSelectIssue,
    onSelectMatch,
    onSelectNarrator,
    onSelectOrganization,
    onSelectRating,
    onSelectStatus,
    onSelectTag,
    onSelectType,
    onToggleCodec,
    open,
    organizationOptions,
    ratingOptions,
    selectedAuthor,
    selectedCodecs,
    selectedFileMetadata,
    selectedGenre,
    selectedIssue,
    selectedMatch,
    selectedNarrator,
    selectedOrganization,
    selectedRating,
    selectedStatus,
    selectedTag,
    selectedType,
    statusOptions,
    tags,
    typeOptions,
  ]);

  const filterSearchGroups = useMemo(
    () =>
      open && filterQuery.trim().length > 0
        ? searchFilterCategories(searchableCategories, filterQuery)
        : [],
    [filterQuery, open, searchableCategories]
  );

  if (!hasViewControls && categories.length === 0) return null;

  const activeSortOption = sort
    ? (sort.options.find((opt) => opt.value === sort.value) ?? sort.options[0] ?? null)
    : null;

  const handleToggleOpen = () => {
    if (open) {
      setOpen(false);
      return;
    }
    setQuery('');
    setFilterQuery('');
    if (
      !hasViewControls &&
      singleActiveFilter &&
      singleActiveFilter.category !== 'status' &&
      singleActiveFilter.category !== 'type' &&
      categories.some((c) => c.key === singleActiveFilter.category)
    ) {
      setActiveCategory(singleActiveFilter.category);
    } else {
      setActiveCategory(null);
    }
    setOpen(true);
  };

  const normalizedQuery = query.trim().toLowerCase();
  const activeCategoryMeta =
    activeCategory && activeCategory !== 'sort' && activeCategory !== 'filters'
      ? (categories.find((c) => c.key === activeCategory) ?? null)
      : null;

  const renderValueList = (
    items: FilterOptionCount[],
    selectedValue: string,
    onSelect: (val: string | null) => void,
    emptyText: string,
    prefix = ''
  ) => {
    const filtered = normalizedQuery
      ? items.filter((item) => item.label.toLowerCase().includes(normalizedQuery))
      : items;

    if (filtered.length === 0) {
      return <p className="px-3 py-6 text-center text-xs text-stone-500">{emptyText}</p>;
    }

    return (
      <div className="min-h-0 max-h-72 overflow-y-auto overscroll-contain py-1">
        {filtered.map((item) => {
          const isSelected = selectedValue.toLowerCase() === item.value.toLowerCase();
          return (
            <button
              key={item.value}
              type="button"
              onClick={() => {
                onSelect(isSelected ? null : item.value);
                setOpen(false);
              }}
              className={`flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-xs transition ${
                isSelected
                  ? 'bg-amber-500/12 font-medium text-amber-300'
                  : 'text-stone-300 hover:bg-stone-800 hover:text-stone-100'
              }`}
            >
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center">
                  {isSelected && <Check className="h-3.5 w-3.5 text-amber-400" />}
                </span>
                <span className="truncate">
                  {prefix}
                  {item.label}
                </span>
              </span>
              <span
                className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] ${
                  isSelected ? 'bg-amber-500/20 text-amber-300' : 'bg-stone-800 text-stone-400'
                }`}
              >
                {item.count}
              </span>
            </button>
          );
        })}
      </div>
    );
  };

  const renderFilterCategoriesList = () => {
    const hasFilterQuery = filterQuery.trim().length > 0;
    return (
      <>
        <div className="shrink-0 border-b border-stone-800/80 p-2">
          <ClearableInput
            ref={filterSearchInputRef}
            type="text"
            clearSize="sm"
            value={filterQuery}
            onChange={(e) => setFilterQuery(e.target.value)}
            onClear={() => setFilterQuery('')}
            clearLabel="Clear filter search"
            placeholder="Search filters…"
            leftAdornment={
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-stone-500" />
            }
            className="w-full rounded-lg border border-stone-800 bg-stone-950/70 py-1.5 pl-8 text-xs text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500/60"
          />
        </div>

        {hasFilterQuery ? (
          filterSearchGroups.length === 0 ? (
            <p className="px-3 py-6 text-center text-xs text-stone-500">No matching filters.</p>
          ) : (
            <div className="min-h-0 max-h-80 overflow-y-auto overscroll-contain py-1">
              {filterSearchGroups.map((group) => (
                <div
                  key={group.key}
                  className="border-b border-stone-800/60 pb-1 last:border-b-0 last:pb-0"
                >
                  <div className="px-3 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-stone-500">
                    {group.label}
                  </div>
                  {group.items.map((item) =>
                    group.multiSelect ? (
                      <button
                        key={item.value}
                        type="button"
                        role="checkbox"
                        aria-checked={item.isSelected}
                        onClick={() => item.onSelect()}
                        className={`flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-xs transition ${
                          item.isSelected
                            ? 'bg-amber-500/12 font-medium text-amber-300'
                            : 'text-stone-300 hover:bg-stone-800 hover:text-stone-100'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <span
                            className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border transition ${
                              item.isSelected
                                ? 'border-amber-400 bg-amber-500/20 text-amber-300'
                                : 'border-stone-600 bg-stone-900/60'
                            }`}
                          >
                            {item.isSelected && <Check className="h-2.5 w-2.5 stroke-[3]" />}
                          </span>
                          <span className="truncate">
                            {group.prefix}
                            {item.label}
                          </span>
                        </span>
                        <span
                          className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] ${
                            item.isSelected
                              ? 'bg-amber-500/20 text-amber-300'
                              : item.count > 0
                                ? 'bg-stone-800 text-stone-400'
                                : 'bg-stone-900 text-stone-600'
                          }`}
                        >
                          {item.count}
                        </span>
                      </button>
                    ) : (
                      <button
                        key={item.value}
                        type="button"
                        onClick={() => {
                          item.onSelect();
                          setOpen(false);
                        }}
                        className={`flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-xs transition ${
                          item.isSelected
                            ? 'bg-amber-500/12 font-medium text-amber-300'
                            : 'text-stone-300 hover:bg-stone-800 hover:text-stone-100'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-1.5">
                          <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center">
                            {item.isSelected && <Check className="h-3.5 w-3.5 text-amber-400" />}
                          </span>
                          <span className="truncate">
                            {group.prefix}
                            {item.label}
                          </span>
                        </span>
                        <span
                          className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] ${
                            item.isSelected
                              ? 'bg-amber-500/20 text-amber-300'
                              : item.count > 0
                                ? 'bg-stone-800 text-stone-400'
                                : 'bg-stone-900 text-stone-600'
                          }`}
                        >
                          {item.count}
                        </span>
                      </button>
                    )
                  )}
                  {group.totalMatches > group.items.length && (
                    <button
                      type="button"
                      onClick={() => {
                        setActiveCategory(group.key);
                        setQuery(
                          group.searchableSubmenu && !group.matchedByCategoryName
                            ? filterQuery.trim()
                            : ''
                        );
                      }}
                      className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-[11px] font-medium text-amber-400 transition hover:bg-stone-800 hover:text-amber-300"
                    >
                      <span>
                        View all {group.totalMatches} in {group.label}
                      </span>
                      <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )
        ) : (
          <div className="py-1">
            <button
              type="button"
              onClick={() => {
                onClearAll();
                setOpen(false);
              }}
              className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition ${
                activeCount === 0
                  ? 'bg-amber-500/12 font-medium text-amber-300'
                  : 'text-stone-300 hover:bg-stone-800 hover:text-stone-100'
              }`}
            >
              <span className="flex items-center gap-1.5">
                <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center">
                  {activeCount === 0 && <Check className="h-3.5 w-3.5 text-amber-400" />}
                </span>
                <span>All Books</span>
              </span>
            </button>

            <div className="my-1 border-t border-stone-800/80" />

            {categories.map((cat) => (
              <button
                key={cat.key}
                type="button"
                onClick={() => {
                  setActiveCategory(cat.key);
                  setQuery('');
                }}
                className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs text-stone-200 transition hover:bg-stone-800 hover:text-stone-100"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span className="font-medium">{cat.label}</span>
                  {cat.activeValue && (
                    <span className="truncate rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-300">
                      {cat.activeValue}
                    </span>
                  )}
                </span>
                <span className="flex shrink-0 items-center gap-1.5 text-stone-400">
                  {!cat.activeValue && cat.count > 0 && (
                    <span className="text-[10px] text-stone-500">{cat.count}</span>
                  )}
                  <ChevronRight className="h-3.5 w-3.5" />
                </span>
              </button>
            ))}
          </div>
        )}
      </>
    );
  };

  return (
    <div ref={containerRef} className="relative shrink-0">
      {/* Audiobookshelf-style filter trigger: shows active filter + inline clear button */}
      <div
        className={`inline-flex h-9 items-center overflow-hidden rounded-xl border text-xs font-medium transition ${
          open
            ? 'border-amber-500/60 bg-stone-900 text-stone-100 ring-2 ring-amber-500/15'
            : activeCount > 0
              ? 'border-amber-500/40 bg-amber-500/10 text-amber-200'
              : 'border-stone-800 bg-stone-900 text-stone-200 hover:border-stone-700 hover:bg-stone-800/80'
        }`}
      >
        <button
          type="button"
          aria-label={
            singleActiveFilter
              ? `${hasViewControls ? 'View' : 'Filter'}: ${singleActiveFilter.label}`
              : hasViewControls
                ? 'View, sort, and filter library'
                : 'Filter library'
          }
          title={
            singleActiveFilter
              ? `${hasViewControls ? 'View' : 'Filter'}: ${singleActiveFilter.label}`
              : hasViewControls
                ? 'View, Sort & Filter'
                : 'Filter'
          }
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={handleToggleOpen}
          className={`inline-flex h-full items-center justify-center gap-1.5 transition ${
            activeCount > 0
              ? 'pl-2.5 pr-2 hover:bg-amber-500/10 sm:pl-3 sm:pr-2'
              : 'w-9 sm:w-auto sm:px-3'
          }`}
        >
          {hasViewControls ? (
            <SlidersHorizontal
              className={`h-4 w-4 shrink-0 sm:h-3.5 sm:w-3.5 ${
                activeCount > 0 || open ? 'text-amber-400' : 'text-stone-400'
              }`}
            />
          ) : (
            <Filter
              className={`h-4 w-4 shrink-0 sm:h-3.5 sm:w-3.5 ${activeCount > 0 ? 'text-amber-400' : 'text-stone-400'}`}
            />
          )}
          {activeCount > 0 ? (
            <>
              <span className="rounded-full bg-amber-500 px-1.5 py-0.2 text-[10px] font-semibold text-stone-950 sm:hidden">
                {activeCount}
              </span>
              {singleActiveFilter ? (
                <span className="hidden max-w-[180px] truncate sm:inline sm:max-w-[220px]">
                  {singleActiveFilter.label}
                </span>
              ) : (
                <>
                  <span className="hidden sm:inline">{hasViewControls ? 'View' : 'Filter'}</span>
                  <span className="hidden rounded-full bg-amber-500 px-1.5 py-0.2 text-[10px] font-semibold text-stone-950 sm:inline">
                    {activeCount}
                  </span>
                </>
              )}
            </>
          ) : (
            <>
              <span className="hidden sm:inline">{hasViewControls ? 'View' : 'Filter'}</span>
              <ChevronDown
                className={`hidden h-3.5 w-3.5 shrink-0 text-stone-400 transition-transform sm:inline ${
                  open ? 'rotate-180' : ''
                }`}
              />
            </>
          )}
        </button>

        {activeCount > 0 && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              if (singleActiveFilter) {
                singleActiveFilter.onClear();
              } else {
                onClearAll();
              }
              setOpen(false);
            }}
            aria-label={
              singleActiveFilter ? `Clear ${singleActiveFilter.label} filter` : 'Clear all filters'
            }
            title={singleActiveFilter ? `Clear ${singleActiveFilter.label}` : 'Clear all filters'}
            className="flex items-center self-stretch border-l border-amber-500/25 px-1.5 text-amber-300/80 transition hover:bg-amber-500/20 hover:text-amber-100 sm:px-2"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {open && (
        <div
          ref={panelRef}
          style={popoverStyle}
          className="absolute z-40 flex w-72 flex-col overflow-y-auto rounded-xl border border-stone-700/80 bg-stone-900/95 theme-popover-shadow backdrop-blur-xl sm:w-80"
        >
          {activeCategory === null ? (
            hasViewControls ? (
              /* Level 1: Display, Sort & Filter Menu */
              <div className="py-1">
                {display && (
                  <>
                    <ToolbarDisplaySection
                      viewMode={display.viewMode}
                      onViewModeChange={display.onViewModeChange}
                      cardSizePx={display.cardSizePx}
                      canShrink={display.canShrink}
                      canGrow={display.canGrow}
                      onShrink={display.onShrink}
                      onGrow={display.onGrow}
                      itemLabel={display.itemLabel}
                      groupSeries={display.groupSeries}
                      showMissing={display.showMissing}
                    />
                    {(sort || categories.length > 0) && (
                      <div className="my-1 border-t border-stone-800/80" />
                    )}
                  </>
                )}

                {sort && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveCategory('sort');
                        setQuery('');
                      }}
                      className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs text-stone-200 transition hover:bg-stone-800 hover:text-stone-100"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="font-medium">Sort</span>
                        {activeSortOption && (
                          <span className="inline-flex min-w-0 items-center gap-1 truncate rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-300">
                            {sort.direction === 'asc' ? (
                              <ArrowUp className="h-2.5 w-2.5 shrink-0" />
                            ) : (
                              <ArrowDown className="h-2.5 w-2.5 shrink-0" />
                            )}
                            <span className="truncate">{activeSortOption.label}</span>
                          </span>
                        )}
                      </span>
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-stone-400" />
                    </button>
                    {categories.length > 0 && <div className="my-1 border-t border-stone-800/80" />}
                  </>
                )}

                {categories.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setActiveCategory('filters');
                      setQuery('');
                      setFilterQuery('');
                    }}
                    className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs text-stone-200 transition hover:bg-stone-800 hover:text-stone-100"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="font-medium">Filter</span>
                      {activeCount > 0 && (
                        <span className="truncate rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-300">
                          {singleActiveFilter ? singleActiveFilter.label : `${activeCount} active`}
                        </span>
                      )}
                    </span>
                    <span className="flex shrink-0 items-center gap-1.5 text-stone-400">
                      {activeCount === 0 && (
                        <span className="text-[11px] text-stone-500">All Books</span>
                      )}
                      <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                    </span>
                  </button>
                )}
              </div>
            ) : (
              categories.length > 0 && renderFilterCategoriesList()
            )
          ) : (
            /* Level 2 / 3: Sort, Filter categories, or Category Drill-down */
            <>
              <div className="flex shrink-0 items-center justify-between border-b border-stone-800 bg-stone-950/60 px-2 py-1.5">
                <button
                  type="button"
                  onClick={() => {
                    if (
                      hasViewControls &&
                      activeCategory !== 'sort' &&
                      activeCategory !== 'filters'
                    ) {
                      setActiveCategory('filters');
                    } else {
                      setActiveCategory(null);
                      setFilterQuery('');
                    }
                    setQuery('');
                  }}
                  className="inline-flex items-center gap-1 rounded-lg px-1.5 py-1 text-xs font-medium text-stone-300 transition hover:bg-stone-800 hover:text-stone-100"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  <span>Back</span>
                </button>
                <span className="text-xs font-semibold text-stone-200">
                  {activeCategory === 'sort'
                    ? 'Sort'
                    : activeCategory === 'filters'
                      ? 'Filter'
                      : activeCategoryMeta?.label}
                </span>
                <div className="min-w-[44px] text-right">
                  {activeCategory === 'sort' && sort ? (
                    <button
                      type="button"
                      onClick={() => {
                        sort.onChange(sort.value, sort.direction === 'asc' ? 'desc' : 'asc');
                        setOpen(false);
                      }}
                      aria-label={`Sort ${sort.direction === 'asc' ? 'descending' : 'ascending'}`}
                      title={`Switch to ${sort.direction === 'asc' ? 'descending' : 'ascending'}`}
                      className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-amber-400 transition hover:bg-stone-800 hover:text-amber-300"
                    >
                      {sort.direction === 'asc' ? (
                        <>
                          <ArrowUp className="h-3 w-3 shrink-0" />
                          <span>Asc</span>
                        </>
                      ) : (
                        <>
                          <ArrowDown className="h-3 w-3 shrink-0" />
                          <span>Desc</span>
                        </>
                      )}
                    </button>
                  ) : activeCategory === 'filters' ? (
                    activeCount > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          onClearAll();
                          setOpen(false);
                        }}
                        className="rounded px-1.5 py-0.5 text-[11px] font-medium text-amber-400 hover:text-amber-300"
                      >
                        Clear
                      </button>
                    )
                  ) : (
                    activeCategoryMeta?.activeValue && (
                      <button
                        type="button"
                        onClick={() => {
                          if (activeCategory === 'type') onSelectType?.('all');
                          else if (activeCategory === 'status') onSelectStatus?.('all');
                          else if (activeCategory === 'rating') onSelectRating?.(null);
                          else if (activeCategory === 'author') onSelectAuthor(null);
                          else if (activeCategory === 'genre') onSelectGenre(null);
                          else if (activeCategory === 'tag') onSelectTag(null);
                          else if (activeCategory === 'narrator') onSelectNarrator(null);
                          else if (activeCategory === 'match') onSelectMatch(null);
                          else if (activeCategory === 'organization') onSelectOrganization(null);
                          else if (activeCategory === 'fileMetadata') onSelectFileMetadata(null);
                          else if (activeCategory === 'codec') onClearCodecs?.();
                          else if (activeCategory === 'issue') onSelectIssue(null);
                        }}
                        className="rounded px-1.5 py-0.5 text-[11px] font-medium text-amber-400 hover:text-amber-300"
                      >
                        Clear
                      </button>
                    )
                  )}
                </div>
              </div>

              {/* Search input for Author / Genre / Tag / Narrator */}
              {activeCategory !== 'sort' &&
                activeCategory !== 'filters' &&
                activeCategory !== 'type' &&
                activeCategory !== 'status' &&
                activeCategory !== 'rating' &&
                activeCategory !== 'issue' &&
                activeCategory !== 'match' &&
                activeCategory !== 'organization' &&
                activeCategory !== 'fileMetadata' &&
                activeCategory !== 'codec' && (
                  <div className="shrink-0 border-b border-stone-800/80 p-2">
                    <ClearableInput
                      ref={searchInputRef}
                      type="text"
                      clearSize="sm"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      onClear={() => setQuery('')}
                      clearLabel="Clear filter search"
                      placeholder={`Search ${activeCategoryMeta?.pluralLabel ?? 'items'}…`}
                      leftAdornment={
                        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-stone-500" />
                      }
                      className="w-full rounded-lg border border-stone-800 bg-stone-950/70 py-1.5 pl-8 text-xs text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500/60"
                    />
                  </div>
                )}

              {/* Filter categories submenu */}
              {activeCategory === 'filters' && renderFilterCategoriesList()}

              {/* Options list */}
              {activeCategory === 'sort' && sort && (
                <div role="listbox" aria-label="Sort books" className="py-1">
                  {sort.options.map((opt) => {
                    const isSelected = opt.value === sort.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        onClick={() => {
                          if (isSelected) {
                            sort.onChange(sort.value, sort.direction === 'asc' ? 'desc' : 'asc');
                          } else {
                            sort.onChange(opt.value, opt.defaultDirection);
                          }
                          setOpen(false);
                        }}
                        title={
                          isSelected
                            ? `Click again to sort ${sort.direction === 'asc' ? 'descending' : 'ascending'}`
                            : `Sort by ${opt.label}`
                        }
                        className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition ${
                          isSelected
                            ? 'bg-amber-500/12 font-medium text-amber-300'
                            : 'text-stone-300 hover:bg-stone-800 hover:text-stone-100'
                        }`}
                      >
                        <span className="truncate">{opt.label}</span>
                        {isSelected &&
                          (sort.direction === 'asc' ? (
                            <ArrowUp className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                          ) : (
                            <ArrowDown className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                          ))}
                      </button>
                    );
                  })}
                </div>
              )}

              {activeCategory === 'rating' && ratingOptions && onSelectRating && (
                <div className="py-1">
                  {ratingOptions.map((item) => {
                    const isSelected = selectedRating === item.value;
                    return (
                      <button
                        key={item.value}
                        type="button"
                        onClick={() => {
                          onSelectRating(isSelected ? null : item.value);
                          setOpen(false);
                        }}
                        className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition ${
                          isSelected
                            ? 'bg-amber-500/12 font-medium text-amber-300'
                            : 'text-stone-300 hover:bg-stone-800 hover:text-stone-100'
                        }`}
                      >
                        <span className="flex items-center gap-1.5">
                          <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center">
                            {isSelected && <Check className="h-3.5 w-3.5 text-amber-400" />}
                          </span>
                          <span>{item.label}</span>
                        </span>
                        <span
                          className={`rounded-full px-1.5 py-0.5 text-[10px] ${
                            isSelected
                              ? 'bg-amber-500/20 text-amber-300'
                              : item.count > 0
                                ? 'bg-stone-800 text-stone-300'
                                : 'bg-stone-900 text-stone-600'
                          }`}
                        >
                          {item.count}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {activeCategory === 'type' && typeOptions && onSelectType && (
                <div className="py-1">
                  {typeOptions.map((item) => {
                    const isSelected = selectedType === item.value;
                    return (
                      <button
                        key={item.value}
                        type="button"
                        onClick={() => {
                          onSelectType(isSelected ? 'all' : item.value);
                          setOpen(false);
                        }}
                        className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition ${
                          isSelected
                            ? 'bg-amber-500/12 font-medium text-amber-300'
                            : 'text-stone-300 hover:bg-stone-800 hover:text-stone-100'
                        }`}
                      >
                        <span className="flex items-center gap-1.5">
                          <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center">
                            {isSelected && <Check className="h-3.5 w-3.5 text-amber-400" />}
                          </span>
                          <span>{item.label}</span>
                        </span>
                        <span
                          className={`rounded-full px-1.5 py-0.5 text-[10px] ${
                            isSelected
                              ? 'bg-amber-500/20 text-amber-300'
                              : item.count > 0
                                ? 'bg-stone-800 text-stone-300'
                                : 'bg-stone-900 text-stone-600'
                          }`}
                        >
                          {item.count}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
              {activeCategory === 'status' && statusOptions && onSelectStatus && (
                <div className="py-1">
                  {statusOptions.map((item) => {
                    const isSelected = selectedStatus === item.value;
                    return (
                      <button
                        key={item.value}
                        type="button"
                        onClick={() => {
                          onSelectStatus(isSelected ? 'all' : item.value);
                          setOpen(false);
                        }}
                        className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition ${
                          isSelected
                            ? 'bg-amber-500/12 font-medium text-amber-300'
                            : 'text-stone-300 hover:bg-stone-800 hover:text-stone-100'
                        }`}
                      >
                        <span className="flex items-center gap-1.5">
                          <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center">
                            {isSelected && <Check className="h-3.5 w-3.5 text-amber-400" />}
                          </span>
                          <span>{item.label}</span>
                        </span>
                        <span
                          className={`rounded-full px-1.5 py-0.5 text-[10px] ${
                            isSelected
                              ? 'bg-amber-500/20 text-amber-300'
                              : item.count > 0
                                ? 'bg-stone-800 text-stone-300'
                                : 'bg-stone-900 text-stone-600'
                          }`}
                        >
                          {item.count}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
              {activeCategory === 'author' &&
                renderValueList(authors, selectedAuthor, onSelectAuthor, 'No matching authors.')}
              {activeCategory === 'genre' &&
                renderValueList(genres, selectedGenre, onSelectGenre, 'No matching genres.')}
              {activeCategory === 'tag' &&
                renderValueList(tags, selectedTag, onSelectTag, 'No matching tags.', '#')}
              {activeCategory === 'narrator' &&
                renderValueList(
                  narrators,
                  selectedNarrator,
                  onSelectNarrator,
                  'No matching narrators.'
                )}
              {activeCategory === 'match' && (
                <div className="py-1">
                  {matchOptions.map((item) => {
                    const isSelected = selectedMatch === item.value;
                    return (
                      <button
                        key={item.value}
                        type="button"
                        onClick={() => {
                          onSelectMatch(isSelected ? null : item.value);
                          setOpen(false);
                        }}
                        className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition ${
                          isSelected
                            ? 'bg-amber-500/12 font-medium text-amber-300'
                            : 'text-stone-300 hover:bg-stone-800 hover:text-stone-100'
                        }`}
                      >
                        <span className="flex items-center gap-1.5">
                          <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center">
                            {isSelected && <Check className="h-3.5 w-3.5 text-amber-400" />}
                          </span>
                          <span>{item.label}</span>
                        </span>
                        <span
                          className={`rounded-full px-1.5 py-0.5 text-[10px] ${
                            isSelected
                              ? 'bg-amber-500/20 text-amber-300'
                              : item.count > 0
                                ? 'bg-stone-800 text-stone-300'
                                : 'bg-stone-900 text-stone-600'
                          }`}
                        >
                          {item.count}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
              {activeCategory === 'organization' && (
                <div className="py-1">
                  {organizationOptions.map((item) => {
                    const isSelected = selectedOrganization === item.value;
                    return (
                      <button
                        key={item.value}
                        type="button"
                        onClick={() => {
                          onSelectOrganization(isSelected ? null : item.value);
                          setOpen(false);
                        }}
                        className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition ${
                          isSelected
                            ? 'bg-amber-500/12 font-medium text-amber-300'
                            : 'text-stone-300 hover:bg-stone-800 hover:text-stone-100'
                        }`}
                      >
                        <span className="flex items-center gap-1.5">
                          <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center">
                            {isSelected && <Check className="h-3.5 w-3.5 text-amber-400" />}
                          </span>
                          <span>{item.label}</span>
                        </span>
                        <span
                          className={`rounded-full px-1.5 py-0.5 text-[10px] ${
                            isSelected
                              ? 'bg-amber-500/20 text-amber-300'
                              : item.count > 0
                                ? 'bg-stone-800 text-stone-300'
                                : 'bg-stone-900 text-stone-600'
                          }`}
                        >
                          {item.count}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
              {activeCategory === 'fileMetadata' &&
                (() => {
                  const uncheckedOpt = fileMetadataOptions.find((o) => o.value === 'unchecked');
                  const uncheckedCount = uncheckedOpt?.count ?? 0;
                  const totalBooksCount = fileMetadataOptions.reduce((sum, o) => sum + o.count, 0);
                  return (
                    <div>
                      <div className="py-1">
                        {fileMetadataOptions.map((item) => {
                          const isSelected = selectedFileMetadata === item.value;
                          return (
                            <button
                              key={item.value}
                              type="button"
                              onClick={() => {
                                onSelectFileMetadata(isSelected ? null : item.value);
                                setOpen(false);
                              }}
                              className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition ${
                                isSelected
                                  ? 'bg-amber-500/12 font-medium text-amber-300'
                                  : 'text-stone-300 hover:bg-stone-800 hover:text-stone-100'
                              }`}
                            >
                              <span className="flex items-center gap-1.5">
                                <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center">
                                  {isSelected && <Check className="h-3.5 w-3.5 text-amber-400" />}
                                </span>
                                <span>{item.label}</span>
                              </span>
                              <span
                                className={`rounded-full px-1.5 py-0.5 text-[10px] ${
                                  isSelected
                                    ? 'bg-amber-500/20 text-amber-300'
                                    : item.count > 0
                                      ? 'bg-stone-800 text-stone-300'
                                      : 'bg-stone-900 text-stone-600'
                                }`}
                              >
                                {item.count}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                      {onCheckFileMetadata && totalBooksCount > 0 && (
                        <div className="space-y-1.5 border-t border-stone-800/80 bg-stone-950/40 p-2.5">
                          {uncheckedCount > 0 && (
                            <button
                              type="button"
                              disabled={isCheckingFileMetadata}
                              onClick={() => {
                                onCheckFileMetadata(true);
                                setOpen(false);
                              }}
                              className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-amber-500/15 px-2.5 py-1.5 text-[11px] font-medium text-amber-300 ring-1 ring-amber-500/30 transition hover:bg-amber-500/25 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              {isCheckingFileMetadata ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <RefreshCw className="h-3 w-3" />
                              )}
                              <span>
                                {isCheckingFileMetadata
                                  ? 'Checking files…'
                                  : `Check ${uncheckedCount} unchecked ${uncheckedCount === 1 ? 'book' : 'books'}`}
                              </span>
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={isCheckingFileMetadata}
                            onClick={() => {
                              onCheckFileMetadata(false);
                              setOpen(false);
                            }}
                            className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-stone-800 bg-stone-900 px-2.5 py-1.5 text-[11px] font-medium text-stone-300 transition hover:border-stone-700 hover:bg-stone-800 hover:text-stone-100 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            {isCheckingFileMetadata ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <RefreshCw className="h-3 w-3" />
                            )}
                            <span>
                              {isCheckingFileMetadata ? 'Checking files…' : 'Re-check all files'}
                            </span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })()}
              {activeCategory === 'codec' && onToggleCodec && (
                <div className="py-1" role="group" aria-label="Audio Encoding">
                  {codecOptions.length === 0 ? (
                    <div className="px-3 py-4 text-center text-xs text-stone-500">
                      No audio encoding metadata available
                    </div>
                  ) : (
                    codecOptions.map((item) => {
                      const isSelected = selectedCodecs.includes(item.value);
                      return (
                        <button
                          key={item.value}
                          type="button"
                          role="checkbox"
                          aria-checked={isSelected}
                          onClick={() => onToggleCodec(item.value)}
                          className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition ${
                            isSelected
                              ? 'bg-amber-500/12 font-medium text-amber-300'
                              : 'text-stone-300 hover:bg-stone-800 hover:text-stone-100'
                          }`}
                        >
                          <span className="flex items-center gap-2">
                            <span
                              className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border transition ${
                                isSelected
                                  ? 'border-amber-400 bg-amber-500/20 text-amber-300'
                                  : 'border-stone-600 bg-stone-900/60'
                              }`}
                            >
                              {isSelected && <Check className="h-2.5 w-2.5 stroke-[3]" />}
                            </span>
                            <span>{item.label}</span>
                          </span>
                          <span
                            className={`rounded-full px-1.5 py-0.5 text-[10px] ${
                              isSelected
                                ? 'bg-amber-500/20 text-amber-300'
                                : item.count > 0
                                  ? 'bg-stone-800 text-stone-300'
                                  : 'bg-stone-900 text-stone-600'
                            }`}
                          >
                            {item.count}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              )}
              {activeCategory === 'issue' && (
                <div className="py-1">
                  {issues.map((item) => {
                    const isSelected = selectedIssue === item.value;
                    return (
                      <button
                        key={item.value}
                        type="button"
                        onClick={() => {
                          onSelectIssue(isSelected ? null : item.value);
                          setOpen(false);
                        }}
                        className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition ${
                          isSelected
                            ? 'bg-amber-500/12 font-medium text-amber-300'
                            : 'text-stone-300 hover:bg-stone-800 hover:text-stone-100'
                        }`}
                      >
                        <span className="flex items-center gap-1.5">
                          <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center">
                            {isSelected && <Check className="h-3.5 w-3.5 text-amber-400" />}
                          </span>
                          <span>{item.label}</span>
                        </span>
                        <span
                          className={`rounded-full px-1.5 py-0.5 text-[10px] ${
                            isSelected
                              ? 'bg-amber-500/20 text-amber-300'
                              : item.count > 0
                                ? 'bg-stone-800 text-stone-300'
                                : 'bg-stone-900 text-stone-600'
                          }`}
                        >
                          {item.count}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {/* Footer */}
          {activeCount > 0 && (
            <div className="flex shrink-0 items-center justify-between border-t border-stone-800 bg-stone-950/50 px-3 py-2">
              <span className="text-[11px] text-stone-400">
                {activeCount} {activeCount === 1 ? 'filter' : 'filters'} active
              </span>
              <button
                type="button"
                onClick={() => {
                  onClearAll();
                  setOpen(false);
                }}
                className="text-[11px] font-medium text-amber-400 hover:text-amber-300"
              >
                Clear all
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
