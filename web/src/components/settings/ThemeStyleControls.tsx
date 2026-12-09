import { RotateCcw } from 'lucide-react';
import { type CSSProperties, useEffect, useState } from 'react';
import {
  BORDER_PRESET_STRENGTH,
  type BorderStylePreset,
  type ChameleonMode,
  DEFAULT_THEME_STYLE,
  isDefaultThemeStyle,
  type RadiusStylePreset,
  SHADOW_PRESET_STRENGTH,
  type ShadowStylePreset,
  type ShadowTintMode,
  type SurfaceEffectPreset,
  type ThemeStyleSettings,
} from '../../lib/theme-style';
import { isValidHexColor, VISUAL_THEMES } from '../../lib/themes';
import { ClearableInput } from '../ui/ClearableInput';
import { LockableSlider } from './LockableSlider';

export interface ThemeStyleControlsProps {
  idPrefix: string;
  value: ThemeStyleSettings;
  accentHex: string;
  onChange: (next: ThemeStyleSettings, immediate?: boolean) => void;
  onReset?: () => void;
  resetLabel?: string;
  compact?: boolean;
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

const HOURS = Array.from({ length: 24 }, (_, h) => h);
const LIGHT_THEME_OPTIONS = VISUAL_THEMES.filter((t) => t.mode === 'light');
const DARK_THEME_OPTIONS = VISUAL_THEMES.filter((t) => t.mode === 'dark');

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
  onReset,
  resetLabel = 'Reset style',
  compact = false,
}: ThemeStyleControlsProps) {
  const isCustomTint = value.shadowTint !== 'default' && value.shadowTint !== 'accent';
  const customTintHex = isCustomTint ? value.shadowTint : accentHex;
  const [tintHexDraft, setTintHexDraft] = useState<string>(customTintHex);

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

  const handleAmbientGlow = (ambientGlow: number) => {
    onChange(
      {
        ...value,
        ambientGlow,
      },
      false
    );
  };

  const canReset = !isDefaultThemeStyle(value);
  const shadowsActive = value.shadows !== 'none' && value.shadowStrength > 0;

  return (
    <div className={compact ? 'space-y-3' : 'space-y-4'}>
      <div className="grid gap-3 sm:grid-cols-2">
        {/* Borders */}
        <div className="space-y-2.5 rounded-xl border border-stone-800 bg-stone-950/60 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-stone-100">Borders</span>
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
            <span className="text-xs font-semibold text-stone-100">Shadows</span>
            <span className="text-[11px] capitalize text-stone-400">
              {shadowsActive ? value.shadows : 'Off'}
            </span>
          </div>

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
        <div className="space-y-2 rounded-xl border border-stone-800 bg-stone-950/60 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-stone-100">Corners</span>
            <span className="text-[11px] capitalize text-stone-400">{value.radius}</span>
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

        {/* Ambient Glow */}
        <div className="space-y-2 rounded-xl border border-stone-800 bg-stone-950/60 p-3">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor={`${idPrefix}-ambient-glow`}
              className="text-xs font-semibold text-stone-100"
            >
              Ambient glow
            </label>
            <span className="font-mono text-[11px] text-stone-400">
              {value.ambientGlow === 0 ? 'Off' : `${value.ambientGlow}%`}
            </span>
          </div>
          <LockableSlider
            id={`${idPrefix}-ambient-glow`}
            name={`${idPrefix}AmbientGlow`}
            lockLabel="ambient glow"
            min={0}
            max={150}
            step={5}
            value={value.ambientGlow}
            onChange={(e) => handleAmbientGlow(Number(e.target.value))}
            wrapperClassName="my-1.5"
            className="audio-range block w-full"
            style={buildRangeTrackStyle(value.ambientGlow, 0, 150)}
          />
          <p className="text-[11px] text-stone-400">
            Controls background cover-art glow on book details and player views.
          </p>
        </div>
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
          <span className="font-mono text-[11px] text-stone-400">
            {value.surfaceEffect === 'none' || value.surfaceEffectStrength === 0
              ? 'Off'
              : `${value.surfaceEffectStrength}%`}
          </span>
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
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div>
            <p className="text-xs font-semibold text-stone-100">Cover-art adaptive</p>
            <p className="text-[11px] text-stone-400">
              {CHAMELEON_OPTIONS.find((opt) => opt.id === value.chameleonMode)?.hint}
            </p>
          </div>
          <span className="font-mono text-[11px] text-stone-400">
            {CHAMELEON_OPTIONS.find((opt) => opt.id === value.chameleonMode)?.label ?? 'Off'}
          </span>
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
            <label className="space-y-1 text-[11px] text-stone-400">
              <span>
                Day theme (from {String(value.circadianDayStartHour).padStart(2, '0')}:00)
              </span>
              <div className="flex gap-1.5">
                <select
                  id={`${idPrefix}-circadian-day-theme`}
                  name={`${idPrefix}CircadianDayTheme`}
                  aria-label="Circadian day theme"
                  value={value.circadianDayTheme}
                  onChange={(e) => onChange({ ...value, circadianDayTheme: e.target.value }, true)}
                  className="min-w-0 flex-1 rounded-lg border border-stone-800 bg-stone-950 px-2 py-1.5 text-xs text-stone-100"
                >
                  <optgroup label="Light themes">
                    {LIGHT_THEME_OPTIONS.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="Dark themes">
                    {DARK_THEME_OPTIONS.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </optgroup>
                </select>
                <select
                  id={`${idPrefix}-circadian-day-hour`}
                  name={`${idPrefix}CircadianDayStartHour`}
                  aria-label="Circadian day start hour"
                  value={value.circadianDayStartHour}
                  onChange={(e) =>
                    onChange({ ...value, circadianDayStartHour: Number(e.target.value) }, true)
                  }
                  className="w-20 rounded-lg border border-stone-800 bg-stone-950 px-2 py-1.5 text-xs text-stone-100"
                >
                  {HOURS.map((h) => (
                    <option key={h} value={h}>
                      {String(h).padStart(2, '0')}:00
                    </option>
                  ))}
                </select>
              </div>
            </label>

            <label className="space-y-1 text-[11px] text-stone-400">
              <span>
                Night theme (from {String(value.circadianNightStartHour).padStart(2, '0')}:00)
              </span>
              <div className="flex gap-1.5">
                <select
                  id={`${idPrefix}-circadian-night-theme`}
                  name={`${idPrefix}CircadianNightTheme`}
                  aria-label="Circadian night theme"
                  value={value.circadianNightTheme}
                  onChange={(e) =>
                    onChange({ ...value, circadianNightTheme: e.target.value }, true)
                  }
                  className="min-w-0 flex-1 rounded-lg border border-stone-800 bg-stone-950 px-2 py-1.5 text-xs text-stone-100"
                >
                  <optgroup label="Dark themes">
                    {DARK_THEME_OPTIONS.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="Light themes">
                    {LIGHT_THEME_OPTIONS.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </optgroup>
                </select>
                <select
                  id={`${idPrefix}-circadian-night-hour`}
                  name={`${idPrefix}CircadianNightStartHour`}
                  aria-label="Circadian night start hour"
                  value={value.circadianNightStartHour}
                  onChange={(e) =>
                    onChange({ ...value, circadianNightStartHour: Number(e.target.value) }, true)
                  }
                  className="w-20 rounded-lg border border-stone-800 bg-stone-950 px-2 py-1.5 text-xs text-stone-100"
                >
                  {HOURS.map((h) => (
                    <option key={h} value={h}>
                      {String(h).padStart(2, '0')}:00
                    </option>
                  ))}
                </select>
              </div>
            </label>
          </div>
        )}
      </div>

      {/* Live mini preview + Reset */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-stone-800 bg-stone-950/40 p-3">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <div className="theme-card-elevation relative h-11 w-11 shrink-0 overflow-hidden rounded-lg border border-stone-800 bg-stone-900">
            <div className="absolute inset-0 bg-gradient-to-br from-amber-500/35 via-transparent to-stone-950/80" />
            <div className="absolute inset-x-1.5 bottom-1.5 h-1.5 rounded-full bg-amber-400/80" />
          </div>
          <div className="min-w-0">
            <p className="truncate text-xs font-medium text-stone-100">Live surface preview</p>
            <p className="truncate text-[11px] text-stone-400">
              Changes apply instantly across cards, toolbars, and modals.
            </p>
          </div>
        </div>

        {canReset && (
          <button
            type="button"
            onClick={() => {
              if (onReset) {
                onReset();
              } else {
                onChange({ ...DEFAULT_THEME_STYLE }, true);
              }
            }}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-stone-800 bg-stone-900 px-2.5 py-1.5 text-xs font-medium text-stone-300 transition hover:border-stone-700 hover:text-stone-100"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            {resetLabel}
          </button>
        )}
      </div>
    </div>
  );
}
