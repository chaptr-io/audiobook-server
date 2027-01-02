import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigationType, useSearchParams } from 'react-router-dom';
import {
  isValidLibraryFileMetadataFilter,
  type LibraryFileMetadataFilter,
} from '../../lib/file-metadata-status';
import {
  applyLibraryFiltersToSearchParams,
  extractLibraryFiltersFromSearchParams,
  formatLibraryCodecFilterParam,
  hasAnyPersistedLibraryFilters,
  hasExplicitLibraryFilterParams,
  isLibraryFilterQueryKey,
  isValidLibraryFormatFilter,
  isValidLibraryIssueFilter,
  isValidLibraryMyRatingFilter,
  isValidLibraryRatingFilter,
  isValidLibraryStatusFilter,
  isValidLibraryTypeFilter,
  type LibraryFormatFilter,
  type LibraryIssueFilter,
  type LibraryMyRatingFilter,
  type LibraryRatingFilter,
  type LibraryStatusFilter,
  type LibraryTypeFilter,
  loadPersistedLibraryFilters,
  normalizeLibraryCodecKey,
  parseLibraryCodecFilterParam,
  savePersistedLibraryFilters,
} from '../../lib/library-filters';
import { isValidLibraryMatchFilter, type LibraryMatchFilter } from '../../lib/match-sources';
import {
  isValidLibraryOrganizationFilter,
  type LibraryOrganizationFilter,
} from '../../lib/organization-status';
import {
  isValidLibrarySort,
  LIBRARY_SORT_DEFAULTS,
  type LibrarySort,
  type SortDirection,
} from '../../lib/sort';

const SECONDARY_FILTER_QUERY_KEYS = [
  'type',
  'format',
  'rating',
  'myRating',
  'author',
  'genre',
  'tag',
  'narrator',
  'matched',
  'organized',
  'file_meta',
  'codec',
  'issue',
] as const;

function readSavedSort(fieldKey: string, hideAuthor: boolean): LibrarySort {
  try {
    const saved = localStorage.getItem(fieldKey);
    const resolved =
      saved === 'duration_asc' ? 'duration' : isValidLibrarySort(saved) ? saved : 'title';
    if (hideAuthor && (resolved === 'author' || resolved === 'author_last_first')) {
      return 'title';
    }
    return resolved;
  } catch {
    return 'title';
  }
}

function readSavedSortDir(fieldKey: string, dirKey: string, hideAuthor: boolean): SortDirection {
  try {
    const savedField = localStorage.getItem(fieldKey);
    if (savedField === 'duration_asc') return 'asc';
    const field = isValidLibrarySort(savedField) ? savedField : 'title';
    if (hideAuthor && (field === 'author' || field === 'author_last_first')) {
      return LIBRARY_SORT_DEFAULTS.title;
    }
    const savedDir = localStorage.getItem(dirKey);
    if (savedDir === 'asc' || savedDir === 'desc') return savedDir;
    return LIBRARY_SORT_DEFAULTS[field];
  } catch {
    return 'asc';
  }
}

export interface UseLibraryFilterParamsOptions {
  libraryId: string | null;
  isAdmin: boolean;
  persistFilters: boolean;
  hideAuthorFilter: boolean;
  hideNarratorFilter: boolean;
  storageKeyPrefix: string;
}

export function useLibraryFilterParams({
  libraryId,
  isAdmin,
  persistFilters,
  hideAuthorFilter,
  hideNarratorFilter,
  storageKeyPrefix,
}: UseLibraryFilterParamsOptions) {
  const navigationType = useNavigationType();
  const [searchParams, setSearchParams] = useSearchParams();

  const sortFieldStorageKey = `${storageKeyPrefix}_sort_field`;
  const sortDirStorageKey = `${storageKeyPrefix}_sort_dir`;

  const [savedSort, setSavedSort] = useState<LibrarySort>(() =>
    readSavedSort(sortFieldStorageKey, hideAuthorFilter)
  );

  const [savedSortDir, setSavedSortDir] = useState<SortDirection>(() =>
    readSavedSortDir(sortFieldStorageKey, sortDirStorageKey, hideAuthorFilter)
  );

  useEffect(() => {
    setSavedSort(readSavedSort(sortFieldStorageKey, hideAuthorFilter));
    setSavedSortDir(readSavedSortDir(sortFieldStorageKey, sortDirStorageKey, hideAuthorFilter));
  }, [hideAuthorFilter, sortDirStorageKey, sortFieldStorageKey]);

  // Compute effective search params synchronously on initial entry for a library scope
  // so persisted filters (and persisted non-default sort) apply immediately without flashing,
  // while allowing subsequent Back/POP navigation to an empty URL to stay unfiltered / default title asc.
  // On in-app PUSH/REPLACE navigations to a bare library URL (e.g. clicking the Library nav link
  // while already on the library page), filters clear as requested while the user's saved sort is preserved.
  const restoredScopeRef = useRef<string | null>(null);
  const scopeKey = libraryId ?? '__default__';
  const isInitialScopeEntry = restoredScopeRef.current !== scopeKey;
  const effectiveSearchParams = useMemo(() => {
    let next = searchParams;
    if (isInitialScopeEntry && persistFilters && !hasExplicitLibraryFilterParams(next)) {
      const saved = loadPersistedLibraryFilters(libraryId, isAdmin);
      if (hasAnyPersistedLibraryFilters(saved)) {
        next = applyLibraryFiltersToSearchParams(next, saved, isAdmin);
      }
    }
    const shouldRestoreSavedSort = isInitialScopeEntry || navigationType !== 'POP';
    if (shouldRestoreSavedSort && !next.get('sort') && !next.get('dir')) {
      const effectiveSavedSort =
        hideAuthorFilter && (savedSort === 'author' || savedSort === 'author_last_first')
          ? 'title'
          : savedSort;
      if (effectiveSavedSort !== 'title' || savedSortDir !== LIBRARY_SORT_DEFAULTS.title) {
        next = new URLSearchParams(next);
        if (effectiveSavedSort !== 'title') {
          next.set('sort', effectiveSavedSort);
        }
        if (savedSortDir !== LIBRARY_SORT_DEFAULTS[effectiveSavedSort]) {
          next.set('dir', savedSortDir);
        }
      }
    }
    return next;
  }, [
    hideAuthorFilter,
    isAdmin,
    isInitialScopeEntry,
    libraryId,
    navigationType,
    persistFilters,
    savedSort,
    savedSortDir,
    searchParams,
  ]);

  // URL-synced filters & sort
  const typeParam = effectiveSearchParams.get('type');
  const selectedType: LibraryTypeFilter = isValidLibraryTypeFilter(typeParam) ? typeParam : 'all';
  const formatParam = effectiveSearchParams.get('format');
  const selectedFormat: LibraryFormatFilter = isValidLibraryFormatFilter(formatParam)
    ? formatParam
    : 'all';
  const ratingParam = effectiveSearchParams.get('rating');
  const selectedRating: LibraryRatingFilter = isValidLibraryRatingFilter(ratingParam)
    ? ratingParam
    : '';
  const myRatingParam = effectiveSearchParams.get('myRating');
  const selectedMyRating: LibraryMyRatingFilter = isValidLibraryMyRatingFilter(myRatingParam)
    ? myRatingParam
    : '';
  const selectedAuthor = hideAuthorFilter ? '' : (effectiveSearchParams.get('author') ?? '');
  const selectedTag = effectiveSearchParams.get('tag') ?? '';
  const selectedGenre = effectiveSearchParams.get('genre') ?? '';
  const selectedNarrator = hideNarratorFilter ? '' : (effectiveSearchParams.get('narrator') ?? '');
  const matchParam = effectiveSearchParams.get('matched');
  const selectedMatch: LibraryMatchFilter =
    isAdmin && isValidLibraryMatchFilter(matchParam) ? matchParam : '';
  const organizationParam = effectiveSearchParams.get('organized');
  const selectedOrganization: LibraryOrganizationFilter =
    isAdmin && isValidLibraryOrganizationFilter(organizationParam) ? organizationParam : '';
  const fileMetaParam = effectiveSearchParams.get('file_meta');
  const selectedFileMetadata: LibraryFileMetadataFilter =
    isAdmin && isValidLibraryFileMetadataFilter(fileMetaParam) ? fileMetaParam : '';
  const codecParam = effectiveSearchParams.get('codec');
  const selectedCodecs = useMemo(
    () => (isAdmin ? parseLibraryCodecFilterParam(codecParam) : []),
    [codecParam, isAdmin]
  );
  const issueParam = effectiveSearchParams.get('issue');
  const selectedIssue: LibraryIssueFilter =
    isValidLibraryIssueFilter(issueParam) && (isAdmin || issueParam === 'recent_upcoming')
      ? issueParam
      : '';
  const filterParam = effectiveSearchParams.get('filter');
  const statusFilter: LibraryStatusFilter = isValidLibraryStatusFilter(filterParam)
    ? filterParam
    : 'all';

  const sortParam = effectiveSearchParams.get('sort');
  const dirParam = effectiveSearchParams.get('dir');
  const explicitDir: SortDirection | null =
    dirParam === 'asc' || dirParam === 'desc' ? dirParam : null;

  let sort: LibrarySort;
  let sortDir: SortDirection;
  if (sortParam === 'duration_asc') {
    sort = 'duration';
    sortDir = explicitDir ?? 'asc';
  } else if (isValidLibrarySort(sortParam)) {
    sort = sortParam;
    sortDir = explicitDir ?? LIBRARY_SORT_DEFAULTS[sortParam];
  } else if (explicitDir) {
    sort = 'title';
    sortDir = explicitDir;
  } else {
    // Empty URL after initial scope entry means default title/asc so Browser Back pops cleanly
    sort = 'title';
    sortDir = LIBRARY_SORT_DEFAULTS.title;
  }

  if (hideAuthorFilter && (sort === 'author' || sort === 'author_last_first')) {
    sort = 'title';
    sortDir = explicitDir ?? LIBRARY_SORT_DEFAULTS.title;
  }

  // Sync restored persisted library filters/sort into the URL on initial entry for a scope;
  // on subsequent searchParams changes (including Back/POP), keep persisted filters in sync
  // without clobbering saved sort preferences on unsorted in-app navigations.
  useEffect(() => {
    const isInitialScope = restoredScopeRef.current !== scopeKey;
    restoredScopeRef.current = scopeKey;
    if (effectiveSearchParams !== searchParams) {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(effectiveSearchParams);
          if (!prev.has('groupSeries')) {
            next.delete('groupSeries');
          }
          return next;
        },
        { replace: true }
      );
      return;
    }
    if (!isInitialScope && persistFilters) {
      savePersistedLibraryFilters(
        libraryId,
        extractLibraryFiltersFromSearchParams(searchParams, isAdmin)
      );
    }
  }, [
    effectiveSearchParams,
    isAdmin,
    libraryId,
    persistFilters,
    scopeKey,
    searchParams,
    setSearchParams,
  ]);

  const updateQueryParams = useCallback(
    (updates: Record<string, string | null>) => {
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        let hasFilterKey = false;
        for (const [key, value] of Object.entries(updates)) {
          if (
            !value ||
            ((key === 'filter' || key === 'type' || key === 'format') && value === 'all')
          ) {
            next.delete(key);
          } else {
            next.set(key, value);
          }
          if (isLibraryFilterQueryKey(key)) {
            hasFilterKey = true;
          }
        }
        if (persistFilters && hasFilterKey) {
          savePersistedLibraryFilters(
            libraryId,
            extractLibraryFiltersFromSearchParams(next, isAdmin)
          );
        }
        return next;
      });
    },
    [isAdmin, libraryId, persistFilters, setSearchParams]
  );

  const updateQueryParam = useCallback(
    (key: string, value: string | null) => {
      updateQueryParams({ [key]: value });
    },
    [updateQueryParams]
  );

  const toggleCodecFilter = useCallback(
    (codec: string) => {
      const normalized = normalizeLibraryCodecKey(codec);
      const nextCodecs = selectedCodecs.includes(normalized)
        ? selectedCodecs.filter((c) => c !== normalized)
        : [...selectedCodecs, normalized];
      updateQueryParam('codec', formatLibraryCodecFilterParam(nextCodecs));
    },
    [selectedCodecs, updateQueryParam]
  );

  const clearCodecFilters = useCallback(() => {
    updateQueryParam('codec', null);
  }, [updateQueryParam]);

  const applyExclusiveManageFilters = useCallback(
    (updates: Record<string, string>) => {
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        next.delete('filter');
        next.delete('q');
        for (const key of SECONDARY_FILTER_QUERY_KEYS) {
          next.delete(key);
        }
        for (const [key, value] of Object.entries(updates)) {
          next.set(key, value);
        }
        if (persistFilters) {
          savePersistedLibraryFilters(
            libraryId,
            extractLibraryFiltersFromSearchParams(next, isAdmin)
          );
        }
        return next;
      });
    },
    [isAdmin, libraryId, persistFilters, setSearchParams]
  );

  const handleClearSecondaryFilters = useCallback(() => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      for (const key of SECONDARY_FILTER_QUERY_KEYS) {
        next.delete(key);
      }
      if (persistFilters) {
        savePersistedLibraryFilters(
          libraryId,
          extractLibraryFiltersFromSearchParams(next, isAdmin)
        );
      }
      return next;
    });
  }, [isAdmin, libraryId, persistFilters, setSearchParams]);

  const clearAllFilters = useCallback(() => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete('filter');
      for (const key of SECONDARY_FILTER_QUERY_KEYS) {
        next.delete(key);
      }
      if (persistFilters) {
        savePersistedLibraryFilters(
          libraryId,
          extractLibraryFiltersFromSearchParams(next, isAdmin)
        );
      }
      return next;
    });
  }, [isAdmin, libraryId, persistFilters, setSearchParams]);

  const handleSortChange = useCallback(
    (nextSort: LibrarySort, nextDir: SortDirection) => {
      setSavedSort(nextSort);
      setSavedSortDir(nextDir);
      try {
        localStorage.setItem(sortFieldStorageKey, nextSort);
        localStorage.setItem(sortDirStorageKey, nextDir);
      } catch {
        // ignore storage errors
      }

      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        if (nextSort === 'title' && nextDir === LIBRARY_SORT_DEFAULTS.title) {
          next.delete('sort');
          next.delete('dir');
        } else if (nextDir === LIBRARY_SORT_DEFAULTS[nextSort]) {
          next.set('sort', nextSort);
          next.delete('dir');
        } else {
          next.set('sort', nextSort);
          next.set('dir', nextDir);
        }
        return next;
      });
    },
    [setSearchParams, sortDirStorageKey, sortFieldStorageKey]
  );

  const handleColumnSort = useCallback(
    (field: LibrarySort) => {
      const effectiveField =
        field === 'author' && sort === 'author_last_first' ? 'author_last_first' : field;
      if (sort === effectiveField) {
        handleSortChange(effectiveField, sortDir === 'asc' ? 'desc' : 'asc');
      } else {
        handleSortChange(effectiveField, LIBRARY_SORT_DEFAULTS[effectiveField]);
      }
    },
    [handleSortChange, sort, sortDir]
  );

  const hasSecondaryFilters = Boolean(
    selectedType !== 'all' ||
    selectedFormat !== 'all' ||
    selectedRating ||
    selectedMyRating ||
    selectedAuthor ||
    selectedGenre ||
    selectedTag ||
    selectedNarrator ||
    selectedMatch ||
    selectedOrganization ||
    selectedFileMetadata ||
    selectedCodecs.length > 0 ||
    selectedIssue
  );

  return {
    selectedType,
    selectedFormat,
    selectedRating,
    selectedMyRating,
    selectedAuthor,
    selectedTag,
    selectedGenre,
    selectedNarrator,
    selectedMatch,
    selectedOrganization,
    selectedFileMetadata,
    selectedCodecs,
    selectedIssue,
    statusFilter,
    sort,
    sortDir,
    hasSecondaryFilters,
    updateQueryParam,
    updateQueryParams,
    toggleCodecFilter,
    clearCodecFilters,
    applyExclusiveManageFilters,
    handleClearSecondaryFilters,
    clearAllFilters,
    handleSortChange,
    handleColumnSort,
  };
}
