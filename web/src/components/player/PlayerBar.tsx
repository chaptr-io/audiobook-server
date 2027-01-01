import {
  AlertCircle,
  Bookmark as BookmarkIcon,
  Info,
  List,
  Loader2,
  Moon,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Settings,
  SkipBack,
  SkipForward,
  Sliders,
  Undo2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  type ComponentProps,
  type CSSProperties,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { usePlayerState, usePlayerTime } from '../../context/PlayerContext';
import { formatSkipDurationShort } from '../../context/player/preferences';
import { isEqActive } from '../../lib/audio-eq';
import { runSpeculativePreload } from '../../lib/chunk-recovery';
import { formatClock } from '../../lib/format';
import { ScrollableMenuArea } from '../ui/ScrollableMenuArea';
import {
  consumePendingNativeExpandPlayer,
  NATIVE_EXPAND_PLAYER_EVENT,
  type NativeExpandPlayerRequest,
  useNativeBottomChrome,
} from '../../lib/native-bridge';
import { canUserDownload } from '../../lib/permissions';
import { createMemoizedLoader } from '../../lib/route-preload';
import { useElementHeightVar } from '../../lib/useElementHeightVar';
import { useLongPress } from '../../lib/useLongPress';
import { DESKTOP_MEDIA_QUERY, useMediaQuery } from '../../lib/useMediaQuery';
import { Popover } from '@base-ui/react/popover';
import { getFloatingViewportPadding } from '../../lib/floating-viewport';
import { AppErrorBoundary } from '../AppErrorBoundary';
import { BookCover } from '../library/BookCover';
import { Modal } from '../ui/Modal';
import { PlayerDownloadChip } from './controls/PlayerDownloadChip';
import { DesktopPlayerScrubber } from './DesktopPlayerScrubber';
import { MobileMiniPlayer } from './MobileMiniPlayer';
import type { ActivePlayerModal } from './MobileNowPlayingSheet';
import {
  formatRate,
  isMobilePlayerExpandedState,
  withoutMobilePlayerExpandedState,
} from './player-bar-utils';
import { PLAYER_MODAL_PANEL_CLASS, type PlayerModalTab } from './PlayerModalTabs';
import { usePlayerScrubber } from './usePlayerScrubber';

const SpeedControlPanel = lazy(() =>
  import('./controls/SpeedControlPanel').then((m) => ({ default: m.SpeedControlPanel }))
);
const AudioBoostEqPanel = lazy(() =>
  import('./controls/AudioBoostEqPanel').then((m) => ({ default: m.AudioBoostEqPanel }))
);
const SleepTimerPanel = lazy(() =>
  import('./controls/SleepTimerPanel').then((m) => ({ default: m.SleepTimerPanel }))
);

const loadMobileNowPlayingSheet = createMemoizedLoader(() => import('./MobileNowPlayingSheet'));
const loadPlayerSettingsModal = createMemoizedLoader(() => import('./PlayerSettingsModal'));
const loadFileInfoModal = createMemoizedLoader(() => import('./FileInfoModal'));
const loadBookmarksModal = createMemoizedLoader(() => import('./BookmarksModal'));
const loadChaptersModal = createMemoizedLoader(() => import('./ChaptersModal'));
const loadPlaybackHistoryModal = createMemoizedLoader(() => import('./PlaybackHistoryModal'));

const MobileNowPlayingSheet = lazy(() =>
  loadMobileNowPlayingSheet().then((m) => ({ default: m.MobileNowPlayingSheet }))
);
const PlayerSettingsModal = lazy(() =>
  loadPlayerSettingsModal().then((m) => ({ default: m.PlayerSettingsModal }))
);
const FileInfoModal = lazy(() => loadFileInfoModal().then((m) => ({ default: m.FileInfoModal })));
const BookmarksModal = lazy(() =>
  loadBookmarksModal().then((m) => ({ default: m.BookmarksModal }))
);
const ChaptersModal = lazy(() => loadChaptersModal().then((m) => ({ default: m.ChaptersModal })));
const PlaybackHistoryModal = lazy(() =>
  loadPlaybackHistoryModal().then((m) => ({ default: m.PlaybackHistoryModal }))
);

export { formatRate };

interface PlayerBarProps {
  mobileDockSlot?: HTMLDivElement | null;
}

function DesktopBookDurationLabel() {
  const { scrubber } = usePlayerScrubber();
  return (
    <p className="truncate font-mono text-[10px] leading-none text-stone-500">
      {scrubber.mode === 'chapter'
        ? `Book ${formatClock(scrubber.overallTime)} / ${formatClock(scrubber.overallDuration)}`
        : formatClock(scrubber.overallDuration)}
    </p>
  );
}

function DesktopSleepRemainingLabel() {
  const { sleepRemainingSec } = usePlayerTime();
  if (sleepRemainingSec === null) return null;
  return <span className="font-mono text-[11px]">{formatClock(sleepRemainingSec)}</span>;
}

function DesktopNextChapterButton({
  nextLabel,
  onNextChapter,
}: {
  nextLabel: string;
  onNextChapter: () => void;
}) {
  const { nextChapterTarget } = usePlayerScrubber();
  return (
    <button
      type="button"
      onClick={onNextChapter}
      disabled={nextChapterTarget === null}
      title={nextLabel}
      aria-label={nextLabel}
      className="m3-btn-morph inline-flex rounded-full p-2 text-stone-300 hover:bg-stone-800 hover:text-stone-100 disabled:opacity-30"
    >
      <SkipForward className="h-4 w-4" />
    </button>
  );
}

function ConnectedChaptersModal({
  currentTrackId,
  ...props
}: Omit<ComponentProps<typeof ChaptersModal>, 'activeChapterId'> & {
  currentTrackId: string;
}) {
  const { activeTimelineChapter } = usePlayerTime();
  const activeChapterId =
    activeTimelineChapter?.id ?? (props.chapters.length > 0 ? `track:${currentTrackId}` : null);
  return <ChaptersModal {...props} activeChapterId={activeChapterId} />;
}

function PlayerBarContent({ mobileDockSlot }: PlayerBarProps) {
  const { t } = useTranslation('player');
  const { user } = useAuth();
  const canDownload = canUserDownload(user);
  const player = usePlayerState();
  const isDesktop = useMediaQuery(DESKTOP_MEDIA_QUERY);
  const location = useLocation();
  const navigate = useNavigate();
  const barRef = useRef<HTMLDivElement | null>(null);
  const miniBarRef = useRef<HTMLDivElement | null>(null);
  const miniCoverRef = useRef<HTMLDivElement | null>(null);
  const suppressMiniClickUntilRef = useRef(0);
  const sheetDragLockRef = useRef(false);
  const sheetSkippedRenderRef = useRef(false);
  const [, setSheetSyncTick] = useState(0);
  const handleSheetAnimLockReleased = useCallback(() => {
    if (sheetSkippedRenderRef.current) {
      sheetSkippedRenderRef.current = false;
      setSheetSyncTick((n) => n + 1);
    }
  }, []);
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
    void navigate(`${location.pathname}${location.search}${location.hash}`, {
      state: { ...baseState, mobilePlayerExpanded: true },
    });
  }, [location.hash, location.pathname, location.search, location.state, mobileExpanded, navigate]);

  const minimizeMobilePlayer = useCallback(() => {
    if (mobileExpanded) {
      void navigate(-1);
    }
  }, [mobileExpanded, navigate]);

  useEffect(() => {
    if (!player.book && mobileExpanded) {
      void navigate(-1);
    }
  }, [player.book, mobileExpanded, navigate]);

  const [showSpeedMenu, setShowSpeedMenu] = useState(false);
  const [showSleepMenu, setShowSleepMenu] = useState(false);
  const [showAudioMenu, setShowAudioMenu] = useState(false);
  const [showDownloadMenu, setShowDownloadMenu] = useState(false);
  const [showHistoryModal, setShowHistoryModal] = useState(false);

  useEffect(() => {
    if (showHistoryModal) {
      player.refreshPlaybackHistory();
    }
  }, [showHistoryModal, player.refreshPlaybackHistory]);
  const [activeModal, setActiveModal] = useState<ActivePlayerModal>(null);
  const [bookmarksBusy, setBookmarksBusy] = useState(false);

  useEffect(() => {
    setShowDownloadMenu(false);
  }, [player.book?.id]);

  const book = player.book;
  const currentTrack = player.currentTrack;

  const rewindLongPress = useLongPress({
    enabled: true,
    allowMouse: true,
    ignoreButtons: false,
    onLongPress: () => player.skip(-player.longRewindSec),
  });

  const forwardLongPress = useLongPress({
    enabled: true,
    allowMouse: true,
    ignoreButtons: false,
    onLongPress: () => player.skip(player.longForwardSec),
  });

  const { timeline } = player;
  const bookTracks = book?.tracks;
  const hasChapters = timeline.hasSelectableChapters;
  const hasChaptersOrTracks = timeline.chapters.length > 0 || (bookTracks?.length ?? 0) > 0;
  const modalChapterSource: 'chapter' | 'track' | 'none' =
    timeline.chapters.length > 0
      ? timeline.chapterSource
      : (bookTracks?.length ?? 0) > 0
        ? 'track'
        : 'none';
  const modalChapterHeading = modalChapterSource === 'track' ? 'Tracks' : 'Chapters';
  const modalChapters = useMemo(
    () =>
      timeline.chapters.length > 0
        ? timeline.chapters
        : (bookTracks ?? []).map((t, idx) => {
            const dur = Math.max(0, t.durationSec || 0);
            const bookStartSec = timeline.trackOffsets[idx] ?? 0;
            const label =
              t.title?.trim() || t.filename.replace(/\.[^.]+$/, '') || `Track ${idx + 1}`;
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
          }),
    [bookTracks, timeline.chapters, timeline.trackOffsets]
  );

  const activeTabbedModal: PlayerModalTab | null = showHistoryModal
    ? 'history'
    : activeModal === 'chapters' && hasChaptersOrTracks
      ? 'chapters'
      : activeModal === 'bookmarks'
        ? 'bookmarks'
        : null;

  useEffect(() => {
    if (!activeTabbedModal) return;
    if (hasChaptersOrTracks) void runSpeculativePreload(loadChaptersModal);
    void runSpeculativePreload(loadBookmarksModal);
    void runSpeculativePreload(loadPlaybackHistoryModal);
  }, [activeTabbedModal, hasChaptersOrTracks]);

  const handleSwitchTabbedModal = useCallback((tab: PlayerModalTab) => {
    if (tab === 'history') {
      setActiveModal(null);
      setShowHistoryModal(true);
    } else {
      setShowHistoryModal(false);
      setActiveModal(tab);
    }
  }, []);

  const handleCloseTabbedModal = useCallback(() => {
    setShowHistoryModal(false);
    setActiveModal(null);
    setBookmarksBusy(false);
  }, []);

  if (!book || !currentTrack) return null;

  const prevLabel =
    timeline.chapterSource === 'track'
      ? 'Previous track (or restart)'
      : 'Previous chapter (or restart)';
  const nextLabel = timeline.chapterSource === 'track' ? 'Next track' : 'Next chapter';

  const openModal = (modal: Exclude<ActivePlayerModal, null>) => {
    setShowSpeedMenu(false);
    setShowAudioMenu(false);
    setShowSleepMenu(false);
    setShowDownloadMenu(false);
    if (modal === 'history') {
      setActiveModal(null);
      setShowHistoryModal((prev) => !prev);
      return;
    }
    setShowHistoryModal(false);
    setActiveModal((prev) => (prev === modal ? null : modal));
  };

  const tabbedModalAriaLabel =
    activeTabbedModal === 'chapters'
      ? modalChapterHeading
      : activeTabbedModal === 'bookmarks'
        ? 'Bookmarks'
        : 'Playback position history';

  const useNativeChrome = useNativeBottomChrome();
  const useMobileDockPortal = !isDesktop && !useNativeChrome && mobileDockSlot !== undefined;

  const barElement = (
    <div
      ref={barRef}
      data-mobile-player-bar={useMobileDockPortal ? 'true' : undefined}
      data-player-glass-bar={useMobileDockPortal ? undefined : 'true'}
      className={
        useMobileDockPortal
          ? 'w-full'
          : 'ambient-glass-bar fixed inset-x-0 z-30 border-t border-stone-800/80 bg-stone-950/80 theme-sheet-shadow backdrop-blur-md md:backdrop-blur-xl'
      }
      style={
        useMobileDockPortal
          ? undefined
          : {
              bottom: isDesktop ? 0 : 'var(--app-bottom-nav-height, 0px)',
              paddingBottom: isDesktop ? 'var(--safe-inset-bottom)' : '0px',
              viewTransitionName: isDesktop ? 'app-player-bar' : undefined,
            }
      }
    >
      {player.playbackError && (
        <div
          role="alert"
          data-mobile-player-banner="true"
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
            data-mobile-player-banner="true"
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
        <MobileMiniPlayer
          miniBarRef={miniBarRef}
          miniCoverRef={miniCoverRef}
          suppressMiniClickUntilRef={suppressMiniClickUntilRef}
          mobileExpanded={mobileExpanded}
          title={book.title}
          author={book.author}
          coverUrl={book.coverUrl}
          coverVersion={player.coverVersion}
          hasChapters={hasChapters}
          rewindSec={player.rewindSec}
          longRewindSec={player.longRewindSec}
          isPlaying={player.isPlaying}
          isBuffering={player.isBuffering}
          rewindLongPress={rewindLongPress}
          onExpand={expandMobilePlayer}
          onRewind={() => player.skip(-player.rewindSec)}
          onTogglePlay={() => void player.togglePlay()}
        />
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
                    <DesktopBookDurationLabel />
                    {!player.isPreviewOnly && (
                      <PlayerDownloadChip
                        variant="desktop"
                        bookId={book.id}
                        bookTitle={book.title}
                        missingAt={book.missingAt}
                        trackCount={book.tracks.length}
                        canDownload={canDownload}
                        playbackSource={player.playbackSource}
                        open={showDownloadMenu}
                        onOpenChange={(nextOpen) => {
                          setShowDownloadMenu(nextOpen);
                          if (nextOpen) {
                            setShowSpeedMenu(false);
                            setShowAudioMenu(false);
                            setShowSleepMenu(false);
                          }
                        }}
                        onClose={() => setShowDownloadMenu(false)}
                      />
                    )}
                  </div>
                </div>
              </div>

              {/* Utility icons: Speed, Sound, Sleep Timer, Bookmarks, Chapters/Tracks, Volume */}
              <div className="col-span-2 flex items-center justify-end gap-1.5 sm:gap-2 md:col-span-1 md:col-start-3 md:row-start-1">
                <div data-ambient-chrome="true" className="contents">
                  {/* Playback speed (0.025 increments) */}
                  <div className="relative">
                    <Popover.Root
                      open={showSpeedMenu}
                      onOpenChange={(nextOpen) => {
                        setShowSpeedMenu(nextOpen);
                        if (nextOpen) {
                          setShowAudioMenu(false);
                          setShowSleepMenu(false);
                          setShowDownloadMenu(false);
                        }
                      }}
                      modal={false}
                    >
                      <Popover.Trigger
                        aria-label={`Playback speed ${formatRate(player.playbackRate)}`}
                        className={`m3-btn-morph flex h-8 w-[3.75rem] cursor-pointer items-center justify-center rounded-full border px-1.5 text-center font-mono text-xs font-medium tabular-nums ${
                          showSpeedMenu || player.playbackRate !== 1
                            ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                            : 'border-stone-800 bg-stone-900 text-stone-200 hover:border-stone-700 hover:bg-stone-800'
                        }`}
                        title="Playback speed (0.025x increments)"
                      >
                        {formatRate(player.playbackRate)}
                      </Popover.Trigger>
                      {showSpeedMenu && (
                        <Popover.Portal>
                          <Popover.Positioner
                            side="top"
                            align="end"
                            sideOffset={8}
                            collisionPadding={getFloatingViewportPadding(8)}
                            className="z-[64]"
                          >
                            <Popover.Popup
                              aria-label="Playback speed"
                              className="ambient-glass-popover animate-popover-in m-0 flex max-h-[var(--available-height)] w-60 flex-col overflow-hidden rounded-2xl border border-stone-700/80 bg-stone-900/95 text-stone-100 theme-popover-shadow backdrop-blur-xl outline-none"
                            >
                              <ScrollableMenuArea className="p-3">
                                <Suspense
                                  fallback={
                                    <div className="h-32 animate-pulse rounded-xl bg-stone-800/50" />
                                  }
                                >
                                  <SpeedControlPanel
                                    variant="desktop"
                                    playbackRate={player.playbackRate}
                                    defaultPlaybackRate={player.defaultPlaybackRate}
                                    hasBookRateOverride={player.hasBookRateOverride}
                                    onChangeRate={player.setPlaybackRate}
                                    onResetToDefault={player.resetBookRateToDefault}
                                  />
                                </Suspense>
                              </ScrollableMenuArea>
                            </Popover.Popup>
                          </Popover.Positioner>
                        </Popover.Portal>
                      )}
                    </Popover.Root>
                  </div>

                  {/* Audio Boost & Vocal EQ */}
                  <div className="relative">
                    <Popover.Root
                      open={showAudioMenu}
                      onOpenChange={(nextOpen) => {
                        setShowAudioMenu(nextOpen);
                        if (nextOpen) {
                          setShowSpeedMenu(false);
                          setShowSleepMenu(false);
                          setShowDownloadMenu(false);
                        }
                      }}
                      modal={false}
                    >
                      <Popover.Trigger
                        title="Sound"
                        aria-label="Sound"
                        className={`m3-btn-morph flex h-8 cursor-pointer items-center gap-1 rounded-full border px-2.5 text-xs font-medium ${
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
                      </Popover.Trigger>
                      {showAudioMenu && (
                        <Popover.Portal>
                          <Popover.Positioner
                            side="top"
                            align="end"
                            sideOffset={8}
                            collisionPadding={getFloatingViewportPadding(8)}
                            className="z-[64]"
                          >
                            <Popover.Popup
                              aria-label="Sound and equalizer"
                              className="ambient-glass-popover animate-popover-in m-0 flex max-h-[var(--available-height)] w-80 flex-col overflow-hidden rounded-2xl border border-stone-700/80 bg-stone-900/95 text-stone-100 theme-popover-shadow backdrop-blur-xl outline-none"
                            >
                              <ScrollableMenuArea className="space-y-3 p-3">
                                <Suspense
                                  fallback={
                                    <div className="h-56 animate-pulse rounded-xl bg-stone-800/50" />
                                  }
                                >
                                  <AudioBoostEqPanel
                                    variant="desktop"
                                    hasLoudnessAnalysis={Boolean(player.book?.loudness)}
                                    autoNormalizeEnabled={player.autoNormalizeEnabled}
                                    autoNormalizeGainDb={player.autoNormalizeGainDb}
                                    drcEnabled={player.drcEnabled}
                                    hasBookAutoNormalizeOverride={
                                      player.hasBookAutoNormalizeOverride
                                    }
                                    hasBookDrcOverride={player.hasBookDrcOverride}
                                    volumeBoostDb={player.volumeBoostDb}
                                    defaultVolumeBoostDb={player.defaultVolumeBoostDb}
                                    hasBookBoostOverride={player.hasBookBoostOverride}
                                    eqPreset={player.eqPreset}
                                    eqBands={player.eqBands}
                                    hasBookEqOverride={player.hasBookEqOverride}
                                    onSetAutoNormalizeEnabled={player.setAutoNormalizeEnabled}
                                    onSetDrcEnabled={player.setDrcEnabled}
                                    onResetBookAutoNormalizeToDefault={
                                      player.resetBookAutoNormalizeToDefault
                                    }
                                    onResetBookDrcToDefault={player.resetBookDrcToDefault}
                                    onSetVolumeBoostDb={player.setVolumeBoostDb}
                                    onResetBookBoostToDefault={player.resetBookBoostToDefault}
                                    onSelectEqPreset={player.setEqPreset}
                                    onChangeEqBand={player.setEqBand}
                                    onResetBookEqToDefault={player.resetBookEqToDefault}
                                  />
                                </Suspense>
                              </ScrollableMenuArea>
                            </Popover.Popup>
                          </Popover.Positioner>
                        </Popover.Portal>
                      )}
                    </Popover.Root>
                  </div>

                  {/* Sleep timer */}
                  <div className="relative">
                    <Popover.Root
                      open={showSleepMenu}
                      onOpenChange={(nextOpen) => {
                        setShowSleepMenu(nextOpen);
                        if (nextOpen) {
                          setShowSpeedMenu(false);
                          setShowAudioMenu(false);
                          setShowDownloadMenu(false);
                        }
                      }}
                      modal={false}
                    >
                      <Popover.Trigger
                        aria-label={
                          player.sleepTimer.kind === 'minutes'
                            ? player.sleepTimer.endsAtMs === null
                              ? 'Sleep timer armed'
                              : 'Sleep timer running'
                            : player.sleepTimer.kind === 'end_of_chapter'
                              ? 'Sleep timer: End Ch'
                              : 'Sleep timer'
                        }
                        title={
                          player.sleepTimer.kind === 'minutes'
                            ? player.sleepTimer.endsAtMs === null
                              ? 'Sleep timer armed — resets on pause & starts when playing'
                              : 'Sleep timer running (resets if paused)'
                            : 'Sleep timer'
                        }
                        className={`m3-btn-morph flex h-8 cursor-pointer items-center gap-1 rounded-full border px-2.5 text-xs font-medium ${
                          showSleepMenu || player.sleepTimer.kind !== 'off'
                            ? player.sleepTimer.kind === 'minutes' &&
                              player.sleepTimer.endsAtMs === null
                              ? 'theme-accent-2-button opacity-80'
                              : 'theme-accent-2-button'
                            : 'border-stone-800 bg-stone-900 text-stone-400 hover:border-stone-700 hover:text-stone-200'
                        }`}
                      >
                        <Moon className="h-3.5 w-3.5" />
                        {player.sleepTimer.kind === 'minutes' && <DesktopSleepRemainingLabel />}
                        {player.sleepTimer.kind === 'end_of_chapter' && (
                          <span className="hidden text-[11px] sm:inline">End Ch</span>
                        )}
                      </Popover.Trigger>
                      {showSleepMenu && (
                        <Popover.Portal>
                          <Popover.Positioner
                            side="top"
                            align="end"
                            sideOffset={8}
                            collisionPadding={getFloatingViewportPadding(8)}
                            className="z-[64]"
                          >
                            <Popover.Popup
                              aria-label="Sleep timer"
                              className="ambient-glass-popover animate-popover-in m-0 flex max-h-[var(--available-height)] w-56 flex-col overflow-hidden rounded-xl border border-stone-700/80 bg-stone-900/95 text-stone-100 theme-popover-shadow backdrop-blur-xl outline-none"
                            >
                              <ScrollableMenuArea className="p-1.5">
                                <Suspense
                                  fallback={
                                    <div className="h-44 animate-pulse rounded-xl bg-stone-800/50" />
                                  }
                                >
                                  <SleepTimerPanel
                                    variant="desktop"
                                    sleepTimer={player.sleepTimer}
                                    shakeToResetSleepTimer={player.shakeToResetSleepTimer}
                                    shakeToResetIntensity={player.shakeToResetIntensity}
                                    onSetSleepMinutes={player.setSleepMinutes}
                                    onSetSleepDurationSec={player.setSleepDurationSec}
                                    onSetSleepEndOfChapter={player.setSleepEndOfChapter}
                                    onToggleShakeToReset={() =>
                                      player.updatePreferences({
                                        shakeToResetSleepTimer: !player.shakeToResetSleepTimer,
                                      })
                                    }
                                    onChangeShakeIntensity={(intensity) =>
                                      player.updatePreferences({
                                        shakeToResetIntensity: intensity,
                                      })
                                    }
                                    onClose={() => setShowSleepMenu(false)}
                                  />
                                </Suspense>
                              </ScrollableMenuArea>
                            </Popover.Popup>
                          </Popover.Positioner>
                        </Popover.Portal>
                      )}
                    </Popover.Root>
                  </div>

                  {/* Bookmarks button */}
                  {!player.isPreviewOnly && (
                    <button
                      type="button"
                      onClick={() => openModal('bookmarks')}
                      title={
                        player.bookmarks.length > 0
                          ? `Bookmarks (${player.bookmarks.length})`
                          : 'Bookmarks'
                      }
                      aria-label="Open bookmarks"
                      className={`m3-btn-morph flex h-8 items-center gap-1 rounded-full border px-2.5 text-xs font-medium ${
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
                  )}

                  {/* Chapters / Tracks button */}
                  {hasChaptersOrTracks && (
                    <button
                      type="button"
                      onClick={() => openModal('chapters')}
                      title={`${modalChapterHeading} (${modalChapters.length})`}
                      aria-label={`Open ${modalChapterHeading.toLowerCase()}`}
                      className={`m3-btn-morph flex h-8 items-center gap-1 rounded-full border px-2.5 text-xs font-medium ${
                        activeModal === 'chapters'
                          ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                          : 'border-stone-800 bg-stone-900 text-stone-400 hover:border-stone-700 hover:text-stone-200'
                      }`}
                    >
                      <List className="h-3.5 w-3.5" />
                    </button>
                  )}

                  {/* File info button (desktop) */}
                  <button
                    type="button"
                    onClick={() => openModal('file-info')}
                    title="File info"
                    aria-label="Open file info"
                    className={`m3-btn-morph flex h-8 items-center gap-1 rounded-full border px-2.5 text-xs font-medium ${
                      activeModal === 'file-info'
                        ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                        : 'border-stone-800 bg-stone-900 text-stone-400 hover:border-stone-700 hover:text-stone-200'
                    }`}
                  >
                    <Info className="h-3.5 w-3.5" />
                  </button>

                  {/* Player settings button (desktop) */}
                  <button
                    type="button"
                    onClick={() => openModal('settings')}
                    title={t('controls.audioSettings')}
                    aria-label={t('controls.audioSettings')}
                    className={`m3-btn-morph flex h-8 items-center gap-1 rounded-full border px-2.5 text-xs font-medium ${
                      activeModal === 'settings'
                        ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                        : 'border-stone-800 bg-stone-900 text-stone-400 hover:border-stone-700 hover:text-stone-200'
                    }`}
                  >
                    <Settings className="h-3.5 w-3.5" />
                  </button>
                </div>

                {/* Volume (desktop) */}
                <div className="hidden items-center gap-1.5 lg:flex">
                  <button
                    type="button"
                    onClick={player.toggleMute}
                    className="rounded-lg p-1.5 text-stone-400 transition hover:bg-stone-800 hover:text-stone-100"
                    aria-label={player.muted ? t('controls.unmute') : t('controls.mute')}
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
                    aria-label={t('controls.volume')}
                    className="audio-range w-20"
                    style={{
                      background: `linear-gradient(to right, var(--color-amber-500, #f59e0b) ${(player.muted ? 0 : player.volume) * 100}%, var(--color-stone-800, #292524) ${(player.muted ? 0 : player.volume) * 100}%)`,
                      height: '5px',
                      borderRadius: '9999px',
                    }}
                  />
                </div>
                {/* Close button (desktop far-right, inside right grid column for true centering) */}
                <button
                  type="button"
                  onClick={() => player.closePlayer()}
                  title={t('controls.closePlayer')}
                  aria-label={t('controls.closePlayer')}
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
                    className="m3-btn-morph inline-flex rounded-full p-2 text-stone-300 hover:bg-stone-800 hover:text-stone-100"
                  >
                    <SkipBack className="h-4 w-4" />
                  </button>
                )}

                <button
                  type="button"
                  {...rewindLongPress}
                  onClick={() => player.skip(-player.rewindSec)}
                  title={`Back ${player.rewindSec} seconds (hold for ${formatSkipDurationShort(player.longRewindSec)})`}
                  aria-label={`Rewind ${player.rewindSec} seconds, hold for ${formatSkipDurationShort(player.longRewindSec)}`}
                  className="m3-btn-morph flex select-none items-center gap-1 rounded-full px-2.5 py-1.5 text-xs font-medium text-stone-200 hover:bg-stone-800 hover:text-stone-100"
                >
                  <RotateCcw className="h-4 w-4" />
                  <span className="font-mono text-[11px]">{player.rewindSec}</span>
                </button>

                <div className="relative flex items-center justify-center">
                  <button
                    type="button"
                    onClick={() => void player.togglePlay()}
                    aria-label={player.isPlaying ? 'Pause' : 'Play'}
                    data-playing={player.isPlaying ? 'true' : 'false'}
                    style={{ '--m3-play-active-radius': '14px' } as CSSProperties}
                    className="m3-play-toggle flex h-11 w-11 items-center justify-center rounded-full bg-amber-500 text-stone-950 shadow-md shadow-amber-500/20 hover:bg-amber-400 active:scale-[0.97]"
                  >
                    {player.isBuffering ? (
                      <Loader2 className="h-5 w-5 animate-spin" />
                    ) : player.isPlaying ? (
                      <Pause className="h-5 w-5 fill-current" />
                    ) : (
                      <Play className="ml-0.5 h-5 w-5 fill-current" />
                    )}
                  </button>
                </div>

                <button
                  type="button"
                  {...forwardLongPress}
                  onClick={() => player.skip(player.forwardSec)}
                  title={`Forward ${player.forwardSec} seconds (hold for ${formatSkipDurationShort(player.longForwardSec)})`}
                  aria-label={`Fast forward ${player.forwardSec} seconds, hold for ${formatSkipDurationShort(player.longForwardSec)}`}
                  className="m3-btn-morph flex select-none items-center gap-1 rounded-full px-2.5 py-1.5 text-xs font-medium text-stone-200 hover:bg-stone-800 hover:text-stone-100"
                >
                  <RotateCw className="h-4 w-4" />
                  <span className="font-mono text-[11px]">{player.forwardSec}</span>
                </button>

                {hasChapters && player.showChapterSkipButtons && (
                  <DesktopNextChapterButton
                    nextLabel={nextLabel}
                    onNextChapter={() => void player.nextChapter()}
                  />
                )}
              </div>
            </div>
          </div>

          {/* Full-width bottom scrubber bar with chapter ticks & chapter title */}
          <DesktopPlayerScrubber
            bookId={book.id}
            timeline={timeline}
            hasChaptersOrTracks={hasChaptersOrTracks}
            chapterHeading={modalChapterHeading}
            isPlaying={player.isPlaying && !player.isBuffering}
            onSeekOverall={player.seekOverall}
            onOpenChapters={() => openModal('chapters')}
          />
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
              hasChapters={hasChapters}
              hasChaptersOrTracks={hasChaptersOrTracks}
              chapterHeading={modalChapterHeading}
              prevLabel={prevLabel}
              nextLabel={nextLabel}
              dragLockRef={sheetDragLockRef}
              skippedRenderWhileLockedRef={sheetSkippedRenderRef}
              onAnimLockReleased={handleSheetAnimLockReleased}
              barRef={barRef}
              miniBarRef={miniBarRef}
              miniCoverRef={miniCoverRef}
              suppressMiniClickUntilRef={suppressMiniClickUntilRef}
              activeModal={showHistoryModal ? 'history' : activeModal}
              onOpenModal={openModal}
              onExpand={expandMobilePlayer}
              onMinimize={minimizeMobilePlayer}
              onClosePlayer={() => {
                if (mobileExpanded) void navigate(-1);
                player.closePlayer();
              }}
            />
          )}
      </Suspense>

      {activeTabbedModal && (
        <Modal
          onClose={handleCloseTabbedModal}
          disableClose={activeTabbedModal === 'bookmarks' && bookmarksBusy}
          closeOnEscape={activeTabbedModal !== 'bookmarks'}
          ariaLabel={tabbedModalAriaLabel}
          panelClassName={PLAYER_MODAL_PANEL_CLASS}
        >
          <AppErrorBoundary
            resetKey={`${book.id}:${activeTabbedModal}`}
            suppressReload
            fallback={
              <div className="flex min-h-48 flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-sm text-stone-400">
                <p>This panel could not be loaded while offline.</p>
                <button
                  type="button"
                  onClick={handleCloseTabbedModal}
                  className="rounded-lg border border-stone-700 px-3 py-1.5 text-xs font-medium text-stone-200 hover:bg-stone-800"
                >
                  Close
                </button>
              </div>
            }
          >
            <Suspense
              fallback={
                <div className="flex min-h-48 flex-1 items-center justify-center">
                  <Loader2 className="h-5 w-5 animate-spin text-stone-400" />
                </div>
              }
            >
              {activeTabbedModal === 'chapters' && (
                <ConnectedChaptersModal
                  embedded
                  bookTitle={book.title}
                  chapters={modalChapters}
                  chapterSource={modalChapterSource}
                  currentTrackId={currentTrack.id}
                  isPlaying={player.isPlaying}
                  onSelectChapter={(ch) => void player.selectTimelineChapter(ch, true)}
                  onSwitchTab={player.isPreviewOnly ? undefined : handleSwitchTabbedModal}
                  onClose={handleCloseTabbedModal}
                />
              )}

              {activeTabbedModal === 'bookmarks' && (
                <BookmarksModal
                  embedded
                  bookTitle={book.title}
                  bookmarks={player.bookmarks}
                  timeline={timeline}
                  showChaptersTab={hasChaptersOrTracks}
                  chapterLabel={modalChapterHeading}
                  onBusyChange={setBookmarksBusy}
                  onSwitchTab={handleSwitchTabbedModal}
                  onCreateBookmark={(title) => player.createBookmark(title)}
                  onUpdateBookmark={(id, title) => player.updateBookmark(id, title)}
                  onDeleteBookmark={(id) => player.deleteBookmark(id)}
                  onJumpToBookmark={(bm) => void player.jumpToBookmark(bm, true)}
                  onClose={handleCloseTabbedModal}
                />
              )}

              {activeTabbedModal === 'history' && (
                <PlaybackHistoryModal
                  embedded
                  isOpen
                  bookTitle={book.title}
                  entries={player.playbackHistory}
                  showChaptersTab={hasChaptersOrTracks}
                  chapterLabel={modalChapterHeading}
                  onSwitchTab={handleSwitchTabbedModal}
                  onClose={handleCloseTabbedModal}
                  onJump={player.jumpToHistoryEntry}
                  onClear={player.clearPlaybackHistoryForBook}
                />
              )}
            </Suspense>
          </AppErrorBoundary>
        </Modal>
      )}

      <AppErrorBoundary
        resetKey={`${book.id}:${activeModal ?? 'none'}`}
        fallback={null}
        suppressReload
      >
        <Suspense fallback={null}>
          {/* Player Modals */}
          {activeModal === 'settings' && (
            <PlayerSettingsModal onClose={() => setActiveModal(null)} />
          )}
          {activeModal === 'file-info' && (
            <FileInfoModal
              book={book}
              currentTrack={player.currentTrack}
              playbackSource={player.playbackSource}
              onClose={() => setActiveModal(null)}
            />
          )}
        </Suspense>
      </AppErrorBoundary>
    </>
  );
}

export function PlayerBar(props: PlayerBarProps) {
  const useNativeChrome = useNativeBottomChrome();
  const { isPreviewOnly } = usePlayerState();
  if (useNativeChrome && !isPreviewOnly) {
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
        void navigate(`${location.pathname}${location.search}${location.hash}`, {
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
      void navigate(`${location.pathname}${location.search}${location.hash}`, {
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
