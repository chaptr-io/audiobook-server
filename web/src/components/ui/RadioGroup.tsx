import { Radio } from '@base-ui/react/radio';
import { RadioGroup as BaseRadioGroup } from '@base-ui/react/radio-group';
import type { ReactNode } from 'react';

export interface RadioGroupProps<T extends string> {
  value: T | null;
  onValueChange: (value: T) => void;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  disabled?: boolean;
  className?: string;
  children: ReactNode;
}

export function RadioGroup<T extends string>({
  value,
  onValueChange,
  ariaLabel,
  ariaLabelledBy,
  disabled,
  className,
  children,
}: RadioGroupProps<T>) {
  return (
    <BaseRadioGroup
      value={value}
      disabled={disabled}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      onValueChange={(nextValue) => {
        if (typeof nextValue === 'string') {
          onValueChange(nextValue as T);
        }
      }}
      className={className}
    >
      {children}
    </BaseRadioGroup>
  );
}

export type RadioIndicatorTone = 'amber' | 'rose' | 'stone';

export function RadioIndicator({
  checked,
  tone = 'amber',
  size = 'md',
  className = '',
}: {
  checked: boolean;
  tone?: RadioIndicatorTone;
  size?: 'sm' | 'md';
  className?: string;
}) {
  const sizeClass = size === 'sm' ? 'h-3.5 w-3.5' : 'h-4 w-4';
  const dotSizeClass = size === 'sm' ? 'h-1.5 w-1.5' : 'h-2 w-2';
  const toneClasses = checked
    ? tone === 'rose'
      ? 'border-rose-500 bg-rose-500/15'
      : tone === 'stone'
        ? 'border-stone-400 bg-stone-400/15'
        : 'border-amber-500 bg-amber-500/15'
    : 'border-stone-600 bg-stone-900';
  const dotColorClass =
    tone === 'rose' ? 'bg-rose-400' : tone === 'stone' ? 'bg-stone-300' : 'bg-amber-400';

  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center rounded-full border transition ${sizeClass} ${toneClasses} ${className}`.trim()}
    >
      {checked && <span className={`rounded-full ${dotSizeClass} ${dotColorClass}`} />}
    </span>
  );
}

export interface RadioButtonOptionProps<T extends string> {
  value: T;
  disabled?: boolean;
  title?: string;
  ariaLabel?: string;
  className?: string;
  children: ReactNode;
}

export function RadioButtonOption<T extends string>({
  value,
  disabled,
  title,
  ariaLabel,
  className,
  children,
}: RadioButtonOptionProps<T>) {
  return (
    <Radio.Root
      value={value}
      disabled={disabled}
      title={title}
      aria-label={ariaLabel}
      render={<button type="button" />}
      nativeButton
      className={className}
    >
      {children}
    </Radio.Root>
  );
}
