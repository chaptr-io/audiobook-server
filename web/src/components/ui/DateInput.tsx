import { ChevronDown } from 'lucide-react';
import { type InputHTMLAttributes, type Ref, useId } from 'react';

export interface DateInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  ref?: Ref<HTMLInputElement>;
  wrapperClassName?: string;
  iconSize?: 'sm' | 'md';
}

const PICKER_INDICATOR_CLASSES =
  '[&::-webkit-calendar-picker-indicator]:absolute [&::-webkit-calendar-picker-indicator]:top-1/2 [&::-webkit-calendar-picker-indicator]:-translate-y-1/2 [&::-webkit-calendar-picker-indicator]:cursor-pointer [&::-webkit-calendar-picker-indicator]:opacity-0';

export function DateInput({
  ref,
  id,
  name,
  className = '',
  wrapperClassName = '',
  iconSize = 'md',
  ...rest
}: DateInputProps) {
  const generatedId = useId();
  const resolvedId = id ?? (name ? undefined : generatedId);
  const isSmall = iconSize === 'sm';
  const paddingRightClass = isSmall ? 'pr-7' : 'pr-9';
  const indicatorPositionClass = isSmall
    ? '[&::-webkit-calendar-picker-indicator]:right-2 [&::-webkit-calendar-picker-indicator]:h-3.5 [&::-webkit-calendar-picker-indicator]:w-3.5'
    : '[&::-webkit-calendar-picker-indicator]:right-2.5 [&::-webkit-calendar-picker-indicator]:h-4 [&::-webkit-calendar-picker-indicator]:w-4';
  const iconClass = isSmall ? 'right-2 h-3.5 w-3.5' : 'right-2.5 h-4 w-4';

  return (
    <div className={`relative ${wrapperClassName}`.trim()}>
      <input
        ref={ref}
        id={resolvedId}
        name={name}
        type="date"
        className={`appearance-none ${className} ${paddingRightClass} ${PICKER_INDICATOR_CLASSES} ${indicatorPositionClass}`.trim()}
        {...rest}
      />
      <ChevronDown
        className={`pointer-events-none absolute top-1/2 -translate-y-1/2 text-stone-400 ${iconClass}`}
        aria-hidden="true"
      />
    </div>
  );
}
