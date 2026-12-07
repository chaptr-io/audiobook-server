import { Volume2 } from 'lucide-react';
import type { EqBands, EqPresetId } from '../../../lib/audio-eq';
import {
  formatSignedDb,
  formatVolumeBoostLabel,
  VOLUME_BOOST_PRESETS,
} from '../../../lib/volume-boost';
import { AudioEqControl } from '../AudioEqControl';

export interface AudioBoostEqPanelProps {
  variant: 'desktop' | 'mobile';
  hasLoudnessAnalysis: boolean;
  autoNormalizeEnabled: boolean;
  autoNormalizeGainDb: number;
  drcEnabled: boolean;
  hasBookAutoNormalizeOverride: boolean;
  hasBookDrcOverride: boolean;
  volumeBoostDb: number;
  defaultVolumeBoostDb: number;
  hasBookBoostOverride: boolean;
  eqPreset: EqPresetId;
  eqBands: EqBands;
  hasBookEqOverride: boolean;
  onSetAutoNormalizeEnabled: (enabled: boolean) => void;
  onSetDrcEnabled: (enabled: boolean) => void;
  onResetBookAutoNormalizeToDefault: () => void;
  onResetBookDrcToDefault: () => void;
  onSetVolumeBoostDb: (db: number) => void;
  onApplyCurrentBoostAsDefault: () => void;
  onResetBookBoostToDefault: () => void;
  onSelectEqPreset: (preset: EqPresetId) => void;
  onChangeEqBand: (index: number, db: number) => void;
  onResetEq: () => void;
  onApplyCurrentEqAsDefault: () => void;
  onResetBookEqToDefault: () => void;
}

export function AudioBoostEqPanel({
  variant,
  hasLoudnessAnalysis,
  autoNormalizeEnabled,
  autoNormalizeGainDb,
  drcEnabled,
  hasBookAutoNormalizeOverride,
  hasBookDrcOverride,
  volumeBoostDb,
  defaultVolumeBoostDb,
  hasBookBoostOverride,
  eqPreset,
  eqBands,
  hasBookEqOverride,
  onSetAutoNormalizeEnabled,
  onSetDrcEnabled,
  onResetBookAutoNormalizeToDefault,
  onResetBookDrcToDefault,
  onSetVolumeBoostDb,
  onApplyCurrentBoostAsDefault,
  onResetBookBoostToDefault,
  onSelectEqPreset,
  onChangeEqBand,
  onResetEq,
  onApplyCurrentEqAsDefault,
  onResetBookEqToDefault,
}: AudioBoostEqPanelProps) {
  const isMobile = variant === 'mobile';
  const dividerBorderClass = isMobile ? 'border-stone-800/80' : 'border-stone-800';

  return (
    <>
      <div className="space-y-2 border-b border-stone-800 pb-2.5">
        <label className="flex cursor-pointer items-center justify-between gap-2 text-xs">
          <div>
            <div className="font-medium text-stone-200">Auto-normalize</div>
            <div className="text-[11px] text-stone-400">
              {hasLoudnessAnalysis
                ? `Levels book to -16 LUFS (${formatSignedDb(autoNormalizeGainDb)})`
                : 'Not yet analyzed for this book'}
            </div>
          </div>
          <input
            type="checkbox"
            name={isMobile ? 'mobile-auto-normalize' : 'playerbar-auto-normalize'}
            checked={autoNormalizeEnabled}
            onChange={(e) => onSetAutoNormalizeEnabled(e.target.checked)}
            className="h-4 w-4 accent-amber-500"
          />
        </label>
        <label className="flex cursor-pointer items-center justify-between gap-2 text-xs">
          <div>
            <div className="font-medium text-stone-200">Dynamic range compression</div>
            <div className="text-[11px] text-stone-400">Evens out whispers &amp; loud moments</div>
          </div>
          <input
            type="checkbox"
            name={isMobile ? 'mobile-drc' : 'playerbar-drc'}
            checked={drcEnabled}
            onChange={(e) => onSetDrcEnabled(e.target.checked)}
            className="h-4 w-4 accent-amber-500"
          />
        </label>
        {(hasBookAutoNormalizeOverride || hasBookDrcOverride) && (
          <div className="flex items-center justify-between gap-2 pt-1 text-[11px]">
            <span className="text-amber-300/90">Book override</span>
            <button
              type="button"
              onClick={() => {
                if (hasBookAutoNormalizeOverride) {
                  onResetBookAutoNormalizeToDefault();
                }
                if (hasBookDrcOverride) {
                  onResetBookDrcToDefault();
                }
              }}
              className="text-stone-400 transition hover:text-stone-200"
            >
              Reset to default
            </button>
          </div>
        )}
      </div>

      <div>
        {isMobile ? (
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Volume2 className="h-3.5 w-3.5 text-amber-400" />
              <span className="text-xs font-medium text-stone-200">Volume boost</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="font-mono text-xs font-semibold tabular-nums text-amber-300">
                {formatVolumeBoostLabel(volumeBoostDb)}
              </span>
              {volumeBoostDb > 0 && (
                <button
                  type="button"
                  onClick={() => onSetVolumeBoostDb(0)}
                  className="rounded-md bg-stone-800 px-2 py-0.5 text-[11px] font-medium text-stone-300 transition hover:bg-stone-700 hover:text-stone-100"
                >
                  Reset
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="mb-2 flex items-center justify-between text-xs">
            <span className="font-medium text-stone-200">Volume boost</span>
            <span className="font-mono font-semibold text-amber-300">
              {formatVolumeBoostLabel(volumeBoostDb)}
            </span>
          </div>
        )}

        <div className={isMobile ? 'grid grid-cols-5 gap-1.5' : 'grid grid-cols-5 gap-1'}>
          {VOLUME_BOOST_PRESETS.map((preset) => {
            const isSelected = volumeBoostDb === preset.db;
            if (isMobile) {
              return (
                <button
                  key={preset.db}
                  type="button"
                  onClick={() => onSetVolumeBoostDb(preset.db)}
                  className={`flex flex-col items-center justify-center rounded-lg px-1.5 py-2 transition ${
                    isSelected
                      ? 'bg-amber-500 font-semibold text-stone-950'
                      : 'bg-stone-950 text-stone-300 hover:bg-stone-800'
                  }`}
                >
                  <span className="font-mono text-xs tabular-nums leading-tight">
                    {preset.db === 0 ? 'Off' : `+${preset.db}`}
                  </span>
                  <span
                    className={`mt-0.5 text-[10px] leading-tight ${
                      isSelected ? 'text-stone-950/80' : 'text-stone-500'
                    }`}
                  >
                    {preset.db === 0 ? '0 dB' : preset.shortLabel}
                  </span>
                </button>
              );
            }
            return (
              <button
                key={preset.db}
                type="button"
                onClick={() => onSetVolumeBoostDb(preset.db)}
                className={`rounded-lg px-1.5 py-1.5 font-mono text-[11px] transition ${
                  isSelected
                    ? 'bg-amber-500 font-semibold text-stone-950'
                    : 'bg-stone-950 text-stone-300 hover:bg-stone-800'
                }`}
              >
                {preset.db === 0 ? 'Off' : `+${preset.db}`}
              </button>
            );
          })}
        </div>

        {hasBookBoostOverride && (
          <div
            className={`mt-2 flex items-center justify-between gap-2 border-t ${dividerBorderClass} pt-2 text-[11px]`}
          >
            <span className="text-amber-300/90">Book override</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onApplyCurrentBoostAsDefault}
                className="rounded-md bg-stone-800 px-2 py-0.5 text-stone-200 transition hover:bg-stone-700"
              >
                {isMobile ? 'Set as default' : 'Set default'}
              </button>
              <button
                type="button"
                onClick={onResetBookBoostToDefault}
                className="rounded-md bg-stone-800 px-2 py-0.5 text-stone-300 transition hover:bg-stone-700"
              >
                {isMobile ? `Reset (${formatVolumeBoostLabel(defaultVolumeBoostDb)})` : 'Reset'}
              </button>
            </div>
          </div>
        )}
      </div>

      <div className={`border-t ${dividerBorderClass} ${isMobile ? 'pt-3' : 'pt-2.5'}`}>
        <AudioEqControl
          eqPreset={eqPreset}
          eqBands={eqBands}
          onSelectPreset={onSelectEqPreset}
          onChangeBand={onChangeEqBand}
          onReset={onResetEq}
          compact
        />
        {hasBookEqOverride && (
          <div
            className={`mt-2 flex items-center justify-between gap-2 border-t ${dividerBorderClass} pt-2 text-[11px]`}
          >
            <span className="text-amber-300/90">Book override</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onApplyCurrentEqAsDefault}
                className="rounded-md bg-stone-800 px-2 py-0.5 text-stone-200 transition hover:bg-stone-700"
              >
                {isMobile ? 'Set as default' : 'Set default'}
              </button>
              <button
                type="button"
                onClick={onResetBookEqToDefault}
                className="rounded-md bg-stone-800 px-2 py-0.5 text-stone-300 transition hover:bg-stone-700"
              >
                Reset
              </button>
            </div>
          </div>
        )}
      </div>
    </>
  );
}
