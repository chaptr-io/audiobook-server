import { Collapsible } from '@base-ui/react/collapsible';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';

export const SETTINGS_PANEL_STATE_STORAGE_KEY = 'audiobook_settings_panels_v1';

function readSavedPanelStateMap(): Record<string, boolean> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(SETTINGS_PANEL_STATE_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const result: Record<string, boolean> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === 'boolean') {
        result[key] = value;
      }
    }
    return result;
  } catch {
    return {};
  }
}

export function getSavedSettingsPanelOpen(panelKey: string): boolean | undefined {
  const map = readSavedPanelStateMap();
  return Object.hasOwn(map, panelKey) ? map[panelKey] : undefined;
}

export function saveSettingsPanelOpen(panelKey: string, open: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    const map = readSavedPanelStateMap();
    map[panelKey] = open;
    window.localStorage.setItem(SETTINGS_PANEL_STATE_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage errors (private browsing, quota exceeded, etc.)
  }
}

export interface SettingsPanelProps {
  title: string;
  summary?: ReactNode;
  defaultOpen?: boolean;
  autoOpen?: boolean;
  /** Incrementing trigger that re-opens the panel each time it increases (> 0). */
  autoOpenKey?: number;
  /** Optional explicit localStorage key; defaults to `title`. */
  storageKey?: string;
  /** Persist open/collapsed state in localStorage (defaults to true). */
  persist?: boolean;
  overflowVisible?: boolean;
  bodyClassName?: string;
  children: ReactNode;
}

export function SettingsPanel({
  title,
  summary,
  defaultOpen = false,
  autoOpen = false,
  autoOpenKey,
  storageKey,
  persist = true,
  overflowVisible = false,
  bodyClassName = 'divide-y divide-stone-800/70',
  children,
}: SettingsPanelProps) {
  const panelKey = (storageKey ?? title).trim();
  const [open, setOpen] = useState(() => {
    if (autoOpen || (autoOpenKey !== undefined && autoOpenKey > 0)) return true;
    if (persist && panelKey) {
      const saved = getSavedSettingsPanelOpen(panelKey);
      if (saved !== undefined) return saved;
    }
    return Boolean(defaultOpen);
  });

  useEffect(() => {
    if (autoOpen) {
      setOpen(true);
    }
  }, [autoOpen]);

  useEffect(() => {
    if (autoOpenKey !== undefined && autoOpenKey > 0) {
      setOpen(true);
    }
  }, [autoOpenKey]);

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (persist && panelKey) {
      saveSettingsPanelOpen(panelKey, next);
    }
  };

  return (
    <Collapsible.Root
      open={open}
      onOpenChange={handleOpenChange}
      render={<section />}
      className={`${overflowVisible ? 'overflow-visible' : 'overflow-hidden'} rounded-xl border border-stone-800 bg-stone-900/60`}
    >
      <div className="flex items-stretch">
        <Collapsible.Trigger className="flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-3 py-2.5 pl-4 pr-3 text-left transition hover:bg-stone-800/40">
          <div className="flex min-w-0 flex-1 flex-col items-start gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
            <h2 className="min-w-0 max-w-full truncate text-xs font-semibold uppercase tracking-wider text-stone-400">
              {title}
            </h2>
            {summary !== undefined && summary !== null && (
              <span className="max-w-full truncate rounded-full bg-stone-800/90 px-2 py-0.5 text-[11px] font-medium text-stone-300 sm:max-w-[60%] sm:shrink-0">
                {summary}
              </span>
            )}
          </div>
          {open ? (
            <ChevronUp className="h-4 w-4 shrink-0 text-stone-400" />
          ) : (
            <ChevronDown className="h-4 w-4 shrink-0 text-stone-400" />
          )}
        </Collapsible.Trigger>
      </div>

      <Collapsible.Panel keepMounted={false} className="min-w-0 border-t border-stone-800/80">
        <div className={bodyClassName}>{children}</div>
      </Collapsible.Panel>
    </Collapsible.Root>
  );
}
