export type PlayerModalTab = 'chapters' | 'bookmarks' | 'history';

interface PlayerModalTabsProps {
  activeTab: PlayerModalTab;
  showChaptersTab?: boolean;
  chapterLabel?: string;
  onSelectTab: (tab: PlayerModalTab) => void;
}

export function PlayerModalTabs({
  activeTab,
  showChaptersTab = true,
  chapterLabel = 'Chapters',
  onSelectTab,
}: PlayerModalTabsProps) {
  const tabs: Array<{ id: PlayerModalTab; label: string }> = [
    ...(showChaptersTab ? [{ id: 'chapters' as const, label: chapterLabel }] : []),
    { id: 'bookmarks', label: 'Bookmarks' },
    { id: 'history', label: 'History' },
  ];

  return (
    <div
      role="tablist"
      aria-label="Player navigation tabs"
      className="hidden items-center gap-1 border-b border-stone-800/80 bg-stone-900/40 px-4 py-2 sm:flex"
    >
      {tabs.map((tab) => {
        const selected = tab.id === activeTab;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={selected}
            onClick={() => {
              if (!selected) onSelectTab(tab.id);
            }}
            className={`flex-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
              selected
                ? 'bg-amber-500/15 text-amber-300'
                : 'text-stone-400 hover:bg-stone-800/60 hover:text-stone-200'
            }`}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}
