import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FileAudio,
  Filter,
  FolderInput,
  FolderSync,
  Loader2,
  Pencil,
  Pin,
  PinOff,
  RefreshCw,
  RotateCcw,
  Search,
  Settings2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { usePlayer } from '../../context/PlayerContext';
import { ApiError, api } from '../../lib/api';
import {
  DEFAULT_ORGANIZATION_CONFIG,
  normalizeDistinctTitleFiltersClient,
  splitFilenameStemExt,
  validateManualFolderPathClient,
  validateManualTrackStemClient,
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
import { ClearableInput } from '../ui/ClearableInput';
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

type PreviewFilter = 'changes' | 'conflicts' | 'pinned' | 'unchanged' | 'all';

function formatDisplayFolderPath(
  folderFullPath: string | null | undefined,
  relativePath: string
): string {
  const trimmedFolder = folderFullPath?.replace(/[\\/]+$/, '') ?? '';
  const folderName = trimmedFolder ? (trimmedFolder.split(/[\\/]/).pop() ?? '') : '';
  if (!folderName) return relativePath;
  const rel = relativePath.replace(/^[\\/]+/, '');
  return rel ? `${folderName}/${rel}` : folderName;
}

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

function normalizeManualFolderDraft(raw: string): string {
  return raw
    .trim()
    .replace(/\\/g, '/')
    .replace(/\/+$/, '')
    .split('/')
    .map((seg) => seg.trim())
    .join('/');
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
  const [draftFolderPath, setDraftFolderPath] = useState('');
  const [draftTrackStems, setDraftTrackStems] = useState<Record<string, string>>({});
  const [draftPinPath, setDraftPinPath] = useState(true);
  const [draftTracksExpanded, setDraftTracksExpanded] = useState(false);
  const [applyingEditor, setApplyingEditor] = useState(false);
  const [pinningBookId, setPinningBookId] = useState<string | null>(null);

  const hasLoadedOnceRef = useRef(false);
  const prevMovableIdsRef = useRef<Set<string>>(new Set());
  const skipNextEffectPreviewRef = useRef(false);
  const folderTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  useLayoutEffect(() => {
    const el = folderTextareaRef.current;
    if (!el) return;
    const syncHeight = () => {
      el.style.height = 'auto';
      el.style.height = `${el.scrollHeight}px`;
    };
    syncHeight();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(syncHeight);
    observer.observe(el);
    return () => observer.disconnect();
  }, [editingBookId, draftFolderPath]);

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

  const editingItem = useMemo(
    () => (editingBookId ? (plan?.items.find((i) => i.bookId === editingBookId) ?? null) : null),
    [editingBookId, plan]
  );

  const openEditorForBook = (item: OrganizeBookPlanItem) => {
    const existing = bookOverrides[item.bookId];
    let initialFolder: string;
    if (existing?.targetRelativePath !== undefined) {
      initialFolder = existing.targetRelativePath;
    } else if (item.currentPathKind === 'file' && item.status === 'pinned') {
      initialFolder =
        item.schemaTargetRelativePath || splitFilenameStemExt(item.currentRelativePath).stem;
    } else {
      initialFolder =
        item.targetRelativePath || item.schemaTargetRelativePath || item.currentRelativePath;
    }

    const initialStems: Record<string, string> = {};
    if (existing?.trackFilenames) {
      for (const [trackId, filename] of Object.entries(existing.trackFilenames)) {
        initialStems[trackId] = splitFilenameStemExt(filename).stem;
      }
    }

    setDraftFolderPath(initialFolder);
    setDraftTrackStems(initialStems);
    setDraftPinPath(existing?.pinPath !== undefined ? existing.pinPath : true);
    setDraftTracksExpanded(item.tracks.length === 1 || Object.keys(initialStems).length > 0);
    setEditingBookId(item.bookId);
  };

  // Client-side validation for active inline editor
  const draftValidation = useMemo(() => {
    if (!editingItem) {
      return {
        folderError: null as string | null,
        trackErrors: {} as Record<string, string>,
        duplicateTrackError: null as string | null,
        hasErrors: false,
        customTrackCount: 0,
        folderMatchesCurrent: false,
      };
    }

    const folderError = validateManualFolderPathClient(draftFolderPath);
    const trackErrors: Record<string, string> = {};
    let customTrackCount = 0;

    const normalizedFolder = normalizeManualFolderDraft(draftFolderPath);
    const folderMatchesCurrent =
      editingItem.currentPathKind === 'folder' &&
      normalizedFolder === editingItem.currentRelativePath;

    const seenManualNamesLower = new Set<string>();
    let duplicateTrackError: string | null = null;

    for (const t of editingItem.tracks) {
      const { ext } = splitFilenameStemExt(t.currentFilename);
      const rawStem = draftTrackStems[t.trackId] ?? '';
      const trimmedStem = rawStem.trim();
      if (trimmedStem) {
        customTrackCount++;
        const err = validateManualTrackStemClient(trimmedStem, ext);
        if (err) {
          trackErrors[t.trackId] = err;
        } else {
          const fullLower = `${trimmedStem}${ext}`.toLowerCase();
          if (seenManualNamesLower.has(fullLower)) {
            duplicateTrackError = 'Two audio tracks cannot use the same filename';
          } else {
            seenManualNamesLower.add(fullLower);
          }
        }
      }
    }

    const hasErrors =
      Boolean(folderError) || Object.keys(trackErrors).length > 0 || Boolean(duplicateTrackError);

    return {
      folderError,
      trackErrors,
      duplicateTrackError,
      hasErrors,
      customTrackCount,
      folderMatchesCurrent,
    };
  }, [draftFolderPath, draftTrackStems, editingItem]);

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

  const handleApplyEditor = async (item: OrganizeBookPlanItem) => {
    if (draftValidation.hasErrors || applyingEditor) return;

    const normalizedFolder = normalizeManualFolderDraft(draftFolderPath);
    const trackFilenames: Record<string, string> = {};
    for (const t of item.tracks) {
      const stem = (draftTrackStems[t.trackId] ?? '').trim();
      if (stem) {
        const { ext } = splitFilenameStemExt(t.currentFilename);
        trackFilenames[t.trackId] = `${stem}${ext}`;
      }
    }

    const nextOverride: OrganizeBookOverride = {
      targetRelativePath: normalizedFolder,
      ...(Object.keys(trackFilenames).length > 0 ? { trackFilenames } : {}),
      pinPath: draftPinPath,
    };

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
        if (draftPinPath !== updatedItem.isPathPinned) {
          await api.setOrganizePathPinned(item.bookId, draftPinPath);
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

  const renderStatusBadge = (item: OrganizeBookPlanItem) => {
    if (item.status === 'move') {
      const label = item.libraryChanged
        ? item.trackRenameCount > 0
          ? 'Move Library + Rename'
          : 'Move Library'
        : item.folderChanged && item.trackRenameCount > 0
          ? 'Move + Rename'
          : item.folderChanged
            ? 'Move'
            : 'Rename Files';
      return (
        <span className="shrink-0 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-300 ring-1 ring-amber-500/30">
          {label}
        </span>
      );
    }
    if (item.status === 'pinned') {
      return (
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-sky-500/15 px-2 py-0.5 text-[10px] font-semibold text-sky-300 ring-1 ring-sky-500/30">
          <Pin className="h-2.5 w-2.5" />
          Pinned
        </span>
      );
    }
    if (item.status === 'unchanged') {
      return (
        <span className="shrink-0 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300 ring-1 ring-emerald-500/30">
          Organized
        </span>
      );
    }
    if (item.status === 'conflict') {
      return (
        <span className="shrink-0 rounded-full bg-rose-500/15 px-2 py-0.5 text-[10px] font-semibold text-rose-300 ring-1 ring-rose-500/30">
          Conflict
        </span>
      );
    }
    return (
      <span className="shrink-0 rounded-full bg-stone-800 px-2 py-0.5 text-[10px] font-semibold text-stone-400 ring-1 ring-stone-700">
        Skipped
      </span>
    );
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
            {/* Options & Summary Strip */}
            <div className="space-y-2 border-b border-stone-800/80 bg-stone-900/50 px-4 py-2.5 sm:space-y-3 sm:px-5 sm:py-3">
              {target.mode !== 'library' && libraries.length > 1 && (
                <div className="flex flex-wrap items-center gap-3 rounded-xl border border-stone-800/90 bg-stone-950/60 px-3 py-2">
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <label
                      htmlFor="organize-target-library"
                      className="shrink-0 text-[11px] font-medium text-stone-300"
                    >
                      Destination Library
                    </label>
                    <select
                      id="organize-target-library"
                      name="targetLibraryId"
                      disabled={loading || starting}
                      value={selectedTargetLibraryId}
                      onChange={(e) => handleChangeTargetLibrary(e.target.value)}
                      className="min-w-0 flex-1 rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1 text-xs text-stone-100 outline-none focus:border-amber-500/50 disabled:opacity-50"
                    >
                      <option value="">Keep current library</option>
                      {libraries.map((lib) => (
                        <option key={lib.id} value={lib.id}>
                          {lib.name}
                          {lib.id === sourceLibraryId ? ' (current)' : ''}
                        </option>
                      ))}
                    </select>
                  </div>

                  {selectedTargetLibrary && selectedTargetLibrary.folders.length > 1 && (
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                      <label
                        htmlFor="organize-target-folder"
                        className="shrink-0 text-[11px] font-medium text-stone-300"
                      >
                        Destination Folder
                      </label>
                      <select
                        id="organize-target-folder"
                        name="targetFolderId"
                        disabled={loading || starting}
                        value={selectedTargetFolderId}
                        onChange={(e) => handleChangeTargetFolder(e.target.value)}
                        className="min-w-0 flex-1 rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1 text-xs text-stone-100 outline-none focus:border-amber-500/50 disabled:opacity-50"
                      >
                        {selectedTargetLibrary.folders.map((folder) => (
                          <option key={folder.id} value={folder.id}>
                            {folder.fullPath}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-4 text-xs text-stone-300">
                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      id="organize-rename-audio-files"
                      name="renameAudioFiles"
                      type="checkbox"
                      disabled={loading || starting}
                      checked={renameAudioFiles}
                      onChange={(e) => {
                        setOverridesDirty(true);
                        setRenameAudioFiles(e.target.checked);
                      }}
                      className="h-3.5 w-3.5 rounded border-stone-700 bg-stone-900 accent-amber-500"
                    />
                    <span>Rename audio files</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      id="organize-clean-empty-folders"
                      name="cleanEmptyFolders"
                      type="checkbox"
                      disabled={loading || starting}
                      checked={cleanEmptyFolders}
                      onChange={(e) => {
                        setOverridesDirty(true);
                        setCleanEmptyFolders(e.target.checked);
                      }}
                      className="h-3.5 w-3.5 rounded border-stone-700 bg-stone-900 accent-amber-500"
                    />
                    <span>Clean empty folders</span>
                  </label>
                </div>

                <div className="flex items-center gap-2">
                  {manualOverrideCount > 0 && (
                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-[11px] font-medium text-amber-200">
                      <Pencil className="h-3 w-3 text-amber-400" />
                      {manualOverrideCount} manual{' '}
                      {manualOverrideCount === 1 ? 'override' : 'overrides'}
                      <button
                        type="button"
                        disabled={loading || starting}
                        onClick={handleClearAllOverrides}
                        className="ml-0.5 text-[10px] font-semibold text-amber-300 underline decoration-amber-400/50 underline-offset-2 transition hover:text-amber-100 disabled:opacity-50"
                      >
                        Clear
                      </button>
                    </span>
                  )}
                  <button
                    type="button"
                    disabled={loading || starting}
                    onClick={() => void loadPreview()}
                    className="inline-flex items-center gap-1 rounded-lg border border-stone-800 bg-stone-950/70 px-2.5 py-1 text-[11px] font-medium text-stone-300 transition hover:border-stone-700 hover:text-stone-100 disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-3 w-3 ${loading ? 'animate-spin text-amber-400' : ''}`}
                    />
                    Refresh Preview
                  </button>
                </div>
              </div>

              {plan && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setFilter('changes')}
                      className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                        filter === 'changes'
                          ? 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-500/40'
                          : 'bg-stone-900 text-stone-400 hover:text-stone-200'
                      }`}
                    >
                      Changes ({plan.willMoveCount})
                    </button>
                    {(plan.conflictCount > 0 || plan.skippedCount > 0) && (
                      <button
                        type="button"
                        onClick={() => setFilter('conflicts')}
                        className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                          filter === 'conflicts'
                            ? 'bg-rose-500/20 text-rose-200 ring-1 ring-rose-500/40'
                            : 'bg-stone-900 text-stone-400 hover:text-stone-200'
                        }`}
                      >
                        Conflicts / Skipped ({plan.conflictCount + plan.skippedCount})
                      </button>
                    )}
                    {plan.pinnedCount > 0 && (
                      <button
                        type="button"
                        onClick={() => setFilter('pinned')}
                        className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                          filter === 'pinned'
                            ? 'bg-sky-500/20 text-sky-200 ring-1 ring-sky-500/40'
                            : 'bg-stone-900 text-stone-400 hover:text-stone-200'
                        }`}
                      >
                        <Pin className="h-3 w-3" />
                        Pinned ({plan.pinnedCount})
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setFilter('unchanged')}
                      className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                        filter === 'unchanged'
                          ? 'bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-500/40'
                          : 'bg-stone-900 text-stone-400 hover:text-stone-200'
                      }`}
                    >
                      Organized ({plan.unchangedCount})
                    </button>
                    <button
                      type="button"
                      onClick={() => setFilter('all')}
                      className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                        filter === 'all'
                          ? 'bg-stone-800 text-stone-100 ring-1 ring-stone-700'
                          : 'bg-stone-900 text-stone-400 hover:text-stone-200'
                      }`}
                    >
                      All ({plan.totalBooks})
                    </button>
                    {plan.totalTrackRenames > 0 && (
                      <span className="inline-flex items-center gap-1 rounded-lg bg-stone-900/90 px-2 py-1 text-[10px] font-medium text-stone-400">
                        <FileAudio className="h-3 w-3 text-amber-400/80" />
                        {plan.totalTrackRenames} audio{' '}
                        {plan.totalTrackRenames === 1 ? 'file' : 'files'} renamed
                      </span>
                    )}
                  </div>

                  {plan.totalBooks > 4 && (
                    <ClearableInput
                      id="organize-filter-search"
                      name="searchQuery"
                      type="text"
                      clearSize="sm"
                      wrapperClassName="w-full sm:w-52"
                      leftAdornment={
                        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-stone-500" />
                      }
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      onClear={() => setSearchQuery('')}
                      clearLabel="Clear filter"
                      placeholder="Filter books or paths…"
                      className="w-full rounded-lg border border-stone-800 bg-stone-950 py-1 pl-8 pr-2.5 text-xs text-stone-200 placeholder-stone-500 outline-none focus:border-amber-500/50"
                    />
                  )}
                </div>
              )}
            </div>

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
                    const isMovable = item.status === 'move';
                    const isChecked = isMovable && checkedBookIds.has(item.bookId);
                    const changedTracks = item.tracks.filter((t) => t.changed);
                    const hasTrackDiffs = changedTracks.length > 0;
                    const tracksExpanded = expandedTrackBookIds.has(item.bookId);
                    const isEditing = editingBookId === item.bookId;
                    const canEditPath = item.status !== 'skipped';
                    const isPinning = pinningBookId === item.bookId;
                    const itemLibrary =
                      libraries.find((l) => l.id === item.targetLibraryId) ??
                      libraries.find((l) => l.id === item.libraryId) ??
                      singleLibrary;

                    return (
                      <div
                        key={item.bookId}
                        className={`rounded-xl border p-3 transition ${
                          isEditing
                            ? 'border-amber-500/50 bg-stone-900/90'
                            : item.status === 'conflict'
                              ? 'border-rose-500/30 bg-rose-950/15'
                              : item.status === 'pinned'
                                ? 'border-sky-500/25 bg-sky-950/10'
                                : item.status === 'move'
                                  ? isChecked
                                    ? 'border-stone-800 bg-stone-900/70'
                                    : 'border-stone-800/60 bg-stone-900/30 opacity-60'
                                  : 'border-stone-800/70 bg-stone-900/35'
                        }`}
                      >
                        <div className="flex items-start gap-2.5">
                          {isMovable && (
                            <input
                              id={`organize-select-${item.bookId}`}
                              name={`selectBook_${item.bookId}`}
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => toggleBookChecked(item.bookId)}
                              aria-label={`Select ${item.title}`}
                              className="mt-1 h-4 w-4 shrink-0 rounded border-stone-700 bg-stone-950 accent-amber-500"
                            />
                          )}

                          <div className="min-w-0 flex-1 space-y-2">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="min-w-0">
                                <span className="text-xs font-semibold text-stone-100">
                                  {item.title}
                                </span>
                                {(item.author || item.series) && (
                                  <span className="ml-2 text-[11px] text-stone-400">
                                    {[
                                      item.author,
                                      item.series
                                        ? `${item.series}${item.seriesIndex ? ` #${item.seriesIndex}` : ''}`
                                        : null,
                                    ]
                                      .filter(Boolean)
                                      .join(' • ')}
                                  </span>
                                )}
                              </div>

                              <div className="flex flex-wrap items-center gap-1.5">
                                {item.libraryChanged && (
                                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-300 ring-1 ring-emerald-500/25">
                                    <span>{libraryNameById.get(item.libraryId) ?? 'Current'}</span>
                                    <ArrowRight className="h-2.5 w-2.5" />
                                    <span>
                                      {libraryNameById.get(item.targetLibraryId) ?? 'Target'}
                                    </span>
                                  </span>
                                )}
                                {item.hasManualOverride && (
                                  <span className="shrink-0 rounded-full bg-violet-500/15 px-2 py-0.5 text-[10px] font-semibold text-violet-300 ring-1 ring-violet-500/30">
                                    Manual
                                  </span>
                                )}
                                {item.status === 'move' &&
                                  item.pinPathAfterMove &&
                                  !item.isPathPinned && (
                                    <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-sky-500/10 px-2 py-0.5 text-[10px] font-medium text-sky-300 ring-1 ring-sky-500/25">
                                      <Pin className="h-2.5 w-2.5" />
                                      Will Pin
                                    </span>
                                  )}
                                {item.status === 'move' &&
                                  !item.pinPathAfterMove &&
                                  item.isPathPinned && (
                                    <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-stone-800 px-2 py-0.5 text-[10px] font-medium text-stone-300 ring-1 ring-stone-700">
                                      <PinOff className="h-2.5 w-2.5" />
                                      Will Unpin
                                    </span>
                                  )}
                                {itemLibrary && !isEditing && (
                                  <button
                                    type="button"
                                    disabled={loading || starting}
                                    onClick={() =>
                                      setTitleFiltersModalState({
                                        libraryId: itemLibrary.id,
                                        fallbackLibrary: itemLibrary,
                                        testSample: {
                                          title: item.title,
                                          series: item.series,
                                          bookNumber: item.seriesIndex,
                                        },
                                      })
                                    }
                                    title={`Test "${item.title}" in Smart Title Filters`}
                                    className="inline-flex items-center gap-1 rounded-md border border-stone-700/90 bg-stone-900 px-2 py-0.5 text-[10px] font-medium text-stone-300 transition hover:border-amber-500/40 hover:text-amber-300 disabled:opacity-50"
                                  >
                                    <Filter className="h-2.5 w-2.5 text-amber-400" />
                                    Filter
                                  </button>
                                )}
                                {renderStatusBadge(item)}

                                {canEditPath && !isEditing && (
                                  <div className="ml-0.5 flex items-center gap-1">
                                    <button
                                      type="button"
                                      disabled={loading || starting || isPinning}
                                      onClick={() => openEditorForBook(item)}
                                      title="Manually edit target folder path and audio filenames"
                                      className="inline-flex items-center gap-1 rounded-md border border-stone-700/90 bg-stone-900 px-2 py-0.5 text-[10px] font-medium text-stone-300 transition hover:border-amber-500/40 hover:text-amber-300 disabled:opacity-50"
                                    >
                                      <Pencil className="h-2.5 w-2.5" />
                                      Edit Path
                                    </button>

                                    {item.hasManualOverride && (
                                      <button
                                        type="button"
                                        disabled={loading || starting || isPinning}
                                        onClick={() => handleResetBookOverride(item.bookId)}
                                        title="Reset manual override back to library schema"
                                        className="inline-flex items-center gap-1 rounded-md border border-stone-700/80 bg-stone-900 px-1.5 py-0.5 text-[10px] font-medium text-stone-400 transition hover:border-stone-600 hover:text-stone-200 disabled:opacity-50"
                                      >
                                        <RotateCcw className="h-2.5 w-2.5" />
                                        Reset
                                      </button>
                                    )}

                                    {item.isPathPinned ? (
                                      <button
                                        type="button"
                                        disabled={loading || starting || isPinning}
                                        onClick={() => void handleTogglePin(item, false)}
                                        title="Unpin custom path so future Organize runs follow the library schema"
                                        className="inline-flex items-center gap-1 rounded-md border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-[10px] font-medium text-sky-300 transition hover:bg-sky-500/20 disabled:opacity-50"
                                      >
                                        {isPinning ? (
                                          <Loader2 className="h-2.5 w-2.5 animate-spin" />
                                        ) : (
                                          <PinOff className="h-2.5 w-2.5" />
                                        )}
                                        Unpin
                                      </button>
                                    ) : (
                                      !item.hasManualOverride && (
                                        <button
                                          type="button"
                                          disabled={loading || starting || isPinning}
                                          onClick={() => void handleTogglePin(item, true)}
                                          title="Pin current path on disk — skip this book in future Organize runs"
                                          className="inline-flex items-center gap-1 rounded-md border border-stone-800 bg-stone-900/70 px-1.5 py-0.5 text-[10px] font-medium text-stone-400 transition hover:border-sky-500/40 hover:text-sky-300 disabled:opacity-50"
                                        >
                                          {isPinning ? (
                                            <Loader2 className="h-2.5 w-2.5 animate-spin" />
                                          ) : (
                                            <Pin className="h-2.5 w-2.5" />
                                          )}
                                          Pin
                                        </button>
                                      )
                                    )}
                                  </div>
                                )}
                              </div>
                            </div>

                            {/* Folder Path Diff (or current path display) */}
                            {item.status === 'move' || item.status === 'conflict' ? (
                              <div className="space-y-1 rounded-lg border border-stone-800/90 bg-stone-950/80 px-2.5 py-2 font-mono text-[11px]">
                                <div className="flex items-start gap-1.5 text-stone-400">
                                  <span className="shrink-0 select-none text-rose-400/80">−</span>
                                  <span className="break-all">
                                    {formatDisplayFolderPath(
                                      item.folderFullPath,
                                      item.currentRelativePath
                                    )}
                                  </span>
                                </div>
                                {item.targetRelativePath && (
                                  <div className="flex items-start gap-1.5 text-emerald-300">
                                    <span className="shrink-0 select-none text-emerald-400">+</span>
                                    <span className="break-all">
                                      {formatDisplayFolderPath(
                                        item.targetFolderFullPath || item.folderFullPath,
                                        item.targetRelativePath
                                      )}
                                    </span>
                                  </div>
                                )}
                              </div>
                            ) : item.status === 'pinned' ? (
                              <div className="space-y-1">
                                <div className="break-all rounded-lg border border-sky-500/20 bg-stone-950/70 px-2.5 py-1.5 font-mono text-[11px] text-stone-300">
                                  {formatDisplayFolderPath(
                                    item.folderFullPath,
                                    item.currentRelativePath
                                  )}
                                </div>
                                <p className="text-[11px] text-sky-300/80">
                                  Custom path pinned — excluded from automatic schema organization.
                                  {item.schemaTargetRelativePath &&
                                    item.schemaTargetRelativePath !== item.currentRelativePath && (
                                      <span className="ml-1 text-stone-500">
                                        Schema would use:{' '}
                                        <span className="font-mono">
                                          {formatDisplayFolderPath(
                                            item.targetFolderFullPath || item.folderFullPath,
                                            item.schemaTargetRelativePath
                                          )}
                                        </span>
                                      </span>
                                    )}
                                </p>
                              </div>
                            ) : (
                              <div className="break-all font-mono text-[11px] text-stone-500">
                                {formatDisplayFolderPath(
                                  item.folderFullPath,
                                  item.currentRelativePath
                                )}
                              </div>
                            )}

                            {/* Inline Manual Path & Audio Filename Editor */}
                            {isEditing && (
                              <div className="space-y-3 rounded-xl border border-amber-500/35 bg-stone-950/90 p-3">
                                {/* Target Folder Path */}
                                <div className="space-y-1.5">
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <label
                                      htmlFor={`manual-folder-${item.bookId}`}
                                      className="text-[11px] font-medium text-stone-200"
                                    >
                                      Target folder path{' '}
                                      <span className="font-normal text-stone-500">
                                        (relative to library root)
                                      </span>
                                    </label>
                                    <div className="flex items-center gap-2 text-[10px]">
                                      {item.currentPathKind === 'folder' && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setDraftFolderPath(item.currentRelativePath)
                                          }
                                          className="font-medium text-stone-400 transition hover:text-amber-300"
                                        >
                                          Use current
                                        </button>
                                      )}
                                      {item.schemaTargetRelativePath && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setDraftFolderPath(item.schemaTargetRelativePath)
                                          }
                                          className="font-medium text-stone-400 transition hover:text-amber-300"
                                        >
                                          Use schema
                                        </button>
                                      )}
                                    </div>
                                  </div>

                                  <textarea
                                    ref={folderTextareaRef}
                                    id={`manual-folder-${item.bookId}`}
                                    rows={1}
                                    autoFocus
                                    value={draftFolderPath}
                                    onChange={(e) =>
                                      setDraftFolderPath(e.target.value.replace(/[\r\n]+/g, ''))
                                    }
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') {
                                        e.preventDefault();
                                        if (!draftValidation.hasErrors && !applyingEditor) {
                                          void handleApplyEditor(item);
                                        }
                                      }
                                    }}
                                    placeholder="Author/Series/Book Folder"
                                    className={`block w-full resize-none overflow-hidden [overflow-wrap:anywhere] rounded-lg border bg-stone-900 px-2.5 py-1.5 font-mono text-xs leading-relaxed text-stone-100 placeholder-stone-500 outline-none ${
                                      draftValidation.folderError
                                        ? 'border-rose-500/60 focus:border-rose-400'
                                        : 'border-stone-700 focus:border-amber-500/60'
                                    }`}
                                  />

                                  {draftValidation.folderError ? (
                                    <p className="flex items-center gap-1 text-[11px] text-rose-300">
                                      <AlertCircle className="h-3 w-3 shrink-0" />
                                      {draftValidation.folderError}
                                    </p>
                                  ) : draftValidation.folderMatchesCurrent &&
                                    draftPinPath &&
                                    !item.isPathPinned ? (
                                    <p className="text-[11px] text-sky-300/80">
                                      Matches current folder on disk — applying will pin it in place
                                      if no audio files need renaming.
                                    </p>
                                  ) : null}
                                </div>

                                {/* Individual Audio Filename Overrides */}
                                {item.tracks.length > 0 && (
                                  <div className="space-y-1.5">
                                    {item.tracks.length === 1 ? (
                                      (() => {
                                        const t = item.tracks[0]!;
                                        const { ext } = splitFilenameStemExt(t.currentFilename);
                                        const autoStem = splitFilenameStemExt(
                                          t.schemaTargetFilename
                                        ).stem;
                                        const curStemVal = draftTrackStems[t.trackId] ?? '';
                                        const trackErr = draftValidation.trackErrors[t.trackId];
                                        return (
                                          <div className="space-y-1">
                                            <div className="flex items-center justify-between gap-2">
                                              <label
                                                htmlFor={`manual-track-${t.trackId}`}
                                                className="text-[11px] font-medium text-stone-200"
                                              >
                                                Audio filename{' '}
                                                <span className="font-normal text-stone-500">
                                                  (optional — leave blank for auto)
                                                </span>
                                              </label>
                                              {curStemVal && (
                                                <button
                                                  type="button"
                                                  onClick={() =>
                                                    setDraftTrackStems((prev) => {
                                                      const next = { ...prev };
                                                      delete next[t.trackId];
                                                      return next;
                                                    })
                                                  }
                                                  className="text-[10px] font-medium text-stone-400 transition hover:text-amber-300"
                                                >
                                                  Reset to auto
                                                </button>
                                              )}
                                            </div>
                                            <div
                                              className={`flex items-center overflow-hidden rounded-lg border bg-stone-900 ${
                                                trackErr
                                                  ? 'border-rose-500/60'
                                                  : 'border-stone-700 focus-within:border-amber-500/60'
                                              }`}
                                            >
                                              <ClearableInput
                                                id={`manual-track-${t.trackId}`}
                                                type="text"
                                                clearSize="sm"
                                                wrapperClassName="min-w-0 flex-1"
                                                value={curStemVal}
                                                onChange={(e) =>
                                                  setDraftTrackStems((prev) => ({
                                                    ...prev,
                                                    [t.trackId]: e.target.value,
                                                  }))
                                                }
                                                onClear={() =>
                                                  setDraftTrackStems((prev) => ({
                                                    ...prev,
                                                    [t.trackId]: '',
                                                  }))
                                                }
                                                onKeyDown={(e) => {
                                                  if (
                                                    e.key === 'Enter' &&
                                                    !draftValidation.hasErrors
                                                  ) {
                                                    e.preventDefault();
                                                    void handleApplyEditor(item);
                                                  }
                                                }}
                                                placeholder={
                                                  renameAudioFiles
                                                    ? 'Auto (follows folder/schema name)'
                                                    : `Keep current: ${autoStem}`
                                                }
                                                className="min-w-0 flex-1 bg-transparent px-2.5 py-1.5 font-mono text-xs text-stone-100 placeholder-stone-500 outline-none"
                                              />
                                              {ext && (
                                                <span className="shrink-0 border-l border-stone-800 bg-stone-950/80 px-2 py-1.5 font-mono text-[11px] text-stone-400 select-none">
                                                  {ext}
                                                </span>
                                              )}
                                            </div>
                                            <p className="font-mono text-[10px] text-stone-500">
                                              Current: {t.currentFilename}
                                            </p>
                                            {trackErr && (
                                              <p className="flex items-center gap-1 text-[11px] text-rose-300">
                                                <AlertCircle className="h-3 w-3 shrink-0" />
                                                {trackErr}
                                              </p>
                                            )}
                                          </div>
                                        );
                                      })()
                                    ) : (
                                      <div className="space-y-1.5">
                                        <button
                                          type="button"
                                          onClick={() => setDraftTracksExpanded((v) => !v)}
                                          className="inline-flex items-center gap-1.5 text-[11px] font-medium text-stone-300 transition hover:text-amber-300"
                                        >
                                          {draftTracksExpanded ? (
                                            <ChevronDown className="h-3.5 w-3.5" />
                                          ) : (
                                            <ChevronRight className="h-3.5 w-3.5" />
                                          )}
                                          <FileAudio className="h-3 w-3 text-amber-400/80" />
                                          <span>
                                            Customize audio filenames ({item.tracks.length} files)
                                          </span>
                                          {draftValidation.customTrackCount > 0 && (
                                            <span className="rounded-full bg-violet-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-violet-300">
                                              {draftValidation.customTrackCount} custom
                                            </span>
                                          )}
                                        </button>

                                        {draftTracksExpanded && (
                                          <div className="max-h-52 space-y-2 overflow-y-auto rounded-lg border border-stone-800/80 bg-stone-900/50 p-2">
                                            {item.tracks.map((t, idx) => {
                                              const { ext } = splitFilenameStemExt(
                                                t.currentFilename
                                              );
                                              const autoStem = splitFilenameStemExt(
                                                t.schemaTargetFilename
                                              ).stem;
                                              const curStemVal = draftTrackStems[t.trackId] ?? '';
                                              const trackErr =
                                                draftValidation.trackErrors[t.trackId];

                                              return (
                                                <div key={t.trackId} className="space-y-1">
                                                  <div className="flex items-center justify-between gap-2 text-[10px] text-stone-400">
                                                    <span className="truncate font-mono">
                                                      #{idx + 1} · {t.currentFilename}
                                                    </span>
                                                    {curStemVal && (
                                                      <button
                                                        type="button"
                                                        onClick={() =>
                                                          setDraftTrackStems((prev) => {
                                                            const next = { ...prev };
                                                            delete next[t.trackId];
                                                            return next;
                                                          })
                                                        }
                                                        className="shrink-0 text-stone-500 transition hover:text-amber-300"
                                                      >
                                                        Auto
                                                      </button>
                                                    )}
                                                  </div>
                                                  <div
                                                    className={`flex items-center overflow-hidden rounded-md border bg-stone-950 ${
                                                      trackErr
                                                        ? 'border-rose-500/60'
                                                        : 'border-stone-800 focus-within:border-amber-500/50'
                                                    }`}
                                                  >
                                                    <ClearableInput
                                                      id={`manual-track-${t.trackId}`}
                                                      name={`manualTrack_${t.trackId}`}
                                                      type="text"
                                                      clearSize="sm"
                                                      wrapperClassName="min-w-0 flex-1"
                                                      value={curStemVal}
                                                      onChange={(e) =>
                                                        setDraftTrackStems((prev) => ({
                                                          ...prev,
                                                          [t.trackId]: e.target.value,
                                                        }))
                                                      }
                                                      onClear={() =>
                                                        setDraftTrackStems((prev) => ({
                                                          ...prev,
                                                          [t.trackId]: '',
                                                        }))
                                                      }
                                                      placeholder={`Auto: ${autoStem}`}
                                                      className="w-full bg-transparent px-2 py-1 font-mono text-[11px] text-stone-100 placeholder-stone-500 outline-none"
                                                    />
                                                    {ext && (
                                                      <span className="shrink-0 border-l border-stone-800 bg-stone-900 px-1.5 py-1 font-mono text-[10px] text-stone-400 select-none">
                                                        {ext}
                                                      </span>
                                                    )}
                                                  </div>
                                                  {trackErr && (
                                                    <p className="text-[10px] text-rose-300">
                                                      {trackErr}
                                                    </p>
                                                  )}
                                                </div>
                                              );
                                            })}
                                          </div>
                                        )}
                                      </div>
                                    )}

                                    {draftValidation.duplicateTrackError && (
                                      <p className="flex items-center gap-1 text-[11px] text-rose-300">
                                        <AlertCircle className="h-3 w-3 shrink-0" />
                                        {draftValidation.duplicateTrackError}
                                      </p>
                                    )}
                                  </div>
                                )}

                                {/* Pin Path Option */}
                                <label className="flex cursor-pointer items-start gap-2 text-xs text-stone-300">
                                  <input
                                    id={`organize-pin-path-${item.bookId}`}
                                    name="draftPinPath"
                                    type="checkbox"
                                    checked={draftPinPath}
                                    onChange={(e) => setDraftPinPath(e.target.checked)}
                                    className="mt-0.5 h-3.5 w-3.5 rounded border-stone-700 bg-stone-900 accent-sky-500"
                                  />
                                  <span>
                                    <span className="font-medium text-stone-200">
                                      Pin custom path
                                    </span>
                                    <span className="ml-1 text-[11px] text-stone-400">
                                      (skip automatic schema moves on future Organize runs)
                                    </span>
                                  </span>
                                </label>

                                {/* Editor Actions */}
                                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-stone-800/80 pt-2.5">
                                  <div>
                                    {item.hasManualOverride && (
                                      <button
                                        type="button"
                                        onClick={() => handleResetBookOverride(item.bookId)}
                                        className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-stone-400 transition hover:bg-stone-900 hover:text-stone-200"
                                      >
                                        <RotateCcw className="h-3 w-3" />
                                        Reset to Schema
                                      </button>
                                    )}
                                  </div>

                                  <div className="flex items-center gap-2">
                                    <button
                                      type="button"
                                      disabled={applyingEditor}
                                      onClick={() => setEditingBookId(null)}
                                      className="rounded-lg border border-stone-700 bg-stone-900 px-3 py-1 text-[11px] font-medium text-stone-300 transition hover:bg-stone-800 disabled:opacity-50"
                                    >
                                      Cancel
                                    </button>
                                    <button
                                      type="button"
                                      disabled={
                                        draftValidation.hasErrors || applyingEditor || isPinning
                                      }
                                      onClick={() => void handleApplyEditor(item)}
                                      className="inline-flex items-center gap-1 rounded-lg bg-amber-500 px-3 py-1 text-[11px] font-semibold text-stone-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-45"
                                    >
                                      {applyingEditor || isPinning ? (
                                        <Loader2 className="h-3 w-3 animate-spin" />
                                      ) : (
                                        <Check className="h-3 w-3" />
                                      )}
                                      {applyingEditor ? 'Applying…' : 'Apply'}
                                    </button>
                                  </div>
                                </div>
                              </div>
                            )}

                            {/* Expandable Track Filename Diffs */}
                            {hasTrackDiffs && item.status === 'move' && !isEditing && (
                              <div>
                                <button
                                  type="button"
                                  onClick={() => toggleTracksExpanded(item.bookId)}
                                  className="inline-flex items-center gap-1 text-[11px] font-medium text-stone-400 transition hover:text-amber-300"
                                >
                                  {tracksExpanded ? (
                                    <ChevronDown className="h-3.5 w-3.5" />
                                  ) : (
                                    <ChevronRight className="h-3.5 w-3.5" />
                                  )}
                                  <FileAudio className="h-3 w-3 text-amber-400/80" />
                                  {item.trackRenameCount > 0
                                    ? `${item.trackRenameCount} audio ${
                                        item.trackRenameCount === 1 ? 'file' : 'files'
                                      } renamed`
                                    : `${changedTracks.length} audio ${
                                        changedTracks.length === 1 ? 'file' : 'files'
                                      } moved`}
                                </button>

                                {tracksExpanded && (
                                  <div className="mt-1.5 space-y-1 rounded-lg border border-stone-800/70 bg-stone-950/60 px-2.5 py-2 font-mono text-[10px]">
                                    {changedTracks.map((t) => (
                                      <div
                                        key={t.trackId}
                                        className="flex flex-wrap items-center gap-1.5 break-all"
                                      >
                                        <span className="text-stone-500">{t.currentFilename}</span>
                                        <ArrowRight className="h-3 w-3 shrink-0 text-amber-400/70" />
                                        <span className="text-amber-200">{t.targetFilename}</span>
                                        {t.hasManualOverride && (
                                          <span className="rounded bg-violet-500/15 px-1 py-0.2 text-[9px] font-sans font-semibold text-violet-300">
                                            manual
                                          </span>
                                        )}
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>
                            )}

                            {/* Conflict / Skip Reason */}
                            {item.reason && (
                              <div
                                className={`flex flex-wrap items-start justify-between gap-2 text-[11px] ${
                                  item.status === 'conflict' ? 'text-rose-300' : 'text-stone-400'
                                }`}
                              >
                                <div className="flex min-w-0 flex-1 items-start gap-1.5">
                                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                                  <span className="break-words">{item.reason}</span>
                                </div>
                                {item.status === 'conflict' &&
                                  item.conflictBook &&
                                  !item.conflictBook.missing && (
                                    <button
                                      type="button"
                                      onClick={() => handleOpenConflictBook(item.conflictBook!.id)}
                                      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-rose-400/35 bg-rose-500/10 px-2 py-0.5 text-[11px] font-medium text-rose-200 transition hover:bg-rose-500/20"
                                    >
                                      <ExternalLink className="h-3 w-3" />
                                      Open book
                                    </button>
                                  )}
                              </div>
                            )}

                            {/* Warnings */}
                            {item.warnings.length > 0 && (
                              <div className="space-y-1">
                                {item.warnings.map((w, idx) => (
                                  <div
                                    key={idx}
                                    className="flex items-start gap-1.5 text-[11px] text-amber-300/85"
                                  >
                                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                                    <span>{w}</span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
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
