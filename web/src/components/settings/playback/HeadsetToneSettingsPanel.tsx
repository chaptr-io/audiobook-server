import { Volume2, VolumeX } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import type { PlayerPreferencesPatch } from '../../../context/PlayerContext';
import {
  type AnyTonePreset,
  DEFAULT_TONE_LOUDNESS,
  playTone,
  resolveToneLoudness,
  SINGLE_TONE_PRESET_OPTIONS,
  type ToneEvent,
} from '../../../lib/tones';
import type { SingleTonePreset } from '../../../types/api';
import { Select } from '../../ui/Select';
import { SettingSwitch } from '../../ui/SettingSwitch';
import { LockableSlider } from '../LockableSlider';
import { SettingsPanel } from '../SettingsPanel';

interface HeadsetToneSettingsPanelProps {
  onAndroid: boolean;
  headsetRewindToneEnabled: boolean;
  headsetRewindTonePreset: SingleTonePreset;
  headsetRewindToneLoudness: number | null;
  headsetRewindToneDuckPercent: number;
  onUpdatePreferences: (patch: PlayerPreferencesPatch) => void;
  onPreviewTone?: (
    event: ToneEvent,
    preset: AnyTonePreset,
    loudnessPercent: number,
    duckPercent: number
  ) => void;
}

export function HeadsetToneSettingsPanel({
  onAndroid,
  headsetRewindToneEnabled,
  headsetRewindTonePreset,
  headsetRewindToneLoudness,
  headsetRewindToneDuckPercent,
  onUpdatePreferences,
  onPreviewTone,
}: HeadsetToneSettingsPanelProps) {
  const headsetTonePresetId = useId();
  const headsetToneLoudnessId = useId();
  const headsetToneDuckId = useId();

  const headsetToneEffectiveLoudness = resolveToneLoudness(headsetRewindToneLoudness);
  const [lastNonZeroHeadsetLoudness, setLastNonZeroHeadsetLoudness] = useState(() =>
    headsetToneEffectiveLoudness > 0 ? headsetToneEffectiveLoudness : DEFAULT_TONE_LOUDNESS
  );

  useEffect(() => {
    if (headsetToneEffectiveLoudness > 0) {
      setLastNonZeroHeadsetLoudness(headsetToneEffectiveLoudness);
    }
  }, [headsetToneEffectiveLoudness]);

  const headsetTonePresetDescription = SINGLE_TONE_PRESET_OPTIONS.find(
    (opt) => opt.value === headsetRewindTonePreset
  )?.description;
  const isHeadsetToneMuted = headsetToneEffectiveLoudness <= 0;

  return (
    <SettingsPanel title="Headset Controls" summary={headsetRewindToneEnabled ? 'On' : 'Off'}>
      <div className="flex items-start justify-between gap-4 p-4">
        <div className="min-w-0">
          <p className="text-sm font-medium text-stone-100">Double-tap rewind tone</p>
          <p className="mt-0.5 text-xs leading-relaxed text-stone-400">
            Play a short single confirmation tone when double-tapping your headset&apos;s play/pause
            button to rewind.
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

      {headsetRewindToneEnabled && (
        <div className="space-y-3.5 p-4">
          <div className="space-y-1.5">
            <label
              htmlFor={headsetTonePresetId}
              className="block text-xs font-medium text-stone-200"
            >
              Sound preset
            </label>
            <div className="flex items-center gap-2">
              <Select
                id={headsetTonePresetId}
                value={headsetRewindTonePreset}
                onChange={(v) =>
                  onUpdatePreferences({
                    headsetRewindTonePreset: v as SingleTonePreset,
                  })
                }
                options={SINGLE_TONE_PRESET_OPTIONS}
                className="min-w-0 flex-1"
                triggerClassName="px-3 py-2 font-medium"
              />
              <button
                type="button"
                disabled={isHeadsetToneMuted}
                onClick={() => {
                  if (onPreviewTone) {
                    onPreviewTone(
                      'headset_rewind',
                      headsetRewindTonePreset,
                      headsetToneEffectiveLoudness,
                      headsetRewindToneDuckPercent
                    );
                  } else {
                    playTone(
                      'headset_rewind',
                      headsetRewindTonePreset,
                      headsetToneEffectiveLoudness,
                      headsetRewindToneDuckPercent
                    );
                  }
                }}
                title={isHeadsetToneMuted ? 'Increase volume above 0% to preview' : 'Preview tone'}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-xs font-medium text-stone-200 transition hover:border-amber-500/50 hover:text-amber-300 disabled:cursor-not-allowed disabled:opacity-45"
              >
                {isHeadsetToneMuted ? (
                  <VolumeX className="h-3.5 w-3.5 text-stone-400" />
                ) : (
                  <Volume2 className="h-3.5 w-3.5 text-amber-400" />
                )}
                Preview
              </button>
            </div>
            {headsetTonePresetDescription && (
              <p className="text-[11px] text-stone-400">{headsetTonePresetDescription}</p>
            )}
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor={headsetToneLoudnessId} className="text-xs font-medium text-stone-200">
                Tone volume
              </label>
              <div className="flex items-center gap-1.5">
                <span className="rounded-full bg-amber-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-amber-300">
                  {isHeadsetToneMuted ? 'Muted' : `${headsetToneEffectiveLoudness}%`}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    onUpdatePreferences({
                      headsetRewindToneLoudness: isHeadsetToneMuted
                        ? lastNonZeroHeadsetLoudness
                        : 0,
                    })
                  }
                  aria-label={
                    isHeadsetToneMuted ? 'Unmute rewind tone loudness' : 'Mute rewind tone loudness'
                  }
                  title={isHeadsetToneMuted ? 'Unmute tone' : 'Mute tone'}
                  className="rounded-lg border border-stone-700 bg-stone-950 p-1 text-stone-300 transition hover:border-amber-500/50 hover:text-amber-300"
                >
                  {isHeadsetToneMuted ? (
                    <VolumeX className="h-3.5 w-3.5 text-stone-400" />
                  ) : (
                    <Volume2 className="h-3.5 w-3.5 text-amber-400" />
                  )}
                </button>
              </div>
            </div>

            <LockableSlider
              id={headsetToneLoudnessId}
              name="headsetRewindToneLoudness"
              lockLabel="rewind tone volume"
              min={0}
              max={100}
              step={1}
              value={headsetToneEffectiveLoudness}
              onChange={(e) =>
                onUpdatePreferences({ headsetRewindToneLoudness: Number(e.target.value) })
              }
            />
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor={headsetToneDuckId} className="text-xs font-medium text-stone-200">
                Playback ducking
              </label>
              <span className="rounded-full bg-amber-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-amber-300">
                {headsetRewindToneDuckPercent <= 0
                  ? 'Off'
                  : headsetRewindToneDuckPercent >= 100
                    ? 'Mute'
                    : `-${headsetRewindToneDuckPercent}%`}
              </span>
            </div>

            <LockableSlider
              id={headsetToneDuckId}
              name="headsetRewindToneDuckPercent"
              lockLabel="rewind tone playback ducking"
              min={0}
              max={100}
              step={1}
              value={headsetRewindToneDuckPercent}
              onChange={(e) =>
                onUpdatePreferences({ headsetRewindToneDuckPercent: Number(e.target.value) })
              }
            />
            <p className="text-[11px] text-stone-400">
              Temporarily lowers audiobook volume while the tone plays (0% = off, 100% = mute).
            </p>
          </div>
        </div>
      )}
    </SettingsPanel>
  );
}
