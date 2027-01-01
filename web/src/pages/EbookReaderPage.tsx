import {
  ArrowLeft,
  BookOpen,
  Check,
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
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  parsePdfPageFromCfi,
  type PdfReaderHandle,
  PdfReaderView,
} from '../components/reader/PdfReaderView';
import {
  DEFAULT_READER_SETTINGS,
  ReaderSettingsModal,
  type ReaderSettingsValue,
} from '../components/reader/ReaderSettingsModal';
import { ReaderTocModal } from '../components/reader/ReaderTocModal';
import { showFeedbackSonnerToast } from '../components/ui/AppToaster';
import { Modal } from '../components/ui/Modal';
import { api } from '../lib/api';
import { buildBookTimeline } from '../lib/chapters';
import {
  getEbookFormatLabel,
  getEbookMimeType,
  isFixedLayoutFormat,
  isPdfEbook,
  normalizeFilenameForFoliate,
} from '../lib/ebook-formats';
import { formatBytes } from '../lib/format';
import {
  computeHighlightTimeSec,
  createHighlightTimeStabilizer,
  createReaderTapController,
  type EbookAlignmentCue,
  type EbookAlignmentMapV1,
  findCueAtTextOffset,
  findCueAtTime,
  getCharOffsetFromPoint,
  resolveCueDomRange,
} from '../lib/ebook-alignment';
import {
  extractReaderPageInfo,
  formatChromePageSummary,
  formatReaderFooter,
  loadReaderFooterMode,
  nextReaderFooterMode,
  type ReaderFooterMode,
  type ReaderPageInfo,
  saveReaderFooterMode,
} from '../lib/ebook-page-info';
import {
  attachFoliateSwipeController,
  classifyReaderTapZone,
  type FoliateSwipeController,
  type FoliateSwipeRenderer,
} from '../lib/ebook-swipe';
import {
  audioPositionToEbookTarget,
  ebookPositionToAudioTarget,
  type EpubStructure,
  hasMeaningfulSyncDrift,
  matchEbookAndAudioChapters,
  type ReadingPositionSnapshot,
} from '../lib/ebook-sync';
import { buildEpubChapters, type FoliateBookLike } from '../lib/ebook-toc';
import { getNativeBridge, hideNativeNavState, isNativeAndroid } from '../lib/native-bridge';
import { queryKeys } from '../lib/query-keys';
import {
  getOfflineEbook,
  getOfflineEbookAlignment,
  queuePendingReadingProgress,
  saveOfflineEbook,
  saveOfflineEbookAlignment,
} from '../lib/offline-db';
import { usePlayerShallow } from '../context/PlayerContext';
import { usePlayerTimeStore } from '../stores/player-store';
import type { BookDetail } from '../types/api';

interface FoliateRelocateDetail {
  fraction?: number;
  cfi?: string;
  index?: number;
  tocItem?: { label?: string; href?: string };
  pageItem?: { label?: string };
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
  book?: FoliateBookLike;
  renderer?: HTMLElement &
    FoliateSwipeRenderer & {
      readonly page?: number;
      readonly pages?: number;
      setStyles?: (css: string) => void;
      setAttribute: (name: string, value: string) => void;
      getContents?: () => Array<{ doc?: Document; index?: number }>;
      goTo?: (target: {
        index: number;
        anchor?: (doc: Document) => Range | Element | null;
      }) => Promise<void>;
    };
}

function getReaderThemePalette(themeMode: ReaderSettingsValue['themeMode']): {
  bg: string;
  fg: string;
  link: string;
} {
  if (themeMode === 'sepia') {
    return { bg: '#f4ecd8', fg: '#3b2f22', link: '#9a5b13' };
  }
  if (themeMode === 'light') {
    return { bg: '#fafaf9', fg: '#1c1917', link: '#b45309' };
  }
  if (themeMode === 'dark') {
    return { bg: '#0c0a09', fg: '#e7e5e4', link: '#fbbf24' };
  }
  const rootStyle =
    typeof document !== 'undefined' ? getComputedStyle(document.documentElement) : null;
  const appBg = rootStyle?.getPropertyValue('--theme-bg').trim() || '#0c0a09';
  const appFg = rootStyle?.getPropertyValue('--theme-fg').trim() || '#f5f5f4';
  const appAccent = rootStyle?.getPropertyValue('--theme-accent').trim() || '#fbbf24';
  return { bg: appBg, fg: appFg, link: appAccent };
}

function buildReaderCss(settings: ReaderSettingsValue): string {
  const palette = getReaderThemePalette(settings.themeMode);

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
      touch-action: manipulation;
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
    ::highlight(audiobook-read-along) {
      background-color: color-mix(in srgb, ${palette.link} 28%, transparent);
      color: inherit;
    }
  `;
}

const MODAL_DISMISS_TAP_GUARD_MS = 400;

export function EbookReaderPage() {
  const { id: bookId, ebookId: ebookIdParam } = useParams<{ id: string; ebookId?: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const player = usePlayerShallow((s) => ({
    book: s.book,
    isPlaying: s.isPlaying,
    isBuffering: s.isBuffering,
    playbackRate: s.playbackRate,
    togglePlay: s.togglePlay,
    playBook: s.playBook,
    seekOverall: s.seekOverall,
    readerSettings: s.readerSettings,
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
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [syncBannerDismissed, setSyncBannerDismissed] = useState(false);
  const [syncingAudio, setSyncingAudio] = useState(false);

  const [epubStructure, setEpubStructure] = useState<EpubStructure>({ chapters: [] });
  const [readingPos, setReadingPos] = useState<ReadingPositionSnapshot | null>(null);
  const [pageInfo, setPageInfo] = useState<ReaderPageInfo | null>(null);
  const [footerMode, setFooterMode] = useState<ReaderFooterMode>(() => loadReaderFooterMode());
  const [readerSettings, setReaderSettings] = useState<ReaderSettingsValue>(() => ({
    ...DEFAULT_READER_SETTINGS,
    ...player.readerSettings,
  }));
  const [alignment, setAlignment] = useState<EbookAlignmentMapV1 | null>(null);
  const [followAudio, setFollowAudio] = useState(true);
  const [pdfBlob, setPdfBlob] = useState<Blob | null>(null);
  const [isFixedLayout, setIsFixedLayout] = useState(false);
  const lastTimeSyncRef = useRef<{ time: number; perfMs: number }>({
    time: usePlayerTimeStore.getState().overallTime,
    perfMs: typeof performance !== 'undefined' ? performance.now() : 0,
  });

  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<FoliateViewElement | null>(null);
  const pdfRef = useRef<PdfReaderHandle | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingSaveRef = useRef<{
    ebookId: string;
    snap: ReadingPositionSnapshot;
    sha256: string | null;
  } | null>(null);
  const autoJumpedOnOpenRef = useRef(false);
  const alignmentRef = useRef<EbookAlignmentMapV1 | null>(null);
  const lastHighlightedCueIdRef = useRef<number | null>(null);
  const turnedMidCueIdRef = useRef<number | null>(null);
  const midCueSplitRef = useRef<{ cueId: number; splitFraction: number } | null>(null);
  const highlightStabilizerRef = useRef(createHighlightTimeStabilizer());
  const playerRef = useRef(player);
  const readerSettingsRef = useRef(readerSettings);
  const modalOpenRef = useRef(false);
  const suppressTapUntilMsRef = useRef(0);
  alignmentRef.current = alignment;
  playerRef.current = player;
  readerSettingsRef.current = readerSettings;
  modalOpenRef.current = tocOpen || settingsOpen || switcherOpen;

  const markModalClosed = useCallback(() => {
    if (typeof performance !== 'undefined') {
      suppressTapUntilMsRef.current = performance.now() + MODAL_DISMISS_TAP_GUARD_MS;
    }
  }, []);

  const handleCloseToc = useCallback(() => {
    markModalClosed();
    setTocOpen(false);
  }, [markModalClosed]);

  const handleCloseSettings = useCallback(() => {
    markModalClosed();
    setSettingsOpen(false);
  }, [markModalClosed]);

  const handleCloseSwitcher = useCallback(() => {
    markModalClosed();
    setSwitcherOpen(false);
  }, [markModalClosed]);

  // Hydrate readerSettings from stored / server-synced preferences
  useEffect(() => {
    const saved =
      player.readerSettings ??
      (player.remotePreferencesSnapshot as { readerSettings?: ReaderSettingsValue | null } | null)
        ?.readerSettings;
    if (saved) {
      setReaderSettings({ ...DEFAULT_READER_SETTINGS, ...saved });
    }
  }, [player.readerSettings, player.remotePreferencesSnapshot]);

  // Hide native Android bottom navigation bar while reading
  useEffect(() => {
    if (!isNativeAndroid()) return;
    hideNativeNavState();
  }, []);

  // Load book detail + attached ebooks metadata
  useEffect(() => {
    if (!bookId) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    autoJumpedOnOpenRef.current = false;
    highlightStabilizerRef.current.reset();

    void (async () => {
      try {
        let detail: BookDetail | null = null;
        try {
          detail = await api.getBook(bookId);
        } catch (fetchErr) {
          // Offline fallback: check native Android DownloadStore first, then Web IndexedDB
          const bridge = getNativeBridge();
          if (bridge && typeof bridge.getLocalBookDetailJson === 'function') {
            try {
              const raw = bridge.getLocalBookDetailJson(bookId);
              if (raw) detail = JSON.parse(raw) as BookDetail;
            } catch {
              // fall through to IndexedDB
            }
          }
          if (!detail) {
            const { getOfflineBook } = await import('../lib/offline-db');
            const cached = await getOfflineBook(bookId).catch(() => null);
            if (cached?.detail) {
              detail = cached.detail;
            } else {
              throw fetchErr;
            }
          }
        }
        if (cancelled || !detail) return;
        setBook(detail);
        if (!detail.ebooks || detail.ebooks.length === 0) {
          setError('This book does not have any ebooks attached.');
          setLoading(false);
          return;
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

  const activeEbook = useMemo(() => {
    const list = book?.ebooks ?? [];
    if (list.length === 0) return null;
    if (ebookIdParam) {
      const exact = list.find((e) => e.id === ebookIdParam);
      if (exact) return exact;
    }
    const recentlyRead = list
      .filter((e) => e.readingProgress && e.readingProgress.fraction > 0)
      .sort((a, b) =>
        (b.readingProgress?.serverUpdatedAt ?? '').localeCompare(
          a.readingProgress?.serverUpdatedAt ?? ''
        )
      )[0];
    return recentlyRead ?? list.find((e) => e.isPrimary) ?? list[0] ?? null;
  }, [book?.ebooks, ebookIdParam]);

  // Seed initial readingPos whenever activeEbook switches
  useEffect(() => {
    if (!activeEbook) return;
    setLoading(true);
    setError(null);
    setEpubStructure({ chapters: [] });
    setPageInfo(null);
    autoJumpedOnOpenRef.current = false;
    highlightStabilizerRef.current.reset();
    const rp = activeEbook.readingProgress;
    if (rp) {
      setReadingPos({
        cfi: rp.cfi,
        fraction: rp.fraction,
        chapterIndex: rp.chapterIndex,
        chapterTitle: rp.chapterTitle,
        chapterFraction: rp.chapterFraction,
      });
    } else {
      setReadingPos(null);
    }
  }, [activeEbook?.id]);

  const hasAudioTracks = Boolean(book && book.tracks.length > 0);
  const audioTimeline = useMemo(
    () => (book && book.tracks.length > 0 ? buildBookTimeline(book) : null),
    [book]
  );

  const isCurrentAudioBook = Boolean(book && player.book?.id === book.id);

  // Sync lastTimeSyncRef directly from the Zustand store (outside React render cycle)
  // so highlight interpolation starts with zero React commit latency.
  useEffect(() => {
    lastTimeSyncRef.current = {
      time: usePlayerTimeStore.getState().overallTime,
      perfMs: performance.now(),
    };
    return usePlayerTimeStore.subscribe((state, prev) => {
      if (state.overallTime !== prev.overallTime) {
        lastTimeSyncRef.current = {
          time: state.overallTime,
          perfMs: performance.now(),
        };
      }
    });
  }, []);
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

  const flushReadingProgress = useCallback(() => {
    if (!bookId || !pendingSaveRef.current) return;
    const { ebookId: saveEbookId, snap, sha256 } = pendingSaveRef.current;
    pendingSaveRef.current = null;
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const updatedAt = new Date().toISOString();
    const nextRp = {
      bookId,
      ebookId: saveEbookId,
      cfi: snap.cfi,
      fraction: snap.fraction,
      chapterIndex: snap.chapterIndex,
      chapterTitle: snap.chapterTitle,
      chapterFraction: snap.chapterFraction,
      ebookSha256: sha256,
      clientUpdatedAt: updatedAt,
      serverUpdatedAt: updatedAt,
    };
    const nextSummary = {
      ebookId: saveEbookId,
      fraction: snap.fraction,
      chapterIndex: snap.chapterIndex,
      chapterTitle: snap.chapterTitle,
      serverUpdatedAt: updatedAt,
    };
    // Update local component state so switching back to this ebook reflects latest position
    setBook((prev) =>
      prev && prev.id === bookId
        ? {
            ...prev,
            readingProgressSummary: nextSummary,
            ebooks: prev.ebooks.map((eb) =>
              eb.id === saveEbookId ? { ...eb, readingProgress: nextRp } : eb
            ),
          }
        : prev
    );
    // Optimistically update cached BookDetail so BookDetailPage shows the new % immediately on Back
    queryClient.setQueriesData<BookDetail>(
      { queryKey: queryKeys.books.detailPrefix(bookId) },
      (prev) =>
        prev
          ? {
              ...prev,
              readingProgressSummary: nextSummary,
              ebooks: (prev.ebooks ?? []).map((eb) =>
                eb.id === saveEbookId ? { ...eb, readingProgress: nextRp } : eb
              ),
            }
          : prev
    );
    void api
      .upsertReadingProgress(bookId, saveEbookId, {
        cfi: snap.cfi,
        fraction: snap.fraction,
        chapterIndex: snap.chapterIndex,
        chapterTitle: snap.chapterTitle,
        chapterFraction: snap.chapterFraction,
        ebookSha256: sha256,
        updatedAt,
      })
      .then(() => {
        void queryClient.invalidateQueries({ queryKey: queryKeys.books.detailPrefix(bookId) });
      })
      .catch(() => {
        const payload = {
          cfi: snap.cfi,
          fraction: snap.fraction,
          chapterIndex: snap.chapterIndex,
          chapterTitle: snap.chapterTitle,
          chapterFraction: snap.chapterFraction,
          ebookSha256: sha256,
          updatedAt,
        };
        const bridge = getNativeBridge();
        if (bridge && typeof bridge.saveOfflineReadingProgress === 'function') {
          try {
            bridge.saveOfflineReadingProgress(bookId, saveEbookId, JSON.stringify(payload));
            return;
          } catch {
            // fall through to IndexedDB queue
          }
        }
        void queuePendingReadingProgress({
          bookId,
          ebookId: saveEbookId,
          ...payload,
        });
      });
  }, [bookId, queryClient]);

  const persistReadingProgress = useCallback(
    (ebookId: string, snap: ReadingPositionSnapshot, sha256: string | null) => {
      if (!bookId || !ebookId) return;
      pendingSaveRef.current = { ebookId, snap, sha256 };
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(() => {
        flushReadingProgress();
      }, 900);
    },
    [bookId, flushReadingProgress]
  );

  // Mount & initialize foliate-js view (or load PDF blob for PdfReaderView)
  useEffect(() => {
    if (!book?.id || !activeEbook) return;
    const isPdf = isPdfEbook(activeEbook);
    if (!isPdf && !containerRef.current) return;
    let cancelled = false;
    const ebookMeta = activeEbook;
    const cleanupFns: Array<() => void> = [];
    setPdfBlob(null);
    setIsFixedLayout(isFixedLayoutFormat(ebookMeta));

    void (async () => {
      try {
        // Check offline cache first
        let ebookBlob: Blob | null = null;
        const cached = await getOfflineEbook(book.id, ebookMeta.id);
        if (cached && (!navigator.onLine || cached.record.sha256 === ebookMeta.sha256)) {
          ebookBlob = cached.blob;
        }
        if (!ebookBlob) {
          const ebookUrl =
            ebookMeta.downloadUrl ||
            `/api/books/${encodeURIComponent(book.id)}/ebooks/${encodeURIComponent(ebookMeta.id)}/file`;
          const res = await fetch(ebookUrl, { credentials: 'include' });
          if (!res.ok) {
            throw new Error(`Failed to fetch ebook (HTTP ${res.status})`);
          }
          ebookBlob = await res.blob();
          void saveOfflineEbook(
            book.id,
            ebookMeta.id,
            {
              sha256: ebookMeta.sha256,
              filename: ebookMeta.filename,
              mimeType: getEbookMimeType(ebookMeta),
            },
            ebookBlob
          ).catch(() => {});
        }

        if (cancelled) return;

        if (isPdf) {
          setPdfBlob(ebookBlob);
          setLoading(false);
          return;
        }

        await import('foliate-js/view.js');
        if (cancelled || !containerRef.current) return;

        const view = document.createElement('foliate-view') as FoliateViewElement;
        view.style.width = '100%';
        view.style.height = '100%';
        view.style.display = 'block';
        containerRef.current.innerHTML = '';
        containerRef.current.appendChild(view);
        viewRef.current = view;

        const ebookFile = new File([ebookBlob], normalizeFilenameForFoliate(ebookMeta.filename), {
          type: getEbookMimeType(ebookMeta),
        });
        await view.open(ebookFile);
        if (cancelled) {
          view.close();
          return;
        }

        const renditionLayout = (view.book as { rendition?: { layout?: string } } | undefined)
          ?.rendition?.layout;
        const fixedLayout = isFixedLayoutFormat(ebookMeta) || renditionLayout === 'pre-paginated';
        setIsFixedLayout(fixedLayout);

        // Build EpubStructure from TOC (or synthesize from spine when TOC is missing/stub)
        const { chapters, synthesizedFromSpine } = await buildEpubChapters(view.book);
        if (cancelled) {
          view.close();
          return;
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
          const tocLabel = synthesizedFromSpine ? null : (detail.tocItem?.label?.trim() ?? null);
          const tocHref = synthesizedFromSpine ? null : (detail.tocItem?.href ?? null);
          let matchedChIdx = tocHref ? chapters.findIndex((c) => c.href === tocHref) : -1;
          const relocatedSectionIndex =
            typeof detail.index === 'number'
              ? detail.index
              : typeof detail.section?.current === 'number'
                ? detail.section.current
                : null;
          if (matchedChIdx < 0 && relocatedSectionIndex !== null) {
            matchedChIdx = chapters.findIndex((c) => c.spineIndex === relocatedSectionIndex);
          }
          if (matchedChIdx < 0) {
            matchedChIdx = chapters.findIndex(
              (c) => fraction >= c.startFraction && fraction <= c.endFraction
            );
          }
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
          setPageInfo(
            extractReaderPageInfo({
              fraction,
              location: detail.location,
              pageItem: detail.pageItem,
              scrolled: Boolean(view.renderer?.scrolled),
              rendererPage: view.renderer?.page,
              rendererPages: view.renderer?.pages,
            })
          );
          persistReadingProgress(ebookMeta.id, snap, ebookMeta.sha256);
        };

        let swipeController: FoliateSwipeController | null = null;
        if (view.renderer && !fixedLayout) {
          swipeController = attachFoliateSwipeController(view.renderer);
          cleanupFns.push(() => swipeController?.dispose());
        }

        view.addEventListener('relocate', onRelocate);
        view.addEventListener('load', (ev: Event) => {
          setLoading(false);
          const loadDetail = (ev as CustomEvent<{ doc?: Document; index?: number }>).detail;
          const doc = loadDetail?.doc;
          const sectionIndex = loadDetail?.index;
          if (!doc || typeof sectionIndex !== 'number') return;

          swipeController?.attachDocument(doc);

          // Double-tap any sentence to sync audio; single-tap turns pages on left/right edges
          // in paginated mode or toggles reader chrome in the center / scrolled mode.
          const tapController = createReaderTapController({
            hasAlignment: () => Boolean(alignmentRef.current?.cues.length),
            onSingleTap: (x) => {
              if (!view.renderer?.scrolled) {
                const win = doc.defaultView;
                const iframeRect = (
                  win?.frameElement as HTMLElement | null
                )?.getBoundingClientRect();
                const viewRect = view.getBoundingClientRect();
                const viewportX = (iframeRect?.left ?? 0) + x - viewRect.left;
                const zone = classifyReaderTapZone(viewportX, viewRect.width);
                if (zone === 'prev') {
                  void view.prev();
                  return;
                }
                if (zone === 'next') {
                  void view.next();
                  return;
                }
              }
              setChromeVisible((v) => !v);
            },
            onDoubleTap: (x, y) => {
              const activeAlignment = alignmentRef.current;
              if (!activeAlignment || activeAlignment.cues.length === 0) return;

              const charOffset = getCharOffsetFromPoint(doc, x, y);
              if (charOffset === null) return;

              const cue = findCueAtTextOffset(activeAlignment.cues, sectionIndex, charOffset);
              if (!cue) return;

              // Clear any accidental word selection caused by browser double-click/double-tap
              doc.defaultView?.getSelection()?.removeAllRanges();

              // Immediately paint highlight on the tapped sentence
              const range = resolveCueDomRange(doc, cue);
              const win = doc.defaultView as
                | (Window & {
                    CSS?: { highlights?: Map<string, unknown> };
                    Highlight?: new (...ranges: Range[]) => unknown;
                  })
                | null;
              if (range && win?.CSS?.highlights && typeof win.Highlight === 'function') {
                win.CSS.highlights.set('audiobook-read-along', new win.Highlight(range));
              }
              lastHighlightedCueIdRef.current = cue.id;
              turnedMidCueIdRef.current = null;
              midCueSplitRef.current = null;
              lastTimeSyncRef.current = { time: cue.startSec, perfMs: performance.now() };
              highlightStabilizerRef.current.reset(cue.startSec);

              const livePlayer = playerRef.current;
              if (book && livePlayer.book?.id === book.id) {
                livePlayer.seekOverall(cue.startSec);
              } else if (book) {
                void livePlayer.playBook(book.id, {
                  positionSec: cue.startSec,
                  autoplay: true,
                });
              }
            },
          });
          cleanupFns.push(() => tapController.dispose());

          doc.addEventListener('click', (clickEv: MouseEvent) => {
            if (modalOpenRef.current) return;
            if (
              typeof performance !== 'undefined' &&
              performance.now() < suppressTapUntilMsRef.current
            ) {
              return;
            }
            if (swipeController?.wasRecentDrag()) return;
            const targetEl = clickEv.target as HTMLElement | null;
            if (targetEl?.closest('a, button, input')) return;
            const hasSelection = Boolean(doc.defaultView?.getSelection()?.toString()?.trim());
            tapController.handleTap(clickEv.clientX, clickEv.clientY, hasSelection);
          });
        });

        // Apply initial styles, smooth page-turn animation, and flow (reflowable formats only)
        if (!fixedLayout) {
          const initialSettings = readerSettingsRef.current;
          view.renderer?.setAttribute('animated', '');
          view.renderer?.setAttribute('flow', initialSettings.flow);
          view.renderer?.setStyles?.(buildReaderCss(initialSettings));
        }

        const savedRp = ebookMeta.readingProgress;
        const canUseSavedCfi =
          Boolean(savedRp?.cfi) &&
          (!savedRp?.ebookSha256 || savedRp.ebookSha256 === ebookMeta.sha256);
        await view.init(
          canUseSavedCfi && savedRp?.cfi ? { lastLocation: savedRp.cfi } : { showTextStart: true }
        );
        if (!canUseSavedCfi && savedRp && savedRp.fraction > 0 && !cancelled) {
          await view.goToFraction(savedRp.fraction).catch(() => {});
        }
        if (cancelled) return;

        setLoading(false);
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Failed to open ebook.');
        setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      for (const cleanup of cleanupFns) cleanup();
      flushReadingProgress();
      try {
        (viewRef.current as unknown as { book?: { destroy?: () => void } })?.book?.destroy?.();
        viewRef.current?.close();
        viewRef.current?.remove();
      } catch {
        // ignore close errors
      }
      viewRef.current = null;
    };
  }, [book?.id, activeEbook?.id, activeEbook?.sha256]);

  // Load or fetch sentence-level alignment map when available
  useEffect(() => {
    const alignSummary = activeEbook?.alignment;
    if (!book?.id || !activeEbook || alignSummary?.status !== 'ready') {
      setAlignment(null);
      return;
    }
    let cancelled = false;
    const targetEbookId = activeEbook.id;
    const versionId = alignSummary.versionId;
    const expectedSha = activeEbook.sha256;
    const expectedUpdatedAt = alignSummary.updatedAt;

    void (async () => {
      try {
        const cached = await getOfflineEbookAlignment(book.id, targetEbookId, versionId);
        if (
          cached &&
          cached.ebookSha256 === expectedSha &&
          (!navigator.onLine || cached.alignmentUpdatedAt === expectedUpdatedAt)
        ) {
          const parsed = JSON.parse(cached.alignmentJson) as EbookAlignmentMapV1;
          if (!cancelled && parsed?.version === 1 && Array.isArray(parsed.cues)) {
            setAlignment(parsed);
            return;
          }
        }
        const res = await fetch(
          `/api/books/${encodeURIComponent(book.id)}/ebooks/${encodeURIComponent(targetEbookId)}/alignment?versionId=${encodeURIComponent(versionId)}`,
          { credentials: 'include' }
        );
        if (!res.ok) return;
        const raw = await res.text();
        const parsed = JSON.parse(raw) as EbookAlignmentMapV1;
        if (!cancelled && parsed?.version === 1 && Array.isArray(parsed.cues)) {
          setAlignment(parsed);
          void saveOfflineEbookAlignment(
            book.id,
            targetEbookId,
            versionId,
            expectedSha,
            raw,
            expectedUpdatedAt
          );
        }
      } catch {
        // Alignment is optional; coarse sync remains available
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [book?.id, activeEbook?.id, activeEbook?.sha256, activeEbook?.alignment?.updatedAt]);

  // Reset last cue when playback pauses so resuming always re-highlights & syncs page
  useEffect(() => {
    if (!player.isPlaying) {
      lastHighlightedCueIdRef.current = null;
      turnedMidCueIdRef.current = null;
      midCueSplitRef.current = null;
      highlightStabilizerRef.current.reset();
    }
  }, [player.isPlaying]);

  // Live sentence highlighting & automatic page turns via requestAnimationFrame
  // (avoids 100ms polling & React re-render lag, with rate-scaled visual lead)
  useEffect(() => {
    if (!alignment || alignment.cues.length === 0 || !isCurrentAudioBook || !player.isPlaying) {
      return;
    }

    let rafId: number | null = null;
    let cancelled = false;

    const paintHighlight = (
      view: FoliateViewElement,
      activeCue: EbookAlignmentCue
    ): { painted: boolean; isOffPage: boolean } => {
      const contents = view.renderer?.getContents?.() ?? [];
      const matching = contents.find((c) => c.index === activeCue.spineIndex && c.doc);
      if (!matching?.doc) return { painted: false, isOffPage: true };
      const doc = matching.doc;
      const range = resolveCueDomRange(doc, activeCue);
      if (!range) return { painted: false, isOffPage: false };

      const win = doc.defaultView as
        | (Window & {
            CSS?: { highlights?: Map<string, unknown> };
            Highlight?: new (...ranges: Range[]) => unknown;
          })
        | null;
      if (win?.CSS?.highlights && typeof win.Highlight === 'function') {
        win.CSS.highlights.set('audiobook-read-along', new win.Highlight(range));
      }

      const rects = Array.from(range.getClientRects()).filter((r) => r.width > 1);
      const firstRect = rects[0];
      if (!firstRect) return { painted: true, isOffPage: false };

      const iframeRect = (win?.frameElement as HTMLElement | null)?.getBoundingClientRect();
      const viewRect = view.getBoundingClientRect();
      const isScrolled = readerSettings.flow === 'scrolled';

      // Precompute mid-sentence page split fraction once per painted cue (paginated mode only)
      if (!isScrolled && rects.length >= 2) {
        const secondPageIdx = rects.findIndex(
          (r) => (iframeRect?.left ?? 0) + r.left >= viewRect.right - 8
        );
        if (secondPageIdx > 0) {
          const totalWidth = rects.reduce((s, r) => s + r.width, 0) || 1;
          const firstPageWidth = rects.slice(0, secondPageIdx).reduce((s, r) => s + r.width, 0);
          midCueSplitRef.current = {
            cueId: activeCue.id,
            splitFraction: Math.max(0.15, Math.min(0.85, firstPageWidth / totalWidth)),
          };
        } else {
          midCueSplitRef.current = null;
        }
      } else {
        midCueSplitRef.current = null;
      }

      const absLeft = (iframeRect?.left ?? 0) + firstRect.left;
      const absRight = (iframeRect?.left ?? 0) + firstRect.right;
      const absTop = (iframeRect?.top ?? 0) + firstRect.top;
      const absBottom = (iframeRect?.top ?? 0) + firstRect.bottom;
      const isOffPage = isScrolled
        ? absTop < viewRect.top + 8 || absBottom > viewRect.bottom - 8
        : absLeft < viewRect.left - 8 || absRight > viewRect.right + 8;
      return { painted: true, isOffPage };
    };

    const tick = () => {
      if (cancelled) return;
      rafId = window.requestAnimationFrame(tick);

      const view = viewRef.current;
      if (!view?.renderer?.getContents) return;

      const elapsedWallSec = playerRef.current.isBuffering
        ? 0
        : (performance.now() - lastTimeSyncRef.current.perfMs) / 1000;
      const rawHighlightTime = computeHighlightTimeSec({
        baseTimeSec: lastTimeSyncRef.current.time,
        elapsedWallSec,
        playbackRate: player.playbackRate,
      });
      const highlightTime = highlightStabilizerRef.current.update(
        rawHighlightTime,
        player.playbackRate
      );

      const activeCue: EbookAlignmentCue | null = findCueAtTime(alignment.cues, highlightTime);
      if (!activeCue) {
        if (lastHighlightedCueIdRef.current !== null) {
          lastHighlightedCueIdRef.current = null;
          midCueSplitRef.current = null;
          const contents = view.renderer.getContents?.() ?? [];
          for (const content of contents) {
            const w = content.doc?.defaultView as
              | (Window & { CSS?: { highlights?: Map<string, unknown> } })
              | null;
            w?.CSS?.highlights?.delete('audiobook-read-along');
          }
        }
        return;
      }

      // Same sentence: check cached mid-sentence page split threshold
      if (activeCue.id === lastHighlightedCueIdRef.current) {
        const split = midCueSplitRef.current;
        if (
          followAudio &&
          split &&
          split.cueId === activeCue.id &&
          turnedMidCueIdRef.current !== activeCue.id &&
          typeof view.renderer.goTo === 'function'
        ) {
          const cueDur = Math.max(0.25, activeCue.endSec - activeCue.startSec);
          const cueProgress = (highlightTime - activeCue.startSec) / cueDur;
          if (cueProgress >= split.splitFraction) {
            turnedMidCueIdRef.current = activeCue.id;
            void view.renderer.goTo({
              index: activeCue.spineIndex,
              anchor: (targetDoc) => {
                const r = resolveCueDomRange(targetDoc, activeCue);
                if (!r) return null;
                const endRange = targetDoc.createRange();
                endRange.setStart(r.endContainer, r.endOffset);
                endRange.setEnd(r.endContainer, r.endOffset);
                return endRange;
              },
            });
          }
        }
        return;
      }

      lastHighlightedCueIdRef.current = activeCue.id;
      turnedMidCueIdRef.current = null;
      midCueSplitRef.current = null;

      const { painted, isOffPage } = paintHighlight(view, activeCue);
      if (followAudio && (!painted || isOffPage) && typeof view.renderer.goTo === 'function') {
        void view.renderer
          .goTo({
            index: activeCue.spineIndex,
            anchor: (targetDoc) => resolveCueDomRange(targetDoc, activeCue),
          })
          .then(() => {
            if (!cancelled && lastHighlightedCueIdRef.current === activeCue.id) {
              paintHighlight(view, activeCue);
            }
          });
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [alignment, isCurrentAudioBook, player.isPlaying, player.playbackRate, followAudio]);

  // Re-apply styles when readerSettings change (reflowable foliate views only)
  useEffect(() => {
    if (isFixedLayout) return;
    const view = viewRef.current;
    if (!view?.renderer) return;
    if (view.renderer.getAttribute('flow') !== readerSettings.flow) {
      view.renderer.setAttribute('flow', readerSettings.flow);
    }
    view.renderer.setStyles?.(buildReaderCss(readerSettings));
  }, [readerSettings, isFixedLayout]);

  // Keyboard navigation
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (tocOpen || settingsOpen) return;
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (pdfRef.current) {
          pdfRef.current.next();
          return;
        }
        const v = viewRef.current as
          | (FoliateViewElement & { goRight?: () => Promise<void> })
          | null;
        void (v?.goRight ? v.goRight() : v?.next());
      } else if (e.key === 'PageDown') {
        e.preventDefault();
        if (pdfRef.current) {
          pdfRef.current.next();
          return;
        }
        void viewRef.current?.next();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        if (pdfRef.current) {
          pdfRef.current.prev();
          return;
        }
        const v = viewRef.current as (FoliateViewElement & { goLeft?: () => Promise<void> }) | null;
        void (v?.goLeft ? v.goLeft() : v?.prev());
      } else if (e.key === 'PageUp') {
        e.preventDefault();
        if (pdfRef.current) {
          pdfRef.current.prev();
          return;
        }
        void viewRef.current?.prev();
      } else if (e.key === 'Escape') {
        setChromeVisible((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [tocOpen, settingsOpen]);

  const handleJumpToAudioPosition = useCallback(async () => {
    if (pdfRef.current && audioTargetInEbook) {
      pdfRef.current.goToFraction(audioTargetInEbook.overallFraction);
      setSyncBannerDismissed(true);
      showFeedbackSonnerToast({
        title: 'Synced to audio position',
        description: audioTargetInEbook.label,
        tone: 'success',
      });
      return;
    }
    if (!viewRef.current) return;
    try {
      const exactCue = alignment ? findCueAtTime(alignment.cues, currentAudioOverallSec) : null;
      if (exactCue && typeof viewRef.current.renderer?.goTo === 'function') {
        await viewRef.current.renderer.goTo({
          index: exactCue.spineIndex,
          anchor: (targetDoc) => resolveCueDomRange(targetDoc, exactCue),
        });
        setSyncBannerDismissed(true);
        showFeedbackSonnerToast({
          title: 'Synced to exact sentence',
          description: exactCue.text.slice(0, 72),
          tone: 'success',
        });
        return;
      }
      if (!audioTargetInEbook) return;
      if (
        audioTargetInEbook.method === 'chapter' &&
        audioTargetInEbook.epubHref &&
        (audioTargetInEbook.chapterFraction ?? 0) <= 0.05
      ) {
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
  }, [alignment, currentAudioOverallSec, audioTargetInEbook]);

  // Auto-sync on open when user enabled Forward Auto or Always Auto
  useEffect(() => {
    if (readerSettings.autoSync === 'off') return;
    if (loading || !hasAudioTracks || !readingPos || !audioTargetInEbook) return;
    if (autoJumpedOnOpenRef.current) return;
    if (!showSyncBanner) return;

    const audioAhead = audioTargetInEbook.overallFraction > readingPos.fraction + 0.005;
    if (readerSettings.autoSync === 'forward' && !audioAhead) {
      autoJumpedOnOpenRef.current = true;
      return;
    }

    autoJumpedOnOpenRef.current = true;
    void handleJumpToAudioPosition();
  }, [
    audioTargetInEbook,
    handleJumpToAudioPosition,
    hasAudioTracks,
    loading,
    readerSettings.autoSync,
    readingPos,
    showSyncBanner,
  ]);

  const handleToggleFollowAudio = useCallback(() => {
    const next = !followAudio;
    setFollowAudio(next);
    showFeedbackSonnerToast({
      id: 'ebook-follow-audio',
      title: next ? 'Follow Audio on' : 'Follow Audio off',
      description: next
        ? 'Pages will turn automatically to follow the spoken sentence during playback.'
        : 'Pages stay where you leave them so you can browse freely while listening.',
      tone: next ? 'success' : 'info',
    });
  }, [followAudio]);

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
      player.updatePreferences({ readerSettings: next });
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

  const handleCycleFooterMode = useCallback(() => {
    setFooterMode((prev) => {
      const next = nextReaderFooterMode(prev);
      saveReaderFooterMode(next);
      return next;
    });
  }, []);

  const safeFraction = readingPos && Number.isFinite(readingPos.fraction) ? readingPos.fraction : 0;
  const percentText = `${Math.round(safeFraction * 100)}%`;
  const chapterText = readingPos?.chapterTitle ?? book?.title ?? 'Reader';
  const effectivePageInfo: ReaderPageInfo = pageInfo ?? {
    bookPage: null,
    bookTotalPages: null,
    chapterPage: null,
    chapterTotalPages: null,
    printPageLabel: null,
    percent: Math.round(safeFraction * 100),
  };
  const chromePageSummary = formatChromePageSummary(effectivePageInfo);
  const chapterPageSuffix =
    effectivePageInfo.chapterPage !== null && effectivePageInfo.chapterTotalPages !== null
      ? ` · Page ${effectivePageInfo.chapterPage} of ${effectivePageInfo.chapterTotalPages}`
      : '';
  const readingFooter = formatReaderFooter(
    effectivePageInfo,
    readingPos?.chapterTitle ?? null,
    footerMode
  );
  const readerPalette = useMemo(
    () => getReaderThemePalette(readerSettings.themeMode),
    [readerSettings.themeMode]
  );

  return (
    <div
      data-ptr-ignore="true"
      className="fixed inset-0 z-50 flex flex-col bg-stone-950 text-stone-100"
      style={{
        backgroundColor: !error ? readerPalette.bg : undefined,
        paddingTop: 'var(--safe-inset-top, 0px)',
        paddingBottom:
          'max(var(--native-bottom-chrome-height, 0px), var(--safe-inset-bottom, 0px))',
      }}
    >
      {/* Fixed-height reader canvas + overlay chrome so toggling controls never resizes or reflows text */}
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
                {chapterText}
                {chapterPageSuffix} · {percentText}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {book && book.ebooks.length > 1 && activeEbook && (
              <button
                type="button"
                onClick={() => setSwitcherOpen(true)}
                aria-label="Switch ebook file"
                title={`Switch ebook (${book.ebooks.length} files)`}
                className="inline-flex h-9 items-center gap-1.5 rounded-full border border-stone-800 bg-stone-900 px-3 text-xs font-semibold text-stone-200 hover:border-amber-500/40 hover:text-amber-300"
              >
                <BookOpen className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                <span>{getEbookFormatLabel(activeEbook)}</span>
                <span className="rounded-full bg-stone-800 px-1.5 py-0.5 text-[10px] text-stone-300">
                  {book.ebooks.length}
                </span>
              </button>
            )}
            {alignment && (
              <button
                type="button"
                onClick={handleToggleFollowAudio}
                aria-pressed={followAudio}
                aria-label={followAudio ? 'Follow Audio on' : 'Follow Audio off'}
                title={
                  followAudio
                    ? 'Auto-following audio highlights (click to pause following)'
                    : 'Click to follow audio highlights automatically'
                }
                className={`inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition ${
                  followAudio
                    ? 'border-amber-500/45 bg-amber-500/15 text-amber-300'
                    : 'border-stone-800 bg-stone-900 text-stone-400 hover:text-stone-200'
                }`}
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{followAudio ? 'Following' : 'Follow'}</span>
              </button>
            )}
            {hasAudioTracks && readingPos && audioTimeline && (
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

        {/* Non-overlapping Coarse Audio Sync Banner */}
        {showSyncBanner && audioTargetInEbook && (
          <div
            className={`theme-toolbar-shadow relative z-20 mx-auto flex w-[calc(100%-1.5rem)] max-w-xl shrink-0 items-center justify-between gap-2 rounded-2xl border border-amber-500/30 bg-stone-900/95 px-3.5 py-2 text-xs backdrop-blur-md transition-[margin] duration-150 ${
              chromeVisible ? 'mt-16 mb-1' : 'mt-2 mb-1'
            }`}
          >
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

        {/* Main Ebook Viewport */}
        <div className="relative min-h-0 flex-1 overflow-hidden pt-7">
          {loading && (
            <div className="absolute inset-0 z-10 flex items-center justify-center bg-stone-950/90 text-sm text-stone-400">
              Loading ebook…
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

          {pdfBlob && activeEbook ? (
            <PdfReaderView
              ref={pdfRef}
              blob={pdfBlob}
              initialCfi={
                !activeEbook.readingProgress?.ebookSha256 ||
                activeEbook.readingProgress.ebookSha256 === activeEbook.sha256
                  ? activeEbook.readingProgress?.cfi
                  : null
              }
              initialFraction={activeEbook.readingProgress?.fraction ?? null}
              darkMode={readerSettings.themeMode === 'dark'}
              onChaptersLoaded={(chapters) => setEpubStructure({ chapters })}
              onProgressChange={(payload) => {
                const snap: ReadingPositionSnapshot = {
                  cfi: payload.cfi,
                  fraction: payload.fraction,
                  chapterIndex: payload.chapterIndex,
                  chapterTitle: payload.chapterTitle,
                  chapterFraction: null,
                };
                setReadingPos(snap);
                setPageInfo(payload.pageInfo);
                persistReadingProgress(activeEbook.id, snap, activeEbook.sha256);
              }}
              onCenterTap={() => setChromeVisible((v) => !v)}
              onError={(msg) => setError(msg)}
            />
          ) : (
            <div ref={containerRef} className="h-full w-full" />
          )}
        </div>

        {/* Subtle Always-On Reading Footer (always reserves h-7 so viewport never resizes) */}
        {!error && !loading ? (
          <button
            type="button"
            onClick={handleCycleFooterMode}
            tabIndex={chromeVisible ? -1 : 0}
            aria-hidden={chromeVisible}
            aria-label={
              readingFooter
                ? `Reading progress: ${[readingFooter.left, readingFooter.right].filter(Boolean).join(', ')}. Tap to change display.`
                : 'Reading footer hidden. Tap to show page numbers.'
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
              <span className="sr-only">Show page numbers</span>
            )}
          </button>
        ) : (
          <div
            aria-hidden="true"
            className="h-7 w-full shrink-0"
            style={{ backgroundColor: !error ? readerPalette.bg : undefined }}
          />
        )}

        {/* Bottom Reader Controls & Quick Audio Strip (overlay) */}
        {!error && (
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
                onClick={() => {
                  if (pdfRef.current) pdfRef.current.prev();
                  else void viewRef.current?.prev();
                }}
                aria-label="Previous page"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full text-stone-300 hover:bg-stone-800 hover:text-stone-100"
              >
                <ChevronLeft className="h-5 w-5" />
              </button>
              <span className="min-w-[3.2rem] px-1 text-center text-xs font-medium tabular-nums text-stone-400">
                {chromePageSummary}
              </span>
              <button
                type="button"
                onClick={() => {
                  if (pdfRef.current) pdfRef.current.next();
                  else void viewRef.current?.next();
                }}
                aria-label="Next page"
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
            )}
          </footer>
        )}
      </div>

      <ReaderTocModal
        isOpen={tocOpen}
        chapters={epubStructure.chapters}
        activeChapterIndex={readingPos?.chapterIndex ?? null}
        matchedAudioChapterIndexes={matchedAudioChapterIndexes}
        onSelectChapter={(ch) => {
          if (pdfRef.current) {
            const pdfPage = parsePdfPageFromCfi(ch.href);
            if (pdfPage !== null) {
              pdfRef.current.goToPage(pdfPage);
            } else {
              pdfRef.current.goToFraction(ch.startFraction);
            }
            return;
          }
          const target = ch.href || ch.spineIndex;
          if (target !== undefined) {
            void viewRef.current?.goTo(target);
          } else {
            void viewRef.current?.goTo({ fraction: ch.startFraction });
          }
        }}
        onClose={handleCloseToc}
      />

      <ReaderSettingsModal
        isOpen={settingsOpen}
        value={readerSettings}
        hasAudio={hasAudioTracks}
        isFixedLayout={isFixedLayout}
        onChange={handleUpdateSettings}
        onClose={handleCloseSettings}
      />

      {switcherOpen && book && book.ebooks.length > 1 && (
        <Modal
          onClose={handleCloseSwitcher}
          ariaLabel="Switch Ebook"
          variant="sheet"
          backdropClassName="animate-backdrop-in"
          panelClassName="animate-modal-in max-w-md rounded-t-2xl sm:rounded-2xl border border-stone-800 bg-stone-900 theme-sheet-shadow"
        >
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-stone-800 px-5 py-3.5">
            <div>
              <h2 className="text-sm font-semibold text-stone-100">Switch Ebook</h2>
              <p className="mt-0.5 text-xs text-stone-400">
                Reading progress is saved separately for each file.
              </p>
            </div>
            <button
              type="button"
              onClick={handleCloseSwitcher}
              aria-label="Close ebook switcher"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full text-stone-400 hover:bg-stone-800 hover:text-stone-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-4">
            {book.ebooks.map((eb) => {
              const isActive = eb.id === activeEbook?.id;
              const rpPct =
                eb.readingProgress && eb.readingProgress.fraction > 0
                  ? Math.min(100, Math.max(1, Math.round(eb.readingProgress.fraction * 100)))
                  : 0;
              return (
                <button
                  key={eb.id}
                  type="button"
                  onClick={() => {
                    handleCloseSwitcher();
                    if (isActive) return;
                    flushReadingProgress();
                    void navigate(`/books/${book.id}/read/${eb.id}`);
                  }}
                  className={`flex w-full cursor-pointer items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition ${
                    isActive
                      ? 'border-amber-500/60 bg-amber-500/10'
                      : 'border-stone-800 bg-stone-950/60 hover:border-stone-700 hover:bg-stone-900'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-xs font-semibold text-stone-100">
                        {eb.label || eb.filename}
                      </span>
                      <span className="rounded-md bg-stone-800 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-stone-300">
                        {getEbookFormatLabel(eb)}
                      </span>
                      {eb.isPrimary && (
                        <span className="rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
                          Primary
                        </span>
                      )}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-stone-400">
                      {eb.label && <span className="truncate">{eb.filename}</span>}
                      <span>{formatBytes(eb.sizeBytes)}</span>
                      {rpPct > 0 && <span className="text-amber-300">{rpPct}% read</span>}
                    </div>
                  </div>
                  {isActive && <Check className="h-4 w-4 shrink-0 text-amber-400" />}
                </button>
              );
            })}
          </div>
        </Modal>
      )}
    </div>
  );
}
