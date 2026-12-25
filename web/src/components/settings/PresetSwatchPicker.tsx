import { ChevronDown } from 'lucide-react';
import { useRef, useState } from 'react';
import type { VisualThemeDefinition } from '../../lib/themes';
import { useFloatingPopover } from '../../lib/useFloatingPopover';
import { DARK_VISUAL_THEME_SECTIONS, LIGHT_VISUAL_THEME_SECTIONS } from './visual-theme-tabs';

interface PresetSwatchPickerProps {
  id: string;
  onSelectPreset: (presetId: string) => void;
}

export function PresetSwatchPicker({ id, onSelectPreset }: PresetSwatchPickerProps) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  const { refs, floatingStyles, getReferenceProps, getFloatingProps } = useFloatingPopover({
    open,
    onOpenChange: setOpen,
    align: 'left',
    side: 'bottom',
    offset: 4,
    topLayer: true,
    matchAnchorWidth: true,
    maxHeightCap: 256,
    returnFocusRef: triggerRef,
  });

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
              className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-stone-200 transition hover:bg-stone-800/80"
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
    <div ref={refs.setReference} {...getReferenceProps()} className="relative">
      <button
        ref={triggerRef}
        id={id}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className="flex w-full min-w-0 items-center justify-between gap-2 rounded-lg border border-stone-800 bg-stone-900 px-2.5 py-1.5 text-left text-xs text-stone-200 transition hover:border-stone-700 focus:border-amber-500/60 focus:outline-none"
      >
        <span className="truncate text-stone-400">Choose a preset to copy…</span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-stone-400 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div
          ref={refs.setFloating}
          popover="manual"
          role="listbox"
          aria-label="Start from preset"
          style={floatingStyles}
          {...getFloatingProps()}
          className="animate-popover-in z-40 m-0 overflow-y-auto rounded-xl border border-stone-700 bg-stone-900 theme-popover-shadow"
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
        </div>
      )}
    </div>
  );
}
