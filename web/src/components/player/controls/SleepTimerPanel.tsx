import { Switch } from '@base-ui/react/switch';
import { formatShakeIntensityLabel } from '../../../context/player/preferences';
import { isNativeAndroid } from '../../../lib/native-bridge';
import type { SleepTimerMode } from '../../../lib/player-time-gate';
import { getActiveCustomSleepDurationSec, SLEEP_TIMER_PRESETS } from '../../../lib/sleep-timer';
import { LockableSlider } from '../../settings/LockableSlider';
import { CustomSleepTimerForm } from '../CustomSleepTimerForm';

export interface SleepTimerPanelProps {
  variant: 'desktop' | 'mobile';
  sleepTimer: SleepTimerMode;
  shakeToResetSleepTimer: boolean;
  shakeToResetIntensity: number;
  onSetSleepMinutes: (minutes: number | null) => void;
  onSetSleepDurationSec: (sec: number) => void;
  onSetSleepEndOfChapter: () => void;
  onToggleShakeToReset: () => void;
  onChangeShakeIntensity: (intensity: number) => void;
  onClose: () => void;
}

export function SleepTimerPanel({
  variant,
  sleepTimer,
  shakeToResetSleepTimer,
  shakeToResetIntensity,
  onSetSleepMinutes,
  onSetSleepDurationSec,
  onSetSleepEndOfChapter,
  onToggleShakeToReset,
  onChangeShakeIntensity,
  onClose,
}: SleepTimerPanelProps) {
  const isMobile = variant === 'mobile';
  const nativeAndroid = isNativeAndroid();

  return (
    <>
      <p
        className={`px-2.5 pt-0.5 text-[10px] font-medium text-stone-500 ${
          isMobile ? 'pb-1.5' : 'pb-1'
        }`}
      >
        Resets on pause, restarts on play
      </p>

      {isMobile ? (
        <div className="grid grid-cols-3 gap-1.5">
          <button
            type="button"
            onClick={() => {
              onSetSleepMinutes(null);
              onClose();
            }}
            className={`rounded-lg px-2.5 py-2 text-xs ${
              sleepTimer.kind === 'off'
                ? 'bg-stone-800 font-semibold text-amber-300'
                : 'text-stone-300 hover:bg-stone-800'
            }`}
          >
            Off
          </button>
          {SLEEP_TIMER_PRESETS.map((mins) => {
            const isSelected =
              sleepTimer.kind === 'minutes' && sleepTimer.durationSec === mins * 60;
            return (
              <button
                key={mins}
                type="button"
                onClick={() => {
                  onSetSleepMinutes(mins);
                  onClose();
                }}
                className={`rounded-lg px-2.5 py-2 text-xs ${
                  isSelected
                    ? 'bg-stone-800 font-semibold text-amber-300'
                    : 'text-stone-300 hover:bg-stone-800'
                }`}
              >
                {mins}m
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => {
              onSetSleepEndOfChapter();
              onClose();
            }}
            className={`col-span-3 rounded-lg px-2.5 py-2 text-xs ${
              sleepTimer.kind === 'end_of_chapter'
                ? 'bg-stone-800 font-semibold text-amber-300'
                : 'text-stone-300 hover:bg-stone-800'
            }`}
          >
            End of chapter/track
          </button>
        </div>
      ) : (
        <>
          <button
            type="button"
            onClick={() => {
              onSetSleepMinutes(null);
              onClose();
            }}
            className={`block w-full rounded-lg px-2.5 py-1.5 text-left text-xs ${
              sleepTimer.kind === 'off'
                ? 'bg-stone-800 font-semibold text-amber-300'
                : 'text-stone-300 hover:bg-stone-800'
            }`}
          >
            Off
          </button>
          {SLEEP_TIMER_PRESETS.map((mins) => {
            const isSelected =
              sleepTimer.kind === 'minutes' && sleepTimer.durationSec === mins * 60;
            return (
              <button
                key={mins}
                type="button"
                onClick={() => {
                  onSetSleepMinutes(mins);
                  onClose();
                }}
                className={`block w-full rounded-lg px-2.5 py-1.5 text-left text-xs ${
                  isSelected
                    ? 'bg-stone-800 font-semibold text-amber-300'
                    : 'text-stone-300 hover:bg-stone-800'
                }`}
              >
                {mins} minutes
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => {
              onSetSleepEndOfChapter();
              onClose();
            }}
            className={`block w-full rounded-lg px-2.5 py-1.5 text-left text-xs ${
              sleepTimer.kind === 'end_of_chapter'
                ? 'bg-stone-800 font-semibold text-amber-300'
                : 'text-stone-300 hover:bg-stone-800'
            }`}
          >
            End of chapter/track
          </button>
        </>
      )}

      {isMobile ? (
        <div className="mt-2 border-t border-stone-800 pt-2">
          <CustomSleepTimerForm
            inputId="mobile-custom-sleep-minutes"
            inputName="mobileCustomSleepMinutes"
            activeCustomDurationSec={getActiveCustomSleepDurationSec(sleepTimer)}
            onApply={(sec) => {
              onSetSleepDurationSec(sec);
              onClose();
            }}
          />
        </div>
      ) : (
        <>
          <div className="my-1.5 border-t border-stone-800" />
          <div className="px-1 py-0.5">
            <CustomSleepTimerForm
              inputId="desktop-custom-sleep-minutes"
              inputName="desktopCustomSleepMinutes"
              activeCustomDurationSec={getActiveCustomSleepDurationSec(sleepTimer)}
              onApply={(sec) => {
                onSetSleepDurationSec(sec);
                onClose();
              }}
              compact
            />
          </div>
        </>
      )}

      {nativeAndroid &&
        (isMobile ? (
          <div className="mt-2 border-t border-stone-800 pt-2">
            <Switch.Root
              checked={shakeToResetSleepTimer}
              onCheckedChange={() => onToggleShakeToReset()}
              render={<button type="button" />}
              nativeButton
              className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-lg px-2.5 py-1.5 text-left transition hover:bg-stone-800"
            >
              <span className="min-w-0">
                <span className="block text-xs font-medium text-stone-200">Shake to reset</span>
                <span className="block text-[10px] text-stone-500">Works with screen off</span>
              </span>
              <span
                className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors ${
                  shakeToResetSleepTimer
                    ? 'border-amber-400/60 bg-amber-500'
                    : 'border-stone-700 bg-stone-800'
                }`}
              >
                <Switch.Thumb
                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-stone-950 transition-transform ${
                    shakeToResetSleepTimer ? 'translate-x-4.5' : 'translate-x-0.5'
                  }`}
                />
              </span>
            </Switch.Root>
            {shakeToResetSleepTimer && (
              <div className="mt-2 space-y-1.5 px-1 pb-0.5">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="mobile-sheet-shake-intensity" className="text-stone-400">
                    Intensity
                  </label>
                  <span className="font-mono font-semibold text-amber-300">
                    {shakeToResetIntensity}% · {formatShakeIntensityLabel(shakeToResetIntensity)}
                  </span>
                </div>
                <LockableSlider
                  id="mobile-sheet-shake-intensity"
                  name="shakeToResetIntensity"
                  lockLabel="shake intensity"
                  size="sm"
                  min={0}
                  max={100}
                  step={1}
                  value={shakeToResetIntensity}
                  onChange={(e) => onChangeShakeIntensity(Number(e.target.value))}
                />
                <div className="flex justify-between text-[10px] text-stone-500">
                  <span>Light</span>
                  <span>Medium</span>
                  <span>Strong</span>
                </div>
              </div>
            )}
          </div>
        ) : (
          <>
            <div className="my-1.5 border-t border-stone-800" />
            <Switch.Root
              checked={shakeToResetSleepTimer}
              onCheckedChange={() => onToggleShakeToReset()}
              render={<button type="button" />}
              nativeButton
              className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-stone-300 transition hover:bg-stone-800"
            >
              <span className="min-w-0">
                <span className="block font-medium text-stone-200">Shake to reset</span>
                <span className="block text-[10px] text-stone-500">Works with screen off</span>
              </span>
              <span
                className={`relative inline-flex h-4.5 w-8 shrink-0 items-center rounded-full border transition-colors ${
                  shakeToResetSleepTimer
                    ? 'border-amber-400/60 bg-amber-500'
                    : 'border-stone-700 bg-stone-800'
                }`}
              >
                <Switch.Thumb
                  className={`inline-block h-3 w-3 transform rounded-full bg-stone-950 transition-transform ${
                    shakeToResetSleepTimer ? 'translate-x-4' : 'translate-x-0.5'
                  }`}
                />
              </span>
            </Switch.Root>
            {shakeToResetSleepTimer && (
              <div className="mt-1.5 space-y-1 px-1 pb-0.5">
                <div className="flex items-center justify-between text-[10px]">
                  <label htmlFor="playerbar-shake-intensity" className="text-stone-400">
                    Intensity
                  </label>
                  <span className="font-mono font-semibold text-amber-300">
                    {shakeToResetIntensity}% · {formatShakeIntensityLabel(shakeToResetIntensity)}
                  </span>
                </div>
                <LockableSlider
                  id="playerbar-shake-intensity"
                  name="shakeToResetIntensity"
                  lockLabel="shake intensity"
                  size="sm"
                  min={0}
                  max={100}
                  step={1}
                  value={shakeToResetIntensity}
                  onChange={(e) => onChangeShakeIntensity(Number(e.target.value))}
                />
                <div className="flex justify-between text-[9px] text-stone-500">
                  <span>Light</span>
                  <span>Medium</span>
                  <span>Strong</span>
                </div>
              </div>
            )}
          </>
        ))}
    </>
  );
}
