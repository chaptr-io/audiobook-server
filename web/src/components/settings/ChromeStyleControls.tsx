import { RotateCcw } from 'lucide-react';
import { type CSSProperties, useState } from 'react';
import {
  isLiquidGlassRefractSupported,
  readLiquidGlassRefractEnabled,
  setLiquidGlassRefractEnabled,
} from '../../lib/liquid-glass-refract';
import {
  applyChromeStyleDefaults,
  type BarBackdropMode,
  DEFAULT_THEME_STYLE,
  type FloatingMobileChromeShape,
  GLASS_FINISH_PRESETS,
  type GlassSlidersConfig,
  type HeaderBackdropMode,
  matchesChromeStyleDefaults,
  matchGlassFinishPreset,
  type SectionChromeStyle,
  type ThemeStyleSettings,
} from '../../lib/theme-style';
import { LockableSlider } from './LockableSlider';
import { SettingsPanel } from './SettingsPanel';

export interface ChromeStyleControlsProps {
  idPrefix: string;
  value: ThemeStyleSettings;
  onChange: (next: ThemeStyleSettings, immediate?: boolean) => void;
  compact?: boolean;
}

const SECTION_STYLE_OPTIONS: ReadonlyArray<{
  id: SectionChromeStyle;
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
    hint: 'Traditional docked bars with customizable backgrounds.',
  },
];

const HEADER_BACKDROP_OPTIONS: ReadonlyArray<{ id: HeaderBackdropMode; label: string }> = [
  { id: 'translucent', label: 'Translucent' },
  { id: 'solid', label: 'Solid' },
  { id: 'hidden', label: 'Hidden' },
];

const BAR_BACKDROP_OPTIONS: ReadonlyArray<{ id: BarBackdropMode; label: string }> = [
  { id: 'translucent', label: 'Translucent' },
  { id: 'solid', label: 'Solid' },
];

function SegmentedPicker<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
}: {
  options: ReadonlyArray<{ id: T; label: string }>;
  value: T;
  onChange: (next: T) => void;
  ariaLabel: string;
}) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className="inline-flex rounded-lg border border-stone-800 bg-stone-900 p-0.5"
    >
      {options.map((opt) => {
        const active = value === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(opt.id)}
            className={`cursor-pointer rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
              active ? 'bg-amber-500 text-stone-950' : 'text-stone-400 hover:text-stone-100'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

const FLOATING_MOBILE_CHROME_SHAPES: ReadonlyArray<{
  id: FloatingMobileChromeShape;
  label: string;
  hint: string;
}> = [
  { id: 'pill', label: 'Pill', hint: 'Full rounded capsule (Apple iOS 26 style)' },
  { id: 'squircle', label: 'Squircle', hint: 'Rounded-rectangle floating card' },
];

function buildRangeTrackStyle(value: number, min: number, max: number): CSSProperties {
  const span = max - min;
  const pct = span > 0 ? Math.max(0, Math.min(100, ((value - min) / span) * 100)) : 0;
  return {
    background: `linear-gradient(to right, var(--theme-accent, var(--color-amber-500, #f59e0b)) ${pct}%, color-mix(in oklab, var(--color-stone-400, #a8a29e) 28%, var(--color-stone-900, #1c1917)) ${pct}%)`,
    height: '6px',
    borderRadius: '9999px',
  };
}

function SliderResetButton({
  onClick,
  title,
  ariaLabel,
}: {
  onClick: () => void;
  title: string;
  ariaLabel: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={ariaLabel}
      className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-stone-800 bg-stone-900 px-2 py-1 text-[11px] font-medium text-stone-400 transition hover:border-stone-700 hover:text-stone-100"
      title={title}
    >
      <RotateCcw className="h-3 w-3" />
      Reset
    </button>
  );
}

function EdgeLensRefractionToggle() {
  const supported = isLiquidGlassRefractSupported();
  const [enabled, setEnabled] = useState<boolean>(() => readLiquidGlassRefractEnabled());

  const handleToggle = () => {
    if (!supported) return;
    const next = !enabled;
    setEnabled(next);
    setLiquidGlassRefractEnabled(next);
  };

  return (
    <div className="flex items-center justify-between gap-2 rounded-lg border border-stone-800/70 bg-stone-900/40 px-2.5 py-2">
      <div>
        <p className="text-[11px] font-medium text-stone-300">Edge lens refraction</p>
        <p className="text-[10px] text-stone-500">
          {supported
            ? 'SVG optical rim bend on header pills (Chromium / Android WebView)'
            : 'Requires Chromium or Android WebView'}
        </p>
      </div>
      <button
        type="button"
        role="switch"
        disabled={!supported}
        aria-checked={supported && enabled}
        aria-label="Enable SVG edge lens refraction for header glass buttons"
        onClick={handleToggle}
        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition ${
          !supported
            ? 'cursor-not-allowed border-stone-800 bg-stone-900/60 opacity-50'
            : enabled
              ? 'cursor-pointer border-amber-500/60 bg-amber-500/30'
              : 'cursor-pointer border-stone-700 bg-stone-900'
        }`}
      >
        <span
          className={`inline-block h-3.5 w-3.5 transform rounded-full transition ${
            supported && enabled ? 'translate-x-4 bg-amber-400' : 'translate-x-0.5 bg-stone-400'
          }`}
        />
      </button>
    </div>
  );
}

interface GlassSlidersGridProps {
  idPrefix: string;
  scopeLabel: string;
  values: GlassSlidersConfig;
  onChange: (patch: Partial<GlassSlidersConfig>, immediate?: boolean) => void;
}

function GlassSlidersGrid({ idPrefix, scopeLabel, values, onChange }: GlassSlidersGridProps) {
  const activePreset = matchGlassFinishPreset(values);

  return (
    <div className="space-y-3">
      {/* Selectable glass finish presets */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-stone-400">Finish preset</span>
        <div
          role="radiogroup"
          aria-label={`${scopeLabel} finish preset`}
          className="inline-flex flex-wrap rounded-lg border border-stone-800 bg-stone-900/80 p-0.5"
        >
          {GLASS_FINISH_PRESETS.map((preset) => {
            const active = activePreset === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                role="radio"
                aria-checked={active}
                title={preset.hint}
                onClick={() => onChange({ ...preset.values }, true)}
                className={`cursor-pointer rounded-md px-2 py-0.5 text-[11px] font-medium transition ${
                  active
                    ? 'bg-amber-500/20 text-amber-300'
                    : 'text-stone-400 hover:bg-stone-800/70 hover:text-stone-200'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {/* Fill opacity */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor={`${idPrefix}-opacity`}
              className="text-[11px] font-medium text-stone-300"
            >
              Fill opacity
            </label>
            <span className="font-mono text-[11px] text-stone-400">
              {values.opacity === 0 ? 'Clear' : `${values.opacity}%`}
            </span>
          </div>
          <LockableSlider
            id={`${idPrefix}-opacity`}
            name={`${idPrefix}Opacity`}
            lockLabel={`${scopeLabel} fill opacity`}
            size="sm"
            min={0}
            max={100}
            step={2}
            value={values.opacity}
            onChange={(e) => onChange({ opacity: Number(e.target.value) })}
            wrapperClassName="my-1"
            className="audio-range block w-full"
            style={buildRangeTrackStyle(values.opacity, 0, 100)}
          />
        </div>

        {/* Blur */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor={`${idPrefix}-blur`} className="text-[11px] font-medium text-stone-300">
              Blur
            </label>
            <span className="font-mono text-[11px] text-stone-400">
              {values.blur === 0 ? 'Off' : `${values.blur}px`}
            </span>
          </div>
          <LockableSlider
            id={`${idPrefix}-blur`}
            name={`${idPrefix}Blur`}
            lockLabel={`${scopeLabel} blur`}
            size="sm"
            min={0}
            max={56}
            step={2}
            value={values.blur}
            onChange={(e) => onChange({ blur: Number(e.target.value) })}
            wrapperClassName="my-1"
            className="audio-range block w-full"
            style={buildRangeTrackStyle(values.blur, 0, 56)}
          />
        </div>

        {/* Border opacity */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor={`${idPrefix}-border`}
              className="text-[11px] font-medium text-stone-300"
            >
              Border
            </label>
            <span className="font-mono text-[11px] text-stone-400">
              {values.border === 0 ? 'None' : `${values.border}%`}
            </span>
          </div>
          <LockableSlider
            id={`${idPrefix}-border`}
            name={`${idPrefix}Border`}
            lockLabel={`${scopeLabel} border`}
            size="sm"
            min={0}
            max={100}
            step={2}
            value={values.border}
            onChange={(e) => onChange({ border: Number(e.target.value) })}
            wrapperClassName="my-1"
            className="audio-range block w-full"
            style={buildRangeTrackStyle(values.border, 0, 100)}
          />
        </div>

        {/* Specular sheen */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor={`${idPrefix}-sheen`} className="text-[11px] font-medium text-stone-300">
              Specular sheen
            </label>
            <span className="font-mono text-[11px] text-stone-400">
              {values.sheen === 0 ? 'Flat' : `${values.sheen}%`}
            </span>
          </div>
          <LockableSlider
            id={`${idPrefix}-sheen`}
            name={`${idPrefix}Sheen`}
            lockLabel={`${scopeLabel} specular sheen`}
            size="sm"
            min={0}
            max={150}
            step={5}
            value={values.sheen}
            onChange={(e) => onChange({ sheen: Number(e.target.value) })}
            wrapperClassName="my-1"
            className="audio-range block w-full"
            style={buildRangeTrackStyle(values.sheen, 0, 150)}
          />
        </div>

        {/* Color boost (backdrop saturation) */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor={`${idPrefix}-saturation`}
              className="text-[11px] font-medium text-stone-300"
            >
              Color boost
            </label>
            <span className="font-mono text-[11px] text-stone-400">{values.saturation}%</span>
          </div>
          <LockableSlider
            id={`${idPrefix}-saturation`}
            name={`${idPrefix}Saturation`}
            lockLabel={`${scopeLabel} color boost`}
            size="sm"
            min={40}
            max={240}
            step={10}
            value={values.saturation}
            onChange={(e) => onChange({ saturation: Number(e.target.value) })}
            wrapperClassName="my-1"
            className="audio-range block w-full"
            style={buildRangeTrackStyle(values.saturation, 40, 240)}
          />
        </div>

        {/* Frost haze (milky white veil) */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor={`${idPrefix}-frost`} className="text-[11px] font-medium text-stone-300">
              Frost haze
            </label>
            <span className="font-mono text-[11px] text-stone-400">
              {values.frost === 0 ? 'Off' : `${values.frost}%`}
            </span>
          </div>
          <LockableSlider
            id={`${idPrefix}-frost`}
            name={`${idPrefix}Frost`}
            lockLabel={`${scopeLabel} frost haze`}
            size="sm"
            min={0}
            max={100}
            step={5}
            value={values.frost}
            onChange={(e) => onChange({ frost: Number(e.target.value) })}
            wrapperClassName="my-1"
            className="audio-range block w-full"
            style={buildRangeTrackStyle(values.frost, 0, 100)}
          />
        </div>

        {/* Frost grain (SVG micro-texture) */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor={`${idPrefix}-noise`} className="text-[11px] font-medium text-stone-300">
              Frost grain
            </label>
            <span className="font-mono text-[11px] text-stone-400">
              {values.noise === 0 ? 'Off' : `${values.noise}%`}
            </span>
          </div>
          <LockableSlider
            id={`${idPrefix}-noise`}
            name={`${idPrefix}Noise`}
            lockLabel={`${scopeLabel} frost grain`}
            size="sm"
            min={0}
            max={100}
            step={5}
            value={values.noise}
            onChange={(e) => onChange({ noise: Number(e.target.value) })}
            wrapperClassName="my-1"
            className="audio-range block w-full"
            style={buildRangeTrackStyle(values.noise, 0, 100)}
          />
        </div>

        {/* Backdrop brightness */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor={`${idPrefix}-brightness`}
              className="text-[11px] font-medium text-stone-300"
            >
              Brightness
            </label>
            <span className="font-mono text-[11px] text-stone-400">{values.brightness}%</span>
          </div>
          <LockableSlider
            id={`${idPrefix}-brightness`}
            name={`${idPrefix}Brightness`}
            lockLabel={`${scopeLabel} brightness`}
            size="sm"
            min={70}
            max={130}
            step={5}
            value={values.brightness}
            onChange={(e) => onChange({ brightness: Number(e.target.value) })}
            wrapperClassName="my-1"
            className="audio-range block w-full"
            style={buildRangeTrackStyle(values.brightness, 70, 130)}
          />
        </div>

        {/* Backdrop contrast */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor={`${idPrefix}-contrast`}
              className="text-[11px] font-medium text-stone-300"
            >
              Contrast
            </label>
            <span className="font-mono text-[11px] text-stone-400">{values.contrast}%</span>
          </div>
          <LockableSlider
            id={`${idPrefix}-contrast`}
            name={`${idPrefix}Contrast`}
            lockLabel={`${scopeLabel} contrast`}
            size="sm"
            min={60}
            max={120}
            step={5}
            value={values.contrast}
            onChange={(e) => onChange({ contrast: Number(e.target.value) })}
            wrapperClassName="my-1"
            className="audio-range block w-full"
            style={buildRangeTrackStyle(values.contrast, 60, 120)}
          />
        </div>
      </div>
    </div>
  );
}

export function getChromeStyleSummary(style: ThemeStyleSettings): string {
  const allSame =
    style.headerChromeStyle === style.playerChromeStyle &&
    style.playerChromeStyle === style.bottomChromeStyle;
  if (!allSame) return 'Mixed';
  if (style.headerChromeStyle === 'classic') return 'Classic';
  if (style.floatingMobileChrome) {
    return style.floatingMobileChromeShape === 'squircle'
      ? 'Glass · Floating (squircle)'
      : 'Glass · Floating (pill)';
  }
  return 'Glass';
}

export function ChromeStyleControls({
  idPrefix,
  value,
  onChange,
  compact = false,
}: ChromeStyleControlsProps) {
  const headerSlidersModified =
    value.headerGlassOpacity !== DEFAULT_THEME_STYLE.headerGlassOpacity ||
    value.headerGlassBlur !== DEFAULT_THEME_STYLE.headerGlassBlur ||
    value.headerGlassBorder !== DEFAULT_THEME_STYLE.headerGlassBorder ||
    value.headerGlassSheen !== DEFAULT_THEME_STYLE.headerGlassSheen ||
    value.headerGlassSaturation !== DEFAULT_THEME_STYLE.headerGlassSaturation ||
    value.headerGlassFrost !== DEFAULT_THEME_STYLE.headerGlassFrost ||
    value.headerGlassNoise !== DEFAULT_THEME_STYLE.headerGlassNoise ||
    value.headerGlassBrightness !== DEFAULT_THEME_STYLE.headerGlassBrightness ||
    value.headerGlassContrast !== DEFAULT_THEME_STYLE.headerGlassContrast;

  const bottomSlidersModified =
    value.bottomGlassOpacity !== DEFAULT_THEME_STYLE.bottomGlassOpacity ||
    value.bottomGlassBlur !== DEFAULT_THEME_STYLE.bottomGlassBlur ||
    value.bottomGlassBorder !== DEFAULT_THEME_STYLE.bottomGlassBorder ||
    value.bottomGlassSheen !== DEFAULT_THEME_STYLE.bottomGlassSheen ||
    value.bottomGlassSaturation !== DEFAULT_THEME_STYLE.bottomGlassSaturation ||
    value.bottomGlassFrost !== DEFAULT_THEME_STYLE.bottomGlassFrost ||
    value.bottomGlassNoise !== DEFAULT_THEME_STYLE.bottomGlassNoise ||
    value.bottomGlassBrightness !== DEFAULT_THEME_STYLE.bottomGlassBrightness ||
    value.bottomGlassContrast !== DEFAULT_THEME_STYLE.bottomGlassContrast;

  const playerSlidersModified =
    value.playerGlassOpacity !== DEFAULT_THEME_STYLE.playerGlassOpacity ||
    value.playerGlassBlur !== DEFAULT_THEME_STYLE.playerGlassBlur ||
    value.playerGlassBorder !== DEFAULT_THEME_STYLE.playerGlassBorder ||
    value.playerGlassSheen !== DEFAULT_THEME_STYLE.playerGlassSheen ||
    value.playerGlassSaturation !== DEFAULT_THEME_STYLE.playerGlassSaturation ||
    value.playerGlassFrost !== DEFAULT_THEME_STYLE.playerGlassFrost ||
    value.playerGlassNoise !== DEFAULT_THEME_STYLE.playerGlassNoise ||
    value.playerGlassBrightness !== DEFAULT_THEME_STYLE.playerGlassBrightness ||
    value.playerGlassContrast !== DEFAULT_THEME_STYLE.playerGlassContrast;

  const uniformStyle: SectionChromeStyle | null =
    value.headerChromeStyle === value.playerChromeStyle &&
    value.playerChromeStyle === value.bottomChromeStyle
      ? value.headerChromeStyle
      : null;

  const isGlassDefaults = matchesChromeStyleDefaults(value, 'glass');
  const isClassicDefaults = matchesChromeStyleDefaults(value, 'classic');
  const isClassicSolidDefaults = matchesChromeStyleDefaults(value, 'classic-solid');
  const isClassicHiddenDefaults = matchesChromeStyleDefaults(value, 'classic-hidden');

  const updateSectionStyle = (
    patch: Partial<
      Pick<ThemeStyleSettings, 'headerChromeStyle' | 'playerChromeStyle' | 'bottomChromeStyle'>
    >
  ) => {
    const nextHeader = patch.headerChromeStyle ?? value.headerChromeStyle;
    const nextPlayer = patch.playerChromeStyle ?? value.playerChromeStyle;
    const nextBottom = patch.bottomChromeStyle ?? value.bottomChromeStyle;
    const allNonGlass = nextHeader !== 'glass' && nextPlayer !== 'glass' && nextBottom !== 'glass';
    onChange(
      {
        ...value,
        ...patch,
        chromeStyle: allNonGlass ? 'classic' : 'glass',
      },
      true
    );
  };

  const headerSummary =
    value.headerChromeStyle === 'classic'
      ? value.classicTopHeaderBackdrop === value.classicStickyHeaderBackdrop
        ? value.classicTopHeaderBackdrop === 'translucent'
          ? 'Classic'
          : value.classicTopHeaderBackdrop === 'solid'
            ? 'Classic · Solid'
            : 'Classic · Hidden'
        : 'Classic · Custom'
      : [headerSlidersModified ? 'Custom' : null, !value.headerGlassPill ? 'Rounded' : null]
          .filter(Boolean)
          .join(' · ') || 'Glass';

  const menuSummary =
    value.bottomChromeStyle === 'classic'
      ? value.classicBottomBackdrop === 'solid'
        ? 'Classic · Solid'
        : value.classicBottomBackdrop === 'hidden'
          ? 'Classic · Hidden'
          : 'Classic'
      : [
          bottomSlidersModified ? 'Custom' : null,
          value.floatingMobileChrome ? `Floating (${value.floatingMobileChromeShape})` : null,
        ]
          .filter(Boolean)
          .join(' · ') || 'Glass';

  const playerSummary =
    value.playerChromeStyle === 'classic'
      ? value.classicPlayerBackdrop === 'solid'
        ? 'Classic · Solid'
        : 'Classic'
      : playerSlidersModified
        ? 'Custom'
        : 'Glass';

  return (
    <div className={compact ? 'space-y-3' : 'space-y-3.5'}>
      {/* Quick-set Chrome mode preset */}
      <div className="space-y-2.5 rounded-xl border border-stone-800 bg-stone-950/60 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs font-semibold text-stone-100">Chrome mode</p>
            <p className="text-[11px] text-stone-400">
              {uniformStyle
                ? SECTION_STYLE_OPTIONS.find((opt) => opt.id === uniformStyle)?.hint
                : 'Mixed — each section below is configured independently.'}
            </p>
          </div>
          <div
            role="group"
            aria-label="Set chrome style for all sections"
            className="inline-flex rounded-lg border border-stone-800 bg-stone-900 p-0.5"
          >
            {SECTION_STYLE_OPTIONS.map((opt) => {
              const active = uniformStyle === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() =>
                    updateSectionStyle({
                      headerChromeStyle: opt.id,
                      playerChromeStyle: opt.id,
                      bottomChromeStyle: opt.id,
                    })
                  }
                  className={`cursor-pointer rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                    active ? 'bg-amber-500 text-stone-950' : 'text-stone-400 hover:text-stone-100'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-stone-800/80 pt-2.5">
          <div>
            <p className="text-[11px] font-medium text-stone-200">Default presets</p>
            <p className="text-[10px] text-stone-400">
              Reset all header, player, and navigation chrome settings to built-in defaults.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              aria-pressed={isGlassDefaults}
              onClick={() => onChange(applyChromeStyleDefaults(value, 'glass'), true)}
              className={`inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                isGlassDefaults
                  ? 'border-amber-500/60 bg-amber-500/15 text-amber-300'
                  : 'border-stone-800 bg-stone-900 text-stone-300 hover:border-stone-700 hover:text-stone-100'
              }`}
            >
              <RotateCcw className="h-3 w-3" />
              Glass
            </button>
            <button
              type="button"
              aria-pressed={isClassicDefaults}
              onClick={() => onChange(applyChromeStyleDefaults(value, 'classic'), true)}
              className={`inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                isClassicDefaults
                  ? 'border-amber-500/60 bg-amber-500/15 text-amber-300'
                  : 'border-stone-800 bg-stone-900 text-stone-300 hover:border-stone-700 hover:text-stone-100'
              }`}
            >
              <RotateCcw className="h-3 w-3" />
              Classic Translucent
            </button>
            <button
              type="button"
              aria-pressed={isClassicSolidDefaults}
              onClick={() => onChange(applyChromeStyleDefaults(value, 'classic-solid'), true)}
              className={`inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                isClassicSolidDefaults
                  ? 'border-amber-500/60 bg-amber-500/15 text-amber-300'
                  : 'border-stone-800 bg-stone-900 text-stone-300 hover:border-stone-700 hover:text-stone-100'
              }`}
            >
              <RotateCcw className="h-3 w-3" />
              Classic Solid
            </button>
            <button
              type="button"
              aria-pressed={isClassicHiddenDefaults}
              onClick={() => onChange(applyChromeStyleDefaults(value, 'classic-hidden'), true)}
              className={`inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                isClassicHiddenDefaults
                  ? 'border-amber-500/60 bg-amber-500/15 text-amber-300'
                  : 'border-stone-800 bg-stone-900 text-stone-300 hover:border-stone-700 hover:text-stone-100'
              }`}
            >
              <RotateCcw className="h-3 w-3" />
              Classic Hidden
            </button>
          </div>
        </div>
      </div>

      {/* Header */}
      <SettingsPanel
        title="Header"
        summary={headerSummary}
        storageKey={`${idPrefix}-header-controls`}
        bodyClassName="space-y-3 p-3"
      >
        <div className="flex items-center justify-between gap-2">
          <p className="text-[11px] text-stone-400">
            Top header, page headers, hero cards, and buttons.
          </p>
          {value.headerChromeStyle === 'glass' && headerSlidersModified && (
            <SliderResetButton
              title="Reset header glass sliders to default"
              ariaLabel="Reset header glass sliders"
              onClick={() =>
                onChange(
                  {
                    ...value,
                    headerGlassOpacity: DEFAULT_THEME_STYLE.headerGlassOpacity,
                    headerGlassBlur: DEFAULT_THEME_STYLE.headerGlassBlur,
                    headerGlassBorder: DEFAULT_THEME_STYLE.headerGlassBorder,
                    headerGlassSheen: DEFAULT_THEME_STYLE.headerGlassSheen,
                    headerGlassSaturation: DEFAULT_THEME_STYLE.headerGlassSaturation,
                    headerGlassFrost: DEFAULT_THEME_STYLE.headerGlassFrost,
                    headerGlassNoise: DEFAULT_THEME_STYLE.headerGlassNoise,
                    headerGlassBrightness: DEFAULT_THEME_STYLE.headerGlassBrightness,
                    headerGlassContrast: DEFAULT_THEME_STYLE.headerGlassContrast,
                  },
                  true
                )
              }
            />
          )}
        </div>

        {/* Header section style picker */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-stone-800/70 bg-stone-900/40 px-2.5 py-2">
          <div>
            <p className="text-[11px] font-medium text-stone-300">Style</p>
            <p className="text-[10px] text-stone-500">
              Glass, translucent Classic, or opaque Solid
            </p>
          </div>
          <SegmentedPicker
            options={SECTION_STYLE_OPTIONS}
            value={value.headerChromeStyle}
            onChange={(next) => updateSectionStyle({ headerChromeStyle: next })}
            ariaLabel="Header and controls chrome style"
          />
        </div>

        {value.headerChromeStyle === 'classic' && (
          <div className="divide-y divide-stone-800/70 rounded-lg border border-stone-800/70 bg-stone-900/40">
            <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-2">
              <div>
                <p className="text-[11px] font-medium text-stone-300">Background</p>
                <p className="text-[10px] text-stone-500">
                  Top header &amp; page header; hide to keep only floating controls
                </p>
              </div>
              <SegmentedPicker
                options={HEADER_BACKDROP_OPTIONS}
                value={value.classicTopHeaderBackdrop}
                onChange={(next) =>
                  onChange(
                    {
                      ...value,
                      classicTopHeaderBackdrop: next,
                      classicStickyHeaderBackdrop: next,
                    },
                    true
                  )
                }
                ariaLabel="Classic header and page header background"
              />
            </div>
            {value.classicTopHeaderBackdrop !== 'hidden' && (
              <>
                <div className="flex items-center justify-between gap-2 px-2.5 py-2">
                  <div>
                    <p className="text-[11px] font-medium text-stone-300">Page header border</p>
                    <p className="text-[10px] text-stone-500">Divider line under the page header</p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={value.classicStickyHeaderBorder}
                    aria-label="Show bottom border under page header"
                    onClick={() =>
                      onChange(
                        { ...value, classicStickyHeaderBorder: !value.classicStickyHeaderBorder },
                        true
                      )
                    }
                    className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition ${
                      value.classicStickyHeaderBorder
                        ? 'border-amber-500/60 bg-amber-500/30'
                        : 'border-stone-700 bg-stone-900'
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 transform rounded-full transition ${
                        value.classicStickyHeaderBorder
                          ? 'translate-x-4 bg-amber-400'
                          : 'translate-x-0.5 bg-stone-400'
                      }`}
                    />
                  </button>
                </div>
                <div className="flex items-center justify-between gap-2 px-2.5 py-2">
                  <div>
                    <p className="text-[11px] font-medium text-stone-300">Page header shadow</p>
                    <p className="text-[10px] text-stone-500">Shadow under the page header</p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={value.classicStickyHeaderShadow}
                    aria-label="Show drop shadow under page header"
                    onClick={() =>
                      onChange(
                        { ...value, classicStickyHeaderShadow: !value.classicStickyHeaderShadow },
                        true
                      )
                    }
                    className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition ${
                      value.classicStickyHeaderShadow
                        ? 'border-amber-500/60 bg-amber-500/30'
                        : 'border-stone-700 bg-stone-900'
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 transform rounded-full transition ${
                        value.classicStickyHeaderShadow
                          ? 'translate-x-4 bg-amber-400'
                          : 'translate-x-0.5 bg-stone-400'
                      }`}
                    />
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {value.headerChromeStyle === 'glass' && (
          <>
            <div className="border-t border-stone-800/70 pt-2.5">
              <GlassSlidersGrid
                idPrefix={`${idPrefix}-header-glass`}
                scopeLabel="header glass"
                values={{
                  opacity: value.headerGlassOpacity,
                  blur: value.headerGlassBlur,
                  border: value.headerGlassBorder,
                  sheen: value.headerGlassSheen,
                  saturation: value.headerGlassSaturation,
                  frost: value.headerGlassFrost,
                  noise: value.headerGlassNoise,
                  brightness: value.headerGlassBrightness,
                  contrast: value.headerGlassContrast,
                }}
                onChange={(patch, immediate = false) =>
                  onChange(
                    {
                      ...value,
                      ...(patch.opacity !== undefined ? { headerGlassOpacity: patch.opacity } : {}),
                      ...(patch.blur !== undefined ? { headerGlassBlur: patch.blur } : {}),
                      ...(patch.border !== undefined ? { headerGlassBorder: patch.border } : {}),
                      ...(patch.sheen !== undefined ? { headerGlassSheen: patch.sheen } : {}),
                      ...(patch.saturation !== undefined
                        ? { headerGlassSaturation: patch.saturation }
                        : {}),
                      ...(patch.frost !== undefined ? { headerGlassFrost: patch.frost } : {}),
                      ...(patch.noise !== undefined ? { headerGlassNoise: patch.noise } : {}),
                      ...(patch.brightness !== undefined
                        ? { headerGlassBrightness: patch.brightness }
                        : {}),
                      ...(patch.contrast !== undefined
                        ? { headerGlassContrast: patch.contrast }
                        : {}),
                    },
                    immediate
                  )
                }
              />
            </div>

            {/* Pill shape toggle */}
            <div className="flex items-center justify-between gap-2 rounded-lg border border-stone-800/70 bg-stone-900/40 px-2.5 py-2">
              <div>
                <p className="text-[11px] font-medium text-stone-300">Pill shape</p>
                <p className="text-[10px] text-stone-500">Rounded glass capsules for buttons</p>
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

            {/* Edge lens refraction toggle (Chromium / Android WebView) */}
            <EdgeLensRefractionToggle />
          </>
        )}
      </SettingsPanel>

      {/* Player Glass */}
      <SettingsPanel
        title="Player"
        summary={playerSummary}
        storageKey={`${idPrefix}-player-glass`}
        bodyClassName="space-y-3 p-3"
      >
        <div className="flex items-center justify-between gap-2">
          <p className="text-[11px] text-stone-400">Mobile mini-player and desktop player bar.</p>
          {value.playerChromeStyle === 'glass' && playerSlidersModified && (
            <SliderResetButton
              title="Reset player glass sliders to default"
              ariaLabel="Reset player glass sliders"
              onClick={() =>
                onChange(
                  {
                    ...value,
                    playerGlassOpacity: DEFAULT_THEME_STYLE.playerGlassOpacity,
                    playerGlassBlur: DEFAULT_THEME_STYLE.playerGlassBlur,
                    playerGlassBorder: DEFAULT_THEME_STYLE.playerGlassBorder,
                    playerGlassSheen: DEFAULT_THEME_STYLE.playerGlassSheen,
                    playerGlassSaturation: DEFAULT_THEME_STYLE.playerGlassSaturation,
                    playerGlassFrost: DEFAULT_THEME_STYLE.playerGlassFrost,
                    playerGlassNoise: DEFAULT_THEME_STYLE.playerGlassNoise,
                    playerGlassBrightness: DEFAULT_THEME_STYLE.playerGlassBrightness,
                    playerGlassContrast: DEFAULT_THEME_STYLE.playerGlassContrast,
                  },
                  true
                )
              }
            />
          )}
        </div>

        {/* Player section style picker */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-stone-800/70 bg-stone-900/40 px-2.5 py-2">
          <div>
            <p className="text-[11px] font-medium text-stone-300">Style</p>
            <p className="text-[10px] text-stone-500">
              Glass, translucent Classic, or opaque Solid
            </p>
          </div>
          <SegmentedPicker
            options={SECTION_STYLE_OPTIONS}
            value={value.playerChromeStyle}
            onChange={(next) => updateSectionStyle({ playerChromeStyle: next })}
            ariaLabel="Player bar chrome style"
          />
        </div>

        {value.playerChromeStyle === 'classic' && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-stone-800/70 bg-stone-900/40 px-2.5 py-2">
            <div>
              <p className="text-[11px] font-medium text-stone-300">Background</p>
              <p className="text-[10px] text-stone-500">Translucent blur or solid opaque bar</p>
            </div>
            <SegmentedPicker
              options={BAR_BACKDROP_OPTIONS}
              value={value.classicPlayerBackdrop}
              onChange={(next) => onChange({ ...value, classicPlayerBackdrop: next }, true)}
              ariaLabel="Classic player bar background"
            />
          </div>
        )}

        {/* Player shadow toggle */}
        <div className="flex items-center justify-between gap-2 rounded-lg border border-stone-800/70 bg-stone-900/40 px-2.5 py-2">
          <div>
            <p className="text-[11px] font-medium text-stone-300">Player shadow</p>
            <p className="text-[10px] text-stone-500">Drop shadow above the player bar</p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={value.playerShadow}
            aria-label="Show drop shadow above the player bar"
            onClick={() => onChange({ ...value, playerShadow: !value.playerShadow }, true)}
            className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition ${
              value.playerShadow
                ? 'border-amber-500/60 bg-amber-500/30'
                : 'border-stone-700 bg-stone-900'
            }`}
          >
            <span
              className={`inline-block h-3.5 w-3.5 transform rounded-full transition ${
                value.playerShadow ? 'translate-x-4 bg-amber-400' : 'translate-x-0.5 bg-stone-400'
              }`}
            />
          </button>
        </div>

        {value.playerChromeStyle === 'glass' && (
          <div className="border-t border-stone-800/70 pt-2.5">
            <GlassSlidersGrid
              idPrefix={`${idPrefix}-player-glass`}
              scopeLabel="player glass"
              values={{
                opacity: value.playerGlassOpacity,
                blur: value.playerGlassBlur,
                border: value.playerGlassBorder,
                sheen: value.playerGlassSheen,
                saturation: value.playerGlassSaturation,
                frost: value.playerGlassFrost,
                noise: value.playerGlassNoise,
                brightness: value.playerGlassBrightness,
                contrast: value.playerGlassContrast,
              }}
              onChange={(patch, immediate = false) =>
                onChange(
                  {
                    ...value,
                    ...(patch.opacity !== undefined ? { playerGlassOpacity: patch.opacity } : {}),
                    ...(patch.blur !== undefined ? { playerGlassBlur: patch.blur } : {}),
                    ...(patch.border !== undefined ? { playerGlassBorder: patch.border } : {}),
                    ...(patch.sheen !== undefined ? { playerGlassSheen: patch.sheen } : {}),
                    ...(patch.saturation !== undefined
                      ? { playerGlassSaturation: patch.saturation }
                      : {}),
                    ...(patch.frost !== undefined ? { playerGlassFrost: patch.frost } : {}),
                    ...(patch.noise !== undefined ? { playerGlassNoise: patch.noise } : {}),
                    ...(patch.brightness !== undefined
                      ? { playerGlassBrightness: patch.brightness }
                      : {}),
                    ...(patch.contrast !== undefined
                      ? { playerGlassContrast: patch.contrast }
                      : {}),
                  },
                  immediate
                )
              }
            />
          </div>
        )}
      </SettingsPanel>

      {/* Navigation Menu Bar Glass */}
      <SettingsPanel
        title="Navigation menu"
        summary={menuSummary}
        storageKey={`${idPrefix}-bottom-menu`}
        bodyClassName="space-y-3 p-3"
      >
        <div className="flex items-center justify-between gap-2">
          <p className="text-[11px] text-stone-400">
            Desktop left sidebar and mobile bottom navigation bar.
          </p>
          {value.bottomChromeStyle === 'glass' && bottomSlidersModified && (
            <SliderResetButton
              title="Reset navigation menu glass sliders to default"
              ariaLabel="Reset navigation menu glass sliders"
              onClick={() =>
                onChange(
                  {
                    ...value,
                    bottomGlassOpacity: DEFAULT_THEME_STYLE.bottomGlassOpacity,
                    bottomGlassBlur: DEFAULT_THEME_STYLE.bottomGlassBlur,
                    bottomGlassBorder: DEFAULT_THEME_STYLE.bottomGlassBorder,
                    bottomGlassSheen: DEFAULT_THEME_STYLE.bottomGlassSheen,
                    bottomGlassSaturation: DEFAULT_THEME_STYLE.bottomGlassSaturation,
                    bottomGlassFrost: DEFAULT_THEME_STYLE.bottomGlassFrost,
                    bottomGlassNoise: DEFAULT_THEME_STYLE.bottomGlassNoise,
                    bottomGlassBrightness: DEFAULT_THEME_STYLE.bottomGlassBrightness,
                    bottomGlassContrast: DEFAULT_THEME_STYLE.bottomGlassContrast,
                  },
                  true
                )
              }
            />
          )}
        </div>

        {/* Navigation menu section style picker */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-stone-800/70 bg-stone-900/40 px-2.5 py-2">
          <div>
            <p className="text-[11px] font-medium text-stone-300">Style</p>
            <p className="text-[10px] text-stone-500">
              Glass, translucent Classic, or opaque Solid
            </p>
          </div>
          <SegmentedPicker
            options={SECTION_STYLE_OPTIONS}
            value={value.bottomChromeStyle}
            onChange={(next) => updateSectionStyle({ bottomChromeStyle: next })}
            ariaLabel="Navigation menu chrome style"
          />
        </div>

        <div className="flex items-center justify-between gap-2 rounded-lg border border-stone-800/70 bg-stone-900/40 px-2.5 py-2">
          <div>
            <p className="text-[11px] font-medium text-stone-300">Border</p>
            <p className="text-[10px] text-stone-500">
              Show divider border on desktop sidebar and mobile nav bar
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={value.navMenuBorder}
            aria-label="Navigation menu border"
            onClick={() => onChange({ ...value, navMenuBorder: !value.navMenuBorder }, true)}
            className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition-colors ${
              value.navMenuBorder
                ? 'border-amber-500/50 bg-amber-500/25'
                : 'border-stone-700 bg-stone-800'
            }`}
          >
            <span
              className={`inline-block h-3.5 w-3.5 rounded-full transition-transform ${
                value.navMenuBorder ? 'translate-x-4 bg-amber-400' : 'translate-x-0.5 bg-stone-400'
              }`}
            />
          </button>
        </div>

        {value.bottomChromeStyle === 'classic' && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-stone-800/70 bg-stone-900/40 px-2.5 py-2">
            <div>
              <p className="text-[11px] font-medium text-stone-300">Background</p>
              <p className="text-[10px] text-stone-500">
                Desktop sidebar &amp; mobile nav bar; hide to keep only floating controls
              </p>
            </div>
            <SegmentedPicker
              options={HEADER_BACKDROP_OPTIONS}
              value={value.classicBottomBackdrop}
              onChange={(next) => onChange({ ...value, classicBottomBackdrop: next }, true)}
              ariaLabel="Classic navigation menu background"
            />
          </div>
        )}

        {value.bottomChromeStyle === 'glass' && (
          <>
            <div className="border-t border-stone-800/70 pt-2.5">
              <GlassSlidersGrid
                idPrefix={`${idPrefix}-bottom-glass`}
                scopeLabel="navigation menu glass"
                values={{
                  opacity: value.bottomGlassOpacity,
                  blur: value.bottomGlassBlur,
                  border: value.bottomGlassBorder,
                  sheen: value.bottomGlassSheen,
                  saturation: value.bottomGlassSaturation,
                  frost: value.bottomGlassFrost,
                  noise: value.bottomGlassNoise,
                  brightness: value.bottomGlassBrightness,
                  contrast: value.bottomGlassContrast,
                }}
                onChange={(patch, immediate = false) =>
                  onChange(
                    {
                      ...value,
                      ...(patch.opacity !== undefined ? { bottomGlassOpacity: patch.opacity } : {}),
                      ...(patch.blur !== undefined ? { bottomGlassBlur: patch.blur } : {}),
                      ...(patch.border !== undefined ? { bottomGlassBorder: patch.border } : {}),
                      ...(patch.sheen !== undefined ? { bottomGlassSheen: patch.sheen } : {}),
                      ...(patch.saturation !== undefined
                        ? { bottomGlassSaturation: patch.saturation }
                        : {}),
                      ...(patch.frost !== undefined ? { bottomGlassFrost: patch.frost } : {}),
                      ...(patch.noise !== undefined ? { bottomGlassNoise: patch.noise } : {}),
                      ...(patch.brightness !== undefined
                        ? { bottomGlassBrightness: patch.brightness }
                        : {}),
                      ...(patch.contrast !== undefined
                        ? { bottomGlassContrast: patch.contrast }
                        : {}),
                    },
                    immediate
                  )
                }
              />
            </div>

            {/* Floating mobile bottom bar & mini-player (mobile web PoC) */}
            <div className="space-y-2.5 rounded-lg border border-stone-800/70 bg-stone-900/40 px-2.5 py-2">
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="min-w-0">
                  <p className="text-[11px] font-medium text-stone-300">Floating mobile bar</p>
                  <p className="text-[10px] text-stone-500">
                    Floating Liquid Glass navigation menu &amp; mini-player on mobile web
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {value.floatingMobileChrome && (
                    <div
                      role="radiogroup"
                      aria-label="Floating mobile bar shape"
                      className="inline-flex rounded-lg border border-stone-800 bg-stone-900/80 p-0.5"
                    >
                      {FLOATING_MOBILE_CHROME_SHAPES.map((opt) => {
                        const active = value.floatingMobileChromeShape === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            title={opt.hint}
                            onClick={() =>
                              onChange({ ...value, floatingMobileChromeShape: opt.id }, true)
                            }
                            className={`cursor-pointer rounded-md px-2 py-0.5 text-[11px] font-medium transition ${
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
                  )}
                  <button
                    type="button"
                    role="switch"
                    aria-checked={value.floatingMobileChrome}
                    aria-label="Enable floating Liquid Glass navigation menu and mini-player on mobile web"
                    onClick={() =>
                      onChange(
                        { ...value, floatingMobileChrome: !value.floatingMobileChrome },
                        true
                      )
                    }
                    className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition ${
                      value.floatingMobileChrome
                        ? 'border-amber-500/60 bg-amber-500/30'
                        : 'border-stone-700 bg-stone-900'
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 transform rounded-full transition ${
                        value.floatingMobileChrome
                          ? 'translate-x-4 bg-amber-400'
                          : 'translate-x-0.5 bg-stone-400'
                      }`}
                    />
                  </button>
                </div>
              </div>

              {value.floatingMobileChrome && (
                <div className="flex items-center justify-between gap-2 border-t border-stone-800/70 pt-2">
                  <div className="min-w-0">
                    <p className="text-[11px] font-medium text-stone-300">Icon-only nav</p>
                    <p className="text-[10px] text-stone-500">
                      Hide tab labels for a sleeker iOS-style floating bar
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={value.floatingMobileChromeCompact}
                    aria-label="Hide labels on floating mobile bottom navigation"
                    onClick={() =>
                      onChange(
                        {
                          ...value,
                          floatingMobileChromeCompact: !value.floatingMobileChromeCompact,
                        },
                        true
                      )
                    }
                    className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition ${
                      value.floatingMobileChromeCompact
                        ? 'border-amber-500/60 bg-amber-500/30'
                        : 'border-stone-700 bg-stone-900'
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 transform rounded-full transition ${
                        value.floatingMobileChromeCompact
                          ? 'translate-x-4 bg-amber-400'
                          : 'translate-x-0.5 bg-stone-400'
                      }`}
                    />
                  </button>
                </div>
              )}
            </div>
          </>
        )}
      </SettingsPanel>
    </div>
  );
}
