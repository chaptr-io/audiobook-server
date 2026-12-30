import {
  BookCheck,
  BookOpen,
  Download,
  Folders,
  Loader2,
  Maximize2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { lazy, type ReactNode, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import {
  useDownloadEntry,
  useDownloadProgress,
  useDownloadsStore,
  useIsOnline,
} from '../../context/DownloadsContext';
import { usePlayerShallow } from '../../context/PlayerContext';
import { api } from '../../lib/api';
import { preloadCoverUrls } from '../../lib/cover-preload';
import { deleteOfflineEbook } from '../../lib/offline-db';
import type { BookDetail, BookSummary } from '../../types/api';
import { DownloadUpdateModal } from '../downloads/DownloadUpdateModal';
import { AddToCollectionModal } from '../library/AddToCollectionModal';
import { getBookSeriesSequence, SeriesSequenceBadge } from '../library/BookCard';
import { BookCover, buildCoverUrl } from '../library/BookCover';
import { showFeedbackSonnerToast } from '../ui/AppToaster';
import { ConfirmModal } from '../ui/ConfirmModal';
import { BookCoverControls } from './BookCoverControls';

const LazyCoverLightbox = lazy(() =>
  import('../ui/CoverLightbox').then((m) => ({ default: m.CoverLightbox }))
);

interface BookHeroSectionProps {
  displayBook: BookDetail;
  detail: BookDetail | null;
  hasFullDetail: boolean;
  isAdmin: boolean;
  canDownload: boolean;
  isCurrentBook: boolean;
  selectedVersionId?: string | null;
  isFinished: boolean;
  isInProgress: boolean;
  coverVersion: number;
  progressBusy: 'toggle-finished' | 'reset' | null;
  onToggleFinished: () => void;
  onResetProgress: () => void;
  onCoverUpdated: (
    updatedSummary: BookSummary,
    sidecarWritten: boolean,
    statusText: string
  ) => void;
  onStatusMsg: (msg: string | null) => void;
  metadataGrid: ReactNode;
}

export function BookHeroSection({
  displayBook,
  detail,
  hasFullDetail,
  isAdmin,
  canDownload,
  isCurrentBook,
  selectedVersionId = null,
  isFinished,
  isInProgress,
  coverVersion,
  progressBusy,
  onToggleFinished,
  onResetProgress,
  onCoverUpdated,
  onStatusMsg,
  metadataGrid,
}: BookHeroSectionProps) {
  const { t } = useTranslation('book');
  const navigate = useNavigate();
  const epubInputRef = useRef<HTMLInputElement | null>(null);
  const [ebookBusy, setEbookBusy] = useState(false);
  const [confirmRemoveEbook, setConfirmRemoveEbook] = useState(false);
  const [localEbook, setLocalEbook] = useState(detail?.ebook ?? null);
  useEffect(() => {
    setLocalEbook(detail?.ebook ?? null);
  }, [detail?.ebook, displayBook.id]);

  const handleUploadEbook = useCallback(
    async (file: File) => {
      setEbookBusy(true);
      try {
        const res = await api.uploadBookEbook(displayBook.id, file);
        setLocalEbook(res.ebook);
        showFeedbackSonnerToast({
          title: 'Companion EPUB attached',
          description: res.fellBackToManaged
            ? `"${res.ebook.filename}" stored in server data directory`
            : res.ebook.filename,
          tone: 'success',
        });
      } catch (err) {
        showFeedbackSonnerToast({
          title: 'Failed to upload EPUB',
          description: err instanceof Error ? err.message : undefined,
          tone: 'error',
        });
      } finally {
        setEbookBusy(false);
      }
    },
    [displayBook.id]
  );

  const handleConfirmRemoveEbook = useCallback(async () => {
    setEbookBusy(true);
    try {
      await api.deleteBookEbook(displayBook.id, true);
      await deleteOfflineEbook(displayBook.id);
      setLocalEbook(null);
      setConfirmRemoveEbook(false);
      showFeedbackSonnerToast({
        title: 'Companion EPUB removed',
        tone: 'success',
      });
    } catch (err) {
      showFeedbackSonnerToast({
        title: 'Failed to remove EPUB',
        description: err instanceof Error ? err.message : undefined,
        tone: 'error',
      });
    } finally {
      setEbookBusy(false);
    }
  }, [displayBook.id]);
  const player = usePlayerShallow((s) => ({
    isPlaying: s.isPlaying,
    togglePlay: s.togglePlay,
    playBook: s.playBook,
  }));
  const dl = useDownloadEntry(displayBook.id);
  const isOnline = useIsOnline();
  const dlProgress = useDownloadProgress(displayBook.id);
  const [confirmDeleteDownload, setConfirmDeleteDownload] = useState(false);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [collectionModalOpen, setCollectionModalOpen] = useState(false);
  const [failedCoverSrc, setFailedCoverSrc] = useState<string | null>(null);
  const [coverLightboxOpen, setCoverLightboxOpen] = useState(false);

  const heroCoverSrc = displayBook.hasCover
    ? buildCoverUrl(displayBook.coverUrl, { version: coverVersion, size: 'thumb' })
    : null;
  const fullCoverSrc = displayBook.hasCover
    ? buildCoverUrl(displayBook.coverUrl, { version: coverVersion, size: 'full' })
    : null;
  const canPreviewCover = Boolean(heroCoverSrc && failedCoverSrc !== heroCoverSrc);

  useEffect(() => {
    setCoverLightboxOpen(false);
    setFailedCoverSrc(null);
    setConfirmDeleteDownload(false);
    setUpdateModalOpen(false);
    setCollectionModalOpen(false);
  }, [displayBook.id]);

  const openCoverLightbox = useCallback(() => {
    if (!canPreviewCover) return;
    setCoverLightboxOpen(true);
  }, [canPreviewCover]);

  const closeCoverLightbox = useCallback(() => {
    setCoverLightboxOpen(false);
  }, []);

  const isBookDownloaded = dl?.status === 'downloaded';
  const playDisabled =
    !isBookDownloaded &&
    (Boolean(displayBook.missingAt) ||
      (hasFullDetail && Boolean(detail) && detail!.tracks.length === 0));
  // dl entry already subscribed via useDownloadEntry(displayBook.id)

  return (
    <>
      <div className="@container">
        <section className="grid grid-cols-1 gap-y-5 @[640px]:grid-cols-[auto_minmax(0,1fr)] @[640px]:grid-rows-[auto_1fr] @[640px]:gap-x-7 @[640px]:gap-y-0">
          <div className="relative order-1 mx-auto mb-2 aspect-square w-56 shrink-0 overflow-hidden rounded-2xl bg-stone-900 theme-cover-shadow ring-1 ring-stone-700/60 @[420px]:w-64 @[640px]:order-none @[640px]:row-span-2 @[640px]:mx-0 @[640px]:mb-0 @[640px]:self-start">
            {canPreviewCover ? (
              <button
                type="button"
                onClick={openCoverLightbox}
                onMouseEnter={() => preloadCoverUrls([fullCoverSrc])}
                onFocus={() => preloadCoverUrls([fullCoverSrc])}
                aria-label={`View larger cover for ${displayBook.title}`}
                title="Click to view larger cover"
                className="group/cover relative block h-full w-full cursor-zoom-in overflow-hidden rounded-2xl focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-amber-400"
              >
                <BookCover
                  bookId={displayBook.id}
                  title={displayBook.title}
                  author={displayBook.author}
                  coverUrl={displayBook.coverUrl}
                  coverVersion={coverVersion}
                  size="thumb"
                  priority
                  decoding="sync"
                  onImageError={() => setFailedCoverSrc(heroCoverSrc)}
                  className="transition-transform duration-200 group-hover/cover:scale-[1.03]"
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute left-3 top-3 flex h-8 w-8 items-center justify-center rounded-full bg-stone-950/75 text-stone-100 opacity-0 shadow-lg ring-1 ring-stone-700/60 backdrop-blur-sm transition-opacity duration-150 group-hover/cover:opacity-100 group-focus-visible/cover:opacity-100"
                >
                  <Maximize2 className="h-4 w-4" />
                </span>
              </button>
            ) : (
              <BookCover
                bookId={displayBook.id}
                title={displayBook.title}
                author={displayBook.author}
                coverUrl={null}
                coverVersion={coverVersion}
                size="thumb"
                priority
              />
            )}
            <SeriesSequenceBadge
              sequence={getBookSeriesSequence(displayBook)}
              className="right-3 top-3 z-10 px-2.5 py-0.5 text-xs"
            />
            {isAdmin && (
              <BookCoverControls
                detail={detail ?? displayBook}
                onCoverUpdated={onCoverUpdated}
                onStatusMsg={onStatusMsg}
              />
            )}
          </div>

          {/* Playback, Progress & Download Actions (title lives in page header) */}
          <div className="order-2 min-w-0 space-y-3 @[640px]:order-none @[640px]:col-start-2 @[640px]:row-start-1">
            {/* Playback, Progress & Download Actions */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={playDisabled}
                title={
                  playDisabled
                    ? displayBook.missingAt
                      ? 'Audio files are missing on disk'
                      : 'No playable audio tracks'
                    : undefined
                }
                onClick={() => {
                  if (isCurrentBook) {
                    void player.togglePlay();
                  } else {
                    void player.playBook(
                      displayBook.id,
                      selectedVersionId ? { versionId: selectedVersionId } : undefined
                    );
                  }
                }}
                className="inline-flex h-11 items-center justify-center gap-2 whitespace-nowrap rounded-full bg-amber-500 px-5 text-sm font-semibold text-stone-950 disabled:cursor-not-allowed disabled:opacity-40 sm:h-12"
              >
                {isCurrentBook && player.isPlaying ? (
                  <>
                    <Pause className="h-[18px] w-[18px] shrink-0 fill-current" />
                    <span>{t('actions.pause')}</span>
                  </>
                ) : (
                  <>
                    <Play className="h-[18px] w-[18px] shrink-0 fill-current" />
                    <span>{isInProgress ? t('actions.resume') : t('actions.play')}</span>
                  </>
                )}
              </button>

              {isInProgress ? (
                <div className="inline-flex h-11 shrink-0 items-center gap-0.5 sm:h-12">
                  <button
                    type="button"
                    disabled={progressBusy !== null}
                    onClick={onToggleFinished}
                    aria-label={isFinished ? 'Finished — mark as not finished' : 'Mark as finished'}
                    aria-pressed={isFinished}
                    title={
                      isFinished ? 'Mark as not finished and reset progress' : 'Mark as finished'
                    }
                    className={`m3-btn-morph inline-flex h-full w-11 items-center justify-center disabled:cursor-not-allowed disabled:opacity-50 sm:w-12 ${
                      isFinished
                        ? 'theme-accent-2-button rounded-2xl border'
                        : 'rounded-l-full rounded-r-md bg-stone-900/90 text-stone-300 hover:bg-stone-800 hover:text-stone-100'
                    }`}
                  >
                    {progressBusy === 'toggle-finished' ? (
                      <Loader2 className="h-[18px] w-[18px] shrink-0 animate-spin" />
                    ) : (
                      <BookCheck className="h-[18px] w-[18px] shrink-0" />
                    )}
                  </button>

                  <button
                    type="button"
                    disabled={progressBusy !== null}
                    onClick={onResetProgress}
                    aria-label="Reset listening progress"
                    title="Reset listening progress to unlistened (0:00)"
                    className="m3-btn-morph inline-flex h-full w-11 items-center justify-center rounded-l-md rounded-r-full bg-stone-900/90 text-stone-300 hover:bg-stone-800 hover:text-amber-300 disabled:cursor-not-allowed disabled:opacity-50 sm:w-12"
                  >
                    {progressBusy === 'reset' ? (
                      <Loader2 className="h-[18px] w-[18px] shrink-0 animate-spin" />
                    ) : (
                      <RotateCcw className="h-[18px] w-[18px] shrink-0" />
                    )}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={progressBusy !== null}
                  onClick={onToggleFinished}
                  aria-label={isFinished ? 'Finished — mark as not finished' : 'Mark as finished'}
                  aria-pressed={isFinished}
                  title={
                    isFinished ? 'Mark as not finished and reset progress' : 'Mark as finished'
                  }
                  className={`m3-btn-morph inline-flex h-11 w-11 shrink-0 items-center justify-center disabled:cursor-not-allowed disabled:opacity-50 sm:h-12 sm:w-12 ${
                    isFinished
                      ? 'theme-accent-2-button rounded-2xl border'
                      : 'rounded-full bg-stone-900/90 text-stone-300 hover:bg-stone-800 hover:text-stone-100'
                  }`}
                >
                  {progressBusy === 'toggle-finished' ? (
                    <Loader2 className="h-[18px] w-[18px] shrink-0 animate-spin" />
                  ) : (
                    <BookCheck className="h-[18px] w-[18px] shrink-0" />
                  )}
                </button>
              )}

              {dl?.status === 'downloading' ||
              dl?.status === 'queued' ||
              dl?.status === 'saving' ? (
                <button
                  type="button"
                  onClick={() => void useDownloadsStore.getState().cancelDownload(displayBook.id)}
                  title={
                    dl.status === 'saving'
                      ? 'Saving to device — click to cancel'
                      : 'Cancel download'
                  }
                  className="m3-btn-morph inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full bg-amber-500/15 px-4 text-xs font-semibold text-amber-200 hover:bg-amber-500/25 sm:h-12"
                >
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>
                    {dl.status === 'queued'
                      ? 'Queued'
                      : dl.status === 'saving'
                        ? 'Saving...'
                        : `${(() => {
                            const done = dlProgress?.bytesDownloaded ?? dl.bytesDownloaded;
                            const total = dlProgress?.totalBytes ?? dl.totalBytes;
                            return total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
                          })()}%`}
                  </span>
                  <X className="h-3.5 w-3.5 text-stone-400" />
                </button>
              ) : dl?.status === 'downloaded' ? (
                confirmDeleteDownload ? (
                  <div className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full bg-rose-950/60 px-2.5 sm:h-12">
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmDeleteDownload(false);
                        void useDownloadsStore.getState().deleteDownload(displayBook.id);
                      }}
                      className="rounded-full bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white"
                    >
                      Remove
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteDownload(false)}
                      className="m3-btn-morph rounded-full px-2.5 py-1.5 text-xs text-stone-300 hover:text-stone-100"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <div className="inline-flex items-center gap-1.5">
                    {canDownload && dl.syncStatus === 'update_available' && (
                      <button
                        type="button"
                        disabled={!isOnline}
                        onClick={() => setUpdateModalOpen(true)}
                        title={
                          isOnline
                            ? 'Server audio files changed — click to see what changed and update'
                            : 'Connect to the server to update'
                        }
                        className="m3-btn-morph inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full bg-amber-500/15 px-4 text-xs font-semibold text-amber-200 hover:bg-amber-500/25 disabled:cursor-not-allowed disabled:opacity-40 sm:h-12"
                      >
                        <RefreshCw className="h-4 w-4 shrink-0" />
                        <span>Update</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteDownload(true)}
                      title="Downloaded on this device — click to delete and switch back to streaming"
                      aria-label="Downloaded on this device — click to delete and switch back to streaming"
                      className="theme-accent-2-button m3-btn-morph inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border hover:border-rose-500/40 hover:bg-rose-950/40 hover:text-rose-200 sm:h-12 sm:w-12"
                    >
                      <Download className="h-[18px] w-[18px] shrink-0" />
                    </button>
                  </div>
                )
              ) : canDownload ? (
                <button
                  type="button"
                  disabled={
                    Boolean(displayBook.missingAt) ||
                    (hasFullDetail && Boolean(detail) && detail!.tracks.length === 0)
                  }
                  onClick={() => void useDownloadsStore.getState().downloadBook(displayBook.id)}
                  title="Download for offline playback"
                  aria-label="Download for offline playback"
                  className="m3-btn-morph inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-stone-900/90 text-stone-300 hover:bg-stone-800 hover:text-stone-100 disabled:cursor-not-allowed disabled:opacity-40 sm:h-12 sm:w-12"
                >
                  <Download className="h-[18px] w-[18px] shrink-0" />
                </button>
              ) : null}

              <button
                type="button"
                onClick={() => setCollectionModalOpen(true)}
                title="Add to Collection / Shelf"
                aria-label="Add to Collection"
                className="m3-btn-morph inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-stone-900/90 text-stone-300 hover:bg-stone-800 hover:text-stone-100 sm:h-12 sm:w-12"
              >
                <Folders className="h-[18px] w-[18px] shrink-0" />
              </button>

              {localEbook && (
                <button
                  type="button"
                  onClick={() => navigate(`/books/${displayBook.id}/read`)}
                  title={`Read ${localEbook.filename}`}
                  className="m3-btn-morph inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full border border-amber-500/35 bg-amber-500/15 px-4 text-xs font-semibold text-amber-200 hover:bg-amber-500/25 sm:h-12"
                >
                  <BookOpen className="h-4 w-4 shrink-0" />
                  <span>
                    Read
                    {detail?.readingProgress && detail.readingProgress.fraction > 0
                      ? ` · ${Math.round(detail.readingProgress.fraction * 100)}%`
                      : ''}
                  </span>
                </button>
              )}

              {isAdmin && (
                <>
                  <input
                    ref={epubInputRef}
                    id={`ebook-upload-${displayBook.id}`}
                    type="file"
                    accept=".epub,application/epub+zip"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (file) void handleUploadEbook(file);
                    }}
                  />
                  <button
                    type="button"
                    disabled={ebookBusy}
                    onClick={() => epubInputRef.current?.click()}
                    title={localEbook ? 'Replace companion EPUB' : 'Attach companion EPUB'}
                    aria-label={localEbook ? 'Replace companion EPUB' : 'Attach companion EPUB'}
                    className="m3-btn-morph inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-stone-900/90 text-stone-300 hover:bg-stone-800 hover:text-stone-100 disabled:opacity-40 sm:h-12 sm:w-12"
                  >
                    {ebookBusy ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Upload className="h-[18px] w-[18px] shrink-0" />
                    )}
                  </button>
                  {localEbook && (
                    <button
                      type="button"
                      disabled={ebookBusy}
                      onClick={() => setConfirmRemoveEbook(true)}
                      title="Remove companion EPUB"
                      aria-label="Remove companion EPUB"
                      className="m3-btn-morph inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-stone-900/90 text-stone-400 hover:bg-rose-950/60 hover:text-rose-300 disabled:opacity-40 sm:h-12 sm:w-12"
                    >
                      <Trash2 className="h-4 w-4 shrink-0" />
                    </button>
                  )}
                </>
              )}

              {confirmRemoveEbook && (
                <ConfirmModal
                  title="Remove Companion EPUB"
                  message={`Remove "${localEbook?.filename ?? 'companion EPUB'}" from this book?`}
                  confirmLabel="Remove"
                  tone="danger"
                  busy={ebookBusy}
                  onConfirm={() => void handleConfirmRemoveEbook()}
                  onClose={() => setConfirmRemoveEbook(false)}
                />
              )}

              <AddToCollectionModal
                isOpen={collectionModalOpen}
                bookIds={[displayBook.id]}
                bookLabel={displayBook.title}
                isAdmin={isAdmin}
                onClose={() => setCollectionModalOpen(false)}
              />
            </div>
          </div>

          {metadataGrid}
        </section>
      </div>

      {updateModalOpen && dl?.status === 'downloaded' && (
        <DownloadUpdateModal
          entry={dl}
          serverDetail={detail}
          onConfirm={() => useDownloadsStore.getState().redownloadBook(displayBook.id)}
          onClose={() => setUpdateModalOpen(false)}
        />
      )}

      {coverLightboxOpen && canPreviewCover && fullCoverSrc && (
        <Suspense fallback={null}>
          <LazyCoverLightbox
            src={fullCoverSrc}
            title={displayBook.title}
            subtitle={
              displayBook.authors.length > 0
                ? displayBook.authors.map((a) => a.name).join(', ')
                : displayBook.author
            }
            onClose={closeCoverLightbox}
          />
        </Suspense>
      )}
    </>
  );
}
