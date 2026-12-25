import { History } from 'lucide-react';
import { useState } from 'react';
import { formatClock } from '../../lib/format';
import type { PlaybackPositionHistoryEntry, PlaybackPositionHistoryReason } from '../../types/api';
import { ConfirmModal } from '../ui/ConfirmModal';
import { Modal } from '../ui/Modal';
import { PLAYER_MODAL_PANEL_CLASS, type PlayerModalTab, PlayerModalTabs } from './PlayerModalTabs';

interface PlaybackHistoryModalProps {
  isOpen: boolean;
  bookTitle: string;
  entries: PlaybackPositionHistoryEntry[];
  showChaptersTab?: boolean;
  chapterLabel?: string;
  embedded?: boolean;
  onSwitchTab?: (tab: PlayerModalTab) => void;
  onClose: () => void;
  onJump: (entry: PlaybackPositionHistoryEntry) => Promise<void> | void;
  onClear: () => Promise<void> | void;
}

const REASON_LABELS: Record<PlaybackPositionHistoryReason, string> = {
  seek: 'Seek',
  chapter: 'Chapter',
  skip: 'Skip',
  pause: 'Pause (App)',
  pause_noisy: 'Pause (Headset)',
  pause_audio_focus: 'Pause (Audio focus)',
  pause_media_button: 'Pause (Media button)',
  pause_sleep_timer: 'Pause (Sleep timer)',
  pause_remote: 'Pause (Remote)',
  pause_keyboard: 'Pause (Keyboard)',
  resume: 'Play (App)',
  resume_media_button: 'Play (Media button)',
  resume_audio_focus: 'Play (Audio focus)',
  resume_remote: 'Play (Remote)',
  resume_keyboard: 'Play (Keyboard)',
  sleep_timer_shake_reset: 'Sleep timer (Shake)',
  sleep_timer_warning: 'Sleep timer (Warning)',
  history_jump: 'Undo',
  remote_sync: 'Remote sync',
};

function formatChapterLabel(title: string): string {
  const trimmed = title.trim();
  if (/^\d+$/.test(trimmed)) {
    return `Chapter ${Number.parseInt(trimmed, 10)}`;
  }
  return trimmed;
}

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
  embedded = false,
  onSwitchTab,
  onClose,
  onJump,
  onClear,
}: PlaybackHistoryModalProps) {
  const [showClearConfirm, setShowClearConfirm] = useState(false);

  if (!isOpen) return null;

  const content = (
    <>
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-stone-800 px-4 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <History className="h-4 w-4 shrink-0 text-amber-400" />
            <h2 className="truncate text-sm font-semibold text-stone-100">
              Playback Position History
            </h2>
          </div>
          <p className="mt-0.5 truncate text-xs text-stone-400">{bookTitle}</p>
        </div>
        <div className="flex items-center gap-1">
          {entries.length > 0 && (
            <button
              type="button"
              onClick={() => setShowClearConfirm(true)}
              className="rounded-lg px-2 py-1 text-xs font-medium text-red-400 transition hover:bg-red-500/10 hover:text-red-300"
              title="Clear playback history"
            >
              Clear
            </button>
          )}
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

      <div className="min-h-0 flex-1 overflow-y-auto p-3">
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
                        {formatClock(entry.positionSec)}
                      </span>
                      <span className="rounded bg-stone-800 px-1.5 py-0.5 text-[10px] font-medium text-stone-300">
                        {REASON_LABELS[entry.reason] ?? 'Seek'}
                      </span>
                    </div>
                    {entry.chapterTitle && (
                      <p className="mt-0.5 truncate text-xs text-stone-300">
                        {formatChapterLabel(entry.chapterTitle)}
                      </p>
                    )}
                  </div>
                  <div className="shrink-0 text-[11px] text-stone-400">
                    <span>{formatRelativeTime(entry.createdAt)}</span>
                  </div>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex shrink-0 justify-end border-t border-stone-800/70 px-4 py-2.5">
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg px-3 py-1.5 text-xs font-semibold text-amber-400 transition hover:bg-amber-500/10"
        >
          Close
        </button>
      </div>

      {showClearConfirm && (
        <ConfirmModal
          title="Clear Playback History?"
          message={
            <span>
              Clear all recorded playback positions for{' '}
              <strong className="font-semibold text-stone-100">{bookTitle}</strong>? This cannot be
              undone.
            </span>
          }
          confirmLabel="Clear History"
          confirmingLabel="Clearing…"
          tone="danger"
          onConfirm={async () => {
            await onClear();
            setShowClearConfirm(false);
          }}
          onClose={() => setShowClearConfirm(false)}
        />
      )}
    </>
  );

  if (embedded) return content;

  return (
    <Modal
      onClose={onClose}
      ariaLabel="Playback position history"
      panelClassName={PLAYER_MODAL_PANEL_CLASS}
    >
      {content}
    </Modal>
  );
}
