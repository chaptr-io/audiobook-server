import { ChevronDown, ChevronUp, RotateCcw, Sliders } from 'lucide-react';
import { useState } from 'react';
import {
  EQ_BAND_DEFINITIONS,
  EQ_PRESETS,
  MAX_EQ_DB,
  MIN_EQ_DB,
  formatEqPresetLabel,
  getPresetBands,
  isEqActive,
  type EqBands,
  type EqPresetId,
} from '../../lib/audio-eq';

interface AudioEqControlProps {
  eqPreset: EqPresetId;
  eqBands: EqBands;
  onSelectPreset: (preset: EqPresetId) => void;
  onChangeBand: (index: number, db: number) => void;
  onReset: () => void;
  compact?: boolean;
  collapsibleBands?: boolean;
  title?: string;
}

export function AudioEqControl({
  eqPreset,
  eqBands,
  onSelectPreset,
  onChangeBand,
  onReset,
  compact = false,
  collapsibleBands = false,
  title = 'Vocal EQ',
}: AudioEqControlProps) {
  const effectiveBands = getPresetBands(eqPreset, eqBands);
  const active = isEqActive(eqPreset, eqBands);
  const [bandsExpanded, setBandsExpanded] = useState(false);
  const showBands = !collapsibleBands || eqPreset === 'custom' || bandsExpanded;

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-medium text-stone-200">
          <Sliders className="h-3.5 w-3.5 text-amber-400" />
          <span>{title}</span>
          <span className="text-[11px] font-normal text-stone-400">
            ({formatEqPresetLabel(eqPreset)})
          </span>
        </div>
        <div className="flex items-center gap-1">
          {collapsibleBands && eqPreset !== 'custom' && (
            <button
              type="button"
              onClick={() => setBandsExpanded((prev) => !prev)}
              aria-expanded={showBands}
              className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] text-stone-400 transition hover:bg-stone-800 hover:text-stone-200"
            >
              <span>{showBands ? 'Hide bands' : 'Fine-tune'}</span>
              {showBands ? (
                <ChevronUp className="h-3 w-3" />
              ) : (
                <ChevronDown className="h-3 w-3" />
              )}
            </button>
          )}
          {active && (
            <button
              type="button"
              onClick={onReset}
              className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-stone-400 transition hover:bg-stone-800 hover:text-stone-200"
            >
              <RotateCcw className="h-3 w-3" />
              Reset
            </button>
          )}
        </div>
      </div>

      <div className={`grid gap-1.5 ${compact ? 'grid-cols-3' : 'grid-cols-3 sm:grid-cols-6'}`}>
        {EQ_PRESETS.map((preset) => {
          const selected = eqPreset === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => onSelectPreset(preset.id)}
              title={preset.description}
              className={`rounded-lg px-2 py-1.5 text-xs font-medium transition ${
                selected
                  ? 'bg-amber-500 font-semibold text-stone-950'
                  : 'bg-stone-950 text-stone-300 hover:bg-stone-800'
              }`}
            >
              {preset.shortLabel}
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => onSelectPreset('custom')}
          className={`rounded-lg px-2 py-1.5 text-xs font-medium transition ${
            eqPreset === 'custom'
              ? 'bg-amber-500 font-semibold text-stone-950'
              : 'bg-stone-950 text-stone-300 hover:bg-stone-800'
          }`}
        >
          Custom
        </button>
      </div>

      {showBands && (
        <div className="space-y-1.5 rounded-lg border border-stone-800/80 bg-stone-950/60 p-2.5">
          {EQ_BAND_DEFINITIONS.map((band, idx) => {
            const db = effectiveBands[idx] ?? 0;
            return (
              <div key={band.frequencyHz} className="flex items-center gap-2">
                <span className="w-12 shrink-0 text-[11px] tabular-nums text-stone-400">
                  {band.label}
                </span>
                <input
                  id={`eq-band-${band.frequencyHz}`}
                  name={`eqBand${band.frequencyHz}`}
                  type="range"
                  min={MIN_EQ_DB}
                  max={MAX_EQ_DB}
                  step={0.5}
                  value={db}
                  aria-label={`${band.label} EQ band`}
                  onChange={(e) => onChangeBand(idx, Number(e.target.value))}
                  className="h-1.5 flex-1 cursor-pointer accent-amber-500"
                />
                <span className="w-11 shrink-0 text-right text-[11px] tabular-nums text-stone-300">
                  {db > 0 ? `+${db}` : db} dB
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
