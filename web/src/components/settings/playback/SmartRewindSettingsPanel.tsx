import { Info } from 'lucide-react';
import { useId, useState } from 'react';
import type { PlayerPreferencesPatch } from '../../../context/PlayerContext';
import { computeSmartRewind } from '../../../lib/smart-rewind';
import { SettingSwitch } from '../../ui/SettingSwitch';
import { SettingsPanel } from '../SettingsPanel';
import { DurationPresetPicker } from './DurationPresetPicker';

const SMART_REWIND_PRESETS = [15, 30, 45, 60] as const;

interface SmartRewindSettingsPanelProps {
  smartRewindEnabled: boolean;
  smartRewindMaxSec: number;
  onUpdatePreferences: (patch: PlayerPreferencesPatch) => void;
}

export function SmartRewindSettingsPanel({
  smartRewindEnabled,
  smartRewindMaxSec,
  onUpdatePreferences,
}: SmartRewindSettingsPanelProps) {
  const smartRewindInfoId = useId();
  const [showSmartRewindInfo, setShowSmartRewindInfo] = useState(false);

  const smartRewindTiers = [
    { label: 'Under 10s', rule: '0%', sec: 0 },
    {
      label: '10s – 1 min',
      rule: '15% (min 2s)',
      sec: computeSmartRewind({
        elapsedMs: 15_000,
        maxRewindSec: smartRewindMaxSec,
        currentPositionSec: 1000,
      }).rewindSec,
    },
    {
      label: '1 – 10 min',
      rule: '35%',
      sec: computeSmartRewind({
        elapsedMs: 120_000,
        maxRewindSec: smartRewindMaxSec,
        currentPositionSec: 1000,
      }).rewindSec,
    },
    {
      label: '10 – 60 min',
      rule: '65%',
      sec: computeSmartRewind({
        elapsedMs: 1_200_000,
        maxRewindSec: smartRewindMaxSec,
        currentPositionSec: 1000,
      }).rewindSec,
    },
    {
      label: '60+ min',
      rule: '100%',
      sec: computeSmartRewind({
        elapsedMs: 3_600_000,
        maxRewindSec: smartRewindMaxSec,
        currentPositionSec: 1000,
      }).rewindSec,
    },
  ];

  return (
    <SettingsPanel
      title="Smart Rewind"
      summary={smartRewindEnabled ? `On · ${smartRewindMaxSec}s` : 'Off'}
    >
      <div className="space-y-3 p-4">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <p className="text-sm font-medium text-stone-100">Smart rewind on resume</p>
              <button
                type="button"
                onClick={() => setShowSmartRewindInfo((v) => !v)}
                aria-label="How smart rewind works"
                aria-expanded={showSmartRewindInfo}
                aria-controls={smartRewindInfoId}
                title="How smart rewind works"
                className={`inline-flex items-center justify-center rounded p-0.5 transition ${
                  showSmartRewindInfo
                    ? 'bg-amber-500/15 text-amber-300'
                    : 'text-stone-400 hover:bg-stone-800 hover:text-amber-300'
                }`}
              >
                <Info className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
            <p className="mt-0.5 text-xs leading-relaxed text-stone-400">
              Automatically rewinds slightly when resuming playback based on how long you were away.
            </p>
          </div>
          <SettingSwitch
            checked={smartRewindEnabled}
            label="Smart rewind on resume"
            onToggle={() => onUpdatePreferences({ smartRewindEnabled: !smartRewindEnabled })}
          />
        </div>

        {showSmartRewindInfo && (
          <div
            id={smartRewindInfoId}
            className="flex items-start gap-2 rounded-lg border border-stone-800 bg-stone-950/80 px-3 py-2.5 text-xs leading-relaxed text-stone-300"
          >
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" aria-hidden="true" />
            <div className="min-w-0 flex-1 space-y-2">
              <p>
                When you resume after a pause, playback rewinds by a fraction of your{' '}
                <span className="font-medium text-stone-100">
                  Max rewind ({smartRewindMaxSec}s)
                </span>{' '}
                based on how long you were away:
              </p>
              <ul className="space-y-1 font-mono text-[11px] text-stone-300">
                {smartRewindTiers.map((tier) => (
                  <li key={tier.label} className="flex items-center justify-between gap-2">
                    <span className="text-stone-400">{tier.label}</span>
                    <span>
                      <span className="font-semibold text-amber-300">{tier.sec}s</span>{' '}
                      <span className="text-stone-500">({tier.rule})</span>
                    </span>
                  </li>
                ))}
              </ul>
              <p className="text-stone-400">
                Never rewinds past <span className="font-mono text-stone-200">0:00</span>, and stops
                at the start of the current chapter unless you paused within 3 seconds of the
                chapter boundary.
              </p>
            </div>
          </div>
        )}

        {smartRewindEnabled && (
          <DurationPresetPicker
            label={<span className="text-xs font-medium text-stone-300">Max rewind</span>}
            name="smartRewindMaxSec"
            value={smartRewindMaxSec}
            presets={SMART_REWIND_PRESETS}
            min={5}
            max={120}
            gridColsClass="grid-cols-4"
            containerClassName="space-y-2.5 border-t border-stone-800/70 pt-3"
            onChange={(nextSec) => onUpdatePreferences({ smartRewindMaxSec: nextSec })}
          />
        )}
      </div>
    </SettingsPanel>
  );
}
