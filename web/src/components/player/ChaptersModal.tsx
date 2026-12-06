import { List, Volume2, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { formatChapterDuration, type TimelineChapter } from '../../lib/chapters';
import { formatClock } from '../../lib/format';
import { useModalBackHandler } from '../../lib/useModalBackHandler';
import { PlayerModalTabs, type PlayerModalTab } from './PlayerModalTabs';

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
  useModalBackHandler(onClose);
  const activeRowRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  useEffect(() => {
    const el = activeRowRef.current;
    if (!el) return;
    const raf = window.requestAnimationFrame(() => {
      el.scrollIntoView({ block: 'center' });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [activeChapterId]);

  const heading = chapterSource === 'track' ? 'Tracks' : 'Chapters';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={heading}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 backdrop-blur-sm sm:p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[82vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-stone-800 bg-stone-950 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-stone-800 px-5 py-4">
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

        <div className="flex-1 overflow-y-auto py-1.5">
          {chapters.length === 0 ? (
            <p className="px-5 py-10 text-center text-sm text-stone-400">
              No chapters available for this audiobook.
            </p>
          ) : (
            <div className="divide-y divide-stone-800/40">
              {chapters.map((ch) => {
                const isActive = ch.id === activeChapterId;
                return (
                  <button
                    key={ch.id}
                    ref={isActive ? activeRowRef : null}
                    type="button"
                    onClick={() => {
                      onSelectChapter(ch);
                      onClose();
                    }}
                    className={`flex w-full items-center justify-between gap-4 px-5 py-3 text-left transition ${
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
                        className={`min-w-0 break-words text-sm ${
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
      </div>
    </div>
  );
}
