import {
  BookCheck,
  Download,
  Folders,
  Loader2,
  Maximize2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  X,
} from 'lucide-react';
import { lazy, type ReactNode, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useDownloads } from '../../context/DownloadsContext';
import { usePlayerState } from '../../context/PlayerContext';
import { preloadCoverUrls } from '../../lib/cover-preload';
import type { BookDetail, BookSummary } from '../../types/api';
import { AddToCollectionModal } from '../library/AddToCollectionModal';
import { getBookSeriesSequence, SeriesSequenceBadge } from '../library/BookCard';
import { BookCover, buildCoverUrl } from '../library/BookCover';
import { BookCoverControls } from './BookMetadataEditor';

const LazyCoverLightbox = lazy(() =>
  import('../ui/CoverLightbox').then((m) => ({ default: m.CoverLightbox }))
);

function BookHeroBackdrop({
  title,
  coverUrl,
  coverVersion,
}: {
  title: string;
  coverUrl: string | null;
  coverVersion: number;
}) {
  const src = buildCoverUrl(coverUrl, { version: coverVersion, size: 'thumb' });
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  useEffect(() => {
    if (!src) return;
    const img = imgRef.current;
    if (img?.complete && img.naturalWidth > 0) {
      setLoadedSrc(src);
    }
  }, [src]);

  const imgFailed = Boolean(src && failedSrc === src);
  const isReady = Boolean(src && loadedSrc === src);

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-0 isolate overflow-hidden select-none"
    >
      {src && !imgFailed ? (
        <img
          ref={imgRef}
          src={src}
          alt=""
          aria-hidden="true"
          loading="eager"
          decoding="async"
          fetchPriority="low"
          onLoad={() => setLoadedSrc(src)}
          onError={() => setFailedSrc(src)}
          className={`absolute inset-0 z-0 h-full w-full scale-125 object-cover blur-2xl saturate-125 transition-opacity duration-300 motion-reduce:transition-none ${
            isReady ? 'opacity-25' : 'opacity-0'
          }`}
        />
      ) : (
        <BookCover
          title={title}
          coverUrl={null}
          decorative
          className="absolute inset-0 z-0 scale-125 opacity-25 blur-2xl saturate-125"
        />
      )}
      <div className="absolute inset-0 z-10 transform-gpu bg-gradient-to-br from-stone-950/75 via-stone-950/88 to-stone-950/96" />
    </div>
  );
}

interface BookHeroSectionProps {
  displayBook: BookDetail;
  detail: BookDetail | null;
  hasFullDetail: boolean;
  isAdmin: boolean;
  canDownload: boolean;
  isCurrentBook: boolean;
  isFinished: boolean;
  isInProgress: boolean;
  showSubtitleUnderTitle: boolean;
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
  isFinished,
  isInProgress,
  showSubtitleUnderTitle,
  coverVersion,
  progressBusy,
  onToggleFinished,
  onResetProgress,
  onCoverUpdated,
  onStatusMsg,
  metadataGrid,
}: BookHeroSectionProps) {
  const player = usePlayerState();
  const downloads = useDownloads();
  const [confirmDeleteDownload, setConfirmDeleteDownload] = useState(false);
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
  }, [displayBook.id]);

  const openCoverLightbox = useCallback(() => {
    if (!canPreviewCover) return;
    setCoverLightboxOpen(true);
  }, [canPreviewCover]);

  const closeCoverLightbox = useCallback(() => {
    setCoverLightboxOpen(false);
  }, []);

  const isBookDownloaded = downloads.isDownloaded(displayBook.id);
  const playDisabled =
    !isBookDownloaded &&
    (Boolean(displayBook.missingAt) ||
      (hasFullDetail && Boolean(detail) && detail!.tracks.length === 0));
  const dl = downloads.getDownload(displayBook.id);

  return (
    <>
      <section className="relative isolate overflow-hidden rounded-2xl border border-stone-800/75 bg-stone-900/45 p-4 sm:p-6">
        <BookHeroBackdrop
          title={displayBook.title}
          coverUrl={displayBook.coverUrl}
          coverVersion={coverVersion}
        />
        <div className="relative z-10 grid grid-cols-1 gap-y-5 md:grid-cols-[auto_minmax(0,1fr)] md:grid-rows-[auto_1fr] md:gap-x-7 md:gap-y-0">
          <div className="relative order-1 mx-auto mb-2 aspect-square w-56 shrink-0 overflow-hidden rounded-2xl bg-stone-900 theme-cover-shadow ring-1 ring-stone-700/60 sm:w-64 md:order-none md:row-span-2 md:mx-0 md:mb-0 md:self-start">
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
            {isAdmin && hasFullDetail && detail && (
              <BookCoverControls
                detail={detail}
                onCoverUpdated={onCoverUpdated}
                onStatusMsg={onStatusMsg}
              />
            )}
          </div>

          {/* Subtitle & Playback, Progress & Download Actions (title lives in sticky header) */}
          <div className="order-2 min-w-0 space-y-3 md:order-none md:col-start-2 md:row-start-1">
            {showSubtitleUnderTitle && displayBook.subtitle && (
              <p className="text-xl font-normal text-stone-200">{displayBook.subtitle}</p>
            )}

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
                    void player.playBook(displayBook.id);
                  }
                }}
                className="inline-flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-amber-500 px-3.5 text-sm font-semibold text-stone-950 shadow-md shadow-amber-500/15 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {isCurrentBook && player.isPlaying ? (
                  <>
                    <Pause className="h-4 w-4 shrink-0 fill-current" />
                    <span>Pause</span>
                  </>
                ) : (
                  <>
                    <Play className="h-4 w-4 shrink-0 fill-current" />
                    <span>{isInProgress ? 'Resume' : 'Play'}</span>
                  </>
                )}
              </button>

              {isInProgress ? (
                <div className="inline-flex h-9 shrink-0 items-center divide-x divide-stone-800/80 overflow-hidden rounded-xl border border-stone-800 bg-stone-900/80">
                  <button
                    type="button"
                    disabled={progressBusy !== null}
                    onClick={onToggleFinished}
                    aria-label={isFinished ? 'Finished — mark as not finished' : 'Mark as finished'}
                    aria-pressed={isFinished}
                    title={
                      isFinished ? 'Mark as not finished and reset progress' : 'Mark as finished'
                    }
                    className={`inline-flex h-full w-9 items-center justify-center transition disabled:cursor-not-allowed disabled:opacity-50 ${
                      isFinished
                        ? 'bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/20'
                        : 'text-stone-300 hover:bg-stone-800 hover:text-stone-100'
                    }`}
                  >
                    {progressBusy === 'toggle-finished' ? (
                      <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                    ) : (
                      <BookCheck className="h-4 w-4 shrink-0" />
                    )}
                  </button>

                  <button
                    type="button"
                    disabled={progressBusy !== null}
                    onClick={onResetProgress}
                    aria-label="Reset listening progress"
                    title="Reset listening progress to unlistened (0:00)"
                    className="inline-flex h-full w-9 items-center justify-center text-stone-300 transition hover:bg-stone-800 hover:text-amber-300 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {progressBusy === 'reset' ? (
                      <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                    ) : (
                      <RotateCcw className="h-4 w-4 shrink-0" />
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
                  className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border transition disabled:cursor-not-allowed disabled:opacity-50 ${
                    isFinished
                      ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/20'
                      : 'border-stone-800 bg-stone-900 text-stone-300 hover:border-stone-700 hover:bg-stone-800 hover:text-stone-100'
                  }`}
                >
                  {progressBusy === 'toggle-finished' ? (
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                  ) : (
                    <BookCheck className="h-4 w-4 shrink-0" />
                  )}
                </button>
              )}

              {dl?.status === 'downloading' ||
              dl?.status === 'queued' ||
              dl?.status === 'saving' ? (
                <button
                  type="button"
                  onClick={() => void downloads.cancelDownload(displayBook.id)}
                  title={
                    dl.status === 'saving'
                      ? 'Saving to device — click to cancel'
                      : 'Cancel download'
                  }
                  className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 text-xs font-medium text-amber-200 transition hover:bg-amber-500/20"
                >
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>
                    {dl.status === 'queued'
                      ? 'Queued'
                      : dl.status === 'saving'
                        ? 'Saving...'
                        : `${
                            dl.totalBytes > 0
                              ? Math.min(
                                  100,
                                  Math.round((dl.bytesDownloaded / dl.totalBytes) * 100)
                                )
                              : 0
                          }%`}
                  </span>
                  <X className="h-3.5 w-3.5 text-stone-400" />
                </button>
              ) : dl?.status === 'downloaded' ? (
                confirmDeleteDownload ? (
                  <div className="inline-flex h-9 shrink-0 items-center gap-1 rounded-xl border border-rose-500/40 bg-rose-950/50 px-2">
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmDeleteDownload(false);
                        void downloads.deleteDownload(displayBook.id);
                      }}
                      className="rounded-lg bg-rose-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-rose-500"
                    >
                      Remove
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteDownload(false)}
                      className="rounded-lg px-2 py-1 text-xs text-stone-300 hover:text-stone-100"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <div className="inline-flex items-center gap-1.5">
                    {canDownload && dl.syncStatus === 'update_available' && (
                      <button
                        type="button"
                        disabled={!downloads.isOnline}
                        onClick={() => void downloads.redownloadBook(displayBook.id)}
                        title={
                          downloads.isOnline
                            ? 'Server audio files changed — click to re-download updated files'
                            : 'Connect to the server to update'
                        }
                        className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/25 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <RefreshCw className="h-3.5 w-3.5 shrink-0" />
                        <span>Update</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteDownload(true)}
                      title="Downloaded on this device — click to delete and switch back to streaming"
                      aria-label="Downloaded on this device — click to delete and switch back to streaming"
                      className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-emerald-500/40 bg-emerald-500/15 text-emerald-300 transition hover:border-rose-500/40 hover:bg-rose-950/40 hover:text-rose-200"
                    >
                      <Download className="h-4 w-4 shrink-0" />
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
                  onClick={() => void downloads.downloadBook(displayBook.id)}
                  title="Download for offline playback"
                  aria-label="Download for offline playback"
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-stone-800 bg-stone-900 text-stone-300 transition hover:border-stone-700 hover:bg-stone-800 hover:text-stone-100 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Download className="h-4 w-4 shrink-0" />
                </button>
              ) : null}

              <button
                type="button"
                onClick={() => setCollectionModalOpen(true)}
                title="Add to Collection / Shelf"
                aria-label="Add to Collection"
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-stone-800 bg-stone-900 text-stone-300 transition hover:border-stone-700 hover:bg-stone-800 hover:text-stone-100"
              >
                <Folders className="h-4 w-4 shrink-0" />
              </button>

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
        </div>
      </section>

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
