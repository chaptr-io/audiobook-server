import { Lock, Unlock } from 'lucide-react';
import { type InputHTMLAttributes, useState } from 'react';

export interface LockableSliderProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'type' | 'size'
> {
  lockLabel: string;
  size?: 'sm' | 'md';
  wrapperClassName?: string;
}

export function LockableSlider({
  id,
  name,
  lockLabel,
  size = 'md',
  disabled = false,
  className = '',
  wrapperClassName = '',
  ...inputProps
}: LockableSliderProps) {
  const [locked, setLocked] = useState(true);
  const effectiveDisabled = locked || disabled;

  const buttonClasses = size === 'sm' ? 'h-6 w-6 rounded-md' : 'h-7 w-7 rounded-lg';
  const iconClasses = size === 'sm' ? 'h-3 w-3' : 'h-3.5 w-3.5';
  const usesCustomTrack = className.includes('audio-range');
  const sliderHeight = usesCustomTrack ? '' : size === 'sm' ? 'h-1.5' : 'h-2';

  return (
    <div className={`flex min-w-0 flex-1 items-center gap-2 ${wrapperClassName}`}>
      <input
        {...inputProps}
        id={id}
        name={name}
        type="range"
        disabled={effectiveDisabled}
        className={`${sliderHeight} min-w-0 flex-1 accent-amber-500 ${
          effectiveDisabled ? 'cursor-not-allowed opacity-45' : 'cursor-pointer'
        } ${className}`}
      />
      <button
        type="button"
        disabled={disabled}
        onClick={() => setLocked((prev) => !prev)}
        aria-label={locked ? `Unlock ${lockLabel}` : `Lock ${lockLabel}`}
        aria-pressed={locked}
        title={locked ? `Unlock ${lockLabel} slider` : `Lock ${lockLabel} slider`}
        className={`inline-flex shrink-0 cursor-pointer items-center justify-center border transition disabled:cursor-not-allowed disabled:opacity-40 ${buttonClasses} ${
          locked
            ? 'border-amber-500/60 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25'
            : 'border-stone-700 bg-stone-950 text-stone-400 hover:border-amber-500/50 hover:text-amber-300'
        }`}
      >
        {locked ? <Lock className={iconClasses} /> : <Unlock className={iconClasses} />}
      </button>
    </div>
  );
}
