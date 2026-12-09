import { Bell, Headphones, Settings, Volume2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useModalBackHandler } from '../../lib/useModalBackHandler';
import { ConnectedAudioSettingsSection } from '../admin/AudioSettingsSection';
import { ConnectedPlaybackSettingsSection } from '../admin/PlaybackSettingsSection';
import { ConnectedToneSettingsSection } from '../admin/ToneSettingsSection';

export type PlayerSettingsTab = 'playback' | 'audio' | 'sleep-timer';

interface PlayerSettingsModalProps {
  onClose: () => void;
  initialTab?: PlayerSettingsTab;
}

export function PlayerSettingsModal({
  onClose,
  initialTab = 'playback',
}: PlayerSettingsModalProps) {
  useModalBackHandler(onClose);
  const [activeTab, setActiveTab] = useState<PlayerSettingsTab>(initialTab);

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

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Player Settings"
      className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950 p-0 md:bg-black/75 md:p-4 md:backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="flex h-full w-full flex-col overflow-hidden bg-stone-950 pt-[var(--safe-inset-top)] pb-[calc(var(--safe-inset-bottom)+var(--native-bottom-chrome-height,0px))] md:h-auto md:max-w-md md:rounded-2xl md:border md:border-stone-800 md:pt-0 md:pb-0 md:[box-shadow:var(--theme-modal-shadow)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-stone-800 px-5 py-4">
          <div>
            <div className="flex items-center gap-2">
              <Settings className="h-4 w-4 shrink-0 text-amber-400" />
              <h2 className="text-base font-semibold text-stone-100">Player Settings</h2>
            </div>
            <p className="mt-0.5 text-xs text-stone-400">Synced to your account across devices.</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close player settings"
            className="rounded-lg p-1.5 text-stone-400 transition hover:bg-stone-800 hover:text-stone-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="shrink-0 border-b border-stone-800 px-5 py-2.5">
          <div className="grid grid-cols-3 gap-1 rounded-xl bg-stone-900 p-1 text-xs font-medium">
            <button
              type="button"
              onClick={() => setActiveTab('playback')}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-2 transition ${
                activeTab === 'playback'
                  ? 'bg-stone-800 text-stone-100 shadow-sm'
                  : 'text-stone-400 hover:text-stone-200'
              }`}
            >
              <Headphones className="h-3.5 w-3.5" />
              Playback
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('audio')}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-2 transition ${
                activeTab === 'audio'
                  ? 'bg-stone-800 text-stone-100 shadow-sm'
                  : 'text-stone-400 hover:text-stone-200'
              }`}
            >
              <Volume2 className="h-3.5 w-3.5" />
              Audio
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('sleep-timer')}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-2 transition ${
                activeTab === 'sleep-timer'
                  ? 'bg-stone-800 text-stone-100 shadow-sm'
                  : 'text-stone-400 hover:text-stone-200'
              }`}
            >
              <Bell className="h-3.5 w-3.5" />
              Sleep Timer
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain p-5 md:max-h-[68dvh] md:flex-none">
          {activeTab === 'playback' ? (
            <ConnectedPlaybackSettingsSection compact />
          ) : activeTab === 'audio' ? (
            <ConnectedAudioSettingsSection compact />
          ) : (
            <ConnectedToneSettingsSection />
          )}
        </div>
      </div>
    </div>
  );
}
