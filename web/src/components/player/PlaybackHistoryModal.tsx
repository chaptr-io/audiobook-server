import { History, RotateCcw, Trash2, X } from 'lucide-react';
import { formatDuration } from '../../lib/format';
import { useModalBackHandler } from '../../lib/useModalBackHandler';
import type { PlaybackPositionHistoryEntry, PlaybackPositionHistoryReason } from '../../types/api';
import { type PlayerModalTab, PlayerModalTabs } from './PlayerModalTabs';

interface PlaybackHistoryModalProps {
  isOpen: boolean;
  bookTitle: string;
  entries: PlaybackPositionHistoryEntry[];
  showChaptersTab?: boolean;
  chapterLabel?: string;
  onSwitchTab?: (tab: PlayerModalTab) => void;
  onClose: () => void;
  onJump: (entry: PlaybackPositionHistoryEntry) => Promise<void> | void;
  onClear: () => Promise<void> | void;
}

const REASON_LABELS: Record<PlaybackPositionHistoryReason, string> = {
  seek: 'Seek',
  chapter: 'Chapter',
  skip: 'Skip',
  pause: 'Pause',
  resume: 'Play',
  history_jump: 'Undo',
};

function formatRelativeTime(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  const diffSec = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.round(diffHr / 24);
  return `${diffDays}d ago`;
}

export function PlaybackHistoryModal({
  isOpen,
  bookTitle,
  entries,
  showChaptersTab = true,
  chapterLabel = 'Chapters',
  onSwitchTab,
  onClose,
  onJump,
  onClear,
}: PlaybackHistoryModalProps) {
  useModalBackHandler(onClose, { enabled: isOpen });

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 backdrop-blur-sm sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Playback position history"
    >
      <div
        className="flex max-h-[82vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-stone-800 bg-stone-950 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-stone-800 px-4 py-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <History className="h-4 w-4 shrink-0 text-amber-400" />
              <h2 className="truncate text-sm font-semibold text-stone-100">
                Playback Position History
              </h2>
            </div>
            <p className="truncate text-xs text-stone-400">{bookTitle}</p>
          </div>
          <div className="flex items-center gap-1">
            {entries.length > 0 && (
              <button
                type="button"
                onClick={() => void onClear()}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs text-stone-400 transition hover:bg-stone-800 hover:text-red-300"
                title="Clear playback history"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close playback history"
              className="rounded-lg p-1.5 text-stone-400 transition hover:bg-stone-800 hover:text-stone-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {onSwitchTab && (
          <PlayerModalTabs
            activeTab="history"
            showChaptersTab={showChaptersTab}
            chapterLabel={chapterLabel}
            onSelectTab={onSwitchTab}
          />
        )}

        <div className="flex-1 overflow-y-auto p-3">
          {entries.length === 0 ? (
            <div className="py-10 text-center text-xs text-stone-400">
              No playback positions recorded yet for this book.
              <br />
              Playing, pausing, seeking, skipping, or changing chapters will appear here so you can
              jump back.
            </div>
          ) : (
            <ul className="space-y-1.5">
              {entries.map((entry) => (
                <li key={entry.id}>
                  <button
                    type="button"
                    onClick={() => {
                      void onJump(entry);
                      onClose();
                    }}
                    className="flex w-full items-center justify-between gap-3 rounded-xl border border-stone-800/70 bg-stone-900/60 px-3 py-2.5 text-left transition hover:border-amber-500/40 hover:bg-stone-800/80"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-sm font-semibold text-amber-400">
                          {formatDuration(entry.positionSec)}
                        </span>
                        <span className="rounded bg-stone-800 px-1.5 py-0.5 text-[10px] font-medium text-stone-300">
                          {REASON_LABELS[entry.reason] ?? 'Seek'}
                        </span>
                      </div>
                      {entry.chapterTitle && (
                        <p className="mt-0.5 truncate text-xs text-stone-300">
                          {entry.chapterTitle}
                        </p>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-2 text-[11px] text-stone-400">
                      <span>{formatRelativeTime(entry.createdAt)}</span>
                      <RotateCcw className="h-3.5 w-3.5 text-stone-400" />
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
