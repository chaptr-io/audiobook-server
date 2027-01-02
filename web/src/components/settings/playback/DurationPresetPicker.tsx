import { ChevronDown, ChevronUp } from 'lucide-react';
import { type FormEvent, type ReactNode, useEffect, useId, useState } from 'react';

export interface DurationPresetPickerProps {
  label: ReactNode;
  name: string;
  value: number;
  presets: readonly number[];
  min: number;
  max: number;
  gridColsClass?: string;
  containerClassName?: string;
  formatValue?: (sec: number) => string;
  onChange: (nextSec: number) => void;
}

const defaultFormatValue = (sec: number) => `${sec}s`;

export function DurationPresetPicker({
  label,
  name,
  value,
  presets,
  min,
  max,
  gridColsClass = 'grid-cols-6',
  containerClassName = 'space-y-2.5 p-4',
  formatValue = defaultFormatValue,
  onChange,
}: DurationPresetPickerProps) {
  const inputId = useId();
  const [inputValue, setInputValue] = useState(String(value));
  const [error, setError] = useState<string | null>(null);
  const [customOpen, setCustomOpen] = useState(() => !presets.includes(value));

  useEffect(() => {
    setInputValue(String(value));
    setError(null);
    if (!presets.includes(value)) {
      setCustomOpen(true);
    }
  }, [value, presets]);

  const commit = (raw: string) => {
    const parsed = Number.parseInt(raw.trim(), 10);
    if (!Number.isFinite(parsed) || parsed < min || parsed > max) {
      setError(`Enter a whole number between ${min} and ${max} seconds.`);
      return;
    }
    setError(null);
    setInputValue(String(parsed));
    if (parsed !== value) {
      onChange(parsed);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    commit(inputValue);
  };

  const showCustom = customOpen || !presets.includes(value);

  return (
    <div className={containerClassName}>
      <div className="flex items-center justify-between gap-2">
        {label}
        <div className="flex items-center gap-1.5">
          <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 font-mono text-xs font-semibold text-amber-300">
            {formatValue(value)}
          </span>
          <button
            type="button"
            onClick={() => setCustomOpen((prev) => !prev)}
            aria-expanded={showCustom}
            className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[11px] text-stone-400 transition hover:bg-stone-800 hover:text-stone-200"
          >
            <span>Custom</span>
            {showCustom ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
          </button>
        </div>
      </div>

      <div className={`grid gap-1.5 ${gridColsClass}`}>
        {presets.map((sec) => {
          const active = value === sec;
          return (
            <button
              key={sec}
              type="button"
              onClick={() => {
                onChange(sec);
                setCustomOpen(false);
              }}
              className={`rounded-lg py-1.5 font-mono text-xs transition ${
                active
                  ? 'bg-amber-500 font-semibold text-stone-950'
                  : 'bg-stone-950 text-stone-300 hover:bg-stone-800'
              }`}
            >
              {formatValue(sec)}
            </button>
          );
        })}
      </div>

      {showCustom && (
        <form onSubmit={handleSubmit} className="flex items-center gap-2 pt-1">
          <label htmlFor={inputId} className="text-xs text-stone-400">
            Custom ({min}–{max}s)
          </label>
          <input
            id={inputId}
            name={name}
            type="number"
            min={min}
            max={max}
            step={1}
            value={inputValue}
            onChange={(e) => {
              setInputValue(e.target.value);
              setError(null);
            }}
            onBlur={() => commit(inputValue)}
            className="w-20 rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1 text-center font-mono text-xs text-stone-100 outline-none focus:border-amber-500"
          />
          <button
            type="submit"
            className="rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1 text-xs font-medium text-stone-200 transition hover:border-amber-500/50 hover:text-amber-300"
          >
            Apply
          </button>
        </form>
      )}
      {error && <p className="text-xs text-rose-300">{error}</p>}
    </div>
  );
}
