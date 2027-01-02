import { AlertTriangle, BookOpen, ChevronLeft, ChevronRight, List, Loader2, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  getEbookMimeType,
  isFixedLayoutFormat,
  isPdfEbook,
  normalizeFilenameForFoliate,
} from '../../lib/ebook-formats';
import {
  attachFoliateSwipeController,
  classifyReaderTapZone,
  type FoliateSwipeController,
  type FoliateSwipeRenderer,
} from '../../lib/ebook-swipe';
import type { EpubChapterEntry } from '../../lib/ebook-sync';
import { buildEpubChapters, type FoliateBookLike } from '../../lib/ebook-toc';
import { openSanitizedFoliateBook } from '../../lib/foliate-safe-open';
import { parsePdfPageFromCfi, type PdfReaderHandle, PdfReaderView } from '../reader/PdfReaderView';
import { ReaderTocModal } from '../reader/ReaderTocModal';
import { Modal } from '../ui/Modal';

interface FoliateRelocateDetail {
  fraction?: number;
  index?: number;
  tocItem?: { label?: string; href?: string };
  section?: { current?: number; total?: number };
}

interface FoliatePreviewElement extends HTMLElement {
  open: (file: File | object) => Promise<void>;
  init: (opts?: { lastLocation?: string; showTextStart?: boolean }) => Promise<void>;
  goTo: (target: string | number | { fraction: number }) => Promise<void>;
  prev: (distance?: number) => Promise<void>;
  next: (distance?: number) => Promise<void>;
  close: () => void;
  book?: FoliateBookLike & { destroy?: () => void };
  renderer?: HTMLElement &
    FoliateSwipeRenderer & {
      setStyles?: (css: string) => void;
      setAttribute: (name: string, value: string) => void;
    };
}

function buildPreviewReaderCss(): string {
  const rootStyle =
    typeof document !== 'undefined' ? getComputedStyle(document.documentElement) : null;
  const appBg = rootStyle?.getPropertyValue('--theme-bg').trim() || '#0c0a09';
  const appFg = rootStyle?.getPropertyValue('--theme-fg').trim() || '#f5f5f4';
  const appAccent = rootStyle?.getPropertyValue('--theme-accent').trim() || '#fbbf24';

  return `
    html, body {
      background: ${appBg} !important;
      color: ${appFg} !important;
      font-size: 100% !important;
      line-height: 1.55 !important;
      touch-action: manipulation;
    }
    body {
      padding-left: 6% !important;
      padding-right: 6% !important;
    }
    a, a:link, a:visited {
      color: ${appAccent} !important;
    }
    img, svg {
      max-width: 100% !important;
      height: auto !important;
    }
  `;
}

const EMPTY_AUDIO_MATCH_SET: ReadonlySet<number> = new Set();

export interface EbookPreviewModalProps {
  title: string;
  subtitle?: string | null;
  filename: string;
  ebookUrl: string | null;
  emptyMessage?: string;
  onClose: () => void;
}

export function EbookPreviewModal({
  title,
  subtitle,
  filename,
  ebookUrl,
  emptyMessage = 'No ebook file available to preview.',
  onClose,
}: EbookPreviewModalProps) {
  const [containerEl, setContainerEl] = useState<HTMLDivElement | null>(null);
  const viewRef = useRef<FoliatePreviewElement | null>(null);
  const pdfRef = useRef<PdfReaderHandle | null>(null);
  const tocOpenRef = useRef(false);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pdfBlob, setPdfBlob] = useState<Blob | null>(null);
  const [chapters, setChapters] = useState<EpubChapterEntry[]>([]);
  const [activeChapterIndex, setActiveChapterIndex] = useState<number | null>(null);
  const [activeChapterTitle, setActiveChapterTitle] = useState<string | null>(null);
  const [fraction, setFraction] = useState(0);
  const [tocOpen, setTocOpen] = useState(false);

  tocOpenRef.current = tocOpen;

  useEffect(() => {
    if (!ebookUrl) {
      setError(emptyMessage);
      setLoading(false);
      return;
    }
    const isPdf = isPdfEbook({ filename });
    if (!isPdf && !containerEl) return;

    let cancelled = false;
    const controller = new AbortController();
    const cleanupFns: Array<() => void> = [];

    setLoading(true);
    setError(null);
    setPdfBlob(null);
    setChapters([]);
    setActiveChapterIndex(null);
    setActiveChapterTitle(null);
    setFraction(0);

    void (async () => {
      try {
        const res = await fetch(ebookUrl, {
          credentials: 'include',
          signal: controller.signal,
        });
        if (!res.ok) {
          let message = `Failed to load ebook (HTTP ${res.status})`;
          try {
            const payload = (await res.json()) as { error?: string };
            if (payload?.error) message = payload.error;
          } catch {
            // ignore non-JSON error body
          }
          throw new Error(message);
        }

        const ebookBlob = await res.blob();
        if (cancelled) return;

        if (isPdf) {
          setPdfBlob(ebookBlob);
          setLoading(false);
          return;
        }

        await import('foliate-js/view.js');
        if (cancelled || !containerEl) return;

        const view = document.createElement('foliate-view') as FoliatePreviewElement;
        view.style.width = '100%';
        view.style.height = '100%';
        view.style.display = 'block';
        containerEl.innerHTML = '';
        containerEl.appendChild(view);
        viewRef.current = view;

        const ebookFile = new File([ebookBlob], normalizeFilenameForFoliate(filename), {
          type: getEbookMimeType({ filename }),
        });
        await openSanitizedFoliateBook(view, ebookFile);
        if (cancelled) {
          view.close();
          return;
        }

        const fixedLayout =
          isFixedLayoutFormat({ filename }) ||
          (view.book as { rendition?: { layout?: string } } | undefined)?.rendition?.layout ===
            'pre-paginated';

        const { chapters: builtChapters, synthesizedFromSpine } = await buildEpubChapters(
          view.book
        );
        if (cancelled) {
          view.close();
          return;
        }
        setChapters(builtChapters);

        const onRelocate = (e: Event) => {
          const detail = (e as CustomEvent<FoliateRelocateDetail>).detail;
          if (!detail) return;
          setLoading(false);
          const rawFraction =
            typeof detail.fraction === 'number' && Number.isFinite(detail.fraction)
              ? detail.fraction
              : 0;
          const clampedFraction = Math.max(0, Math.min(1, rawFraction));
          setFraction(clampedFraction);

          const tocLabel = synthesizedFromSpine ? null : (detail.tocItem?.label?.trim() ?? null);
          const tocHref = synthesizedFromSpine ? null : (detail.tocItem?.href ?? null);
          let matchedIdx = tocHref ? builtChapters.findIndex((c) => c.href === tocHref) : -1;
          const sectionIndex =
            typeof detail.index === 'number'
              ? detail.index
              : typeof detail.section?.current === 'number'
                ? detail.section.current
                : null;
          if (matchedIdx < 0 && sectionIndex !== null) {
            matchedIdx = builtChapters.findIndex((c) => c.spineIndex === sectionIndex);
          }
          if (matchedIdx < 0) {
            matchedIdx = builtChapters.findIndex(
              (c) => clampedFraction >= c.startFraction && clampedFraction <= c.endFraction
            );
          }
          const chEntry = matchedIdx >= 0 ? builtChapters[matchedIdx] : null;
          setActiveChapterIndex(chEntry ? chEntry.index : null);
          setActiveChapterTitle(tocLabel || chEntry?.title || null);
        };

        let swipeController: FoliateSwipeController | null = null;
        if (view.renderer && !fixedLayout) {
          swipeController = attachFoliateSwipeController(view.renderer);
          cleanupFns.push(() => swipeController?.dispose());
        }

        const onLoad = (ev: Event) => {
          setLoading(false);
          const loadDetail = (ev as CustomEvent<{ doc?: Document }>).detail;
          const doc = loadDetail?.doc;
          if (!doc) return;
          swipeController?.attachDocument(doc);
          const handleClick = (clickEv: MouseEvent) => {
            if (tocOpenRef.current) return;
            if (swipeController?.wasRecentDrag()) return;
            const targetEl = clickEv.target as HTMLElement | null;
            if (targetEl?.closest('a, button, input')) return;
            if (doc.defaultView?.getSelection()?.toString()?.trim()) return;
            const win = doc.defaultView;
            const iframeRect = (win?.frameElement as HTMLElement | null)?.getBoundingClientRect();
            const viewRect = view.getBoundingClientRect();
            const viewportX = (iframeRect?.left ?? 0) + clickEv.clientX - viewRect.left;
            const zone = classifyReaderTapZone(viewportX, viewRect.width);
            if (zone === 'prev') {
              void view.prev();
            } else if (zone === 'next') {
              void view.next();
            }
          };
          doc.addEventListener('click', handleClick);
          cleanupFns.push(() => doc.removeEventListener('click', handleClick));
        };

        view.addEventListener('relocate', onRelocate);
        view.addEventListener('load', onLoad);
        cleanupFns.push(() => {
          view.removeEventListener('relocate', onRelocate);
          view.removeEventListener('load', onLoad);
        });

        if (!fixedLayout) {
          view.renderer?.setAttribute('animated', '');
          view.renderer?.setAttribute('flow', 'paginated');
          view.renderer?.setStyles?.(buildPreviewReaderCss());
        }

        await view.init({ showTextStart: false });
        if (cancelled) return;
        setLoading(false);
      } catch (err) {
        if (cancelled || controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : 'Failed to open ebook preview.');
        setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
      for (const cleanup of cleanupFns) cleanup();
      try {
        viewRef.current?.book?.destroy?.();
        viewRef.current?.close();
        viewRef.current?.remove();
      } catch {
        // ignore close errors
      }
      viewRef.current = null;
    };
  }, [containerEl, ebookUrl, emptyMessage, filename]);

  const handlePrev = useCallback(() => {
    if (pdfRef.current) pdfRef.current.prev();
    else void viewRef.current?.prev();
  }, []);

  const handleNext = useCallback(() => {
    if (pdfRef.current) pdfRef.current.next();
    else void viewRef.current?.next();
  }, []);

  const handleSelectChapter = useCallback((chapter: EpubChapterEntry) => {
    if (pdfRef.current) {
      const pdfPage = parsePdfPageFromCfi(chapter.href);
      if (pdfPage !== null) pdfRef.current.goToPage(pdfPage);
      else pdfRef.current.goToFraction(chapter.startFraction);
      return;
    }
    const view = viewRef.current;
    if (!view) return;
    if (chapter.href) {
      void view.goTo(chapter.href);
    } else if (typeof chapter.spineIndex === 'number') {
      void view.goTo(chapter.spineIndex);
    } else {
      void view.goTo({ fraction: chapter.startFraction });
    }
  }, []);

  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (tocOpenRef.current) return;
      if (ev.key === 'ArrowLeft') {
        ev.preventDefault();
        handlePrev();
      } else if (ev.key === 'ArrowRight') {
        ev.preventDefault();
        handleNext();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleNext, handlePrev]);

  return (
    <>
      <Modal
        onClose={onClose}
        closeOnEscape={!tocOpen}
        ariaLabel={`Preview EPUB: ${title}`}
        backdropClassName="animate-backdrop-in"
        panelClassName="animate-modal-in h-full max-w-3xl rounded-2xl border border-stone-800 bg-stone-900 theme-modal-shadow"
      >
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-stone-800 px-4 py-3">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <BookOpen className="h-4 w-4 shrink-0 text-amber-400" />
            <div className="min-w-0 flex-1">
              <h3 className="truncate text-sm font-semibold text-stone-100">{title}</h3>
              <p className="truncate text-[11px] text-stone-400">{subtitle || filename}</p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => setTocOpen(true)}
              disabled={chapters.length === 0 || Boolean(error)}
              title="Table of contents"
              aria-label="Open table of contents"
              className="inline-flex items-center gap-1 rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-xs font-medium text-stone-200 transition hover:bg-stone-800 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <List className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Contents</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close EPUB preview"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-stone-400 transition hover:bg-stone-800 hover:text-stone-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="relative min-h-0 flex-1 overflow-hidden bg-stone-950">
          {pdfBlob ? (
            <PdfReaderView
              ref={pdfRef}
              blob={pdfBlob}
              compact
              onChaptersLoaded={setChapters}
              onProgressChange={(payload) => {
                setFraction(payload.fraction);
                setActiveChapterIndex(payload.chapterIndex);
                setActiveChapterTitle(payload.chapterTitle);
              }}
              onError={(msg) => setError(msg)}
            />
          ) : (
            <div ref={setContainerEl} className="h-full w-full" />
          )}

          {loading && !error && (
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 bg-stone-950/90 text-stone-300">
              <Loader2 className="h-6 w-6 animate-spin text-amber-400" />
              <span className="text-xs text-stone-400">Loading ebook preview…</span>
            </div>
          )}

          {error && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-6 text-center">
              <AlertTriangle className="h-6 w-6 text-rose-400" />
              <p className="text-sm font-medium text-stone-200">Unable to preview ebook</p>
              <p className="max-w-md text-xs text-stone-400">{error}</p>
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-stone-800 bg-stone-900 px-4 py-2.5">
          <button
            type="button"
            onClick={handlePrev}
            disabled={loading || Boolean(error)}
            aria-label="Previous page"
            className="inline-flex items-center gap-1 rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-xs font-medium text-stone-200 transition hover:bg-stone-800 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
            <span>Prev</span>
          </button>

          <div className="min-w-0 flex-1 text-center">
            <p className="truncate text-xs text-stone-300">
              {activeChapterTitle || (loading ? 'Opening…' : 'Preview')}
            </p>
            {!loading && !error && (
              <p className="font-mono text-[10px] tabular-nums text-stone-500">
                {Math.round(fraction * 100)}%
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={handleNext}
            disabled={loading || Boolean(error)}
            aria-label="Next page"
            className="inline-flex items-center gap-1 rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-xs font-medium text-stone-200 transition hover:bg-stone-800 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <span>Next</span>
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </Modal>

      <ReaderTocModal
        isOpen={tocOpen}
        chapters={chapters}
        activeChapterIndex={activeChapterIndex}
        matchedAudioChapterIndexes={EMPTY_AUDIO_MATCH_SET}
        onSelectChapter={handleSelectChapter}
        onClose={() => setTocOpen(false)}
      />
    </>
  );
}
