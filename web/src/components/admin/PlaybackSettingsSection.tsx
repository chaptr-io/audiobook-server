import { ChevronDown, ChevronUp, Gauge, RotateCcw, RotateCw, Volume2, VolumeX } from 'lucide-react';
import { type FormEvent, useEffect, useId, useState } from 'react';
import { type PlayerPreferencesPatch, usePlayerState } from '../../context/PlayerContext';
import {
  canToggleNativeAndroidPlayer,
  isNativeAndroid,
  setUseNativeAndroidPlayer,
  useNativeBottomChrome,
} from '../../lib/native-bridge';
import {
  DEFAULT_TONE_LOUDNESS,
  playTone,
  resolveToneLoudness,
  SINGLE_TONE_PRESET_OPTIONS,
} from '../../lib/tones';
import type { SingleTonePreset } from '../../types/api';

const SKIP_PRESETS = [5, 10, 15, 30, 45, 60];
const SMART_REWIND_PRESETS = [15, 30, 45, 60];
const SPEED_PRESETS = [1, 1.25, 1.5, 1.75, 2];

function formatRate(rate: number): string {
  return `${Number(rate.toFixed(3))}x`;
}

export interface PlaybackSettingsSectionProps {
  useChapterTrack: boolean;
  showChapterSkipButtons: boolean;
  rewindSec: number;
  forwardSec: number;
  smartRewindEnabled: boolean;
  smartRewindMaxSec: number;
  headsetRewindToneEnabled: boolean;
  headsetRewindTonePreset: SingleTonePreset;
  headsetRewindToneLoudness: number | null;
  onUpdatePreferences: (patch: PlayerPreferencesPatch) => void;
  defaultPlaybackRate?: number;
  onChangeDefaultPlaybackRate?: (rate: number) => void;
  compact?: boolean;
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

export function PlaybackSettingsSection({
  useChapterTrack,
  showChapterSkipButtons,
  rewindSec,
  forwardSec,
  smartRewindEnabled,
  smartRewindMaxSec,
  headsetRewindToneEnabled,
  headsetRewindTonePreset,
  headsetRewindToneLoudness,
  onUpdatePreferences,
  defaultPlaybackRate,
  onChangeDefaultPlaybackRate,
  compact = false,
}: PlaybackSettingsSectionProps) {
  const rewindInputId = useId();
  const forwardInputId = useId();
  const smartRewindInputId = useId();
  const headsetTonePresetId = useId();
  const headsetToneLoudnessId = useId();

  const headsetToneEffectiveLoudness = resolveToneLoudness(headsetRewindToneLoudness);
  const [lastNonZeroHeadsetLoudness, setLastNonZeroHeadsetLoudness] = useState(() =>
    headsetToneEffectiveLoudness > 0 ? headsetToneEffectiveLoudness : DEFAULT_TONE_LOUDNESS
  );

  useEffect(() => {
    if (headsetToneEffectiveLoudness > 0) {
      setLastNonZeroHeadsetLoudness(headsetToneEffectiveLoudness);
    }
  }, [headsetToneEffectiveLoudness]);

  const [rewindInput, setRewindInput] = useState(String(rewindSec));
  const [forwardInput, setForwardInput] = useState(String(forwardSec));
  const [smartRewindInput, setSmartRewindInput] = useState(String(smartRewindMaxSec));
  const [rewindError, setRewindError] = useState<string | null>(null);
  const [forwardError, setForwardError] = useState<string | null>(null);
  const [smartRewindError, setSmartRewindError] = useState<string | null>(null);

  const [rewindCustomOpen, setRewindCustomOpen] = useState(() => !SKIP_PRESETS.includes(rewindSec));
  const [forwardCustomOpen, setForwardCustomOpen] = useState(
    () => !SKIP_PRESETS.includes(forwardSec)
  );
  const [smartRewindCustomOpen, setSmartRewindCustomOpen] = useState(
    () => !SMART_REWIND_PRESETS.includes(smartRewindMaxSec)
  );

  useEffect(() => {
    setRewindInput(String(rewindSec));
    setRewindError(null);
    if (!SKIP_PRESETS.includes(rewindSec)) {
      setRewindCustomOpen(true);
    }
  }, [rewindSec]);

  useEffect(() => {
    setForwardInput(String(forwardSec));
    setForwardError(null);
    if (!SKIP_PRESETS.includes(forwardSec)) {
      setForwardCustomOpen(true);
    }
  }, [forwardSec]);

  useEffect(() => {
    setSmartRewindInput(String(smartRewindMaxSec));
    setSmartRewindError(null);
    if (!SMART_REWIND_PRESETS.includes(smartRewindMaxSec)) {
      setSmartRewindCustomOpen(true);
    }
  }, [smartRewindMaxSec]);

  const commitCustomSeconds = (kind: 'rewind' | 'forward', raw: string) => {
    const parsed = Number.parseInt(raw.trim(), 10);
    if (!Number.isFinite(parsed) || parsed < 1 || parsed > 300) {
      if (kind === 'rewind') {
        setRewindError('Enter a whole number between 1 and 300 seconds.');
      } else {
        setForwardError('Enter a whole number between 1 and 300 seconds.');
      }
      return;
    }

    if (kind === 'rewind') {
      setRewindError(null);
      setRewindInput(String(parsed));
      if (parsed !== rewindSec) {
        onUpdatePreferences({ rewindSec: parsed });
      }
    } else {
      setForwardError(null);
      setForwardInput(String(parsed));
      if (parsed !== forwardSec) {
        onUpdatePreferences({ forwardSec: parsed });
      }
    }
  };

  const handleRewindSubmit = (e: FormEvent) => {
    e.preventDefault();
    commitCustomSeconds('rewind', rewindInput);
  };

  const handleForwardSubmit = (e: FormEvent) => {
    e.preventDefault();
    commitCustomSeconds('forward', forwardInput);
  };

  const commitSmartRewindSeconds = (raw: string) => {
    const parsed = Number.parseInt(raw.trim(), 10);
    if (!Number.isFinite(parsed) || parsed < 5 || parsed > 120) {
      setSmartRewindError('Enter a whole number between 5 and 120 seconds.');
      return;
    }
    setSmartRewindError(null);
    setSmartRewindInput(String(parsed));
    if (parsed !== smartRewindMaxSec) {
      onUpdatePreferences({ smartRewindMaxSec: parsed });
    }
  };

  const handleSmartRewindSubmit = (e: FormEvent) => {
    e.preventDefault();
    commitSmartRewindSeconds(smartRewindInput);
  };

  const canToggleNativePlayer = canToggleNativeAndroidPlayer();
  const useNativePlayer = useNativeBottomChrome();
  const onAndroid = isNativeAndroid();
  const headsetTonePresetDescription = SINGLE_TONE_PRESET_OPTIONS.find(
    (opt) => opt.value === headsetRewindTonePreset
  )?.description;
  const isHeadsetToneMuted = headsetToneEffectiveLoudness <= 0;

  const showRewindCustom = rewindCustomOpen || !SKIP_PRESETS.includes(rewindSec);
  const showForwardCustom = forwardCustomOpen || !SKIP_PRESETS.includes(forwardSec);
  const showSmartRewindCustom =
    smartRewindCustomOpen || !SMART_REWIND_PRESETS.includes(smartRewindMaxSec);

  return (
    <div className="space-y-4">
      {/* Player Controls */}
      <div className="rounded-xl border border-stone-800 bg-stone-900/60">
        <div className="border-b border-stone-800/80 px-4 py-2.5">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-stone-400">
            Player Controls
          </h3>
        </div>
        <div className="divide-y divide-stone-800/70">
          {canToggleNativePlayer && (
            <div className="flex items-start justify-between gap-4 p-4">
              <div className="min-w-0">
                <p className="text-sm font-medium text-stone-100">Use native Android player</p>
                <p className="mt-0.5 text-xs leading-relaxed text-stone-400">
                  Use the native Android mini-player, bottom bar, and full-screen player. Turn off
                  to use the web player interface instead.
                </p>
              </div>
              <SettingSwitch
                checked={useNativePlayer}
                label="Use native Android player"
                onToggle={() => setUseNativeAndroidPlayer(!useNativePlayer)}
              />
            </div>
          )}

          <div className="flex items-start justify-between gap-4 p-4">
            <div className="min-w-0">
              <p className="text-sm font-medium text-stone-100">Use chapter track</p>
              <p className="mt-0.5 text-xs leading-relaxed text-stone-400">
                Scope the progress bar and elapsed/remaining timers to the current chapter (or
                current track on multi-file books without chapters).
              </p>
            </div>
            <SettingSwitch
              checked={useChapterTrack}
              label="Use chapter track"
              onToggle={() => onUpdatePreferences({ useChapterTrack: !useChapterTrack })}
            />
          </div>

          <div className="flex items-start justify-between gap-4 p-4">
            <div className="min-w-0">
              <p className="text-sm font-medium text-stone-100">Show previous / next buttons</p>
              <p className="mt-0.5 text-xs leading-relaxed text-stone-400">
                Show previous and next chapter/track skip buttons in the player controls. You can
                still switch chapters from the chapter title or chapter list.
              </p>
            </div>
            <SettingSwitch
              checked={showChapterSkipButtons}
              label="Show previous / next buttons"
              onToggle={() =>
                onUpdatePreferences({ showChapterSkipButtons: !showChapterSkipButtons })
              }
            />
          </div>
        </div>
      </div>

      {/* Skip & Rewind */}
      <div className="rounded-xl border border-stone-800 bg-stone-900/60">
        <div className="border-b border-stone-800/80 px-4 py-2.5">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-stone-400">
            Skip &amp; Rewind
          </h3>
        </div>

        <div
          className={
            compact
              ? 'divide-y divide-stone-800/70'
              : 'grid grid-cols-1 divide-y divide-stone-800/70 md:grid-cols-2 md:divide-x md:divide-y-0'
          }
        >
          {/* Rewind length */}
          <div className="space-y-2.5 p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 text-sm font-medium text-stone-100">
                <RotateCcw className="h-4 w-4 text-amber-400" />
                Jump backward
              </span>
              <div className="flex items-center gap-1.5">
                <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 font-mono text-xs font-semibold text-amber-300">
                  {rewindSec}s
                </span>
                <button
                  type="button"
                  onClick={() => setRewindCustomOpen((prev) => !prev)}
                  aria-expanded={showRewindCustom}
                  className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[11px] text-stone-400 transition hover:bg-stone-800 hover:text-stone-200"
                >
                  <span>Custom</span>
                  {showRewindCustom ? (
                    <ChevronUp className="h-3 w-3" />
                  ) : (
                    <ChevronDown className="h-3 w-3" />
                  )}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-6 gap-1.5">
              {SKIP_PRESETS.map((sec) => {
                const active = rewindSec === sec;
                return (
                  <button
                    key={sec}
                    type="button"
                    onClick={() => {
                      onUpdatePreferences({ rewindSec: sec });
                      setRewindCustomOpen(false);
                    }}
                    className={`rounded-lg py-1.5 font-mono text-xs transition ${
                      active
                        ? 'bg-amber-500 font-semibold text-stone-950'
                        : 'bg-stone-950 text-stone-300 hover:bg-stone-800'
                    }`}
                  >
                    {sec}s
                  </button>
                );
              })}
            </div>

            {showRewindCustom && (
              <form onSubmit={handleRewindSubmit} className="flex items-center gap-2 pt-1">
                <label htmlFor={rewindInputId} className="text-xs text-stone-400">
                  Custom (1–300s)
                </label>
                <input
                  id={rewindInputId}
                  name="rewindSec"
                  type="number"
                  min={1}
                  max={300}
                  step={1}
                  value={rewindInput}
                  onChange={(e) => {
                    setRewindInput(e.target.value);
                    setRewindError(null);
                  }}
                  onBlur={() => commitCustomSeconds('rewind', rewindInput)}
                  className="w-20 rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1 text-center font-mono text-xs text-stone-100 outline-none focus:border-amber-500"
                />
                <button
                  type="submit"
                  className="rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1 text-xs font-medium text-stone-200 transition hover:border-amber-500/50 hover:text-amber-300"
                >
                  Apply
                </button>
              </form>
            )}
            {rewindError && <p className="text-xs text-rose-300">{rewindError}</p>}
          </div>

          {/* Fast forward length */}
          <div className="space-y-2.5 p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 text-sm font-medium text-stone-100">
                <RotateCw className="h-4 w-4 text-amber-400" />
                Jump forward
              </span>
              <div className="flex items-center gap-1.5">
                <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 font-mono text-xs font-semibold text-amber-300">
                  {forwardSec}s
                </span>
                <button
                  type="button"
                  onClick={() => setForwardCustomOpen((prev) => !prev)}
                  aria-expanded={showForwardCustom}
                  className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[11px] text-stone-400 transition hover:bg-stone-800 hover:text-stone-200"
                >
                  <span>Custom</span>
                  {showForwardCustom ? (
                    <ChevronUp className="h-3 w-3" />
                  ) : (
                    <ChevronDown className="h-3 w-3" />
                  )}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-6 gap-1.5">
              {SKIP_PRESETS.map((sec) => {
                const active = forwardSec === sec;
                return (
                  <button
                    key={sec}
                    type="button"
                    onClick={() => {
                      onUpdatePreferences({ forwardSec: sec });
                      setForwardCustomOpen(false);
                    }}
                    className={`rounded-lg py-1.5 font-mono text-xs transition ${
                      active
                        ? 'bg-amber-500 font-semibold text-stone-950'
                        : 'bg-stone-950 text-stone-300 hover:bg-stone-800'
                    }`}
                  >
                    {sec}s
                  </button>
                );
              })}
            </div>

            {showForwardCustom && (
              <form onSubmit={handleForwardSubmit} className="flex items-center gap-2 pt-1">
                <label htmlFor={forwardInputId} className="text-xs text-stone-400">
                  Custom (1–300s)
                </label>
                <input
                  id={forwardInputId}
                  name="forwardSec"
                  type="number"
                  min={1}
                  max={300}
                  step={1}
                  value={forwardInput}
                  onChange={(e) => {
                    setForwardInput(e.target.value);
                    setForwardError(null);
                  }}
                  onBlur={() => commitCustomSeconds('forward', forwardInput)}
                  className="w-20 rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1 text-center font-mono text-xs text-stone-100 outline-none focus:border-amber-500"
                />
                <button
                  type="submit"
                  className="rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1 text-xs font-medium text-stone-200 transition hover:border-amber-500/50 hover:text-amber-300"
                >
                  Apply
                </button>
              </form>
            )}
            {forwardError && <p className="text-xs text-rose-300">{forwardError}</p>}
          </div>
        </div>

        {/* Smart rewind on resume */}
        <div className="space-y-3 border-t border-stone-800/70 p-4">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <p className="text-sm font-medium text-stone-100">Smart rewind on resume</p>
              <p className="mt-0.5 text-xs leading-relaxed text-stone-400">
                Automatically rewinds slightly when resuming playback based on how long you were
                away.
              </p>
            </div>
            <SettingSwitch
              checked={smartRewindEnabled}
              label="Smart rewind on resume"
              onToggle={() => onUpdatePreferences({ smartRewindEnabled: !smartRewindEnabled })}
            />
          </div>

          {smartRewindEnabled && (
            <div className="space-y-2.5 border-t border-stone-800/70 pt-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-stone-300">Max rewind</span>
                <div className="flex items-center gap-1.5">
                  <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 font-mono text-xs font-semibold text-amber-300">
                    {smartRewindMaxSec}s
                  </span>
                  <button
                    type="button"
                    onClick={() => setSmartRewindCustomOpen((prev) => !prev)}
                    aria-expanded={showSmartRewindCustom}
                    className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[11px] text-stone-400 transition hover:bg-stone-800 hover:text-stone-200"
                  >
                    <span>Custom</span>
                    {showSmartRewindCustom ? (
                      <ChevronUp className="h-3 w-3" />
                    ) : (
                      <ChevronDown className="h-3 w-3" />
                    )}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-4 gap-1.5">
                {SMART_REWIND_PRESETS.map((sec) => {
                  const active = smartRewindMaxSec === sec;
                  return (
                    <button
                      key={sec}
                      type="button"
                      onClick={() => {
                        onUpdatePreferences({ smartRewindMaxSec: sec });
                        setSmartRewindCustomOpen(false);
                      }}
                      className={`rounded-lg py-1.5 font-mono text-xs transition ${
                        active
                          ? 'bg-amber-500 font-semibold text-stone-950'
                          : 'bg-stone-950 text-stone-300 hover:bg-stone-800'
                      }`}
                    >
                      {sec}s
                    </button>
                  );
                })}
              </div>

              {showSmartRewindCustom && (
                <form onSubmit={handleSmartRewindSubmit} className="flex items-center gap-2 pt-1">
                  <label htmlFor={smartRewindInputId} className="text-xs text-stone-400">
                    Custom (5–120s)
                  </label>
                  <input
                    id={smartRewindInputId}
                    name="smartRewindMaxSec"
                    type="number"
                    min={5}
                    max={120}
                    step={1}
                    value={smartRewindInput}
                    onChange={(e) => {
                      setSmartRewindInput(e.target.value);
                      setSmartRewindError(null);
                    }}
                    onBlur={() => commitSmartRewindSeconds(smartRewindInput)}
                    className="w-20 rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1 text-center font-mono text-xs text-stone-100 outline-none focus:border-amber-500"
                  />
                  <button
                    type="submit"
                    className="rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1 text-xs font-medium text-stone-200 transition hover:border-amber-500/50 hover:text-amber-300"
                  >
                    Apply
                  </button>
                </form>
              )}
              {smartRewindError && <p className="text-xs text-rose-300">{smartRewindError}</p>}
            </div>
          )}
        </div>
      </div>

      {/* Headset Controls */}
      <div className="rounded-xl border border-stone-800 bg-stone-900/60">
        <div className="border-b border-stone-800/80 px-4 py-2.5">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-stone-400">
            Headset Controls
          </h3>
        </div>

        <div className="space-y-3.5 p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm font-medium text-stone-100">Double-tap rewind tone</p>
                <button
                  type="button"
                  disabled={isHeadsetToneMuted}
                  onClick={() =>
                    playTone(
                      'headset_rewind',
                      headsetRewindTonePreset,
                      headsetToneEffectiveLoudness
                    )
                  }
                  title={
                    isHeadsetToneMuted ? 'Increase loudness above 0% to preview' : 'Preview tone'
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-stone-700 bg-stone-950 px-2 py-1 text-[11px] font-medium text-stone-200 transition hover:border-amber-500/50 hover:text-amber-300 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {isHeadsetToneMuted ? (
                    <VolumeX className="h-3.5 w-3.5 text-stone-400" />
                  ) : (
                    <Volume2 className="h-3.5 w-3.5 text-amber-400" />
                  )}
                  Preview
                </button>
              </div>
              <p className="mt-0.5 text-xs leading-relaxed text-stone-400">
                Play a short single confirmation tone when double-tapping your headset&apos;s
                play/pause button to rewind.
                {!onAndroid && ' Applies on the Android app.'}
              </p>
            </div>
            <SettingSwitch
              checked={headsetRewindToneEnabled}
              label="Double-tap rewind tone"
              onToggle={() =>
                onUpdatePreferences({ headsetRewindToneEnabled: !headsetRewindToneEnabled })
              }
            />
          </div>

          <div className="space-y-1.5 border-t border-stone-800/80 pt-3">
            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
              <label htmlFor={headsetTonePresetId} className="text-xs font-medium text-stone-200">
                Sound preset
              </label>
              {headsetTonePresetDescription && (
                <span className="text-[11px] text-stone-400">{headsetTonePresetDescription}</span>
              )}
            </div>
            <select
              id={headsetTonePresetId}
              name="headsetRewindTonePreset"
              value={headsetRewindTonePreset}
              onChange={(e) =>
                onUpdatePreferences({
                  headsetRewindTonePreset: e.target.value as SingleTonePreset,
                })
              }
              className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-xs font-medium text-stone-100 outline-none transition focus:border-amber-500"
            >
              {SINGLE_TONE_PRESET_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-2 border-t border-stone-800/80 pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor={headsetToneLoudnessId} className="text-xs font-medium text-stone-200">
                Rewind tone loudness
              </label>
              <div className="flex items-center gap-1.5">
                <span className="rounded-full bg-amber-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-amber-300">
                  {headsetToneEffectiveLoudness === 0
                    ? 'Muted'
                    : `${headsetToneEffectiveLoudness}%`}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    onUpdatePreferences({
                      headsetRewindToneLoudness:
                        headsetToneEffectiveLoudness === 0 ? lastNonZeroHeadsetLoudness : 0,
                    })
                  }
                  aria-label={
                    headsetToneEffectiveLoudness === 0
                      ? 'Unmute rewind tone loudness'
                      : 'Mute rewind tone loudness'
                  }
                  title={headsetToneEffectiveLoudness === 0 ? 'Unmute tone' : 'Mute tone'}
                  className="rounded-lg border border-stone-700 bg-stone-950 p-1 text-stone-300 transition hover:border-amber-500/50 hover:text-amber-300"
                >
                  {headsetToneEffectiveLoudness === 0 ? (
                    <VolumeX className="h-3.5 w-3.5 text-stone-400" />
                  ) : (
                    <Volume2 className="h-3.5 w-3.5 text-amber-400" />
                  )}
                </button>
              </div>
            </div>

            <input
              id={headsetToneLoudnessId}
              name="headsetRewindToneLoudness"
              type="range"
              min={0}
              max={100}
              step={1}
              value={headsetToneEffectiveLoudness}
              onChange={(e) =>
                onUpdatePreferences({ headsetRewindToneLoudness: Number(e.target.value) })
              }
              className="h-2 w-full cursor-pointer accent-amber-500"
            />
          </div>
        </div>
      </div>

      {/* Default Speed */}
      {onChangeDefaultPlaybackRate !== undefined && defaultPlaybackRate !== undefined && (
        <div className="rounded-xl border border-stone-800 bg-stone-900/60">
          <div className="border-b border-stone-800/80 px-4 py-2.5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-stone-400">
              Default Speed
            </h3>
          </div>
          <div className="space-y-2.5 p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 text-sm font-medium text-stone-100">
                <Gauge className="h-4 w-4 text-amber-400" />
                Default playback speed
              </span>
              <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 font-mono text-xs font-semibold tabular-nums text-amber-300">
                {formatRate(defaultPlaybackRate)}
              </span>
            </div>
            <p className="text-xs text-stone-400">
              Used when starting a book without saved per-book audio settings.
            </p>
            <div className="grid grid-cols-5 gap-1.5">
              {SPEED_PRESETS.map((rate) => {
                const selected = Math.abs(defaultPlaybackRate - rate) < 0.001;
                return (
                  <button
                    key={rate}
                    type="button"
                    onClick={() => onChangeDefaultPlaybackRate(rate)}
                    className={`rounded-lg px-2 py-2 font-mono text-xs transition ${
                      selected
                        ? 'bg-amber-500 font-semibold text-stone-950'
                        : 'bg-stone-950 text-stone-300 hover:bg-stone-800'
                    }`}
                  >
                    {formatRate(rate)}
                  </button>
                );
              })}
            </div>
            <div className="flex items-center justify-center gap-2 pt-0.5">
              <button
                type="button"
                onClick={() =>
                  onChangeDefaultPlaybackRate(Math.max(0.5, defaultPlaybackRate - 0.025))
                }
                className="rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1 font-mono text-xs text-stone-200 transition hover:border-amber-500/50 hover:text-amber-300"
              >
                -0.025x
              </button>
              <button
                type="button"
                onClick={() =>
                  onChangeDefaultPlaybackRate(Math.min(3, defaultPlaybackRate + 0.025))
                }
                className="rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1 font-mono text-xs text-stone-200 transition hover:border-amber-500/50 hover:text-amber-300"
              >
                +0.025x
              </button>
            </div>
          </div>
        </div>
      )}

      <p className="pt-1 text-[11px] leading-relaxed text-stone-500">
        Skip lengths also apply to Left/Right arrow keys and OS media controls.
      </p>
    </div>
  );
}

export function ConnectedPlaybackSettingsSection({ compact = false }: { compact?: boolean }) {
  const player = usePlayerState();

  return (
    <PlaybackSettingsSection
      useChapterTrack={player.useChapterTrack}
      showChapterSkipButtons={player.showChapterSkipButtons}
      rewindSec={player.rewindSec}
      forwardSec={player.forwardSec}
      smartRewindEnabled={player.smartRewindEnabled}
      smartRewindMaxSec={player.smartRewindMaxSec}
      headsetRewindToneEnabled={player.headsetRewindToneEnabled}
      headsetRewindTonePreset={player.headsetRewindTonePreset}
      headsetRewindToneLoudness={player.headsetRewindToneLoudness}
      onUpdatePreferences={player.updatePreferences}
      defaultPlaybackRate={player.defaultPlaybackRate}
      onChangeDefaultPlaybackRate={player.setDefaultPlaybackRate}
      compact={compact}
    />
  );
}
