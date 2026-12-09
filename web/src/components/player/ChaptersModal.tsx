import { List, Volume2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { formatChapterDuration, type TimelineChapter } from '../../lib/chapters';
import { formatClock } from '../../lib/format';
import { Modal } from '../ui/Modal';
import { type PlayerModalTab, PlayerModalTabs } from './PlayerModalTabs';

const VIRTUALIZE_THRESHOLD = 80;
const VIRTUAL_ROW_HEIGHT = 48;
const VIRTUAL_OVERSCAN = 10;

interface ChaptersModalProps {
  bookTitle: string;
  chapters: TimelineChapter[];
  chapterSource: 'chapter' | 'track' | 'none';
  activeChapterId: string | null;
  isPlaying: boolean;
  onSelectChapter: (chapter: TimelineChapter) => void;
  onSwitchTab?: (tab: PlayerModalTab) => void;
  onClose: () => void;
}

export function ChaptersModal({
  bookTitle,
  chapters,
  chapterSource,
  activeChapterId,
  isPlaying,
  onSelectChapter,
  onSwitchTab,
  onClose,
}: ChaptersModalProps) {
  const activeRowRef = useRef<HTMLButtonElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const shouldVirtualize = chapters.length > VIRTUALIZE_THRESHOLD;
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(500);

  useEffect(() => {
    if (!shouldVirtualize) return;
    const container = scrollContainerRef.current;
    if (!container) return;
    const updateHeight = () => {
      if (container.clientHeight > 0) {
        setViewportHeight(container.clientHeight);
      }
    };
    updateHeight();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(updateHeight);
    observer.observe(container);
    return () => observer.disconnect();
  }, [shouldVirtualize]);

  useEffect(() => {
    if (shouldVirtualize) {
      const container = scrollContainerRef.current;
      if (!container || !activeChapterId) return;
      const activeIdx = chapters.findIndex((ch) => ch.id === activeChapterId);
      if (activeIdx === -1) return;
      const raf = window.requestAnimationFrame(() => {
        const containerHeight = container.clientHeight || viewportHeight;
        const targetTop = Math.max(
          0,
          activeIdx * VIRTUAL_ROW_HEIGHT - containerHeight / 2 + VIRTUAL_ROW_HEIGHT / 2
        );
        container.scrollTop = targetTop;
        setScrollTop(targetTop);
      });
      return () => window.cancelAnimationFrame(raf);
    }
    const el = activeRowRef.current;
    if (!el) return;
    const raf = window.requestAnimationFrame(() => {
      el.scrollIntoView({ block: 'center' });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [activeChapterId, chapters, shouldVirtualize, viewportHeight]);

  const startIndex = shouldVirtualize
    ? Math.max(0, Math.floor(scrollTop / VIRTUAL_ROW_HEIGHT) - VIRTUAL_OVERSCAN)
    : 0;
  const endIndex = shouldVirtualize
    ? Math.min(
        chapters.length - 1,
        Math.ceil((scrollTop + viewportHeight) / VIRTUAL_ROW_HEIGHT) + VIRTUAL_OVERSCAN
      )
    : chapters.length - 1;
  const visibleChapters = shouldVirtualize ? chapters.slice(startIndex, endIndex + 1) : chapters;
  const topPadding = shouldVirtualize ? startIndex * VIRTUAL_ROW_HEIGHT : 0;
  const bottomPadding = shouldVirtualize
    ? Math.max(0, (chapters.length - 1 - endIndex) * VIRTUAL_ROW_HEIGHT)
    : 0;

  const heading = chapterSource === 'track' ? 'Tracks' : 'Chapters';

  return (
    <Modal
      onClose={onClose}
      ariaLabel={heading}
      panelClassName="max-w-lg rounded-2xl border border-stone-800 bg-stone-950 shadow-2xl"
    >
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-stone-800 px-5 py-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <List className="h-4 w-4 shrink-0 text-amber-400" />
            <h2 className="text-base font-semibold text-stone-100">{heading}</h2>
            <span className="rounded-full bg-stone-800 px-2 py-0.5 text-[11px] font-medium text-stone-300">
              {chapters.length}
            </span>
          </div>
          <p className="mt-0.5 truncate text-xs text-stone-400">{bookTitle}</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={`Close ${heading.toLowerCase()}`}
          className="shrink-0 rounded-lg p-1.5 text-stone-400 transition hover:bg-stone-800 hover:text-stone-100"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {onSwitchTab && (
        <PlayerModalTabs
          activeTab="chapters"
          showChaptersTab
          chapterLabel={heading}
          onSelectTab={onSwitchTab}
        />
      )}

      <div
        ref={scrollContainerRef}
        onScroll={shouldVirtualize ? (e) => setScrollTop(e.currentTarget.scrollTop) : undefined}
        className="min-h-0 flex-1 overflow-y-auto py-1.5"
      >
        {chapters.length === 0 ? (
          <p className="px-5 py-10 text-center text-sm text-stone-400">
            No chapters available for this audiobook.
          </p>
        ) : (
          <div
            className="divide-y divide-stone-800/40"
            style={
              shouldVirtualize
                ? { paddingTop: topPadding, paddingBottom: bottomPadding }
                : undefined
            }
          >
            {visibleChapters.map((ch) => {
              const isActive = ch.id === activeChapterId;
              return (
                <button
                  key={ch.id}
                  ref={!shouldVirtualize && isActive ? activeRowRef : null}
                  type="button"
                  onClick={() => {
                    onSelectChapter(ch);
                    onClose();
                  }}
                  className={`flex w-full items-center justify-between gap-4 px-5 text-left transition ${
                    shouldVirtualize ? 'h-12' : 'py-3'
                  } ${
                    isActive
                      ? 'bg-amber-500/15 text-amber-200 hover:bg-amber-500/20'
                      : 'text-stone-200 hover:bg-stone-900/90'
                  }`}
                >
                  <div className="flex min-w-0 flex-1 items-baseline gap-2.5">
                    {isActive && (
                      <Volume2
                        aria-hidden="true"
                        className={`mt-0.5 h-3.5 w-3.5 shrink-0 self-center text-amber-400 ${
                          isPlaying ? 'animate-pulse' : ''
                        }`}
                      />
                    )}
                    <span
                      className={`min-w-0 text-sm ${
                        shouldVirtualize ? 'truncate' : 'break-words'
                      } ${
                        isActive ? 'font-semibold text-amber-200' : 'font-medium text-stone-100'
                      }`}
                    >
                      {ch.title}
                    </span>
                    {ch.durationSec > 0 && (
                      <span className="shrink-0 text-xs text-stone-500">
                        {formatChapterDuration(ch.durationSec)}
                      </span>
                    )}
                  </div>
                  <span
                    className={`shrink-0 font-mono text-xs tabular-nums ${
                      isActive ? 'font-semibold text-amber-300' : 'text-stone-400'
                    }`}
                  >
                    {formatClock(ch.bookStartSec)}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </Modal>
  );
}
