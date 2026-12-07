import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  Filter,
  FolderInput,
  FolderSync,
  Loader2,
  Settings2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { usePlayer } from '../../context/PlayerContext';
import { ApiError, api } from '../../lib/api';
import {
  DEFAULT_ORGANIZATION_CONFIG,
  normalizeDistinctTitleFiltersClient,
} from '../../lib/organizer-preview';
import { useModalBackHandler } from '../../lib/useModalBackHandler';
import type {
  BatchJob,
  BookSummary,
  LibrarySummary,
  OrganizeBookOverride,
  OrganizeBookPlanItem,
  OrganizeConflictBookRef,
  OrganizePlan,
  OrganizeRequestInput,
} from '../../types/api';
import type { DistinctTitleTestSample } from '../admin/DistinctTitleFiltersEditor';
import { OrganizeOptionsStrip, type PreviewFilter } from './organize/OrganizeOptionsStrip';
import { OrganizePlanItemRow } from './organize/OrganizePlanItemRow';
import { SmartTitleFiltersModal } from './SmartTitleFiltersModal';

export type OrganizeTarget =
  | { mode: 'library'; library: LibrarySummary }
  | {
      mode: 'series';
      seriesId: string;
      seriesName: string;
      libraryId?: string;
      initialIntent?: 'organize' | 'move';
    }
  | { mode: 'book'; book: BookSummary; initialIntent?: 'organize' | 'move' }
  | { mode: 'selection'; books: BookSummary[]; initialIntent?: 'organize' | 'move' };

interface OrganizeFilesModalProps {
  target: OrganizeTarget;
  libraries: LibrarySummary[];
  disableEscapeClose?: boolean;
  onClose: () => void;
  onEditLibrarySchema?: (library: LibrarySummary) => void;
  onLibraryUpdated?: (library: LibrarySummary) => void;
  onBooksChanged?: () => void;
  onStarted: (job: BatchJob) => void;
}

export function OrganizeFilesModal({
  target,
  libraries,
  disableEscapeClose = false,
  onClose,
  onEditLibrarySchema,
  onLibraryUpdated,
  onBooksChanged,
  onStarted,
}: OrganizeFilesModalProps) {
  const navigate = useNavigate();
  const player = usePlayer();
  const handleOpenConflictBook = useCallback(
    (bookId: string) => {
      onClose();
      navigate(`/books/${bookId}`);
    },
    [navigate, onClose]
  );

  const sourceLibraryId = useMemo<string | null>(() => {
    if (target.mode === 'library') {
      return target.library.id;
    }
    if (target.mode === 'book') {
      return target.book.libraryId ?? null;
    }
    if (target.mode === 'series') {
      return target.libraryId ?? null;
    }
    const libIds = new Set(target.books.map((b) => b.libraryId).filter(Boolean));
    return libIds.size === 1 ? Array.from(libIds)[0]! : null;
  }, [target]);

  const [selectedTargetLibraryId, setSelectedTargetLibraryId] = useState<string>(() => {
    if (target.mode !== 'library' && target.initialIntent === 'move') {
      const firstOther = libraries.find((l) => l.id !== sourceLibraryId);
      return firstOther?.id ?? '';
    }
    return '';
  });
  const [selectedTargetFolderId, setSelectedTargetFolderId] = useState<string>(() => {
    if (target.mode !== 'library' && target.initialIntent === 'move') {
      const firstOther = libraries.find((l) => l.id !== sourceLibraryId);
      return firstOther?.folders[0]?.id ?? '';
    }
    return '';
  });

  const selectedTargetLibrary = useMemo<LibrarySummary | null>(
    () =>
      selectedTargetLibraryId
        ? (libraries.find((l) => l.id === selectedTargetLibraryId) ?? null)
        : null,
    [libraries, selectedTargetLibraryId]
  );

  const singleLibrary = useMemo<LibrarySummary | null>(() => {
    if (selectedTargetLibrary) {
      return selectedTargetLibrary;
    }
    if (target.mode === 'library') {
      return libraries.find((l) => l.id === target.library.id) ?? target.library;
    }
    if (target.mode === 'book') {
      return target.book.libraryId
        ? (libraries.find((l) => l.id === target.book.libraryId) ?? null)
        : null;
    }
    if (target.mode === 'series') {
      return target.libraryId ? (libraries.find((l) => l.id === target.libraryId) ?? null) : null;
    }
    const libIds = new Set(target.books.map((b) => b.libraryId).filter(Boolean));
    if (libIds.size === 1) {
      const onlyId = Array.from(libIds)[0]!;
      return libraries.find((l) => l.id === onlyId) ?? null;
    }
    return null;
  }, [libraries, selectedTargetLibrary, target]);

  const baseOrgConfig = singleLibrary?.organization ?? DEFAULT_ORGANIZATION_CONFIG;
  const orgConfigKey = useMemo(() => JSON.stringify(baseOrgConfig), [baseOrgConfig]);
  const activeTitleFilterCount = useMemo(() => {
    const f = normalizeDistinctTitleFiltersClient(baseOrgConfig.distinctTitleFilters);
    return f.ignoredPhrases.length + f.extraGenreKeywords.length;
  }, [baseOrgConfig.distinctTitleFilters]);
  const [titleFiltersModalState, setTitleFiltersModalState] = useState<{
    libraryId: string;
    fallbackLibrary: LibrarySummary;
    testSample?: DistinctTitleTestSample;
  } | null>(null);
  const showTitleFiltersModal = titleFiltersModalState !== null;
  const activeTitleFiltersLibrary = useMemo(() => {
    if (!titleFiltersModalState) return null;
    return (
      libraries.find((l) => l.id === titleFiltersModalState.libraryId) ??
      titleFiltersModalState.fallbackLibrary
    );
  }, [libraries, titleFiltersModalState]);

  const [renameAudioFiles, setRenameAudioFiles] = useState<boolean>(baseOrgConfig.renameAudioFiles);
  const [cleanEmptyFolders, setCleanEmptyFolders] = useState<boolean>(
    baseOrgConfig.cleanEmptyFolders
  );
  const [overridesDirty, setOverridesDirty] = useState(false);

  // Sync checkbox defaults when the underlying library schema is edited while modal stays open
  useEffect(() => {
    if (!overridesDirty) {
      setRenameAudioFiles(baseOrgConfig.renameAudioFiles);
      setCleanEmptyFolders(baseOrgConfig.cleanEmptyFolders);
    }
  }, [baseOrgConfig.cleanEmptyFolders, baseOrgConfig.renameAudioFiles, overridesDirty]);

  const [plan, setPlan] = useState<OrganizePlan | null>(null);
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<PreviewFilter>('changes');
  const [searchQuery, setSearchQuery] = useState('');
  const [checkedBookIds, setCheckedBookIds] = useState<Set<string>>(() => new Set());
  const [expandedTrackBookIds, setExpandedTrackBookIds] = useState<Set<string>>(() => new Set());

  // Manual path & filename overrides keyed by bookId
  const [bookOverrides, setBookOverrides] = useState<Record<string, OrganizeBookOverride>>({});
  const [editingBookId, setEditingBookId] = useState<string | null>(null);
  const [applyingEditor, setApplyingEditor] = useState(false);
  const [pinningBookId, setPinningBookId] = useState<string | null>(null);

  const hasLoadedOnceRef = useRef(false);
  const prevMovableIdsRef = useRef<Set<string>>(new Set());
  const skipNextEffectPreviewRef = useRef(false);

  const manualOverrideCount = useMemo(() => Object.keys(bookOverrides).length, [bookOverrides]);

  const buildRequestPayload = useCallback(
    (
      overridesParam: Record<string, OrganizeBookOverride> = bookOverrides
    ): OrganizeRequestInput => {
      const options =
        singleLibrary || overridesDirty
          ? {
              renameAudioFiles,
              cleanEmptyFolders,
            }
          : undefined;

      const activeOverrides = Object.keys(overridesParam).length > 0 ? overridesParam : undefined;
      const targetLocationParams = selectedTargetLibraryId
        ? {
            targetLibraryId: selectedTargetLibraryId,
            ...(selectedTargetFolderId ? { targetFolderId: selectedTargetFolderId } : {}),
          }
        : {};

      if (target.mode === 'library') {
        return {
          scope: 'library',
          libraryId: target.library.id,
          options,
          bookOverrides: activeOverrides,
        };
      }
      if (target.mode === 'series') {
        return {
          scope: 'series',
          seriesId: target.seriesId,
          libraryId: target.libraryId,
          ...targetLocationParams,
          options,
          bookOverrides: activeOverrides,
        };
      }
      if (target.mode === 'book') {
        return {
          scope: 'book',
          bookId: target.book.id,
          ...targetLocationParams,
          options,
          bookOverrides: activeOverrides,
        };
      }
      return {
        scope: 'books',
        bookIds: target.books.map((b) => b.id),
        ...targetLocationParams,
        options,
        bookOverrides: activeOverrides,
      };
    },
    [
      bookOverrides,
      cleanEmptyFolders,
      overridesDirty,
      renameAudioFiles,
      selectedTargetFolderId,
      selectedTargetLibraryId,
      singleLibrary,
      target,
    ]
  );

  const applyPreviewResult = useCallback(
    (result: OrganizePlan) => {
      setPlan(result);

      const movableIds = result.items.filter((i) => i.status === 'move').map((i) => i.bookId);
      const movableSet = new Set(movableIds);

      if (!hasLoadedOnceRef.current) {
        setCheckedBookIds(movableSet);
      } else {
        // Keep previously unchecked books unchecked, while auto-checking newly movable books
        const prevMovable = prevMovableIdsRef.current;
        setCheckedBookIds((prevChecked) => {
          const next = new Set<string>();
          for (const id of movableIds) {
            if (!prevMovable.has(id) || prevChecked.has(id)) {
              next.add(id);
            }
          }
          return next;
        });
      }
      prevMovableIdsRef.current = movableSet;

      // Auto-expand track diffs for single-book mode, track-only renames, or manual track overrides
      setExpandedTrackBookIds((prevExpanded) => {
        const next = new Set(hasLoadedOnceRef.current ? prevExpanded : []);
        for (const item of result.items) {
          if (
            (target.mode === 'book' && item.tracks.some((t) => t.changed)) ||
            (!item.folderChanged && item.trackRenameCount > 0) ||
            item.tracks.some((t) => t.hasManualOverride)
          ) {
            next.add(item.bookId);
          }
        }
        return next;
      });

      const pickDefaultTab = (): PreviewFilter => {
        if (result.willMoveCount > 0) return 'changes';
        if (result.conflictCount > 0) return 'conflicts';
        if (result.pinnedCount > 0 && result.totalBooks === result.pinnedCount) return 'pinned';
        return 'all';
      };

      if (!hasLoadedOnceRef.current) {
        hasLoadedOnceRef.current = true;
        setFilter(pickDefaultTab());
      } else {
        // Keep current tab unless it just became empty (e.g., resolved last conflict or pinned last book)
        setFilter((cur) => {
          if (cur === 'conflicts' && result.conflictCount + result.skippedCount === 0) {
            return pickDefaultTab();
          }
          if (cur === 'pinned' && result.pinnedCount === 0) {
            return pickDefaultTab();
          }
          if (cur === 'unchanged' && result.unchangedCount === 0) {
            return pickDefaultTab();
          }
          return cur;
        });
      }
    },
    [target.mode]
  );

  const loadPreview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await api.previewOrganize(buildRequestPayload());
      applyPreviewResult(result);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to generate organization preview');
      setPlan(null);
    } finally {
      setLoading(false);
    }
  }, [applyPreviewResult, buildRequestPayload]);

  useEffect(() => {
    if (skipNextEffectPreviewRef.current) {
      skipNextEffectPreviewRef.current = false;
      return;
    }
    void loadPreview();
  }, [loadPreview, orgConfigKey]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || starting || disableEscapeClose || showTitleFiltersModal) return;
      if (editingBookId !== null) {
        if (!applyingEditor) {
          e.preventDefault();
          setEditingBookId(null);
        }
        return;
      }
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [applyingEditor, disableEscapeClose, editingBookId, onClose, showTitleFiltersModal, starting]);

  useModalBackHandler(onClose, { canClose: () => !starting });

  const sampleTestBook = useMemo(() => {
    if (target.mode === 'book') {
      return {
        title: target.book.title,
        series: target.book.series,
        bookNumber: target.book.seriesIndex,
      };
    }
    const firstCandidate =
      plan?.items.find((item) => item.status === 'move') ?? plan?.items[0] ?? null;
    if (firstCandidate) {
      return {
        title: firstCandidate.title,
        series: firstCandidate.series,
        bookNumber: firstCandidate.seriesIndex,
      };
    }
    if (target.mode === 'selection' && target.books[0]) {
      return {
        title: target.books[0].title,
        series: target.books[0].series,
        bookNumber: target.books[0].seriesIndex,
      };
    }
    return undefined;
  }, [plan, target]);

  const libraryNameById = useMemo(() => new Map(libraries.map((l) => [l.id, l.name])), [libraries]);

  const isCrossLibraryMove = useMemo(() => {
    if (selectedTargetLibraryId && selectedTargetLibraryId !== sourceLibraryId) {
      return true;
    }
    return Boolean(plan?.items.some((item) => item.libraryChanged));
  }, [plan, selectedTargetLibraryId, sourceLibraryId]);

  const handleChangeTargetLibrary = (nextLibId: string) => {
    const nextLib = nextLibId ? libraries.find((l) => l.id === nextLibId) : undefined;
    setSelectedTargetLibraryId(nextLibId);
    setSelectedTargetFolderId(nextLib?.folders[0]?.id ?? '');
    setEditingBookId(null);
    setBookOverrides({});
    setOverridesDirty(false);
  };

  const handleChangeTargetFolder = (nextFolderId: string) => {
    setSelectedTargetFolderId(nextFolderId);
    setEditingBookId(null);
    setBookOverrides({});
  };

  const scopeTitle = useMemo(() => {
    let base: string;
    if (target.mode === 'library') base = `Library: ${singleLibrary?.name ?? target.library.name}`;
    else if (target.mode === 'series') base = `Series: ${target.seriesName}`;
    else if (target.mode === 'book') base = `Book: ${target.book.title}`;
    else base = `${target.books.length} Selected ${target.books.length === 1 ? 'Book' : 'Books'}`;

    if (selectedTargetLibrary && selectedTargetLibrary.id !== sourceLibraryId) {
      return `${base} → ${selectedTargetLibrary.name}`;
    }
    return base;
  }, [selectedTargetLibrary, singleLibrary?.name, sourceLibraryId, target]);

  const movableItems = useMemo(
    () => (plan?.items ?? []).filter((item) => item.status === 'move'),
    [plan]
  );

  const selectedMovableCount = useMemo(
    () => movableItems.filter((item) => checkedBookIds.has(item.bookId)).length,
    [checkedBookIds, movableItems]
  );

  const sharedConflictBlockers = useMemo(() => {
    if (!plan) return [];
    const byId = new Map<string, { book: OrganizeConflictBookRef; count: number }>();
    for (const item of plan.items) {
      if (item.status !== 'conflict' || !item.conflictBook) continue;
      const existing = byId.get(item.conflictBook.id);
      if (existing) {
        existing.count += 1;
      } else {
        byId.set(item.conflictBook.id, { book: item.conflictBook, count: 1 });
      }
    }
    return [...byId.values()].filter((entry) => entry.count >= 2).sort((a, b) => b.count - a.count);
  }, [plan]);

  const filteredItems = useMemo(() => {
    const all = plan?.items ?? [];
    const q = searchQuery.trim().toLowerCase();
    return all.filter((item) => {
      if (filter === 'changes' && item.status !== 'move') return false;
      if (filter === 'conflicts' && item.status !== 'conflict' && item.status !== 'skipped') {
        return false;
      }
      if (filter === 'pinned' && item.status !== 'pinned') return false;
      if (filter === 'unchanged' && item.status !== 'unchanged') return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        (item.author?.toLowerCase().includes(q) ?? false) ||
        (item.series?.toLowerCase().includes(q) ?? false) ||
        item.currentRelativePath.toLowerCase().includes(q) ||
        item.targetRelativePath.toLowerCase().includes(q) ||
        item.schemaTargetRelativePath.toLowerCase().includes(q)
      );
    });
  }, [filter, plan, searchQuery]);

  const handleTogglePin = async (item: OrganizeBookPlanItem, nextPinned: boolean) => {
    setPinningBookId(item.bookId);
    setError(null);
    try {
      await api.setOrganizePathPinned(item.bookId, nextPinned);
      onBooksChanged?.();
      if (editingBookId === item.bookId) {
        setEditingBookId(null);
      }
      if (item.bookId in bookOverrides) {
        setBookOverrides((prev) => {
          const next = { ...prev };
          delete next[item.bookId];
          return next;
        });
      } else {
        await loadPreview();
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to update pinned path status');
    } finally {
      setPinningBookId(null);
    }
  };

  const handleApplyEditor = async (
    item: OrganizeBookPlanItem,
    nextOverride: OrganizeBookOverride
  ) => {
    if (applyingEditor) return;

    const pinPath = nextOverride.pinPath ?? true;
    const nextOverrides: Record<string, OrganizeBookOverride> = {
      ...bookOverrides,
      [item.bookId]: nextOverride,
    };

    setApplyingEditor(true);
    setError(null);
    try {
      // Let the server authoritatively evaluate folder + track templates for this override
      const previewResult = await api.previewOrganize(buildRequestPayload(nextOverrides));
      const updatedItem = previewResult.items.find((i) => i.bookId === item.bookId);

      // If no folder move or audio file rename is needed on disk, persist pin/unpin directly in place
      if (updatedItem && (updatedItem.status === 'unchanged' || updatedItem.status === 'pinned')) {
        if (pinPath !== updatedItem.isPathPinned) {
          await api.setOrganizePathPinned(item.bookId, pinPath);
          onBooksChanged?.();
        }

        const cleanedOverrides = { ...bookOverrides };
        const hadExistingOverride = item.bookId in cleanedOverrides;
        delete cleanedOverrides[item.bookId];

        const refreshed = await api.previewOrganize(buildRequestPayload(cleanedOverrides));
        setEditingBookId(null);
        applyPreviewResult(refreshed);
        if (hadExistingOverride) {
          skipNextEffectPreviewRef.current = true;
          setBookOverrides(cleanedOverrides);
        }
        return;
      }

      // Otherwise keep the manual override for preview/execution (move or conflict)
      setEditingBookId(null);
      applyPreviewResult(previewResult);
      skipNextEffectPreviewRef.current = true;
      setBookOverrides(nextOverrides);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to apply manual path');
    } finally {
      setApplyingEditor(false);
    }
  };

  const handleResetBookOverride = (bookId: string) => {
    if (editingBookId === bookId) {
      setEditingBookId(null);
    }
    setBookOverrides((prev) => {
      if (!(bookId in prev)) return prev;
      const next = { ...prev };
      delete next[bookId];
      return next;
    });
  };

  const handleClearAllOverrides = () => {
    setEditingBookId(null);
    setBookOverrides({});
  };

  const toggleBookChecked = (bookId: string) => {
    setCheckedBookIds((prev) => {
      const next = new Set(prev);
      if (next.has(bookId)) next.delete(bookId);
      else next.add(bookId);
      return next;
    });
  };

  const toggleAllMovable = () => {
    if (selectedMovableCount === movableItems.length) {
      setCheckedBookIds(new Set());
    } else {
      setCheckedBookIds(new Set(movableItems.map((i) => i.bookId)));
    }
  };

  const toggleTracksExpanded = (bookId: string) => {
    setExpandedTrackBookIds((prev) => {
      const next = new Set(prev);
      if (next.has(bookId)) next.delete(bookId);
      else next.add(bookId);
      return next;
    });
  };

  const handleOpenItemTitleFilters = useCallback(
    (library: LibrarySummary, item: OrganizeBookPlanItem) => {
      setTitleFiltersModalState({
        libraryId: library.id,
        fallbackLibrary: library,
        testSample: {
          title: item.title,
          series: item.series,
          bookNumber: item.seriesIndex,
        },
      });
    },
    []
  );

  const handleExecute = async () => {
    if (!plan || selectedMovableCount === 0) return;
    setStarting(true);
    setError(null);
    try {
      const targetBookIds =
        selectedMovableCount < movableItems.length
          ? checkedBookIds
          : new Set(movableItems.map((i) => i.bookId));
      if (player.book && targetBookIds.has(player.book.id)) {
        player.closePlayer();
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
      const payload = buildRequestPayload();
      const job = await api.executeOrganize({
        ...payload,
        selectedBookIds:
          selectedMovableCount < movableItems.length ? Array.from(checkedBookIds) : undefined,
      });
      onStarted(job);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to start file organization');
    } finally {
      setStarting(false);
    }
  };

  return (
    <>
      <div
        role="dialog"
        aria-modal="true"
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
        onClick={() => !starting && !showTitleFiltersModal && onClose()}
      >
        <div
          className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-stone-800 bg-stone-950 shadow-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2.5 border-b border-stone-800 px-5 py-4 sm:flex sm:items-start sm:justify-between sm:gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <div
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ring-1 ${
                  isCrossLibraryMove
                    ? 'bg-emerald-500/15 text-emerald-400 ring-emerald-500/30'
                    : 'bg-amber-500/15 text-amber-400 ring-amber-500/30'
                }`}
              >
                {isCrossLibraryMove ? (
                  <FolderInput className="h-4.5 w-4.5" />
                ) : (
                  <FolderSync className="h-4.5 w-4.5" />
                )}
              </div>
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-stone-100">
                  {isCrossLibraryMove ? 'Move to Library' : 'Organize Files on Disk'}
                </h2>
                <p className="truncate text-xs text-stone-400" title={scopeTitle}>
                  {scopeTitle}
                </p>
              </div>
            </div>

            <div className="contents sm:flex sm:shrink-0 sm:items-center sm:gap-1.5">
              {singleLibrary && (
                <div className="col-span-2 row-start-2 flex flex-wrap items-center gap-1.5 sm:contents">
                  <button
                    type="button"
                    disabled={starting}
                    onClick={() =>
                      setTitleFiltersModalState({
                        libraryId: singleLibrary.id,
                        fallbackLibrary: singleLibrary,
                        testSample: sampleTestBook,
                      })
                    }
                    title="Edit this library's smart title filters (ignored phrases & genre keywords)"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1.5 text-[11px] font-medium text-stone-200 transition hover:border-amber-500/40 hover:text-amber-300 disabled:opacity-50"
                  >
                    <Filter className="h-3.5 w-3.5 text-amber-400" />
                    Title Filters
                    {activeTitleFilterCount > 0 && (
                      <span className="rounded-full bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-amber-300">
                        {activeTitleFilterCount}
                      </span>
                    )}
                  </button>
                  {onEditLibrarySchema && (
                    <button
                      type="button"
                      disabled={starting}
                      onClick={() => onEditLibrarySchema(singleLibrary)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1.5 text-[11px] font-medium text-stone-200 transition hover:border-amber-500/40 hover:text-amber-300 disabled:opacity-50"
                    >
                      <Settings2 className="h-3.5 w-3.5 text-amber-400" />
                      Edit Schema
                    </button>
                  )}
                </div>
              )}
              <button
                type="button"
                disabled={starting}
                onClick={onClose}
                aria-label="Close"
                className="col-start-2 row-start-1 self-start rounded-lg p-1.5 text-stone-400 hover:bg-stone-800 hover:text-stone-100 disabled:opacity-50 sm:self-auto"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
          </div>

          {/* Scrollable Content (Options & Book List) */}
          <div className="min-h-0 flex-1 overflow-y-auto">
            <OrganizeOptionsStrip
              showTargetLibraryPicker={target.mode !== 'library' && libraries.length > 1}
              libraries={libraries}
              sourceLibraryId={sourceLibraryId}
              selectedTargetLibraryId={selectedTargetLibraryId}
              selectedTargetLibrary={selectedTargetLibrary}
              selectedTargetFolderId={selectedTargetFolderId}
              onChangeTargetLibrary={handleChangeTargetLibrary}
              onChangeTargetFolder={handleChangeTargetFolder}
              renameAudioFiles={renameAudioFiles}
              cleanEmptyFolders={cleanEmptyFolders}
              onChangeRenameAudioFiles={(checked) => {
                setOverridesDirty(true);
                setRenameAudioFiles(checked);
              }}
              onChangeCleanEmptyFolders={(checked) => {
                setOverridesDirty(true);
                setCleanEmptyFolders(checked);
              }}
              manualOverrideCount={manualOverrideCount}
              onClearAllOverrides={handleClearAllOverrides}
              loading={loading}
              starting={starting}
              onRefreshPreview={() => void loadPreview()}
              plan={plan}
              filter={filter}
              onChangeFilter={setFilter}
              searchQuery={searchQuery}
              onChangeSearchQuery={setSearchQuery}
            />

            {/* Body */}
            <div className="px-4 py-3 sm:px-5 sm:py-4">
              {error && (
                <div className="mb-4 flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-300">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              {loading ? (
                <div className="flex h-48 flex-col items-center justify-center gap-2.5 text-xs text-stone-400">
                  <Loader2 className="h-6 w-6 animate-spin text-amber-400" />
                  <span>Calculating dry-run file layout…</span>
                </div>
              ) : !plan ? null : plan.totalBooks === 0 ? (
                <div className="flex h-40 flex-col items-center justify-center text-center text-xs text-stone-400">
                  No active audiobooks found for this selection.
                </div>
              ) : filteredItems.length === 0 ? (
                <div className="flex h-40 flex-col items-center justify-center gap-2 text-center">
                  {filter === 'changes' && plan.willMoveCount === 0 && plan.conflictCount === 0 ? (
                    <>
                      <CheckCircle2 className="h-8 w-8 text-emerald-400" />
                      <p className="text-sm font-semibold text-stone-200">
                        Everything is already organized
                      </p>
                      <p className="max-w-sm text-xs text-stone-400">
                        {plan.pinnedCount > 0 ? (
                          <>
                            {plan.unchangedCount}{' '}
                            {plan.unchangedCount === 1 ? 'book matches' : 'books match'} the library
                            schema and {plan.pinnedCount}{' '}
                            {plan.pinnedCount === 1
                              ? 'has a pinned custom path'
                              : 'have pinned custom paths'}
                            .
                          </>
                        ) : (
                          <>
                            All {plan.unchangedCount}{' '}
                            {plan.unchangedCount === 1 ? 'audiobook matches' : 'audiobooks match'}{' '}
                            this library&apos;s organization schema.
                          </>
                        )}
                      </p>
                    </>
                  ) : (
                    <p className="text-xs text-stone-500">
                      No audiobooks match the current filter.
                    </p>
                  )}
                </div>
              ) : (
                <div className="space-y-2.5">
                  {movableItems.length > 1 && (filter === 'changes' || filter === 'all') && (
                    <div className="flex items-center justify-between pb-1 text-[11px] text-stone-400">
                      <button
                        type="button"
                        onClick={toggleAllMovable}
                        className="font-medium text-amber-400 transition hover:text-amber-300"
                      >
                        {selectedMovableCount === movableItems.length
                          ? `Deselect all (${movableItems.length})`
                          : `Select all movable (${movableItems.length})`}
                      </button>
                      <span>
                        {selectedMovableCount} of {movableItems.length} selected
                      </span>
                    </div>
                  )}

                  {sharedConflictBlockers.length > 0 &&
                    (filter === 'conflicts' || filter === 'all') && (
                      <div className="space-y-2">
                        {sharedConflictBlockers.map(({ book, count }) => (
                          <div
                            key={book.id}
                            className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-rose-500/35 bg-rose-950/30 px-3.5 py-2.5 text-xs text-rose-200"
                          >
                            <div className="flex min-w-0 flex-1 items-start gap-2">
                              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                              <div className="min-w-0 space-y-0.5">
                                <p className="font-medium text-rose-100">
                                  {count} books are blocked by &ldquo;{book.title}&rdquo;
                                </p>
                                <p className="break-words text-[11px] text-rose-200/80">
                                  {book.missing
                                    ? `Missing book at "${book.relativePath}" reserves this path — prune missing books first.`
                                    : book.relation === 'ancestor'
                                      ? `Their target paths are inside "${book.title}"'s folder (${book.relativePath}). Organize or move "${book.title}" into its own subfolder first.`
                                      : `Folder "${book.relativePath}" overlaps with these target paths.`}
                                </p>
                              </div>
                            </div>
                            {!book.missing && (
                              <button
                                type="button"
                                onClick={() => handleOpenConflictBook(book.id)}
                                className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-lg border border-rose-400/40 bg-rose-500/15 px-3 py-1.5 text-[11px] font-medium text-rose-100 transition hover:bg-rose-500/25"
                              >
                                <ExternalLink className="h-3.5 w-3.5" />
                                Open &ldquo;{book.title}&rdquo;
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}

                  {filteredItems.map((item) => {
                    const itemLibrary =
                      libraries.find((l) => l.id === item.targetLibraryId) ??
                      libraries.find((l) => l.id === item.libraryId) ??
                      singleLibrary;

                    return (
                      <OrganizePlanItemRow
                        key={item.bookId}
                        item={item}
                        isChecked={item.status === 'move' && checkedBookIds.has(item.bookId)}
                        tracksExpanded={expandedTrackBookIds.has(item.bookId)}
                        isEditing={editingBookId === item.bookId}
                        isPinning={pinningBookId === item.bookId}
                        loading={loading}
                        starting={starting}
                        applyingEditor={applyingEditor}
                        renameAudioFiles={renameAudioFiles}
                        existingOverride={bookOverrides[item.bookId]}
                        itemLibrary={itemLibrary}
                        libraryNameById={libraryNameById}
                        onToggleChecked={toggleBookChecked}
                        onToggleTracksExpanded={toggleTracksExpanded}
                        onStartEdit={setEditingBookId}
                        onCancelEdit={() => setEditingBookId(null)}
                        onApplyOverride={handleApplyEditor}
                        onResetOverride={handleResetBookOverride}
                        onTogglePin={(targetItem, nextPinned) =>
                          void handleTogglePin(targetItem, nextPinned)
                        }
                        onOpenTitleFilters={handleOpenItemTitleFilters}
                        onOpenConflictBook={handleOpenConflictBook}
                      />
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Footer */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-stone-800 bg-stone-950/80 px-5 py-3.5">
            <p className="text-[11px] text-stone-500">
              Database paths, listening progress, bookmarks, and covers are updated automatically —
              no re-scan required.
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={starting}
                onClick={onClose}
                className="rounded-xl border border-stone-700 bg-stone-900 px-4 py-2 text-xs font-medium text-stone-300 transition hover:bg-stone-800 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={loading || starting || selectedMovableCount === 0}
                onClick={() => void handleExecute()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-45"
              >
                {starting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : isCrossLibraryMove ? (
                  <FolderInput className="h-3.5 w-3.5" />
                ) : (
                  <FolderSync className="h-3.5 w-3.5" />
                )}
                {starting
                  ? 'Starting…'
                  : selectedMovableCount === 0
                    ? isCrossLibraryMove
                      ? 'Nothing to Move'
                      : 'Nothing to Organize'
                    : isCrossLibraryMove && selectedTargetLibrary
                      ? `Move ${selectedMovableCount} ${selectedMovableCount === 1 ? 'Book' : 'Books'} to ${selectedTargetLibrary.name}`
                      : isCrossLibraryMove
                        ? `Move ${selectedMovableCount} ${selectedMovableCount === 1 ? 'Book' : 'Books'}`
                        : `Organize ${selectedMovableCount} ${selectedMovableCount === 1 ? 'Book' : 'Books'}`}
              </button>
            </div>
          </div>
        </div>
      </div>

      {titleFiltersModalState && activeTitleFiltersLibrary && (
        <SmartTitleFiltersModal
          library={activeTitleFiltersLibrary}
          initialTestSample={titleFiltersModalState.testSample}
          onClose={() => setTitleFiltersModalState(null)}
          onSaved={(updated) => {
            setTitleFiltersModalState(null);
            if (onLibraryUpdated) {
              onLibraryUpdated(updated);
            } else {
              void loadPreview();
            }
          }}
        />
      )}
    </>
  );
}
