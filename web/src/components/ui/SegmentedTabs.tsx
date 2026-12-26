import { Tabs } from '@base-ui/react/tabs';
import type { ReactNode } from 'react';

export interface SegmentedTabItem<T extends string> {
  id: T;
  label: string;
  icon?: ReactNode;
  badge?: ReactNode;
  className?: string;
  disabled?: boolean;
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
  const handleValueChange = (value: unknown) => {
    if (typeof value === 'string') {
      onChange(value as T);
    }
  };

  if (inline) {
    return (
      <Tabs.Root value={activeTab} onValueChange={handleValueChange} className="inline-flex">
        <Tabs.List
          aria-label={ariaLabel}
          className={`inline-flex rounded-xl border border-stone-800/80 bg-stone-900/60 p-1 ${listClassName ?? ''}`}
        >
          {tabs.map((tab) => {
            const isActive = tab.id === activeTab;
            return (
              <Tabs.Tab
                key={tab.id}
                value={tab.id}
                disabled={tab.disabled}
                className={`inline-flex cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60 disabled:cursor-not-allowed disabled:opacity-50 ${
                  isActive
                    ? 'bg-stone-800 text-stone-100 shadow-sm ring-1 ring-stone-700/60'
                    : 'text-stone-400 hover:bg-stone-800/40 hover:text-stone-200'
                } ${tab.className ?? ''}`}
              >
                {tab.icon}
                <span>{tab.label}</span>
                {tab.badge}
              </Tabs.Tab>
            );
          })}
        </Tabs.List>
      </Tabs.Root>
    );
  }

  return (
    <Tabs.Root
      value={activeTab}
      onValueChange={handleValueChange}
      className="rounded-xl border border-stone-800/80 bg-stone-900/60 p-1"
    >
      <Tabs.List
        aria-label={ariaLabel}
        className={`grid gap-1 text-xs font-medium ${listClassName ?? ''}`}
      >
        {tabs.map((tab) => {
          const isActive = tab.id === activeTab;
          return (
            <Tabs.Tab
              key={tab.id}
              value={tab.id}
              disabled={tab.disabled}
              className={`inline-flex cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-2 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60 disabled:cursor-not-allowed disabled:opacity-50 sm:px-3 ${
                isActive
                  ? 'bg-stone-800 text-stone-100 shadow-sm ring-1 ring-stone-700/60'
                  : 'text-stone-400 hover:bg-stone-800/40 hover:text-stone-200'
              } ${tab.className ?? ''}`}
            >
              {tab.icon}
              <span>{tab.label}</span>
              {tab.badge}
            </Tabs.Tab>
          );
        })}
      </Tabs.List>
    </Tabs.Root>
  );
}
