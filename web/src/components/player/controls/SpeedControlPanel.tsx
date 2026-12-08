import { Minus, Plus } from 'lucide-react';
import { LockableSlider } from '../../settings/LockableSlider';
import { formatRate } from '../player-bar-utils';

export interface SpeedControlPanelProps {
  variant: 'desktop' | 'mobile';
  playbackRate: number;
  defaultPlaybackRate: number;
  hasBookRateOverride: boolean;
  onChangeRate: (rate: number) => void;
  onApplyAsDefault: () => void;
  onResetToDefault: () => void;
}

export function SpeedControlPanel({
  variant,
  playbackRate,
  defaultPlaybackRate,
  hasBookRateOverride,
  onChangeRate,
  onApplyAsDefault,
  onResetToDefault,
}: SpeedControlPanelProps) {
  const isMobile = variant === 'mobile';
  const stepButtonClass = isMobile
    ? 'flex h-9 w-9 items-center justify-center rounded-lg border border-stone-700 bg-stone-950 text-stone-200 transition hover:border-amber-500/50 hover:text-amber-300 disabled:opacity-40'
    : 'flex h-8 w-8 items-center justify-center rounded-lg border border-stone-700 bg-stone-950 text-stone-200 transition hover:border-amber-500/50 hover:text-amber-300 disabled:opacity-40';
  const stepIconClass = isMobile ? 'h-4 w-4' : 'h-3.5 w-3.5';
  const sliderPct = ((playbackRate - 0.5) / 2.5) * 100;

  return (
    <>
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <button
          type="button"
          disabled={playbackRate <= 0.5}
          onClick={() => onChangeRate(playbackRate - 0.025)}
          aria-label="Decrease playback speed by 0.025x"
          className={stepButtonClass}
        >
          <Minus className={stepIconClass} />
        </button>
        <div className="text-center">
          <p className="font-mono text-base font-bold tabular-nums text-amber-300">
            {formatRate(playbackRate)}
          </p>
          <p className="text-[10px] text-stone-500">0.025x steps</p>
        </div>
        <button
          type="button"
          disabled={playbackRate >= 3}
          onClick={() => onChangeRate(playbackRate + 0.025)}
          aria-label="Increase playback speed by 0.025x"
          className={stepButtonClass}
        >
          <Plus className={stepIconClass} />
        </button>
      </div>

      <LockableSlider
        id={isMobile ? 'mobile-player-playback-rate' : 'player-playback-rate'}
        name={isMobile ? 'mobilePlaybackRate' : 'playbackRate'}
        lockLabel="playback speed"
        size="sm"
        min={0.5}
        max={3}
        step={0.025}
        value={playbackRate}
        onChange={(e) => onChangeRate(Number.parseFloat(e.target.value))}
        aria-label="Playback speed slider"
        wrapperClassName="my-1"
        className="audio-range block w-full"
        style={{
          background: `linear-gradient(to right, var(--color-amber-500, #f59e0b) ${sliderPct}%, var(--color-stone-800, #292524) ${sliderPct}%)`,
          height: '5px',
          borderRadius: '9999px',
        }}
      />

      {hasBookRateOverride && (
        <div
          className={`flex items-center justify-between gap-2 border-t pt-2 text-[11px] ${
            isMobile ? 'mt-2 border-stone-800/80' : 'mt-2.5 border-stone-800'
          }`}
        >
          <span className="text-amber-300/90">Book override</span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onApplyAsDefault}
              className="rounded-md bg-stone-800 px-2 py-0.5 text-stone-200 transition hover:bg-stone-700"
            >
              {isMobile ? 'Set as default' : 'Set default'}
            </button>
            <button
              type="button"
              onClick={onResetToDefault}
              className="rounded-md bg-stone-800 px-2 py-0.5 text-stone-300 transition hover:bg-stone-700"
            >
              {isMobile ? `Reset (${formatRate(defaultPlaybackRate)})` : 'Reset'}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
