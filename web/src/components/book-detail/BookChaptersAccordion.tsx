import { ChevronDown, ChevronUp, ListOrdered, Loader2, Pencil } from 'lucide-react';
import { memo, useCallback, useRef } from 'react';
import { usePlayerStore, usePlayerTimeSelector } from '../../context/PlayerContext';
import { formatClock } from '../../lib/format';
import { useWindowVirtualizer } from '../../lib/useWindowVirtualizer';
import type { BookDetail } from '../../types/api';

const CHAPTER_ROW_HEIGHT = 33;

function getChapterDisplayDuration(
  chapters: BookDetail['chapters'],
  idx: number,
  chapterBookStartById: Map<string, number>,
  totalDurationSec: number
): number {
  const ch = chapters[idx]!;
  const localDur = Math.max(0, ch.endSec - ch.startSec);
  const start = chapterBookStartById.get(ch.id);
  if (start === undefined) return localDur;
  const next = chapters[idx + 1];
  const nextStart = next ? chapterBookStartById.get(next.id) : totalDurationSec;
  if (nextStart !== undefined && nextStart > start) {
    return Math.max(localDur, nextStart - start);
  }
  return localDur;
}

const ChaptersRowsList = memo(function ChaptersRowsList({
  chapters,
  chapterBookStartById,
  totalDurationSec,
  activeChapterId,
  onSelectChapter,
}: {
  chapters: BookDetail['chapters'];
  chapterBookStartById: Map<string, number>;
  totalDurationSec: number;
  activeChapterId: string | null;
  onSelectChapter: (ch: BookDetail['chapters'][number]) => void;
}) {
  const tbodyRef = useRef<HTMLTableSectionElement | null>(null);
  const { startIndex, endIndex, topPadding, bottomPadding } = useWindowVirtualizer({
    count: chapters.length,
    rowHeight: CHAPTER_ROW_HEIGHT,
    containerRef: tbodyRef,
    overscan: 12,
    rowGapPx: 0,
  });

  const visibleChapters = endIndex >= startIndex ? chapters.slice(startIndex, endIndex + 1) : [];

  return (
    <tbody ref={tbodyRef}>
      {topPadding > 0 && (
        <tr aria-hidden="true">
          <td colSpan={4} style={{ height: topPadding, padding: 0, border: 0 }} />
        </tr>
      )}
      {visibleChapters.map((ch, offset) => {
        const idx = startIndex + offset;
        const isActive = activeChapterId === ch.id;
        const duration = getChapterDisplayDuration(
          chapters,
          idx,
          chapterBookStartById,
          totalDurationSec
        );
        return (
          <tr
            key={ch.id}
            role="button"
            tabIndex={0}
            aria-label={`Play chapter ${idx + 1}: ${ch.title}`}
            onClick={() => onSelectChapter(ch)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onSelectChapter(ch);
              }
            }}
            className={`cursor-pointer border-b border-stone-800/40 transition last:border-b-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-amber-400/70 ${
              isActive
                ? 'bg-amber-500/15 text-amber-200 hover:bg-amber-500/20'
                : idx % 2 === 0
                  ? 'bg-stone-950/30 text-stone-200 hover:bg-stone-800/60'
                  : 'bg-stone-900/30 text-stone-200 hover:bg-stone-800/60'
            }`}
          >
            <td className="px-4 py-2 font-mono text-stone-400">{idx + 1}</td>
            <td className="max-w-md truncate px-4 py-2 font-medium">{ch.title}</td>
            <td className="px-4 py-2 text-center font-mono text-stone-300">
              {formatClock(chapterBookStartById.get(ch.id) ?? ch.startSec)}
            </td>
            <td className="px-4 py-2 text-center font-mono text-stone-400">
              {duration >= 1 ? formatClock(duration) : '—'}
            </td>
          </tr>
        );
      })}
      {bottomPadding > 0 && (
        <tr aria-hidden="true">
          <td colSpan={4} style={{ height: bottomPadding, padding: 0, border: 0 }} />
        </tr>
      )}
    </tbody>
  );
});

function ActiveBookChaptersRows({
  chapters,
  chapterBookStartById,
  totalDurationSec,
}: {
  chapters: BookDetail['chapters'];
  chapterBookStartById: Map<string, number>;
  totalDurationSec: number;
}) {
  const activeTimelineChapter = usePlayerTimeSelector((s) => s.activeTimelineChapter);
  const activeChapter = usePlayerTimeSelector((s) => s.activeChapter);
  const handleSelectChapter = useCallback((ch: BookDetail['chapters'][number]) => {
    void usePlayerStore.getState().selectChapter(ch);
  }, []);
  const activeChapterId =
    activeTimelineChapter?.source === 'chapter'
      ? activeTimelineChapter.id
      : activeTimelineChapter
        ? null
        : (activeChapter?.id ?? null);

  return (
    <ChaptersRowsList
      chapters={chapters}
      chapterBookStartById={chapterBookStartById}
      totalDurationSec={totalDurationSec}
      activeChapterId={activeChapterId}
      onSelectChapter={handleSelectChapter}
    />
  );
}

export interface BookChaptersAccordionProps {
  detail: BookDetail | null;
  chapterCount?: number;
  open: boolean;
  onToggle: () => void;
  isCurrentBook: boolean;
  chapterBookStartById: Map<string, number>;
  onPlayChapter: (bookId: string, trackId: string | null, startSec: number) => void;
  canEdit?: boolean;
  onEditChapters?: () => void;
}

export function BookChaptersAccordion({
  detail,
  chapterCount,
  open,
  onToggle,
  isCurrentBook,
  chapterBookStartById,
  onPlayChapter,
  canEdit = false,
  onEditChapters,
}: BookChaptersAccordionProps) {
  const displayChapterCount = detail ? detail.chapters.length : chapterCount;
  return (
    <div className="rounded-xl border border-stone-800/90 bg-stone-900/70">
      <div
        className={`flex items-stretch justify-between transition hover:bg-stone-800/40 ${
          open ? 'rounded-t-xl' : 'rounded-xl'
        }`}
      >
        <button
          type="button"
          aria-expanded={open}
          onClick={onToggle}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 px-4 py-3.5 text-left"
        >
          <ListOrdered className="h-4 w-4 shrink-0 text-amber-400" />
          <span className="text-sm font-semibold text-stone-100">Chapters</span>
          <span
            className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
              displayChapterCount !== undefined && displayChapterCount > 0
                ? 'theme-accent-2-pill'
                : 'bg-stone-800 text-stone-300'
            }`}
          >
            {displayChapterCount !== undefined ? displayChapterCount : '…'}
          </span>
        </button>
        <div
          onClick={onToggle}
          className="flex shrink-0 cursor-pointer items-center gap-2 py-3.5 pl-2 pr-4"
        >
          {canEdit && onEditChapters && (
            <button
              type="button"
              disabled={!detail}
              onClick={(e) => {
                e.stopPropagation();
                if (detail) onEditChapters();
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-stone-700/80 bg-stone-900 px-2.5 py-1 text-xs font-medium text-stone-200 transition hover:border-amber-500/50 hover:bg-stone-800 hover:text-amber-200 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Pencil className="h-3 w-3" />
              <span>Edit</span>
            </button>
          )}
          {open ? (
            <ChevronUp className="h-4 w-4 text-stone-400" />
          ) : (
            <ChevronDown className="h-4 w-4 text-stone-400" />
          )}
        </div>
      </div>

      {open && (
        <div className="border-t border-stone-800/80">
          {!detail ? (
            <div className="flex items-center gap-2 px-4 py-4 text-xs text-stone-400">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" />
              <span>Loading chapters…</span>
            </div>
          ) : detail.chapters.length === 0 ? (
            <p className="px-4 py-4 text-xs text-stone-500">
              No embedded chapters found for this audiobook.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-stone-800/80 bg-stone-950/50 text-[11px] font-semibold text-stone-400">
                    <th className="w-14 px-4 py-2.5">Id</th>
                    <th className="px-4 py-2.5">Title</th>
                    <th className="w-28 px-4 py-2.5 text-center">Start</th>
                    <th className="w-28 px-4 py-2.5 text-center">Duration</th>
                  </tr>
                </thead>
                {isCurrentBook ? (
                  <ActiveBookChaptersRows
                    chapters={detail.chapters}
                    chapterBookStartById={chapterBookStartById}
                    totalDurationSec={detail.durationSec ?? 0}
                  />
                ) : (
                  <ChaptersRowsList
                    chapters={detail.chapters}
                    chapterBookStartById={chapterBookStartById}
                    totalDurationSec={detail.durationSec ?? 0}
                    activeChapterId={null}
                    onSelectChapter={(ch) => onPlayChapter(detail.id, ch.trackId, ch.startSec)}
                  />
                )}
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
