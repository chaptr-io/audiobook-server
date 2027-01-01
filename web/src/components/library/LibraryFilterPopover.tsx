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
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { ScrollableMenuArea } from '../ui/ScrollableMenuArea';
import {
  isValidLibraryFileMetadataFilter,
  LIBRARY_FILE_METADATA_LABELS,
  type LibraryFileMetadataFilter,
} from '../../lib/file-metadata-status';
import {
  isValidLibraryIssueFilter,
  isValidLibraryTypeFilter,
  LIBRARY_FORMAT_LABELS,
  LIBRARY_ISSUE_LABELS,
  LIBRARY_MY_RATING_LABELS,
  LIBRARY_RATING_LABELS,
  LIBRARY_TYPE_LABELS,
  type LibraryFormatFilter,
  type LibraryIssueFilter,
  type LibraryMyRatingFilter,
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
import { Popover } from '@base-ui/react/popover';
import { formatAudioCodecLabel } from '../../lib/series-metadata';
import type { SortDirection } from '../../lib/sort';
import { useFloatingViewportPadding } from '../../lib/floating-viewport';
import { useLockWindowScrollOnKeyboard } from '../../lib/useLockWindowScrollOnKeyboard';
import type { BrowseDisplayConfig } from '../ui/BrowseViewMenu';
import { ClearableInput } from '../ui/ClearableInput';
import type { SortDropdownOption } from '../ui/SortDropdown';
import { ToolbarDisplaySection } from '../ui/ToolbarDisplaySection';
import { FilterOptionList } from './FilterOptionList';
import {
  type FilterSearchCategoryInput,
  type FilterSearchOption,
  searchFilterCategories,
} from './libraryFilterSearch';

export {
  isValidLibraryFileMetadataFilter,
  isValidLibraryIssueFilter,
  isValidLibraryMatchFilter,
  isValidLibraryOrganizationFilter,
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

type FilterCategory =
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

type PopoverSubView = FilterCategory | 'sort' | 'filters';

interface CategoryDescriptor {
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
  formatOptions,
  selectedFormat = 'all',
  onSelectFormat,
  ratingOptions,
  selectedRating = '',
  onSelectRating,
  myRatingOptions,
  selectedMyRating = '',
  onSelectMyRating,
  onClearAll,
}: LibraryFilterPopoverProps) {
  const [open, setOpen] = useState(false);
  const [activeCategory, setActiveCategory] = useState<PopoverSubView | null>(null);
  const [query, setQuery] = useState('');
  const [filterQuery, setFilterQuery] = useState('');
  const hasViewControls = Boolean(display || sort);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const filterSearchInputRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);

  const descriptors = useMemo<CategoryDescriptor[]>(() => {
    const list: CategoryDescriptor[] = [];

    const addSingleBucket = <T extends string>(config: {
      key: FilterCategory;
      label: string;
      pluralLabel: string;
      options: ReadonlyArray<{ value: T; label: string; count: number }> | undefined;
      selected: string | undefined;
      inactiveValue?: string;
      activeLabel: string | null;
      chipLabel?: string | null;
      countAllOptions?: boolean;
      showInCategories?: boolean;
      onSelect: ((value: T | null) => void) | undefined;
      onClear: () => void;
      renderFooter?: (close: () => void) => ReactNode;
    }) => {
      if (!config.onSelect) return;
      const opts = config.options ?? [];
      const show = config.showInCategories ?? opts.length > 0;
      const activeVal = config.activeLabel;
      const chipText = config.chipLabel ?? activeVal;
      const onSelectFn = config.onSelect;
      const inactive = config.inactiveValue ?? '';
      list.push({
        key: config.key,
        label: config.label,
        pluralLabel: config.pluralLabel,
        activeValue: activeVal,
        activeChips: chipText ? [{ label: chipText, onClear: config.onClear }] : [],
        onClearCategory: config.onClear,
        count: config.countAllOptions ? opts.length : opts.filter((o) => o.count > 0).length,
        showInCategories: show,
        selectedSingleValue:
          config.selected && config.selected !== inactive ? config.selected : null,
        onSelectSingle: (value, isSelected) => onSelectFn(isSelected ? null : (value as T)),
        options: opts.map((item) => {
          const isSelected = config.selected === item.value;
          return {
            value: item.value,
            label: item.label,
            count: item.count,
            isSelected,
            onSelect: () => onSelectFn(isSelected ? null : item.value),
          };
        }),
        renderFooter: config.renderFooter,
      });
    };

    const addSearchable = (config: {
      key: FilterCategory;
      label: string;
      pluralLabel: string;
      items: FilterOptionCount[];
      selected: string;
      onSelect: (value: string | null) => void;
      prefix?: string;
      emptySearchText: string;
    }) => {
      const prefix = config.prefix ?? '';
      const activeValue = config.selected ? `${prefix}${config.selected}` : null;
      list.push({
        key: config.key,
        label: config.label,
        pluralLabel: config.pluralLabel,
        prefix: config.prefix,
        searchableSubmenu: true,
        emptySearchText: config.emptySearchText,
        activeValue,
        activeChips: activeValue
          ? [{ label: `${config.label}: ${activeValue}`, onClear: () => config.onSelect(null) }]
          : [],
        onClearCategory: () => config.onSelect(null),
        count: config.items.length,
        showInCategories: config.items.length > 0 || Boolean(config.selected),
        options: config.items.map((item) => {
          const isSelected = config.selected.toLowerCase() === item.value.toLowerCase();
          return {
            value: item.value,
            label: item.label,
            count: item.count,
            isSelected,
            onSelect: () => config.onSelect(isSelected ? null : item.value),
          };
        }),
      });
    };

    // Type
    if (onSelectType && ((typeOptions && typeOptions.length > 0) || selectedType !== 'all')) {
      const activeLabel = selectedType !== 'all' ? LIBRARY_TYPE_LABELS[selectedType] : null;
      addSingleBucket({
        key: 'type',
        label: 'Type',
        pluralLabel: 'types',
        options: typeOptions ?? [],
        selected: selectedType,
        inactiveValue: 'all',
        activeLabel,
        onSelect: (val) => onSelectType(val ?? 'all'),
        onClear: () => onSelectType('all'),
      });
    }

    // Format (Audio / Ebook / Hybrid)
    if (
      onSelectFormat &&
      ((formatOptions && formatOptions.length > 1) || selectedFormat !== 'all')
    ) {
      const activeLabel = selectedFormat !== 'all' ? LIBRARY_FORMAT_LABELS[selectedFormat] : null;
      addSingleBucket({
        key: 'format',
        label: 'Format',
        pluralLabel: 'formats',
        options: formatOptions ?? [],
        selected: selectedFormat,
        inactiveValue: 'all',
        activeLabel,
        onSelect: (val) => onSelectFormat(val ?? 'all'),
        onClear: () => onSelectFormat('all'),
      });
    }

    // Status
    if (
      onSelectStatus &&
      ((statusOptions && statusOptions.length > 0) || (selectedStatus && selectedStatus !== 'all'))
    ) {
      const activeStatusOpt =
        selectedStatus && selectedStatus !== 'all'
          ? statusOptions?.find((o) => o.value === selectedStatus)
          : null;
      const activeLabel =
        activeStatusOpt?.label ??
        (selectedStatus && selectedStatus !== 'all' ? selectedStatus : null);
      addSingleBucket({
        key: 'status',
        label: 'Status',
        pluralLabel: 'statuses',
        options: statusOptions ?? [],
        selected: selectedStatus,
        inactiveValue: 'all',
        activeLabel,
        countAllOptions: true,
        onSelect: (val) => onSelectStatus(val ?? 'all'),
        onClear: () => onSelectStatus('all'),
      });
    }

    // Rating
    if (
      onSelectRating &&
      ((ratingOptions && ratingOptions.length > 0) || Boolean(selectedRating))
    ) {
      const activeLabel = selectedRating ? LIBRARY_RATING_LABELS[selectedRating] : null;
      addSingleBucket({
        key: 'rating',
        label: 'Rating',
        pluralLabel: 'ratings',
        options: ratingOptions ?? [],
        selected: selectedRating,
        activeLabel,
        chipLabel: activeLabel ? `Rating: ${activeLabel}` : null,
        onSelect: (val) => onSelectRating(val),
        onClear: () => onSelectRating(null),
      });
    }

    // My Rating
    if (
      onSelectMyRating &&
      ((myRatingOptions && myRatingOptions.length > 0) || Boolean(selectedMyRating))
    ) {
      const activeLabel = selectedMyRating ? LIBRARY_MY_RATING_LABELS[selectedMyRating] : null;
      addSingleBucket({
        key: 'myRating',
        label: 'My Rating',
        pluralLabel: 'my ratings',
        options: myRatingOptions ?? [],
        selected: selectedMyRating,
        activeLabel,
        chipLabel: activeLabel ? `My Rating: ${activeLabel}` : null,
        onSelect: (val) => onSelectMyRating(val),
        onClear: () => onSelectMyRating(null),
      });
    }

    // Searchable facets
    addSearchable({
      key: 'author',
      label: 'Author',
      pluralLabel: 'authors',
      items: authors,
      selected: selectedAuthor,
      onSelect: onSelectAuthor,
      emptySearchText: 'No matching authors.',
    });
    addSearchable({
      key: 'narrator',
      label: 'Narrator',
      pluralLabel: 'narrators',
      items: narrators,
      selected: selectedNarrator,
      onSelect: onSelectNarrator,
      emptySearchText: 'No matching narrators.',
    });
    addSearchable({
      key: 'genre',
      label: 'Genre',
      pluralLabel: 'genres',
      items: genres,
      selected: selectedGenre,
      onSelect: onSelectGenre,
      emptySearchText: 'No matching genres.',
    });
    addSearchable({
      key: 'tag',
      label: 'Tag',
      pluralLabel: 'tags',
      items: tags,
      selected: selectedTag,
      onSelect: onSelectTag,
      prefix: '#',
      emptySearchText: 'No matching tags.',
    });

    if (isAdmin) {
      addSingleBucket({
        key: 'match',
        label: 'Match Status',
        pluralLabel: 'statuses',
        options: matchOptions,
        selected: selectedMatch,
        activeLabel: selectedMatch ? LIBRARY_MATCH_LABELS[selectedMatch] : null,
        showInCategories: matchOptions.length > 0 || Boolean(selectedMatch),
        onSelect: (val) => onSelectMatch(val),
        onClear: () => onSelectMatch(null),
      });

      addSingleBucket({
        key: 'organization',
        label: 'Organization',
        pluralLabel: 'statuses',
        options: organizationOptions,
        selected: selectedOrganization,
        activeLabel: selectedOrganization
          ? LIBRARY_ORGANIZATION_LABELS[selectedOrganization]
          : null,
        showInCategories: organizationOptions.length > 0 || Boolean(selectedOrganization),
        onSelect: (val) => onSelectOrganization(val),
        onClear: () => onSelectOrganization(null),
      });

      const uncheckedCount = fileMetadataOptions.find((o) => o.value === 'unchecked')?.count ?? 0;
      const totalFileMetaCount = fileMetadataOptions.reduce((sum, o) => sum + o.count, 0);
      addSingleBucket({
        key: 'fileMetadata',
        label: 'File Metadata',
        pluralLabel: 'statuses',
        options: fileMetadataOptions,
        selected: selectedFileMetadata,
        activeLabel: selectedFileMetadata
          ? LIBRARY_FILE_METADATA_LABELS[selectedFileMetadata]
          : null,
        chipLabel: selectedFileMetadata
          ? `File: ${LIBRARY_FILE_METADATA_LABELS[selectedFileMetadata]}`
          : null,
        showInCategories: fileMetadataOptions.length > 0 || Boolean(selectedFileMetadata),
        onSelect: (val) => onSelectFileMetadata(val),
        onClear: () => onSelectFileMetadata(null),
        renderFooter:
          onCheckFileMetadata && totalFileMetaCount > 0
            ? (close) => (
                <div className="space-y-1.5 border-t border-stone-800/80 bg-stone-950/40 p-2.5">
                  {uncheckedCount > 0 && (
                    <button
                      type="button"
                      disabled={isCheckingFileMetadata}
                      onClick={() => {
                        onCheckFileMetadata(true);
                        close();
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
                      close();
                    }}
                    className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-stone-800 bg-stone-900 px-2.5 py-1.5 text-[11px] font-medium text-stone-300 transition hover:border-stone-700 hover:bg-stone-800 hover:text-stone-100 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {isCheckingFileMetadata ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <RefreshCw className="h-3 w-3" />
                    )}
                    <span>{isCheckingFileMetadata ? 'Checking files…' : 'Re-check all files'}</span>
                  </button>
                </div>
              )
            : undefined,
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
          multiSelect: true,
          emptyMultiSelectText: 'No audio encoding metadata available',
          activeValue: codecActiveValue,
          activeChips: selectedCodecs.map((codec) => ({
            label: `Encoding: ${formatAudioCodecLabel(codec)}`,
            onClear: () => onToggleCodec(codec),
          })),
          onClearCategory: () => onClearCodecs?.(),
          count: codecOptions.filter((c) => c.count > 0).length,
          showInCategories: true,
          options: codecOptions.map((item) => ({
            value: item.value,
            label: item.label,
            count: item.count,
            isSelected: selectedCodecs.includes(item.value),
            onSelect: () => onToggleCodec(item.value),
          })),
        });
      }

      addSingleBucket({
        key: 'issue',
        label: 'Metadata',
        pluralLabel: 'issues',
        options: issues,
        selected: selectedIssue,
        activeLabel: selectedIssue ? LIBRARY_ISSUE_LABELS[selectedIssue] : null,
        showInCategories: issues.length > 0 || Boolean(selectedIssue),
        onSelect: (val) => onSelectIssue(val),
        onClear: () => onSelectIssue(null),
      });
    } else if (selectedIssue) {
      // Non-admins can still have 'recent_upcoming' active as an issue chip
      list.push({
        key: 'issue',
        label: 'Metadata',
        pluralLabel: 'issues',
        activeValue: LIBRARY_ISSUE_LABELS[selectedIssue],
        activeChips: [
          { label: LIBRARY_ISSUE_LABELS[selectedIssue], onClear: () => onSelectIssue(null) },
        ],
        onClearCategory: () => onSelectIssue(null),
        count: 0,
        showInCategories: false,
        options: [],
      });
    }

    return list;
  }, [
    authors,
    codecOptions,
    fileMetadataOptions,
    genres,
    isAdmin,
    isCheckingFileMetadata,
    issues,
    matchOptions,
    myRatingOptions,
    narrators,
    onCheckFileMetadata,
    onClearCodecs,
    onSelectAuthor,
    onSelectFileMetadata,
    onSelectGenre,
    onSelectIssue,
    onSelectMatch,
    onSelectMyRating,
    onSelectNarrator,
    onSelectOrganization,
    onSelectRating,
    onSelectStatus,
    onSelectTag,
    onSelectType,
    onToggleCodec,
    organizationOptions,
    ratingOptions,
    selectedAuthor,
    selectedCodecs,
    selectedFileMetadata,
    selectedGenre,
    selectedIssue,
    selectedMatch,
    selectedMyRating,
    selectedNarrator,
    selectedOrganization,
    selectedRating,
    selectedStatus,
    selectedTag,
    formatOptions,
    onSelectFormat,
    selectedFormat,
    selectedType,
    statusOptions,
    tags,
    typeOptions,
  ]);

  const categories = useMemo(() => descriptors.filter((d) => d.showInCategories), [descriptors]);

  const descriptorByKey = useMemo(
    () => new Map<FilterCategory, CategoryDescriptor>(descriptors.map((d) => [d.key, d])),
    [descriptors]
  );

  const activeFilters = useMemo(
    () =>
      descriptors.flatMap((d) =>
        d.activeChips.map((chip) => ({
          category: d.key,
          label: chip.label,
          onClear: chip.onClear,
        }))
      ),
    [descriptors]
  );

  const activeCount = activeFilters.length;
  const singleActiveFilter = activeCount === 1 ? activeFilters[0]! : null;
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const [anchorEl, setAnchorEl] = useState<HTMLDivElement | null>(null);
  const collisionPadding = useFloatingViewportPadding(open, 8);

  const isFilterMenuOpen =
    open &&
    (activeCategory === 'filters' ||
      (!hasViewControls && activeCategory === null && categories.length > 0));

  const activeDescriptor =
    activeCategory && activeCategory !== 'sort' && activeCategory !== 'filters'
      ? (descriptorByKey.get(activeCategory) ?? null)
      : null;

  const isSearchableCategory = Boolean(activeDescriptor?.searchableSubmenu);

  // Prevent mobile browser / Android WebView IME auto-scroll from shifting the page body
  // behind the popover whenever a filter search input opens the virtual keyboard.
  useLockWindowScrollOnKeyboard(open && (isSearchableCategory || isFilterMenuOpen), panelRef);

  // Multi-level Escape drill-down: clear filter search -> step up category -> close popover
  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (e.isComposing) return;
        const activeEl = document.activeElement;
        if (
          activeEl instanceof HTMLElement &&
          activeEl.closest('[role="dialog"], dialog[open]') &&
          !panelRef.current?.contains(activeEl)
        ) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        if (isFilterMenuOpen && filterQuery.length > 0) {
          setFilterQuery('');
          return;
        }
        if (isSearchableCategory && query.length > 0) {
          setQuery('');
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
          triggerRef.current?.focus({ preventScroll: true });
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [
    activeCategory,
    filterQuery,
    hasViewControls,
    isFilterMenuOpen,
    isSearchableCategory,
    open,
    query,
  ]);

  // Auto-focus search input (or first focusable control in non-searchable views) on pointer-fine
  // desktop devices so keyboard navigation stays inside the popover portal across transitions.
  useEffect(() => {
    if (!open) return;
    const isCoarsePointer =
      typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
    if (isCoarsePointer) return;
    const id = window.setTimeout(() => {
      if (isSearchableCategory) {
        searchInputRef.current?.focus({ preventScroll: true });
        return;
      }
      if (isFilterMenuOpen) {
        filterSearchInputRef.current?.focus({ preventScroll: true });
        return;
      }
      const firstFocusable = panelRef.current?.querySelector<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
      );
      firstFocusable?.focus({ preventScroll: true });
    }, 0);
    return () => window.clearTimeout(id);
  }, [activeCategory, isFilterMenuOpen, isSearchableCategory, open]);

  const searchableCategories = useMemo<FilterSearchCategoryInput<FilterCategory>[]>(() => {
    if (!open) return [];
    return descriptors
      .filter((d) => d.options.length > 0)
      .map((d) => ({
        key: d.key,
        label: d.label,
        pluralLabel: d.pluralLabel,
        prefix: d.prefix,
        multiSelect: d.multiSelect,
        searchableSubmenu: d.searchableSubmenu,
        options: d.options,
      }));
  }, [descriptors, open]);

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

  const normalizedQuery = query.trim().toLowerCase();

  const renderSearchableValueList = (descriptor: CategoryDescriptor) => {
    const prefix = descriptor.prefix ?? '';
    const filtered = normalizedQuery
      ? descriptor.options.filter((item) =>
          `${prefix}${item.label}`.toLowerCase().includes(normalizedQuery)
        )
      : descriptor.options;

    if (filtered.length === 0) {
      return (
        <p className="px-3 py-6 text-center text-xs text-stone-500">
          {descriptor.emptySearchText ?? 'No matching items.'}
        </p>
      );
    }

    return (
      <div className="py-1">
        {filtered.map((item) => (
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
                {prefix}
                {item.label}
              </span>
            </span>
            <span
              className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] ${
                item.isSelected ? 'bg-amber-500/20 text-amber-300' : 'bg-stone-800 text-stone-400'
              }`}
            >
              {item.count}
            </span>
          </button>
        ))}
      </div>
    );
  };

  const renderMultiSelectList = (descriptor: CategoryDescriptor) => (
    <div className="py-1" role="group" aria-label={descriptor.label}>
      {descriptor.options.length === 0 ? (
        <div className="px-3 py-4 text-center text-xs text-stone-500">
          {descriptor.emptyMultiSelectText ?? 'No options available'}
        </div>
      ) : (
        descriptor.options.map((item) => (
          <button
            key={item.value}
            type="button"
            role="checkbox"
            aria-checked={item.isSelected}
            onClick={() => item.onSelect()}
            className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition ${
              item.isSelected
                ? 'bg-amber-500/12 font-medium text-amber-300'
                : 'text-stone-300 hover:bg-stone-800 hover:text-stone-100'
            }`}
          >
            <span className="flex items-center gap-2">
              <span
                className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border transition ${
                  item.isSelected
                    ? 'border-amber-400 bg-amber-500/20 text-amber-300'
                    : 'border-stone-600 bg-stone-900/60'
                }`}
              >
                {item.isSelected && <Check className="h-2.5 w-2.5 stroke-[3]" />}
              </span>
              <span>{item.label}</span>
            </span>
            <span
              className={`rounded-full px-1.5 py-0.5 text-[10px] ${
                item.isSelected
                  ? 'bg-amber-500/20 text-amber-300'
                  : item.count > 0
                    ? 'bg-stone-800 text-stone-300'
                    : 'bg-stone-900 text-stone-600'
              }`}
            >
              {item.count}
            </span>
          </button>
        ))
      )}
    </div>
  );

  const renderFilterCategoriesSearchBar = () => (
    <div className="shrink-0 border-b border-stone-800/80 p-2">
      <ClearableInput
        ref={filterSearchInputRef}
        id="library-filter-categories-search"
        name="filterCategorySearch"
        aria-label="Search filters"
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
  );

  const renderFilterCategoriesList = () => {
    const hasFilterQuery = filterQuery.trim().length > 0;
    return (
      <>
        {hasFilterQuery ? (
          filterSearchGroups.length === 0 ? (
            <p className="px-3 py-6 text-center text-xs text-stone-500">No matching filters.</p>
          ) : (
            <div className="py-1">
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
    <div ref={setAnchorEl} className="relative shrink-0">
      <Popover.Root
        open={open}
        onOpenChange={(nextOpen, eventDetails) => {
          if (eventDetails.reason === 'escape-key') {
            eventDetails.cancel();
            return;
          }
          if (nextOpen) {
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
          }
          setOpen(nextOpen);
        }}
        modal={false}
      >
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
          <Popover.Trigger
            ref={triggerRef}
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
            className={`inline-flex h-full cursor-pointer items-center justify-center gap-1.5 transition ${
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
          </Popover.Trigger>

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
                singleActiveFilter
                  ? `Clear ${singleActiveFilter.label} filter`
                  : 'Clear all filters'
              }
              title={singleActiveFilter ? `Clear ${singleActiveFilter.label}` : 'Clear all filters'}
              className="flex cursor-pointer items-center self-stretch border-l border-amber-500/25 px-1.5 text-amber-300/80 transition hover:bg-amber-500/20 hover:text-amber-100 sm:px-2"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {open && (
          <Popover.Portal>
            <Popover.Positioner
              anchor={anchorEl}
              side="bottom"
              align="end"
              sideOffset={6}
              collisionPadding={collisionPadding}
              className="z-[64]"
            >
              <Popover.Popup
                ref={panelRef}
                aria-label={hasViewControls ? 'View, sort, and filter library' : 'Filter library'}
                initialFocus={false}
                className="animate-popover-in flex max-h-[var(--available-height)] w-72 flex-col overflow-hidden rounded-xl border border-stone-700/80 bg-stone-900/95 theme-popover-shadow backdrop-blur-xl outline-none sm:w-80"
              >
                {/* Sticky top chrome outside ScrollableMenuArea so keyboard height never scrolls controls off-screen */}
                {activeCategory !== null && (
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
                          : activeDescriptor?.label}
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
                        activeDescriptor?.activeValue && (
                          <button
                            type="button"
                            onClick={() => activeDescriptor.onClearCategory()}
                            className="rounded px-1.5 py-0.5 text-[11px] font-medium text-amber-400 hover:text-amber-300"
                          >
                            Clear
                          </button>
                        )
                      )}
                    </div>
                  </div>
                )}

                {isFilterMenuOpen && categories.length > 0 && renderFilterCategoriesSearchBar()}

                {activeCategory !== null && activeDescriptor?.searchableSubmenu && (
                  <div className="shrink-0 border-b border-stone-800/80 p-2">
                    <ClearableInput
                      ref={searchInputRef}
                      id="library-filter-facet-search"
                      name="filterFacetSearch"
                      aria-label={`Search ${activeDescriptor.pluralLabel}`}
                      type="text"
                      clearSize="sm"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      onClear={() => setQuery('')}
                      clearLabel="Clear filter search"
                      placeholder={`Search ${activeDescriptor.pluralLabel}…`}
                      leftAdornment={
                        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-stone-500" />
                      }
                      className="w-full rounded-lg border border-stone-800 bg-stone-950/70 py-1.5 pl-8 text-xs text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500/60"
                    />
                  </div>
                )}

                <ScrollableMenuArea className="min-h-0 flex-1">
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
                              allLibraries={display.allLibraries}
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
                            {categories.length > 0 && (
                              <div className="my-1 border-t border-stone-800/80" />
                            )}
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
                                  {singleActiveFilter
                                    ? singleActiveFilter.label
                                    : `${activeCount} active`}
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
                      {/* Filter categories submenu */}
                      {activeCategory === 'filters' && renderFilterCategoriesList()}

                      {/* Sort options list */}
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
                                    sort.onChange(
                                      sort.value,
                                      sort.direction === 'asc' ? 'desc' : 'asc'
                                    );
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

                      {/* Active category options body */}
                      {activeDescriptor &&
                        (activeDescriptor.searchableSubmenu ? (
                          renderSearchableValueList(activeDescriptor)
                        ) : activeDescriptor.multiSelect ? (
                          renderMultiSelectList(activeDescriptor)
                        ) : (
                          <div>
                            <FilterOptionList
                              options={activeDescriptor.options}
                              selectedValue={activeDescriptor.selectedSingleValue}
                              onSelect={(value, isSelected) => {
                                activeDescriptor.onSelectSingle?.(value, isSelected);
                                setOpen(false);
                              }}
                            />
                            {activeDescriptor.renderFooter?.(() => setOpen(false))}
                          </div>
                        ))}
                    </>
                  )}
                </ScrollableMenuArea>

                {/* Sticky Footer outside ScrollableMenuArea */}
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
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        )}
      </Popover.Root>
    </div>
  );
}
