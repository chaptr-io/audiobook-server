import {
  ArrowLeft,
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
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  DEFAULT_READER_SETTINGS,
  ReaderSettingsModal,
  type ReaderSettingsValue,
} from '../components/reader/ReaderSettingsModal';
import { ReaderTocModal } from '../components/reader/ReaderTocModal';
import { showFeedbackSonnerToast } from '../components/ui/AppToaster';
import { api } from '../lib/api';
import { buildBookTimeline } from '../lib/chapters';
import {
  audioPositionToEbookTarget,
  ebookPositionToAudioTarget,
  type EpubChapterEntry,
  type EpubStructure,
  hasMeaningfulSyncDrift,
  matchEbookAndAudioChapters,
  type ReadingPositionSnapshot,
} from '../lib/ebook-sync';
import { hideNativeNavState, isNativeAndroid } from '../lib/native-bridge';
import { getOfflineEbook, queuePendingReadingProgress, saveOfflineEbook } from '../lib/offline-db';
import { usePlayerShallow } from '../context/PlayerContext';
import { usePlayerTimeStore } from '../stores/player-store';
import type { BookDetail } from '../types/api';

interface FoliateTocItem {
  label?: string;
  href?: string;
  subitems?: FoliateTocItem[];
}

interface FoliateRelocateDetail {
  fraction?: number;
  cfi?: string;
  index?: number;
  tocItem?: { label?: string; href?: string };
  section?: { current?: number; total?: number };
  location?: { current?: number; next?: number; total?: number };
}

interface FoliateViewElement extends HTMLElement {
  open: (file: File | Blob | string) => Promise<void>;
  init: (opts?: { lastLocation?: string; showTextStart?: boolean }) => Promise<void>;
  goTo: (target: string | number | { fraction: number }) => Promise<void>;
  goToFraction: (fraction: number) => Promise<void>;
  prev: (distance?: number) => Promise<void>;
  next: (distance?: number) => Promise<void>;
  close: () => void;
  book?: {
    toc?: FoliateTocItem[];
    sections?: Array<{ size?: number; id?: string }>;
    resolveHref?: (href: string) => { index: number; anchor?: (doc: Document) => unknown } | null;
  };
  renderer?: HTMLElement & {
    setStyles?: (css: string) => void;
    setAttribute: (name: string, value: string) => void;
  };
}

function buildReaderCss(settings: ReaderSettingsValue): string {
  const rootStyle = getComputedStyle(document.documentElement);
  const appBg = rootStyle.getPropertyValue('--theme-bg').trim() || '#0c0a09';
  const appFg = rootStyle.getPropertyValue('--theme-fg').trim() || '#f5f5f4';
  const appAccent = rootStyle.getPropertyValue('--theme-accent').trim() || '#fbbf24';

  const palette =
    settings.themeMode === 'sepia'
      ? { bg: '#f4ecd8', fg: '#3b2f22', link: '#9a5b13' }
      : settings.themeMode === 'light'
        ? { bg: '#fafaf9', fg: '#1c1917', link: '#b45309' }
        : settings.themeMode === 'dark'
          ? { bg: '#0c0a09', fg: '#e7e5e4', link: '#fbbf24' }
          : { bg: appBg, fg: appFg, link: appAccent };

  const fontStack =
    settings.fontFamily === 'sans'
      ? 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif'
      : settings.fontFamily === 'mono'
        ? 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace'
        : settings.fontFamily === 'serif'
          ? 'Georgia, "Iowan Old Style", "Palatino Linotype", Palatino, serif'
          : 'inherit';

  const padX =
    settings.marginSize === 'narrow' ? '4%' : settings.marginSize === 'wide' ? '14%' : '8%';

  return `
    html, body {
      background: ${palette.bg} !important;
      color: ${palette.fg} !important;
      ${settings.fontFamily !== 'publisher' ? `font-family: ${fontStack} !important;` : ''}
      font-size: ${settings.fontSize}% !important;
      line-height: ${settings.lineHeight} !important;
    }
    body {
      padding-left: ${padX} !important;
      padding-right: ${padX} !important;
    }
    a, a:link, a:visited {
      color: ${palette.link} !important;
    }
    img, svg {
      max-width: 100% !important;
      height: auto !important;
    }
  `;
}

function flattenToc(items: FoliateTocItem[] | undefined): Array<{ title: string; href: string }> {
  const out: Array<{ title: string; href: string }> = [];
  const visit = (list: FoliateTocItem[] | undefined) => {
    if (!list) return;
    for (const item of list) {
      if (item.href && item.label) {
        out.push({ title: item.label.trim(), href: item.href });
      }
      if (item.subitems?.length) {
        visit(item.subitems);
      }
    }
  };
  visit(items);
  return out;
}

export function EbookReaderPage() {
  const { id: bookId } = useParams<{ id: string }>();
  const navigate = useNavigate();

  const player = usePlayerShallow((s) => ({
    book: s.book,
    isPlaying: s.isPlaying,
    togglePlay: s.togglePlay,
    playBook: s.playBook,
    seekOverall: s.seekOverall,
    updatePreferences: s.updatePreferences,
    remotePreferencesSnapshot: s.remotePreferencesSnapshot,
  }));
  const overallTime = usePlayerTimeStore((s) => s.overallTime);

  const [book, setBook] = useState<BookDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [chromeVisible, setChromeVisible] = useState(true);
  const [tocOpen, setTocOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [syncBannerDismissed, setSyncBannerDismissed] = useState(false);
  const [syncingAudio, setSyncingAudio] = useState(false);

  const [epubStructure, setEpubStructure] = useState<EpubStructure>({ chapters: [] });
  const [readingPos, setReadingPos] = useState<ReadingPositionSnapshot | null>(null);
  const [readerSettings, setReaderSettings] =
    useState<ReaderSettingsValue>(DEFAULT_READER_SETTINGS);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<FoliateViewElement | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoJumpedOnOpenRef = useRef(false);

  // Hydrate readerSettings from server preferences
  useEffect(() => {
    const saved = (
      player.remotePreferencesSnapshot as { readerSettings?: ReaderSettingsValue | null } | null
    )?.readerSettings;
    if (saved) {
      setReaderSettings({ ...DEFAULT_READER_SETTINGS, ...saved });
    }
  }, [player.remotePreferencesSnapshot]);

  // Hide native Android bottom navigation bar while reading
  useEffect(() => {
    if (!isNativeAndroid()) return;
    hideNativeNavState();
  }, []);

  // Load book detail + companion EPUB metadata
  useEffect(() => {
    if (!bookId) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    autoJumpedOnOpenRef.current = false;

    void (async () => {
      try {
        const detail = await api.getBook(bookId);
        if (cancelled) return;
        setBook(detail);
        if (!detail.ebook) {
          setError('This book does not have a companion EPUB attached.');
          setLoading(false);
          return;
        }
        if (detail.readingProgress) {
          setReadingPos({
            cfi: detail.readingProgress.cfi,
            fraction: detail.readingProgress.fraction,
            chapterIndex: detail.readingProgress.chapterIndex,
            chapterTitle: detail.readingProgress.chapterTitle,
            chapterFraction: detail.readingProgress.chapterFraction,
          });
        }
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Failed to load book.');
        setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [bookId]);

  const audioTimeline = useMemo(() => (book ? buildBookTimeline(book) : null), [book]);

  const isCurrentAudioBook = Boolean(book && player.book?.id === book.id);
  const currentAudioOverallSec = useMemo(() => {
    if (!book) return 0;
    if (isCurrentAudioBook) return overallTime;
    return book.progress?.overallPositionSec ?? book.progress?.positionSec ?? 0;
  }, [book, isCurrentAudioBook, overallTime]);

  const chapterMatchMap = useMemo(() => {
    if (!audioTimeline) {
      return { audioToEpub: new Map<number, number>(), epubToAudio: new Map<number, number>() };
    }
    return matchEbookAndAudioChapters(audioTimeline.chapters, epubStructure.chapters);
  }, [audioTimeline, epubStructure.chapters]);

  const matchedAudioChapterIndexes = useMemo(
    () => new Set(chapterMatchMap.epubToAudio.keys()),
    [chapterMatchMap]
  );

  const audioTargetInEbook = useMemo(() => {
    if (!audioTimeline || epubStructure.chapters.length === 0) return null;
    return audioPositionToEbookTarget(currentAudioOverallSec, audioTimeline, epubStructure);
  }, [audioTimeline, currentAudioOverallSec, epubStructure]);

  const showSyncBanner = useMemo(() => {
    if (syncBannerDismissed || !audioTimeline || !audioTargetInEbook) return false;
    return hasMeaningfulSyncDrift(readingPos, currentAudioOverallSec, audioTimeline, epubStructure);
  }, [
    syncBannerDismissed,
    audioTimeline,
    audioTargetInEbook,
    readingPos,
    currentAudioOverallSec,
    epubStructure,
  ]);

  const persistReadingProgress = useCallback(
    (snap: ReadingPositionSnapshot, sha256: string | null) => {
      if (!bookId) return;
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(() => {
        const updatedAt = new Date().toISOString();
        void api
          .upsertReadingProgress(bookId, {
            cfi: snap.cfi,
            fraction: snap.fraction,
            chapterIndex: snap.chapterIndex,
            chapterTitle: snap.chapterTitle,
            chapterFraction: snap.chapterFraction,
            ebookSha256: sha256,
            updatedAt,
          })
          .catch(() => {
            void queuePendingReadingProgress({
              bookId,
              cfi: snap.cfi,
              fraction: snap.fraction,
              chapterIndex: snap.chapterIndex,
              chapterTitle: snap.chapterTitle,
              chapterFraction: snap.chapterFraction,
              ebookSha256: sha256,
              updatedAt,
            });
          });
      }, 900);
    },
    [bookId]
  );

  // Mount & initialize foliate-js view
  useEffect(() => {
    if (!book?.ebook || !containerRef.current) return;
    let cancelled = false;
    const ebookMeta = book.ebook;

    void (async () => {
      try {
        await import('foliate-js/view.js');
        if (cancelled || !containerRef.current) return;

        // Check offline cache first
        let epubBlob: Blob | null = null;
        const cached = await getOfflineEbook(book.id);
        if (cached && (!navigator.onLine || cached.record.sha256 === ebookMeta.sha256)) {
          epubBlob = cached.blob;
        }
        if (!epubBlob) {
          const res = await fetch(ebookMeta.downloadUrl, { credentials: 'include' });
          if (!res.ok) {
            throw new Error(`Failed to fetch EPUB (HTTP ${res.status})`);
          }
          epubBlob = await res.blob();
          void saveOfflineEbook(
            book.id,
            { sha256: ebookMeta.sha256, filename: ebookMeta.filename },
            epubBlob
          ).catch(() => {});
        }

        if (cancelled || !containerRef.current) return;

        const view = document.createElement('foliate-view') as FoliateViewElement;
        view.style.width = '100%';
        view.style.height = '100%';
        view.style.display = 'block';
        containerRef.current.innerHTML = '';
        containerRef.current.appendChild(view);
        viewRef.current = view;

        const epubFile = new File([epubBlob], ebookMeta.filename, {
          type: 'application/epub+zip',
        });
        await view.open(epubFile);
        if (cancelled) {
          view.close();
          return;
        }

        // Build EpubStructure from TOC & section sizes
        const flatToc = flattenToc(view.book?.toc);
        const sections = view.book?.sections ?? [];
        const totalSize = sections.reduce((sum, s) => sum + Math.max(1, s.size ?? 1), 0) || 1;
        const sectionStarts: number[] = [];
        let acc = 0;
        for (const s of sections) {
          sectionStarts.push(acc / totalSize);
          acc += Math.max(1, s.size ?? 1);
        }

        const chapters: EpubChapterEntry[] = flatToc.map((item, idx) => {
          const resolved = view.book?.resolveHref?.(item.href);
          const secIdx = resolved?.index ?? Math.min(idx, Math.max(0, sections.length - 1));
          const startFraction = sectionStarts[secIdx] ?? idx / Math.max(1, flatToc.length);
          return {
            index: idx,
            title: item.title,
            href: item.href,
            startFraction,
            endFraction: 1,
          };
        });
        for (let i = 0; i < chapters.length; i++) {
          chapters[i]!.endFraction =
            i + 1 < chapters.length
              ? Math.max(chapters[i]!.startFraction, chapters[i + 1]!.startFraction)
              : 1;
        }
        setEpubStructure({ chapters });

        const onRelocate = (e: Event) => {
          const detail = (e as CustomEvent<FoliateRelocateDetail>).detail;
          if (!detail) return;
          setLoading(false);
          const rawFraction =
            typeof detail.fraction === 'number' && Number.isFinite(detail.fraction)
              ? detail.fraction
              : 0;
          const fraction = Math.max(0, Math.min(1, rawFraction));
          const tocLabel = detail.tocItem?.label?.trim() ?? null;
          const tocHref = detail.tocItem?.href ?? null;
          const matchedChIdx = tocHref
            ? chapters.findIndex((c) => c.href === tocHref)
            : chapters.findIndex((c) => fraction >= c.startFraction && fraction <= c.endFraction);
          const chEntry = matchedChIdx >= 0 ? chapters[matchedChIdx] : null;
          const chSpan = chEntry
            ? Math.max(0.0001, chEntry.endFraction - chEntry.startFraction)
            : 1;
          const rawChFrac = chEntry ? (fraction - chEntry.startFraction) / chSpan : null;
          const chapterFraction =
            rawChFrac !== null && Number.isFinite(rawChFrac)
              ? Math.max(0, Math.min(1, rawChFrac))
              : null;

          const snap: ReadingPositionSnapshot = {
            cfi: detail.cfi ?? null,
            fraction,
            chapterIndex: matchedChIdx >= 0 ? matchedChIdx : null,
            chapterTitle: tocLabel ?? chEntry?.title ?? null,
            chapterFraction,
          };
          setReadingPos(snap);
          persistReadingProgress(snap, ebookMeta.sha256);
        };

        view.addEventListener('relocate', onRelocate);
        view.addEventListener('load', () => setLoading(false));

        // Apply initial styles and flow
        view.renderer?.setAttribute('flow', readerSettings.flow);
        view.renderer?.setStyles?.(buildReaderCss(readerSettings));

        await view.init(
          book.readingProgress?.cfi
            ? { lastLocation: book.readingProgress.cfi }
            : { showTextStart: true }
        );

        setLoading(false);
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Failed to open EPUB.');
        setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      try {
        viewRef.current?.close();
      } catch {
        // ignore close errors
      }
      viewRef.current = null;
    };
  }, [book?.id, book?.ebook?.sha256]);

  // Re-apply styles when readerSettings change
  useEffect(() => {
    const view = viewRef.current;
    if (!view?.renderer) return;
    view.renderer.setAttribute('flow', readerSettings.flow);
    view.renderer.setStyles?.(buildReaderCss(readerSettings));
  }, [readerSettings]);

  // Keyboard navigation
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (tocOpen || settingsOpen) return;
      if (e.key === 'ArrowRight' || e.key === 'PageDown') {
        e.preventDefault();
        void viewRef.current?.next();
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        e.preventDefault();
        void viewRef.current?.prev();
      } else if (e.key === 'Escape') {
        setChromeVisible((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [tocOpen, settingsOpen]);

  const handleJumpToAudioPosition = useCallback(async () => {
    if (!audioTargetInEbook || !viewRef.current) return;
    try {
      if (audioTargetInEbook.method === 'chapter' && audioTargetInEbook.epubHref) {
        await viewRef.current.goTo(audioTargetInEbook.epubHref);
      } else {
        await viewRef.current.goToFraction(audioTargetInEbook.overallFraction);
      }
      setSyncBannerDismissed(true);
      showFeedbackSonnerToast({
        title: 'Synced to audio position',
        description: audioTargetInEbook.label,
        tone: 'success',
      });
    } catch {
      showFeedbackSonnerToast({
        title: 'Could not jump to audio position',
        tone: 'error',
      });
    }
  }, [audioTargetInEbook]);

  const handlePushReadingToAudio = useCallback(async () => {
    if (!book || !audioTimeline || !readingPos) return;
    setSyncingAudio(true);
    try {
      const target = ebookPositionToAudioTarget(readingPos, audioTimeline, epubStructure);
      if (isCurrentAudioBook) {
        player.seekOverall(target.overallPositionSec);
      } else {
        await api.putProgress(book.id, {
          positionSec: target.overallPositionSec,
          overallPositionSec: target.overallPositionSec,
          isFinished: false,
          updatedAt: new Date().toISOString(),
        });
      }
      setSyncBannerDismissed(true);
      showFeedbackSonnerToast({
        title: 'Audio position updated',
        description: target.label,
        tone: 'success',
      });
    } catch {
      showFeedbackSonnerToast({
        title: 'Failed to update audio position',
        tone: 'error',
      });
    } finally {
      setSyncingAudio(false);
    }
  }, [book, audioTimeline, readingPos, epubStructure, isCurrentAudioBook, player]);

  const handleUpdateSettings = useCallback(
    (next: ReaderSettingsValue) => {
      setReaderSettings(next);
      player.updatePreferences({ readerSettings: next } as never);
    },
    [player]
  );

  const handleToggleAudio = useCallback(() => {
    if (!book) return;
    if (isCurrentAudioBook) {
      void player.togglePlay();
    } else {
      void player.playBook(book.id, { autoplay: true });
    }
  }, [book, isCurrentAudioBook, player]);

  const safeFraction = readingPos && Number.isFinite(readingPos.fraction) ? readingPos.fraction : 0;
  const percentText = `${Math.round(safeFraction * 100)}%`;
  const chapterText = readingPos?.chapterTitle ?? book?.title ?? 'Reader';

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-stone-950 text-stone-100"
      style={{
        paddingTop: 'var(--safe-inset-top, 0px)',
        paddingBottom:
          'max(var(--native-bottom-chrome-height, 0px), var(--safe-inset-bottom, 0px))',
      }}
    >
      {/* Top Reader Chrome */}
      {chromeVisible && (
        <header className="flex shrink-0 items-center justify-between gap-2 border-b border-stone-800/80 bg-stone-950/95 px-3 py-2.5 backdrop-blur-md">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={() => navigate(bookId ? `/books/${bookId}` : '/')}
              aria-label="Back to book"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-stone-300 hover:bg-stone-800 hover:text-stone-100"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-stone-100">
                {book?.title ?? 'Loading…'}
              </p>
              <p className="truncate text-xs text-stone-400">
                {chapterText} · {percentText}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {readingPos && audioTimeline && (
              <button
                type="button"
                disabled={syncingAudio}
                onClick={() => void handlePushReadingToAudio()}
                title="Update audiobook position to match current reading location"
                className="inline-flex h-9 items-center gap-1.5 rounded-full border border-stone-800 bg-stone-900 px-3 text-xs font-medium text-stone-200 hover:border-amber-500/40 hover:text-amber-300 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncingAudio ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">Sync Audio</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setTocOpen(true)}
              aria-label="Table of contents"
              title="Table of contents"
              className="inline-flex h-9 w-9 items-center justify-center rounded-full text-stone-300 hover:bg-stone-800 hover:text-stone-100"
            >
              <List className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              aria-label="Reader settings"
              title="Reader settings"
              className="inline-flex h-9 w-9 items-center justify-center rounded-full text-stone-300 hover:bg-stone-800 hover:text-stone-100"
            >
              <Settings2 className="h-5 w-5" />
            </button>
          </div>
        </header>
      )}

      {/* Floating Coarse Audio Sync Banner */}
      {showSyncBanner && audioTargetInEbook && (
        <div className="mx-auto mt-2 flex w-[calc(100%-1.5rem)] max-w-xl shrink-0 items-center justify-between gap-2 rounded-2xl border border-amber-500/30 bg-stone-900/95 px-3.5 py-2 text-xs shadow-lg backdrop-blur-md">
          <div className="flex min-w-0 items-center gap-2 text-stone-200">
            <Headphones className="h-4 w-4 shrink-0 text-amber-400" />
            <span className="truncate">
              Audio is at <strong className="text-amber-300">{audioTargetInEbook.label}</strong>
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleJumpToAudioPosition()}
              className="rounded-full bg-amber-500 px-3 py-1 font-semibold text-stone-950 hover:bg-amber-400"
            >
              Jump here
            </button>
            <button
              type="button"
              onClick={() => setSyncBannerDismissed(true)}
              aria-label="Dismiss sync banner"
              className="inline-flex h-7 w-7 items-center justify-center rounded-full text-stone-400 hover:bg-stone-800 hover:text-stone-200"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Main EPUB Viewport */}
      <div className="relative min-h-0 flex-1 overflow-hidden">
        {loading && (
          <div className="absolute inset-0 z-10 flex items-center justify-center bg-stone-950/90 text-sm text-stone-400">
            Loading EPUB…
          </div>
        )}
        {error && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-stone-950 px-6 text-center">
            <p className="text-sm text-rose-400">{error}</p>
            <button
              type="button"
              onClick={() => navigate(bookId ? `/books/${bookId}` : '/')}
              className="rounded-full bg-stone-800 px-4 py-2 text-xs font-semibold text-stone-100 hover:bg-stone-700"
            >
              Return to Book
            </button>
          </div>
        )}

        <div ref={containerRef} className="h-full w-full" />

        {/* Subtle center tap zone to toggle chrome */}
        {!loading && !error && (
          <button
            type="button"
            aria-label="Toggle reader controls"
            onClick={() => setChromeVisible((v) => !v)}
            className="pointer-events-auto absolute inset-y-12 left-1/3 right-1/3 z-0 cursor-default bg-transparent opacity-0"
          />
        )}
      </div>

      {/* Bottom Reader Controls & Quick Audio Strip */}
      {chromeVisible && !error && (
        <footer className="flex shrink-0 items-center justify-between gap-2 border-t border-stone-800/80 bg-stone-950/95 px-3 py-2 backdrop-blur-md">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => void viewRef.current?.prev()}
              aria-label="Previous page"
              className="inline-flex h-9 w-9 items-center justify-center rounded-full text-stone-300 hover:bg-stone-800 hover:text-stone-100"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
            <span className="min-w-[3.2rem] text-center text-xs font-medium tabular-nums text-stone-400">
              {percentText}
            </span>
            <button
              type="button"
              onClick={() => void viewRef.current?.next()}
              aria-label="Next page"
              className="inline-flex h-9 w-9 items-center justify-center rounded-full text-stone-300 hover:bg-stone-800 hover:text-stone-100"
            >
              <ChevronRight className="h-5 w-5" />
            </button>
          </div>

          {/* Quick Audio Controls */}
          <div className="flex items-center gap-1">
            {isCurrentAudioBook && (
              <button
                type="button"
                onClick={() => player.seekOverall(Math.max(0, overallTime - 15))}
                aria-label="Rewind audio"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full text-stone-300 hover:bg-stone-800 hover:text-stone-100"
              >
                <RotateCcw className="h-4 w-4" />
              </button>
            )}
            <button
              type="button"
              onClick={handleToggleAudio}
              aria-label={isCurrentAudioBook && player.isPlaying ? 'Pause audio' : 'Play audio'}
              className="inline-flex h-9 items-center gap-1.5 rounded-full bg-amber-500 px-3.5 text-xs font-semibold text-stone-950 hover:bg-amber-400"
            >
              {isCurrentAudioBook && player.isPlaying ? (
                <>
                  <Pause className="h-3.5 w-3.5" />
                  <span>Pause</span>
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5" />
                  <span>Listen</span>
                </>
              )}
            </button>
            {isCurrentAudioBook && (
              <button
                type="button"
                onClick={() => player.seekOverall(overallTime + 15)}
                aria-label="Forward audio"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full text-stone-300 hover:bg-stone-800 hover:text-stone-100"
              >
                <RotateCw className="h-4 w-4" />
              </button>
            )}
          </div>
        </footer>
      )}

      <ReaderTocModal
        isOpen={tocOpen}
        chapters={epubStructure.chapters}
        activeChapterIndex={readingPos?.chapterIndex ?? null}
        matchedAudioChapterIndexes={matchedAudioChapterIndexes}
        onSelectChapter={(ch) => {
          void viewRef.current?.goTo(ch.href);
        }}
        onClose={() => setTocOpen(false)}
      />

      <ReaderSettingsModal
        isOpen={settingsOpen}
        value={readerSettings}
        onChange={handleUpdateSettings}
        onClose={() => setSettingsOpen(false)}
      />
    </div>
  );
}
