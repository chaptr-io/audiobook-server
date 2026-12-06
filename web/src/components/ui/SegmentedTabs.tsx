import type { ReactNode } from 'react';

export interface SegmentedTabItem<T extends string> {
  id: T;
  label: string;
  icon?: ReactNode;
  badge?: ReactNode;
  className?: string;
}

export interface SegmentedTabsProps<T extends string> {
  ariaLabel: string;
  tabs: SegmentedTabItem<T>[];
  activeTab: T;
  onChange: (tab: T) => void;
  inline?: boolean;
  listClassName?: string;
}

export function SegmentedTabs<T extends string>({
  ariaLabel,
  tabs,
  activeTab,
  onChange,
  inline = false,
  listClassName,
}: SegmentedTabsProps<T>) {
  if (inline) {
    return (
      <div
        role="tablist"
        aria-label={ariaLabel}
        className={`inline-flex rounded-xl border border-stone-800/80 bg-stone-900/60 p-1 ${listClassName ?? ''}`}
      >
        {tabs.map((tab) => {
          const isActive = tab.id === activeTab;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => onChange(tab.id)}
              className={`inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                isActive
                  ? 'bg-stone-800 text-stone-100 shadow-sm ring-1 ring-stone-700/60'
                  : 'text-stone-400 hover:bg-stone-800/40 hover:text-stone-200'
              } ${tab.className ?? ''}`}
            >
              {tab.icon}
              <span>{tab.label}</span>
              {tab.badge}
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-stone-800/80 bg-stone-900/60 p-1">
      <div
        role="tablist"
        aria-label={ariaLabel}
        className={`grid gap-1 text-xs font-medium ${listClassName ?? ''}`}
      >
        {tabs.map((tab) => {
          const isActive = tab.id === activeTab;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => onChange(tab.id)}
              className={`inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-2 transition sm:px-3 ${
                isActive
                  ? 'bg-stone-800 text-stone-100 shadow-sm ring-1 ring-stone-700/60'
                  : 'text-stone-400 hover:bg-stone-800/40 hover:text-stone-200'
              } ${tab.className ?? ''}`}
            >
              {tab.icon}
              <span>{tab.label}</span>
              {tab.badge}
            </button>
          );
        })}
      </div>
    </div>
  );
}
