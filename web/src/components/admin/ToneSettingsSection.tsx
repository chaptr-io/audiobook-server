import { Bell, ChevronDown, ChevronUp, Smartphone, Volume2, VolumeX } from 'lucide-react';
import { type FormEvent, type ReactNode, useEffect, useId, useState } from 'react';
import { type PlayerPreferencesPatch, usePlayerState } from '../../context/PlayerContext';
import {
  clampSleepTimerFadeOutSec,
  formatShakeIntensityLabel,
  SHAKE_INTENSITY_PRESETS,
  SLEEP_TIMER_FADE_OUT_MAX_SEC,
  SLEEP_TIMER_FADE_OUT_MIN_SEC,
} from '../../context/player/preferences';
import { isNativeAndroid } from '../../lib/native-bridge';
import {
  type AnyTonePreset,
  DEFAULT_TONE_DUCK_PERCENT,
  DEFAULT_TONE_LOUDNESS,
  formatToneDuration,
  parseShakeWindowMinutesSeconds,
  parseWarningLeadMinutesSeconds,
  playTone,
  resolveToneLoudness,
  splitDurationMinutesSeconds,
  TONE_PRESET_OPTIONS,
  type ToneEvent,
} from '../../lib/tones';
import type { ShakeIntensity, TonePreset } from '../../types/api';
import { LockableSlider } from '../settings/LockableSlider';
import { SettingsPanel } from '../settings/SettingsPanel';

const SHAKE_WINDOW_PRESETS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 0, label: 'Anytime' },
  { value: 30, label: '30s' },
  { value: 60, label: '60s' },
  { value: 120, label: '2m' },
  { value: 300, label: '5m' },
];

const WARNING_LEAD_PRESETS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 15, label: '15s' },
  { value: 30, label: '30s' },
  { value: 60, label: '60s' },
  { value: 120, label: '2m' },
];

export interface ToneSettingsSectionProps {
  shakeToResetSleepTimer: boolean;
  shakeToResetIntensity: ShakeIntensity;
  shakeToResetWindowSec: number;
  sleepTimerResetToneEnabled: boolean;
  sleepTimerResetTonePreset: TonePreset;
  sleepTimerResetToneLoudness: number | null;
  sleepTimerResetToneDuckPercent?: number;
  sleepTimerWarningToneEnabled: boolean;
  sleepTimerWarningLeadSec: number;
  sleepTimerWarningTonePreset: TonePreset;
  sleepTimerWarningToneLoudness: number | null;
  sleepTimerWarningToneDuckPercent?: number;
  sleepTimerFadeOutEnabled?: boolean;
  sleepTimerFadeOutSec?: number;
  onUpdatePreferences: (patch: PlayerPreferencesPatch) => void;
  onPreviewTone?: (
    event: ToneEvent,
    preset: AnyTonePreset,
    loudnessPercent: number,
    duckPercent: number
  ) => void;
  defaultPanelsOpen?: boolean;
}

interface SwitchButtonProps {
  checked: boolean;
  label: string;
  onToggle: () => void;
}

function SettingSwitch({ checked, label, onToggle }: SwitchButtonProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={onToggle}
      className={`relative mt-0.5 inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors ${
        checked ? 'border-amber-400/60 bg-amber-500' : 'border-stone-700 bg-stone-800'
      }`}
    >
      <span
        className={`inline-block h-4 w-4 transform rounded-full bg-stone-950 shadow transition-transform ${
          checked ? 'translate-x-5.5' : 'translate-x-1'
        }`}
      />
    </button>
  );
}

interface ToneSoundControlsProps {
  preset: TonePreset;
  presetName: string;
  loudness: number;
  loudnessName: string;
  duckPercent: number;
  duckPercentName: string;
  volumeLabel: string;
  previewEvent: ToneEvent;
  onPresetChange: (preset: TonePreset) => void;
  onLoudnessChange: (value: number) => void;
  onDuckPercentChange: (value: number) => void;
  onPreview: () => void;
}

function formatDuckPercentLabel(duckPercent: number): string {
  if (duckPercent <= 0) return 'Off';
  if (duckPercent >= 100) return 'Mute';
  return `-${duckPercent}%`;
}

function ToneSoundControls({
  preset,
  presetName,
  loudness,
  loudnessName,
  duckPercent,
  duckPercentName,
  volumeLabel,
  onPresetChange,
  onLoudnessChange,
  onDuckPercentChange,
  onPreview,
}: ToneSoundControlsProps) {
  const selectId = useId();
  const sliderId = useId();
  const duckSliderId = useId();
  const [lastNonZero, setLastNonZero] = useState(() =>
    loudness > 0 ? loudness : DEFAULT_TONE_LOUDNESS
  );

  useEffect(() => {
    if (loudness > 0) {
      setLastNonZero(loudness);
    }
  }, [loudness]);

  const description = TONE_PRESET_OPTIONS.find((opt) => opt.value === preset)?.description;
  const isMuted = loudness <= 0;

  return (
    <div className="space-y-3.5">
      {/* Sound preset + inline Preview */}
      <div className="space-y-1.5">
        <label htmlFor={selectId} className="block text-xs font-medium text-stone-200">
          Sound preset
        </label>
        <div className="flex items-center gap-2">
          <select
            id={selectId}
            name={presetName}
            value={preset}
            onChange={(e) => onPresetChange(e.target.value as TonePreset)}
            className="min-w-0 flex-1 rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-xs font-medium text-stone-100 outline-none transition focus:border-amber-500"
          >
            {TONE_PRESET_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={isMuted}
            onClick={onPreview}
            title={isMuted ? 'Increase volume above 0% to preview' : 'Preview tone'}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-xs font-medium text-stone-200 transition hover:border-amber-500/50 hover:text-amber-300 disabled:cursor-not-allowed disabled:opacity-45"
          >
            {isMuted ? (
              <VolumeX className="h-3.5 w-3.5 text-stone-400" />
            ) : (
              <Volume2 className="h-3.5 w-3.5 text-amber-400" />
            )}
            Preview
          </button>
        </div>
        {description && <p className="text-[11px] text-stone-400">{description}</p>}
      </div>

      {/* Tone volume */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label htmlFor={sliderId} className="text-xs font-medium text-stone-200">
            {volumeLabel}
          </label>
          <div className="flex items-center gap-1.5">
            <span className="rounded-full bg-amber-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-amber-300">
              {isMuted ? 'Muted' : `${loudness}%`}
            </span>
            <button
              type="button"
              onClick={() => onLoudnessChange(isMuted ? lastNonZero : 0)}
              aria-label={
                isMuted
                  ? `Unmute ${volumeLabel.toLowerCase()}`
                  : `Mute ${volumeLabel.toLowerCase()}`
              }
              title={isMuted ? 'Unmute tone' : 'Mute tone'}
              className="rounded-lg border border-stone-700 bg-stone-950 p-1 text-stone-300 transition hover:border-amber-500/50 hover:text-amber-300"
            >
              {isMuted ? (
                <VolumeX className="h-3.5 w-3.5 text-stone-400" />
              ) : (
                <Volume2 className="h-3.5 w-3.5 text-amber-400" />
              )}
            </button>
          </div>
        </div>

        <LockableSlider
          id={sliderId}
          name={loudnessName}
          lockLabel={volumeLabel.toLowerCase()}
          min={0}
          max={100}
          step={1}
          value={loudness}
          onChange={(e) => onLoudnessChange(Number(e.target.value))}
        />
      </div>

      {/* Playback ducking */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label htmlFor={duckSliderId} className="text-xs font-medium text-stone-200">
            Playback ducking
          </label>
          <span className="rounded-full bg-amber-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-amber-300">
            {formatDuckPercentLabel(duckPercent)}
          </span>
        </div>

        <LockableSlider
          id={duckSliderId}
          name={duckPercentName}
          lockLabel="playback ducking"
          min={0}
          max={100}
          step={1}
          value={duckPercent}
          onChange={(e) => onDuckPercentChange(Number(e.target.value))}
        />
        <p className="text-[11px] text-stone-400">
          Temporarily lowers audiobook volume while the tone plays (0% = off, 100% = mute).
        </p>
      </div>
    </div>
  );
}

interface DurationPresetControlProps {
  icon: ReactNode;
  label: string;
  description?: string;
  valueSec: number;
  formattedValue: string;
  presets: ReadonlyArray<{ value: number; label: string }>;
  gridColsClass: string;
  customHint: string;
  minInputAriaLabel: string;
  secInputAriaLabel: string;
  minInputName: string;
  secInputName: string;
  parseCustom: (
    minRaw: string,
    secRaw: string
  ) => { ok: true; seconds: number } | { ok: false; error: string };
  onCommitSeconds: (seconds: number) => void;
}

function DurationPresetControl({
  icon,
  label,
  description,
  valueSec,
  formattedValue,
  presets,
  gridColsClass,
  customHint,
  minInputAriaLabel,
  secInputAriaLabel,
  minInputName,
  secInputName,
  parseCustom,
  onCommitSeconds,
}: DurationPresetControlProps) {
  const minInputId = useId();
  const secInputId = useId();

  const isPresetValue = presets.some((p) => p.value === valueSec);
  const [customOpen, setCustomOpen] = useState(() => !isPresetValue);
  const [minInput, setMinInput] = useState(() =>
    String(splitDurationMinutesSeconds(valueSec).minutes)
  );
  const [secInput, setSecInput] = useState(() =>
    String(splitDurationMinutesSeconds(valueSec).seconds)
  );
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const split = splitDurationMinutesSeconds(valueSec);
    setMinInput(String(split.minutes));
    setSecInput(String(split.seconds));
    setError(null);
    if (!presets.some((p) => p.value === valueSec)) {
      setCustomOpen(true);
    }
  }, [valueSec, presets]);

  const showCustom = customOpen || !isPresetValue;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const result = parseCustom(minInput, secInput);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setError(null);
    const normalized = splitDurationMinutesSeconds(result.seconds);
    setMinInput(String(normalized.minutes));
    setSecInput(String(normalized.seconds));
    if (result.seconds !== valueSec) {
      onCommitSeconds(result.seconds);
    }
  };

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-stone-200">
          {icon}
          {label}
        </span>
        <div className="flex items-center gap-1.5">
          <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-amber-300">
            {formattedValue}
          </span>
          <button
            type="button"
            onClick={() => setCustomOpen((prev) => !prev)}
            aria-expanded={showCustom}
            className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[11px] text-stone-400 transition hover:bg-stone-800 hover:text-stone-200"
          >
            <span>Custom</span>
            {showCustom ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
          </button>
        </div>
      </div>

      {description && <p className="text-xs leading-relaxed text-stone-400">{description}</p>}

      <div className={`grid gap-1.5 ${gridColsClass}`}>
        {presets.map((preset) => {
          const active = valueSec === preset.value;
          return (
            <button
              key={preset.value}
              type="button"
              onClick={() => {
                onCommitSeconds(preset.value);
                setCustomOpen(false);
              }}
              className={`rounded-lg py-1.5 font-mono text-xs transition ${
                active
                  ? 'bg-amber-500 font-semibold text-stone-950'
                  : 'bg-stone-950 text-stone-300 hover:bg-stone-800'
              }`}
            >
              {preset.label}
            </button>
          );
        })}
      </div>

      {showCustom && (
        <form onSubmit={handleSubmit} className="flex flex-wrap items-center gap-2 pt-1">
          <span className="text-xs text-stone-400">{customHint}</span>
          <div className="flex flex-wrap items-center gap-2">
            <label
              htmlFor={minInputId}
              className="inline-flex items-center gap-1 text-xs text-stone-400"
            >
              <input
                id={minInputId}
                name={minInputName}
                type="number"
                inputMode="numeric"
                min={0}
                step={1}
                aria-label={minInputAriaLabel}
                value={minInput}
                onChange={(e) => {
                  setMinInput(e.target.value);
                  setError(null);
                }}
                className="w-16 rounded-lg border border-stone-700 bg-stone-950 px-2 py-1 text-center font-mono text-xs text-stone-100 outline-none focus:border-amber-500"
              />
              <span>m</span>
            </label>
            <label
              htmlFor={secInputId}
              className="inline-flex items-center gap-1 text-xs text-stone-400"
            >
              <input
                id={secInputId}
                name={secInputName}
                type="number"
                inputMode="numeric"
                min={0}
                step={1}
                aria-label={secInputAriaLabel}
                value={secInput}
                onChange={(e) => {
                  setSecInput(e.target.value);
                  setError(null);
                }}
                className="w-16 rounded-lg border border-stone-700 bg-stone-950 px-2 py-1 text-center font-mono text-xs text-stone-100 outline-none focus:border-amber-500"
              />
              <span>s</span>
            </label>
            <button
              type="submit"
              className="rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1 text-xs font-medium text-stone-200 transition hover:border-amber-500/50 hover:text-amber-300"
            >
              Apply
            </button>
          </div>
        </form>
      )}
      {error && <p className="text-xs text-rose-300">{error}</p>}
    </div>
  );
}

export function ToneSettingsSection({
  shakeToResetSleepTimer,
  shakeToResetIntensity,
  shakeToResetWindowSec,
  sleepTimerResetToneEnabled,
  sleepTimerResetTonePreset,
  sleepTimerResetToneLoudness,
  sleepTimerResetToneDuckPercent = DEFAULT_TONE_DUCK_PERCENT,
  sleepTimerWarningToneEnabled,
  sleepTimerWarningLeadSec,
  sleepTimerWarningTonePreset,
  sleepTimerWarningToneLoudness,
  sleepTimerWarningToneDuckPercent = DEFAULT_TONE_DUCK_PERCENT,
  sleepTimerFadeOutEnabled = false,
  sleepTimerFadeOutSec = 30,
  onUpdatePreferences,
  onPreviewTone,
  defaultPanelsOpen = false,
}: ToneSettingsSectionProps) {
  const shakeIntensitySliderId = useId();
  const fadeOutSliderId = useId();
  const fadeOutInputId = useId();
  const [fadeOutDraft, setFadeOutDraft] = useState(String(sleepTimerFadeOutSec));

  useEffect(() => {
    setFadeOutDraft(String(sleepTimerFadeOutSec));
  }, [sleepTimerFadeOutSec]);

  const commitFadeOutDraft = () => {
    const trimmed = fadeOutDraft.trim();
    if (!trimmed) {
      setFadeOutDraft(String(sleepTimerFadeOutSec));
      return;
    }
    const clamped = clampSleepTimerFadeOutSec(Number(trimmed), sleepTimerFadeOutSec);
    setFadeOutDraft(String(clamped));
    if (clamped !== sleepTimerFadeOutSec) {
      onUpdatePreferences({ sleepTimerFadeOutSec: clamped });
    }
  };
  const resetEffectiveLoudness = resolveToneLoudness(sleepTimerResetToneLoudness);
  const warningEffectiveLoudness = resolveToneLoudness(sleepTimerWarningToneLoudness);
  const onAndroid = isNativeAndroid();
  const triggerPreview = (
    event: ToneEvent,
    preset: AnyTonePreset,
    loudness: number,
    duckPercent: number
  ) => {
    if (onPreviewTone) {
      onPreviewTone(event, preset, loudness, duckPercent);
    } else {
      playTone(event, preset, loudness, duckPercent);
    }
  };

  return (
    <div className="space-y-4">
      {/* Shake to Reset */}
      <SettingsPanel
        title="Shake to Reset"
        summary={shakeToResetSleepTimer ? 'On' : 'Off'}
        defaultOpen={defaultPanelsOpen}
      >
        <div className="flex items-start justify-between gap-4 p-4">
          <div className="min-w-0">
            <p className="text-sm font-medium text-stone-100">Shake to reset sleep timer</p>
            <p className="mt-0.5 text-xs leading-relaxed text-stone-400">
              Shake your phone during active playback to restart a timed sleep timer. Works even
              with the screen off.
              {!onAndroid && ' Applies on the Android app.'}
            </p>
          </div>
          <SettingSwitch
            checked={shakeToResetSleepTimer}
            label="Shake to reset sleep timer"
            onToggle={() =>
              onUpdatePreferences({ shakeToResetSleepTimer: !shakeToResetSleepTimer })
            }
          />
        </div>

        {shakeToResetSleepTimer && (
          <>
            {/* Shake intensity */}
            <div className="space-y-2.5 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor={shakeIntensitySliderId}
                  className="text-xs font-medium text-stone-200"
                >
                  Shake intensity
                </label>
                <span className="rounded-full bg-amber-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-amber-300">
                  {shakeToResetIntensity}% · {formatShakeIntensityLabel(shakeToResetIntensity)}
                </span>
              </div>
              <LockableSlider
                id={shakeIntensitySliderId}
                name="shakeToResetIntensity"
                lockLabel="shake intensity"
                min={0}
                max={100}
                step={1}
                value={shakeToResetIntensity}
                onChange={(e) =>
                  onUpdatePreferences({ shakeToResetIntensity: Number(e.target.value) })
                }
              />
              <div className="flex items-center justify-between gap-1.5">
                {SHAKE_INTENSITY_PRESETS.map((preset) => {
                  const active = shakeToResetIntensity === preset.value;
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => onUpdatePreferences({ shakeToResetIntensity: preset.value })}
                      className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition ${
                        active
                          ? 'bg-amber-500 font-semibold text-stone-950'
                          : 'bg-stone-950 text-stone-400 hover:bg-stone-800 hover:text-stone-200'
                      }`}
                    >
                      {preset.label} ({preset.value}%)
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Active window */}
            <div className="p-4">
              <DurationPresetControl
                icon={<Smartphone className="h-3.5 w-3.5 text-amber-400" />}
                label="Active window"
                description={
                  shakeToResetWindowSec === 0
                    ? 'Works anytime while a timed sleep timer is counting down.'
                    : `Only triggers during the final ${formatToneDuration(
                        shakeToResetWindowSec
                      )} before sleep.`
                }
                valueSec={shakeToResetWindowSec}
                formattedValue={formatToneDuration(shakeToResetWindowSec, 'Anytime')}
                presets={SHAKE_WINDOW_PRESETS}
                gridColsClass="grid-cols-5"
                customHint="Custom (0 = anytime, 5s–60m)"
                minInputAriaLabel="Shake window minutes"
                secInputAriaLabel="Shake window seconds"
                minInputName="shakeToResetWindowMinutes"
                secInputName="shakeToResetWindowSeconds"
                parseCustom={parseShakeWindowMinutesSeconds}
                onCommitSeconds={(seconds) =>
                  onUpdatePreferences({ shakeToResetWindowSec: seconds })
                }
              />
            </div>

            {/* Confirmation tone (nested sub-feature) */}
            <div className="p-4">
              <div className="space-y-3 rounded-lg border border-stone-800/80 bg-stone-950/50 p-3.5">
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-stone-100">Confirmation tone</p>
                    <p className="mt-0.5 text-xs leading-relaxed text-stone-400">
                      Play an ascending chime when a shake extends an active sleep timer.
                    </p>
                  </div>
                  <SettingSwitch
                    checked={sleepTimerResetToneEnabled}
                    label="Enable sleep timer reset tone"
                    onToggle={() =>
                      onUpdatePreferences({
                        sleepTimerResetToneEnabled: !sleepTimerResetToneEnabled,
                      })
                    }
                  />
                </div>

                {sleepTimerResetToneEnabled && (
                  <div className="border-t border-stone-800/80 pt-3">
                    <ToneSoundControls
                      preset={sleepTimerResetTonePreset}
                      presetName="sleepTimerResetTonePreset"
                      loudness={resetEffectiveLoudness}
                      loudnessName="sleepTimerResetToneLoudness"
                      duckPercent={sleepTimerResetToneDuckPercent}
                      duckPercentName="sleepTimerResetToneDuckPercent"
                      volumeLabel="Tone volume"
                      previewEvent="sleep_timer_reset"
                      onPresetChange={(preset) =>
                        onUpdatePreferences({ sleepTimerResetTonePreset: preset })
                      }
                      onLoudnessChange={(val) =>
                        onUpdatePreferences({ sleepTimerResetToneLoudness: val })
                      }
                      onDuckPercentChange={(val) =>
                        onUpdatePreferences({ sleepTimerResetToneDuckPercent: val })
                      }
                      onPreview={() =>
                        triggerPreview(
                          'sleep_timer_reset',
                          sleepTimerResetTonePreset,
                          resetEffectiveLoudness,
                          sleepTimerResetToneDuckPercent
                        )
                      }
                    />
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </SettingsPanel>

      {/* Ending Warning */}
      <SettingsPanel
        title="Ending Warning"
        summary={sleepTimerWarningToneEnabled ? 'On' : 'Off'}
        defaultOpen={defaultPanelsOpen}
      >
        <div className="flex items-start justify-between gap-4 p-4">
          <div className="min-w-0">
            <p className="text-sm font-medium text-stone-100">About to sleep warning</p>
            <p className="mt-0.5 text-xs leading-relaxed text-stone-400">
              Play a gentle descending tone shortly before the sleep timer pauses playback (works
              for timed and End of Chapter timers).
            </p>
          </div>
          <SettingSwitch
            checked={sleepTimerWarningToneEnabled}
            label="Enable about to sleep warning tone"
            onToggle={() =>
              onUpdatePreferences({
                sleepTimerWarningToneEnabled: !sleepTimerWarningToneEnabled,
              })
            }
          />
        </div>

        {sleepTimerWarningToneEnabled && (
          <>
            <div className="p-4">
              <DurationPresetControl
                icon={<Bell className="h-3.5 w-3.5 text-amber-400" />}
                label="Warn before sleep"
                valueSec={sleepTimerWarningLeadSec}
                formattedValue={formatToneDuration(sleepTimerWarningLeadSec)}
                presets={WARNING_LEAD_PRESETS}
                gridColsClass="grid-cols-4"
                customHint="Custom (5s–60m)"
                minInputAriaLabel="Warning lead minutes"
                secInputAriaLabel="Warning lead seconds"
                minInputName="sleepTimerWarningLeadMinutes"
                secInputName="sleepTimerWarningLeadSeconds"
                parseCustom={parseWarningLeadMinutesSeconds}
                onCommitSeconds={(seconds) =>
                  onUpdatePreferences({ sleepTimerWarningLeadSec: seconds })
                }
              />
            </div>

            <div className="p-4">
              <ToneSoundControls
                preset={sleepTimerWarningTonePreset}
                presetName="sleepTimerWarningTonePreset"
                loudness={warningEffectiveLoudness}
                loudnessName="sleepTimerWarningToneLoudness"
                duckPercent={sleepTimerWarningToneDuckPercent}
                duckPercentName="sleepTimerWarningToneDuckPercent"
                volumeLabel="Tone volume"
                previewEvent="sleep_timer_warning"
                onPresetChange={(preset) =>
                  onUpdatePreferences({ sleepTimerWarningTonePreset: preset })
                }
                onLoudnessChange={(val) =>
                  onUpdatePreferences({ sleepTimerWarningToneLoudness: val })
                }
                onDuckPercentChange={(val) =>
                  onUpdatePreferences({ sleepTimerWarningToneDuckPercent: val })
                }
                onPreview={() =>
                  triggerPreview(
                    'sleep_timer_warning',
                    sleepTimerWarningTonePreset,
                    warningEffectiveLoudness,
                    sleepTimerWarningToneDuckPercent
                  )
                }
              />
            </div>
          </>
        )}
      </SettingsPanel>

      {/* Volume Fade Out */}
      <SettingsPanel
        title="Volume Fade Out"
        summary={sleepTimerFadeOutEnabled ? formatToneDuration(sleepTimerFadeOutSec) : 'Off'}
        defaultOpen={defaultPanelsOpen}
      >
        <div className="flex items-start justify-between gap-4 p-4">
          <div className="min-w-0">
            <p className="text-sm font-medium text-stone-100">Fade out before sleep</p>
            <p className="mt-0.5 text-xs leading-relaxed text-stone-400">
              Gradually lower playback volume during the final seconds before the sleep timer pauses
              playback (works for timed and End of Chapter timers).
            </p>
          </div>
          <SettingSwitch
            checked={sleepTimerFadeOutEnabled}
            label="Enable sleep timer volume fade out"
            onToggle={() =>
              onUpdatePreferences({
                sleepTimerFadeOutEnabled: !sleepTimerFadeOutEnabled,
              })
            }
          />
        </div>

        {sleepTimerFadeOutEnabled && (
          <div className="space-y-3 p-4">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor={fadeOutSliderId}
                className="flex items-center gap-1.5 text-xs font-medium text-stone-300"
              >
                <VolumeX className="h-3.5 w-3.5 text-amber-400" />
                <span>Fade duration</span>
              </label>
              <span className="text-xs font-medium tabular-nums text-amber-300">
                {formatToneDuration(sleepTimerFadeOutSec)}
              </span>
            </div>

            <div className="flex items-center gap-3">
              <LockableSlider
                id={fadeOutSliderId}
                name="sleepTimerFadeOutSec"
                lockLabel="sleep timer fade out duration"
                min={SLEEP_TIMER_FADE_OUT_MIN_SEC}
                max={SLEEP_TIMER_FADE_OUT_MAX_SEC}
                step={5}
                value={sleepTimerFadeOutSec}
                onChange={(e) =>
                  onUpdatePreferences({
                    sleepTimerFadeOutSec: clampSleepTimerFadeOutSec(
                      Number(e.target.value),
                      sleepTimerFadeOutSec
                    ),
                  })
                }
              />
              <div className="flex shrink-0 items-center gap-1.5">
                <input
                  id={fadeOutInputId}
                  name="sleepTimerFadeOutSecInput"
                  type="number"
                  inputMode="numeric"
                  min={SLEEP_TIMER_FADE_OUT_MIN_SEC}
                  max={SLEEP_TIMER_FADE_OUT_MAX_SEC}
                  aria-label="Fade out duration in seconds"
                  value={fadeOutDraft}
                  onChange={(e) => setFadeOutDraft(e.target.value)}
                  onBlur={commitFadeOutDraft}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      commitFadeOutDraft();
                    }
                  }}
                  className="w-16 rounded-lg border border-stone-700 bg-stone-950 px-2 py-1 text-right text-xs tabular-nums text-stone-100 focus:border-amber-500 focus:outline-none"
                />
                <span className="text-xs text-stone-400">sec</span>
              </div>
            </div>

            <div className="flex items-center justify-between text-[11px] text-stone-500">
              <span>{SLEEP_TIMER_FADE_OUT_MIN_SEC}s</span>
              <span>
                Custom ({SLEEP_TIMER_FADE_OUT_MIN_SEC}–{SLEEP_TIMER_FADE_OUT_MAX_SEC}s)
              </span>
              <span>{formatToneDuration(SLEEP_TIMER_FADE_OUT_MAX_SEC)}</span>
            </div>
          </div>
        )}
      </SettingsPanel>

      <p className="pt-1 text-[11px] leading-relaxed text-stone-500">
        Sleep timer preferences sync to your account across devices.
      </p>
    </div>
  );
}

export function ConnectedToneSettingsSection() {
  const player = usePlayerState();

  return (
    <ToneSettingsSection
      shakeToResetSleepTimer={player.shakeToResetSleepTimer}
      shakeToResetIntensity={player.shakeToResetIntensity}
      shakeToResetWindowSec={player.shakeToResetWindowSec}
      sleepTimerResetToneEnabled={player.sleepTimerResetToneEnabled}
      sleepTimerResetTonePreset={player.sleepTimerResetTonePreset}
      sleepTimerResetToneLoudness={player.sleepTimerResetToneLoudness}
      sleepTimerResetToneDuckPercent={player.sleepTimerResetToneDuckPercent}
      sleepTimerWarningToneEnabled={player.sleepTimerWarningToneEnabled}
      sleepTimerWarningLeadSec={player.sleepTimerWarningLeadSec}
      sleepTimerWarningTonePreset={player.sleepTimerWarningTonePreset}
      sleepTimerWarningToneLoudness={player.sleepTimerWarningToneLoudness}
      sleepTimerWarningToneDuckPercent={player.sleepTimerWarningToneDuckPercent}
      sleepTimerFadeOutEnabled={player.sleepTimerFadeOutEnabled}
      sleepTimerFadeOutSec={player.sleepTimerFadeOutSec}
      onUpdatePreferences={player.updatePreferences}
      onPreviewTone={player.previewTone}
    />
  );
}
