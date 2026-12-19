import { ChevronDown, Info, RotateCcw } from 'lucide-react';
import { type CSSProperties, useEffect, useState } from 'react';
import {
  BORDER_COMPONENT_KEYS,
  BORDER_PRESET_STRENGTH,
  type BorderComponentKey,
  type BorderComponentOverrides,
  type BorderStylePreset,
  type ChameleonMode,
  type ComponentBorderPreset,
  DEFAULT_THEME_STYLE,
  pruneBorderOverrides,
  pruneShadowOverrides,
  type RadiusStylePreset,
  resolveComponentBorder,
  resolveComponentShadow,
  SHADOW_COMPONENT_KEYS,
  SHADOW_PRESET_STRENGTH,
  type ShadowComponentKey,
  type ShadowComponentOverrides,
  type ShadowStylePreset,
  type ShadowTintMode,
  type SurfaceEffectPreset,
  type ThemeStyleSettings,
} from '../../lib/theme-style';
import { isValidHexColor, VISUAL_THEMES } from '../../lib/themes';
import { ClearableInput } from '../ui/ClearableInput';
import { Select } from '../ui/Select';
import { LockableSlider } from './LockableSlider';

function PanelResetButton({ onClick, title }: { onClick: () => void; title: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-stone-800 bg-stone-900 px-2 py-1 text-[11px] font-medium text-stone-400 transition hover:border-stone-700 hover:text-stone-100"
      title={title}
    >
      <RotateCcw className="h-3 w-3" />
      Reset
    </button>
  );
}

export interface ThemeStyleControlsProps {
  idPrefix: string;
  value: ThemeStyleSettings;
  accentHex: string;
  onChange: (next: ThemeStyleSettings, immediate?: boolean) => void;
  compact?: boolean;
  favoriteThemeIds?: readonly string[];
}

const BORDER_OPTIONS: ReadonlyArray<{ id: BorderStylePreset; label: string; hint: string }> = [
  { id: 'none', label: 'None', hint: 'Hide all neutral borders' },
  { id: 'minimal', label: 'Minimal', hint: 'Hide card borders, keep inputs & modals' },
  { id: 'subtle', label: 'Subtle', hint: 'Softer, lower-contrast borders (default)' },
  { id: 'default', label: 'Standard', hint: 'Full-contrast theme borders' },
];

const COMPONENT_BORDER_OPTIONS: ReadonlyArray<{ id: ComponentBorderPreset; label: string }> = [
  { id: 'none', label: 'None' },
  { id: 'subtle', label: 'Subtle' },
  { id: 'default', label: 'Standard' },
];

const BORDER_COMPONENT_DEFS: ReadonlyArray<{
  key: BorderComponentKey;
  label: string;
  hint: string;
}> = [
  { key: 'cards', label: 'Cards', hint: 'Book, series, author & narrator cards' },
  { key: 'panels', label: 'Panels & dividers', hint: 'Containers, sections & list dividers' },
  { key: 'inputs', label: 'Inputs & controls', hint: 'Fields, selects, switches & checkboxes' },
  { key: 'modals', label: 'Modals & dialogs', hint: 'Dialog & confirmation panels' },
  {
    key: 'popovers',
    label: 'Menus, popovers & toasts',
    hint: 'Dropdowns, search, filters & toasts',
  },
  { key: 'headers', label: 'Headers', hint: 'Top bar & page header borders' },
  { key: 'sidebar', label: 'Sidebar & nav menu', hint: 'Sidebar divider & mobile dock border' },
];

const SHADOW_OPTIONS: ReadonlyArray<{ id: ShadowStylePreset; label: string }> = [
  { id: 'none', label: 'None' },
  { id: 'subtle', label: 'Subtle' },
  { id: 'default', label: 'Standard' },
  { id: 'dramatic', label: 'Dramatic' },
];

const RADIUS_OPTIONS: ReadonlyArray<{ id: RadiusStylePreset; label: string }> = [
  { id: 'sharp', label: 'Sharp' },
  { id: 'default', label: 'Default' },
  { id: 'rounded', label: 'Rounded' },
];

const SURFACE_EFFECT_OPTIONS: ReadonlyArray<{
  id: SurfaceEffectPreset;
  label: string;
  hint: string;
}> = [
  { id: 'auto', label: 'Auto', hint: 'Use each theme’s signature effect (if any)' },
  { id: 'none', label: 'None', hint: 'Disable all surface overlays and glow' },
  { id: 'scanlines', label: 'Scanlines', hint: 'Subtle retro CRT scanline overlay' },
  { id: 'paper-grain', label: 'Paper', hint: 'Fine tactile paper grain texture' },
  { id: 'neon-glow', label: 'Neon', hint: 'Subtle accent-tinted neon edge glow' },
  { id: 'dot-matrix', label: 'Dot matrix', hint: 'Subtle print & halftone dot pattern' },
  { id: 'blueprint-grid', label: 'Blueprint', hint: 'Faint technical graph-paper grid lines' },
  { id: 'film-grain', label: 'Film grain', hint: 'Soft cinema vignette & fine grain' },
];

const CHAMELEON_OPTIONS: ReadonlyArray<{ id: ChameleonMode; label: string; hint: string }> = [
  { id: 'off', label: 'Off', hint: 'Use the selected theme palette as-is' },
  { id: 'accent', label: 'Accent', hint: 'Tint the accent color from the playing book cover' },
  { id: 'full', label: 'Full', hint: 'Tint surfaces and accent from the playing book cover' },
];

const HOURS = Array.from({ length: 24 }, (_, h) => h);
const LIGHT_THEME_OPTIONS = VISUAL_THEMES.filter((t) => t.mode === 'light');
const DARK_THEME_OPTIONS = VISUAL_THEMES.filter((t) => t.mode === 'dark');
const VISUAL_THEME_BY_ID = new Map<string, (typeof VISUAL_THEMES)[number]>(
  VISUAL_THEMES.map((t) => [t.id, t])
);

function buildCircadianThemeOptions(
  primaryMode: 'light' | 'dark',
  favoriteThemeIds: readonly string[]
) {
  const favorites = favoriteThemeIds
    .map((id) => VISUAL_THEME_BY_ID.get(id))
    .filter((t): t is (typeof VISUAL_THEMES)[number] => Boolean(t));
  const favoriteSet = new Set(favorites.map((t) => t.id));

  const lightGroup = {
    label: 'Light themes',
    options: LIGHT_THEME_OPTIONS.filter((t) => !favoriteSet.has(t.id)).map((t) => ({
      value: t.id,
      label: t.name,
    })),
  };
  const darkGroup = {
    label: 'Dark themes',
    options: DARK_THEME_OPTIONS.filter((t) => !favoriteSet.has(t.id)).map((t) => ({
      value: t.id,
      label: t.name,
    })),
  };

  const groups = primaryMode === 'light' ? [lightGroup, darkGroup] : [darkGroup, lightGroup];
  if (favorites.length > 0) {
    groups.unshift({
      label: 'Favorites',
      options: favorites.map((t) => ({ value: t.id, label: t.name })),
    });
  }
  return groups;
}

function buildRangeTrackStyle(value: number, min: number, max: number): CSSProperties {
  const span = max - min;
  const pct = span > 0 ? Math.max(0, Math.min(100, ((value - min) / span) * 100)) : 0;
  return {
    background: `linear-gradient(to right, var(--theme-accent, var(--color-amber-500, #f59e0b)) ${pct}%, color-mix(in oklab, var(--color-stone-400, #a8a29e) 28%, var(--color-stone-900, #1c1917)) ${pct}%)`,
    height: '6px',
    borderRadius: '9999px',
  };
}

const SHADOW_COMPONENT_DEFS: ReadonlyArray<{
  key: ShadowComponentKey;
  label: string;
  hint: string;
}> = [
  { key: 'cards', label: 'Cards', hint: 'Book, series, author & narrator cards' },
  { key: 'covers', label: 'Covers', hint: 'Detail, hero & player cover art' },
  { key: 'modals', label: 'Modals & dialogs', hint: 'Dialog & confirmation panels' },
  {
    key: 'popovers',
    label: 'Menus, popovers & toasts',
    hint: 'Dropdowns, search, filters & toasts',
  },
  { key: 'sheets', label: 'Player & sheets', hint: 'Player bar, mini-player & bottom sheets' },
  { key: 'toolbars', label: 'Toolbars & headers', hint: 'Page headers, toolbars & UI pills' },
];

function formatShadowLabel(preset: ShadowStylePreset, strength: number): string {
  if (preset === 'none' || strength <= 0) return 'Off';
  return SHADOW_OPTIONS.find((opt) => opt.id === preset)?.label ?? preset;
}

function formatBorderLabel(preset: BorderStylePreset | ComponentBorderPreset): string {
  if (preset === 'none') return 'Off';
  if (preset === 'minimal') return 'Inputs & modals only';
  if (preset === 'subtle') return 'Subtle';
  return 'Standard';
}

interface ComponentBorderRowProps {
  def: (typeof BORDER_COMPONENT_DEFS)[number];
  style: ThemeStyleSettings;
  onChange: (next: ThemeStyleSettings, immediate?: boolean) => void;
}

function ComponentBorderRow({ def, style, onChange }: ComponentBorderRowProps) {
  const resolved = resolveComponentBorder(style, def.key);
  const isOverridden = style.borderOverrides[def.key] !== undefined;

  const updateComponent = (preset: ComponentBorderPreset) => {
    const merged: BorderComponentOverrides = {
      ...style.borderOverrides,
      [def.key]: preset,
    };
    onChange(
      {
        ...style,
        borderOverrides: pruneBorderOverrides(merged, style),
      },
      true
    );
  };

  const resetComponent = () => {
    const { [def.key]: _removed, ...rest } = style.borderOverrides;
    onChange({ ...style, borderOverrides: rest }, true);
  };

  return (
    <div className="space-y-2 rounded-lg border border-stone-800/80 bg-stone-900/40 p-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-medium text-stone-100">{def.label}</span>
            {isOverridden && (
              <span
                className="inline-block h-1.5 w-1.5 rounded-full bg-amber-400"
                aria-hidden="true"
              />
            )}
          </div>
          <p className="truncate text-[11px] text-stone-400">{def.hint}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {isOverridden && (
            <PanelResetButton
              title={`Reset ${def.label.toLowerCase()} borders to master`}
              onClick={resetComponent}
            />
          )}
          <span className="text-[11px] text-stone-400">{formatBorderLabel(resolved)}</span>
        </div>
      </div>

      <div
        role="radiogroup"
        aria-label={`${def.label} border style`}
        className="grid grid-cols-3 gap-1 rounded-lg border border-stone-800 bg-stone-950/70 p-0.5"
      >
        {COMPONENT_BORDER_OPTIONS.map((opt) => {
          const active = resolved === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => updateComponent(opt.id)}
              className={`cursor-pointer rounded-md px-1.5 py-1 text-[11px] font-medium transition ${
                active
                  ? 'bg-amber-500/20 text-amber-300'
                  : 'text-stone-400 hover:bg-stone-800/70 hover:text-stone-200'
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

interface MasterBordersCardProps {
  value: ThemeStyleSettings;
  onChange: (next: ThemeStyleSettings, immediate?: boolean) => void;
}

function MasterBordersCard({ value, onChange }: MasterBordersCardProps) {
  const [showInfo, setShowInfo] = useState(false);
  const [showPerComponent, setShowPerComponent] = useState(false);

  const overrideKeys = BORDER_COMPONENT_KEYS.filter((k) => value.borderOverrides[k] !== undefined);
  const overrideCount = overrideKeys.length;
  const isDirty =
    value.borders !== DEFAULT_THEME_STYLE.borders ||
    value.borderStrength !== DEFAULT_THEME_STYLE.borderStrength ||
    overrideCount > 0;

  const handleMasterPreset = (preset: BorderStylePreset) => {
    onChange(
      {
        ...value,
        borders: preset,
        borderStrength: BORDER_PRESET_STRENGTH[preset],
        borderOverrides: {},
      },
      true
    );
  };

  return (
    <div className="space-y-2.5 rounded-xl border border-stone-800 bg-stone-950/60 p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <span className="text-xs font-semibold text-stone-100">Borders</span>
          <button
            type="button"
            aria-label="What Borders affects"
            aria-expanded={showInfo}
            onClick={() => setShowInfo((prev) => !prev)}
            className={`inline-flex h-4 w-4 items-center justify-center rounded-full transition ${
              showInfo ? 'text-amber-300' : 'text-stone-500 hover:text-stone-200'
            }`}
            title="Where borders are applied"
          >
            <Info className="h-3.5 w-3.5" />
          </button>
        </div>
        <div className="flex items-center gap-2">
          {isDirty && (
            <PanelResetButton
              title="Reset borders to default"
              onClick={() =>
                onChange(
                  {
                    ...value,
                    borders: DEFAULT_THEME_STYLE.borders,
                    borderStrength: DEFAULT_THEME_STYLE.borderStrength,
                    borderOverrides: {},
                  },
                  true
                )
              }
            />
          )}
          <span className="text-[11px] text-stone-400">
            {overrideCount > 0 ? 'Custom' : formatBorderLabel(value.borders)}
          </span>
        </div>
      </div>

      {showInfo && (
        <p className="rounded-lg border border-stone-800/80 bg-stone-900/70 px-2.5 py-2 text-[11px] leading-relaxed text-stone-300">
          Controls neutral structural borders and dividers globally or per component (cards, panels
          &amp; dividers, inputs, modals, menus/popovers, headers, and sidebar/nav menu). Focus
          rings and accent borders stay visible.
        </p>
      )}

      <div
        role="radiogroup"
        aria-label="Border style"
        className="grid grid-cols-4 gap-1 rounded-lg border border-stone-800 bg-stone-900/80 p-0.5"
      >
        {BORDER_OPTIONS.map((opt) => {
          const active = overrideCount === 0 && value.borders === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              role="radio"
              aria-checked={active}
              title={opt.hint}
              onClick={() => handleMasterPreset(opt.id)}
              className={`cursor-pointer rounded-md px-1.5 py-1 text-[11px] font-medium transition ${
                active
                  ? 'bg-amber-500/20 text-amber-300'
                  : 'text-stone-400 hover:bg-stone-800/70 hover:text-stone-200'
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>

      <div className="border-t border-stone-800/70 pt-2.5">
        <button
          type="button"
          aria-expanded={showPerComponent}
          onClick={() => setShowPerComponent((prev) => !prev)}
          className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-1 py-0.5 text-left text-[11px] font-medium text-stone-300 transition hover:text-stone-100"
        >
          <span className="flex items-center gap-2">
            <span>Customize per component</span>
            {overrideCount > 0 && (
              <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                {overrideCount} customized
              </span>
            )}
          </span>
          <ChevronDown
            className={`h-3.5 w-3.5 shrink-0 text-stone-400 transition-transform ${
              showPerComponent ? 'rotate-180' : ''
            }`}
          />
        </button>

        {showPerComponent && (
          <div className="mt-2.5 space-y-2">
            {BORDER_COMPONENT_DEFS.map((def) => (
              <ComponentBorderRow key={def.key} def={def} style={value} onChange={onChange} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

interface ShadowTintPickerProps {
  tintAriaLabel: string;
  colorInputId: string;
  colorInputName: string;
  hexInputId: string;
  hexInputName: string;
  tint: ShadowTintMode;
  accentHex: string;
  disabled: boolean;
  fullWidth?: boolean;
  onChangeTint: (next: ShadowTintMode, immediate: boolean) => void;
}

function ShadowTintPicker({
  tintAriaLabel,
  colorInputId,
  colorInputName,
  hexInputId,
  hexInputName,
  tint,
  accentHex,
  disabled,
  fullWidth = false,
  onChangeTint,
}: ShadowTintPickerProps) {
  const isCustomTint = tint !== 'default' && tint !== 'accent';
  const customTintHex = isCustomTint ? tint : accentHex;
  const [tintHexDraft, setTintHexDraft] = useState<string>(customTintHex);

  useEffect(() => {
    if (isCustomTint) {
      setTintHexDraft(tint);
    }
  }, [isCustomTint, tint]);

  const handleTintMode = (mode: 'default' | 'accent' | 'custom') => {
    const nextTint: ShadowTintMode =
      mode === 'custom'
        ? isValidHexColor(tintHexDraft.trim().toLowerCase())
          ? (tintHexDraft.trim().toLowerCase() as `#${string}`)
          : (accentHex.toLowerCase() as `#${string}`)
        : mode;
    if (mode === 'custom') {
      setTintHexDraft(nextTint);
    }
    onChangeTint(nextTint, true);
  };

  const showCustomInputs = isCustomTint && !disabled;

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <div
        role="radiogroup"
        aria-label={tintAriaLabel}
        className={`rounded-lg border border-stone-800 bg-stone-900/80 p-0.5 ${
          fullWidth && !showCustomInputs ? 'grid w-full grid-cols-3 gap-1' : 'inline-flex'
        }`}
      >
        {(
          [
            { id: 'default', label: 'Neutral' },
            { id: 'accent', label: 'Accent' },
            { id: 'custom', label: 'Custom' },
          ] as const
        ).map((opt) => {
          const active = opt.id === 'custom' ? isCustomTint : tint === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              role="radio"
              aria-checked={active}
              disabled={disabled}
              onClick={() => handleTintMode(opt.id)}
              className={`cursor-pointer rounded-md px-2 py-1 text-[11px] font-medium transition disabled:cursor-not-allowed disabled:opacity-40 ${
                active
                  ? 'bg-amber-500/20 text-amber-300'
                  : 'text-stone-400 hover:bg-stone-800/70 hover:text-stone-200'
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>

      {showCustomInputs && (
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <input
            id={colorInputId}
            name={colorInputName}
            type="color"
            aria-label={`${tintAriaLabel} color`}
            value={customTintHex}
            onChange={(e) => {
              const hex = e.target.value.toLowerCase();
              if (isValidHexColor(hex)) {
                setTintHexDraft(hex);
                onChangeTint(hex as `#${string}`, false);
              }
            }}
            className="h-7 w-7 shrink-0 cursor-pointer rounded border border-stone-700 bg-transparent p-0"
          />
          <ClearableInput
            id={hexInputId}
            name={hexInputName}
            type="text"
            clearSize="sm"
            wrapperClassName="min-w-0 flex-1"
            aria-label={`${tintAriaLabel} hex`}
            value={tintHexDraft}
            maxLength={7}
            spellCheck={false}
            onChange={(e) => {
              const raw = e.target.value;
              setTintHexDraft(raw);
              const normalized = raw.trim().toLowerCase();
              if (isValidHexColor(normalized)) {
                onChangeTint(normalized as `#${string}`, false);
              }
            }}
            onClear={() => setTintHexDraft('')}
            onBlur={() => {
              const normalized = tintHexDraft.trim().toLowerCase();
              if (!isValidHexColor(normalized)) {
                setTintHexDraft(customTintHex);
              }
            }}
            className="w-full min-w-0 rounded-md border border-stone-800 bg-stone-950 px-2 py-1 font-mono text-[11px] text-stone-200 focus:border-amber-500/60 focus:outline-none"
          />
        </div>
      )}
    </div>
  );
}

interface ComponentShadowRowProps {
  idPrefix: string;
  def: (typeof SHADOW_COMPONENT_DEFS)[number];
  style: ThemeStyleSettings;
  accentHex: string;
  onChange: (next: ThemeStyleSettings, immediate?: boolean) => void;
}

function ComponentShadowRow({
  idPrefix,
  def,
  style,
  accentHex,
  onChange,
}: ComponentShadowRowProps) {
  const resolved = resolveComponentShadow(style, def.key);
  const isOverridden = Boolean(style.shadowOverrides[def.key]);
  const shadowsActive = resolved.shadows !== 'none' && resolved.shadowStrength > 0;

  const updateComponent = (
    patch: { shadows?: ShadowStylePreset; shadowStrength?: number; shadowTint?: ShadowTintMode },
    immediate: boolean
  ) => {
    const merged: ShadowComponentOverrides = {
      ...style.shadowOverrides,
      [def.key]: {
        ...style.shadowOverrides[def.key],
        ...patch,
      },
    };
    onChange(
      {
        ...style,
        shadowOverrides: pruneShadowOverrides(merged, style),
      },
      immediate
    );
  };

  const resetComponent = () => {
    const { [def.key]: _removed, ...rest } = style.shadowOverrides;
    onChange({ ...style, shadowOverrides: rest }, true);
  };

  return (
    <div className="space-y-2 rounded-lg border border-stone-800/80 bg-stone-900/40 p-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-medium text-stone-100">{def.label}</span>
            {isOverridden && (
              <span
                className="inline-block h-1.5 w-1.5 rounded-full bg-amber-400"
                aria-hidden="true"
              />
            )}
          </div>
          <p className="truncate text-[11px] text-stone-400">{def.hint}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {isOverridden && (
            <PanelResetButton
              title={`Reset ${def.label.toLowerCase()} shadows to master`}
              onClick={resetComponent}
            />
          )}
          <span className="text-[11px] text-stone-400">
            {formatShadowLabel(resolved.shadows, resolved.shadowStrength)}
          </span>
        </div>
      </div>

      <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
        <div
          role="radiogroup"
          aria-label={`${def.label} shadow style`}
          className="grid grid-cols-4 gap-1 rounded-lg border border-stone-800 bg-stone-950/70 p-0.5"
        >
          {SHADOW_OPTIONS.map((opt) => {
            const active = resolved.shadows === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() =>
                  updateComponent(
                    { shadows: opt.id, shadowStrength: SHADOW_PRESET_STRENGTH[opt.id] },
                    true
                  )
                }
                className={`cursor-pointer rounded-md px-1.5 py-1 text-[11px] font-medium transition ${
                  active
                    ? 'bg-amber-500/20 text-amber-300'
                    : 'text-stone-400 hover:bg-stone-800/70 hover:text-stone-200'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        <ShadowTintPicker
          tintAriaLabel={`${def.label} shadow tint`}
          colorInputId={`${idPrefix}-shadow-${def.key}-tint-color`}
          colorInputName={`${idPrefix}Shadow${def.key}TintColor`}
          hexInputId={`${idPrefix}-shadow-${def.key}-tint-hex`}
          hexInputName={`${idPrefix}Shadow${def.key}TintHex`}
          tint={resolved.shadowTint}
          accentHex={accentHex}
          disabled={!shadowsActive}
          onChangeTint={(nextTint, immediate) =>
            updateComponent({ shadowTint: nextTint }, immediate)
          }
        />
      </div>
    </div>
  );
}

interface MasterShadowsCardProps {
  idPrefix: string;
  value: ThemeStyleSettings;
  accentHex: string;
  onChange: (next: ThemeStyleSettings, immediate?: boolean) => void;
}

function MasterShadowsCard({ idPrefix, value, accentHex, onChange }: MasterShadowsCardProps) {
  const [showInfo, setShowInfo] = useState(false);
  const [showPerComponent, setShowPerComponent] = useState(false);

  const overrideKeys = SHADOW_COMPONENT_KEYS.filter((k) => Boolean(value.shadowOverrides[k]));
  const overrideCount = overrideKeys.length;
  const hasPresetOverrides = overrideKeys.some((k) => {
    const ov = value.shadowOverrides[k];
    return ov?.shadows !== undefined || ov?.shadowStrength !== undefined;
  });
  const masterActive = value.shadows !== 'none' && value.shadowStrength > 0;
  const isDirty =
    value.shadows !== DEFAULT_THEME_STYLE.shadows ||
    value.shadowStrength !== DEFAULT_THEME_STYLE.shadowStrength ||
    value.shadowTint !== DEFAULT_THEME_STYLE.shadowTint ||
    overrideCount > 0;

  const handleMasterPreset = (preset: ShadowStylePreset) => {
    const nextMaster = {
      shadows: preset,
      shadowStrength: SHADOW_PRESET_STRENGTH[preset],
      shadowTint: value.shadowTint,
    };
    const stripped: ShadowComponentOverrides = {};
    for (const key of SHADOW_COMPONENT_KEYS) {
      const ov = value.shadowOverrides[key];
      if (ov?.shadowTint !== undefined) {
        stripped[key] = { shadowTint: ov.shadowTint };
      }
    }
    onChange(
      {
        ...value,
        ...nextMaster,
        shadowOverrides: pruneShadowOverrides(stripped, nextMaster),
      },
      true
    );
  };

  const handleMasterTint = (nextTint: ShadowTintMode, immediate: boolean) => {
    const nextMaster = {
      shadows: value.shadows,
      shadowStrength: value.shadowStrength,
      shadowTint: nextTint,
    };
    const stripped: ShadowComponentOverrides = {};
    for (const key of SHADOW_COMPONENT_KEYS) {
      const ov = value.shadowOverrides[key];
      if (!ov) continue;
      if (ov.shadows !== undefined || ov.shadowStrength !== undefined) {
        stripped[key] = {
          ...(ov.shadows !== undefined ? { shadows: ov.shadows } : {}),
          ...(ov.shadowStrength !== undefined ? { shadowStrength: ov.shadowStrength } : {}),
        };
      }
    }
    onChange(
      {
        ...value,
        shadowTint: nextTint,
        shadowOverrides: pruneShadowOverrides(stripped, nextMaster),
      },
      immediate
    );
  };

  return (
    <div className="space-y-2.5 rounded-xl border border-stone-800 bg-stone-950/60 p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <span className="text-xs font-semibold text-stone-100">Shadows</span>
          <button
            type="button"
            aria-label="What Shadows affects"
            aria-expanded={showInfo}
            onClick={() => setShowInfo((prev) => !prev)}
            className={`inline-flex h-4 w-4 items-center justify-center rounded-full transition ${
              showInfo ? 'text-amber-300' : 'text-stone-500 hover:text-stone-200'
            }`}
            title="Where shadows are applied"
          >
            <Info className="h-3.5 w-3.5" />
          </button>
        </div>
        <div className="flex items-center gap-2">
          {isDirty && (
            <PanelResetButton
              title="Reset shadows to default"
              onClick={() =>
                onChange(
                  {
                    ...value,
                    shadows: DEFAULT_THEME_STYLE.shadows,
                    shadowStrength: DEFAULT_THEME_STYLE.shadowStrength,
                    shadowTint: DEFAULT_THEME_STYLE.shadowTint,
                    shadowOverrides: {},
                  },
                  true
                )
              }
            />
          )}
          <span className="text-[11px] text-stone-400">
            {hasPresetOverrides ? 'Custom' : formatShadowLabel(value.shadows, value.shadowStrength)}
          </span>
        </div>
      </div>

      {showInfo && (
        <p className="rounded-lg border border-stone-800/80 bg-stone-900/70 px-2.5 py-2 text-[11px] leading-relaxed text-stone-300">
          Controls elevation shadows and tint globally or per component (cards, covers, modals,
          menus/popovers, player/sheets, and toolbars). Header glass pills and the glass hero card
          use Specular sheen instead.
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-2 sm:items-start">
        <div className="space-y-1.5">
          <span className="block text-[11px] text-stone-400">Intensity</span>
          <div
            role="radiogroup"
            aria-label="Shadow style"
            className="grid grid-cols-4 gap-1 rounded-lg border border-stone-800 bg-stone-900/80 p-0.5"
          >
            {SHADOW_OPTIONS.map((opt) => {
              const active = !hasPresetOverrides && value.shadows === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => handleMasterPreset(opt.id)}
                  className={`cursor-pointer rounded-md px-1.5 py-1 text-[11px] font-medium transition ${
                    active
                      ? 'bg-amber-500/20 text-amber-300'
                      : 'text-stone-400 hover:bg-stone-800/70 hover:text-stone-200'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-1.5">
          <span className="block text-[11px] text-stone-400">Shadow tint</span>
          <ShadowTintPicker
            tintAriaLabel="Shadow tint"
            colorInputId={`${idPrefix}-shadow-tint-color`}
            colorInputName={`${idPrefix}ShadowTintColor`}
            hexInputId={`${idPrefix}-shadow-tint-hex`}
            hexInputName={`${idPrefix}ShadowTintHex`}
            tint={value.shadowTint}
            accentHex={accentHex}
            disabled={!masterActive && !hasPresetOverrides}
            fullWidth
            onChangeTint={handleMasterTint}
          />
        </div>
      </div>

      <div className="border-t border-stone-800/70 pt-2.5">
        <button
          type="button"
          aria-expanded={showPerComponent}
          onClick={() => setShowPerComponent((prev) => !prev)}
          className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-1 py-0.5 text-left text-[11px] font-medium text-stone-300 transition hover:text-stone-100"
        >
          <span className="flex items-center gap-2">
            <span>Customize per component</span>
            {overrideCount > 0 && (
              <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                {overrideCount} customized
              </span>
            )}
          </span>
          <ChevronDown
            className={`h-3.5 w-3.5 shrink-0 text-stone-400 transition-transform ${
              showPerComponent ? 'rotate-180' : ''
            }`}
          />
        </button>

        {showPerComponent && (
          <div className="mt-2.5 space-y-2">
            {SHADOW_COMPONENT_DEFS.map((def) => (
              <ComponentShadowRow
                key={def.key}
                idPrefix={idPrefix}
                def={def}
                style={value}
                accentHex={accentHex}
                onChange={onChange}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function ThemeStyleControls({
  idPrefix,
  value,
  accentHex,
  onChange,
  compact = false,
  favoriteThemeIds = [],
}: ThemeStyleControlsProps) {
  const handleRadiusPreset = (preset: RadiusStylePreset) => {
    onChange(
      {
        ...value,
        radius: preset,
      },
      true
    );
  };

  return (
    <div className={compact ? 'space-y-3' : 'space-y-4'}>
      <div className="space-y-3">
        {/* Master & Per-Component Borders */}
        <MasterBordersCard value={value} onChange={onChange} />

        {/* Master & Per-Component Shadows */}
        <MasterShadowsCard
          idPrefix={idPrefix}
          value={value}
          accentHex={accentHex}
          onChange={onChange}
        />

        {/* Corner Radius */}
        <div className="space-y-2.5 rounded-xl border border-stone-800 bg-stone-950/60 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-stone-100">Corners</span>
            <div className="flex items-center gap-2">
              {value.radius !== DEFAULT_THEME_STYLE.radius && (
                <PanelResetButton
                  title="Reset corners to default"
                  onClick={() => onChange({ ...value, radius: DEFAULT_THEME_STYLE.radius }, true)}
                />
              )}
              <span className="text-[11px] capitalize text-stone-400">{value.radius}</span>
            </div>
          </div>
          <div
            role="radiogroup"
            aria-label="Corner radius"
            className="grid grid-cols-3 gap-1 rounded-lg border border-stone-800 bg-stone-900/80 p-0.5"
          >
            {RADIUS_OPTIONS.map((opt) => {
              const active = value.radius === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => handleRadiusPreset(opt.id)}
                  className={`cursor-pointer rounded-md px-2 py-1 text-[11px] font-medium transition ${
                    active
                      ? 'bg-amber-500/20 text-amber-300'
                      : 'text-stone-400 hover:bg-stone-800/70 hover:text-stone-200'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Page Top Glow */}
      <div className="space-y-3 rounded-xl border border-stone-800 bg-stone-950/60 p-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-xs font-semibold text-stone-100">Page top glow</p>
            <p className="text-[11px] text-stone-400">
              Soft cover-art blur gradient at the top of Home and detail pages.
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {(!value.pageAmbientBackdrop ||
              value.pageAmbientIntensity !== DEFAULT_THEME_STYLE.pageAmbientIntensity ||
              value.pageAmbientSize !== DEFAULT_THEME_STYLE.pageAmbientSize ||
              value.pageAmbientPosition !== DEFAULT_THEME_STYLE.pageAmbientPosition) && (
              <PanelResetButton
                title="Reset page top glow to default"
                onClick={() =>
                  onChange(
                    {
                      ...value,
                      pageAmbientBackdrop: DEFAULT_THEME_STYLE.pageAmbientBackdrop,
                      pageAmbientIntensity: DEFAULT_THEME_STYLE.pageAmbientIntensity,
                      pageAmbientSize: DEFAULT_THEME_STYLE.pageAmbientSize,
                      pageAmbientPosition: DEFAULT_THEME_STYLE.pageAmbientPosition,
                    },
                    true
                  )
                }
              />
            )}
            <button
              type="button"
              role="switch"
              aria-checked={value.pageAmbientBackdrop}
              aria-label="Enable page top glow"
              onClick={() =>
                onChange({ ...value, pageAmbientBackdrop: !value.pageAmbientBackdrop }, true)
              }
              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition ${
                value.pageAmbientBackdrop
                  ? 'border-amber-500/60 bg-amber-500/30'
                  : 'border-stone-700 bg-stone-900'
              }`}
            >
              <span
                className={`inline-block h-4 w-4 transform rounded-full transition ${
                  value.pageAmbientBackdrop
                    ? 'translate-x-5 bg-amber-400'
                    : 'translate-x-1 bg-stone-400'
                }`}
              />
            </button>
          </div>
        </div>

        {value.pageAmbientBackdrop && (
          <div className="grid grid-cols-1 gap-3 border-t border-stone-800/70 pt-2.5 sm:grid-cols-3">
            {/* Intensity */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor={`${idPrefix}-page-ambient-intensity`}
                  className="text-[11px] font-medium text-stone-300"
                >
                  Intensity
                </label>
                <span className="font-mono text-[11px] text-stone-400">
                  {value.pageAmbientIntensity === 0 ? 'Off' : `${value.pageAmbientIntensity}%`}
                </span>
              </div>
              <LockableSlider
                id={`${idPrefix}-page-ambient-intensity`}
                name={`${idPrefix}PageAmbientIntensity`}
                lockLabel="page top glow intensity"
                size="sm"
                min={0}
                max={200}
                step={5}
                value={value.pageAmbientIntensity}
                onChange={(e) =>
                  onChange({ ...value, pageAmbientIntensity: Number(e.target.value) }, false)
                }
                wrapperClassName="my-1"
                className="audio-range block w-full"
                style={buildRangeTrackStyle(value.pageAmbientIntensity, 0, 200)}
              />
            </div>

            {/* Size */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor={`${idPrefix}-page-ambient-size`}
                  className="text-[11px] font-medium text-stone-300"
                >
                  Size
                </label>
                <span className="font-mono text-[11px] text-stone-400">
                  {value.pageAmbientSize}%
                </span>
              </div>
              <LockableSlider
                id={`${idPrefix}-page-ambient-size`}
                name={`${idPrefix}PageAmbientSize`}
                lockLabel="page top glow size"
                size="sm"
                min={50}
                max={180}
                step={5}
                value={value.pageAmbientSize}
                onChange={(e) =>
                  onChange({ ...value, pageAmbientSize: Number(e.target.value) }, false)
                }
                wrapperClassName="my-1"
                className="audio-range block w-full"
                style={buildRangeTrackStyle(value.pageAmbientSize, 50, 180)}
              />
            </div>

            {/* Vertical position */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor={`${idPrefix}-page-ambient-position`}
                  className="text-[11px] font-medium text-stone-300"
                >
                  Location
                </label>
                <span className="font-mono text-[11px] text-stone-400">
                  {value.pageAmbientPosition === 0
                    ? 'Default'
                    : value.pageAmbientPosition > 0
                      ? `+${value.pageAmbientPosition}%`
                      : `${value.pageAmbientPosition}%`}
                </span>
              </div>
              <LockableSlider
                id={`${idPrefix}-page-ambient-position`}
                name={`${idPrefix}PageAmbientPosition`}
                lockLabel="page top glow location"
                size="sm"
                min={-100}
                max={100}
                step={5}
                value={value.pageAmbientPosition}
                onChange={(e) =>
                  onChange({ ...value, pageAmbientPosition: Number(e.target.value) }, false)
                }
                wrapperClassName="my-1"
                className="audio-range block w-full"
                style={buildRangeTrackStyle(value.pageAmbientPosition, -100, 100)}
              />
            </div>
          </div>
        )}
      </div>

      {/* Surface Effects */}
      <div className="space-y-2.5 rounded-xl border border-stone-800 bg-stone-950/60 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs font-semibold text-stone-100">Surface effect</p>
            <p className="text-[11px] text-stone-400">
              {SURFACE_EFFECT_OPTIONS.find((opt) => opt.id === value.surfaceEffect)?.hint}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {(value.surfaceEffect !== DEFAULT_THEME_STYLE.surfaceEffect ||
              value.surfaceEffectStrength !== DEFAULT_THEME_STYLE.surfaceEffectStrength) && (
              <PanelResetButton
                title="Reset surface effect to default"
                onClick={() =>
                  onChange(
                    {
                      ...value,
                      surfaceEffect: DEFAULT_THEME_STYLE.surfaceEffect,
                      surfaceEffectStrength: DEFAULT_THEME_STYLE.surfaceEffectStrength,
                    },
                    true
                  )
                }
              />
            )}
            <span className="font-mono text-[11px] text-stone-400">
              {value.surfaceEffect === 'none' || value.surfaceEffectStrength === 0
                ? 'Off'
                : `${value.surfaceEffectStrength}%`}
            </span>
          </div>
        </div>
        <div
          role="radiogroup"
          aria-label="Surface effect preset"
          className="grid grid-cols-4 gap-1 rounded-lg border border-stone-800 bg-stone-900/70 p-1"
        >
          {SURFACE_EFFECT_OPTIONS.map((opt) => {
            const active = value.surfaceEffect === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => onChange({ ...value, surfaceEffect: opt.id }, true)}
                className={`cursor-pointer rounded-md px-1.5 py-1.5 text-center text-xs font-medium transition ${
                  active
                    ? 'bg-amber-500/20 text-amber-300'
                    : 'text-stone-400 hover:bg-stone-800/70 hover:text-stone-200'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
        {value.surfaceEffect !== 'none' && (
          <LockableSlider
            id={`${idPrefix}-surface-effect-strength`}
            name={`${idPrefix}SurfaceEffectStrength`}
            lockLabel="surface effect intensity"
            min={0}
            max={150}
            step={5}
            value={value.surfaceEffectStrength}
            onChange={(e) =>
              onChange({ ...value, surfaceEffectStrength: Number(e.target.value) }, false)
            }
            wrapperClassName="my-1.5"
            className="audio-range block w-full"
            style={buildRangeTrackStyle(value.surfaceEffectStrength, 0, 150)}
          />
        )}
      </div>

      {/* 6. Cover-Art Adaptive (Chameleon) */}
      <div className="space-y-2 rounded-xl border border-stone-800 bg-stone-950/60 p-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <p className="text-xs font-semibold text-stone-100">Cover-art adaptive</p>
            <p className="text-[11px] text-stone-400">
              {CHAMELEON_OPTIONS.find((opt) => opt.id === value.chameleonMode)?.hint}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {value.chameleonMode !== DEFAULT_THEME_STYLE.chameleonMode && (
              <PanelResetButton
                title="Reset cover-art adaptive to default"
                onClick={() =>
                  onChange({ ...value, chameleonMode: DEFAULT_THEME_STYLE.chameleonMode }, true)
                }
              />
            )}
            <span className="font-mono text-[11px] text-stone-400">
              {CHAMELEON_OPTIONS.find((opt) => opt.id === value.chameleonMode)?.label ?? 'Off'}
            </span>
          </div>
        </div>
        <div
          role="radiogroup"
          aria-label="Cover-art adaptive mode"
          className="grid grid-cols-3 gap-1 rounded-lg border border-stone-800 bg-stone-900/70 p-1"
        >
          {CHAMELEON_OPTIONS.map((opt) => {
            const active = value.chameleonMode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => onChange({ ...value, chameleonMode: opt.id }, true)}
                className={`cursor-pointer rounded-md px-2 py-1.5 text-center text-xs font-medium transition ${
                  active
                    ? 'bg-amber-500/20 text-amber-300'
                    : 'text-stone-400 hover:bg-stone-800/70 hover:text-stone-200'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* 7. Circadian / Time-of-Day */}
      <div className="space-y-2.5 rounded-xl border border-stone-800/80 bg-stone-950/35 p-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-xs font-semibold text-stone-100">Circadian auto-switch</p>
            <p className="text-[11px] text-stone-400">
              Automatically switch between daytime and nighttime themes by local time.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={value.circadianEnabled}
            aria-label="Enable circadian auto-switch"
            onClick={() => onChange({ ...value, circadianEnabled: !value.circadianEnabled }, true)}
            className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition ${
              value.circadianEnabled
                ? 'border-amber-500/60 bg-amber-500/30'
                : 'border-stone-700 bg-stone-900'
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full transition ${
                value.circadianEnabled ? 'translate-x-5 bg-amber-400' : 'translate-x-1 bg-stone-400'
              }`}
            />
          </button>
        </div>

        {value.circadianEnabled && (
          <div className="grid grid-cols-1 gap-2.5 pt-1 sm:grid-cols-2">
            <div className="space-y-1 text-[11px] text-stone-400">
              <span>
                Day theme (from {String(value.circadianDayStartHour).padStart(2, '0')}:00)
              </span>
              <div className="flex gap-1.5">
                <Select
                  id={`${idPrefix}-circadian-day-theme`}
                  ariaLabel="Circadian day theme"
                  value={value.circadianDayTheme}
                  onChange={(v) => onChange({ ...value, circadianDayTheme: v }, true)}
                  className="min-w-0 flex-1"
                  triggerClassName="border-stone-800 px-2"
                  options={buildCircadianThemeOptions('light', favoriteThemeIds)}
                />
                <Select
                  id={`${idPrefix}-circadian-day-hour`}
                  ariaLabel="Circadian day start hour"
                  value={String(value.circadianDayStartHour)}
                  onChange={(v) => onChange({ ...value, circadianDayStartHour: Number(v) }, true)}
                  align="right"
                  className="w-24 shrink-0"
                  triggerClassName="border-stone-800 px-2"
                  options={HOURS.map((h) => ({
                    value: String(h),
                    label: `${String(h).padStart(2, '0')}:00`,
                  }))}
                />
              </div>
            </div>

            <div className="space-y-1 text-[11px] text-stone-400">
              <span>
                Night theme (from {String(value.circadianNightStartHour).padStart(2, '0')}:00)
              </span>
              <div className="flex gap-1.5">
                <Select
                  id={`${idPrefix}-circadian-night-theme`}
                  ariaLabel="Circadian night theme"
                  value={value.circadianNightTheme}
                  onChange={(v) => onChange({ ...value, circadianNightTheme: v }, true)}
                  className="min-w-0 flex-1"
                  triggerClassName="border-stone-800 px-2"
                  options={buildCircadianThemeOptions('dark', favoriteThemeIds)}
                />
                <Select
                  id={`${idPrefix}-circadian-night-hour`}
                  ariaLabel="Circadian night start hour"
                  value={String(value.circadianNightStartHour)}
                  onChange={(v) => onChange({ ...value, circadianNightStartHour: Number(v) }, true)}
                  align="right"
                  className="w-24 shrink-0"
                  triggerClassName="border-stone-800 px-2"
                  options={HOURS.map((h) => ({
                    value: String(h),
                    label: `${String(h).padStart(2, '0')}:00`,
                  }))}
                />
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
