import { memo, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatChapterDuration, type TimelineChapter } from '../../lib/chapters';
import { formatClock } from '../../lib/format';
import { useScrollVirtualizer } from '../../lib/useWindowVirtualizer';
import { Modal } from '../ui/Modal';
import { PLAYER_MODAL_PANEL_CLASS, type PlayerModalTab, PlayerModalTabs } from './PlayerModalTabs';

const CHAPTER_ESTIMATED_HEIGHT = 56;
const CHAPTER_ROW_GAP = 4;
const CHAPTER_OVERSCAN = 10;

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
  const { t } = useTranslation('player');
  const [scrollContainerEl, setScrollContainerEl] = useState<HTMLDivElement | null>(null);

  const { virtualItems, totalSize, measureElement, scrollToIndex } = useScrollVirtualizer({
    count: chapters.length,
    estimateSize: () => CHAPTER_ESTIMATED_HEIGHT,
    scrollElement: scrollContainerEl,
    overscan: CHAPTER_OVERSCAN,
    gap: CHAPTER_ROW_GAP,
    getItemKey: (index) => chapters[index]?.id ?? index,
    fallbackViewportHeight: 560,
  });

  useEffect(() => {
    if (!activeChapterId || chapters.length === 0 || !scrollContainerEl) return;
    const activeIdx = chapters.findIndex((ch) => ch.id === activeChapterId);
    if (activeIdx === -1) return;
    const raf = window.requestAnimationFrame(() => {
      scrollToIndex(activeIdx, { align: 'center' });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [activeChapterId, chapters, scrollContainerEl, scrollToIndex]);

  const heading = chapterSource === 'track' ? t('controls.tracks') : t('controls.chapters');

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

      <div ref={setScrollContainerEl} className="min-h-0 flex-1 overflow-y-auto p-3">
        {chapters.length === 0 ? (
          <p className="px-4 py-10 text-center text-sm text-stone-400">{t('modals.noChapters')}</p>
        ) : (
          <div className="relative" style={{ height: totalSize }}>
            {virtualItems.map((virtualRow) => {
              const ch = chapters[virtualRow.index];
              if (!ch) return null;
              const isActive = ch.id === activeChapterId;
              return (
                <button
                  key={virtualRow.key}
                  ref={measureElement}
                  data-index={virtualRow.index}
                  type="button"
                  onClick={() => {
                    onSelectChapter(ch);
                    onClose();
                  }}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    transform: `translateY(${virtualRow.start}px)`,
                  }}
                  className={`flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
                    isActive
                      ? 'bg-stone-800/80 text-amber-400'
                      : 'text-stone-200 hover:bg-stone-900/90'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div
                      className={`line-clamp-2 text-sm ${
                        isActive ? 'font-semibold text-amber-400' : 'font-medium text-stone-100'
                      }`}
                    >
                      {ch.title}
                    </div>
                    <div className="mt-0.5 font-mono text-[11px] tabular-nums text-stone-400">
                      {formatClock(ch.bookStartSec)}
                    </div>
                  </div>
                  {ch.durationSec >= 1 && (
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
