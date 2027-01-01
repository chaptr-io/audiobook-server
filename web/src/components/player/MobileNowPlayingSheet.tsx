import { Menu } from '@base-ui/react/menu';
import {
  AlertCircle,
  Bookmark as BookmarkIcon,
  ChevronDown,
  Download,
  History,
  Info,
  Loader2,
  Lock,
  Moon,
  MoreHorizontal,
  Settings,
  Trash2,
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
import { type SleepTimerMode, usePlayerState, usePlayerTime } from '../../context/PlayerContext';
import { isEqActive } from '../../lib/audio-eq';
import { ScrollableMenuArea } from '../ui/ScrollableMenuArea';
import {
  type CoverAmbientPalette,
  extractCoverPaletteFromUrl,
  getCachedCoverPalette,
  toRgbaCss,
} from '../../lib/cover-palette';
import { buildCoverUrl } from '../../lib/cover-url';
import { getFloatingViewportPadding } from '../../lib/floating-viewport';
import { formatClock } from '../../lib/format';
import { canUserDownload } from '../../lib/permissions';
import { setPlayerSheetStatusBarPalette } from '../../lib/status-bar-color';
import { useModalBackHandler } from '../../lib/useModalBackHandler';
import { BookCover } from '../library/BookCover';
import { Modal } from '../ui/Modal';
import { AudioBoostEqPanel } from './controls/AudioBoostEqPanel';
import { MobilePlayerDownloadDialog, useMobilePlayerDownload } from './controls/PlayerDownloadChip';
import { SleepTimerPanel } from './controls/SleepTimerPanel';
import { SpeedControlPanel } from './controls/SpeedControlPanel';
import { MobileSheetTransport } from './MobileSheetTransport';
import { computeMobilePlayerLayout, formatRate } from './player-bar-utils';
import { readViewportHeight, useSheetMorphGesture } from './useSheetMorphGesture';
import { WebAmbientPlayerBackdrop } from './WebAmbientPlayerBackdrop';

export type ActivePlayerModal =
  | 'chapters'
  | 'bookmarks'
  | 'history'
  | 'settings'
  | 'file-info'
  | null;

function MobileSheetSleepCountdown() {
  const { sleepRemainingSec } = usePlayerTime();
  if (sleepRemainingSec === null) {
    return <Moon className="h-[18px] w-[18px]" />;
  }
  return (
    <span className="font-mono text-xs font-semibold tabular-nums">
      {formatClock(sleepRemainingSec)}
    </span>
  );
}

function MobileSheetSleepIcon({ kind, active }: { kind: SleepTimerMode['kind']; active: boolean }) {
  if (kind === 'minutes') {
    return active ? <MobileSheetSleepCountdown /> : <Moon className="h-[18px] w-[18px]" />;
  }
  if (kind === 'end_of_chapter') {
    return <span className="font-mono text-[11px] font-semibold">End</span>;
  }
  return <Moon className="h-[18px] w-[18px]" />;
}

interface MobileNowPlayingSheetProps {
  open: boolean;
  hasChapters: boolean;
  hasChaptersOrTracks: boolean;
  chapterHeading: string;
  prevLabel: string;
  nextLabel: string;
  dragLockRef: MutableRefObject<boolean>;
  skippedRenderWhileLockedRef?: MutableRefObject<boolean>;
  onAnimLockReleased?: () => void;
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

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [role="slider"]:not([aria-disabled="true"])';

function getFocusableElements(container: HTMLElement | null): HTMLElement[] {
  if (!container) return [];
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => !el.closest('[inert]') && el.getAttribute('aria-hidden') !== 'true'
  );
}

function MobileNowPlayingSheetImpl({
  open,
  hasChapters,
  hasChaptersOrTracks,
  chapterHeading,
  prevLabel,
  nextLabel,
  dragLockRef,
  onAnimLockReleased,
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
  const lockOverlayRef = useRef<HTMLDivElement | null>(null);
  const unlockButtonRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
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
      setActivePanel(null);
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
    sheetClipRef,
    sheetRef,
    sheetBgRef,
    backdropRef,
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
    onAnimLockReleased,
  });

  const book = player.book;
  const currentTrack = player.currentTrack;
  const mobileDownload = useMobilePlayerDownload({
    bookId: book?.id ?? '',
    bookTitle: book?.title ?? '',
    missingAt: book?.missingAt,
    trackCount: book?.tracks.length ?? 0,
    canDownload: canDownload && !player.isPreviewOnly,
    playbackSource: player.playbackSource,
    sheetOpen: open,
  });

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    sheetRef.current?.focus({ preventScroll: true });
    return () => {
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && prev.isConnected && !prev.closest('[inert]')) {
        prev.focus({ preventScroll: true });
      }
    };
  }, [open, sheetRef]);

  useEffect(() => {
    const sheetEl = sheetRef.current;
    if (!open || !sheetEl) return;
    if (controlsLocked) {
      sheetEl.setAttribute('aria-hidden', 'true');
      if ('inert' in sheetEl) sheetEl.inert = true;
      unlockButtonRef.current?.focus({ preventScroll: true });
    } else {
      sheetEl.removeAttribute('aria-hidden');
      if ('inert' in sheetEl) sheetEl.inert = false;
    }
  }, [open, controlsLocked, sheetRef]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Tab') {
        if (
          !controlsLocked &&
          (activeModal !== null ||
            activePanel !== null ||
            showHeaderMenu ||
            mobileDownload.downloadDialog !== null)
        ) {
          return;
        }
        const container = controlsLocked ? lockOverlayRef.current : sheetRef.current;
        if (!container) return;
        const focusables = getFocusableElements(container);
        if (focusables.length === 0) {
          e.preventDefault();
          container.focus({ preventScroll: true });
          return;
        }
        const first = focusables[0]!;
        const last = focusables[focusables.length - 1]!;
        const activeEl = document.activeElement as HTMLElement | null;
        if (!activeEl || !container.contains(activeEl)) {
          e.preventDefault();
          (e.shiftKey ? last : first).focus();
        } else if (e.shiftKey && activeEl === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && activeEl === last) {
          e.preventDefault();
          first.focus();
        }
        return;
      }
      if (e.key !== 'Escape') return;
      if (
        controlsLocked ||
        mobileDownload.downloadDialog !== null ||
        showHeaderMenu ||
        activePanel !== null
      ) {
        return;
      }
      if (activeModal === null) {
        onMinimizeRef.current();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [
    activeModal,
    activePanel,
    controlsLocked,
    mobileDownload.downloadDialog,
    open,
    sheetRef,
    showHeaderMenu,
  ]);
  const ambientCoverSrc = book
    ? buildCoverUrl(book.coverUrl, {
        version: player.coverVersion,
        size: 'thumb',
      })
    : null;
  const [asyncAmbientPalette, setAsyncAmbientPalette] = useState<{
    src: string;
    palette: CoverAmbientPalette;
  } | null>(null);
  const syncAmbientPalette = ambientCoverSrc
    ? (book?.coverPalette ?? getCachedCoverPalette(ambientCoverSrc))
    : null;
  const ambientPalette =
    syncAmbientPalette ??
    (ambientCoverSrc && asyncAmbientPalette?.src === ambientCoverSrc
      ? asyncAmbientPalette.palette
      : null);

  useEffect(() => {
    if (!ambientCoverSrc || syncAmbientPalette) {
      return;
    }
    let active = true;
    void extractCoverPaletteFromUrl(ambientCoverSrc).then((extracted) => {
      if (active) {
        setAsyncAmbientPalette({ src: ambientCoverSrc, palette: extracted });
      }
    });
    return () => {
      active = false;
    };
  }, [ambientCoverSrc, syncAmbientPalette]);

  useEffect(() => {
    if (open && ambientPalette) {
      setPlayerSheetStatusBarPalette(ambientPalette);
    } else {
      setPlayerSheetStatusBarPalette(null);
    }
    return () => {
      setPlayerSheetStatusBarPalette(null);
    };
  }, [open, ambientPalette]);

  if (!book || !currentTrack) return null;

  const togglePanel = (panel: 'speed' | 'boost' | 'sleep') => {
    setActivePanel((prev) => (prev === panel ? null : panel));
  };

  const { isCompact, coverMaxWidthPx } = computeMobilePlayerLayout(viewportH);
  const soundActive =
    player.volumeBoostDb > 0 ||
    (player.autoNormalizeEnabled && player.autoNormalizeGainDb !== 0) ||
    player.drcEnabled ||
    isEqActive(player.eqPreset, player.eqBands);

  return (
    <>
      <div
        ref={scrimRef}
        aria-hidden="true"
        className="fixed inset-0 z-[44] bg-black/65 md:hidden"
        style={{
          touchAction: 'none',
        }}
      />

      <div
        ref={sheetClipRef}
        className="pointer-events-none fixed inset-0 z-[45] overflow-hidden md:hidden"
      >
        <div
          ref={sheetRef}
          role="dialog"
          aria-modal="true"
          aria-label="Now playing"
          tabIndex={-1}
          className="absolute inset-0 flex flex-col overflow-hidden overscroll-contain bg-transparent outline-none theme-sheet-shadow"
          style={{
            paddingTop: 'var(--safe-inset-top)',
            paddingBottom:
              'max(var(--native-bottom-chrome-height, 0px), var(--safe-inset-bottom, 0px))',
            contain: 'layout paint',
          }}
        >
          <div
            ref={sheetBgRef}
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-stone-950"
          />
          <div
            ref={backdropRef}
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
          >
            <WebAmbientPlayerBackdrop
              palette={ambientPalette}
              isPlaying={open && player.isPlaying}
            />
          </div>

          {/* Drag handle & Header */}
          <div ref={headerRef} className="relative z-30 shrink-0 touch-none select-none">
            <div className={`flex justify-center ${isCompact ? 'pt-1.5' : 'pt-2'}`}>
              <span aria-hidden="true" className="h-1 w-10 rounded-full bg-stone-500/45" />
            </div>

            <div
              className={`relative flex items-center justify-between px-4 ${
                isCompact ? 'pb-1 pt-1' : 'pb-1.5 pt-2'
              }`}
            >
              <button
                type="button"
                onClick={onMinimize}
                aria-label="Minimize player"
                className="relative z-10 rounded-xl p-2 text-stone-300 transition-colors hover:bg-stone-800/70 hover:text-stone-100"
              >
                <ChevronDown className="h-5 w-5" />
              </button>

              {(mobileDownload.isDownloading ||
                mobileDownload.isFailed ||
                !mobileDownload.isOnline) && (
                <div className="pointer-events-none absolute inset-x-0 flex justify-center">
                  {mobileDownload.isDownloading ? (
                    <button
                      type="button"
                      onClick={() => mobileDownload.setDownloadDialog('cancel')}
                      aria-label="Cancel offline download"
                      className="pointer-events-auto inline-flex items-center gap-1.5 rounded-full border border-amber-500/45 bg-amber-500/15 px-2.5 py-1 text-[11px] font-semibold text-amber-300 transition hover:bg-amber-500/25"
                    >
                      <Loader2 className="h-3 w-3 animate-spin" />
                      <span className="tabular-nums">{mobileDownload.savingLabel}</span>
                    </button>
                  ) : mobileDownload.isFailed ? (
                    <button
                      type="button"
                      onClick={() => mobileDownload.setDownloadDialog('failed')}
                      aria-label="Download failed — view options"
                      className="pointer-events-auto inline-flex items-center gap-1.5 rounded-full border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-[11px] font-semibold text-rose-300 transition hover:bg-rose-500/25"
                    >
                      <AlertCircle className="h-3 w-3" />
                      <span>{mobileDownload.canStartDownload ? 'Failed · Retry' : 'Failed'}</span>
                    </button>
                  ) : (
                    <span className="text-[11px] font-medium tracking-wide text-stone-400">
                      Offline
                    </span>
                  )}
                </div>
              )}

              <div className="relative z-10 flex items-center gap-1">
                {mobileDownload.showDownloadButton && (
                  <button
                    type="button"
                    onClick={mobileDownload.startDownload}
                    aria-label="Download for offline"
                    title="Download for offline"
                    className="rounded-xl p-2 text-stone-300 transition-colors hover:bg-stone-800/70 hover:text-stone-100"
                  >
                    <Download className="h-5 w-5" />
                  </button>
                )}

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
                  <Menu.Root open={showHeaderMenu} onOpenChange={setShowHeaderMenu} modal={false}>
                    <Menu.Trigger
                      aria-label="Player menu"
                      className="relative cursor-pointer rounded-xl p-2 text-stone-300 transition-colors hover:bg-stone-800/70 hover:text-stone-100"
                    >
                      <MoreHorizontal className="h-5 w-5" />
                    </Menu.Trigger>

                    {showHeaderMenu && (
                      <Menu.Portal>
                        <Menu.Positioner
                          side="bottom"
                          align="end"
                          sideOffset={6}
                          collisionPadding={getFloatingViewportPadding(8)}
                          className="z-[64]"
                        >
                          <Menu.Popup className="animate-popover-in flex max-h-[var(--available-height)] w-52 flex-col overflow-hidden rounded-xl border border-stone-800 bg-stone-900/95 theme-popover-shadow backdrop-blur-md outline-none">
                            <ScrollableMenuArea className="py-1">
                              <Menu.List aria-label="Player menu" className="outline-none">
                                <Menu.Item
                                  onClick={() => {
                                    setShowHeaderMenu(false);
                                    onOpenModal('settings');
                                  }}
                                  className="flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-2.5 text-left text-sm text-stone-100 outline-none transition data-[highlighted]:bg-stone-800"
                                >
                                  <Settings className="h-4 w-4 text-stone-400" />
                                  Player settings
                                </Menu.Item>
                                <Menu.Item
                                  onClick={() => {
                                    setShowHeaderMenu(false);
                                    onOpenModal('file-info');
                                  }}
                                  className="flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-2.5 text-left text-sm text-stone-100 outline-none transition data-[highlighted]:bg-stone-800"
                                >
                                  <Info className="h-4 w-4 text-stone-400" />
                                  File info
                                </Menu.Item>
                                {mobileDownload.isDownloading && (
                                  <Menu.Item
                                    onClick={() => {
                                      setShowHeaderMenu(false);
                                      mobileDownload.setDownloadDialog('cancel');
                                    }}
                                    className="flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-2.5 text-left text-sm text-stone-100 outline-none transition data-[highlighted]:bg-stone-800"
                                  >
                                    <X className="h-4 w-4 text-stone-400" />
                                    Cancel download
                                  </Menu.Item>
                                )}
                                {mobileDownload.isFailed && (
                                  <Menu.Item
                                    onClick={() => {
                                      setShowHeaderMenu(false);
                                      mobileDownload.dismissFailedDownload();
                                    }}
                                    className="flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-2.5 text-left text-sm text-stone-100 outline-none transition data-[highlighted]:bg-stone-800"
                                  >
                                    <X className="h-4 w-4 text-stone-400" />
                                    Dismiss failed download
                                  </Menu.Item>
                                )}
                                {!mobileDownload.isDownloading &&
                                  mobileDownload.canRemoveDownload && (
                                    <Menu.Item
                                      onClick={() => {
                                        setShowHeaderMenu(false);
                                        mobileDownload.setDownloadDialog('remove');
                                      }}
                                      className="flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-2.5 text-left text-sm text-stone-100 outline-none transition data-[highlighted]:bg-stone-800"
                                    >
                                      <Trash2 className="h-4 w-4 text-stone-400" />
                                      Remove download
                                    </Menu.Item>
                                  )}
                                <Menu.Separator className="my-1 border-t border-stone-800" />
                                <Menu.Item
                                  onClick={() => {
                                    setShowHeaderMenu(false);
                                    handleAnimatedClose();
                                  }}
                                  className="flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-2.5 text-left text-sm text-rose-400 outline-none transition data-[highlighted]:bg-stone-800"
                                >
                                  <X className="h-4 w-4" />
                                  Close player
                                </Menu.Item>
                              </Menu.List>
                            </ScrollableMenuArea>
                          </Menu.Popup>
                        </Menu.Positioner>
                      </Menu.Portal>
                    )}
                  </Menu.Root>
                </div>
              </div>
            </div>
          </div>

          {/* Scrollable main content */}
          <div
            ref={scrollContainerRef}
            className="no-scrollbar relative z-10 flex min-h-0 flex-1 flex-col justify-between overflow-y-auto overscroll-y-contain"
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
                  className="pointer-events-none absolute -inset-10 rounded-full transition-[background,opacity] duration-700 motion-reduce:transition-none"
                  style={{
                    opacity: ambientPalette ? 'var(--ambient-orb-opacity, 1)' : 0,
                    background: ambientPalette
                      ? `radial-gradient(circle, ${toRgbaCss(ambientPalette.glow, 0.32)} 0%, ${toRgbaCss(ambientPalette.glow, 0.12)} 42%, transparent 70%)`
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
                        priority={open}
                        decoding={open ? 'sync' : 'async'}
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
                        priority={open}
                        decoding={open ? 'sync' : 'async'}
                      />
                    </Link>
                  )}
                </div>
              </div>

              <div ref={metaRef} className="w-full max-w-sm text-center">
                {player.isPreviewOnly ? (
                  <div className="block max-w-full text-center">
                    <div className="mb-1 flex justify-center">
                      <span className="inline-flex shrink-0 rounded-full border border-amber-500/30 bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-300">
                        Inbox
                      </span>
                    </div>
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
                active={open}
                hasChapters={hasChapters}
                hasChaptersOrTracks={hasChaptersOrTracks}
                chapterHeading={chapterHeading}
                prevLabel={prevLabel}
                nextLabel={nextLabel}
                isCompact={isCompact}
                onOpenChapters={() => onOpenModal('chapters')}
              />

              {/* Bottom Utility Row (5 primary actions) */}
              <div className={`px-3 ${isCompact ? 'pb-2 pt-1' : 'pb-3 pt-2'}`}>
                <div className="flex items-center gap-1 rounded-[24px] border border-stone-800/90 bg-stone-900/80 px-2 py-2">
                  <button
                    type="button"
                    onClick={() => togglePanel('speed')}
                    aria-label="Playback speed"
                    className={`m3-btn-morph flex flex-1 flex-col items-center justify-center gap-0.5 px-1 py-1.5 ${
                      activePanel === 'speed' || player.playbackRate !== 1
                        ? 'rounded-2xl bg-amber-500/15 text-amber-300'
                        : 'rounded-full text-stone-200 hover:bg-stone-800/60'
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
                    className={`m3-btn-morph flex flex-1 flex-col items-center justify-center gap-0.5 px-1 py-1.5 ${
                      activePanel === 'boost' || soundActive
                        ? 'rounded-2xl bg-amber-500/15 text-amber-300'
                        : 'rounded-full text-stone-200 hover:bg-stone-800/60'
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
                    className={`m3-btn-morph flex flex-1 flex-col items-center justify-center gap-0.5 px-1 py-1.5 ${
                      activePanel === 'sleep' || player.sleepTimer.kind !== 'off'
                        ? 'rounded-2xl theme-accent-2-pill'
                        : 'rounded-full text-stone-200 hover:bg-stone-800/60'
                    }`}
                  >
                    <span className="flex h-5 items-center justify-center">
                      <MobileSheetSleepIcon kind={player.sleepTimer.kind} active={open} />
                    </span>
                    <span
                      className={`text-[10px] leading-tight ${
                        activePanel === 'sleep' || player.sleepTimer.kind !== 'off'
                          ? 'theme-accent-2-text'
                          : 'text-stone-400'
                      }`}
                    >
                      Sleep
                    </span>
                  </button>

                  {!player.isPreviewOnly && (
                    <button
                      type="button"
                      onClick={() => onOpenModal('bookmarks')}
                      aria-label="Open bookmarks"
                      className={`m3-btn-morph flex flex-1 flex-col items-center justify-center gap-0.5 px-1 py-1.5 ${
                        activeModal === 'bookmarks'
                          ? 'rounded-2xl bg-amber-500/15 text-amber-300'
                          : 'rounded-full text-stone-200 hover:bg-stone-800/60'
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
                  )}

                  {!player.isPreviewOnly && (
                    <button
                      type="button"
                      onClick={() => onOpenModal('history')}
                      aria-label="Open playback position history"
                      className={`m3-btn-morph flex flex-1 flex-col items-center justify-center gap-0.5 px-1 py-1.5 ${
                        activeModal === 'history'
                          ? 'rounded-2xl bg-amber-500/15 text-amber-300'
                          : 'rounded-full text-stone-200 hover:bg-stone-800/60'
                      }`}
                    >
                      <span className="flex h-5 items-center justify-center">
                        <History className="h-[18px] w-[18px]" />
                      </span>
                      <span
                        className={`text-[10px] leading-tight ${
                          activeModal === 'history' ? 'text-amber-300/90' : 'text-stone-400'
                        }`}
                      >
                        History
                      </span>
                    </button>
                  )}
                </div>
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
        }}
      >
        <BookCover
          title={book.title}
          author={book.author}
          coverUrl={book.coverUrl}
          coverVersion={player.coverVersion}
          priority={open}
          decoding={open ? 'sync' : 'async'}
          className="rounded-[18px]"
          decorative
        />
      </div>

      {/* Bottom-sheet overlay for Speed / Sound / Sleep controls */}
      {open && activePanel !== null && (
        <Modal
          variant="sheet"
          onClose={() => setActivePanel(null)}
          ariaLabel={
            activePanel === 'speed'
              ? 'Playback speed'
              : activePanel === 'boost'
                ? 'Sound'
                : 'Sleep timer'
          }
          backdropClassName="bg-black/55 backdrop-blur-[2px] md:hidden"
          viewportClassName="md:hidden"
          panelClassName="rounded-t-2xl border-t border-stone-800 bg-stone-900 theme-sheet-shadow modal-sheet-safe-bottom sm:max-w-md sm:rounded-2xl sm:border"
        >
          <div className="shrink-0 border-b border-stone-800/80 px-4 pb-2.5 pt-2">
            <div className="mb-2 flex justify-center sm:hidden">
              <span aria-hidden="true" className="h-1 w-10 rounded-full bg-stone-600/70" />
            </div>
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-stone-100">
                {activePanel === 'speed'
                  ? 'Playback speed'
                  : activePanel === 'boost'
                    ? 'Sound'
                    : 'Sleep timer'}
              </h3>
              <button
                type="button"
                onClick={() => setActivePanel(null)}
                aria-label="Close panel"
                className="cursor-pointer rounded-lg p-1.5 text-stone-400 transition hover:bg-stone-800 hover:text-stone-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain px-4 pb-4 pt-3">
            {activePanel === 'speed' && (
              <SpeedControlPanel
                variant="mobile"
                playbackRate={player.playbackRate}
                defaultPlaybackRate={player.defaultPlaybackRate}
                hasBookRateOverride={player.hasBookRateOverride}
                onChangeRate={player.setPlaybackRate}
                onResetToDefault={player.resetBookRateToDefault}
              />
            )}

            {activePanel === 'boost' && (
              <div className="space-y-3">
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
                  onResetBookBoostToDefault={player.resetBookBoostToDefault}
                  onSelectEqPreset={player.setEqPreset}
                  onChangeEqBand={player.setEqBand}
                  onResetBookEqToDefault={player.resetBookEqToDefault}
                />
              </div>
            )}

            {activePanel === 'sleep' && (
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
            )}
          </div>
        </Modal>
      )}

      {open && controlsLocked && (
        <div
          ref={lockOverlayRef}
          tabIndex={-1}
          className="fixed inset-0 z-50 flex flex-col items-center justify-end bg-black/55 backdrop-blur-[2px] outline-none select-none touch-none"
          style={{
            paddingBottom:
              'calc(3rem + max(var(--native-bottom-chrome-height, 0px), var(--safe-inset-bottom, 0px)))',
          }}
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
            ref={unlockButtonRef}
            type="button"
            aria-label="Hold to unlock player controls"
            aria-keyshortcuts="Enter Space"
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
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                e.stopPropagation();
                if (!e.repeat) {
                  startUnlockHold();
                }
              }
            }}
            onKeyUp={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                e.stopPropagation();
                cancelUnlockHold();
              }
            }}
            onBlur={cancelUnlockHold}
            onContextMenu={(e) => e.preventDefault()}
            className="relative overflow-hidden rounded-full border border-amber-500/50 bg-stone-900/95 px-6 py-3 text-sm font-semibold text-amber-300 theme-popover-shadow transition active:scale-95"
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

      <MobilePlayerDownloadDialog
        bookTitle={book.title}
        downloadDialog={mobileDownload.downloadDialog}
        failedError={mobileDownload.failedError}
        canRetry={mobileDownload.canStartDownload}
        onRetry={mobileDownload.startDownload}
        onDismiss={() => mobileDownload.setDownloadDialog(null)}
        onConfirm={mobileDownload.confirmDialogAction}
      />
    </>
  );
}

export const MobileNowPlayingSheet = memo(MobileNowPlayingSheetImpl, (prev, next) => {
  if (
    prev.open === next.open &&
    prev.activeModal === next.activeModal &&
    (next.dragLockRef.current || (!prev.open && !next.open))
  ) {
    if (next.dragLockRef.current && next.skippedRenderWhileLockedRef) {
      next.skippedRenderWhileLockedRef.current = true;
    }
    return true;
  }
  return false;
});
