import { Bell, Smartphone, Volume2, VolumeX } from 'lucide-react';
import { useEffect, useId, useState, type FormEvent } from 'react';
import { usePlayerState, type PlayerPreferencesPatch } from '../../context/PlayerContext';
import {
  formatShakeIntensityLabel,
  SHAKE_INTENSITY_PRESETS,
} from '../../context/player/preferences';
import { isNativeAndroid } from '../../lib/native-bridge';
import {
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

const DEFAULT_TONE_LOUDNESS = 80;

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
  sleepTimerWarningToneEnabled: boolean;
  sleepTimerWarningLeadSec: number;
  sleepTimerWarningTonePreset: TonePreset;
  sleepTimerWarningToneLoudness: number | null;
  onUpdatePreferences: (patch: PlayerPreferencesPatch) => void;
}

interface SwitchButtonProps {
  checked: boolean;
  label: string;
  onToggle: () => void;
}

function SwitchButton({ checked, label, onToggle }: SwitchButtonProps) {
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

interface PresetPickerProps {
  value: TonePreset;
  onChange: (preset: TonePreset) => void;
}

function PresetPicker({ value, onChange }: PresetPickerProps) {
  const selectId = useId();
  const description = TONE_PRESET_OPTIONS.find((opt) => opt.value === value)?.description;

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
        <label htmlFor={selectId} className="text-xs font-medium text-stone-200">
          Sound preset
        </label>
        {description && <span className="text-[11px] text-stone-400">{description}</span>}
      </div>
      <select
        id={selectId}
        value={value}
        onChange={(e) => onChange(e.target.value as TonePreset)}
        className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-xs font-medium text-stone-100 outline-none transition focus:border-amber-500"
      >
        {TONE_PRESET_OPTIONS.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}

interface PerToneLoudnessProps {
  label: string;
  loudness: number;
  onChange: (value: number) => void;
}

function PerToneLoudnessControl({
  label,
  loudness,
  onChange,
}: PerToneLoudnessProps) {
  const sliderId = useId();
  const [lastNonZero, setLastNonZero] = useState(() =>
    loudness > 0 ? loudness : DEFAULT_TONE_LOUDNESS
  );

  useEffect(() => {
    if (loudness > 0) {
      setLastNonZero(loudness);
    }
  }, [loudness]);

  return (
    <div className="space-y-2 border-t border-stone-800/80 pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label htmlFor={sliderId} className="text-xs font-medium text-stone-200">
          {label}
        </label>
        <div className="flex items-center gap-1.5">
          <span className="rounded-full bg-amber-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-amber-300">
            {loudness === 0 ? 'Muted' : `${loudness}%`}
          </span>
          <button
            type="button"
            onClick={() => onChange(loudness === 0 ? lastNonZero : 0)}
            aria-label={loudness === 0 ? `Unmute ${label.toLowerCase()}` : `Mute ${label.toLowerCase()}`}
            title={loudness === 0 ? 'Unmute tone' : 'Mute tone'}
            className="rounded-lg border border-stone-700 bg-stone-950 p-1 text-stone-300 transition hover:border-amber-500/50 hover:text-amber-300"
          >
            {loudness === 0 ? (
              <VolumeX className="h-3.5 w-3.5 text-stone-400" />
            ) : (
              <Volume2 className="h-3.5 w-3.5 text-amber-400" />
            )}
          </button>
        </div>
      </div>

      <input
        id={sliderId}
        type="range"
        min={0}
        max={100}
        step={1}
        value={loudness}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-2 w-full cursor-pointer accent-amber-500"
      />
    </div>
  );
}

interface ToneCardHeaderProps {
  title: string;
  subtitle: string;
  enabled: boolean;
  switchLabel: string;
  onToggle: () => void;
  previewEvent: ToneEvent;
  previewPreset: TonePreset;
  effectiveLoudness: number;
}

function ToneCardHeader({
  title,
  subtitle,
  enabled,
  switchLabel,
  onToggle,
  previewEvent,
  previewPreset,
  effectiveLoudness,
}: ToneCardHeaderProps) {
  const isMuted = effectiveLoudness <= 0;
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm font-medium text-stone-100">{title}</p>
          <button
            type="button"
            disabled={isMuted}
            onClick={() => playTone(previewEvent, previewPreset, effectiveLoudness)}
            title={isMuted ? 'Increase loudness above 0% to preview' : 'Preview tone'}
            className="inline-flex items-center gap-1 rounded-lg border border-stone-700 bg-stone-950 px-2 py-1 text-[11px] font-medium text-stone-200 transition hover:border-amber-500/50 hover:text-amber-300 disabled:cursor-not-allowed disabled:opacity-45"
          >
            {isMuted ? (
              <VolumeX className="h-3.5 w-3.5 text-stone-400" />
            ) : (
              <Volume2 className="h-3.5 w-3.5 text-amber-400" />
            )}
            Preview
          </button>
        </div>
        <p className="mt-0.5 text-xs leading-relaxed text-stone-400">{subtitle}</p>
      </div>
      <SwitchButton checked={enabled} label={switchLabel} onToggle={onToggle} />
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
  sleepTimerWarningToneEnabled,
  sleepTimerWarningLeadSec,
  sleepTimerWarningTonePreset,
  sleepTimerWarningToneLoudness,
  onUpdatePreferences,
}: ToneSettingsSectionProps) {
  const shakeIntensitySliderId = useId();
  const shakeMinInputId = useId();
  const shakeSecInputId = useId();
  const warningLeadMinInputId = useId();
  const warningLeadSecInputId = useId();

  const [shakeMinInput, setShakeMinInput] = useState(() =>
    String(splitDurationMinutesSeconds(shakeToResetWindowSec).minutes)
  );
  const [shakeSecInput, setShakeSecInput] = useState(() =>
    String(splitDurationMinutesSeconds(shakeToResetWindowSec).seconds)
  );
  const [shakeWindowError, setShakeWindowError] = useState<string | null>(null);
  const [warningLeadMinInput, setWarningLeadMinInput] = useState(() =>
    String(splitDurationMinutesSeconds(sleepTimerWarningLeadSec).minutes)
  );
  const [warningLeadSecInput, setWarningLeadSecInput] = useState(() =>
    String(splitDurationMinutesSeconds(sleepTimerWarningLeadSec).seconds)
  );
  const [warningLeadError, setWarningLeadError] = useState<string | null>(null);

  useEffect(() => {
    const split = splitDurationMinutesSeconds(shakeToResetWindowSec);
    setShakeMinInput(String(split.minutes));
    setShakeSecInput(String(split.seconds));
    setShakeWindowError(null);
  }, [shakeToResetWindowSec]);

  useEffect(() => {
    const split = splitDurationMinutesSeconds(sleepTimerWarningLeadSec);
    setWarningLeadMinInput(String(split.minutes));
    setWarningLeadSecInput(String(split.seconds));
    setWarningLeadError(null);
  }, [sleepTimerWarningLeadSec]);

  const commitShakeWindow = () => {
    const result = parseShakeWindowMinutesSeconds(shakeMinInput, shakeSecInput);
    if (!result.ok) {
      setShakeWindowError(result.error);
      return;
    }
    setShakeWindowError(null);
    const normalized = splitDurationMinutesSeconds(result.seconds);
    setShakeMinInput(String(normalized.minutes));
    setShakeSecInput(String(normalized.seconds));
    if (result.seconds !== shakeToResetWindowSec) {
      onUpdatePreferences({ shakeToResetWindowSec: result.seconds });
    }
  };

  const commitWarningLead = () => {
    const result = parseWarningLeadMinutesSeconds(warningLeadMinInput, warningLeadSecInput);
    if (!result.ok) {
      setWarningLeadError(result.error);
      return;
    }
    setWarningLeadError(null);
    const normalized = splitDurationMinutesSeconds(result.seconds);
    setWarningLeadMinInput(String(normalized.minutes));
    setWarningLeadSecInput(String(normalized.seconds));
    if (result.seconds !== sleepTimerWarningLeadSec) {
      onUpdatePreferences({ sleepTimerWarningLeadSec: result.seconds });
    }
  };

  const handleShakeWindowSubmit = (e: FormEvent) => {
    e.preventDefault();
    commitShakeWindow();
  };

  const handleWarningLeadSubmit = (e: FormEvent) => {
    e.preventDefault();
    commitWarningLead();
  };

  const resetEffectiveLoudness = resolveToneLoudness(sleepTimerResetToneLoudness);
  const warningEffectiveLoudness = resolveToneLoudness(sleepTimerWarningToneLoudness);
  const onAndroid = isNativeAndroid();

  return (
    <div className="space-y-4">
      {/* Shake to Reset Sleep Timer & Reset Tone */}
      <div className="space-y-3.5 rounded-xl border border-stone-800 bg-stone-900/60 p-4">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="text-sm font-medium text-stone-100">Shake to reset sleep timer</p>
            <p className="mt-0.5 text-xs leading-relaxed text-stone-400">
              Shake your phone during active playback to reset a timed sleep timer. Works even with
              the screen off.
              {!onAndroid && ' Applies on the Android app.'}
            </p>
          </div>
          <SwitchButton
            checked={shakeToResetSleepTimer}
            label="Shake to reset sleep timer"
            onToggle={() =>
              onUpdatePreferences({ shakeToResetSleepTimer: !shakeToResetSleepTimer })
            }
          />
        </div>

        <div className="space-y-2 border-t border-stone-800/80 pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor={shakeIntensitySliderId} className="text-xs font-medium text-stone-200">
              Shake intensity
            </label>
            <span className="rounded-full bg-amber-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-amber-300">
              {shakeToResetIntensity}% · {formatShakeIntensityLabel(shakeToResetIntensity)}
            </span>
          </div>
          <input
            id={shakeIntensitySliderId}
            name="shakeToResetIntensity"
            type="range"
            min={0}
            max={100}
            step={1}
            value={shakeToResetIntensity}
            onChange={(e) =>
              onUpdatePreferences({ shakeToResetIntensity: Number(e.target.value) })
            }
            className="h-2 w-full cursor-pointer accent-amber-500"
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

        <div className="space-y-3 border-t border-stone-800/80 pt-3">
          <ToneCardHeader
            title="Reset confirmation tone"
            subtitle="Ascending confirmation chime when shake-to-reset extends an active sleep timer."
            enabled={sleepTimerResetToneEnabled}
            switchLabel="Enable sleep timer reset tone"
            onToggle={() =>
              onUpdatePreferences({ sleepTimerResetToneEnabled: !sleepTimerResetToneEnabled })
            }
            previewEvent="sleep_timer_reset"
            previewPreset={sleepTimerResetTonePreset}
            effectiveLoudness={resetEffectiveLoudness}
          />

          <PresetPicker
            value={sleepTimerResetTonePreset}
            onChange={(preset) => onUpdatePreferences({ sleepTimerResetTonePreset: preset })}
          />

          <PerToneLoudnessControl
            label="Reset tone loudness"
            loudness={resetEffectiveLoudness}
            onChange={(val) => onUpdatePreferences({ sleepTimerResetToneLoudness: val })}
          />
        </div>

        {/* Shake-to-reset window */}
        <div className="space-y-2.5 border-t border-stone-800/80 pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-stone-200">
              <Smartphone className="h-3.5 w-3.5 text-amber-400" />
              Shake-to-reset window
            </span>
            <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-amber-300">
              {formatToneDuration(shakeToResetWindowSec, 'Anytime')}
            </span>
          </div>

          <p className="text-xs leading-relaxed text-stone-400">
            {shakeToResetWindowSec === 0
              ? 'Shake-to-reset works anytime while a timed sleep timer is counting down.'
              : `Shake-to-reset only triggers during the final ${formatToneDuration(
                  shakeToResetWindowSec
                )} before sleep.`}
            {!onAndroid && ' Applies on the Android app.'}
            {onAndroid &&
              !shakeToResetSleepTimer &&
              ' Enable Shake to reset in Playback settings to use this.'}
          </p>

          <div className="grid grid-cols-5 gap-1.5">
            {SHAKE_WINDOW_PRESETS.map((preset) => {
              const active = shakeToResetWindowSec === preset.value;
              return (
                <button
                  key={preset.value}
                  type="button"
                  onClick={() => onUpdatePreferences({ shakeToResetWindowSec: preset.value })}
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

          <form onSubmit={handleShakeWindowSubmit} className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-stone-400">Custom (0 = anytime, 5s–60m)</span>
            <div className="flex flex-wrap items-center gap-2">
              <label
                htmlFor={shakeMinInputId}
                className="inline-flex items-center gap-1 text-xs text-stone-400"
              >
                <input
                  id={shakeMinInputId}
                  type="number"
                  inputMode="numeric"
                  min={0}
                  step={1}
                  aria-label="Shake window minutes"
                  value={shakeMinInput}
                  onChange={(e) => {
                    setShakeMinInput(e.target.value);
                    setShakeWindowError(null);
                  }}
                  className="w-16 rounded-lg border border-stone-700 bg-stone-950 px-2 py-1 text-center font-mono text-xs text-stone-100 outline-none focus:border-amber-500"
                />
                <span>m</span>
              </label>
              <label
                htmlFor={shakeSecInputId}
                className="inline-flex items-center gap-1 text-xs text-stone-400"
              >
                <input
                  id={shakeSecInputId}
                  type="number"
                  inputMode="numeric"
                  min={0}
                  step={1}
                  aria-label="Shake window seconds"
                  value={shakeSecInput}
                  onChange={(e) => {
                    setShakeSecInput(e.target.value);
                    setShakeWindowError(null);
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
          {shakeWindowError && <p className="text-xs text-rose-300">{shakeWindowError}</p>}
        </div>
      </div>

      {/* About to Sleep Warning Tone */}
      <div className="space-y-3.5 rounded-xl border border-stone-800 bg-stone-900/60 p-4">
        <ToneCardHeader
          title="About to sleep warning"
          subtitle="Gentle descending tone before the sleep timer pauses playback (works for timed and End of Chapter timers, adjusted for playback speed)."
          enabled={sleepTimerWarningToneEnabled}
          switchLabel="Enable about to sleep warning tone"
          onToggle={() =>
            onUpdatePreferences({ sleepTimerWarningToneEnabled: !sleepTimerWarningToneEnabled })
          }
          previewEvent="sleep_timer_warning"
          previewPreset={sleepTimerWarningTonePreset}
          effectiveLoudness={warningEffectiveLoudness}
        />

        <div className="space-y-2.5 border-t border-stone-800/80 pt-3">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-stone-200">
              <Bell className="h-3.5 w-3.5 text-amber-400" />
              Play before sleep
            </span>
            <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-amber-300">
              {formatToneDuration(sleepTimerWarningLeadSec)}
            </span>
          </div>

          <div className="grid grid-cols-4 gap-1.5">
            {WARNING_LEAD_PRESETS.map((preset) => {
              const active = sleepTimerWarningLeadSec === preset.value;
              return (
                <button
                  key={preset.value}
                  type="button"
                  onClick={() => onUpdatePreferences({ sleepTimerWarningLeadSec: preset.value })}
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

          <form onSubmit={handleWarningLeadSubmit} className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-stone-400">Custom (5s–60m)</span>
            <div className="flex flex-wrap items-center gap-2">
              <label
                htmlFor={warningLeadMinInputId}
                className="inline-flex items-center gap-1 text-xs text-stone-400"
              >
                <input
                  id={warningLeadMinInputId}
                  type="number"
                  inputMode="numeric"
                  min={0}
                  step={1}
                  aria-label="Warning lead minutes"
                  value={warningLeadMinInput}
                  onChange={(e) => {
                    setWarningLeadMinInput(e.target.value);
                    setWarningLeadError(null);
                  }}
                  className="w-16 rounded-lg border border-stone-700 bg-stone-950 px-2 py-1 text-center font-mono text-xs text-stone-100 outline-none focus:border-amber-500"
                />
                <span>m</span>
              </label>
              <label
                htmlFor={warningLeadSecInputId}
                className="inline-flex items-center gap-1 text-xs text-stone-400"
              >
                <input
                  id={warningLeadSecInputId}
                  type="number"
                  inputMode="numeric"
                  min={0}
                  step={1}
                  aria-label="Warning lead seconds"
                  value={warningLeadSecInput}
                  onChange={(e) => {
                    setWarningLeadSecInput(e.target.value);
                    setWarningLeadError(null);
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
          {warningLeadError && <p className="text-xs text-rose-300">{warningLeadError}</p>}
        </div>

        <PresetPicker
          value={sleepTimerWarningTonePreset}
          onChange={(preset) => onUpdatePreferences({ sleepTimerWarningTonePreset: preset })}
        />

        <PerToneLoudnessControl
          label="Warning tone loudness"
          loudness={warningEffectiveLoudness}
          onChange={(val) => onUpdatePreferences({ sleepTimerWarningToneLoudness: val })}
        />
      </div>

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
      sleepTimerWarningToneEnabled={player.sleepTimerWarningToneEnabled}
      sleepTimerWarningLeadSec={player.sleepTimerWarningLeadSec}
      sleepTimerWarningTonePreset={player.sleepTimerWarningTonePreset}
      sleepTimerWarningToneLoudness={player.sleepTimerWarningToneLoudness}
      onUpdatePreferences={player.updatePreferences}
    />
  );
}
