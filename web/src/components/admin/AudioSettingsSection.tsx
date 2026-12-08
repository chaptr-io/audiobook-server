import { Volume2 } from 'lucide-react';
import { useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { usePlayerState } from '../../context/PlayerContext';
import { api } from '../../lib/api';
import type { EqBands, EqPresetId } from '../../lib/audio-eq';
import { formatVolumeBoostLabel, VOLUME_BOOST_PRESETS } from '../../lib/volume-boost';
import type { BatchJob } from '../../types/api';
import { AudioEqControl } from '../player/AudioEqControl';

export interface AudioSettingsSectionProps {
  defaultVolumeBoostDb: number;
  onChangeDefaultVolumeBoostDb: (db: number) => void;
  autoNormalizeEnabled: boolean;
  onChangeAutoNormalizeEnabled: (enabled: boolean) => void;
  drcEnabled: boolean;
  onChangeDrcEnabled: (enabled: boolean) => void;
  isAdmin?: boolean;
  defaultEqPreset: EqPresetId;
  defaultEqBands: EqBands;
  onSelectDefaultEqPreset: (preset: EqPresetId) => void;
  onChangeDefaultEqBand: (index: number, db: number) => void;
  onResetDefaultEq: () => void;
  onBatchJobStarted?: (job: BatchJob) => void;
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

export function AudioSettingsSection({
  defaultVolumeBoostDb,
  onChangeDefaultVolumeBoostDb,
  autoNormalizeEnabled,
  onChangeAutoNormalizeEnabled,
  drcEnabled,
  onChangeDrcEnabled,
  isAdmin = false,
  defaultEqPreset,
  defaultEqBands,
  onSelectDefaultEqPreset,
  onChangeDefaultEqBand,
  onResetDefaultEq,
  onBatchJobStarted,
  compact = false,
}: AudioSettingsSectionProps) {
  const [analyzingLoudness, setAnalyzingLoudness] = useState(false);
  const [loudnessJobMessage, setLoudnessJobMessage] = useState<string | null>(null);

  return (
    <div className="space-y-4">
      {/* Loudness & Dynamics */}
      <div className="rounded-xl border border-stone-800 bg-stone-900/60">
        <div className="border-b border-stone-800/80 px-4 py-2.5">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-stone-400">
            Loudness &amp; Dynamics
          </h3>
        </div>
        <div className="divide-y divide-stone-800/70">
          <div className="flex items-start justify-between gap-4 p-4">
            <div className="min-w-0">
              <p className="text-sm font-medium text-stone-100">Automatic loudness normalization</p>
              <p className="mt-0.5 text-xs leading-relaxed text-stone-400">
                Levels analyzed audiobooks to -16 LUFS so quiet and loud books play at a consistent
                volume.
              </p>
            </div>
            <SettingSwitch
              checked={autoNormalizeEnabled}
              label="Automatic loudness normalization"
              onToggle={() => onChangeAutoNormalizeEnabled(!autoNormalizeEnabled)}
            />
          </div>

          <div className="flex items-start justify-between gap-4 p-4">
            <div className="min-w-0">
              <p className="text-sm font-medium text-stone-100">Dynamic range compression</p>
              <p className="mt-0.5 text-xs leading-relaxed text-stone-400">
                Evens out quiet whispers and loud dialogue or sound effects within a book in real
                time.
              </p>
            </div>
            <SettingSwitch
              checked={drcEnabled}
              label="Dynamic range compression"
              onToggle={() => onChangeDrcEnabled(!drcEnabled)}
            />
          </div>

          {isAdmin && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
              <span className="text-xs text-stone-400">
                Scan unanalyzed books across all libraries for loudness data.
              </span>
              <div className="flex flex-wrap items-center gap-2">
                {loudnessJobMessage && (
                  <span className="text-xs text-stone-400">{loudnessJobMessage}</span>
                )}
                <button
                  type="button"
                  disabled={analyzingLoudness}
                  onClick={async () => {
                    setAnalyzingLoudness(true);
                    setLoudnessJobMessage(null);
                    try {
                      const job = await api.batchAnalyzeLoudness();
                      onBatchJobStarted?.(job);
                      if (!onBatchJobStarted) {
                        setLoudnessJobMessage('Loudness analysis started in background.');
                      }
                    } catch (err) {
                      setLoudnessJobMessage(
                        err instanceof Error ? err.message : 'Failed to start loudness analysis'
                      );
                    } finally {
                      setAnalyzingLoudness(false);
                    }
                  }}
                  className="rounded-lg border border-stone-700 bg-stone-950 px-3 py-1.5 text-xs font-medium text-stone-200 transition hover:border-amber-500/50 hover:text-amber-200 disabled:opacity-50"
                >
                  {analyzingLoudness ? 'Starting…' : "Analyze All Libraries' Loudness"}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Default Volume Boost & Vocal EQ */}
      <div className="rounded-xl border border-stone-800 bg-stone-900/60">
        <div className="border-b border-stone-800/80 px-4 py-2.5">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-stone-400">
            Volume Boost &amp; Vocal EQ
          </h3>
        </div>
        <div className="divide-y divide-stone-800/70">
          <div className="space-y-2.5 p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Volume2 className="h-4 w-4 text-amber-400" />
                <p className="text-sm font-medium text-stone-100">Default volume boost</p>
              </div>
              <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 font-mono text-xs font-semibold tabular-nums text-amber-300">
                {formatVolumeBoostLabel(defaultVolumeBoostDb)}
              </span>
            </div>
            <div className="grid grid-cols-5 gap-1.5">
              {VOLUME_BOOST_PRESETS.map((preset) => {
                const selected = defaultVolumeBoostDb === preset.db;
                return (
                  <button
                    key={preset.db}
                    type="button"
                    onClick={() => onChangeDefaultVolumeBoostDb(preset.db)}
                    className={`rounded-lg px-2 py-2 font-mono text-xs transition ${
                      selected
                        ? 'bg-amber-500 font-semibold text-stone-950'
                        : 'bg-stone-950 text-stone-300 hover:bg-stone-800'
                    }`}
                  >
                    {preset.db === 0 ? 'Off' : `+${preset.db} dB`}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="p-4">
            <AudioEqControl
              title="Default Vocal EQ"
              eqPreset={defaultEqPreset}
              eqBands={defaultEqBands}
              onSelectPreset={onSelectDefaultEqPreset}
              onChangeBand={onChangeDefaultEqBand}
              onReset={onResetDefaultEq}
              compact={compact}
              collapsibleBands
            />
          </div>
        </div>
      </div>

      <p className="pt-1 text-[11px] leading-relaxed text-stone-500">
        Default audio settings apply when starting a book without saved per-book audio overrides.
      </p>
    </div>
  );
}

export function ConnectedAudioSettingsSection({
  compact = false,
  onBatchJobStarted,
}: {
  compact?: boolean;
  onBatchJobStarted?: (job: BatchJob) => void;
}) {
  const { user } = useAuth();
  const player = usePlayerState();

  return (
    <AudioSettingsSection
      defaultVolumeBoostDb={player.defaultVolumeBoostDb}
      onChangeDefaultVolumeBoostDb={player.setDefaultVolumeBoostDb}
      autoNormalizeEnabled={player.defaultAutoNormalizeEnabled}
      onChangeAutoNormalizeEnabled={player.setDefaultAutoNormalizeEnabled}
      drcEnabled={player.defaultDrcEnabled}
      onChangeDrcEnabled={player.setDefaultDrcEnabled}
      isAdmin={user?.role === 'admin'}
      defaultEqPreset={player.defaultEqPreset}
      defaultEqBands={player.defaultEqBands}
      onSelectDefaultEqPreset={player.setDefaultEqPreset}
      onChangeDefaultEqBand={player.setDefaultEqBand}
      onResetDefaultEq={player.resetDefaultEq}
      onBatchJobStarted={onBatchJobStarted}
      compact={compact}
    />
  );
}
