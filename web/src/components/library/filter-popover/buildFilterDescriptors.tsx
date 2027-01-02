import { Loader2, RefreshCw } from 'lucide-react';
import type { ReactNode } from 'react';
import {
  LIBRARY_FILE_METADATA_LABELS,
  type LibraryFileMetadataFilter,
} from '../../../lib/file-metadata-status';
import {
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
} from '../../../lib/library-filters';
import { LIBRARY_MATCH_LABELS, type LibraryMatchFilter } from '../../../lib/match-sources';
import {
  LIBRARY_ORGANIZATION_LABELS,
  type LibraryOrganizationFilter,
} from '../../../lib/organization-status';
import { formatAudioCodecLabel } from '../../../lib/series-metadata';
import type { CategoryDescriptor, FilterCategory, FilterOptionCount } from './types';

interface FileMetadataActionsFooterProps {
  uncheckedCount: number;
  isCheckingFileMetadata: boolean;
  onCheckFileMetadata: (onlyUnchecked: boolean) => void;
  onClose: () => void;
}

function FileMetadataActionsFooter({
  uncheckedCount,
  isCheckingFileMetadata,
  onCheckFileMetadata,
  onClose,
}: FileMetadataActionsFooterProps) {
  return (
    <div className="space-y-1.5 border-t border-stone-800/80 bg-stone-950/40 p-2.5">
      {uncheckedCount > 0 && (
        <button
          type="button"
          disabled={isCheckingFileMetadata}
          onClick={() => {
            onCheckFileMetadata(true);
            onClose();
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
          onClose();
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
  );
}

export interface BuildFilterDescriptorsInput {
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
  codecOptions: FilterOptionCount[];
  issues: Array<{ value: Exclude<LibraryIssueFilter, ''>; label: string; count: number }>;
  selectedAuthor: string;
  selectedGenre: string;
  selectedTag: string;
  selectedNarrator: string;
  selectedMatch: LibraryMatchFilter;
  selectedOrganization: LibraryOrganizationFilter;
  selectedFileMetadata: LibraryFileMetadataFilter;
  selectedCodecs: string[];
  selectedIssue: LibraryIssueFilter;
  isAdmin: boolean;
  isCheckingFileMetadata: boolean;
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
  selectedType: LibraryTypeFilter;
  onSelectType?: (value: LibraryTypeFilter) => void;
  formatOptions?: Array<{
    value: Exclude<LibraryFormatFilter, 'all'>;
    label: string;
    count: number;
  }>;
  selectedFormat: LibraryFormatFilter;
  onSelectFormat?: (value: LibraryFormatFilter) => void;
  ratingOptions?: Array<{ value: Exclude<LibraryRatingFilter, ''>; label: string; count: number }>;
  selectedRating: LibraryRatingFilter;
  onSelectRating?: (value: LibraryRatingFilter | null) => void;
  myRatingOptions?: Array<{
    value: Exclude<LibraryMyRatingFilter, ''>;
    label: string;
    count: number;
  }>;
  selectedMyRating: LibraryMyRatingFilter;
  onSelectMyRating?: (value: LibraryMyRatingFilter | null) => void;
}

export function buildFilterDescriptors({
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
}: BuildFilterDescriptorsInput): CategoryDescriptor[] {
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
      selectedSingleValue: config.selected && config.selected !== inactive ? config.selected : null,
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
  if (onSelectFormat && ((formatOptions && formatOptions.length > 1) || selectedFormat !== 'all')) {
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
  if (onSelectRating && ((ratingOptions && ratingOptions.length > 0) || Boolean(selectedRating))) {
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
      activeLabel: selectedOrganization ? LIBRARY_ORGANIZATION_LABELS[selectedOrganization] : null,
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
      activeLabel: selectedFileMetadata ? LIBRARY_FILE_METADATA_LABELS[selectedFileMetadata] : null,
      chipLabel: selectedFileMetadata
        ? `File: ${LIBRARY_FILE_METADATA_LABELS[selectedFileMetadata]}`
        : null,
      showInCategories: fileMetadataOptions.length > 0 || Boolean(selectedFileMetadata),
      onSelect: (val) => onSelectFileMetadata(val),
      onClear: () => onSelectFileMetadata(null),
      renderFooter:
        onCheckFileMetadata && totalFileMetaCount > 0
          ? (close) => (
              <FileMetadataActionsFooter
                uncheckedCount={uncheckedCount}
                isCheckingFileMetadata={isCheckingFileMetadata}
                onCheckFileMetadata={onCheckFileMetadata}
                onClose={close}
              />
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
}
