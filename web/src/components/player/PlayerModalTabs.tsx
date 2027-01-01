import { Tabs } from '@base-ui/react/tabs';
import { useTranslation } from 'react-i18next';

export type PlayerModalTab = 'chapters' | 'bookmarks' | 'history';

/**
 * Shared panel classes for the tabbed player modals (Chapters, Bookmarks, History).
 * Uses a fixed desktop height (`sm:h-[42rem]`, clamped by Modal's `max-h-full`) so
 * switching tabs never causes the modal or tab bar to jump vertically.
 */
export const PLAYER_MODAL_PANEL_CLASS =
  'animate-modal-in max-w-lg rounded-2xl border border-stone-800 bg-stone-950 theme-modal-shadow sm:h-[42rem]';

interface PlayerModalTabsProps {
  activeTab: PlayerModalTab;
  showChaptersTab?: boolean;
  chapterLabel?: string;
  onSelectTab: (tab: PlayerModalTab) => void;
}

export function PlayerModalTabs({
  activeTab,
  showChaptersTab = true,
  chapterLabel,
  onSelectTab,
}: PlayerModalTabsProps) {
  const { t } = useTranslation('player');
  const resolvedChapterLabel = chapterLabel ?? t('controls.chapters');
  const tabs: Array<{ id: PlayerModalTab; label: string }> = [
    ...(showChaptersTab ? [{ id: 'chapters' as const, label: resolvedChapterLabel }] : []),
    { id: 'bookmarks', label: t('controls.bookmarks') },
    { id: 'history', label: t('controls.history') },
  ];

  return (
    <Tabs.Root
      value={activeTab}
      onValueChange={(value) => {
        if (typeof value === 'string' && value !== activeTab) {
          onSelectTab(value as PlayerModalTab);
        }
      }}
    >
      <Tabs.List
        aria-label={t('controls.navigationTabs')}
        className="hidden items-center gap-1 border-b border-stone-800/80 bg-stone-900/40 px-4 py-2 sm:flex"
      >
        {tabs.map((tab) => {
          const selected = tab.id === activeTab;
          return (
            <Tabs.Tab
              key={tab.id}
              value={tab.id}
              className={`flex-1 cursor-pointer rounded-lg px-2.5 py-1.5 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60 ${
                selected
                  ? 'bg-amber-500/15 text-amber-300'
                  : 'text-stone-400 hover:bg-stone-800/60 hover:text-stone-200'
              }`}
            >
              {tab.label}
            </Tabs.Tab>
          );
        })}
      </Tabs.List>
    </Tabs.Root>
  );
}
