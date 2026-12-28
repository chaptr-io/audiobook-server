import { Tabs } from '@base-ui/react/tabs';
import { Bell, Headphones, Settings, Volume2, X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ConnectedAudioSettingsSection } from '../admin/AudioSettingsSection';
import { ConnectedPlaybackSettingsSection } from '../admin/PlaybackSettingsSection';
import { ConnectedToneSettingsSection } from '../admin/ToneSettingsSection';
import { Modal } from '../ui/Modal';

export type PlayerSettingsTab = 'playback' | 'audio' | 'sleep-timer';

interface PlayerSettingsModalProps {
  onClose: () => void;
  initialTab?: PlayerSettingsTab;
}

export function PlayerSettingsModal({
  onClose,
  initialTab = 'playback',
}: PlayerSettingsModalProps) {
  const { t } = useTranslation(['player', 'settings']);
  const [activeTab, setActiveTab] = useState<PlayerSettingsTab>(initialTab);

  return (
    <Modal
      onClose={onClose}
      ariaLabel={t('player:modals.playerSettingsTitle')}
      backdropClassName="max-md:bg-stone-950"
      viewportClassName="max-md:!p-0"
      panelClassName="h-full bg-stone-950 pt-[var(--safe-inset-top)] pb-[max(var(--native-bottom-chrome-height,0px),var(--safe-inset-bottom,0px))] md:h-[42rem] md:max-w-md md:rounded-2xl md:border md:border-stone-800 md:pt-0 md:pb-0 md:[box-shadow:var(--theme-modal-shadow)]"
    >
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-stone-800 px-5 py-4">
        <div>
          <div className="flex items-center gap-2">
            <Settings className="h-4 w-4 shrink-0 text-amber-400" />
            <h2 className="text-base font-semibold text-stone-100">
              {t('player:modals.playerSettingsTitle')}
            </h2>
          </div>
          <p className="mt-0.5 text-xs text-stone-400">
            {t('player:modals.playerSettingsSubtitle')}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('player:modals.closePlayerSettings')}
          className="rounded-lg p-1.5 text-stone-400 transition hover:bg-stone-800 hover:text-stone-100"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="shrink-0 border-b border-stone-800 px-5 py-2.5">
        <Tabs.Root
          value={activeTab}
          onValueChange={(value) => {
            if (typeof value === 'string') setActiveTab(value as PlayerSettingsTab);
          }}
        >
          <Tabs.List
            aria-label={t('player:modals.playerSettingsTitle')}
            className="grid grid-cols-3 gap-1 rounded-xl bg-stone-900 p-1 text-xs font-medium"
          >
            <Tabs.Tab
              value="playback"
              className={`inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg py-2 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60 ${
                activeTab === 'playback'
                  ? 'bg-stone-800 text-stone-100 shadow-sm'
                  : 'text-stone-400 hover:text-stone-200'
              }`}
            >
              <Headphones className="h-3.5 w-3.5" />
              {t('settings:tabs.playback')}
            </Tabs.Tab>
            <Tabs.Tab
              value="audio"
              className={`inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg py-2 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60 ${
                activeTab === 'audio'
                  ? 'bg-stone-800 text-stone-100 shadow-sm'
                  : 'text-stone-400 hover:text-stone-200'
              }`}
            >
              <Volume2 className="h-3.5 w-3.5" />
              {t('settings:tabs.audio')}
            </Tabs.Tab>
            <Tabs.Tab
              value="sleep-timer"
              className={`inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg py-2 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60 ${
                activeTab === 'sleep-timer'
                  ? 'bg-stone-800 text-stone-100 shadow-sm'
                  : 'text-stone-400 hover:text-stone-200'
              }`}
            >
              <Bell className="h-3.5 w-3.5" />
              {t('settings:tabs.sleepTimer')}
            </Tabs.Tab>
          </Tabs.List>
        </Tabs.Root>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain p-5">
        {activeTab === 'playback' ? (
          <ConnectedPlaybackSettingsSection compact />
        ) : activeTab === 'audio' ? (
          <ConnectedAudioSettingsSection compact />
        ) : (
          <ConnectedToneSettingsSection />
        )}
      </div>
    </Modal>
  );
}
