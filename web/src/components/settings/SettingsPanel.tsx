import { ChevronDown, ChevronUp } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';

export interface SettingsPanelProps {
  title: string;
  summary?: ReactNode;
  defaultOpen?: boolean;
  autoOpen?: boolean;
  overflowVisible?: boolean;
  bodyClassName?: string;
  children: ReactNode;
}

export function SettingsPanel({
  title,
  summary,
  defaultOpen = false,
  autoOpen = false,
  overflowVisible = false,
  bodyClassName = 'divide-y divide-stone-800/70',
  children,
}: SettingsPanelProps) {
  const [open, setOpen] = useState(Boolean(defaultOpen || autoOpen));

  useEffect(() => {
    if (autoOpen) {
      setOpen(true);
    }
  }, [autoOpen]);

  return (
    <section
      className={`${overflowVisible ? 'overflow-visible' : 'overflow-hidden'} rounded-xl border border-stone-800 bg-stone-900/60`}
    >
      <div className="flex items-stretch">
        <button
          type="button"
          onClick={() => setOpen((prev) => !prev)}
          aria-expanded={open}
          className="flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-3 py-2.5 pl-4 pr-3 text-left transition hover:bg-stone-800/40"
        >
          <h3 className="min-w-0 truncate text-xs font-semibold uppercase tracking-wider text-stone-400">
            {title}
          </h3>
          <div className="flex shrink-0 items-center gap-2">
            {summary !== undefined && summary !== null && (
              <span className="rounded-full bg-stone-800/90 px-2 py-0.5 text-[11px] font-medium text-stone-300">
                {summary}
              </span>
            )}
            {open ? (
              <ChevronUp className="h-4 w-4 text-stone-400" />
            ) : (
              <ChevronDown className="h-4 w-4 text-stone-400" />
            )}
          </div>
        </button>
      </div>

      {open && (
        <div className="min-w-0 border-t border-stone-800/80">
          <div className={bodyClassName}>{children}</div>
        </div>
      )}
    </section>
  );
}
