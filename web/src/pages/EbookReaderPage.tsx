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
  Sparkles,
  X,
} from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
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
  computeHighlightTimeSec,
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
  type EpubChapterEntry,
  type EpubStructure,
  hasMeaningfulSyncDrift,
  matchEbookAndAudioChapters,
  type ReadingPositionSnapshot,
} from '../lib/ebook-sync';
import { hideNativeNavState, isNativeAndroid } from '../lib/native-bridge';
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
  book?: {
    toc?: FoliateTocItem[];
    sections?: Array<{ size?: number; id?: string }>;
    resolveHref?: (href: string) => { index: number; anchor?: (doc: Document) => unknown } | null;
  };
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
  const queryClient = useQueryClient();

  const player = usePlayerShallow((s) => ({
    book: s.book,
    isPlaying: s.isPlaying,
    playbackRate: s.playbackRate,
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
  const [pageInfo, setPageInfo] = useState<ReaderPageInfo | null>(null);
  const [footerMode, setFooterMode] = useState<ReaderFooterMode>(() => loadReaderFooterMode());
  const [readerSettings, setReaderSettings] =
    useState<ReaderSettingsValue>(DEFAULT_READER_SETTINGS);
  const [alignment, setAlignment] = useState<EbookAlignmentMapV1 | null>(null);
  const [followAudio, setFollowAudio] = useState(true);
  const lastTimeSyncRef = useRef<{ time: number; perfMs: number }>({
    time: usePlayerTimeStore.getState().overallTime,
    perfMs: typeof performance !== 'undefined' ? performance.now() : 0,
  });

  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<FoliateViewElement | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingSaveRef = useRef<{ snap: ReadingPositionSnapshot; sha256: string | null } | null>(
    null
  );
  const autoJumpedOnOpenRef = useRef(false);
  const alignmentRef = useRef<EbookAlignmentMapV1 | null>(null);
  const lastHighlightedCueIdRef = useRef<number | null>(null);
  const turnedMidCueIdRef = useRef<number | null>(null);
  const midCueSplitRef = useRef<{ cueId: number; splitFraction: number } | null>(null);
  const playerRef = useRef(player);
  alignmentRef.current = alignment;
  playerRef.current = player;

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
    const { snap, sha256 } = pendingSaveRef.current;
    pendingSaveRef.current = null;
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const updatedAt = new Date().toISOString();
    // Optimistically update cached BookDetail so BookDetailPage shows the new % immediately on Back
    queryClient.setQueriesData<BookDetail>(
      { queryKey: queryKeys.books.detailPrefix(bookId) },
      (prev) =>
        prev
          ? {
              ...prev,
              readingProgress: {
                bookId,
                cfi: snap.cfi,
                fraction: snap.fraction,
                chapterIndex: snap.chapterIndex,
                chapterTitle: snap.chapterTitle,
                chapterFraction: snap.chapterFraction,
                ebookSha256: sha256,
                clientUpdatedAt: updatedAt,
                serverUpdatedAt: updatedAt,
              },
            }
          : prev
    );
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
      .then(() => {
        void queryClient.invalidateQueries({ queryKey: queryKeys.books.detailPrefix(bookId) });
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
  }, [bookId, queryClient]);

  const persistReadingProgress = useCallback(
    (snap: ReadingPositionSnapshot, sha256: string | null) => {
      if (!bookId) return;
      pendingSaveRef.current = { snap, sha256 };
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(() => {
        flushReadingProgress();
      }, 900);
    },
    [bookId, flushReadingProgress]
  );

  // Mount & initialize foliate-js view
  useEffect(() => {
    if (!book?.ebook || !containerRef.current) return;
    let cancelled = false;
    const ebookMeta = book.ebook;
    const cleanupFns: Array<() => void> = [];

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
          persistReadingProgress(snap, ebookMeta.sha256);
        };

        let swipeController: FoliateSwipeController | null = null;
        if (view.renderer) {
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
            if (swipeController?.wasRecentDrag()) return;
            const targetEl = clickEv.target as HTMLElement | null;
            if (targetEl?.closest('a, button, input')) return;
            const hasSelection = Boolean(doc.defaultView?.getSelection()?.toString()?.trim());
            tapController.handleTap(clickEv.clientX, clickEv.clientY, hasSelection);
          });
        });

        // Apply initial styles, smooth page-turn animation, and flow
        view.renderer?.setAttribute('animated', '');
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
      for (const cleanup of cleanupFns) cleanup();
      flushReadingProgress();
      try {
        viewRef.current?.close();
      } catch {
        // ignore close errors
      }
      viewRef.current = null;
    };
  }, [book?.id, book?.ebook?.sha256]);

  // Load or fetch sentence-level alignment map when available
  useEffect(() => {
    const alignSummary = book?.ebook?.alignment;
    if (!book?.id || !book.ebook || alignSummary?.status !== 'ready') {
      setAlignment(null);
      return;
    }
    let cancelled = false;
    const versionId = alignSummary.versionId;
    const expectedSha = book.ebook.sha256;
    const expectedUpdatedAt = alignSummary.updatedAt;

    void (async () => {
      try {
        const cached = await getOfflineEbookAlignment(book.id, versionId);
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
          `/api/books/${book.id}/ebook/alignment?versionId=${encodeURIComponent(versionId)}`,
          { credentials: 'include' }
        );
        if (!res.ok) return;
        const raw = await res.text();
        const parsed = JSON.parse(raw) as EbookAlignmentMapV1;
        if (!cancelled && parsed?.version === 1 && Array.isArray(parsed.cues)) {
          setAlignment(parsed);
          void saveOfflineEbookAlignment(book.id, versionId, expectedSha, raw, expectedUpdatedAt);
        }
      } catch {
        // Alignment is optional; coarse sync remains available
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [book?.id, book?.ebook?.sha256, book?.ebook?.alignment?.updatedAt]);

  // Reset last cue when playback pauses so resuming always re-highlights & syncs page
  useEffect(() => {
    if (!player.isPlaying) {
      lastHighlightedCueIdRef.current = null;
      turnedMidCueIdRef.current = null;
      midCueSplitRef.current = null;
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

      // Precompute mid-sentence page split fraction once per painted cue
      if (rects.length >= 2) {
        const firstLeft = firstRect.left;
        const secondPageIdx = rects.findIndex((r) => r.left - firstLeft > 80);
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

      const iframeRect = (win?.frameElement as HTMLElement | null)?.getBoundingClientRect();
      const viewRect = view.getBoundingClientRect();
      const absLeft = (iframeRect?.left ?? 0) + firstRect.left;
      const absRight = (iframeRect?.left ?? 0) + firstRect.right;
      const isOffPage = absLeft < viewRect.left - 8 || absRight > viewRect.right + 8;
      return { painted: true, isOffPage };
    };

    const tick = () => {
      if (cancelled) return;
      rafId = window.requestAnimationFrame(tick);

      const view = viewRef.current;
      if (!view?.renderer?.getContents) return;

      const elapsedWallSec = (performance.now() - lastTimeSyncRef.current.perfMs) / 1000;
      const highlightTime = computeHighlightTimeSec({
        baseTimeSec: lastTimeSyncRef.current.time,
        elapsedWallSec,
        playbackRate: player.playbackRate,
      });

      const activeCue: EbookAlignmentCue | null = findCueAtTime(alignment.cues, highlightTime);
      if (!activeCue) return;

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
  }, [alignment, currentAudioOverallSec, audioTargetInEbook]);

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
          className={`absolute inset-x-0 top-0 z-20 flex items-center justify-between gap-2 border-b border-stone-800/80 bg-stone-950/95 px-3 py-2.5 shadow-lg backdrop-blur-md transition-all duration-150 ${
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

        {/* Floating Coarse Audio Sync Banner (overlay) */}
        {showSyncBanner && audioTargetInEbook && (
          <div
            className={`absolute inset-x-0 z-20 mx-auto flex w-[calc(100%-1.5rem)] max-w-xl items-center justify-between gap-2 rounded-2xl border border-amber-500/30 bg-stone-900/95 px-3.5 py-2 text-xs shadow-lg backdrop-blur-md transition-[top] duration-150 ${
              chromeVisible ? 'top-16' : 'top-2'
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

        {/* Main EPUB Viewport (constant height; pt-7 mirrors the h-7 reading footer so top/bottom margins stay symmetric and the ~57px overlay header clears foliate's 48px default margin) */}
        <div className="relative min-h-0 flex-1 overflow-hidden pt-7">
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
                onClick={() => void viewRef.current?.prev()}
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
      </div>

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
