import { ChevronLeft, ChevronRight, Maximize2, ZoomIn, ZoomOut } from 'lucide-react';
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { EpubChapterEntry } from '../../lib/ebook-sync';
import type { ReaderPageInfo } from '../../lib/ebook-page-info';
import { classifyReaderTapZone } from '../../lib/ebook-swipe';

export interface PdfReaderProgressPayload {
  page: number;
  numPages: number;
  fraction: number;
  cfi: string;
  chapterIndex: number | null;
  chapterTitle: string | null;
  pageInfo: ReaderPageInfo;
}

export interface PdfReaderHandle {
  goToPage: (page: number) => void;
  goToFraction: (fraction: number) => void;
  prev: () => void;
  next: () => void;
}

interface PdfReaderViewProps {
  blob: Blob;
  initialCfi?: string | null;
  initialFraction?: number | null;
  darkMode?: boolean;
  compact?: boolean;
  onChaptersLoaded?: (chapters: EpubChapterEntry[]) => void;
  onProgressChange?: (payload: PdfReaderProgressPayload) => void;
  onCenterTap?: () => void;
  onError?: (message: string) => void;
}

type PdfFitMode = 'width' | 'page' | 'custom';

export function parsePdfPageFromCfi(cfi: string | null | undefined): number | null {
  if (!cfi) return null;
  const m = cfi.match(/^pdf:page=(\d+)$/i);
  if (!m?.[1]) return null;
  const n = Number.parseInt(m[1], 10);
  return Number.isFinite(n) && n >= 1 ? n : null;
}

interface PdfJsDocument {
  numPages: number;
  getPage: (pageNumber: number) => Promise<PdfJsPage>;
  getOutline: () => Promise<PdfOutlineNode[] | null>;
  getDestination: (id: string) => Promise<unknown[] | null>;
  getPageIndex: (ref: unknown) => Promise<number>;
  destroy: () => Promise<void> | void;
}

interface PdfJsPage {
  getViewport: (params: { scale: number }) => { width: number; height: number };
  render: (params: {
    canvasContext: CanvasRenderingContext2D;
    viewport: { width: number; height: number };
    transform?: number[];
  }) => { promise: Promise<void>; cancel: () => void };
}

interface PdfOutlineNode {
  title?: string;
  dest?: string | unknown[] | null;
  items?: PdfOutlineNode[];
}

export const PdfReaderView = forwardRef<PdfReaderHandle, PdfReaderViewProps>(function PdfReaderView(
  {
    blob,
    initialCfi,
    initialFraction,
    darkMode = false,
    compact = false,
    onChaptersLoaded,
    onProgressChange,
    onCenterTap,
    onError,
  },
  ref
) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pdfDocRef = useRef<PdfJsDocument | null>(null);
  const renderTaskRef = useRef<{ cancel: () => void } | null>(null);
  const touchStartRef = useRef<{ x: number; y: number; time: number } | null>(null);

  const [numPages, setNumPages] = useState(0);
  const [page, setPage] = useState(1);
  const [fitMode, setFitMode] = useState<PdfFitMode>('width');
  const [zoom, setZoom] = useState(1);
  const [loadingDoc, setLoadingDoc] = useState(true);
  const [containerSize, setContainerSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });

  const chaptersRef = useRef<EpubChapterEntry[]>([]);
  const onChaptersLoadedRef = useRef(onChaptersLoaded);
  const onProgressChangeRef = useRef(onProgressChange);
  const onCenterTapRef = useRef(onCenterTap);
  const onErrorRef = useRef(onError);
  onChaptersLoadedRef.current = onChaptersLoaded;
  onProgressChangeRef.current = onProgressChange;
  onCenterTapRef.current = onCenterTap;
  onErrorRef.current = onError;

  const goToPage = useCallback(
    (target: number) => {
      setPage((prev) => {
        const total = pdfDocRef.current?.numPages ?? numPages;
        if (total <= 0) return prev;
        return Math.max(1, Math.min(total, Math.round(target)));
      });
    },
    [numPages]
  );

  const goToFraction = useCallback(
    (fraction: number) => {
      const total = pdfDocRef.current?.numPages ?? numPages;
      if (total <= 0) return;
      const clamped = Math.max(0, Math.min(1, fraction));
      const target = Math.max(1, Math.min(total, Math.round(clamped * (total - 1)) + 1));
      setPage(target);
    },
    [numPages]
  );

  const prevPage = useCallback(() => {
    setPage((p) => Math.max(1, p - 1));
  }, []);

  const nextPage = useCallback(() => {
    setPage((p) => {
      const total = pdfDocRef.current?.numPages ?? numPages;
      return total > 0 ? Math.min(total, p + 1) : p;
    });
  }, [numPages]);

  useImperativeHandle(
    ref,
    () => ({
      goToPage,
      goToFraction,
      prev: prevPage,
      next: nextPage,
    }),
    [goToPage, goToFraction, prevPage, nextPage]
  );

  // Track viewport container dimensions for responsive fit-width / fit-page rendering
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const update = () => {
      setContainerSize({ width: el.clientWidth, height: el.clientHeight });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Load PDF document lazily via pdfjs-dist
  useEffect(() => {
    let cancelled = false;
    let loadedDoc: PdfJsDocument | null = null;
    setLoadingDoc(true);

    void (async () => {
      try {
        const pdfjs = await import('pdfjs-dist');
        if (!pdfjs.GlobalWorkerOptions.workerSrc) {
          pdfjs.GlobalWorkerOptions.workerSrc = new URL(
            'pdfjs-dist/build/pdf.worker.min.mjs',
            import.meta.url
          ).toString();
        }

        const arrayBuf = await blob.arrayBuffer();
        if (cancelled) return;

        const loadingTask = pdfjs.getDocument({ data: new Uint8Array(arrayBuf) });
        const doc = (await loadingTask.promise) as unknown as PdfJsDocument;
        if (cancelled) {
          void doc.destroy();
          return;
        }
        loadedDoc = doc;
        pdfDocRef.current = doc;
        setNumPages(doc.numPages);

        // Extract PDF outline into EpubChapterEntry[] for ReaderTocModal
        const outlineEntries: EpubChapterEntry[] = [];
        try {
          const outline = await doc.getOutline();
          const resolveDestPage = async (dest: string | unknown[] | null | undefined) => {
            try {
              const resolved = typeof dest === 'string' ? await doc.getDestination(dest) : dest;
              if (Array.isArray(resolved) && resolved[0]) {
                const idx = await doc.getPageIndex(resolved[0]);
                return idx + 1;
              }
            } catch {
              // ignore unresolvable outline destination
            }
            return null;
          };
          const walk = async (nodes: PdfOutlineNode[]) => {
            for (const node of nodes) {
              if (cancelled) return;
              const title = node.title?.trim();
              const pageNum = await resolveDestPage(node.dest);
              if (title && pageNum !== null) {
                const startFraction = doc.numPages > 1 ? (pageNum - 1) / (doc.numPages - 1) : 0;
                outlineEntries.push({
                  index: outlineEntries.length,
                  title,
                  href: `pdf:page=${pageNum}`,
                  spineIndex: pageNum - 1,
                  startFraction,
                  endFraction: startFraction,
                });
              }
              if (node.items && node.items.length > 0) {
                await walk(node.items);
              }
            }
          };
          if (outline && outline.length > 0) {
            await walk(outline);
          }
        } catch {
          // Outline is optional
        }

        if (cancelled) return;
        for (let i = 0; i < outlineEntries.length; i++) {
          outlineEntries[i]!.endFraction =
            i + 1 < outlineEntries.length ? outlineEntries[i + 1]!.startFraction : 1;
        }
        chaptersRef.current = outlineEntries;
        onChaptersLoadedRef.current?.(outlineEntries);

        // Restore saved page from CFI or fraction
        const savedPage = parsePdfPageFromCfi(initialCfi);
        if (savedPage !== null) {
          setPage(Math.max(1, Math.min(doc.numPages, savedPage)));
        } else if (typeof initialFraction === 'number' && initialFraction > 0) {
          setPage(
            Math.max(
              1,
              Math.min(doc.numPages, Math.round(initialFraction * (doc.numPages - 1)) + 1)
            )
          );
        } else {
          setPage(1);
        }

        setLoadingDoc(false);
      } catch (err) {
        if (cancelled) return;
        setLoadingDoc(false);
        onErrorRef.current?.(err instanceof Error ? err.message : 'Failed to open PDF document.');
      }
    })();

    return () => {
      cancelled = true;
      renderTaskRef.current?.cancel();
      renderTaskRef.current = null;
      pdfDocRef.current = null;
      if (loadedDoc) {
        void loadedDoc.destroy();
      }
    };
  }, [blob]);

  // Render current page onto canvas
  useEffect(() => {
    const doc = pdfDocRef.current;
    const canvas = canvasRef.current;
    if (!doc || !canvas || numPages <= 0 || loadingDoc) return;

    let cancelled = false;
    renderTaskRef.current?.cancel();

    void (async () => {
      try {
        const pdfPage = await doc.getPage(page);
        if (cancelled) return;

        const baseViewport = pdfPage.getViewport({ scale: 1 });
        const availW = Math.max(240, (containerSize.width || window.innerWidth) - 24);
        const availH = Math.max(240, (containerSize.height || window.innerHeight) - 24);

        let scale = zoom;
        if (fitMode === 'width') {
          scale = availW / baseViewport.width;
        } else if (fitMode === 'page') {
          scale = Math.min(availW / baseViewport.width, availH / baseViewport.height);
        }
        scale = Math.max(0.4, Math.min(4, scale));

        const viewport = pdfPage.getViewport({ scale });
        const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, canvas.width, canvas.height);

        const renderTask = pdfPage.render({
          canvasContext: ctx,
          viewport,
          transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
        });
        renderTaskRef.current = renderTask;
        await renderTask.promise;

        if (!cancelled && scrollContainerRef.current) {
          scrollContainerRef.current.scrollTop = 0;
        }
      } catch (err) {
        if (cancelled) return;
        const name = (err as { name?: string } | null)?.name;
        if (name === 'RenderingCancelledException') return;
      }
    })();

    return () => {
      cancelled = true;
      renderTaskRef.current?.cancel();
    };
  }, [page, numPages, loadingDoc, fitMode, zoom, containerSize.width, containerSize.height]);

  // Report reading progress whenever page changes
  useEffect(() => {
    if (numPages <= 0 || loadingDoc) return;
    const fraction = numPages > 1 ? (page - 1) / (numPages - 1) : 1;
    const chapters = chaptersRef.current;
    let matchedChapter: EpubChapterEntry | null = null;
    for (const ch of chapters) {
      if (typeof ch.spineIndex === 'number' && ch.spineIndex <= page - 1) matchedChapter = ch;
      else if (typeof ch.spineIndex === 'number') break;
    }
    onProgressChangeRef.current?.({
      page,
      numPages,
      fraction,
      cfi: `pdf:page=${page}`,
      chapterIndex: matchedChapter ? matchedChapter.index : page - 1,
      chapterTitle: matchedChapter ? matchedChapter.title : `Page ${page} of ${numPages}`,
      pageInfo: {
        bookPage: page,
        bookTotalPages: numPages,
        chapterPage: null,
        chapterTotalPages: null,
        printPageLabel: `${page}`,
        percent: Math.round(fraction * 100),
      },
    });
  }, [page, numPages, loadingDoc]);

  const handleContainerClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, input, a')) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const zone = classifyReaderTapZone(e.clientX - rect.left, rect.width);
    if (zone === 'prev') {
      prevPage();
    } else if (zone === 'next') {
      nextPage();
    } else {
      onCenterTapRef.current?.();
    }
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length !== 1) return;
    const t = e.touches[0]!;
    touchStartRef.current = { x: t.clientX, y: t.clientY, time: Date.now() };
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    if (!start || e.changedTouches.length !== 1) return;
    const t = e.changedTouches[0]!;
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.5 && Date.now() - start.time < 500) {
      if (dx < 0) nextPage();
      else prevPage();
    }
  };

  const { t } = useTranslation('book');
  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden">
      {/* Compact floating zoom & page toolbar */}
      <div
        className={`flex shrink-0 items-center justify-between gap-2 border-b border-stone-800/70 bg-stone-950/90 px-3 ${
          compact ? 'py-1.5' : 'py-2'
        } text-xs text-stone-300`}
      >
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={prevPage}
            disabled={page <= 1}
            aria-label={t('reader.pdfPrevPage')}
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-stone-800 text-stone-300 transition hover:bg-stone-800 disabled:opacity-40"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span className="min-w-[4.5rem] text-center font-medium tabular-nums">
            {numPages > 0 ? `${page} / ${numPages}` : '—'}
          </span>
          <button
            type="button"
            onClick={nextPage}
            disabled={numPages <= 0 || page >= numPages}
            aria-label={t('reader.pdfNextPage')}
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-stone-800 text-stone-300 transition hover:bg-stone-800 disabled:opacity-40"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              setFitMode('custom');
              setZoom((z) => Math.max(0.5, Math.round((z - 0.15) * 100) / 100));
            }}
            aria-label={t('reader.pdfZoomOut')}
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-stone-800 text-stone-300 transition hover:bg-stone-800"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setFitMode((m) => (m === 'width' ? 'page' : 'width'))}
            title={
              fitMode === 'width' ? t('reader.pdfSwitchToFitPage') : t('reader.pdfSwitchToFitWidth')
            }
            className="inline-flex h-7 items-center gap-1 rounded-lg border border-stone-800 px-2 text-[11px] font-medium text-stone-300 transition hover:bg-stone-800"
          >
            <Maximize2 className="h-3 w-3" />
            {fitMode === 'width'
              ? t('reader.pdfFitWidth')
              : fitMode === 'page'
                ? t('reader.pdfFitPage')
                : `${Math.round(zoom * 100)}%`}
          </button>
          <button
            type="button"
            onClick={() => {
              setFitMode('custom');
              setZoom((z) => Math.min(3, Math.round((z + 0.15) * 100) / 100));
            }}
            aria-label={t('reader.pdfZoomIn')}
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-stone-800 text-stone-300 transition hover:bg-stone-800"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Scrollable canvas stage */}
      <div
        ref={scrollContainerRef}
        onClick={handleContainerClick}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        className="flex min-h-0 flex-1 items-start justify-center overflow-auto p-3"
      >
        <canvas
          ref={canvasRef}
          className={`rounded shadow-lg transition ${
            darkMode ? 'brightness-90 contrast-90 invert hue-rotate-180' : ''
          }`}
        />
      </div>
    </div>
  );
});
