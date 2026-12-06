import {
  AlertCircle,
  Bookmark as BookmarkIcon,
  Download,
  HardDrive,
  List,
  ListMusic,
  Loader2,
  Lock,
  Minus,
  Moon,
  Pause,
  Play,
  Plus,
  Radio,
  RotateCcw,
  RotateCw,
  SkipBack,
  SkipForward,
  Sliders,
  Trash2,
  Undo2,
  Unlock,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  lazy,
  type MouseEvent as ReactMouseEvent,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { useDownloads } from '../../context/DownloadsContext';
import { usePlayer, usePlayerState } from '../../context/PlayerContext';
import { formatShakeIntensityLabel } from '../../context/player/preferences';
import { isEqActive } from '../../lib/audio-eq';
import {
  computeScrubberState,
  findChapterAtOverallTime,
  getNextChapterTarget,
} from '../../lib/chapters';
import { formatByteProgress, formatBytes, formatClock } from '../../lib/format';
import {
  consumePendingNativeExpandPlayer,
  isNativeAndroid,
  NATIVE_EXPAND_PLAYER_EVENT,
  type NativeExpandPlayerRequest,
  useNativeBottomChrome,
} from '../../lib/native-bridge';
import { canUserDownload } from '../../lib/permissions';
import { createMemoizedLoader } from '../../lib/route-preload';
import { getActiveCustomSleepDurationSec, SLEEP_TIMER_PRESETS } from '../../lib/sleep-timer';
import { useElementHeightVar } from '../../lib/useElementHeightVar';
import { useLongPress } from '../../lib/useLongPress';
import { DESKTOP_MEDIA_QUERY, useMediaQuery } from '../../lib/useMediaQuery';
import { usePopoverPosition } from '../../lib/usePopoverPosition';
import { useScrubberLock, useUndoSeek } from '../../lib/useScrubberGuard';
import {
  formatSignedDb,
  formatVolumeBoostLabel,
  VOLUME_BOOST_PRESETS,
} from '../../lib/volume-boost';
import { BookCover } from '../library/BookCover';
import { AudioEqControl } from './AudioEqControl';
import { BookmarksModal } from './BookmarksModal';
import { ChaptersModal } from './ChaptersModal';
import { CustomSleepTimerForm } from './CustomSleepTimerForm';
import type { ActivePlayerModal } from './MobileNowPlayingSheet';
import { PlaybackHistoryModal } from './PlaybackHistoryModal';
import { QueueModal } from './QueueModal';
import { ThumbOnlyScrubber } from './ThumbOnlyScrubber';

const loadMobileNowPlayingSheet = createMemoizedLoader(() => import('./MobileNowPlayingSheet'));
const loadPlayerSettingsModal = createMemoizedLoader(() => import('./PlayerSettingsModal'));

const MobileNowPlayingSheet = lazy(() =>
  loadMobileNowPlayingSheet().then((m) => ({ default: m.MobileNowPlayingSheet }))
);
const PlayerSettingsModal = lazy(() =>
  loadPlayerSettingsModal().then((m) => ({ default: m.PlayerSettingsModal }))
);

import {
  formatRate,
  isMobilePlayerExpandedState,
  withoutMobilePlayerExpandedState,
} from './player-bar-utils';

export { formatRate };

interface PlayerBarProps {
  mobileDockSlot?: HTMLDivElement | null;
}

function PlayerBarContent({ mobileDockSlot }: PlayerBarProps) {
  const { user } = useAuth();
  const canDownload = canUserDownload(user);
  const downloads = useDownloads();
  const player = usePlayer();
  const isDesktop = useMediaQuery(DESKTOP_MEDIA_QUERY);
  const location = useLocation();
  const navigate = useNavigate();
  const barRef = useRef<HTMLDivElement | null>(null);
  const miniBarRef = useRef<HTMLDivElement | null>(null);
  const miniCoverRef = useRef<HTMLDivElement | null>(null);
  const suppressMiniClickUntilRef = useRef(0);
  const sheetDragLockRef = useRef(false);
  useElementHeightVar(barRef, '--app-player-height', isDesktop ? 'desktop' : mobileDockSlot, '0px');

  const mobileExpanded = isMobilePlayerExpandedState(location.state);
  const [mobileSheetReady, setMobileSheetReady] = useState(mobileExpanded);

  useEffect(() => {
    if (isDesktop) return;
    if (mobileExpanded) {
      setMobileSheetReady(true);
      return;
    }
    if (mobileSheetReady) return;
    const timer = window.setTimeout(() => setMobileSheetReady(true), 300);
    return () => window.clearTimeout(timer);
  }, [isDesktop, mobileExpanded, mobileSheetReady]);

  const expandMobilePlayer = useCallback(() => {
    if (mobileExpanded) return;
    const baseState =
      location.state && typeof location.state === 'object' && !Array.isArray(location.state)
        ? (location.state as Record<string, unknown>)
        : {};
    navigate(`${location.pathname}${location.search}${location.hash}`, {
      state: { ...baseState, mobilePlayerExpanded: true },
    });
  }, [location.hash, location.pathname, location.search, location.state, mobileExpanded, navigate]);

  const minimizeMobilePlayer = useCallback(() => {
    if (mobileExpanded) {
      navigate(-1);
    }
  }, [mobileExpanded, navigate]);

  useEffect(() => {
    if (!player.book && mobileExpanded) {
      navigate(-1);
    }
  }, [player.book, mobileExpanded, navigate]);

  const [showSpeedMenu, setShowSpeedMenu] = useState(false);
  const [showSleepMenu, setShowSleepMenu] = useState(false);
  const [showAudioMenu, setShowAudioMenu] = useState(false);
  const [showDownloadMenu, setShowDownloadMenu] = useState(false);
  const [confirmDeleteDownload, setConfirmDeleteDownload] = useState(false);
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [activeModal, setActiveModal] = useState<ActivePlayerModal>(null);
  const [hoverPreview, setHoverPreview] = useState<{
    pct: number;
    displaySec: number;
    chapterTitle: string | null;
  } | null>(null);

  const speedContainerRef = useRef<HTMLDivElement | null>(null);
  const speedPanelRef = useRef<HTMLDivElement | null>(null);
  const audioContainerRef = useRef<HTMLDivElement | null>(null);
  const audioPanelRef = useRef<HTMLDivElement | null>(null);
  const sleepContainerRef = useRef<HTMLDivElement | null>(null);
  const sleepPanelRef = useRef<HTMLDivElement | null>(null);
  const downloadContainerRef = useRef<HTMLDivElement | null>(null);
  const downloadPanelRef = useRef<HTMLDivElement | null>(null);

  const speedPopoverStyle = usePopoverPosition({
    open: showSpeedMenu,
    anchorRef: speedContainerRef,
    panelRef: speedPanelRef,
    align: 'right',
    side: 'top',
    offset: 8,
  });

  const audioPopoverStyle = usePopoverPosition({
    open: showAudioMenu,
    anchorRef: audioContainerRef,
    panelRef: audioPanelRef,
    align: 'right',
    side: 'top',
    offset: 8,
  });

  const sleepPopoverStyle = usePopoverPosition({
    open: showSleepMenu,
    anchorRef: sleepContainerRef,
    panelRef: sleepPanelRef,
    align: 'right',
    side: 'top',
    offset: 8,
  });

  const downloadPopoverStyle = usePopoverPosition({
    open: showDownloadMenu,
    anchorRef: downloadContainerRef,
    panelRef: downloadPanelRef,
    align: 'left',
    side: 'top',
    offset: 8,
  });

  useEffect(() => {
    setShowDownloadMenu(false);
    setConfirmDeleteDownload(false);
  }, [player.book?.id]);

  useEffect(() => {
    if (!showSpeedMenu && !showAudioMenu && !showSleepMenu && !showDownloadMenu) return;
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        showSpeedMenu &&
        speedContainerRef.current &&
        !speedContainerRef.current.contains(target)
      ) {
        setShowSpeedMenu(false);
      }
      if (
        showAudioMenu &&
        audioContainerRef.current &&
        !audioContainerRef.current.contains(target)
      ) {
        setShowAudioMenu(false);
      }
      if (
        showSleepMenu &&
        sleepContainerRef.current &&
        !sleepContainerRef.current.contains(target)
      ) {
        setShowSleepMenu(false);
      }
      if (
        showDownloadMenu &&
        downloadContainerRef.current &&
        !downloadContainerRef.current.contains(target)
      ) {
        setShowDownloadMenu(false);
        setConfirmDeleteDownload(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowSpeedMenu(false);
        setShowAudioMenu(false);
        setShowSleepMenu(false);
        setShowDownloadMenu(false);
        setConfirmDeleteDownload(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [showSpeedMenu, showAudioMenu, showSleepMenu, showDownloadMenu]);

  const book = player.book;
  const currentTrack = player.currentTrack;

  const [scrubPreviewValue, setScrubPreviewValue] = useState<number | null>(null);
  const { locked: scrubberLocked, toggleLocked: toggleScrubberLocked } = useScrubberLock();
  const {
    undoState: undoSeekState,
    recordSeek: recordUndoSeek,
    undo: handleUndoSeek,
    dismiss: dismissUndoSeek,
  } = useUndoSeek(book?.id);

  const scrubber = useMemo(
    () =>
      computeScrubberState({
        useChapterTrack: player.useChapterTrack,
        timeline: player.timeline,
        activeChapter: player.activeTimelineChapter,
        currentTrackIndex: player.currentTrackIndex,
        currentTime: player.currentTime,
        trackDuration: player.duration,
      }),
    [
      player.activeTimelineChapter,
      player.currentTime,
      player.currentTrackIndex,
      player.duration,
      player.timeline,
      player.useChapterTrack,
    ]
  );

  const nextChapterTarget = useMemo(
    () => getNextChapterTarget(player.timeline, player.activeTimelineChapterIndex),
    [player.activeTimelineChapterIndex, player.timeline]
  );

  const rewindLongPress = useLongPress({
    enabled: true,
    allowMouse: true,
    ignoreButtons: false,
    onLongPress: () => player.skip(-300),
  });

  const forwardLongPress = useLongPress({
    enabled: true,
    allowMouse: true,
    ignoreButtons: false,
    onLongPress: () => player.skip(300),
  });

  if (!book || !currentTrack) return null;

  const dl = downloads.getDownload(book.id);
  const dlPct =
    dl && dl.totalBytes > 0
      ? Math.min(100, Math.round((dl.bytesDownloaded / dl.totalBytes) * 100))
      : 0;

  const { timeline, activeTimelineChapter } = player;
  const hasChapters = timeline.hasSelectableChapters;
  const hasChaptersOrTracks = timeline.chapters.length > 0 || book.tracks.length > 0;
  const modalChapterSource: 'chapter' | 'track' | 'none' =
    timeline.chapters.length > 0
      ? timeline.chapterSource
      : book.tracks.length > 0
        ? 'track'
        : 'none';
  const modalChapterHeading = modalChapterSource === 'track' ? 'Tracks' : 'Chapters';
  const modalChapters =
    timeline.chapters.length > 0
      ? timeline.chapters
      : book.tracks.map((t, idx) => {
          const dur = Math.max(0, t.durationSec || 0);
          const bookStartSec = timeline.trackOffsets[idx] ?? 0;
          const label = t.title?.trim() || t.filename.replace(/\.[^.]+$/, '') || `Track ${idx + 1}`;
          return {
            id: `track:${t.id}`,
            index: idx,
            title: label,
            trackId: t.id,
            trackIndex: idx,
            trackStartSec: 0,
            trackEndSec: dur,
            bookStartSec,
            bookEndSec: bookStartSec + dur,
            durationSec: dur,
            source: 'track' as const,
          };
        });
  const activeModalChapterId =
    activeTimelineChapter?.id ?? (modalChapters.length > 0 ? `track:${currentTrack.id}` : null);
  const prevLabel =
    timeline.chapterSource === 'track'
      ? 'Previous track (or restart)'
      : 'Previous chapter (or restart)';
  const nextLabel = timeline.chapterSource === 'track' ? 'Next track' : 'Next chapter';
  const centerLabel = activeTimelineChapter?.title ?? currentTrack.title ?? book.title;

  const openModal = (modal: Exclude<ActivePlayerModal, null>) => {
    setShowSpeedMenu(false);
    setShowAudioMenu(false);
    setShowSleepMenu(false);
    setShowDownloadMenu(false);
    setConfirmDeleteDownload(false);
    setActiveModal((prev) => (prev === modal ? null : modal));
  };

  const handleScrubberMouseMove = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (scrubber.max <= 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const displaySec = ratio * scrubber.max;
    const overallSec = scrubber.toTargetOverallSec(displaySec);
    const hoveredCh = findChapterAtOverallTime(timeline, overallSec);
    setHoverPreview({
      pct: ratio * 100,
      displaySec,
      chapterTitle: scrubber.mode === 'book' ? (hoveredCh?.title ?? null) : null,
    });
  };

  const useMobileDockPortal = !isDesktop && mobileDockSlot !== undefined;

  const barElement = (
    <div
      ref={barRef}
      className={
        useMobileDockPortal
          ? 'w-full border-t border-stone-800 bg-stone-950/98 shadow-[0_-12px_32px_rgba(0,0,0,0.65)]'
          : 'fixed inset-x-0 z-30 border-t border-stone-800 bg-stone-950/98 shadow-[0_-12px_32px_rgba(0,0,0,0.65)] md:bg-stone-950/95 md:backdrop-blur-xl'
      }
      style={
        useMobileDockPortal
          ? undefined
          : {
              bottom: isDesktop ? 0 : 'var(--app-bottom-nav-height, 0px)',
              paddingBottom: isDesktop ? 'var(--safe-inset-bottom)' : '0px',
            }
      }
    >
      {player.playbackError && (
        <div
          role="alert"
          className="border-b border-rose-500/30 bg-rose-950/85 px-3.5 py-1.5 text-xs text-rose-100 sm:px-6"
        >
          <div className="mx-auto flex max-w-7xl items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <AlertCircle className="h-3.5 w-3.5 shrink-0 text-rose-400" />
              <span className="truncate">{player.playbackError}</span>
            </div>
            <button
              type="button"
              onClick={player.clearPlaybackError}
              aria-label="Dismiss playback error"
              className="shrink-0 rounded p-0.5 text-rose-300 transition hover:bg-rose-900/60 hover:text-rose-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {player.bookmarkReturnPosition &&
        player.book &&
        player.bookmarkReturnPosition.bookId === player.book.id && (
          <div
            role="status"
            className="border-b border-amber-500/25 bg-amber-950/60 px-3 py-1.5 text-xs text-amber-100 sm:px-6"
          >
            <div className="mx-auto flex max-w-7xl items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5">
                <BookmarkIcon className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                <span className="truncate text-[11px] text-amber-100/90 sm:text-xs">
                  {player.bookmarkReturnPosition.bookmarkTitle
                    ? `Bookmark: ${player.bookmarkReturnPosition.bookmarkTitle}`
                    : 'Listening to bookmark'}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void player.returnFromBookmark()}
                  className="inline-flex items-center gap-1 rounded-lg bg-amber-500 px-2.5 py-1 text-[11px] font-semibold text-stone-950 transition hover:bg-amber-400"
                >
                  <Undo2 className="h-3 w-3 shrink-0" />
                  <span className="font-mono tabular-nums">
                    Return to {formatClock(player.bookmarkReturnPosition.overallTimeSec)}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => void player.stayAtBookmarkPosition()}
                  className="rounded-lg border border-amber-500/35 bg-stone-950/60 px-2 py-1 text-[11px] font-medium text-amber-200 transition hover:bg-amber-500/15 hover:text-amber-100"
                >
                  Stay here
                </button>
              </div>
            </div>
          </div>
        )}

      {/* Mobile Mini-Player */}
      {!isDesktop && (
        <div
          ref={miniBarRef}
          onClickCapture={(e) => {
            if (Date.now() <= suppressMiniClickUntilRef.current) {
              e.preventDefault();
              e.stopPropagation();
            }
          }}
          className="md:hidden"
        >
          <div className="h-[2.5px] w-full bg-stone-800/90">
            <div
              className={`h-full bg-amber-500 ${mobileExpanded ? '' : 'transition-[width] duration-150'}`}
              style={{ width: `${Math.min(100, Math.max(0, scrubber.percent))}%` }}
            />
          </div>
          <div className="flex items-center gap-2 px-3 py-2">
            <button
              type="button"
              onClick={expandMobilePlayer}
              aria-label="Expand player"
              className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
            >
              <div
                ref={miniCoverRef}
                className="h-10 w-10 shrink-0 overflow-hidden rounded-lg border border-stone-800 bg-stone-900"
              >
                <BookCover
                  title={book.title}
                  author={book.author}
                  coverUrl={book.coverUrl}
                  coverVersion={player.coverVersion}
                  priority
                />
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold leading-tight text-stone-100">
                  {book.title}
                </p>
                <p className="mt-0.5 truncate text-xs leading-tight text-stone-400">
                  {hasChapters ? centerLabel : (book.author ?? centerLabel)}
                </p>
                <div className="mt-0.5 flex items-center gap-1.5 font-mono text-[11px] leading-tight tabular-nums">
                  <span className="text-stone-400">{formatClock(scrubber.value)}</span>
                  <span aria-hidden="true" className="text-stone-600">
                    /
                  </span>
                  <span className="text-stone-500">-{formatClock(scrubber.remaining)}</span>
                </div>
              </div>
            </button>

            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                {...rewindLongPress}
                onClick={() => player.skip(-player.rewindSec)}
                title={`Back ${player.rewindSec} seconds (hold for 5 min)`}
                aria-label={`Rewind ${player.rewindSec} seconds, hold for 5 minutes`}
                className="flex select-none items-center gap-0.5 rounded-lg px-2 py-1.5 text-xs font-medium text-stone-200 transition hover:bg-stone-800 hover:text-stone-100"
              >
                <RotateCcw className="h-4 w-4" />
                <span className="font-mono text-[11px]">{player.rewindSec}</span>
              </button>

              <button
                type="button"
                onClick={() => void player.togglePlay()}
                aria-label={player.isPlaying ? 'Pause' : 'Play'}
                className="flex h-10 w-10 items-center justify-center rounded-full bg-amber-500 text-stone-950 shadow-md shadow-amber-500/20 transition hover:bg-amber-400 active:scale-95"
              >
                {player.isBuffering ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : player.isPlaying ? (
                  <Pause className="h-4 w-4 fill-current" />
                ) : (
                  <Play className="ml-0.5 h-4 w-4 fill-current" />
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Desktop Player Bar */}
      {isDesktop && (
        <div className="hidden md:block">
          {/* Main controls row */}
          <div className="mx-auto max-w-7xl px-3.5 pb-1.5 pt-2.5 sm:px-6">
            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-2 md:grid-cols-[minmax(0,1fr)_auto_minmax(min-content,1fr)] md:gap-3">
              {/* Left: Book info + interactive Local/Streaming download chip */}
              <div className="flex min-w-0 items-center gap-2.5 text-left sm:gap-3 md:col-start-1 md:row-start-1 md:max-w-xs md:justify-self-start">
                {player.isPreviewOnly ? (
                  <div className="h-11 w-11 shrink-0 overflow-hidden rounded-xl border border-stone-800 bg-stone-900 sm:h-12 sm:w-12">
                    <BookCover
                      title={book.title}
                      author={book.author}
                      coverUrl={book.coverUrl}
                      coverVersion={player.coverVersion}
                      priority
                    />
                  </div>
                ) : (
                  <Link
                    to={`/books/${book.id}`}
                    aria-label={`View ${book.title} details`}
                    className="h-11 w-11 shrink-0 overflow-hidden rounded-xl border border-stone-800 bg-stone-900 transition hover:opacity-90 sm:h-12 sm:w-12"
                  >
                    <BookCover
                      title={book.title}
                      author={book.author}
                      coverUrl={book.coverUrl}
                      coverVersion={player.coverVersion}
                      priority
                    />
                  </Link>
                )}
                <div className="min-w-0">
                  {player.isPreviewOnly ? (
                    <div className="block min-w-0">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <p className="truncate text-sm font-semibold text-stone-100">
                          {book.title}
                        </p>
                        <span className="shrink-0 rounded-full border border-amber-500/30 bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-medium text-amber-300">
                          Inbox
                        </span>
                      </div>
                      {book.author && (
                        <p className="truncate text-xs text-stone-400">{book.author}</p>
                      )}
                    </div>
                  ) : (
                    <Link
                      to={`/books/${book.id}`}
                      className="block min-w-0 transition hover:opacity-90"
                    >
                      <p className="truncate text-sm font-semibold text-stone-100">{book.title}</p>
                      {book.author && (
                        <p className="truncate text-xs text-stone-400">{book.author}</p>
                      )}
                    </Link>
                  )}
                  <div className="flex h-4 items-center gap-1.5 min-w-0">
                    <p className="truncate font-mono text-[10px] leading-none text-stone-500">
                      {scrubber.mode === 'chapter'
                        ? `Book ${formatClock(scrubber.overallTime)} / ${formatClock(scrubber.overallDuration)}`
                        : formatClock(scrubber.overallDuration)}
                    </p>
                    {!player.isPreviewOnly && (player.playbackSource || dl) && (
                      <div ref={downloadContainerRef} className="relative shrink-0">
                        {(() => {
                          const isDownloading =
                            dl?.status === 'downloading' ||
                            dl?.status === 'queued' ||
                            dl?.status === 'saving';
                          const isDownloaded = dl?.status === 'downloaded';
                          const isFailed = dl?.status === 'failed';
                          const canStartDownload =
                            canDownload &&
                            downloads.isOnline &&
                            !book.missingAt &&
                            book.tracks.length > 0;
                          const canInteract = canDownload || Boolean(dl);
                          const chipLabel = isDownloading
                            ? dl?.status === 'queued' || dl?.status === 'saving'
                              ? 'Saving…'
                              : `Saving ${dlPct}%`
                            : isFailed
                              ? 'Failed'
                              : player.playbackSource === 'local' || isDownloaded
                                ? 'Local'
                                : canStartDownload
                                  ? 'Streaming · Save'
                                  : 'Streaming';
                          const chipTitle = isDownloading
                            ? dl?.status === 'queued'
                              ? 'Download queued'
                              : dl?.status === 'saving'
                                ? 'Saving to device...'
                                : `Downloading (${dlPct}%)`
                            : isFailed
                              ? 'Download failed — click to retry or dismiss'
                              : player.playbackSource === 'local' || isDownloaded
                                ? 'Playing from local offline cache — click to manage'
                                : canStartDownload
                                  ? 'Streaming from server — click to download for offline'
                                  : 'Streaming from server';
                          const chipClass = `inline-flex shrink-0 items-center gap-1 rounded-full border px-1.5 py-px text-[10px] font-medium leading-none transition ${
                            isFailed
                              ? 'border-rose-500/40 bg-rose-500/15 text-rose-300 hover:bg-rose-500/25'
                              : isDownloading
                                ? 'border-amber-500/45 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25'
                                : player.playbackSource === 'local' || isDownloaded
                                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'
                                  : 'border-stone-700/80 bg-stone-800/80 text-stone-300 hover:border-stone-600 hover:text-stone-100'
                          }`;

                          if (!canInteract) {
                            return (
                              <span title={chipTitle} className={chipClass}>
                                {player.playbackSource === 'local' ? (
                                  <HardDrive className="h-2.5 w-2.5" />
                                ) : (
                                  <Radio className="h-2.5 w-2.5" />
                                )}
                                {chipLabel}
                              </span>
                            );
                          }

                          return (
                            <button
                              type="button"
                              onClick={() => {
                                setShowDownloadMenu((v) => !v);
                                setConfirmDeleteDownload(false);
                                setShowSpeedMenu(false);
                                setShowAudioMenu(false);
                                setShowSleepMenu(false);
                              }}
                              title={chipTitle}
                              aria-label="Offline download"
                              className={chipClass}
                            >
                              {isDownloading ? (
                                <Loader2 className="h-2.5 w-2.5 animate-spin" />
                              ) : isFailed ? (
                                <AlertCircle className="h-2.5 w-2.5" />
                              ) : player.playbackSource === 'local' || isDownloaded ? (
                                <HardDrive className="h-2.5 w-2.5" />
                              ) : (
                                <Radio className="h-2.5 w-2.5" />
                              )}
                              <span>{chipLabel}</span>
                            </button>
                          );
                        })()}

                        {showDownloadMenu && (
                          <div
                            ref={downloadPanelRef}
                            style={downloadPopoverStyle}
                            className="absolute z-40 w-64 overflow-y-auto rounded-2xl border border-stone-700/80 bg-stone-900/95 p-3 shadow-2xl shadow-black/70 backdrop-blur-xl"
                          >
                            {dl?.status === 'downloading' ||
                            dl?.status === 'queued' ||
                            dl?.status === 'saving' ? (
                              <div className="space-y-2.5">
                                <div className="flex items-center justify-between gap-2 text-xs">
                                  <span className="font-medium text-amber-300">
                                    {dl.status === 'queued'
                                      ? 'Download queued'
                                      : dl.status === 'saving'
                                        ? 'Saving to device...'
                                        : 'Downloading...'}
                                  </span>
                                  <span className="font-mono text-[11px] tabular-nums text-stone-400">
                                    {dl.status === 'queued'
                                      ? 'Waiting'
                                      : dl.status === 'saving'
                                        ? 'Finishing'
                                        : (formatByteProgress(dl.bytesDownloaded, dl.totalBytes) ??
                                          `${dlPct}%`)}
                                  </span>
                                </div>
                                <div className="h-1.5 w-full overflow-hidden rounded-full bg-stone-800">
                                  <div
                                    className={`h-full rounded-full bg-amber-500 transition-[width] duration-150 ${
                                      dl.status === 'saving' ? 'animate-pulse' : ''
                                    }`}
                                    style={{ width: `${dlPct}%` }}
                                  />
                                </div>
                                <button
                                  type="button"
                                  onClick={() => void downloads.cancelDownload(book.id)}
                                  className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-stone-700 bg-stone-950 px-3 py-1.5 text-xs font-medium text-stone-200 transition hover:border-rose-500/40 hover:text-rose-200"
                                >
                                  <X className="h-3.5 w-3.5" />
                                  Cancel download
                                </button>
                              </div>
                            ) : dl?.status === 'downloaded' ? (
                              <div className="space-y-2.5">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="flex items-center gap-1.5 text-xs font-medium text-emerald-300">
                                    <Download className="h-3.5 w-3.5 shrink-0" />
                                    Downloaded on this device
                                  </span>
                                  {dl.totalBytes > 0 && (
                                    <span className="font-mono text-[11px] tabular-nums text-stone-400">
                                      {formatBytes(dl.totalBytes)}
                                    </span>
                                  )}
                                </div>
                                {confirmDeleteDownload ? (
                                  <div className="flex items-center gap-2">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setConfirmDeleteDownload(false);
                                        setShowDownloadMenu(false);
                                        void downloads.deleteDownload(book.id);
                                      }}
                                      className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-rose-500"
                                    >
                                      Remove
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteDownload(false)}
                                      className="rounded-xl border border-stone-700 bg-stone-950 px-3 py-1.5 text-xs font-medium text-stone-300 transition hover:text-stone-100"
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteDownload(true)}
                                    className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-stone-700 bg-stone-950 px-3 py-1.5 text-xs font-medium text-stone-200 transition hover:border-rose-500/40 hover:text-rose-200"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                    Remove download
                                  </button>
                                )}
                              </div>
                            ) : dl?.status === 'failed' ? (
                              <div className="space-y-2.5">
                                <div className="space-y-0.5">
                                  <p className="flex items-center gap-1.5 text-xs font-medium text-rose-300">
                                    <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                                    Download failed
                                  </p>
                                  {dl.error && (
                                    <p className="text-[11px] text-rose-300/80">{dl.error}</p>
                                  )}
                                </div>
                                {canDownload ? (
                                  <div className="flex items-center gap-2">
                                    <button
                                      type="button"
                                      disabled={
                                        !downloads.isOnline ||
                                        Boolean(book.missingAt) ||
                                        book.tracks.length === 0
                                      }
                                      onClick={() => void downloads.downloadBook(book.id)}
                                      className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-amber-500 px-3 py-1.5 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-40"
                                    >
                                      <Download className="h-3.5 w-3.5" />
                                      Retry download
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => void downloads.cancelDownload(book.id)}
                                      className="rounded-xl border border-stone-700 bg-stone-950 px-3 py-1.5 text-xs font-medium text-stone-300 transition hover:text-stone-100"
                                    >
                                      Dismiss
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => void downloads.cancelDownload(book.id)}
                                    className="w-full rounded-xl border border-stone-700 bg-stone-950 px-3 py-1.5 text-xs font-medium text-stone-300 transition hover:text-stone-100"
                                  >
                                    Dismiss
                                  </button>
                                )}
                              </div>
                            ) : (
                              <div className="space-y-2.5">
                                <div className="flex items-center justify-between gap-2 text-xs text-stone-300">
                                  <span>
                                    {canDownload
                                      ? 'Not downloaded on this device'
                                      : 'Downloads disabled for this account'}
                                  </span>
                                  {canDownload && !downloads.isOnline && (
                                    <span className="text-[11px] text-stone-500">Offline</span>
                                  )}
                                </div>
                                {canDownload && (
                                  <button
                                    type="button"
                                    disabled={
                                      !downloads.isOnline ||
                                      Boolean(book.missingAt) ||
                                      book.tracks.length === 0
                                    }
                                    onClick={() => void downloads.downloadBook(book.id)}
                                    className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-amber-500 px-3 py-1.5 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-40"
                                  >
                                    <Download className="h-3.5 w-3.5" />
                                    Download for offline
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Utility icons: Speed, Sound, Sleep Timer, Bookmarks, Chapters/Tracks, Volume */}
              <div className="col-span-2 flex items-center justify-end gap-1.5 sm:gap-2 md:col-span-1 md:col-start-3 md:row-start-1">
                {/* Playback speed (0.025 increments) */}
                <div ref={speedContainerRef} className="relative">
                  <button
                    type="button"
                    onClick={() => {
                      setShowSpeedMenu((v) => !v);
                      setShowAudioMenu(false);
                      setShowSleepMenu(false);
                      setShowDownloadMenu(false);
                      setConfirmDeleteDownload(false);
                    }}
                    className={`flex h-8 w-[3.75rem] items-center justify-center rounded-lg border px-1.5 text-center font-mono text-xs font-medium tabular-nums transition ${
                      showSpeedMenu || player.playbackRate !== 1
                        ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                        : 'border-stone-800 bg-stone-900 text-stone-200 hover:border-stone-700 hover:bg-stone-800'
                    }`}
                    title="Playback speed (0.025x increments)"
                  >
                    {formatRate(player.playbackRate)}
                  </button>
                  {showSpeedMenu && (
                    <div
                      ref={speedPanelRef}
                      style={speedPopoverStyle}
                      className="absolute z-40 w-60 overflow-y-auto rounded-2xl border border-stone-700/80 bg-stone-900/95 p-3 shadow-2xl shadow-black/70 backdrop-blur-xl"
                    >
                      <div className="mb-2.5 flex items-center justify-between gap-2">
                        <button
                          type="button"
                          disabled={player.playbackRate <= 0.5}
                          onClick={() => player.setPlaybackRate(player.playbackRate - 0.025)}
                          aria-label="Decrease playback speed by 0.025x"
                          className="flex h-8 w-8 items-center justify-center rounded-lg border border-stone-700 bg-stone-950 text-stone-200 transition hover:border-amber-500/50 hover:text-amber-300 disabled:opacity-40"
                        >
                          <Minus className="h-3.5 w-3.5" />
                        </button>
                        <div className="text-center">
                          <p className="font-mono text-base font-bold tabular-nums text-amber-300">
                            {formatRate(player.playbackRate)}
                          </p>
                          <p className="text-[10px] text-stone-500">0.025x steps</p>
                        </div>
                        <button
                          type="button"
                          disabled={player.playbackRate >= 3}
                          onClick={() => player.setPlaybackRate(player.playbackRate + 0.025)}
                          aria-label="Increase playback speed by 0.025x"
                          className="flex h-8 w-8 items-center justify-center rounded-lg border border-stone-700 bg-stone-950 text-stone-200 transition hover:border-amber-500/50 hover:text-amber-300 disabled:opacity-40"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      <input
                        id="player-playback-rate"
                        name="playbackRate"
                        type="range"
                        min={0.5}
                        max={3}
                        step={0.025}
                        value={player.playbackRate}
                        onChange={(e) => player.setPlaybackRate(Number.parseFloat(e.target.value))}
                        aria-label="Playback speed slider"
                        className="audio-range my-1 block w-full"
                        style={{
                          background: `linear-gradient(to right, #f59e0b ${((player.playbackRate - 0.5) / 2.5) * 100}%, #292524 ${((player.playbackRate - 0.5) / 2.5) * 100}%)`,
                          height: '5px',
                          borderRadius: '9999px',
                        }}
                      />
                      {player.hasBookRateOverride && (
                        <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-stone-800 pt-2 text-[11px]">
                          <span className="text-amber-300/90">Book override</span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={player.applyCurrentRateAsDefault}
                              className="rounded-md bg-stone-800 px-2 py-0.5 text-stone-200 transition hover:bg-stone-700"
                            >
                              Set default
                            </button>
                            <button
                              type="button"
                              onClick={player.resetBookRateToDefault}
                              className="rounded-md bg-stone-800 px-2 py-0.5 text-stone-300 transition hover:bg-stone-700"
                            >
                              Reset
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Audio Boost & Vocal EQ */}
                <div ref={audioContainerRef} className="relative">
                  <button
                    type="button"
                    onClick={() => {
                      setShowAudioMenu((v) => !v);
                      setShowSpeedMenu(false);
                      setShowSleepMenu(false);
                      setShowDownloadMenu(false);
                      setConfirmDeleteDownload(false);
                    }}
                    title="Sound"
                    aria-label="Sound"
                    className={`flex h-8 items-center gap-1 rounded-lg border px-2 text-xs font-medium transition ${
                      showAudioMenu ||
                      player.volumeBoostDb > 0 ||
                      (player.autoNormalizeEnabled && player.autoNormalizeGainDb !== 0) ||
                      player.drcEnabled ||
                      isEqActive(player.eqPreset, player.eqBands)
                        ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                        : 'border-stone-800 bg-stone-900 text-stone-300 hover:border-stone-700 hover:text-stone-100'
                    }`}
                  >
                    <Sliders className="h-3.5 w-3.5" />
                    {player.volumeBoostDb > 0 && (
                      <span className="font-mono text-[11px] tabular-nums">
                        +{player.volumeBoostDb}
                      </span>
                    )}
                  </button>
                  {showAudioMenu && (
                    <div
                      ref={audioPanelRef}
                      style={audioPopoverStyle}
                      className="absolute z-40 w-80 space-y-3 overflow-y-auto rounded-2xl border border-stone-700/80 bg-stone-900/95 p-3 shadow-2xl shadow-black/70 backdrop-blur-xl"
                    >
                      <div className="space-y-2 border-b border-stone-800 pb-2.5">
                        <label className="flex cursor-pointer items-center justify-between gap-2 text-xs">
                          <div>
                            <div className="font-medium text-stone-200">Auto-normalize</div>
                            <div className="text-[11px] text-stone-400">
                              {player.book?.loudness
                                ? `Levels book to -16 LUFS (${formatSignedDb(player.autoNormalizeGainDb)})`
                                : 'Not yet analyzed for this book'}
                            </div>
                          </div>
                          <input
                            type="checkbox"
                            name="playerbar-auto-normalize"
                            checked={player.autoNormalizeEnabled}
                            onChange={(e) => player.setAutoNormalizeEnabled(e.target.checked)}
                            className="h-4 w-4 accent-amber-500"
                          />
                        </label>
                        <label className="flex cursor-pointer items-center justify-between gap-2 text-xs">
                          <div>
                            <div className="font-medium text-stone-200">
                              Dynamic range compression
                            </div>
                            <div className="text-[11px] text-stone-400">
                              Evens out whispers &amp; loud moments
                            </div>
                          </div>
                          <input
                            type="checkbox"
                            name="playerbar-drc"
                            checked={player.drcEnabled}
                            onChange={(e) => player.setDrcEnabled(e.target.checked)}
                            className="h-4 w-4 accent-amber-500"
                          />
                        </label>
                        {(player.hasBookAutoNormalizeOverride || player.hasBookDrcOverride) && (
                          <div className="flex items-center justify-between gap-2 pt-1 text-[11px]">
                            <span className="text-amber-300/90">Book override</span>
                            <button
                              type="button"
                              onClick={() => {
                                if (player.hasBookAutoNormalizeOverride) {
                                  player.resetBookAutoNormalizeToDefault();
                                }
                                if (player.hasBookDrcOverride) {
                                  player.resetBookDrcToDefault();
                                }
                              }}
                              className="text-stone-400 transition hover:text-stone-200"
                            >
                              Reset to default
                            </button>
                          </div>
                        )}
                      </div>
                      <div>
                        <div className="mb-2 flex items-center justify-between text-xs">
                          <span className="font-medium text-stone-200">Volume boost</span>
                          <span className="font-mono font-semibold text-amber-300">
                            {formatVolumeBoostLabel(player.volumeBoostDb)}
                          </span>
                        </div>
                        <div className="grid grid-cols-5 gap-1">
                          {VOLUME_BOOST_PRESETS.map((preset) => (
                            <button
                              key={preset.db}
                              type="button"
                              onClick={() => player.setVolumeBoostDb(preset.db)}
                              className={`rounded-lg px-1.5 py-1.5 font-mono text-[11px] transition ${
                                player.volumeBoostDb === preset.db
                                  ? 'bg-amber-500 font-semibold text-stone-950'
                                  : 'bg-stone-950 text-stone-300 hover:bg-stone-800'
                              }`}
                            >
                              {preset.db === 0 ? 'Off' : `+${preset.db}`}
                            </button>
                          ))}
                        </div>
                        {player.hasBookBoostOverride && (
                          <div className="mt-2 flex items-center justify-between gap-2 border-t border-stone-800 pt-2 text-[11px]">
                            <span className="text-amber-300/90">Book override</span>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={player.applyCurrentBoostAsDefault}
                                className="rounded-md bg-stone-800 px-2 py-0.5 text-stone-200 transition hover:bg-stone-700"
                              >
                                Set default
                              </button>
                              <button
                                type="button"
                                onClick={player.resetBookBoostToDefault}
                                className="rounded-md bg-stone-800 px-2 py-0.5 text-stone-300 transition hover:bg-stone-700"
                              >
                                Reset
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                      <div className="border-t border-stone-800 pt-2.5">
                        <AudioEqControl
                          eqPreset={player.eqPreset}
                          eqBands={player.eqBands}
                          onSelectPreset={player.setEqPreset}
                          onChangeBand={player.setEqBand}
                          onReset={player.resetEq}
                          compact
                        />
                        {player.hasBookEqOverride && (
                          <div className="mt-2 flex items-center justify-between gap-2 border-t border-stone-800 pt-2 text-[11px]">
                            <span className="text-amber-300/90">Book override</span>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={player.applyCurrentEqAsDefault}
                                className="rounded-md bg-stone-800 px-2 py-0.5 text-stone-200 transition hover:bg-stone-700"
                              >
                                Set default
                              </button>
                              <button
                                type="button"
                                onClick={player.resetBookEqToDefault}
                                className="rounded-md bg-stone-800 px-2 py-0.5 text-stone-300 transition hover:bg-stone-700"
                              >
                                Reset
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {/* Sleep timer */}
                <div ref={sleepContainerRef} className="relative">
                  <button
                    type="button"
                    onClick={() => {
                      setShowSleepMenu((v) => !v);
                      setShowSpeedMenu(false);
                      setShowAudioMenu(false);
                      setShowDownloadMenu(false);
                      setConfirmDeleteDownload(false);
                    }}
                    title={
                      player.sleepTimer.kind === 'minutes'
                        ? player.sleepTimer.endsAtMs === null
                          ? 'Sleep timer armed — resets on pause & starts when playing'
                          : 'Sleep timer running (resets if paused)'
                        : 'Sleep timer'
                    }
                    className={`flex h-8 items-center gap-1 rounded-lg border px-2 text-xs font-medium transition ${
                      showSleepMenu || player.sleepTimer.kind !== 'off'
                        ? player.sleepTimer.kind === 'minutes' &&
                          player.sleepTimer.endsAtMs === null
                          ? 'border-amber-500/25 bg-amber-500/10 text-amber-300/75'
                          : 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                        : 'border-stone-800 bg-stone-900 text-stone-400 hover:border-stone-700 hover:text-stone-200'
                    }`}
                  >
                    <Moon className="h-3.5 w-3.5" />
                    {player.sleepTimer.kind === 'minutes' && player.sleepRemainingSec !== null && (
                      <span className="font-mono text-[11px]">
                        {formatClock(player.sleepRemainingSec)}
                      </span>
                    )}
                    {player.sleepTimer.kind === 'end_of_chapter' && (
                      <span className="hidden text-[11px] sm:inline">End Ch</span>
                    )}
                  </button>
                  {showSleepMenu && (
                    <div
                      ref={sleepPanelRef}
                      style={sleepPopoverStyle}
                      className="absolute z-40 w-56 overflow-y-auto rounded-xl border border-stone-700/80 bg-stone-900/95 p-1.5 shadow-2xl shadow-black/70 backdrop-blur-xl"
                    >
                      <p className="px-2.5 pb-1 pt-0.5 text-[10px] font-medium text-stone-500">
                        Resets on pause, restarts on play
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          player.setSleepMinutes(null);
                          setShowSleepMenu(false);
                        }}
                        className={`block w-full rounded-lg px-2.5 py-1.5 text-left text-xs ${
                          player.sleepTimer.kind === 'off'
                            ? 'bg-stone-800 font-semibold text-amber-300'
                            : 'text-stone-300 hover:bg-stone-800'
                        }`}
                      >
                        Off
                      </button>
                      {SLEEP_TIMER_PRESETS.map((mins) => {
                        const isSelected =
                          player.sleepTimer.kind === 'minutes' &&
                          player.sleepTimer.durationSec === mins * 60;
                        return (
                          <button
                            key={mins}
                            type="button"
                            onClick={() => {
                              player.setSleepMinutes(mins);
                              setShowSleepMenu(false);
                            }}
                            className={`block w-full rounded-lg px-2.5 py-1.5 text-left text-xs ${
                              isSelected
                                ? 'bg-stone-800 font-semibold text-amber-300'
                                : 'text-stone-300 hover:bg-stone-800'
                            }`}
                          >
                            {mins} minutes
                          </button>
                        );
                      })}
                      <button
                        type="button"
                        onClick={() => {
                          player.setSleepEndOfChapter();
                          setShowSleepMenu(false);
                        }}
                        className={`block w-full rounded-lg px-2.5 py-1.5 text-left text-xs ${
                          player.sleepTimer.kind === 'end_of_chapter'
                            ? 'bg-stone-800 font-semibold text-amber-300'
                            : 'text-stone-300 hover:bg-stone-800'
                        }`}
                      >
                        End of chapter/track
                      </button>
                      <div className="my-1.5 border-t border-stone-800" />
                      <div className="px-1 py-0.5">
                        <CustomSleepTimerForm
                          inputId="desktop-custom-sleep-minutes"
                          inputName="desktopCustomSleepMinutes"
                          activeCustomDurationSec={getActiveCustomSleepDurationSec(
                            player.sleepTimer
                          )}
                          onApply={(sec) => {
                            player.setSleepDurationSec(sec);
                            setShowSleepMenu(false);
                          }}
                          compact
                        />
                      </div>
                      {isNativeAndroid() && (
                        <>
                          <div className="my-1.5 border-t border-stone-800" />
                          <button
                            type="button"
                            role="switch"
                            aria-checked={player.shakeToResetSleepTimer}
                            onClick={() =>
                              player.updatePreferences({
                                shakeToResetSleepTimer: !player.shakeToResetSleepTimer,
                              })
                            }
                            className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-stone-300 transition hover:bg-stone-800"
                          >
                            <span className="min-w-0">
                              <span className="block font-medium text-stone-200">
                                Shake to reset
                              </span>
                              <span className="block text-[10px] text-stone-500">
                                Works with screen off
                              </span>
                            </span>
                            <span
                              className={`relative inline-flex h-4.5 w-8 shrink-0 items-center rounded-full border transition-colors ${
                                player.shakeToResetSleepTimer
                                  ? 'border-amber-400/60 bg-amber-500'
                                  : 'border-stone-700 bg-stone-800'
                              }`}
                            >
                              <span
                                className={`inline-block h-3 w-3 transform rounded-full bg-stone-950 transition-transform ${
                                  player.shakeToResetSleepTimer
                                    ? 'translate-x-4'
                                    : 'translate-x-0.5'
                                }`}
                              />
                            </span>
                          </button>
                          {player.shakeToResetSleepTimer && (
                            <div className="mt-1.5 space-y-1 px-1 pb-0.5">
                              <div className="flex items-center justify-between text-[10px]">
                                <label
                                  htmlFor="playerbar-shake-intensity"
                                  className="text-stone-400"
                                >
                                  Intensity
                                </label>
                                <span className="font-mono font-semibold text-amber-300">
                                  {player.shakeToResetIntensity}% ·{' '}
                                  {formatShakeIntensityLabel(player.shakeToResetIntensity)}
                                </span>
                              </div>
                              <input
                                id="playerbar-shake-intensity"
                                name="shakeToResetIntensity"
                                type="range"
                                min={0}
                                max={100}
                                step={1}
                                value={player.shakeToResetIntensity}
                                onChange={(e) =>
                                  player.updatePreferences({
                                    shakeToResetIntensity: Number(e.target.value),
                                  })
                                }
                                className="h-1.5 w-full cursor-pointer accent-amber-500"
                              />
                              <div className="flex justify-between text-[9px] text-stone-500">
                                <span>Light</span>
                                <span>Medium</span>
                                <span>Strong</span>
                              </div>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </div>

                {/* Up-Next Queue button */}
                <button
                  type="button"
                  onClick={() => openModal('queue')}
                  title={
                    player.queue.length > 0
                      ? `Up-Next Queue (${player.queue.length})`
                      : 'Up-Next Queue'
                  }
                  aria-label="Open Up-Next queue"
                  className={`flex h-8 items-center gap-1 rounded-lg border px-2 text-xs font-medium transition ${
                    activeModal === 'queue' || player.queue.length > 0
                      ? 'border-amber-500/40 bg-amber-500/15 text-amber-300 hover:bg-amber-500/20'
                      : 'border-stone-800 bg-stone-900 text-stone-400 hover:border-stone-700 hover:text-stone-200'
                  }`}
                >
                  <ListMusic className="h-3.5 w-3.5" />
                  {player.queue.length > 0 && (
                    <span className="tabular-nums text-[11px]">{player.queue.length}</span>
                  )}
                </button>

                {/* Bookmarks button */}
                <button
                  type="button"
                  onClick={() => openModal('bookmarks')}
                  title={
                    player.bookmarks.length > 0
                      ? `Bookmarks (${player.bookmarks.length})`
                      : 'Bookmarks'
                  }
                  aria-label="Open bookmarks"
                  className={`flex h-8 items-center gap-1 rounded-lg border px-2 text-xs font-medium transition ${
                    activeModal === 'bookmarks' || player.bookmarks.length > 0
                      ? 'border-amber-500/40 bg-amber-500/15 text-amber-300 hover:bg-amber-500/20'
                      : 'border-stone-800 bg-stone-900 text-stone-400 hover:border-stone-700 hover:text-stone-200'
                  }`}
                >
                  <BookmarkIcon
                    className={`h-3.5 w-3.5 ${player.bookmarks.length > 0 ? 'fill-amber-400/25' : ''}`}
                  />
                  {player.bookmarks.length > 0 && (
                    <span className="font-mono text-[11px]">{player.bookmarks.length}</span>
                  )}
                </button>

                {/* Chapters / Tracks button */}
                {hasChaptersOrTracks && (
                  <button
                    type="button"
                    onClick={() => openModal('chapters')}
                    title={`${modalChapterHeading} (${modalChapters.length})`}
                    aria-label={`Open ${modalChapterHeading.toLowerCase()}`}
                    className={`flex h-8 items-center gap-1 rounded-lg border px-2 text-xs font-medium transition ${
                      activeModal === 'chapters'
                        ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                        : 'border-stone-800 bg-stone-900 text-stone-400 hover:border-stone-700 hover:text-stone-200'
                    }`}
                  >
                    <List className="h-3.5 w-3.5" />
                  </button>
                )}

                {/* Volume (desktop) */}
                <div className="hidden items-center gap-1.5 lg:flex">
                  <button
                    type="button"
                    onClick={player.toggleMute}
                    className="rounded-lg p-1.5 text-stone-400 transition hover:bg-stone-800 hover:text-stone-100"
                    aria-label={player.muted ? 'Unmute' : 'Mute'}
                  >
                    {player.muted || player.volume === 0 ? (
                      <VolumeX className="h-4 w-4" />
                    ) : (
                      <Volume2 className="h-4 w-4" />
                    )}
                  </button>
                  <input
                    id="player-volume"
                    name="volume"
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={player.muted ? 0 : player.volume}
                    onChange={(e) => player.setVolume(Number.parseFloat(e.target.value))}
                    aria-label="Volume"
                    className="audio-range w-20"
                    style={{
                      background: `linear-gradient(to right, #d6d3d1 ${(player.muted ? 0 : player.volume) * 100}%, #292524 ${(player.muted ? 0 : player.volume) * 100}%)`,
                      height: '5px',
                      borderRadius: '9999px',
                    }}
                  />
                </div>
                {/* Close button (desktop far-right, inside right grid column for true centering) */}
                <button
                  type="button"
                  onClick={player.closePlayer}
                  title="Close player"
                  aria-label="Close player"
                  className="hidden rounded-lg p-1.5 text-stone-500 transition hover:bg-stone-800 hover:text-stone-200 md:inline-flex"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* Center: Transport controls */}
              <div className="col-span-2 flex items-center justify-center gap-2 sm:gap-2.5 md:col-span-1 md:col-start-2 md:row-start-1 md:justify-self-center">
                {hasChapters && player.showChapterSkipButtons && (
                  <button
                    type="button"
                    onClick={() => void player.prevChapter()}
                    title={prevLabel}
                    aria-label={prevLabel}
                    className="inline-flex rounded-lg p-2 text-stone-300 transition hover:bg-stone-800 hover:text-stone-100"
                  >
                    <SkipBack className="h-4 w-4" />
                  </button>
                )}

                <button
                  type="button"
                  {...rewindLongPress}
                  onClick={() => player.skip(-player.rewindSec)}
                  title={`Back ${player.rewindSec} seconds (hold for 5 min)`}
                  aria-label={`Rewind ${player.rewindSec} seconds, hold for 5 minutes`}
                  className="flex select-none items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium text-stone-200 transition hover:bg-stone-800 hover:text-stone-100"
                >
                  <RotateCcw className="h-4 w-4" />
                  <span className="font-mono text-[11px]">{player.rewindSec}</span>
                </button>

                <button
                  type="button"
                  onClick={() => void player.togglePlay()}
                  aria-label={player.isPlaying ? 'Pause' : 'Play'}
                  className="flex h-11 w-11 items-center justify-center rounded-full bg-amber-500 text-stone-950 shadow-md shadow-amber-500/20 transition hover:scale-105 hover:bg-amber-400"
                >
                  {player.isBuffering ? (
                    <Loader2 className="h-5 w-5 animate-spin" />
                  ) : player.isPlaying ? (
                    <Pause className="h-5 w-5 fill-current" />
                  ) : (
                    <Play className="ml-0.5 h-5 w-5 fill-current" />
                  )}
                </button>

                <button
                  type="button"
                  {...forwardLongPress}
                  onClick={() => player.skip(player.forwardSec)}
                  title={`Forward ${player.forwardSec} seconds (hold for 5 min)`}
                  aria-label={`Fast forward ${player.forwardSec} seconds, hold for 5 minutes`}
                  className="flex select-none items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium text-stone-200 transition hover:bg-stone-800 hover:text-stone-100"
                >
                  <RotateCw className="h-4 w-4" />
                  <span className="font-mono text-[11px]">{player.forwardSec}</span>
                </button>

                {hasChapters && player.showChapterSkipButtons && (
                  <button
                    type="button"
                    onClick={() => void player.nextChapter()}
                    disabled={nextChapterTarget === null}
                    title={nextLabel}
                    aria-label={nextLabel}
                    className="inline-flex rounded-lg p-2 text-stone-300 transition hover:bg-stone-800 hover:text-stone-100 disabled:opacity-30"
                  >
                    <SkipForward className="h-4 w-4" />
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Full-width bottom scrubber bar with chapter ticks & chapter title */}
          <div className="mx-auto max-w-7xl px-3.5 pb-2.5 pt-0.5 sm:px-6">
            <div
              className="relative flex items-center py-1"
              onMouseMove={handleScrubberMouseMove}
              onMouseLeave={() => setHoverPreview(null)}
            >
              {/* Hover timestamp + chapter tooltip (desktop) */}
              {hoverPreview && (
                <div
                  style={{
                    left: `clamp(3.5rem, ${hoverPreview.pct}%, calc(100% - 3.5rem))`,
                  }}
                  className="pointer-events-none absolute -top-7 z-20 hidden -translate-x-1/2 items-center gap-1.5 whitespace-nowrap rounded-md border border-stone-700/80 bg-stone-900/95 px-2 py-0.5 text-[11px] text-stone-200 shadow-lg md:inline-flex"
                >
                  <span className="font-mono font-medium text-amber-300">
                    {formatClock(hoverPreview.displaySec)}
                  </span>
                  {hoverPreview.chapterTitle && (
                    <span className="max-w-[180px] truncate text-stone-400">
                      • {hoverPreview.chapterTitle}
                    </span>
                  )}
                </div>
              )}

              {/* Chapter boundary tick marks (book mode) */}
              <div className="flex w-full items-center gap-2">
                <div className="relative min-w-0 flex-1">
                  {scrubber.chapterTicks.length > 0 && (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-0 top-full -mt-0.5 h-1.5 overflow-hidden"
                    >
                      {scrubber.chapterTicks.map((tick) => (
                        <span
                          key={tick.id}
                          style={{ left: `${tick.pct}%` }}
                          className="absolute top-0 h-1.5 w-px bg-stone-600/70"
                        />
                      ))}
                    </div>
                  )}

                  <ThumbOnlyScrubber
                    id="player-scrubber"
                    value={Math.min(scrubber.value, scrubber.max || 1)}
                    max={scrubber.max || 1}
                    step={0.5}
                    locked={scrubberLocked}
                    ariaLabel={
                      scrubber.mode === 'chapter'
                        ? 'Seek within current chapter'
                        : 'Seek within audiobook'
                    }
                    ariaValueText={formatClock(scrubPreviewValue ?? scrubber.value)}
                    onPreviewChange={setScrubPreviewValue}
                    onCommit={(sliderVal) => {
                      const prevOverall = scrubber.toTargetOverallSec(scrubber.value);
                      const targetOverall = scrubber.toTargetOverallSec(sliderVal);
                      recordUndoSeek(prevOverall, targetOverall);
                      player.seekOverall(targetOverall);
                    }}
                  />
                </div>
                <button
                  type="button"
                  onClick={toggleScrubberLocked}
                  aria-label={scrubberLocked ? 'Unlock scrubber' : 'Lock scrubber'}
                  aria-pressed={scrubberLocked}
                  title={
                    scrubberLocked
                      ? 'Scrubber locked (click to unlock)'
                      : 'Lock scrubber to prevent scrubbing'
                  }
                  className={`shrink-0 rounded-md p-1 transition ${
                    scrubberLocked
                      ? 'bg-amber-500/20 text-amber-300 hover:bg-amber-500/30'
                      : 'text-stone-500 hover:bg-stone-800/80 hover:text-stone-300'
                  }`}
                >
                  {scrubberLocked ? (
                    <Lock className="h-3.5 w-3.5" />
                  ) : (
                    <Unlock className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            </div>

            {undoSeekState && (
              <div className="mt-1 flex items-center justify-center">
                <div className="inline-flex items-center gap-2 rounded-full border border-amber-500/35 bg-stone-900/95 px-2.5 py-0.5 text-[11px] text-stone-200 shadow-lg">
                  <span className="font-mono tabular-nums text-stone-300">
                    Jumped from {formatClock(undoSeekState.previousOverallSec)}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleUndoSeek(player.seekOverall)}
                    className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-2 py-0.5 font-semibold text-amber-300 transition hover:bg-amber-500/30"
                  >
                    <Undo2 className="h-3 w-3" />
                    Undo
                  </button>
                  <button
                    type="button"
                    onClick={dismissUndoSeek}
                    aria-label="Dismiss undo seek"
                    className="text-stone-400 transition hover:text-stone-200"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              </div>
            )}

            <div className="mt-1 flex items-center justify-between gap-2 text-[11px]">
              <span className="shrink-0 font-mono tabular-nums text-stone-400">
                {formatClock(scrubPreviewValue ?? scrubber.value)}
              </span>

              {hasChaptersOrTracks ? (
                <button
                  type="button"
                  onClick={() => openModal('chapters')}
                  title={`Open ${modalChapterHeading.toLowerCase()} list`}
                  className="inline-flex min-w-0 items-center gap-1.5 rounded-lg border border-white/10 bg-white/8 px-2.5 py-0.5 text-stone-200 transition hover:bg-white/15 hover:text-amber-300"
                >
                  <span className="truncate font-medium">{centerLabel}</span>
                  {scrubber.mode === 'chapter' && (
                    <span className="shrink-0 rounded bg-amber-500/20 px-1.5 py-px text-[10px] font-semibold text-amber-300">
                      Ch
                    </span>
                  )}
                </button>
              ) : (
                <span className="truncate text-stone-400">{centerLabel}</span>
              )}

              <span className="shrink-0 font-mono tabular-nums text-stone-400">
                -
                {formatClock(
                  Math.max(0, (scrubber.max || 0) - (scrubPreviewValue ?? scrubber.value))
                )}
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );

  return (
    <>
      {useMobileDockPortal
        ? mobileDockSlot
          ? createPortal(barElement, mobileDockSlot)
          : null
        : barElement}

      <Suspense fallback={null}>
        {!isDesktop &&
          (!useMobileDockPortal || Boolean(mobileDockSlot)) &&
          (mobileSheetReady || mobileExpanded) && (
            <MobileNowPlayingSheet
              open={mobileExpanded}
              scrubber={scrubber}
              nextChapterTarget={nextChapterTarget}
              hasChapters={hasChapters}
              hasChaptersOrTracks={hasChaptersOrTracks}
              chapterHeading={modalChapterHeading}
              prevLabel={prevLabel}
              nextLabel={nextLabel}
              centerLabel={centerLabel}
              sleepRemainingSec={player.sleepRemainingSec}
              dragLockRef={sheetDragLockRef}
              barRef={barRef}
              miniBarRef={miniBarRef}
              miniCoverRef={miniCoverRef}
              suppressMiniClickUntilRef={suppressMiniClickUntilRef}
              activeModal={activeModal}
              onOpenModal={openModal}
              onExpand={expandMobilePlayer}
              onMinimize={minimizeMobilePlayer}
              onClosePlayer={() => {
                if (mobileExpanded) navigate(-1);
                player.closePlayer();
              }}
            />
          )}
      </Suspense>

      <Suspense fallback={null}>
        {/* Player Modals */}
        {activeModal === 'chapters' && hasChaptersOrTracks && (
          <ChaptersModal
            bookTitle={book.title}
            chapters={modalChapters}
            chapterSource={modalChapterSource}
            activeChapterId={activeModalChapterId}
            isPlaying={player.isPlaying}
            onSelectChapter={(ch) => void player.selectTimelineChapter(ch, true)}
            onSwitchTab={(tab) => {
              if (tab === 'history') {
                setActiveModal(null);
                setShowHistoryModal(true);
              } else {
                setShowHistoryModal(false);
                setActiveModal(tab);
              }
            }}
            onClose={() => setActiveModal(null)}
          />
        )}

        {activeModal === 'queue' && (
          <QueueModal
            isOpen
            queue={player.queue}
            onClose={() => setActiveModal(null)}
            onPlayBookId={(bookId) => void player.playBook(bookId, { autoplay: true })}
            onRemove={player.removeFromQueue}
            onReorder={player.reorderQueue}
            onClear={player.clearQueue}
          />
        )}

        {activeModal === 'bookmarks' && (
          <BookmarksModal
            bookTitle={book.title}
            bookmarks={player.bookmarks}
            timeline={timeline}
            currentOverallTime={scrubber.overallTime}
            activeChapterTitle={activeTimelineChapter?.title ?? null}
            showChaptersTab={hasChaptersOrTracks}
            chapterLabel={modalChapterHeading}
            onSwitchTab={(tab) => {
              if (tab === 'history') {
                setActiveModal(null);
                setShowHistoryModal(true);
              } else {
                setShowHistoryModal(false);
                setActiveModal(tab);
              }
            }}
            onCreateBookmark={(title) => player.createBookmark(title)}
            onUpdateBookmark={(id, title) => player.updateBookmark(id, title)}
            onDeleteBookmark={(id) => player.deleteBookmark(id)}
            onJumpToBookmark={(bm) => void player.jumpToBookmark(bm, true)}
            onClose={() => setActiveModal(null)}
          />
        )}

        <PlaybackHistoryModal
          isOpen={showHistoryModal}
          bookTitle={book.title}
          entries={player.playbackHistory}
          showChaptersTab={hasChaptersOrTracks}
          chapterLabel={modalChapterHeading}
          onSwitchTab={(tab) => {
            if (tab === 'history') return;
            setShowHistoryModal(false);
            setActiveModal(tab);
          }}
          onClose={() => setShowHistoryModal(false)}
          onJump={player.jumpToHistoryEntry}
          onClear={player.clearPlaybackHistoryForBook}
        />

        {activeModal === 'settings' && <PlayerSettingsModal onClose={() => setActiveModal(null)} />}
      </Suspense>
    </>
  );
}

export function PlayerBar(props: PlayerBarProps) {
  const useNativeChrome = useNativeBottomChrome();
  if (useNativeChrome) {
    return null;
  }
  return <PlayerBarInner {...props} />;
}

function PlayerBarInner({ mobileDockSlot }: PlayerBarProps) {
  const player = usePlayerState();
  const location = useLocation();
  const navigate = useNavigate();
  const hasActiveBook = Boolean(player.book && player.currentTrack);
  const hasExpandedState = isMobilePlayerExpandedState(location.state);
  const [pendingExpand, setPendingExpand] = useState<NativeExpandPlayerRequest | null>(null);

  useEffect(() => {
    const initial = consumePendingNativeExpandPlayer();
    if (initial) {
      setPendingExpand(initial);
    }

    const onExpandRequest = (ev: Event) => {
      const consumed = consumePendingNativeExpandPlayer();
      const detail = (ev as CustomEvent<NativeExpandPlayerRequest>).detail;
      const next = consumed ?? detail ?? { bookId: null };
      setPendingExpand(next);
    };

    window.addEventListener(NATIVE_EXPAND_PLAYER_EVENT, onExpandRequest);
    return () => {
      window.removeEventListener(NATIVE_EXPAND_PLAYER_EVENT, onExpandRequest);
    };
  }, []);

  useEffect(() => {
    if (!pendingExpand) return;

    if (hasActiveBook) {
      setPendingExpand(null);
      if (!hasExpandedState) {
        const baseState =
          location.state && typeof location.state === 'object' && !Array.isArray(location.state)
            ? (location.state as Record<string, unknown>)
            : {};
        navigate(`${location.pathname}${location.search}${location.hash}`, {
          state: { ...baseState, mobilePlayerExpanded: true },
        });
      }
      return;
    }

    if (pendingExpand.bookId) {
      void player.loadStandbyBook(pendingExpand.bookId);
    }

    const timeoutId = window.setTimeout(() => {
      setPendingExpand(null);
    }, 10_000);
    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [
    hasActiveBook,
    hasExpandedState,
    location.hash,
    location.pathname,
    location.search,
    location.state,
    navigate,
    pendingExpand,
    player.loadStandbyBook,
  ]);

  useEffect(() => {
    if (player.initialBookHydrated && !hasActiveBook && hasExpandedState) {
      navigate(`${location.pathname}${location.search}${location.hash}`, {
        replace: true,
        state: withoutMobilePlayerExpandedState(location.state),
      });
    }
  }, [
    hasActiveBook,
    hasExpandedState,
    location.hash,
    location.pathname,
    location.search,
    location.state,
    navigate,
    player.initialBookHydrated,
  ]);

  if (!hasActiveBook) return null;
  return <PlayerBarContent mobileDockSlot={mobileDockSlot} />;
}
