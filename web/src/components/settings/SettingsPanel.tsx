import { ChevronDown, ChevronUp, Lock, Unlock } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';

export interface SettingsPanelProps {
  title: string;
  summary?: ReactNode;
  defaultOpen?: boolean;
  autoOpen?: boolean;
  lockable?: boolean;
  overflowVisible?: boolean;
  bodyClassName?: string;
  children: ReactNode;
}

export function SettingsPanel({
  title,
  summary,
  defaultOpen = false,
  autoOpen = false,
  lockable = true,
  overflowVisible = false,
  bodyClassName = 'divide-y divide-stone-800/70',
  children,
}: SettingsPanelProps) {
  const [open, setOpen] = useState(Boolean(defaultOpen || autoOpen));
  const [locked, setLocked] = useState(true);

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

        {lockable && (
          <div className="flex shrink-0 items-center justify-center border-l border-stone-800/70 px-2.5 py-2">
            <button
              type="button"
              onClick={() => setLocked((prev) => !prev)}
              aria-label={locked ? `Unlock ${title}` : `Lock ${title}`}
              aria-pressed={!locked}
              title={locked ? `Unlock ${title} panel to edit` : `Lock ${title} panel`}
              className={`inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border transition ${
                locked
                  ? 'border-stone-700 bg-stone-950 text-stone-400 hover:border-amber-500/50 hover:text-amber-300'
                  : 'border-amber-500/60 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25'
              }`}
            >
              {locked ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
            </button>
          </div>
        )}
      </div>

      {open &&
        (lockable ? (
          <fieldset
            disabled={locked}
            className={`m-0 min-w-0 border-0 border-t border-stone-800/80 p-0 ${
              locked ? 'pointer-events-none select-none opacity-60' : ''
            }`}
          >
            <div className={bodyClassName}>{children}</div>
          </fieldset>
        ) : (
          <div className="min-w-0 border-t border-stone-800/80">
            <div className={bodyClassName}>{children}</div>
          </div>
        ))}
    </section>
  );
}
