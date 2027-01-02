import { Pause, Play, Plus, Trash2 } from 'lucide-react';
import { type RefObject, useMemo } from 'react';
import { formatClock } from '../../../lib/format';
import { useScrollVirtualizer } from '../../../lib/useWindowVirtualizer';
import { ClearableInput } from '../../ui/ClearableInput';
import {
  type EditableChapterRow,
  findPlayingChapterLocalId,
  parseTimeInput,
} from './chapter-editor-utils';

const CHAPTER_EDITOR_ROW_HEIGHT = 41;

interface ChapterEditorTableBodyProps {
  rows: EditableChapterRow[];
  sortedPreviewRows: EditableChapterRow[];
  totalDuration: number;
  previewPlaying: boolean;
  previewTimeSec: number;
  scrollElementRef: RefObject<HTMLDivElement | null>;
  onUpdateTitle: (localId: string, title: string) => void;
  onUpdateStartText: (localId: string, startText: string) => void;
  onPreviewBookTimestamp: (bookStartSec: number) => void;
  onTogglePreviewPlay: () => void;
  onAddRowAfter: (index: number) => void;
  onDeleteRow: (localId: string) => void;
}

export function ChapterEditorTableBody({
  rows,
  sortedPreviewRows,
  totalDuration,
  previewPlaying,
  previewTimeSec,
  scrollElementRef,
  onUpdateTitle,
  onUpdateStartText,
  onPreviewBookTimestamp,
  onTogglePreviewPlay,
  onAddRowAfter,
  onDeleteRow,
}: ChapterEditorTableBodyProps) {
  const playingLocalId = useMemo(() => {
    if (!previewPlaying) return null;
    return findPlayingChapterLocalId(sortedPreviewRows, previewTimeSec);
  }, [previewPlaying, sortedPreviewRows, previewTimeSec]);

  const { virtualItems, totalSize } = useScrollVirtualizer({
    count: rows.length,
    estimateSize: () => CHAPTER_EDITOR_ROW_HEIGHT,
    scrollElementRef,
    overscan: 8,
    getItemKey: (index) => rows[index]?.localId ?? index,
    fallbackViewportHeight: 520,
  });

  const paddingTop = virtualItems.length > 0 ? virtualItems[0]!.start : 0;
  const paddingBottom =
    virtualItems.length > 0
      ? Math.max(0, totalSize - virtualItems[virtualItems.length - 1]!.end)
      : 0;

  return (
    <tbody>
      {paddingTop > 0 && (
        <tr aria-hidden="true">
          <td colSpan={5} style={{ height: paddingTop, padding: 0, border: 0 }} />
        </tr>
      )}
      {virtualItems.map((virtualRow) => {
        const idx = virtualRow.index;
        const row = rows[idx];
        if (!row) return null;
        const nextRow = rows[idx + 1];
        const endSec = nextRow ? nextRow.startSec : totalDuration;
        const duration = Math.max(0, endSec - row.startSec);
        const isTimeValid = parseTimeInput(row.startText) !== null;
        const isRowPlaying = playingLocalId === row.localId;
        return (
          <tr
            key={row.localId}
            className={`border-b border-stone-800/50 ${
              idx % 2 === 0 ? 'bg-stone-950/40' : 'bg-stone-900/20'
            }`}
          >
            <td className="px-2 py-1.5 text-center font-mono text-stone-500">{idx + 1}</td>
            <td className="px-2 py-1.5">
              <ClearableInput
                id={`chapter-title-${row.localId}`}
                name={`chapterTitle_${idx}`}
                type="text"
                clearSize="sm"
                aria-label={`Chapter ${idx + 1} title`}
                value={row.title}
                onChange={(e) => onUpdateTitle(row.localId, e.target.value)}
                onClear={() => onUpdateTitle(row.localId, '')}
                className="w-full rounded border border-stone-800 bg-stone-900/80 px-2 py-1 text-xs text-stone-100 focus:border-amber-500 focus:outline-none"
              />
            </td>
            <td className="px-2 py-1.5">
              <ClearableInput
                id={`chapter-start-${row.localId}`}
                name={`chapterStart_${idx}`}
                type="text"
                clearSize="sm"
                aria-label={`Chapter ${idx + 1} start time`}
                value={row.startText}
                onChange={(e) => onUpdateStartText(row.localId, e.target.value)}
                onClear={() => onUpdateStartText(row.localId, '')}
                className={`w-full rounded border bg-stone-900/80 px-2 py-1 font-mono text-xs focus:outline-none ${
                  isTimeValid
                    ? 'border-stone-800 text-stone-100 focus:border-amber-500'
                    : 'border-red-500 text-red-200'
                }`}
              />
            </td>
            <td className="hidden px-2 py-1.5 text-center font-mono text-stone-400 sm:table-cell">
              {duration > 0 ? formatClock(duration) : '—'}
            </td>
            <td className="px-2 py-1.5 text-right">
              <div className="inline-flex items-center gap-1">
                <button
                  type="button"
                  title={isRowPlaying ? 'Pause preview' : 'Preview chapter start'}
                  aria-label={
                    isRowPlaying ? `Pause chapter ${idx + 1}` : `Preview chapter ${idx + 1}`
                  }
                  onClick={() => {
                    if (isRowPlaying) {
                      onTogglePreviewPlay();
                    } else {
                      onPreviewBookTimestamp(row.startSec);
                    }
                  }}
                  className={`rounded p-1 transition hover:bg-stone-800 ${
                    isRowPlaying
                      ? 'text-amber-400 hover:text-amber-300'
                      : 'text-stone-400 hover:text-amber-300'
                  }`}
                >
                  {isRowPlaying ? (
                    <Pause className="h-3.5 w-3.5" />
                  ) : (
                    <Play className="h-3.5 w-3.5" />
                  )}
                </button>
                <button
                  type="button"
                  title="Insert chapter below"
                  aria-label={`Insert chapter after ${idx + 1}`}
                  onClick={() => onAddRowAfter(idx)}
                  className="rounded p-1 text-stone-400 transition hover:bg-stone-800 hover:text-stone-100"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  title="Delete chapter"
                  aria-label={`Delete chapter ${idx + 1}`}
                  onClick={() => onDeleteRow(row.localId)}
                  className="rounded p-1 text-stone-400 transition hover:bg-stone-800 hover:text-red-400"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </td>
          </tr>
        );
      })}
      {paddingBottom > 0 && (
        <tr aria-hidden="true">
          <td colSpan={5} style={{ height: paddingBottom, padding: 0, border: 0 }} />
        </tr>
      )}
    </tbody>
  );
}
