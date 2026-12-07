import {
  Bookmark as BookmarkIcon,
  ChevronDown,
  List,
  Lock,
  Moon,
  MoreHorizontal,
  Settings,
  Volume2,
  X,
} from 'lucide-react';
import {
  type MutableRefObject,
  memo,
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { usePlayerState } from '../../context/PlayerContext';
import { isEqActive } from '../../lib/audio-eq';
import type { computeScrubberState, getNextChapterTarget } from '../../lib/chapters';
import {
  type CoverAmbientPalette,
  extractCoverPaletteFromUrl,
  getCachedCoverPalette,
  toRgbaCss,
} from '../../lib/cover-palette';
import { buildCoverUrl } from '../../lib/cover-url';
import { formatClock } from '../../lib/format';
import { canUserDownload } from '../../lib/permissions';
import { useModalBackHandler } from '../../lib/useModalBackHandler';
import { BookCover } from '../library/BookCover';
import { AudioBoostEqPanel } from './controls/AudioBoostEqPanel';
import { PlayerDownloadChip } from './controls/PlayerDownloadChip';
import { SleepTimerPanel } from './controls/SleepTimerPanel';
import { SpeedControlPanel } from './controls/SpeedControlPanel';
import { MobileSheetTransport } from './MobileSheetTransport';
import { computeMobilePlayerLayout, formatRate } from './player-bar-utils';
import {
  isReducedMotionPreferred,
  readViewportHeight,
  useSheetMorphGesture,
} from './useSheetMorphGesture';
import { WebAmbientPlayerBackdrop } from './WebAmbientPlayerBackdrop';

export type ActivePlayerModal = 'chapters' | 'bookmarks' | 'settings' | null;

interface MobileNowPlayingSheetProps {
  open: boolean;
  scrubber: ReturnType<typeof computeScrubberState>;
  nextChapterTarget: ReturnType<typeof getNextChapterTarget>;
  hasChapters: boolean;
  hasChaptersOrTracks: boolean;
  chapterHeading: string;
  prevLabel: string;
  nextLabel: string;
  centerLabel: string;
  sleepRemainingSec: number | null;
  dragLockRef: MutableRefObject<boolean>;
  barRef: RefObject<HTMLDivElement | null>;
  miniBarRef: RefObject<HTMLDivElement | null>;
  miniCoverRef: RefObject<HTMLDivElement | null>;
  suppressMiniClickUntilRef: MutableRefObject<number>;
  activeModal: ActivePlayerModal;
  onOpenModal: (modal: Exclude<ActivePlayerModal, null>) => void;
  onExpand: () => void;
  onMinimize: () => void;
  onClosePlayer: () => void;
}

function MobileNowPlayingSheetImpl({
  open,
  scrubber,
  nextChapterTarget,
  hasChapters,
  hasChaptersOrTracks,
  chapterHeading,
  prevLabel,
  nextLabel,
  centerLabel,
  sleepRemainingSec,
  dragLockRef,
  barRef,
  miniBarRef,
  miniCoverRef,
  suppressMiniClickUntilRef,
  activeModal,
  onOpenModal,
  onExpand,
  onMinimize,
  onClosePlayer,
}: MobileNowPlayingSheetProps) {
  const { user } = useAuth();
  const canDownload = canUserDownload(user);
  const player = usePlayerState();
  const [activePanel, setActivePanel] = useState<'speed' | 'boost' | 'sleep' | null>(null);
  const [showHeaderMenu, setShowHeaderMenu] = useState(false);
  const [controlsLocked, setControlsLocked] = useState(false);
  const [unlockHolding, setUnlockHolding] = useState(false);
  const [viewportH, setViewportH] = useState<number>(readViewportHeight);
  const unlockTimeoutRef = useRef<number | null>(null);
  const onMinimizeRef = useRef(onMinimize);
  onMinimizeRef.current = onMinimize;

  useEffect(() => {
    const updateHeight = () => {
      const next = Math.round(readViewportHeight());
      setViewportH((prev) => (prev === next ? prev : next));
    };
    updateHeight();
    window.addEventListener('resize', updateHeight);
    window.visualViewport?.addEventListener('resize', updateHeight);
    return () => {
      window.removeEventListener('resize', updateHeight);
      window.visualViewport?.removeEventListener('resize', updateHeight);
    };
  }, []);

  const cancelUnlockHold = useCallback(() => {
    setUnlockHolding(false);
    if (unlockTimeoutRef.current !== null) {
      window.clearTimeout(unlockTimeoutRef.current);
      unlockTimeoutRef.current = null;
    }
  }, []);

  const startUnlockHold = useCallback(() => {
    cancelUnlockHold();
    setUnlockHolding(true);
    unlockTimeoutRef.current = window.setTimeout(() => {
      unlockTimeoutRef.current = null;
      setUnlockHolding(false);
      setControlsLocked(false);
    }, 600);
  }, [cancelUnlockHold]);

  useModalBackHandler(() => setShowHeaderMenu(false), { enabled: showHeaderMenu });
  useModalBackHandler(() => {}, { enabled: controlsLocked, canClose: () => false });

  useEffect(() => {
    if (!open) {
      setShowHeaderMenu(false);
      cancelUnlockHold();
      setControlsLocked(false);
    }
    return () => cancelUnlockHold();
  }, [open, cancelUnlockHold]);

  const handleSettledClosed = useCallback(() => {
    setActivePanel(null);
  }, []);

  const {
    scrimRef,
    sheetRef,
    scrollContainerRef,
    headerRef,
    fullCoverRef,
    metaRef,
    controlsRef,
    flyingCoverRef,
    handleAnimatedClose,
  } = useSheetMorphGesture({
    open,
    dragLockRef,
    barRef,
    miniBarRef,
    miniCoverRef,
    suppressMiniClickUntilRef,
    isPlaying: player.isPlaying,
    togglePlay: player.togglePlay,
    acquireTimeUpdatePause: player.acquireTimeUpdatePause,
    onExpand,
    onMinimize,
    onClosePlayer,
    onSettledClosed: handleSettledClosed,
  });

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (activePanel !== null) {
        setActivePanel(null);
      } else if (activeModal === null) {
        onMinimizeRef.current();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [activeModal, activePanel, open]);

  useEffect(() => {
    if (!open) return;
    const el = scrollContainerRef.current;
    if (!el || typeof el.scrollTo !== 'function') return;
    const behavior: ScrollBehavior = isReducedMotionPreferred() ? 'auto' : 'smooth';
    const rafId = requestAnimationFrame(() => {
      if (activePanel !== null) {
        el.scrollTo({ top: el.scrollHeight, behavior });
      } else if (el.scrollTop > 0) {
        el.scrollTo({ top: 0, behavior });
      }
    });
    return () => cancelAnimationFrame(rafId);
  }, [activePanel, open, scrollContainerRef]);

  const book = player.book;
  const currentTrack = player.currentTrack;
  const ambientCoverSrc = book
    ? buildCoverUrl(book.coverUrl, {
        version: player.coverVersion,
        size: 'thumb',
      })
    : null;
  const [ambientPalette, setAmbientPalette] = useState<CoverAmbientPalette | null>(() =>
    getCachedCoverPalette(ambientCoverSrc)
  );

  useEffect(() => {
    if (!ambientCoverSrc) {
      setAmbientPalette(null);
      return;
    }
    const cached = getCachedCoverPalette(ambientCoverSrc);
    if (cached) {
      setAmbientPalette(cached);
      return;
    }
    let active = true;
    void extractCoverPaletteFromUrl(ambientCoverSrc).then((extracted) => {
      if (active) {
        setAmbientPalette(extracted);
      }
    });
    return () => {
      active = false;
    };
  }, [ambientCoverSrc]);

  if (!book || !currentTrack) return null;

  const togglePanel = (panel: 'speed' | 'boost' | 'sleep') => {
    setActivePanel((prev) => (prev === panel ? null : panel));
  };

  const { isCompact, coverMaxWidthPx } = computeMobilePlayerLayout(viewportH);
  const overallRemainingSec = Math.max(0, scrubber.overallDuration - scrubber.overallTime);
  const soundActive = player.volumeBoostDb > 0 || isEqActive(player.eqPreset, player.eqBands);

  return (
    <>
      <div
        ref={scrimRef}
        aria-hidden="true"
        className="fixed inset-0 z-[44] bg-black/65 md:hidden"
        style={{
          willChange: 'opacity',
          touchAction: 'none',
        }}
      />

      <div
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-label="Now playing"
        className="fixed inset-0 z-[45] flex flex-col overflow-hidden overscroll-contain bg-stone-950 theme-sheet-shadow md:hidden"
        style={{
          paddingTop: 'var(--safe-inset-top)',
          paddingBottom: 'var(--safe-inset-bottom)',
          willChange: 'transform, opacity',
          contain: 'layout paint',
        }}
      >
        <WebAmbientPlayerBackdrop palette={ambientPalette} isPlaying={open && player.isPlaying} />

        {/* Drag handle & Header */}
        <div ref={headerRef} className="relative z-30 shrink-0 touch-none select-none">
          <div className={`flex justify-center ${isCompact ? 'pt-1.5' : 'pt-2'}`}>
            <span aria-hidden="true" className="h-1 w-10 rounded-full bg-stone-500/45" />
          </div>

          <div className={`flex items-center justify-between px-4 ${isCompact ? 'pt-1' : 'pt-2'}`}>
            <button
              type="button"
              onClick={onMinimize}
              aria-label="Minimize player"
              className="rounded-xl p-2 text-stone-300 transition-colors hover:bg-stone-800/70 hover:text-stone-100"
            >
              <ChevronDown className="h-5 w-5" />
            </button>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  setShowHeaderMenu(false);
                  setActivePanel(null);
                  setControlsLocked(true);
                }}
                aria-label="Lock controls"
                title="Lock controls"
                className="rounded-xl p-2 text-stone-300 transition-colors hover:bg-stone-800/70 hover:text-stone-100"
              >
                <Lock className="h-5 w-5" />
              </button>

              <div className="relative">
                <button
                  type="button"
                  onClick={() => setShowHeaderMenu((prev) => !prev)}
                  aria-label="Player menu"
                  aria-expanded={showHeaderMenu}
                  aria-haspopup="menu"
                  className="relative rounded-xl p-2 text-stone-300 transition-colors hover:bg-stone-800/70 hover:text-stone-100"
                >
                  <MoreHorizontal className="h-5 w-5" />
                </button>

                {showHeaderMenu && (
                  <>
                    <div
                      aria-hidden="true"
                      onClick={() => setShowHeaderMenu(false)}
                      className="fixed inset-0 z-30"
                    />
                    <div
                      role="menu"
                      className="absolute right-0 top-full z-40 mt-1.5 w-52 overflow-hidden rounded-xl border border-stone-800 bg-stone-900/95 py-1 shadow-2xl backdrop-blur-md"
                    >
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setShowHeaderMenu(false);
                          onOpenModal('settings');
                        }}
                        className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-sm text-stone-100 transition hover:bg-stone-800"
                      >
                        <Settings className="h-4 w-4 text-stone-400" />
                        Player settings
                      </button>
                      <div className="my-1 border-t border-stone-800" />
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setShowHeaderMenu(false);
                          handleAnimatedClose();
                        }}
                        className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-sm text-rose-400 transition hover:bg-stone-800"
                      >
                        <X className="h-4 w-4" />
                        Close player
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className={`min-w-0 px-4 pt-0.5 text-center ${isCompact ? 'pb-1.5' : 'pb-2'}`}>
            <PlayerDownloadChip
              variant="mobile"
              bookId={book.id}
              bookTitle={book.title}
              missingAt={book.missingAt}
              trackCount={book.tracks.length}
              canDownload={canDownload}
              playbackSource={player.playbackSource}
              sheetOpen={open}
            />
            {scrubber.mode === 'chapter' ? (
              <p className="font-mono text-[11px] tabular-nums text-stone-400">
                Book {formatClock(scrubber.overallTime)} / {formatClock(scrubber.overallDuration)} ·{' '}
                {formatClock(overallRemainingSec)} left
              </p>
            ) : scrubber.overallDuration > 0 ? (
              <p className="font-mono text-[11px] tabular-nums text-stone-400">
                {formatClock(overallRemainingSec)} left
              </p>
            ) : null}
          </div>
        </div>

        {/* Scrollable main content */}
        <div
          ref={scrollContainerRef}
          className="no-scrollbar relative z-10 -mt-10 flex min-h-0 flex-1 flex-col justify-between overflow-y-auto overscroll-y-contain pt-10"
        >
          {/* Artwork & Metadata */}
          <div
            className={`flex w-full min-w-0 flex-1 touch-none select-none flex-col items-center justify-center px-5 ${
              isCompact ? 'gap-2.5 py-1' : 'gap-4 py-2'
            }`}
          >
            <div
              className="relative flex w-[86%] shrink-0 items-center justify-center"
              style={{ maxWidth: `${coverMaxWidthPx}px` }}
            >
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -inset-6 rounded-full blur-2xl transition-[background,opacity] duration-700 motion-reduce:transition-none"
                style={{
                  opacity: ambientPalette ? 'var(--ambient-orb-opacity, 1)' : 0,
                  background: ambientPalette
                    ? `radial-gradient(circle, ${toRgbaCss(ambientPalette.glow, 0.36)} 0%, ${toRgbaCss(ambientPalette.glow, 0.14)} 52%, transparent 72%)`
                    : 'transparent',
                }}
              />
              <div
                ref={fullCoverRef}
                className="relative z-10 aspect-square w-full overflow-hidden rounded-[18px] bg-stone-900 theme-cover-shadow after:pointer-events-none after:absolute after:inset-0 after:rounded-[18px] after:border after:border-stone-700/50"
              >
                {player.isPreviewOnly ? (
                  <div className="block h-full w-full">
                    <BookCover
                      title={book.title}
                      author={book.author}
                      coverUrl={book.coverUrl}
                      coverVersion={player.coverVersion}
                      priority
                      decoding="sync"
                    />
                  </div>
                ) : (
                  <Link
                    to={`/books/${book.id}`}
                    replace
                    aria-label={`View ${book.title} details`}
                    className="block h-full w-full transition hover:opacity-95"
                  >
                    <BookCover
                      title={book.title}
                      author={book.author}
                      coverUrl={book.coverUrl}
                      coverVersion={player.coverVersion}
                      priority
                      decoding="sync"
                    />
                  </Link>
                )}
              </div>
            </div>

            <div ref={metaRef} className="w-full max-w-sm text-center">
              {player.isPreviewOnly ? (
                <div className="block max-w-full text-center">
                  <h2 className="line-clamp-2 text-xl font-bold tracking-tight text-stone-50">
                    {book.title}
                  </h2>
                  {book.author && (
                    <p className="mt-0.5 truncate text-sm text-stone-300/85">{book.author}</p>
                  )}
                </div>
              ) : (
                <Link
                  to={`/books/${book.id}`}
                  replace
                  className="block max-w-full text-center transition hover:opacity-90"
                >
                  <h2 className="line-clamp-2 text-xl font-bold tracking-tight text-stone-50">
                    {book.title}
                  </h2>
                  {book.author && (
                    <p className="mt-0.5 truncate text-sm text-stone-300/85">{book.author}</p>
                  )}
                </Link>
              )}
            </div>
          </div>

          {/* Scrubber & Transport */}
          <div ref={controlsRef} className="shrink-0">
            <MobileSheetTransport
              scrubber={scrubber}
              nextChapterTarget={nextChapterTarget}
              hasChapters={hasChapters}
              chapterHeading={chapterHeading}
              prevLabel={prevLabel}
              nextLabel={nextLabel}
              centerLabel={centerLabel}
              isCompact={isCompact}
              hasActivePanel={activePanel !== null}
              onOpenChapters={() => onOpenModal('chapters')}
            />

            {/* Inline Speed / Sound / Sleep drawer */}
            {activePanel === 'speed' && (
              <div className="mx-4 mb-2 rounded-2xl border border-stone-800 bg-stone-900 p-3">
                <SpeedControlPanel
                  variant="mobile"
                  playbackRate={player.playbackRate}
                  defaultPlaybackRate={player.defaultPlaybackRate}
                  hasBookRateOverride={player.hasBookRateOverride}
                  onChangeRate={player.setPlaybackRate}
                  onApplyAsDefault={player.applyCurrentRateAsDefault}
                  onResetToDefault={player.resetBookRateToDefault}
                />
              </div>
            )}

            {activePanel === 'boost' && (
              <div className="mx-4 mb-2 space-y-3 rounded-2xl border border-stone-800 bg-stone-900 p-3">
                <AudioBoostEqPanel
                  variant="mobile"
                  hasLoudnessAnalysis={Boolean(player.book?.loudness)}
                  autoNormalizeEnabled={player.autoNormalizeEnabled}
                  autoNormalizeGainDb={player.autoNormalizeGainDb}
                  drcEnabled={player.drcEnabled}
                  hasBookAutoNormalizeOverride={player.hasBookAutoNormalizeOverride}
                  hasBookDrcOverride={player.hasBookDrcOverride}
                  volumeBoostDb={player.volumeBoostDb}
                  defaultVolumeBoostDb={player.defaultVolumeBoostDb}
                  hasBookBoostOverride={player.hasBookBoostOverride}
                  eqPreset={player.eqPreset}
                  eqBands={player.eqBands}
                  hasBookEqOverride={player.hasBookEqOverride}
                  onSetAutoNormalizeEnabled={player.setAutoNormalizeEnabled}
                  onSetDrcEnabled={player.setDrcEnabled}
                  onResetBookAutoNormalizeToDefault={player.resetBookAutoNormalizeToDefault}
                  onResetBookDrcToDefault={player.resetBookDrcToDefault}
                  onSetVolumeBoostDb={player.setVolumeBoostDb}
                  onApplyCurrentBoostAsDefault={player.applyCurrentBoostAsDefault}
                  onResetBookBoostToDefault={player.resetBookBoostToDefault}
                  onSelectEqPreset={player.setEqPreset}
                  onChangeEqBand={player.setEqBand}
                  onResetEq={player.resetEq}
                  onApplyCurrentEqAsDefault={player.applyCurrentEqAsDefault}
                  onResetBookEqToDefault={player.resetBookEqToDefault}
                />
              </div>
            )}

            {activePanel === 'sleep' && (
              <div className="mx-4 mb-2 rounded-2xl border border-stone-800 bg-stone-900 p-2">
                <SleepTimerPanel
                  variant="mobile"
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
                  onClose={() => setActivePanel(null)}
                />
              </div>
            )}

            {/* Bottom Utility Row (5 primary actions) */}
            <div className={`px-3 ${isCompact ? 'pb-2 pt-1' : 'pb-3 pt-2'}`}>
              <div className="flex items-center gap-1 rounded-2xl border border-stone-800/90 bg-stone-900/80 px-2 py-2">
                <button
                  type="button"
                  onClick={() => togglePanel('speed')}
                  aria-label="Playback speed"
                  className={`flex flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1.5 transition ${
                    activePanel === 'speed' || player.playbackRate !== 1
                      ? 'bg-amber-500/15 text-amber-300'
                      : 'text-stone-200 hover:bg-stone-800/60'
                  }`}
                >
                  <span className="flex h-5 items-center justify-center font-mono text-xs font-semibold tabular-nums">
                    {formatRate(player.playbackRate)}
                  </span>
                  <span
                    className={`text-[10px] leading-tight ${
                      activePanel === 'speed' || player.playbackRate !== 1
                        ? 'text-amber-300/90'
                        : 'text-stone-400'
                    }`}
                  >
                    Speed
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => togglePanel('boost')}
                  aria-label="Sound"
                  title="Sound"
                  className={`flex flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1.5 transition ${
                    activePanel === 'boost' || soundActive
                      ? 'bg-amber-500/15 text-amber-300'
                      : 'text-stone-200 hover:bg-stone-800/60'
                  }`}
                >
                  <span className="flex h-5 items-center justify-center">
                    <Volume2 className="h-[18px] w-[18px]" />
                  </span>
                  <span
                    className={`text-[10px] leading-tight ${
                      activePanel === 'boost' || soundActive
                        ? 'text-amber-300/90'
                        : 'text-stone-400'
                    }`}
                  >
                    Sound
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => togglePanel('sleep')}
                  aria-label="Sleep timer"
                  className={`flex flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1.5 transition ${
                    activePanel === 'sleep' || player.sleepTimer.kind !== 'off'
                      ? 'bg-amber-500/15 text-amber-300'
                      : 'text-stone-200 hover:bg-stone-800/60'
                  }`}
                >
                  <span className="flex h-5 items-center justify-center">
                    {player.sleepTimer.kind === 'minutes' && sleepRemainingSec !== null ? (
                      <span className="font-mono text-xs font-semibold tabular-nums">
                        {formatClock(sleepRemainingSec)}
                      </span>
                    ) : player.sleepTimer.kind === 'end_of_chapter' ? (
                      <span className="font-mono text-[11px] font-semibold">End</span>
                    ) : (
                      <Moon className="h-[18px] w-[18px]" />
                    )}
                  </span>
                  <span
                    className={`text-[10px] leading-tight ${
                      activePanel === 'sleep' || player.sleepTimer.kind !== 'off'
                        ? 'text-amber-300/90'
                        : 'text-stone-400'
                    }`}
                  >
                    Sleep
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => onOpenModal('bookmarks')}
                  aria-label="Open bookmarks"
                  className={`flex flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1.5 transition ${
                    activeModal === 'bookmarks'
                      ? 'bg-amber-500/15 text-amber-300'
                      : 'text-stone-200 hover:bg-stone-800/60'
                  }`}
                >
                  <span className="flex h-5 items-center justify-center">
                    {player.bookmarks.length > 0 ? (
                      <span className="font-mono text-xs font-semibold tabular-nums">
                        {player.bookmarks.length}
                      </span>
                    ) : (
                      <BookmarkIcon className="h-[18px] w-[18px]" />
                    )}
                  </span>
                  <span
                    className={`text-[10px] leading-tight ${
                      activeModal === 'bookmarks' ? 'text-amber-300/90' : 'text-stone-400'
                    }`}
                  >
                    Bookmarks
                  </span>
                </button>

                <button
                  type="button"
                  disabled={!hasChaptersOrTracks}
                  onClick={() => onOpenModal('chapters')}
                  aria-label={`Open ${chapterHeading.toLowerCase()}`}
                  className={`flex flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1.5 transition disabled:opacity-40 ${
                    activeModal === 'chapters'
                      ? 'bg-amber-500/15 text-amber-300'
                      : 'text-stone-200 hover:bg-stone-800/60'
                  }`}
                >
                  <span className="flex h-5 items-center justify-center">
                    <List className="h-[18px] w-[18px]" />
                  </span>
                  <span
                    className={`text-[10px] leading-tight ${
                      activeModal === 'chapters' ? 'text-amber-300/90' : 'text-stone-400'
                    }`}
                  >
                    {chapterHeading}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Shared-element flying cover layer during expand/shrink morph */}
      <div
        ref={flyingCoverRef}
        aria-hidden="true"
        className="pointer-events-none fixed left-0 top-0 z-[47] rounded-[18px] theme-cover-shadow after:pointer-events-none after:absolute after:inset-0 after:rounded-[18px] after:border after:border-stone-700/50 md:hidden"
        style={{
          width: `${coverMaxWidthPx}px`,
          height: `${coverMaxWidthPx}px`,
          transformOrigin: '0 0',
          willChange: 'transform, opacity',
        }}
      >
        <BookCover
          title={book.title}
          author={book.author}
          coverUrl={book.coverUrl}
          coverVersion={player.coverVersion}
          priority
          decoding="sync"
          className="rounded-[18px]"
          decorative
        />
      </div>

      {open && controlsLocked && (
        <div
          className="fixed inset-0 z-50 flex flex-col items-center justify-end bg-black/55 pb-12 backdrop-blur-[2px] select-none touch-none"
          onPointerDown={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          role="dialog"
          aria-modal="true"
          aria-label="Player controls locked"
        >
          <div className="mb-3 flex items-center gap-2 rounded-full border border-stone-700/80 bg-stone-950/90 px-3.5 py-1.5 text-xs font-medium text-stone-300 shadow-lg">
            <Lock className="h-3.5 w-3.5 text-amber-400" />
            <span>Controls locked</span>
          </div>
          <button
            type="button"
            onPointerDown={(e) => {
              e.stopPropagation();
              startUnlockHold();
            }}
            onPointerUp={(e) => {
              e.stopPropagation();
              cancelUnlockHold();
            }}
            onPointerLeave={cancelUnlockHold}
            onPointerCancel={cancelUnlockHold}
            onContextMenu={(e) => e.preventDefault()}
            className="relative overflow-hidden rounded-full border border-amber-500/50 bg-stone-900/95 px-6 py-3 text-sm font-semibold text-amber-300 shadow-2xl transition active:scale-95"
          >
            <span
              aria-hidden="true"
              className={`absolute inset-y-0 left-0 bg-amber-500/25 transition-all ease-linear ${
                unlockHolding ? 'w-full duration-600' : 'w-0 duration-100'
              }`}
            />
            <span className="relative z-10 flex items-center gap-2">
              <Lock className="h-4 w-4" />
              {unlockHolding ? 'Unlocking…' : 'Hold to unlock'}
            </span>
          </button>
        </div>
      )}
    </>
  );
}

export const MobileNowPlayingSheet = memo(
  MobileNowPlayingSheetImpl,
  (prev, next) =>
    prev.open === next.open &&
    prev.activeModal === next.activeModal &&
    (next.dragLockRef.current || (!prev.open && !next.open))
);
