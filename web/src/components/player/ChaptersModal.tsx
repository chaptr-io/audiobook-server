import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { formatChapterDuration, type TimelineChapter } from '../../lib/chapters';
import { formatClock } from '../../lib/format';
import { Modal } from '../ui/Modal';
import { PLAYER_MODAL_PANEL_CLASS, type PlayerModalTab, PlayerModalTabs } from './PlayerModalTabs';

const VIRTUALIZE_THRESHOLD = 80;
const VIRTUAL_ROW_HEIGHT = 48;
const VIRTUAL_OVERSCAN = 10;

interface ChaptersModalProps {
  bookTitle: string;
  chapters: TimelineChapter[];
  chapterSource: 'chapter' | 'track' | 'none';
  activeChapterId: string | null;
  isPlaying: boolean;
  embedded?: boolean;
  onSelectChapter: (chapter: TimelineChapter) => void;
  onSwitchTab?: (tab: PlayerModalTab) => void;
  onClose: () => void;
}

export const ChaptersModal = memo(function ChaptersModal({
  bookTitle,
  chapters,
  chapterSource,
  activeChapterId,
  embedded = false,
  onSelectChapter,
  onSwitchTab,
  onClose,
}: ChaptersModalProps) {
  const activeRowRef = useRef<HTMLButtonElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const scrollRafRef = useRef<number | null>(null);
  const shouldVirtualize = chapters.length > VIRTUALIZE_THRESHOLD;
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(500);

  useEffect(() => {
    return () => {
      if (scrollRafRef.current !== null) {
        window.cancelAnimationFrame(scrollRafRef.current);
      }
    };
  }, []);

  const handleVirtualScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    const nextScrollTop = e.currentTarget.scrollTop;
    if (scrollRafRef.current !== null) return;
    scrollRafRef.current = window.requestAnimationFrame(() => {
      scrollRafRef.current = null;
      setScrollTop(nextScrollTop);
    });
  }, []);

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

  const content = (
    <>
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-stone-800 px-4 py-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-stone-100">
            {heading} ({chapters.length})
          </h2>
          <p className="mt-0.5 truncate text-xs text-stone-400">{bookTitle}</p>
        </div>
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
        onScroll={shouldVirtualize ? handleVirtualScroll : undefined}
        className="min-h-0 flex-1 overflow-y-auto p-3"
      >
        {chapters.length === 0 ? (
          <p className="px-4 py-10 text-center text-sm text-stone-400">
            No chapters available for this audiobook.
          </p>
        ) : (
          <div
            className="space-y-1"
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
                  className={`flex w-full items-center justify-between gap-3 rounded-xl px-3 text-left transition ${
                    shouldVirtualize ? 'h-12' : 'py-2.5'
                  } ${
                    isActive
                      ? 'bg-stone-800/80 text-amber-400'
                      : 'text-stone-200 hover:bg-stone-900/90'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div
                      className={`text-sm ${shouldVirtualize ? 'truncate' : 'line-clamp-2'} ${
                        isActive ? 'font-semibold text-amber-400' : 'font-medium text-stone-100'
                      }`}
                    >
                      {ch.title}
                    </div>
                    <div className="mt-0.5 font-mono text-[11px] tabular-nums text-stone-400">
                      {formatClock(ch.bookStartSec)}
                    </div>
                  </div>
                  {ch.durationSec > 0 && (
                    <span className="shrink-0 font-mono text-[11px] tabular-nums text-stone-400">
                      {formatChapterDuration(ch.durationSec)}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div className="flex shrink-0 justify-end border-t border-stone-800/70 px-4 py-2.5">
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg px-3 py-1.5 text-xs font-semibold text-stone-300 transition hover:bg-stone-800"
        >
          Close
        </button>
      </div>
    </>
  );

  if (embedded) return content;

  return (
    <Modal onClose={onClose} ariaLabel={heading} panelClassName={PLAYER_MODAL_PANEL_CLASS}>
      {content}
    </Modal>
  );
});
