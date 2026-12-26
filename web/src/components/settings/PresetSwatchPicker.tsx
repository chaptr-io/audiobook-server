import { Popover } from '@base-ui/react/popover';
import { ChevronDown } from 'lucide-react';
import { useState } from 'react';
import { getFloatingViewportPadding, usePopoverScrollMask } from '../../lib/floating-viewport';
import type { VisualThemeDefinition } from '../../lib/themes';
import { DARK_VISUAL_THEME_SECTIONS, LIGHT_VISUAL_THEME_SECTIONS } from './visual-theme-tabs';

interface PresetSwatchPickerProps {
  id: string;
  onSelectPreset: (presetId: string) => void;
}

export function PresetSwatchPicker({ id, onSelectPreset }: PresetSwatchPickerProps) {
  const [open, setOpen] = useState(false);
  const [popupEl, setPopupEl] = useState<HTMLDivElement | null>(null);
  const scrollMaskStyle = usePopoverScrollMask(open, popupEl);

  const handleChoose = (preset: VisualThemeDefinition) => {
    onSelectPreset(preset.id);
    setOpen(false);
  };

  const renderGroup = (label: string, presets: readonly VisualThemeDefinition[]) => (
    <div>
      <p className="px-2.5 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wider text-stone-500">
        {label}
      </p>
      <div className="grid grid-cols-1 gap-0.5 px-1 pb-1 sm:grid-cols-2">
        {presets.map((preset) => {
          const { swatch } = preset;
          return (
            <button
              key={preset.id}
              type="button"
              role="option"
              aria-selected={false}
              onClick={() => handleChoose(preset)}
              title={`${preset.name} — ${preset.description}`}
              className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-stone-200 transition hover:bg-stone-800/80"
            >
              <span
                className="relative flex h-5 w-5 shrink-0 items-end justify-end overflow-hidden rounded p-0.5"
                style={{
                  backgroundColor: swatch.bg,
                  border: `1px solid ${swatch.border}`,
                }}
              >
                <span
                  className="absolute inset-x-0 bottom-0 h-2"
                  style={{ backgroundColor: swatch.surface }}
                />
                <span
                  className="relative h-1.5 w-1.5 rounded-full"
                  style={{ backgroundColor: swatch.accent }}
                />
              </span>
              <span className="min-w-0 flex-1 truncate font-medium">{preset.name}</span>
            </button>
          );
        })}
      </div>
    </div>
  );

  return (
    <div className="relative">
      <Popover.Root open={open} onOpenChange={setOpen} modal={false}>
        <Popover.Trigger
          id={id}
          aria-haspopup="listbox"
          className="flex w-full min-w-0 cursor-pointer items-center justify-between gap-2 rounded-lg border border-stone-800 bg-stone-900 px-2.5 py-1.5 text-left text-xs text-stone-200 transition hover:border-stone-700 focus:border-amber-500/60 focus:outline-none"
        >
          <span className="truncate text-stone-400">Choose a preset to copy…</span>
          <ChevronDown
            className={`h-3.5 w-3.5 shrink-0 text-stone-400 transition-transform ${open ? 'rotate-180' : ''}`}
          />
        </Popover.Trigger>

        {open && (
          <Popover.Portal>
            <Popover.Positioner
              side="bottom"
              align="start"
              sideOffset={4}
              collisionPadding={getFloatingViewportPadding(8)}
              className="z-[64]"
            >
              <Popover.Popup
                ref={setPopupEl}
                role="listbox"
                aria-label="Start from preset"
                style={scrollMaskStyle}
                className="animate-popover-in m-0 max-h-[min(256px,var(--available-height))] min-w-[var(--anchor-width)] max-w-[calc(100vw-1rem)] overflow-y-auto rounded-xl border border-stone-700 bg-stone-900 theme-popover-shadow outline-none"
              >
                {DARK_VISUAL_THEME_SECTIONS.map((section, idx) => (
                  <div key={`dark-${section.id}`}>
                    {idx > 0 && <div className="mx-2 border-t border-stone-800" />}
                    {renderGroup(
                      section.id === 'developer' ? 'Dark — Terminal & IDE' : 'Dark',
                      section.themes
                    )}
                  </div>
                ))}
                <div className="mx-2 border-t border-stone-800" />
                {LIGHT_VISUAL_THEME_SECTIONS.map((section, idx) => (
                  <div key={`light-${section.id}`}>
                    {idx > 0 && <div className="mx-2 border-t border-stone-800" />}
                    {renderGroup(
                      section.id === 'developer' ? 'Light — Terminal & IDE' : 'Light',
                      section.themes
                    )}
                  </div>
                ))}
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        )}
      </Popover.Root>
    </div>
  );
}
