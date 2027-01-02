import {
  ArrowLeft,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Headphones,
  List,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Settings2,
  Sparkles,
  X,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { FormattedReaderFooter } from '../../lib/ebook-page-info';

export function ReaderOverlayChrome({
  chromeVisible,
  bookTitle,
  chapterText,
  chapterPageSuffix,
  percentText,
  ebookCount,
  activeEbookFormatLabel,
  hasAlignment,
  followAudio,
  canSyncAudio,
  syncingAudio,
  showSyncBanner,
  audioTargetLabel,
  loading,
  hasError,
  readingFooter,
  readerPalette,
  chromePageSummary,
  hasAudioTracks,
  isCurrentAudioBook,
  isAudioPlaying,
  onBack,
  onOpenSwitcher,
  onToggleFollowAudio,
  onPushReadingToAudio,
  onOpenToc,
  onOpenSettings,
  onJumpToAudioPosition,
  onDismissSyncBanner,
  onCycleFooterMode,
  onPrevPage,
  onNextPage,
  onRewindAudio,
  onForwardAudio,
  onToggleAudio,
  children,
}: {
  chromeVisible: boolean;
  bookTitle: string | null;
  chapterText: string;
  chapterPageSuffix: string;
  percentText: string;
  ebookCount: number;
  activeEbookFormatLabel: string | null;
  hasAlignment: boolean;
  followAudio: boolean;
  canSyncAudio: boolean;
  syncingAudio: boolean;
  showSyncBanner: boolean;
  audioTargetLabel: string | null;
  loading: boolean;
  hasError: boolean;
  readingFooter: FormattedReaderFooter | null;
  readerPalette: { bg: string; fg: string };
  chromePageSummary: string;
  hasAudioTracks: boolean;
  isCurrentAudioBook: boolean;
  isAudioPlaying: boolean;
  onBack: () => void;
  onOpenSwitcher: () => void;
  onToggleFollowAudio: () => void;
  onPushReadingToAudio: () => void;
  onOpenToc: () => void;
  onOpenSettings: () => void;
  onJumpToAudioPosition: () => void;
  onDismissSyncBanner: () => void;
  onCycleFooterMode: () => void;
  onPrevPage: () => void;
  onNextPage: () => void;
  onRewindAudio: () => void;
  onForwardAudio: () => void;
  onToggleAudio: () => void;
  children: ReactNode;
}) {
  const { t } = useTranslation(['book', 'common']);
  const bannerParts = t('book:reader.audioPositionBanner', {
    target: '__TARGET__',
  }).split('__TARGET__');
  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Top Reader Chrome (overlay) */}
      <header
        aria-hidden={!chromeVisible}
        className={`theme-toolbar-shadow absolute inset-x-0 top-0 z-20 flex items-center justify-between gap-2 border-b border-stone-800/80 bg-stone-950/95 px-3 py-2.5 backdrop-blur-md transition-all duration-150 ${
          chromeVisible
            ? 'visible translate-y-0 opacity-100'
            : 'pointer-events-none invisible -translate-y-2 opacity-0'
        }`}
      >
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={onBack}
            aria-label={t('book:reader.backToBook')}
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-stone-300 hover:bg-stone-800 hover:text-stone-100"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-stone-100">
              {bookTitle ?? t('common:states.loading')}
            </p>
            <p className="truncate text-xs text-stone-400">
              {chapterText}
              {chapterPageSuffix} · {percentText}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {ebookCount > 1 && activeEbookFormatLabel && (
            <button
              type="button"
              onClick={onOpenSwitcher}
              aria-label={t('book:reader.switchEbookAria')}
              title={t('book:reader.switchEbookCountTitle', { count: ebookCount })}
              className="inline-flex h-9 items-center gap-1.5 rounded-full border border-stone-800 bg-stone-900 px-3 text-xs font-semibold text-stone-200 hover:border-amber-500/40 hover:text-amber-300"
            >
              <BookOpen className="h-3.5 w-3.5 shrink-0 text-amber-400" />
              <span>{activeEbookFormatLabel}</span>
              <span className="rounded-full bg-stone-800 px-1.5 py-0.5 text-[10px] text-stone-300">
                {ebookCount}
              </span>
            </button>
          )}
          {hasAlignment && (
            <button
              type="button"
              onClick={onToggleFollowAudio}
              aria-pressed={followAudio}
              aria-label={
                followAudio
                  ? t('book:reader.followAudioOnAria')
                  : t('book:reader.followAudioOffAria')
              }
              title={
                followAudio
                  ? t('book:reader.followAudioOnTitle')
                  : t('book:reader.followAudioOffTitle')
              }
              className={`inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition ${
                followAudio
                  ? 'border-amber-500/45 bg-amber-500/15 text-amber-300'
                  : 'border-stone-800 bg-stone-900 text-stone-400 hover:text-stone-200'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">
                {followAudio ? t('book:reader.following') : t('book:reader.follow')}
              </span>
            </button>
          )}
          {canSyncAudio && (
            <button
              type="button"
              disabled={syncingAudio}
              onClick={onPushReadingToAudio}
              title={t('book:reader.syncAudioTitle')}
              className="inline-flex h-9 items-center gap-1.5 rounded-full border border-stone-800 bg-stone-900 px-3 text-xs font-medium text-stone-200 hover:border-amber-500/40 hover:text-amber-300 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncingAudio ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">{t('book:reader.syncAudio')}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onOpenToc}
            aria-label={t('book:reader.toc')}
            title={t('book:reader.toc')}
            className="inline-flex h-9 w-9 items-center justify-center rounded-full text-stone-300 hover:bg-stone-800 hover:text-stone-100"
          >
            <List className="h-5 w-5" />
          </button>
          <button
            type="button"
            onClick={onOpenSettings}
            aria-label={t('book:reader.settings')}
            title={t('book:reader.settings')}
            className="inline-flex h-9 w-9 items-center justify-center rounded-full text-stone-300 hover:bg-stone-800 hover:text-stone-100"
          >
            <Settings2 className="h-5 w-5" />
          </button>
        </div>
      </header>

      {/* Non-overlapping Coarse Audio Sync Banner */}
      {showSyncBanner && audioTargetLabel && (
        <div
          className={`theme-toolbar-shadow relative z-20 mx-auto flex w-[calc(100%-1.5rem)] max-w-xl shrink-0 items-center justify-between gap-2 rounded-2xl border border-amber-500/30 bg-stone-900/95 px-3.5 py-2 text-xs backdrop-blur-md transition-[margin] duration-150 ${
            chromeVisible ? 'mt-16 mb-1' : 'mt-2 mb-1'
          }`}
        >
          <div className="flex min-w-0 items-center gap-2 text-stone-200">
            <Headphones className="h-4 w-4 shrink-0 text-amber-400" />
            <span className="truncate">
              {bannerParts[0]}
              <strong className="text-amber-300">{audioTargetLabel}</strong>
              {bannerParts.slice(1).join('')}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={onJumpToAudioPosition}
              className="rounded-full bg-amber-500 px-3 py-1 font-semibold text-stone-950 hover:bg-amber-400"
            >
              {t('book:reader.jumpHere')}
            </button>
            <button
              type="button"
              onClick={onDismissSyncBanner}
              aria-label={t('book:reader.dismissSyncBanner')}
              className="inline-flex h-7 w-7 items-center justify-center rounded-full text-stone-400 hover:bg-stone-800 hover:text-stone-200"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {children}

      {/* Subtle Always-On Reading Footer (always reserves h-7 so viewport never resizes) */}
      {!hasError && !loading ? (
        <button
          type="button"
          onClick={onCycleFooterMode}
          tabIndex={chromeVisible ? -1 : 0}
          aria-hidden={chromeVisible}
          aria-label={
            readingFooter
              ? t('book:reader.footerProgressAria', {
                  summary: [readingFooter.left, readingFooter.right].filter(Boolean).join(', '),
                })
              : t('book:reader.footerHiddenAria')
          }
          className="flex h-7 w-full shrink-0 items-center justify-between gap-3 px-4 text-[11px] font-medium tabular-nums select-none transition-opacity"
          style={{
            backgroundColor: readerPalette.bg,
            color: readerPalette.fg,
          }}
        >
          {readingFooter ? (
            <>
              <span className="min-w-0 truncate opacity-55">{readingFooter.left}</span>
              <span className="shrink-0 opacity-60">{readingFooter.right}</span>
            </>
          ) : (
            <span className="sr-only">{t('book:reader.showPageNumbers')}</span>
          )}
        </button>
      ) : (
        <div
          aria-hidden="true"
          className="h-7 w-full shrink-0"
          style={{ backgroundColor: !hasError ? readerPalette.bg : undefined }}
        />
      )}

      {/* Bottom Reader Controls & Quick Audio Strip (overlay) */}
      {!hasError && (
        <footer
          aria-hidden={!chromeVisible}
          className={`absolute inset-x-0 bottom-0 z-20 flex items-center justify-between gap-2 border-t border-stone-800/80 bg-stone-950/95 px-3 py-2 shadow-lg backdrop-blur-md transition-all duration-150 ${
            chromeVisible
              ? 'visible translate-y-0 opacity-100'
              : 'pointer-events-none invisible translate-y-2 opacity-0'
          }`}
        >
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onPrevPage}
              aria-label={t('book:reader.previousPage')}
              className="inline-flex h-9 w-9 items-center justify-center rounded-full text-stone-300 hover:bg-stone-800 hover:text-stone-100"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
            <span className="min-w-[3.2rem] px-1 text-center text-xs font-medium tabular-nums text-stone-400">
              {chromePageSummary}
            </span>
            <button
              type="button"
              onClick={onNextPage}
              aria-label={t('book:reader.nextPage')}
              className="inline-flex h-9 w-9 items-center justify-center rounded-full text-stone-300 hover:bg-stone-800 hover:text-stone-100"
            >
              <ChevronRight className="h-5 w-5" />
            </button>
          </div>

          {/* Quick Audio Controls (only when book has audio tracks) */}
          {hasAudioTracks && (
            <div className="flex items-center gap-1">
              {isCurrentAudioBook && (
                <button
                  type="button"
                  onClick={onRewindAudio}
                  aria-label={t('book:reader.rewindAudio')}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-full text-stone-300 hover:bg-stone-800 hover:text-stone-100"
                >
                  <RotateCcw className="h-4 w-4" />
                </button>
              )}
              <button
                type="button"
                onClick={onToggleAudio}
                aria-label={
                  isAudioPlaying ? t('book:reader.pauseAudio') : t('book:reader.playAudio')
                }
                className="inline-flex h-9 items-center gap-1.5 rounded-full bg-amber-500 px-3.5 text-xs font-semibold text-stone-950 hover:bg-amber-400"
              >
                {isAudioPlaying ? (
                  <>
                    <Pause className="h-3.5 w-3.5" />
                    <span>{t('book:actions.pause')}</span>
                  </>
                ) : (
                  <>
                    <Play className="h-3.5 w-3.5" />
                    <span>{t('book:reader.listen')}</span>
                  </>
                )}
              </button>
              {isCurrentAudioBook && (
                <button
                  type="button"
                  onClick={onForwardAudio}
                  aria-label={t('book:reader.forwardAudio')}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-full text-stone-300 hover:bg-stone-800 hover:text-stone-100"
                >
                  <RotateCw className="h-4 w-4" />
                </button>
              )}
            </div>
          )}
        </footer>
      )}
    </div>
  );
}
