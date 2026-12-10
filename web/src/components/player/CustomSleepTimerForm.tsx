import { type FormEvent, useEffect, useRef, useState } from 'react';
import { useFormAriaInvalid } from '../../lib/form-validation';
import { parseCustomSleepDuration, SLEEP_TIMER_MAX_MINUTES } from '../../lib/sleep-timer';

interface CustomSleepTimerFormProps {
  inputId: string;
  inputName: string;
  activeCustomDurationSec: number | null;
  onApply: (durationSec: number) => void;
  compact?: boolean;
}

/**
 * Reusable numeric minutes + seconds input and submit button for setting a custom sleep timer (1s–720m).
 */
export function CustomSleepTimerForm({
  inputId,
  inputName,
  activeCustomDurationSec,
  onApply,
  compact = false,
}: CustomSleepTimerFormProps) {
  const formRef = useRef<HTMLFormElement>(null);
  useFormAriaInvalid(formRef);
  const [minutesValue, setMinutesValue] = useState(() =>
    activeCustomDurationSec !== null ? String(Math.floor(activeCustomDurationSec / 60)) : ''
  );
  const [secondsValue, setSecondsValue] = useState(() => {
    if (activeCustomDurationSec === null) return '';
    const rem = activeCustomDurationSec % 60;
    return rem > 0 ? String(rem) : '';
  });
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (activeCustomDurationSec === null) {
      setMinutesValue('');
      setSecondsValue('');
    } else {
      const m = Math.floor(activeCustomDurationSec / 60);
      const s = activeCustomDurationSec % 60;
      setMinutesValue(m > 0 ? String(m) : '');
      setSecondsValue(s > 0 ? String(s) : '');
    }
    setError(null);
  }, [activeCustomDurationSec]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const result = parseCustomSleepDuration(minutesValue, secondsValue);
    if (result.seconds === null) {
      setError(result.error);
      return;
    }
    setError(null);
    onApply(result.seconds);
  };

  const borderClass =
    error !== null
      ? 'border-rose-500/60 text-stone-100'
      : activeCustomDurationSec !== null
        ? 'border-amber-500/50 text-amber-300'
        : 'border-stone-700 text-stone-100';

  const padClass = compact ? 'px-2 py-1' : 'px-2.5 py-1.5';

  const scrollOnFocus = (e: React.FocusEvent<HTMLInputElement>) => {
    const target = e.currentTarget;
    window.setTimeout(() => {
      target.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
    }, 150);
  };

  return (
    <form ref={formRef} onSubmit={handleSubmit} noValidate className="space-y-1.5">
      <div className="flex items-center gap-1">
        <input
          id={inputId}
          name={inputName}
          type="number"
          inputMode="numeric"
          min={0}
          max={SLEEP_TIMER_MAX_MINUTES}
          step={1}
          value={minutesValue}
          onChange={(e) => {
            setMinutesValue(e.target.value);
            setError(null);
          }}
          onFocus={scrollOnFocus}
          placeholder="Min"
          aria-label="Custom sleep timer minutes"
          className={`w-0 min-w-0 flex-1 rounded-lg border bg-stone-950 ${padClass} font-mono text-xs placeholder:text-stone-500 outline-none focus:border-amber-500 ${borderClass}`}
        />
        <span className="shrink-0 text-[11px] text-stone-500" aria-hidden="true">
          :
        </span>
        <input
          id={`${inputId}-seconds`}
          name={`${inputName}Seconds`}
          type="number"
          inputMode="numeric"
          min={0}
          max={59}
          step={1}
          value={secondsValue}
          onChange={(e) => {
            setSecondsValue(e.target.value);
            setError(null);
          }}
          onFocus={scrollOnFocus}
          placeholder="Sec"
          aria-label="Custom sleep timer seconds"
          className={`w-0 min-w-0 flex-1 rounded-lg border bg-stone-950 ${padClass} font-mono text-xs placeholder:text-stone-500 outline-none focus:border-amber-500 ${borderClass}`}
        />
        <button
          type="submit"
          className={`shrink-0 rounded-lg border border-stone-700 bg-stone-950 ${padClass} text-xs font-medium text-stone-200 transition hover:border-amber-500/50 hover:text-amber-300`}
        >
          Set
        </button>
      </div>
      {error && (
        <p role="alert" className="px-0.5 text-[11px] text-rose-300">
          {error}
        </p>
      )}
    </form>
  );
}
