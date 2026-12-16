import { Info, RotateCcw } from 'lucide-react';
import { type CSSProperties, useEffect, useState } from 'react';
import {
  BORDER_PRESET_STRENGTH,
  type BorderStylePreset,
  type ChameleonMode,
  type ChromeStylePreset,
  DEFAULT_THEME_STYLE,
  type RadiusStylePreset,
  SHADOW_PRESET_STRENGTH,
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
  { id: 'subtle', label: 'Subtle', hint: 'Softer, lower-contrast borders' },
  { id: 'default', label: 'Default', hint: 'Standard theme borders' },
];

const SHADOW_OPTIONS: ReadonlyArray<{ id: ShadowStylePreset; label: string }> = [
  { id: 'none', label: 'None' },
  { id: 'subtle', label: 'Subtle' },
  { id: 'default', label: 'Default' },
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

const CHROME_STYLE_OPTIONS: ReadonlyArray<{
  id: ChromeStylePreset;
  label: string;
  hint: string;
}> = [
  {
    id: 'glass',
    label: 'Glass',
    hint: 'Liquid Glass headers, popovers, bottom bar, and audio player.',
  },
  {
    id: 'classic',
    label: 'Classic',
    hint: 'Traditional docked headers, bottom bar, player, and standard buttons.',
  },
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

export function ThemeStyleControls({
  idPrefix,
  value,
  accentHex,
  onChange,
  compact = false,
  favoriteThemeIds = [],
}: ThemeStyleControlsProps) {
  const isCustomTint = value.shadowTint !== 'default' && value.shadowTint !== 'accent';
  const customTintHex = isCustomTint ? value.shadowTint : accentHex;
  const [tintHexDraft, setTintHexDraft] = useState<string>(customTintHex);
  const [showShadowsInfo, setShowShadowsInfo] = useState(false);

  useEffect(() => {
    if (isCustomTint) {
      setTintHexDraft(value.shadowTint);
    }
  }, [isCustomTint, value.shadowTint]);

  const handleBorderPreset = (preset: BorderStylePreset) => {
    onChange(
      {
        ...value,
        borders: preset,
        borderStrength: BORDER_PRESET_STRENGTH[preset],
      },
      true
    );
  };

  const handleShadowPreset = (preset: ShadowStylePreset) => {
    onChange(
      {
        ...value,
        shadows: preset,
        shadowStrength: SHADOW_PRESET_STRENGTH[preset],
      },
      true
    );
  };

  const handleShadowTintMode = (mode: 'default' | 'accent' | 'custom') => {
    const nextTint: ShadowTintMode =
      mode === 'custom'
        ? isValidHexColor(tintHexDraft.trim().toLowerCase())
          ? (tintHexDraft.trim().toLowerCase() as `#${string}`)
          : (accentHex.toLowerCase() as `#${string}`)
        : mode;
    if (mode === 'custom') {
      setTintHexDraft(nextTint);
    }
    onChange(
      {
        ...value,
        shadowTint: nextTint,
      },
      true
    );
  };

  const handleRadiusPreset = (preset: RadiusStylePreset) => {
    onChange(
      {
        ...value,
        radius: preset,
      },
      true
    );
  };

  const shadowsActive = value.shadows !== 'none' && value.shadowStrength > 0;

  return (
    <div className={compact ? 'space-y-3' : 'space-y-4'}>
      <div className="grid gap-3 sm:grid-cols-2">
        {/* Borders */}
        <div className="space-y-2.5 rounded-xl border border-stone-800 bg-stone-950/60 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-stone-100">Borders</span>
            <div className="flex items-center gap-2">
              {(value.borders !== DEFAULT_THEME_STYLE.borders ||
                value.borderStrength !== DEFAULT_THEME_STYLE.borderStrength) && (
                <PanelResetButton
                  title="Reset borders to default"
                  onClick={() =>
                    onChange(
                      {
                        ...value,
                        borders: DEFAULT_THEME_STYLE.borders,
                        borderStrength: DEFAULT_THEME_STYLE.borderStrength,
                      },
                      true
                    )
                  }
                />
              )}
              <span className="text-[11px] text-stone-400">
                {value.borders === 'none'
                  ? 'Off'
                  : value.borders === 'minimal'
                    ? 'Inputs & modals only'
                    : value.borders === 'subtle'
                      ? 'Subtle'
                      : 'Default'}
              </span>
            </div>
          </div>

          <div
            role="radiogroup"
            aria-label="Border style"
            className="grid grid-cols-4 gap-1 rounded-lg border border-stone-800 bg-stone-900/80 p-0.5"
          >
            {BORDER_OPTIONS.map((opt) => {
              const active = value.borders === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  title={opt.hint}
                  onClick={() => handleBorderPreset(opt.id)}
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

        {/* Shadows */}
        <div className="space-y-2.5 rounded-xl border border-stone-800 bg-stone-950/60 p-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-semibold text-stone-100">Shadows</span>
              <button
                type="button"
                aria-label="What Shadows affects"
                aria-expanded={showShadowsInfo}
                onClick={() => setShowShadowsInfo((prev) => !prev)}
                className={`inline-flex h-4 w-4 items-center justify-center rounded-full transition ${
                  showShadowsInfo ? 'text-amber-300' : 'text-stone-500 hover:text-stone-200'
                }`}
                title="Where shadows are applied"
              >
                <Info className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="flex items-center gap-2">
              {(value.shadows !== DEFAULT_THEME_STYLE.shadows ||
                value.shadowStrength !== DEFAULT_THEME_STYLE.shadowStrength ||
                value.shadowTint !== DEFAULT_THEME_STYLE.shadowTint) && (
                <PanelResetButton
                  title="Reset shadows to default"
                  onClick={() =>
                    onChange(
                      {
                        ...value,
                        shadows: DEFAULT_THEME_STYLE.shadows,
                        shadowStrength: DEFAULT_THEME_STYLE.shadowStrength,
                        shadowTint: DEFAULT_THEME_STYLE.shadowTint,
                      },
                      true
                    )
                  }
                />
              )}
              <span className="text-[11px] capitalize text-stone-400">
                {shadowsActive ? value.shadows : 'Off'}
              </span>
            </div>
          </div>

          {showShadowsInfo && (
            <p className="rounded-lg border border-stone-800/80 bg-stone-900/70 px-2.5 py-2 text-[11px] leading-relaxed text-stone-300">
              Controls elevation shadows and tint on book, series, and author cards, book covers,
              modals, dropdown menus, toasts, and the mini-player bar. Header glass pills and the
              glass hero card use Specular sheen instead.
            </p>
          )}

          <div
            role="radiogroup"
            aria-label="Shadow style"
            className="grid grid-cols-4 gap-1 rounded-lg border border-stone-800 bg-stone-900/80 p-0.5"
          >
            {SHADOW_OPTIONS.map((opt) => {
              const active = value.shadows === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => handleShadowPreset(opt.id)}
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

          <div className="space-y-1.5 pt-0.5">
            <span className="block text-[11px] text-stone-400">Shadow tint</span>
            <div className="flex flex-wrap items-center gap-1.5">
              <div
                role="radiogroup"
                aria-label="Shadow tint"
                className="inline-flex rounded-lg border border-stone-800 bg-stone-900/80 p-0.5"
              >
                {(
                  [
                    { id: 'default', label: 'Neutral' },
                    { id: 'accent', label: 'Accent' },
                    { id: 'custom', label: 'Custom' },
                  ] as const
                ).map((opt) => {
                  const active = opt.id === 'custom' ? isCustomTint : value.shadowTint === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      disabled={!shadowsActive}
                      onClick={() => handleShadowTintMode(opt.id)}
                      className={`cursor-pointer rounded-md px-2 py-0.5 text-[11px] font-medium transition disabled:cursor-not-allowed disabled:opacity-40 ${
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

              {isCustomTint && shadowsActive && (
                <div className="flex min-w-0 flex-1 items-center gap-1.5">
                  <input
                    id={`${idPrefix}-shadow-tint-color`}
                    name={`${idPrefix}ShadowTintColor`}
                    type="color"
                    aria-label="Custom shadow tint color"
                    value={customTintHex}
                    onChange={(e) => {
                      const hex = e.target.value.toLowerCase();
                      if (isValidHexColor(hex)) {
                        setTintHexDraft(hex);
                        onChange({ ...value, shadowTint: hex as `#${string}` }, false);
                      }
                    }}
                    className="h-7 w-7 shrink-0 cursor-pointer rounded border border-stone-700 bg-transparent p-0"
                  />
                  <ClearableInput
                    id={`${idPrefix}-shadow-tint-hex`}
                    name={`${idPrefix}ShadowTintHex`}
                    type="text"
                    clearSize="sm"
                    wrapperClassName="min-w-0 flex-1"
                    aria-label="Custom shadow tint hex"
                    value={tintHexDraft}
                    maxLength={7}
                    spellCheck={false}
                    onChange={(e) => {
                      const raw = e.target.value;
                      setTintHexDraft(raw);
                      const normalized = raw.trim().toLowerCase();
                      if (isValidHexColor(normalized)) {
                        onChange({ ...value, shadowTint: normalized as `#${string}` }, false);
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
          </div>
        </div>

        {/* Corner Radius */}
        <div className="space-y-2 rounded-xl border border-stone-800 bg-stone-950/60 p-3 sm:col-span-2">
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

      {/* Chrome Style (Glass vs. Classic) */}
      <div className="space-y-3 rounded-xl border border-stone-800 bg-stone-950/60 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs font-semibold text-stone-100">Chrome style</p>
            <p className="text-[11px] text-stone-400">
              {CHROME_STYLE_OPTIONS.find((opt) => opt.id === value.chromeStyle)?.hint}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {(value.chromeStyle !== DEFAULT_THEME_STYLE.chromeStyle ||
              value.headerGlassOpacity !== DEFAULT_THEME_STYLE.headerGlassOpacity ||
              value.headerGlassBlur !== DEFAULT_THEME_STYLE.headerGlassBlur ||
              value.headerGlassBorder !== DEFAULT_THEME_STYLE.headerGlassBorder ||
              value.headerGlassSheen !== DEFAULT_THEME_STYLE.headerGlassSheen ||
              value.headerGlassSaturation !== DEFAULT_THEME_STYLE.headerGlassSaturation ||
              value.headerGlassPill !== DEFAULT_THEME_STYLE.headerGlassPill) && (
              <PanelResetButton
                title="Reset chrome style to default"
                onClick={() =>
                  onChange(
                    {
                      ...value,
                      chromeStyle: DEFAULT_THEME_STYLE.chromeStyle,
                      headerGlassOpacity: DEFAULT_THEME_STYLE.headerGlassOpacity,
                      headerGlassBlur: DEFAULT_THEME_STYLE.headerGlassBlur,
                      headerGlassBorder: DEFAULT_THEME_STYLE.headerGlassBorder,
                      headerGlassSheen: DEFAULT_THEME_STYLE.headerGlassSheen,
                      headerGlassSaturation: DEFAULT_THEME_STYLE.headerGlassSaturation,
                      headerGlassPill: DEFAULT_THEME_STYLE.headerGlassPill,
                    },
                    true
                  )
                }
              />
            )}
            <div className="inline-flex rounded-lg border border-stone-800 bg-stone-900 p-0.5">
              {CHROME_STYLE_OPTIONS.map((opt) => {
                const active = value.chromeStyle === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onChange({ ...value, chromeStyle: opt.id }, true)}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                      active ? 'bg-amber-500 text-stone-950' : 'text-stone-400 hover:text-stone-100'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {value.chromeStyle === 'glass' && (
          <div className="grid grid-cols-1 gap-3 border-t border-stone-800/70 pt-2.5 sm:grid-cols-3">
            {/* Fill opacity */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor={`${idPrefix}-header-glass-opacity`}
                  className="text-[11px] font-medium text-stone-300"
                >
                  Fill opacity
                </label>
                <span className="font-mono text-[11px] text-stone-400">
                  {value.headerGlassOpacity === 0 ? 'Clear' : `${value.headerGlassOpacity}%`}
                </span>
              </div>
              <LockableSlider
                id={`${idPrefix}-header-glass-opacity`}
                name={`${idPrefix}HeaderGlassOpacity`}
                lockLabel="header glass fill opacity"
                size="sm"
                min={0}
                max={100}
                step={2}
                value={value.headerGlassOpacity}
                onChange={(e) =>
                  onChange({ ...value, headerGlassOpacity: Number(e.target.value) }, false)
                }
                wrapperClassName="my-1"
                className="audio-range block w-full"
                style={buildRangeTrackStyle(value.headerGlassOpacity, 0, 100)}
              />
            </div>

            {/* Blur */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor={`${idPrefix}-header-glass-blur`}
                  className="text-[11px] font-medium text-stone-300"
                >
                  Blur
                </label>
                <span className="font-mono text-[11px] text-stone-400">
                  {value.headerGlassBlur === 0 ? 'Off' : `${value.headerGlassBlur}px`}
                </span>
              </div>
              <LockableSlider
                id={`${idPrefix}-header-glass-blur`}
                name={`${idPrefix}HeaderGlassBlur`}
                lockLabel="header glass blur"
                size="sm"
                min={0}
                max={32}
                step={2}
                value={value.headerGlassBlur}
                onChange={(e) =>
                  onChange({ ...value, headerGlassBlur: Number(e.target.value) }, false)
                }
                wrapperClassName="my-1"
                className="audio-range block w-full"
                style={buildRangeTrackStyle(value.headerGlassBlur, 0, 32)}
              />
            </div>

            {/* Border opacity */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor={`${idPrefix}-header-glass-border`}
                  className="text-[11px] font-medium text-stone-300"
                >
                  Border
                </label>
                <span className="font-mono text-[11px] text-stone-400">
                  {value.headerGlassBorder === 0 ? 'None' : `${value.headerGlassBorder}%`}
                </span>
              </div>
              <LockableSlider
                id={`${idPrefix}-header-glass-border`}
                name={`${idPrefix}HeaderGlassBorder`}
                lockLabel="header glass border"
                size="sm"
                min={0}
                max={100}
                step={2}
                value={value.headerGlassBorder}
                onChange={(e) =>
                  onChange({ ...value, headerGlassBorder: Number(e.target.value) }, false)
                }
                wrapperClassName="my-1"
                className="audio-range block w-full"
                style={buildRangeTrackStyle(value.headerGlassBorder, 0, 100)}
              />
            </div>

            {/* Specular sheen */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor={`${idPrefix}-header-glass-sheen`}
                  className="text-[11px] font-medium text-stone-300"
                >
                  Specular sheen
                </label>
                <span className="font-mono text-[11px] text-stone-400">
                  {value.headerGlassSheen === 0 ? 'Flat' : `${value.headerGlassSheen}%`}
                </span>
              </div>
              <LockableSlider
                id={`${idPrefix}-header-glass-sheen`}
                name={`${idPrefix}HeaderGlassSheen`}
                lockLabel="header glass specular sheen"
                size="sm"
                min={0}
                max={150}
                step={5}
                value={value.headerGlassSheen}
                onChange={(e) =>
                  onChange({ ...value, headerGlassSheen: Number(e.target.value) }, false)
                }
                wrapperClassName="my-1"
                className="audio-range block w-full"
                style={buildRangeTrackStyle(value.headerGlassSheen, 0, 150)}
              />
            </div>

            {/* Color boost (backdrop saturation) */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor={`${idPrefix}-header-glass-saturation`}
                  className="text-[11px] font-medium text-stone-300"
                >
                  Color boost
                </label>
                <span className="font-mono text-[11px] text-stone-400">
                  {value.headerGlassSaturation}%
                </span>
              </div>
              <LockableSlider
                id={`${idPrefix}-header-glass-saturation`}
                name={`${idPrefix}HeaderGlassSaturation`}
                lockLabel="header glass color boost"
                size="sm"
                min={100}
                max={240}
                step={10}
                value={value.headerGlassSaturation}
                onChange={(e) =>
                  onChange({ ...value, headerGlassSaturation: Number(e.target.value) }, false)
                }
                wrapperClassName="my-1"
                className="audio-range block w-full"
                style={buildRangeTrackStyle(value.headerGlassSaturation, 100, 240)}
              />
            </div>

            {/* Pill shape toggle */}
            <div className="flex items-center justify-between gap-2 rounded-lg border border-stone-800/70 bg-stone-900/40 px-2.5 py-2">
              <div>
                <p className="text-[11px] font-medium text-stone-300">Pill shape</p>
                <p className="text-[10px] text-stone-500">Rounded glass capsules</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={value.headerGlassPill}
                aria-label="Enable pill shape for header glass buttons"
                onClick={() =>
                  onChange({ ...value, headerGlassPill: !value.headerGlassPill }, true)
                }
                className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition ${
                  value.headerGlassPill
                    ? 'border-amber-500/60 bg-amber-500/30'
                    : 'border-stone-700 bg-stone-900'
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 transform rounded-full transition ${
                    value.headerGlassPill
                      ? 'translate-x-4 bg-amber-400'
                      : 'translate-x-0.5 bg-stone-400'
                  }`}
                />
              </button>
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
