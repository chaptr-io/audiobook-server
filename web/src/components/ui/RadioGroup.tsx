import { Radio } from '@base-ui/react/radio';
import { RadioGroup as BaseRadioGroup } from '@base-ui/react/radio-group';
import type { ReactNode } from 'react';

export interface RadioGroupProps<T extends string> {
  value: T;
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
