import {
  AlignLeft,
  ChevronDown,
  ChevronUp,
  ImagePlus,
  Link2,
  Loader2,
  Save,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  type ChangeEvent,
  type FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { BatchDeleteModal } from '../components/batch/BatchDeleteModal';
import type { SelectionBatchActions } from '../components/batch/SelectionManageMenu';
import { PageLoadingPlaceholder } from '../components/layout/PageLoadingBar';
import { AuthorMatchPanel } from '../components/library/AuthorMatchPanel';
import { AuthorPortrait } from '../components/library/BrowseViews';
import { SeriesDownloadModal } from '../components/library/SeriesDownloadModal';
import { ClearableInput } from '../components/ui/ClearableInput';
import { LazyRichTextEditor } from '../components/ui/LazyRichTextEditor';
import { RichText } from '../components/ui/RichText';
import { useAuth } from '../context/AuthContext';
import { useDownloadsShallow } from '../context/DownloadsContext';
import { useHeaderBackAction } from '../context/HeaderBackContext';
import { usePageAmbientCover } from '../context/PageAmbientContext';
import { usePlayerSelector } from '../context/PlayerContext';
import { ApiError, api } from '../lib/api';
import { buildCoverUrl } from '../lib/cover-url';
import { writeSessionDetail } from '../lib/detail-session-cache';
import { libraryPaths } from '../lib/library-routes';
import {
  type DetailLibraryScope,
  readStoredDetailLibraryScope,
  writeStoredDetailLibraryScope,
} from '../lib/library-scope';
import { canUserDownload } from '../lib/permissions';
import { isBookFinished } from '../lib/progress';
import { authorDetailQueryOptions, authorSessionKey } from '../lib/queries/detail-queries';
import { useAppQuery, useAppQueryClient } from '../lib/query-client';
import { queryKeys } from '../lib/query-keys';
import { summarizeSeriesDownloads } from '../lib/series-downloads';
import { buildAuthorMissingBookItems, isUpcomingRelease } from '../lib/series-missing';
import { buildLibraryNameMap } from '../lib/useAllLibrariesSearchData';
import { useUnmonitoredMissingBooks } from '../lib/useUnmonitoredMissingBooks';
import type {
  AuthorDetail,
  BatchJob,
  BookSummary,
  LibrarySummary,
  SeriesSummary,
} from '../types/api';
import { LibraryPage } from './LibraryPage';

const AUTHOR_LIBRARY_SCOPE_STORAGE_KEY = 'audiobook_author_library_scope';

interface AuthorDetailPageProps {
  libraryId: string | null;
  libraries?: LibrarySummary[];
  libraryBooks: BookSummary[];
  seriesList: SeriesSummary[];
  search: string;
  isAdmin: boolean;
  coverVersions: Record<string, number>;
  refreshKey: number;
  activeBookId: string | null;
  isPlaying: boolean;
  onQuickPlay: (book: BookSummary) => void;
  onEntityUpdated: () => void;
  selectedIds: Set<string>;
  selectionMode?: boolean;
  selectionBatchActions?: SelectionBatchActions;
  onToggleSelect: (book: BookSummary, orderedBooks: BookSummary[], shiftKey: boolean) => void;
  onToggleSelectBooks: (books: BookSummary[]) => void;
  onToggleSelectionMode?: () => void;
  onVisibleBooksChange: (books: BookSummary[]) => void;
  isCheckingFileMetadata?: boolean;
  onCheckFileMetadata?: (onlyUnchecked: boolean) => void;
  onBatchJobStarted?: (job: BatchJob) => void;
}

export function AuthorDetailPage({
  libraryId,
  libraries = [],
  libraryBooks,
  seriesList,
  search,
  isAdmin: isAdminProp,
  coverVersions,
  refreshKey: _refreshKey,
  activeBookId,
  isPlaying,
  onQuickPlay,
  onEntityUpdated,
  selectedIds,
  selectionMode,
  selectionBatchActions,
  onToggleSelect,
  onToggleSelectBooks,
  onToggleSelectionMode,
  onVisibleBooksChange,
  isCheckingFileMetadata = false,
  onCheckFileMetadata,
  onBatchJobStarted,
}: AuthorDetailPageProps) {
  const { id: authorId } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const downloads = useDownloadsShallow((s) => ({
    items: s.items,
    getDownload: s.getDownload,
    cancelDownloads: s.cancelDownloads,
  }));
  const canDownload = canUserDownload(user);
  const customSearchLinks = usePlayerSelector((s) => s.customSearchLinks);
  const isAdmin = isAdminProp || user?.role === 'admin';
  const paths = libraryPaths(libraryId);
  const queryClient = useAppQueryClient();
  const [showDownloadModal, setShowDownloadModal] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  const hasMultipleLibraries = libraries.length > 1;
  const [libraryScope, setLibraryScope] = useState<DetailLibraryScope>(() =>
    readStoredDetailLibraryScope(AUTHOR_LIBRARY_SCOPE_STORAGE_KEY)
  );
  const effectiveLibraryScope: DetailLibraryScope = hasMultipleLibraries ? libraryScope : 'current';
  const queryLibraryId = effectiveLibraryScope === 'all' ? undefined : libraryId;
  const libraryNameMap = useMemo(
    () => (effectiveLibraryScope === 'all' ? buildLibraryNameMap(libraries) : undefined),
    [effectiveLibraryScope, libraries]
  );
  const handleLibraryScopeChange = useCallback((next: DetailLibraryScope) => {
    setLibraryScope(next);
    writeStoredDetailLibraryScope(AUTHOR_LIBRARY_SCOPE_STORAGE_KEY, next);
  }, []);

  const authorQuery = useAppQuery({
    ...authorDetailQueryOptions(authorId ?? '', queryLibraryId),
    enabled: Boolean(authorId),
    placeholderData: (prev) => (prev && prev.id === authorId ? prev : undefined),
  });
  const detail = authorId && authorQuery.data?.id === authorId ? authorQuery.data : null;
  const loading = Boolean(authorId) && authorQuery.isLoading && !detail;

  const setDetail = useCallback(
    (updater: AuthorDetail | null | ((prev: AuthorDetail | null) => AuthorDetail | null)) => {
      if (!authorId) return;
      const key = queryKeys.authors.detail(authorId, queryLibraryId);
      const next = queryClient.setQueryData<AuthorDetail | undefined>(key, (prev) => {
        const current = prev ?? null;
        const resolved = typeof updater === 'function' ? updater(current) : updater;
        return resolved ?? undefined;
      });
      if (next && next.id === authorId) {
        writeSessionDetail(authorSessionKey(authorId, queryLibraryId), next);
      }
    },
    [authorId, queryClient, queryLibraryId]
  );

  const [editing, setEditing] = useState(false);
  const [matching, setMatching] = useState(false);
  const [bioOpen, setBioOpen] = useState(false);
  const [name, setName] = useState(detail?.name ?? '');
  const [bio, setBio] = useState(detail?.bio ?? '');
  const [imageUrlInput, setImageUrlInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [deletingImage, setDeletingImage] = useState(false);
  const [checkingAudible, setCheckingAudible] = useState(false);
  const [showMissing, setShowMissing] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('audiobook_author_show_missing');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem('audiobook_author_show_missing', String(showMissing));
    } catch {
      // Ignore storage errors
    }
  }, [showMissing]);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const setError = setActionError;
  const error =
    actionError ??
    (authorQuery.isError && !detail
      ? authorQuery.error instanceof ApiError
        ? authorQuery.error.message
        : 'Failed to load author'
      : null);
  const portraitInputRef = useRef<HTMLInputElement | null>(null);
  const loadedAuthorIdRef = useRef<string | null>(detail?.id ?? null);
  const editingRef = useRef(editing);
  editingRef.current = editing;

  useEffect(() => {
    if (!authorId) return;
    if (loadedAuthorIdRef.current !== authorId) {
      setEditing(false);
      setMatching(false);
      setBioOpen(false);
      setCheckingAudible(false);
      setShowDeleteConfirm(false);
      setActionError(null);
      setStatusMsg(null);
    }
  }, [authorId]);

  useEffect(() => {
    if (!detail || detail.id !== authorId) return;
    const isAuthorSwitch = loadedAuthorIdRef.current !== detail.id;
    loadedAuthorIdRef.current = detail.id;
    if (isAuthorSwitch || !editingRef.current) {
      setName(detail.name);
      setBio(detail.bio ?? '');
    }
  }, [authorId, detail]);

  const hydratedBooks = useMemo(() => {
    if (!detail) return [];
    const progressById = new Map<string, BookSummary['progress']>();
    for (const b of libraryBooks) {
      progressById.set(b.id, b.progress);
    }
    return detail.books.map((book) =>
      progressById.has(book.id) ? { ...book, progress: progressById.get(book.id) ?? null } : book
    );
  }, [detail, libraryBooks]);

  const completedCount = useMemo(
    () => hydratedBooks.filter((b) => isBookFinished(b)).length,
    [hydratedBooks]
  );

  const downloadSummary = useMemo(
    () =>
      hydratedBooks.length > 0
        ? summarizeSeriesDownloads(hydratedBooks, downloads.getDownload, false)
        : null,
    [hydratedBooks, downloads]
  );

  const { unmonitoredKeys } = useUnmonitoredMissingBooks();

  const authorMissingEntries = useMemo(
    () =>
      buildAuthorMissingBookItems(detail?.audibleMissingBooks, customSearchLinks, {
        unmonitoredKeys,
        includeUnmonitored: true,
      }),
    [detail?.audibleMissingBooks, customSearchLinks, unmonitoredKeys]
  );

  const authorReleasedMissingCount = useMemo(
    () =>
      authorMissingEntries.filter(
        (entry) => !entry.missing.isUnmonitored && !entry.missing.isUpcoming
      ).length,
    [authorMissingEntries]
  );

  const authorUpcomingCount = useMemo(
    () =>
      authorMissingEntries.filter(
        (entry) => !entry.missing.isUnmonitored && entry.missing.isUpcoming
      ).length,
    [authorMissingEntries]
  );

  const handleCheckAudibleMissing = async () => {
    if (!detail || checkingAudible) return;
    const targetAuthorId = detail.id;
    setCheckingAudible(true);
    setError(null);
    setStatusMsg(null);
    try {
      const res = isAdmin
        ? await api.refreshAuthorAudibleMissing(targetAuthorId, {
            libraryId: queryLibraryId ?? undefined,
          })
        : await api.getAuthorAudibleMissing(targetAuthorId, {
            libraryId: queryLibraryId ?? undefined,
          });
      if (loadedAuthorIdRef.current !== targetAuthorId) return;
      setDetail((prev) => {
        if (!prev || prev.id !== targetAuthorId) return prev;
        return {
          ...prev,
          audibleMissingCount: res.missingCount,
          audibleCheckedAt: res.checkedAt,
          audibleCheckedRegion: res.region,
          audibleMissingBooks: res.items,
        };
      });
      setShowMissing(true);
      const upcomingOnCheck = res.items.filter(
        (item) => !unmonitoredKeys.has(`asin:${item.asin}`) && isUpcomingRelease(item.publishedDate)
      ).length;
      if (res.missingCount > 0 && upcomingOnCheck > 0) {
        setStatusMsg(
          `Found ${res.missingCount} missing ${res.missingCount === 1 ? 'book' : 'books'} and ${upcomingOnCheck} upcoming ${upcomingOnCheck === 1 ? 'release' : 'releases'} on Audible.`
        );
      } else if (res.missingCount > 0) {
        setStatusMsg(
          `Found ${res.missingCount} missing ${res.missingCount === 1 ? 'book' : 'books'} on Audible.`
        );
      } else if (upcomingOnCheck > 0) {
        setStatusMsg(
          `No missing books found on Audible (${upcomingOnCheck} upcoming ${upcomingOnCheck === 1 ? 'release' : 'releases'}).`
        );
      } else {
        setStatusMsg('No missing books found on Audible for this author.');
      }
    } catch (err) {
      if (loadedAuthorIdRef.current !== targetAuthorId) return;
      setError(err instanceof ApiError ? err.message : 'Audible lookup failed');
    } finally {
      if (loadedAuthorIdRef.current === targetAuthorId) {
        setCheckingAudible(false);
      }
    }
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    setSaving(true);
    setError(null);
    setStatusMsg(null);
    try {
      const updated = await api.updateAuthor(detail.id, {
        name: name.trim() || detail.name,
        bio: bio.trim() || null,
      });
      setDetail((prev) =>
        prev
          ? {
              ...prev,
              name: updated.name,
              bio: updated.bio,
              imageUrl: updated.imageUrl,
              updatedAt: updated.updatedAt,
            }
          : prev
      );
      setEditing(false);
      setStatusMsg('Author details saved.');
      onEntityUpdated();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to update author');
    } finally {
      setSaving(false);
    }
  };

  const handlePortraitFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !detail) return;
    setUploadingImage(true);
    setError(null);
    setStatusMsg(null);
    try {
      const res = await api.uploadAuthorImage(detail.id, file);
      setDetail((prev) =>
        prev ? { ...prev, imageUrl: res.imageUrl, updatedAt: res.updatedAt } : prev
      );
      setStatusMsg('Author portrait updated.');
      onEntityUpdated();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to upload author portrait');
    } finally {
      setUploadingImage(false);
    }
  };

  const handleFetchImageUrl = async () => {
    if (!detail) return;
    const trimmed = imageUrlInput.trim();
    if (!trimmed) {
      setError('Enter an HTTPS image URL first.');
      return;
    }
    setUploadingImage(true);
    setError(null);
    setStatusMsg(null);
    try {
      const res = await api.setAuthorImageFromUrl(detail.id, trimmed);
      setDetail((prev) =>
        prev ? { ...prev, imageUrl: res.imageUrl, updatedAt: res.updatedAt } : prev
      );
      setImageUrlInput('');
      setStatusMsg('Author portrait downloaded.');
      onEntityUpdated();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to fetch portrait from URL');
    } finally {
      setUploadingImage(false);
    }
  };

  const handleDeletePortrait = async () => {
    if (!detail) return;
    setDeletingImage(true);
    setError(null);
    setStatusMsg(null);
    try {
      const res = await api.deleteAuthorImage(detail.id);
      setDetail((prev) => (prev ? { ...prev, imageUrl: null, updatedAt: res.updatedAt } : prev));
      setStatusMsg('Author portrait removed.');
      onEntityUpdated();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to remove author portrait');
    } finally {
      setDeletingImage(false);
    }
  };

  const ambientCover = useMemo(() => {
    if (detail?.imageUrl) {
      return {
        src: detail.updatedAt
          ? `${detail.imageUrl}${detail.imageUrl.includes('?') ? '&' : '?'}v=${encodeURIComponent(detail.updatedAt)}`
          : detail.imageUrl,
        palette: null,
      };
    }
    const firstBook = hydratedBooks.find((b) => Boolean(b.coverUrl)) ?? null;
    if (!firstBook?.coverUrl) return { src: null, palette: null };
    return {
      src: buildCoverUrl(firstBook.coverUrl, {
        version: coverVersions[firstBook.id] ?? 0,
        size: 'thumb',
      }),
      palette: firstBook.coverPalette ?? null,
    };
  }, [detail?.imageUrl, detail?.updatedAt, hydratedBooks, coverVersions]);
  usePageAmbientCover(ambientCover.src, ambientCover.palette);
  useHeaderBackAction({ to: paths.authors, label: 'Back to Authors' });

  if (loading && !detail) {
    return <PageLoadingPlaceholder active={true} variant="detail" />;
  }
  if (!detail) {
    return <p className="text-sm text-rose-300">{error ?? 'Author not found'}</p>;
  }

  const authorProfileContent = (
    <div className="space-y-4">
      <div className="flex flex-col items-start gap-5 sm:flex-row sm:gap-7">
        <div className="group relative aspect-[4/5] w-32 shrink-0 overflow-hidden rounded-xl bg-stone-900 theme-cover-shadow sm:w-40">
          <AuthorPortrait
            name={detail.name}
            imageUrl={detail.imageUrl}
            updatedAt={detail.updatedAt}
            priority
          />
          {isAdmin && (
            <>
              <input
                ref={portraitInputRef}
                id="author-detail-portrait-upload"
                name="portrait"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={handlePortraitFileChange}
                className="hidden"
              />
              <button
                type="button"
                disabled={uploadingImage}
                onClick={() => portraitInputRef.current?.click()}
                title="Upload author portrait"
                className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-1.5 bg-stone-950/75 py-1.5 text-xs font-medium text-stone-100 transition focus:opacity-100 disabled:opacity-75 sm:inset-0 sm:flex-col sm:bg-stone-950/65 sm:py-0 sm:opacity-0 sm:group-hover:opacity-100"
              >
                {uploadingImage ? (
                  <Loader2 className="h-5 w-5 animate-spin text-amber-400" />
                ) : (
                  <ImagePlus className="h-5 w-5 text-amber-400" />
                )}
                <span>{detail.imageUrl ? 'Change Photo' : 'Add Photo'}</span>
              </button>
            </>
          )}
        </div>

        <div className="w-full min-w-0 flex-1 space-y-2 pt-0.5">
          {completedCount > 0 && (
            <p className="text-xs text-stone-400">
              {completedCount} {completedCount === 1 ? 'book' : 'books'} finished
            </p>
          )}
          {detail.bio && (
            <div className="max-w-3xl rounded-xl border border-stone-800/90 bg-stone-900/70">
              <button
                type="button"
                aria-expanded={bioOpen}
                onClick={() => setBioOpen((v) => !v)}
                className={`flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-3.5 text-left transition hover:bg-stone-800/40 ${
                  bioOpen ? 'rounded-t-xl' : 'rounded-xl'
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <AlignLeft className="h-4 w-4 shrink-0 text-amber-400" />
                  <span className="text-sm font-semibold text-stone-100">Biography</span>
                </div>
                {bioOpen ? (
                  <ChevronUp className="h-4 w-4 text-stone-400" />
                ) : (
                  <ChevronDown className="h-4 w-4 text-stone-400" />
                )}
              </button>

              {bioOpen && (
                <div className="border-t border-stone-800/80 p-4">
                  <RichText
                    content={detail.bio}
                    className="text-sm leading-relaxed text-stone-300 [&_strong]:text-stone-100"
                  />
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {statusMsg && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-300">
          {statusMsg}
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-300">
          {error}
        </div>
      )}

      {isAdmin && matching && (
        <AuthorMatchPanel
          author={detail}
          onClose={() => setMatching(false)}
          onApplied={(res) => {
            setDetail((prev) =>
              prev
                ? {
                    ...prev,
                    name: res.author.name,
                    bio: res.author.bio,
                    imageUrl: res.author.imageUrl,
                    updatedAt: res.author.updatedAt,
                  }
                : prev
            );
            setName(res.author.name);
            setBio(res.author.bio ?? '');
            setMatching(false);
            if (res.imageError) {
              setError(`Saved author metadata, but portrait failed: ${res.imageError}`);
            } else {
              setStatusMsg(
                res.imageUpdated
                  ? 'Applied author photo and metadata from Audnexus.'
                  : 'Applied author metadata from Audnexus.'
              );
            }
            onEntityUpdated();
          }}
        />
      )}

      {isAdmin && editing && (
        <form
          onSubmit={handleSave}
          className="space-y-4 rounded-2xl border border-stone-800 bg-stone-900/60 p-4 sm:p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-stone-100">Edit Author</h3>
            <button
              type="button"
              onClick={() => {
                setEditing(false);
                setMatching(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-300 transition hover:bg-amber-500/20"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Auto-fetch from Audnexus
            </button>
          </div>

          <div>
            <label htmlFor="author-edit-name" className="mb-1 block text-xs text-stone-400">
              Author Name
            </label>
            <ClearableInput
              id="author-edit-name"
              name="authorName"
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              onClear={() => setName('')}
              clearLabel="Clear author name"
              className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100 outline-none focus:border-amber-500"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs text-stone-400">Biography</label>
            <LazyRichTextEditor
              rows={4}
              value={bio}
              onChange={setBio}
              disabled={saving}
              ariaLabel="Author biography"
              placeholder="Optional author biography..."
            />
          </div>

          <div className="space-y-2 rounded-xl border border-stone-800/80 bg-stone-950/50 p-3">
            <label className="block text-xs font-medium text-stone-300">Portrait Image</label>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={uploadingImage}
                onClick={() => portraitInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 bg-stone-900 px-3 py-1.5 text-xs font-medium text-stone-200 transition hover:bg-stone-800 disabled:opacity-60"
              >
                {uploadingImage ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ImagePlus className="h-3.5 w-3.5" />
                )}
                Upload Image
              </button>
              {detail.imageUrl && (
                <button
                  type="button"
                  disabled={deletingImage}
                  onClick={handleDeletePortrait}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-300 transition hover:bg-rose-500/20 disabled:opacity-60"
                >
                  {deletingImage ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="h-3.5 w-3.5" />
                  )}
                  Remove Photo
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-2 pt-1">
              <ClearableInput
                id="author-portrait-url"
                name="portraitUrl"
                aria-label="Author portrait image URL"
                type="url"
                clearSize="sm"
                wrapperClassName="min-w-[220px] flex-1"
                value={imageUrlInput}
                onChange={(e) => setImageUrlInput(e.target.value)}
                onClear={() => setImageUrlInput('')}
                clearLabel="Clear image URL"
                placeholder="Or paste an HTTPS image URL..."
                className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-1.5 text-xs text-stone-100 placeholder:text-stone-500 outline-none focus:border-amber-500"
              />
              <button
                type="button"
                disabled={uploadingImage || !imageUrlInput.trim()}
                onClick={handleFetchImageUrl}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-300 transition hover:bg-amber-500/20 disabled:opacity-50"
              >
                {uploadingImage ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Link2 className="h-3.5 w-3.5" />
                )}
                Fetch URL
              </button>
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setName(detail.name);
                setBio(detail.bio ?? '');
                setEditing(false);
              }}
              className="rounded-lg border border-stone-700 bg-stone-900 px-3.5 py-2 text-xs font-medium text-stone-300 hover:bg-stone-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={
                saving ||
                !name.trim() ||
                (name.trim() === detail.name.trim() && bio.trim() === (detail.bio ?? '').trim())
              }
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {saving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              Save Author
            </button>
          </div>
        </form>
      )}
    </div>
  );

  return (
    <div className="pb-8">
      <LibraryPage
        books={hydratedBooks}
        seriesList={seriesList}
        libraryId={libraryId}
        search={search}
        isAdmin={isAdmin}
        coverVersions={coverVersions}
        activeBookId={activeBookId}
        isPlaying={isPlaying}
        onQuickPlay={onQuickPlay}
        selectedIds={selectedIds}
        selectionMode={selectionMode}
        selectionBatchActions={selectionBatchActions}
        onToggleSelect={onToggleSelect}
        onToggleSelectBooks={onToggleSelectBooks}
        onToggleSelectionMode={onToggleSelectionMode}
        onVisibleBooksChange={onVisibleBooksChange}
        isCheckingFileMetadata={isCheckingFileMetadata}
        onCheckFileMetadata={onCheckFileMetadata}
        heading={detail.name}
        beforeContent={authorProfileContent}
        authorMissingActions={{
          checking: checkingAudible,
          checkedAt: detail.audibleCheckedAt,
          missingCount: authorReleasedMissingCount,
          upcomingCount: authorUpcomingCount,
          showMissing,
          onCheckAudible: () => void handleCheckAudibleMissing(),
          onToggleShowMissing: () => setShowMissing((v) => !v),
          downloadSummary,
          canDownload,
          onOpenDownloadModal: () => setShowDownloadModal(true),
          onCancelDownloads: () => {
            if (downloadSummary) {
              void downloads.cancelDownloads(downloadSummary.activeBooks.map((b) => b.id));
            }
          },
          ...(isAdmin
            ? {
                editing,
                onToggleEdit: () => {
                  setName(detail.name);
                  setBio(detail.bio ?? '');
                  setMatching(false);
                  setEditing((v) => !v);
                },
                matching,
                onToggleMatch: () => {
                  setEditing(false);
                  setMatching((v) => !v);
                },
                ...(hydratedBooks.length > 0
                  ? {
                      onDeleteAllBooks: () => setShowDeleteConfirm(true),
                    }
                  : {}),
              }
            : {}),
        }}
        persistFilters={false}
        hideAuthorFilter
        storageKeyPrefix="audiobook_author"
        authorMissingBooks={showMissing ? authorMissingEntries : []}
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
          hydratedBooks.length === 0
            ? effectiveLibraryScope === 'all'
              ? 'No audiobooks by this author across your libraries.'
              : 'No audiobooks by this author in this library.'
            : 'No audiobooks match your current filter.'
        }
      />
      {showDownloadModal && (
        <SeriesDownloadModal
          entityLabel="Author"
          seriesName={detail.name}
          books={hydratedBooks}
          onClose={() => setShowDownloadModal(false)}
        />
      )}
      {showDeleteConfirm && hydratedBooks.length > 0 && (
        <BatchDeleteModal
          books={hydratedBooks}
          title={`Delete All Books by "${detail.name}"?`}
          batchLabel={`Author: ${detail.name}`}
          onClose={() => setShowDeleteConfirm(false)}
          onJobStarted={(job) => {
            setShowDeleteConfirm(false);
            onBatchJobStarted?.(job);
            void navigate(paths.authors, { replace: true });
          }}
        />
      )}
    </div>
  );
}
