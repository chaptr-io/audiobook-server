import { Gauge, RotateCcw, RotateCw } from 'lucide-react';
import { type PlayerPreferencesPatch, usePlayerShallow } from '../../context/PlayerContext';
import { formatSkipDurationShort } from '../../context/player/preferences';
import { formatRate } from '../../lib/format';
import {
  canToggleNativeAndroidPlayer,
  isNativeAndroid,
  setUseNativeAndroidPlayer,
  useNativeBottomChrome,
} from '../../lib/native-bridge';
import { type AnyTonePreset, DEFAULT_TONE_DUCK_PERCENT, type ToneEvent } from '../../lib/tones';
import type { SingleTonePreset } from '../../types/api';
import { DurationPresetPicker } from '../settings/playback/DurationPresetPicker';
import { HeadsetToneSettingsPanel } from '../settings/playback/HeadsetToneSettingsPanel';
import { SmartRewindSettingsPanel } from '../settings/playback/SmartRewindSettingsPanel';
import { SettingsPanel } from '../settings/SettingsPanel';
import { SettingSwitch } from '../ui/SettingSwitch';

const SKIP_PRESETS = [5, 10, 15, 30, 45, 60] as const;
const LONG_SKIP_PRESETS = [60, 120, 300, 600, 900, 1800] as const;
const SPEED_PRESETS = [1, 1.25, 1.5, 1.75, 2] as const;

export interface PlaybackSettingsSectionProps {
  useChapterTrack: boolean;
  showChapterSkipButtons: boolean;
  rewindSec: number;
  forwardSec: number;
  longRewindSec?: number;
  longForwardSec?: number;
  smartRewindEnabled: boolean;
  smartRewindMaxSec: number;
  autoPlayNextInSeries?: boolean;
  autoPlayNextIncludeDecimals?: boolean;
  headsetRewindToneEnabled: boolean;
  headsetRewindTonePreset: SingleTonePreset;
  headsetRewindToneLoudness: number | null;
  headsetRewindToneDuckPercent?: number;
  onUpdatePreferences: (patch: PlayerPreferencesPatch) => void;
  onPreviewTone?: (
    event: ToneEvent,
    preset: AnyTonePreset,
    loudnessPercent: number,
    duckPercent: number
  ) => void;
  defaultPlaybackRate?: number;
  onChangeDefaultPlaybackRate?: (rate: number) => void;
  compact?: boolean;
}

export function PlaybackSettingsSection({
  useChapterTrack,
  showChapterSkipButtons,
  rewindSec,
  forwardSec,
  longRewindSec = 300,
  longForwardSec = 300,
  smartRewindEnabled,
  smartRewindMaxSec,
  autoPlayNextInSeries = true,
  autoPlayNextIncludeDecimals = true,
  headsetRewindToneEnabled,
  headsetRewindTonePreset,
  headsetRewindToneLoudness,
  headsetRewindToneDuckPercent = DEFAULT_TONE_DUCK_PERCENT,
  onUpdatePreferences,
  onPreviewTone,
  defaultPlaybackRate,
  onChangeDefaultPlaybackRate,
  compact = false,
}: PlaybackSettingsSectionProps) {
  const canToggleNativePlayer = canToggleNativeAndroidPlayer();
  const useNativePlayer = useNativeBottomChrome();
  const onAndroid = isNativeAndroid();

  const skipGridClass = compact
    ? 'divide-y divide-stone-800/70'
    : 'grid grid-cols-1 divide-y divide-stone-800/70 md:grid-cols-2 md:divide-x md:divide-y-0';

  return (
    <div className="space-y-4">
      {/* Player Controls */}
      <SettingsPanel title="Player Controls">
        {canToggleNativePlayer && (
          <div className="flex items-start justify-between gap-4 p-4">
            <div className="min-w-0">
              <p className="text-sm font-medium text-stone-100">Use native Android player</p>
              <p className="mt-0.5 text-xs leading-relaxed text-stone-400">
                Use the native Android mini-player, bottom bar, and full-screen player. Turn off to
                use the web player interface instead.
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
              Scope the progress bar and elapsed/remaining timers to the current chapter (or current
              track on multi-file books without chapters).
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
      </SettingsPanel>

      {/* Skip & Rewind */}
      <SettingsPanel
        title="Skip & Rewind"
        summary={`${rewindSec}s / ${forwardSec}s · ${formatSkipDurationShort(longRewindSec)} / ${formatSkipDurationShort(longForwardSec)}`}
      >
        <div className={skipGridClass}>
          <DurationPresetPicker
            label={
              <span className="inline-flex items-center gap-2 text-sm font-medium text-stone-100">
                <RotateCcw className="h-4 w-4 text-amber-400" />
                Jump backward
              </span>
            }
            name="rewindSec"
            value={rewindSec}
            presets={SKIP_PRESETS}
            min={1}
            max={300}
            onChange={(nextSec) => onUpdatePreferences({ rewindSec: nextSec })}
          />
          <DurationPresetPicker
            label={
              <span className="inline-flex items-center gap-2 text-sm font-medium text-stone-100">
                <RotateCw className="h-4 w-4 text-amber-400" />
                Jump forward
              </span>
            }
            name="forwardSec"
            value={forwardSec}
            presets={SKIP_PRESETS}
            min={1}
            max={300}
            onChange={(nextSec) => onUpdatePreferences({ forwardSec: nextSec })}
          />
        </div>

        <div className={skipGridClass}>
          <DurationPresetPicker
            label={
              <span className="inline-flex items-center gap-2 text-sm font-medium text-stone-100">
                <RotateCcw className="h-4 w-4 text-amber-400" />
                Long-press jump backward
              </span>
            }
            name="longRewindSec"
            value={longRewindSec}
            presets={LONG_SKIP_PRESETS}
            min={1}
            max={3600}
            formatValue={formatSkipDurationShort}
            onChange={(nextSec) => onUpdatePreferences({ longRewindSec: nextSec })}
          />
          <DurationPresetPicker
            label={
              <span className="inline-flex items-center gap-2 text-sm font-medium text-stone-100">
                <RotateCw className="h-4 w-4 text-amber-400" />
                Long-press jump forward
              </span>
            }
            name="longForwardSec"
            value={longForwardSec}
            presets={LONG_SKIP_PRESETS}
            min={1}
            max={3600}
            formatValue={formatSkipDurationShort}
            onChange={(nextSec) => onUpdatePreferences({ longForwardSec: nextSec })}
          />
        </div>

        <p className="border-t border-stone-800/70 px-4 py-2.5 text-[11px] leading-relaxed text-stone-500">
          Skip lengths also apply to Left/Right arrow keys and OS media controls.
        </p>
      </SettingsPanel>

      {/* Smart Rewind */}
      <SmartRewindSettingsPanel
        smartRewindEnabled={smartRewindEnabled}
        smartRewindMaxSec={smartRewindMaxSec}
        onUpdatePreferences={onUpdatePreferences}
      />

      {/* Series Auto-Play */}
      <SettingsPanel
        title="Series Auto-Play"
        summary={
          autoPlayNextInSeries
            ? autoPlayNextIncludeDecimals
              ? 'On · Incl. decimals'
              : 'On · Integers only'
            : 'Off'
        }
      >
        <div className="space-y-3 p-4">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <p className="text-sm font-medium text-stone-100">Auto-play next book in series</p>
              <p className="mt-0.5 text-xs leading-relaxed text-stone-400">
                When a book finishes, automatically load and play the next consecutive book in the
                same series. Never skips a missing number.
              </p>
            </div>
            <SettingSwitch
              checked={autoPlayNextInSeries}
              label="Auto-play next book in series"
              onToggle={() => onUpdatePreferences({ autoPlayNextInSeries: !autoPlayNextInSeries })}
            />
          </div>

          {autoPlayNextInSeries && (
            <div className="flex items-start justify-between gap-4 border-t border-stone-800/70 pt-3">
              <div className="min-w-0">
                <p className="text-sm font-medium text-stone-100">
                  Include decimal / novella entries
                </p>
                <p className="mt-0.5 text-xs leading-relaxed text-stone-400">
                  Play intermediate decimal entries (e.g. 1 → 1.5 → 2). Turn off for strict whole
                  numbers only (1 → 2).
                </p>
              </div>
              <SettingSwitch
                checked={autoPlayNextIncludeDecimals}
                label="Include decimal / novella entries"
                onToggle={() =>
                  onUpdatePreferences({
                    autoPlayNextIncludeDecimals: !autoPlayNextIncludeDecimals,
                  })
                }
              />
            </div>
          )}
        </div>
      </SettingsPanel>

      {/* Headset Controls */}
      <HeadsetToneSettingsPanel
        onAndroid={onAndroid}
        headsetRewindToneEnabled={headsetRewindToneEnabled}
        headsetRewindTonePreset={headsetRewindTonePreset}
        headsetRewindToneLoudness={headsetRewindToneLoudness}
        headsetRewindToneDuckPercent={headsetRewindToneDuckPercent}
        onUpdatePreferences={onUpdatePreferences}
        onPreviewTone={onPreviewTone}
      />

      {/* Default Speed */}
      {onChangeDefaultPlaybackRate !== undefined && defaultPlaybackRate !== undefined && (
        <SettingsPanel title="Default Speed" summary={formatRate(defaultPlaybackRate)}>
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
        </SettingsPanel>
      )}
    </div>
  );
}

export function ConnectedPlaybackSettingsSection({ compact = false }: { compact?: boolean }) {
  const player = usePlayerShallow((s) => ({
    useChapterTrack: s.useChapterTrack,
    showChapterSkipButtons: s.showChapterSkipButtons,
    rewindSec: s.rewindSec,
    forwardSec: s.forwardSec,
    longRewindSec: s.longRewindSec,
    longForwardSec: s.longForwardSec,
    smartRewindEnabled: s.smartRewindEnabled,
    smartRewindMaxSec: s.smartRewindMaxSec,
    autoPlayNextInSeries: s.autoPlayNextInSeries,
    autoPlayNextIncludeDecimals: s.autoPlayNextIncludeDecimals,
    headsetRewindToneEnabled: s.headsetRewindToneEnabled,
    headsetRewindTonePreset: s.headsetRewindTonePreset,
    headsetRewindToneLoudness: s.headsetRewindToneLoudness,
    headsetRewindToneDuckPercent: s.headsetRewindToneDuckPercent,
    updatePreferences: s.updatePreferences,
    previewTone: s.previewTone,
    defaultPlaybackRate: s.defaultPlaybackRate,
    setDefaultPlaybackRate: s.setDefaultPlaybackRate,
  }));

  return (
    <PlaybackSettingsSection
      useChapterTrack={player.useChapterTrack}
      showChapterSkipButtons={player.showChapterSkipButtons}
      rewindSec={player.rewindSec}
      forwardSec={player.forwardSec}
      longRewindSec={player.longRewindSec}
      longForwardSec={player.longForwardSec}
      smartRewindEnabled={player.smartRewindEnabled}
      smartRewindMaxSec={player.smartRewindMaxSec}
      autoPlayNextInSeries={player.autoPlayNextInSeries}
      autoPlayNextIncludeDecimals={player.autoPlayNextIncludeDecimals}
      headsetRewindToneEnabled={player.headsetRewindToneEnabled}
      headsetRewindTonePreset={player.headsetRewindTonePreset}
      headsetRewindToneLoudness={player.headsetRewindToneLoudness}
      headsetRewindToneDuckPercent={player.headsetRewindToneDuckPercent}
      onUpdatePreferences={player.updatePreferences}
      onPreviewTone={player.previewTone}
      defaultPlaybackRate={player.defaultPlaybackRate}
      onChangeDefaultPlaybackRate={player.setDefaultPlaybackRate}
      compact={compact}
    />
  );
}
