import { Popover } from '@base-ui/react/popover';
import { ChevronDown, Filter, Search, SlidersHorizontal, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  LIBRARY_FILE_METADATA_LABELS,
  type LibraryFileMetadataFilter,
} from '../../lib/file-metadata-status';
import { useFloatingViewportPadding } from '../../lib/floating-viewport';
import {
  LIBRARY_ISSUE_LABELS,
  LIBRARY_RATING_LABELS,
  LIBRARY_TYPE_LABELS,
  type LibraryIssueFilter,
  type LibraryRatingFilter,
  type LibraryTypeFilter,
} from '../../lib/library-filters';
import { LIBRARY_MATCH_LABELS, type LibraryMatchFilter } from '../../lib/match-sources';
import {
  LIBRARY_ORGANIZATION_LABELS,
  type LibraryOrganizationFilter,
} from '../../lib/organization-status';
import { useLockWindowScrollOnKeyboard } from '../../lib/useLockWindowScrollOnKeyboard';
import { ClearableInput } from '../ui/ClearableInput';
import { ScrollableMenuArea } from '../ui/ScrollableMenuArea';
import { FilterOptionList } from './FilterOptionList';
import { buildFilterDescriptors } from './filter-popover/buildFilterDescriptors';
import {
  FilterCategoriesList,
  FilterCategoriesSearchBar,
} from './filter-popover/FilterCategoriesMenu';
import {
  MultiSelectOptionList,
  SearchableValueList,
  SortOptionList,
} from './filter-popover/FilterCategoryValues';
import { FilterPopoverHeader } from './filter-popover/FilterPopoverHeader';
import type {
  ActiveFilterChip,
  CategoryDescriptor,
  FilterCategory,
  FilterOptionCount,
  LibraryFilterPopoverProps,
  PopoverSubView,
} from './filter-popover/types';
import { ViewMenuRoot } from './filter-popover/ViewMenuRoot';
import { type FilterSearchCategoryInput, searchFilterCategories } from './libraryFilterSearch';

export {
  LIBRARY_FILE_METADATA_LABELS,
  LIBRARY_ISSUE_LABELS,
  LIBRARY_MATCH_LABELS,
  LIBRARY_ORGANIZATION_LABELS,
  LIBRARY_RATING_LABELS,
  LIBRARY_TYPE_LABELS,
  type FilterOptionCount,
  type LibraryFileMetadataFilter,
  type LibraryIssueFilter,
  type LibraryMatchFilter,
  type LibraryOrganizationFilter,
  type LibraryRatingFilter,
  type LibraryTypeFilter,
};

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

  const descriptors = useMemo<CategoryDescriptor[]>(
    () =>
      buildFilterDescriptors({
        authors,
        genres,
        tags,
        narrators,
        matchOptions,
        organizationOptions,
        fileMetadataOptions,
        codecOptions,
        issues,
        selectedAuthor,
        selectedGenre,
        selectedTag,
        selectedNarrator,
        selectedMatch,
        selectedOrganization,
        selectedFileMetadata,
        selectedCodecs,
        selectedIssue,
        isAdmin,
        isCheckingFileMetadata,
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
        selectedType,
        onSelectType,
        formatOptions,
        selectedFormat,
        onSelectFormat,
        ratingOptions,
        selectedRating,
        onSelectRating,
        myRatingOptions,
        selectedMyRating,
        onSelectMyRating,
      }),
    [
      authors,
      codecOptions,
      fileMetadataOptions,
      formatOptions,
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
      onSelectFormat,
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
      selectedFormat,
      selectedGenre,
      selectedIssue,
      selectedMatch,
      selectedMyRating,
      selectedNarrator,
      selectedOrganization,
      selectedRating,
      selectedStatus,
      selectedTag,
      selectedType,
      statusOptions,
      tags,
      typeOptions,
    ]
  );

  const categories = useMemo(() => descriptors.filter((d) => d.showInCategories), [descriptors]);

  const descriptorByKey = useMemo(
    () => new Map<FilterCategory, CategoryDescriptor>(descriptors.map((d) => [d.key, d])),
    [descriptors]
  );

  const activeFilters = useMemo<ActiveFilterChip[]>(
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

  const handleBack = () => {
    if (hasViewControls && activeCategory !== 'sort' && activeCategory !== 'filters') {
      setActiveCategory('filters');
    } else {
      setActiveCategory(null);
      setFilterQuery('');
    }
    setQuery('');
  };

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
  const closePopover = () => setOpen(false);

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
                closePopover();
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
                  <FilterPopoverHeader
                    activeCategory={activeCategory}
                    activeDescriptor={activeDescriptor}
                    sort={sort}
                    activeCount={activeCount}
                    onBack={handleBack}
                    onSortDirectionToggle={() => {
                      if (!sort) return;
                      sort.onChange(sort.value, sort.direction === 'asc' ? 'desc' : 'asc');
                      closePopover();
                    }}
                    onClearAll={() => {
                      onClearAll();
                      closePopover();
                    }}
                  />
                )}

                {isFilterMenuOpen && categories.length > 0 && (
                  <FilterCategoriesSearchBar
                    inputRef={filterSearchInputRef}
                    filterQuery={filterQuery}
                    onFilterQueryChange={setFilterQuery}
                  />
                )}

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
                      <ViewMenuRoot
                        display={display}
                        sort={sort}
                        activeSortOption={activeSortOption}
                        hasCategories={categories.length > 0}
                        activeCount={activeCount}
                        singleActiveFilter={singleActiveFilter}
                        onOpenSort={() => {
                          setActiveCategory('sort');
                          setQuery('');
                        }}
                        onOpenFilters={() => {
                          setActiveCategory('filters');
                          setQuery('');
                          setFilterQuery('');
                        }}
                      />
                    ) : (
                      categories.length > 0 && (
                        <FilterCategoriesList
                          categories={categories}
                          filterQuery={filterQuery}
                          filterSearchGroups={filterSearchGroups}
                          activeCount={activeCount}
                          onClearAll={onClearAll}
                          onSelectCategory={(cat, initialQuery) => {
                            setActiveCategory(cat);
                            setQuery(initialQuery);
                          }}
                          onClose={closePopover}
                        />
                      )
                    )
                  ) : (
                    <>
                      {activeCategory === 'filters' && (
                        <FilterCategoriesList
                          categories={categories}
                          filterQuery={filterQuery}
                          filterSearchGroups={filterSearchGroups}
                          activeCount={activeCount}
                          onClearAll={onClearAll}
                          onSelectCategory={(cat, initialQuery) => {
                            setActiveCategory(cat);
                            setQuery(initialQuery);
                          }}
                          onClose={closePopover}
                        />
                      )}

                      {activeCategory === 'sort' && sort && (
                        <SortOptionList sort={sort} onClose={closePopover} />
                      )}

                      {activeDescriptor &&
                        (activeDescriptor.searchableSubmenu ? (
                          <SearchableValueList
                            descriptor={activeDescriptor}
                            normalizedQuery={normalizedQuery}
                            onClose={closePopover}
                          />
                        ) : activeDescriptor.multiSelect ? (
                          <MultiSelectOptionList descriptor={activeDescriptor} />
                        ) : (
                          <div>
                            <FilterOptionList
                              options={activeDescriptor.options}
                              selectedValue={activeDescriptor.selectedSingleValue}
                              onSelect={(value, isSelected) => {
                                activeDescriptor.onSelectSingle?.(value, isSelected);
                                closePopover();
                              }}
                            />
                            {activeDescriptor.renderFooter?.(closePopover)}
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
                        closePopover();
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
