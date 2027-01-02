import { Headphones, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { EpubChapterEntry } from '../../lib/ebook-sync';
import { Modal } from '../ui/Modal';

interface ReaderTocModalProps {
  isOpen: boolean;
  chapters: EpubChapterEntry[];
  activeChapterIndex: number | null;
  matchedAudioChapterIndexes: ReadonlySet<number>;
  onSelectChapter: (chapter: EpubChapterEntry) => void;
  onClose: () => void;
}

export function ReaderTocModal({
  isOpen,
  chapters,
  activeChapterIndex,
  matchedAudioChapterIndexes,
  onSelectChapter,
  onClose,
}: ReaderTocModalProps) {
  const { t } = useTranslation('book');
  const activeButtonRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const raf = window.requestAnimationFrame(() => {
      activeButtonRef.current?.scrollIntoView({ block: 'center' });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [isOpen, activeChapterIndex]);

  if (!isOpen) return null;

  return (
    <Modal
      onClose={onClose}
      ariaLabel={t('reader.tocTitle')}
      variant="sheet"
      backdropClassName="animate-backdrop-in"
      panelClassName="animate-modal-in max-w-md rounded-t-2xl border border-stone-800 bg-stone-900 theme-sheet-shadow sm:rounded-2xl"
    >
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-stone-800 px-4 py-3">
        <span className="text-sm font-semibold text-stone-100">{t('reader.tocTitle')}</span>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('reader.closeToc')}
          className="inline-flex h-8 w-8 items-center justify-center rounded-full text-stone-400 transition hover:bg-stone-800 hover:text-stone-100"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="min-h-0 flex-1 divide-y divide-stone-800/70 overflow-y-auto">
        {chapters.length === 0 ? (
          <p className="p-6 text-center text-sm text-stone-400">{t('reader.tocEmpty')}</p>
        ) : (
          chapters.map((chapter) => {
            const isActive = activeChapterIndex === chapter.index;
            const hasAudioMatch = matchedAudioChapterIndexes.has(chapter.index);
            return (
              <div key={`${chapter.index}-${chapter.href}`} className="flex items-stretch">
                <button
                  ref={isActive ? activeButtonRef : undefined}
                  type="button"
                  onClick={() => {
                    onSelectChapter(chapter);
                    onClose();
                  }}
                  className={`flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left transition ${
                    isActive
                      ? 'bg-amber-500/12 text-amber-300'
                      : 'text-stone-200 hover:bg-stone-800/60'
                  }`}
                >
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">
                    {chapter.title}
                  </span>
                  <span className="flex shrink-0 items-center gap-2 text-xs tabular-nums text-stone-400">
                    {hasAudioMatch && (
                      <span
                        title={t('reader.matchedAudioChapter')}
                        className="inline-flex items-center text-amber-400/80"
                      >
                        <Headphones className="h-3.5 w-3.5" />
                      </span>
                    )}
                    <span>{Math.round(chapter.startFraction * 100)}%</span>
                  </span>
                </button>
              </div>
            );
          })
        )}
      </div>
    </Modal>
  );
}
