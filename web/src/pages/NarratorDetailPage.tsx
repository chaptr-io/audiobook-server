import { Eye, EyeOff, Loader2, Pencil, RefreshCw, Save, Search, Trash2 } from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { BatchDeleteModal } from '../components/batch/BatchDeleteModal';
import type { SelectionBatchActions } from '../components/batch/SelectionManageMenu';
import { PageLoadingPlaceholder } from '../components/layout/PageLoadingBar';
import { CheckNarratorProvidersModal } from '../components/library/CheckNarratorProvidersModal';
import {
  DownloadZipMenuItem,
  hasOfflineDownloadAction,
  OfflineDownloadMenuItem,
} from '../components/library/OfflineDownloadMenuItem';
import { SeriesDownloadModal } from '../components/library/SeriesDownloadModal';
import { ClearableInput } from '../components/ui/ClearableInput';
import { ToolbarMenuSection } from '../components/ui/ToolbarMenu';
import { useAuth } from '../context/AuthContext';
import { useDownloadsShallow } from '../context/DownloadsContext';
import { useHeaderBackAction } from '../context/HeaderBackContext';
import { usePageAmbientCover } from '../context/PageAmbientContext';
import { usePlayerPreferences } from '../context/PlayerContext';
import { ApiError, api } from '../lib/api';
import { buildCoverUrl } from '../lib/cover-url';
import { writeSessionDetail } from '../lib/detail-session-cache';
import { readStoredAudibleRegion } from '../lib/external-links';
import { libraryPaths } from '../lib/library-routes';
import {
  type DetailLibraryScope,
  readStoredDetailLibraryScope,
  writeStoredDetailLibraryScope,
} from '../lib/library-scope';
import { canUserDownload } from '../lib/permissions';
import { narratorDetailQueryOptions, narratorSessionKey } from '../lib/queries/detail-queries';
import { useAppQuery, useAppQueryClient } from '../lib/query-client';
import { queryKeys } from '../lib/query-keys';
import { summarizeSeriesDownloads } from '../lib/series-downloads';
import { buildAuthorMissingBookItems } from '../lib/series-missing';
import { buildLibraryNameMap } from '../lib/useAllLibrariesSearchData';
import type { BookSelectionProps } from '../lib/useBookSelection';
import type {
  BatchJob,
  BookSummary,
  LibrarySummary,
  NarratorAudibleMissingResponse,
  NarratorDetail,
  SeriesSummary,
} from '../types/api';
import { LibraryPage } from './LibraryPage';

const EMPTY_SELECTED_IDS = new Set<string>();
const NOOP_TOGGLE_SELECT = () => {};
const NOOP_VISIBLE_BOOKS = () => {};
const NARRATOR_LIBRARY_SCOPE_STORAGE_KEY = 'audiobook_narrator_library_scope';

export function NarratorDetailView({
  libraryId,
  libraries = [],
  seriesList = [],
  search = '',
  coverVersions,
  refreshKey: _refreshKey,
  activeBookId,
  isPlaying,
  onQuickPlay,
  onEntityUpdated,
  selection,
  selectionBatchActions,
  onToggleSelectBooks,
  isCheckingFileMetadata = false,
  onCheckFileMetadata,
  onBatchJobStarted,
}: {
  libraryId?: string;
  libraries?: LibrarySummary[];
  seriesList?: SeriesSummary[];
  search?: string;
  coverVersions: Record<string, number>;
  refreshKey: number;
  activeBookId: string | null;
  isPlaying: boolean;
  onQuickPlay: (book: BookSummary) => void;
  onEntityUpdated: () => void;
  selection?: BookSelectionProps;
  selectionBatchActions?: SelectionBatchActions;
  onToggleSelectBooks?: (books: BookSummary[]) => void;
  isCheckingFileMetadata?: boolean;
  onCheckFileMetadata?: (onlyUnchecked: boolean) => void;
  onBatchJobStarted?: (job: BatchJob) => void;
}) {
  const { id: narratorId } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { customSearchLinks, narratorDiscoveryIncludeHardcover, updatePreferences } =
    usePlayerPreferences();
  const queryClient = useAppQueryClient();
  const isAdmin = user?.role === 'admin';
  const audibleRegion = useMemo(() => readStoredAudibleRegion(), []);
  const hasMultipleLibraries = libraries.length > 1;
  const [libraryScope, setLibraryScope] = useState<DetailLibraryScope>(() =>
    readStoredDetailLibraryScope(NARRATOR_LIBRARY_SCOPE_STORAGE_KEY)
  );
  const effectiveLibraryScope: DetailLibraryScope = hasMultipleLibraries ? libraryScope : 'current';
  const queryLibraryId = effectiveLibraryScope === 'all' ? undefined : libraryId;
  const libraryNameMap = useMemo(
    () => (effectiveLibraryScope === 'all' ? buildLibraryNameMap(libraries) : undefined),
    [effectiveLibraryScope, libraries]
  );
  const handleLibraryScopeChange = useCallback((next: DetailLibraryScope) => {
    setLibraryScope(next);
    writeStoredDetailLibraryScope(NARRATOR_LIBRARY_SCOPE_STORAGE_KEY, next);
  }, []);

  const narratorQuery = useAppQuery({
    ...narratorDetailQueryOptions(narratorId ?? '', queryLibraryId),
    enabled: Boolean(narratorId),
    placeholderData: (prev) => (prev && prev.id === narratorId ? prev : undefined),
  });
  const detail = narratorId && narratorQuery.data?.id === narratorId ? narratorQuery.data : null;

  const audibleQueryKey = useMemo(
    () =>
      queryKeys.narrators.audibleMissing(narratorId ?? '', audibleRegion, queryLibraryId ?? null),
    [audibleRegion, narratorId, queryLibraryId]
  );
  const audibleQuery = useAppQuery<NarratorAudibleMissingResponse>({
    queryKey: audibleQueryKey,
    queryFn: ({ signal }) =>
      api.getNarratorAudibleMissing(narratorId ?? '', {
        region: audibleRegion,
        libraryId: queryLibraryId ?? undefined,
        includeHardcover: narratorDiscoveryIncludeHardcover,
        signal,
      }),
    enabled: false,
    staleTime: 10 * 60_000,
    gcTime: 30 * 60_000,
  });
  const audibleData =
    narratorId && audibleQuery.data?.narratorId === narratorId ? audibleQuery.data : null;

  const effectiveMissingItems = audibleData?.items ?? detail?.audibleMissingBooks ?? undefined;
  const effectiveCheckedAt = audibleData?.checkedAt ?? detail?.audibleCheckedAt ?? null;
  const effectiveIncludeHardcover =
    audibleData?.includeHardcover ?? detail?.audibleIncludeHardcover ?? null;

  const setDetail = useCallback(
    (updater: NarratorDetail | null | ((prev: NarratorDetail | null) => NarratorDetail | null)) => {
      if (!narratorId) return;
      const key = queryKeys.narrators.detail(narratorId, queryLibraryId);
      const next = queryClient.setQueryData<NarratorDetail | undefined>(key, (prev) => {
        const current = prev ?? null;
        const resolved = typeof updater === 'function' ? updater(current) : updater;
        return resolved ?? undefined;
      });
      if (next && next.id === narratorId) {
        writeSessionDetail(narratorSessionKey(narratorId, queryLibraryId), next);
      }
    },
    [narratorId, queryClient, queryLibraryId]
  );

  const ambientCover = useMemo(() => {
    const firstWithCover = detail?.books.find((b) => Boolean(b.coverUrl)) ?? null;
    if (!firstWithCover?.coverUrl) return { src: null, palette: null };
    return {
      src: buildCoverUrl(firstWithCover.coverUrl, {
        version: coverVersions[firstWithCover.id] ?? 0,
        size: 'thumb',
      }),
      palette: firstWithCover.coverPalette ?? null,
    };
  }, [detail?.books, coverVersions]);
  usePageAmbientCover(ambientCover.src, ambientCover.palette);
  useHeaderBackAction({ to: libraryPaths(libraryId).narrators, label: 'Back to Narrators' });
  const loading = Boolean(narratorId) && narratorQuery.isLoading && !detail;
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(detail?.name ?? '');
  const [saving, setSaving] = useState(false);
  const [checkingProviders, setCheckingProviders] = useState(false);
  const [showProvidersModal, setShowProvidersModal] = useState(false);
  const [showMissing, setShowMissing] = useState(true);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const setError = setActionError;
  const error =
    actionError ??
    (narratorQuery.isError && !detail
      ? narratorQuery.error instanceof ApiError
        ? narratorQuery.error.message
        : 'Failed to load narrator'
      : null);
  const loadedNarratorIdRef = useRef<string | null>(detail?.id ?? null);
  const editingRef = useRef(editing);
  editingRef.current = editing;

  useEffect(() => {
    if (!narratorId) return;
    if (loadedNarratorIdRef.current !== narratorId) {
      loadedNarratorIdRef.current = detail?.id ?? narratorId;
      setEditing(false);
      editingRef.current = false;
      setActionError(null);
      setStatusMsg(null);
      setCheckingProviders(false);
      setShowProvidersModal(false);
      setShowDeleteConfirm(false);
      setShowMissing(true);
    }
  }, [detail?.id, narratorId]);

  useEffect(() => {
    if (!detail) return;
    const isSwitch = loadedNarratorIdRef.current !== detail.id;
    loadedNarratorIdRef.current = detail.id;
    if (isSwitch || !editingRef.current) {
      setName(detail.name);
    }
  }, [detail]);

  const downloads = useDownloadsShallow((s) => ({
    items: s.items,
    isOnline: s.isOnline,
    getDownload: s.getDownload,
    cancelDownloads: s.cancelDownloads,
  }));
  const canDownload = canUserDownload(user);
  const [showDownloadModal, setShowDownloadModal] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  const downloadSummary = useMemo(
    () =>
      detail && detail.books.length > 0
        ? summarizeSeriesDownloads(detail.books, downloads.getDownload, false)
        : null,
    [detail, downloads]
  );

  const narratorMissingEntries = useMemo(
    () => buildAuthorMissingBookItems(effectiveMissingItems, customSearchLinks),
    [effectiveMissingItems, customSearchLinks]
  );

  const narratorReleasedMissingCount = useMemo(
    () => narratorMissingEntries.filter((entry) => !entry.missing.isUpcoming).length,
    [narratorMissingEntries]
  );

  const narratorUpcomingCount = useMemo(
    () => narratorMissingEntries.filter((entry) => entry.missing.isUpcoming).length,
    [narratorMissingEntries]
  );

  const handleCheckProviders = async () => {
    if (!detail || checkingProviders) return;
    const targetNarratorId = detail.id;
    setCheckingProviders(true);
    setError(null);
    setStatusMsg(null);
    try {
      const res = await api.refreshNarratorAudibleMissing(targetNarratorId, {
        region: audibleRegion,
        libraryId: queryLibraryId ?? undefined,
        includeHardcover: narratorDiscoveryIncludeHardcover,
      });
      if (loadedNarratorIdRef.current !== targetNarratorId) return;
      queryClient.setQueryData(audibleQueryKey, res);
      setDetail((prev) =>
        prev && prev.id === targetNarratorId
          ? {
              ...prev,
              audibleMissingCount: res.missingCount,
              audibleCheckedAt: res.checkedAt,
              audibleCheckedRegion: res.region,
              audibleIncludeHardcover: res.includeHardcover ?? false,
              audibleMissingBooks: res.items,
            }
          : prev
      );
      setShowProvidersModal(false);
      setShowMissing(true);
      const sourceLabel = res.includeHardcover ? 'Audible and Hardcover' : 'Audible';
      if (res.missingCount > 0 && res.upcomingCount > 0) {
        setStatusMsg(
          `Found ${res.missingCount} missing ${res.missingCount === 1 ? 'book' : 'books'} and ${res.upcomingCount} upcoming ${res.upcomingCount === 1 ? 'release' : 'releases'} on ${sourceLabel}.`
        );
      } else if (res.missingCount > 0) {
        setStatusMsg(
          `Found ${res.missingCount} missing ${res.missingCount === 1 ? 'book' : 'books'} on ${sourceLabel}.`
        );
      } else if (res.upcomingCount > 0) {
        setStatusMsg(
          `No released missing books found on ${sourceLabel} (${res.upcomingCount} upcoming ${res.upcomingCount === 1 ? 'release' : 'releases'}).`
        );
      } else {
        setStatusMsg(`No missing or upcoming books found on ${sourceLabel} for this narrator.`);
      }
    } catch (err) {
      if (loadedNarratorIdRef.current !== targetNarratorId) return;
      setShowProvidersModal(false);
      setError(err instanceof ApiError ? err.message : 'Provider lookup failed');
    } finally {
      if (loadedNarratorIdRef.current === targetNarratorId) {
        setCheckingProviders(false);
      }
    }
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    setSaving(true);
    setError(null);
    try {
      const updated = await api.updateNarrator(detail.id, {
        name: name.trim() || detail.name,
      });
      setDetail((prev) => (prev ? { ...prev, name: updated.name } : prev));
      setEditing(false);
      onEntityUpdated();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to update narrator');
    } finally {
      setSaving(false);
    }
  };

  if (loading && !detail) {
    return <PageLoadingPlaceholder active={true} variant="detail" />;
  }
  if (!detail) {
    return <p className="text-sm text-rose-300">{error ?? 'Narrator not found'}</p>;
  }

  const showNarratorDownloads = Boolean(
    downloadSummary && hasOfflineDownloadAction(downloadSummary, detail.books.length, canDownload)
  );
  const hasDiscoveredBooks = narratorReleasedMissingCount > 0 || narratorUpcomingCount > 0;
  const discoveredCountLabel =
    narratorReleasedMissingCount > 0 && narratorUpcomingCount > 0
      ? `${narratorReleasedMissingCount} missing · ${narratorUpcomingCount} upcoming`
      : narratorUpcomingCount > 0
        ? `${narratorUpcomingCount} upcoming`
        : `${narratorReleasedMissingCount} missing`;

  const narratorManageMenu = {
    label: checkingProviders
      ? 'Checking Providers…'
      : downloadSummary?.isDownloading
        ? `Downloading ${downloadSummary.activePercent}%`
        : 'Manage',
    ariaLabel: `Manage ${detail.name}`,
    title: 'Manage narrator',
    busy: checkingProviders || Boolean(downloadSummary?.isDownloading),
    active: editing || (showMissing && hasDiscoveredBooks),
    renderItems: (closeMenu: () => void) => (
      <>
        {showNarratorDownloads && downloadSummary && (
          <>
            <ToolbarMenuSection label="Downloads" first />
            <OfflineDownloadMenuItem
              summary={downloadSummary}
              isOnline={downloads.isOnline}
              canDownload={canDownload}
              entityLabel="Narrator"
              onOpenModal={() => setShowDownloadModal(true)}
              onCancelDownloads={() =>
                void downloads.cancelDownloads(downloadSummary.activeBooks.map((b) => b.id))
              }
              onCloseMenu={closeMenu}
            />
            <DownloadZipMenuItem
              availableBookIds={downloadSummary.availableBooks.map((b) => b.id)}
              isOnline={downloads.isOnline}
              canDownload={canDownload}
              onCloseMenu={closeMenu}
            />
          </>
        )}

        <ToolbarMenuSection label="Metadata & Matching" first={!showNarratorDownloads} />
        <button
          type="button"
          role="menuitem"
          disabled={checkingProviders || !downloads.isOnline}
          onClick={() => {
            closeMenu();
            setShowProvidersModal(true);
          }}
          className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
        >
          <span
            aria-hidden="true"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/25"
          >
            {checkingProviders ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : effectiveCheckedAt ? (
              <RefreshCw className="h-3.5 w-3.5" />
            ) : (
              <Search className="h-3.5 w-3.5" />
            )}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-xs font-medium text-stone-100 group-hover:text-amber-200">
              {checkingProviders
                ? 'Checking Providers…'
                : effectiveCheckedAt
                  ? 'Refresh Missing Books'
                  : 'Check for Books'}
            </span>
            <span className="block truncate text-[11px] text-stone-400">
              {!downloads.isOnline
                ? 'Requires an internet connection'
                : effectiveCheckedAt
                  ? `Checked ${new Date(effectiveCheckedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`
                  : 'Find missing & upcoming books by this narrator'}
            </span>
          </span>
        </button>

        {hasDiscoveredBooks && (
          <button
            type="button"
            role="menuitemcheckbox"
            aria-checked={showMissing}
            onClick={() => {
              closeMenu();
              setShowMissing((v) => !v);
            }}
            className={`group flex w-full items-center gap-2.5 px-3 py-2 text-left transition focus:outline-none ${
              showMissing
                ? 'bg-amber-500/10 hover:bg-amber-500/15 focus:bg-amber-500/15'
                : 'hover:bg-stone-800/90 focus:bg-stone-800/90'
            }`}
          >
            <span
              aria-hidden="true"
              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ring-1 ${
                showMissing
                  ? 'bg-amber-500/15 text-amber-300 ring-amber-500/30'
                  : 'bg-stone-800 text-stone-300 ring-stone-700/80'
              }`}
            >
              {showMissing ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            </span>
            <span className="min-w-0 flex-1">
              <span
                className={`block truncate text-xs font-medium transition ${
                  showMissing ? 'text-amber-200' : 'text-stone-100 group-hover:text-amber-200'
                }`}
              >
                {showMissing ? 'Hide Missing Books' : 'Show Missing Books'}
              </span>
              <span className="block truncate text-[11px] text-stone-400">
                {discoveredCountLabel}
              </span>
            </span>
            {showMissing && (
              <span className="shrink-0 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300 ring-1 ring-amber-500/30">
                Shown
              </span>
            )}
          </button>
        )}

        {isAdmin && (
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              closeMenu();
              if (editing) {
                setName(detail.name);
              }
              setEditing((v) => !v);
            }}
            className={`group flex w-full items-center gap-2.5 px-3 py-2 text-left transition focus:outline-none ${
              editing
                ? 'bg-amber-500/10 hover:bg-amber-500/15 focus:bg-amber-500/15'
                : 'hover:bg-stone-800/90 focus:bg-stone-800/90'
            }`}
          >
            <span
              aria-hidden="true"
              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ring-1 ${
                editing
                  ? 'bg-amber-500/15 text-amber-300 ring-amber-500/30'
                  : 'bg-stone-800 text-stone-300 ring-stone-700/80'
              }`}
            >
              <Pencil className="h-3.5 w-3.5" />
            </span>
            <span className="min-w-0 flex-1">
              <span
                className={`block truncate text-xs font-medium transition ${
                  editing ? 'text-amber-200' : 'text-stone-100 group-hover:text-amber-200'
                }`}
              >
                {editing ? 'Close Editor' : 'Rename Narrator'}
              </span>
              <span className="block truncate text-[11px] text-stone-400">
                {editing
                  ? 'Close the inline narrator rename form'
                  : 'Rename this narrator globally'}
              </span>
            </span>
            {editing && (
              <span className="shrink-0 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300 ring-1 ring-amber-500/30">
                Open
              </span>
            )}
          </button>
        )}

        {isAdmin && detail.books.length > 0 && (
          <>
            <ToolbarMenuSection label="Danger Zone" danger />
            <button
              type="button"
              role="menuitem"
              disabled={!downloads.isOnline}
              title={
                !downloads.isOnline
                  ? 'Reconnect to delete books'
                  : `Delete all ${detail.books.length} ${detail.books.length === 1 ? 'book' : 'books'} via Recycle Bin or permanently`
              }
              onClick={() => {
                closeMenu();
                setShowDeleteConfirm(true);
              }}
              className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-rose-500/10 focus:bg-rose-500/10 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent"
            >
              <span
                aria-hidden="true"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-rose-500/15 text-rose-400 ring-1 ring-rose-500/25"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-medium text-rose-300 transition group-hover:text-rose-200 group-disabled:text-stone-400">
                  Delete All Books
                </span>
                <span className="block truncate text-[11px] text-stone-400">
                  {!downloads.isOnline
                    ? 'Reconnect to delete books'
                    : `Move ${detail.books.length === 1 ? '1 book' : `all ${detail.books.length} books`} to Recycle Bin or delete`}
                </span>
              </span>
            </button>
          </>
        )}
      </>
    ),
  };

  const narratorBeforeContent =
    error || statusMsg || (isAdmin && editing) ? (
      <div className="space-y-3">
        {error && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-300">
            {error}
          </div>
        )}

        {statusMsg && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
            {statusMsg}
          </div>
        )}

        {isAdmin && editing && (
          <form
            onSubmit={handleSave}
            className="flex flex-wrap items-end gap-3 rounded-2xl border border-stone-800 bg-stone-900/60 p-4"
          >
            <div className="min-w-[240px] flex-1">
              <label htmlFor="narrator-edit-name" className="mb-1 block text-xs text-stone-400">
                Narrator Name
              </label>
              <ClearableInput
                id="narrator-edit-name"
                name="narratorName"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                onClear={() => setName('')}
                clearLabel="Clear narrator name"
                className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100 outline-none focus:border-amber-500"
              />
            </div>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 hover:bg-amber-400 disabled:opacity-60"
            >
              {saving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              Save
            </button>
          </form>
        )}
      </div>
    ) : null;

  return (
    <div className="pb-8">
      <LibraryPage
        books={detail.books}
        seriesList={seriesList}
        libraryId={libraryId ?? null}
        search={search}
        isAdmin={isAdmin}
        coverVersions={coverVersions}
        activeBookId={activeBookId}
        isPlaying={isPlaying}
        onQuickPlay={onQuickPlay}
        selectedIds={selection?.selectedIds ?? EMPTY_SELECTED_IDS}
        selectionMode={selection?.selectionMode}
        selectionBatchActions={selectionBatchActions}
        onToggleSelect={selection?.onToggleSelect ?? NOOP_TOGGLE_SELECT}
        onToggleSelectBooks={onToggleSelectBooks ?? NOOP_VISIBLE_BOOKS}
        onVisibleBooksChange={selection?.onVisibleBooksChange ?? NOOP_VISIBLE_BOOKS}
        isCheckingFileMetadata={isCheckingFileMetadata}
        onCheckFileMetadata={onCheckFileMetadata}
        heading={detail.name}
        beforeContent={narratorBeforeContent}
        customManageMenu={narratorManageMenu}
        persistFilters={false}
        hideNarratorFilter
        storageKeyPrefix="audiobook_narrator"
        authorMissingBooks={showMissing ? narratorMissingEntries : []}
        allowUnmonitorMissing={false}
        enableMissingDiscoveryControls
        libraryScopeControl={
          hasMultipleLibraries
            ? {
                value: effectiveLibraryScope,
                onChange: handleLibraryScopeChange,
              }
            : undefined
        }
        libraryNameMap={libraryNameMap}
        emptyMessage={
          detail.books.length === 0
            ? effectiveLibraryScope === 'all'
              ? 'No audiobooks found for this narrator across your libraries.'
              : 'No audiobooks found for this narrator in this library.'
            : 'No audiobooks match your current filter.'
        }
      />

      {showProvidersModal && (
        <CheckNarratorProvidersModal
          open={showProvidersModal}
          narratorName={detail.name}
          bookCount={detail.books.length}
          audibleRegion={audibleRegion}
          checkedAt={effectiveCheckedAt}
          lastCheckedIncludedHardcover={effectiveIncludeHardcover}
          includeHardcover={narratorDiscoveryIncludeHardcover}
          submitting={checkingProviders}
          onToggleIncludeHardcover={(enabled) =>
            updatePreferences({ narratorDiscoveryIncludeHardcover: enabled })
          }
          onClose={() => setShowProvidersModal(false)}
          onConfirm={() => void handleCheckProviders()}
        />
      )}

      {showDownloadModal && (
        <SeriesDownloadModal
          entityLabel="Narrator"
          seriesName={detail.name}
          books={detail.books}
          onClose={() => setShowDownloadModal(false)}
        />
      )}

      {showDeleteConfirm && detail.books.length > 0 && (
        <BatchDeleteModal
          books={detail.books}
          title={`Delete All Books by "${detail.name}"?`}
          batchLabel={`Narrator: ${detail.name}`}
          onClose={() => setShowDeleteConfirm(false)}
          onJobStarted={(job) => {
            setShowDeleteConfirm(false);
            onBatchJobStarted?.(job);
            void navigate(libraryPaths(libraryId).narrators, { replace: true });
          }}
        />
      )}
    </div>
  );
}

export { NarratorDetailView as NarratorDetailPage };
