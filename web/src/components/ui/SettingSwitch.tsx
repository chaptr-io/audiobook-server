import { Switch } from '@base-ui/react/switch';
import type { MouseEvent } from 'react';

export type SettingSwitchSize = 'xs' | 'sm' | 'md';
export type SettingSwitchTone = 'amber' | 'amber-soft' | 'emerald';

export interface SettingSwitchProps {
  checked: boolean;
  label?: string;
  ariaLabelledBy?: string;
  onToggle?: () => void;
  onCheckedChange?: (checked: boolean) => void;
  disabled?: boolean;
  size?: SettingSwitchSize;
  tone?: SettingSwitchTone;
  id?: string;
  name?: string;
  title?: string;
  className?: string;
  stopPropagation?: boolean;
}

const TRACK_SIZE_CLASSES: Record<SettingSwitchSize, string> = {
  xs: 'h-4 w-7',
  sm: 'h-5 w-9',
  md: 'h-6 w-11',
};

const THUMB_SIZE_CLASSES: Record<
  SettingSwitchSize,
  { base: string; checked: string; unchecked: string }
> = {
  xs: { base: 'h-3 w-3', checked: 'translate-x-3.5', unchecked: 'translate-x-0.5' },
  sm: { base: 'h-3.5 w-3.5', checked: 'translate-x-4.5', unchecked: 'translate-x-0.5' },
  md: { base: 'h-4 w-4', checked: 'translate-x-5.5', unchecked: 'translate-x-1' },
};

export function SettingSwitch({
  checked,
  label,
  ariaLabelledBy,
  onToggle,
  onCheckedChange,
  disabled = false,
  size = 'md',
  tone = 'amber',
  id,
  name,
  title,
  className = '',
  stopPropagation = false,
}: SettingSwitchProps) {
  const thumb = THUMB_SIZE_CLASSES[size];
  const checkedTrackClass =
    tone === 'emerald'
      ? 'border-emerald-500/60 bg-emerald-500'
      : tone === 'amber-soft'
        ? 'border-amber-500/60 bg-amber-500/30'
        : 'border-amber-400/60 bg-amber-500';
  const uncheckedTrackClass =
    tone === 'amber-soft' ? 'border-stone-700 bg-stone-900' : 'border-stone-700 bg-stone-800';
  const thumbColorClass =
    tone === 'amber-soft' ? (checked ? 'bg-amber-400' : 'bg-stone-400') : 'bg-stone-950';

  const hasMarginTopOverride = /(?:^|\s)(?:[a-z-]+:)*-?(?:mt|my|m)-/.test(className);
  const defaultMarginTopClass = size === 'md' && !hasMarginTopOverride ? 'mt-0.5 ' : '';

  return (
    <Switch.Root
      id={id}
      name={name}
      checked={checked}
      disabled={disabled}
      aria-label={label}
      aria-labelledby={ariaLabelledBy}
      title={title}
      onCheckedChange={(nextChecked) => {
        if (onCheckedChange) {
          onCheckedChange(nextChecked);
        } else {
          onToggle?.();
        }
      }}
      onClick={
        stopPropagation
          ? (e: MouseEvent) => {
              e.stopPropagation();
            }
          : undefined
      }
      render={<button type="button" />}
      nativeButton
      className={`relative inline-flex shrink-0 cursor-pointer items-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70 disabled:cursor-not-allowed disabled:opacity-50 ${defaultMarginTopClass}${TRACK_SIZE_CLASSES[size]} ${
        checked ? checkedTrackClass : uncheckedTrackClass
      } ${className}`.trim()}
    >
      <Switch.Thumb
        className={`inline-block transform rounded-full shadow transition-transform ${thumbColorClass} ${thumb.base} ${
          checked ? thumb.checked : thumb.unchecked
        }`}
      />
    </Switch.Root>
  );
}
