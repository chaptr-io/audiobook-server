import { Select as BaseSelect } from '@base-ui/react/select';
import { Check, ChevronDown } from 'lucide-react';
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react';
import { getFloatingViewportPadding, mapHorizontalAlign } from '../../lib/floating-viewport';
import { ScrollableMenuArea } from './ScrollableMenuArea';

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  disabled?: boolean;
  title?: string;
}

export interface SelectOptionGroup<T extends string = string> {
  label: string;
  options: ReadonlyArray<SelectOption<T>>;
}

export type SelectOptionItem<T extends string = string> = SelectOption<T> | SelectOptionGroup<T>;

export interface SelectProps<T extends string = string> {
  options: ReadonlyArray<SelectOptionItem<T>>;
  value: T;
  onChange: (value: T) => void;
  onReselect?: (value: T) => void;
  placeholder?: string;
  id?: string;
  disabled?: boolean;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  size?: 'xs' | 'sm' | 'md';
  variant?: 'default' | 'surface' | 'ghost';
  align?: 'left' | 'right';
  side?: 'bottom' | 'top';
  className?: string;
  triggerClassName?: string;
  panelClassName?: string;
  menuHeader?: ReactNode;
}

function isOptionGroup<T extends string>(item: SelectOptionItem<T>): item is SelectOptionGroup<T> {
  return 'options' in item;
}

const SIZE_CLASSES: Record<NonNullable<SelectProps['size']>, string> = {
  xs: 'gap-1 rounded-md px-2 py-1 text-[11px]',
  sm: 'gap-1.5 rounded-lg px-2.5 py-1.5 text-xs',
  md: 'gap-2 rounded-xl px-3 py-2 text-sm',
};

const CHEVRON_CLASSES: Record<NonNullable<SelectProps['size']>, string> = {
  xs: 'h-3 w-3',
  sm: 'h-3.5 w-3.5',
  md: 'h-4 w-4',
};

const VARIANT_CLASSES: Record<
  NonNullable<SelectProps['variant']>,
  { closed: string; open: string }
> = {
  default: {
    closed:
      'border border-stone-700 bg-stone-950 text-stone-100 hover:border-stone-600 focus-visible:border-amber-500/60 focus-visible:ring-2 focus-visible:ring-amber-500/15',
    open: 'border border-amber-500/60 bg-stone-950 text-stone-100 ring-2 ring-amber-500/15',
  },
  surface: {
    closed:
      'border border-stone-800 bg-stone-900 text-stone-200 hover:border-stone-700 hover:bg-stone-800/80 focus-visible:border-amber-500/60 focus-visible:ring-2 focus-visible:ring-amber-500/15',
    open: 'border border-amber-500/60 bg-stone-900 text-stone-100 ring-2 ring-amber-500/15',
  },
  ghost: {
    closed:
      'border border-transparent bg-transparent text-stone-100 hover:text-amber-200 focus-visible:border-amber-500/50 focus-visible:ring-2 focus-visible:ring-amber-500/15',
    open: 'border border-amber-500/50 bg-stone-900/70 text-stone-100 ring-2 ring-amber-500/15',
  },
};

export function Select<T extends string = string>({
  options,
  value,
  onChange,
  onReselect,
  placeholder,
  id,
  disabled = false,
  ariaLabel,
  ariaLabelledBy,
  size = 'sm',
  variant = 'default',
  align = 'left',
  side = 'bottom',
  className = '',
  triggerClassName = '',
  panelClassName = '',
  menuHeader,
}: SelectProps<T>) {
  const autoId = useId();
  const triggerId = id ?? autoId;
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const pointerDownOnItemRef = useRef(false);
  const committedByClickRef = useRef(false);

  const flatOptions = useMemo(() => {
    const result: Array<SelectOption<T>> = [];
    for (const item of options) {
      if (isOptionGroup(item)) {
        result.push(...item.options);
      } else {
        result.push(item);
      }
    }
    return result;
  }, [options]);

  const selectedOption = useMemo(
    () => flatOptions.find((opt) => opt.value === value),
    [flatOptions, value]
  );

  const labelByValue = useMemo(() => {
    const map: Record<string, string> = {};
    for (const opt of flatOptions) {
      map[opt.value] = opt.label;
    }
    return map;
  }, [flatOptions]);

  // Stop Escape propagation in capture phase while open so parent modals/menus stay open.
  useEffect(() => {
    if (!open) return;
    const handleCaptureKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      if (typeof e.stopImmediatePropagation === 'function') {
        e.stopImmediatePropagation();
      }
      setOpen(false);
      triggerRef.current?.focus({ preventScroll: true });
    };
    document.addEventListener('keydown', handleCaptureKeyDown, true);
    return () => document.removeEventListener('keydown', handleCaptureKeyDown, true);
  }, [open]);

  useEffect(() => {
    if (disabled && open) {
      setOpen(false);
    }
  }, [disabled, open]);

  const displayLabel = selectedOption?.label ?? placeholder ?? String(value ?? '');
  const resolvedTriggerAriaLabel = ariaLabel
    ? displayLabel && !ariaLabel.toLowerCase().includes(displayLabel.toLowerCase())
      ? `${ariaLabel}: ${displayLabel}`
      : ariaLabel
    : undefined;
  const isPlaceholder = !selectedOption && Boolean(placeholder);
  const variantStyles = VARIANT_CLASSES[variant];
  const optionTextSize = size === 'md' ? 'text-sm' : size === 'xs' ? 'text-[11px]' : 'text-xs';

  const renderItem = (opt: SelectOption<T>) => {
    const isSelected = opt.value === value;
    return (
      <BaseSelect.Item
        key={opt.value}
        value={opt.value}
        label={opt.label}
        disabled={opt.disabled}
        title={opt.title ?? opt.label}
        onPointerDown={() => {
          pointerDownOnItemRef.current = true;
        }}
        onClick={() => {
          const hadPointerDown = pointerDownOnItemRef.current;
          pointerDownOnItemRef.current = false;
          if (!opt.disabled && open && isSelected && onReselect) {
            committedByClickRef.current = true;
            onReselect(opt.value);
            setOpen(false);
            queueMicrotask(() => {
              committedByClickRef.current = false;
            });
            return;
          }
          if (!hadPointerDown && !opt.disabled && open) {
            committedByClickRef.current = true;
            onChange(opt.value);
            setOpen(false);
            queueMicrotask(() => {
              committedByClickRef.current = false;
            });
          }
        }}
        className={`flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2 text-left outline-none transition data-[disabled]:cursor-not-allowed data-[disabled]:opacity-40 data-[highlighted]:bg-stone-800 data-[highlighted]:text-stone-100 ${optionTextSize} ${
          isSelected
            ? 'bg-amber-500/12 font-medium text-amber-300'
            : 'text-stone-300 hover:bg-stone-800 hover:text-stone-100'
        }`}
      >
        <BaseSelect.ItemText className="min-w-0 flex-1 whitespace-normal break-words leading-snug">
          {opt.label}
        </BaseSelect.ItemText>
        <BaseSelect.ItemIndicator keepMounted={false}>
          <Check aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-amber-400" />
        </BaseSelect.ItemIndicator>
      </BaseSelect.Item>
    );
  };

  return (
    <div className={`relative ${className}`.trim()}>
      <BaseSelect.Root
        value={value}
        open={open}
        disabled={disabled}
        modal={false}
        items={labelByValue}
        onOpenChange={(nextOpen) => {
          if (disabled && nextOpen) return;
          setOpen(nextOpen);
        }}
        onValueChange={(nextValue) => {
          if (committedByClickRef.current) return;
          if (typeof nextValue === 'string') {
            onChange(nextValue as T);
          }
        }}
      >
        <BaseSelect.Trigger
          ref={triggerRef}
          id={triggerId}
          aria-label={resolvedTriggerAriaLabel}
          aria-labelledby={ariaLabelledBy}
          title={selectedOption?.title ?? selectedOption?.label ?? placeholder}
          className={`flex w-full min-w-0 cursor-pointer items-center justify-between text-left outline-none transition disabled:cursor-not-allowed disabled:opacity-50 ${
            SIZE_CLASSES[size]
          } ${open ? variantStyles.open : variantStyles.closed} ${triggerClassName}`.trim()}
        >
          <span className={`min-w-0 flex-1 truncate ${isPlaceholder ? 'text-stone-400' : ''}`}>
            {displayLabel}
          </span>
          <BaseSelect.Icon className="shrink-0">
            <ChevronDown
              aria-hidden="true"
              className={`${CHEVRON_CLASSES[size]} shrink-0 text-stone-400 transition-transform ${
                open ? 'rotate-180 text-amber-400' : ''
              }`}
            />
          </BaseSelect.Icon>
        </BaseSelect.Trigger>

        {open && (
          <BaseSelect.Portal>
            <BaseSelect.Positioner
              side={side}
              align={mapHorizontalAlign(align)}
              sideOffset={6}
              alignItemWithTrigger={false}
              collisionPadding={getFloatingViewportPadding(8)}
              className="z-[64]"
            >
              <BaseSelect.Popup
                aria-label={ariaLabel}
                aria-labelledby={ariaLabelledBy}
                className={`animate-popover-in m-0 flex max-h-[min(320px,var(--available-height))] min-w-[var(--anchor-width)] max-w-[calc(100vw-1rem)] flex-col overflow-hidden rounded-xl border border-stone-700/80 bg-stone-900/95 theme-popover-shadow backdrop-blur-xl outline-none ${panelClassName}`.trim()}
              >
                {menuHeader && (
                  <div className="border-b border-stone-800/90 px-2.5 py-2">{menuHeader}</div>
                )}
                <ScrollableMenuArea className="py-1">
                  <BaseSelect.List aria-label={ariaLabel} aria-labelledby={ariaLabelledBy}>
                    {options.map((item, groupOrItemIdx) => {
                      if (isOptionGroup(item)) {
                        if (item.options.length === 0) return null;
                        return (
                          <BaseSelect.Group
                            key={`group-${item.label}`}
                            className={
                              groupOrItemIdx > 0 ? 'mt-1 border-t border-stone-800/90 pt-1' : ''
                            }
                          >
                            <BaseSelect.GroupLabel className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-stone-500">
                              {item.label}
                            </BaseSelect.GroupLabel>
                            {item.options.map((opt) => renderItem(opt))}
                          </BaseSelect.Group>
                        );
                      }
                      return renderItem(item);
                    })}
                  </BaseSelect.List>
                </ScrollableMenuArea>
              </BaseSelect.Popup>
            </BaseSelect.Positioner>
          </BaseSelect.Portal>
        )}
      </BaseSelect.Root>
    </div>
  );
}
