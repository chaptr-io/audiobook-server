import { X } from 'lucide-react';
import {
  type ChangeEventHandler,
  type FocusEventHandler,
  type InputHTMLAttributes,
  type KeyboardEventHandler,
  type ReactNode,
  type Ref,
  type TextareaHTMLAttributes,
  useId,
  useRef,
} from 'react';
import { AutoExpandInput, type AutoExpandInputType } from './AutoExpandInput';

export type ClearableInputElement = HTMLInputElement | HTMLTextAreaElement;

const AUTO_EXPAND_TYPES = new Set<string>(['text', 'search', 'url', 'email']);

const NATIVE_INPUT_AUTOCOMPLETE_TOKENS = new Set<string>([
  'username',
  'email',
  'current-password',
  'new-password',
  'one-time-code',
  'webauthn',
]);

/**
 * Browser password managers (e.g. Google Password Manager, Safari, 1Password)
 * ignore textarea elements when matching credential fields. Any field whose
 * `autoComplete` includes a credential token must render a native input element.
 */
export function requiresNativeInputForAutofill(autoComplete?: string): boolean {
  if (!autoComplete) return false;
  return autoComplete
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .some((token) => NATIVE_INPUT_AUTOCOMPLETE_TOKENS.has(token));
}

export interface ClearableInputProps
  extends Omit<
    InputHTMLAttributes<HTMLInputElement>,
    'value' | 'onChange' | 'onKeyDown' | 'onFocus' | 'onBlur'
  > {
  ref?: Ref<ClearableInputElement>;
  value: string | number;
  onChange?: ChangeEventHandler<ClearableInputElement>;
  onKeyDown?: KeyboardEventHandler<ClearableInputElement>;
  onFocus?: FocusEventHandler<ClearableInputElement>;
  onBlur?: FocusEventHandler<ClearableInputElement>;
  onClear: () => void;
  /** Applied to the outer relative wrapper (defaults to "w-full"). Use for flex sizing like "flex-1 min-w-[200px]" or fixed widths like "w-24". */
  wrapperClassName?: string;
  /** Optional element rendered inside the left edge (e.g. Search or Folder icon). */
  leftAdornment?: ReactNode;
  /** Optional element rendered inside the right edge when the input is empty (e.g. a shortcut badge). */
  rightAdornment?: ReactNode;
  /** Accessible label & tooltip for the clear button. */
  clearLabel?: string;
  /** Visual size for the clear icon and right padding ("sm" for compact py-1/py-1.5 inputs, "md" for standard py-2/py-2.5 inputs). */
  clearSize?: 'sm' | 'md';
  /** Set to false to force a native input element instead of an auto-expanding textarea. Automatically disabled for credential `autoComplete` fields (e.g. `username`). */
  autoExpand?: boolean;
}

function assignRef<T>(ref: Ref<T> | undefined, value: T | null) {
  if (typeof ref === 'function') {
    ref(value);
  } else if (ref && typeof ref === 'object') {
    (ref as { current: T | null }).current = value;
  }
}

export function ClearableInput({
  ref,
  id,
  name,
  value,
  onChange,
  onKeyDown,
  onFocus,
  onBlur,
  onClear,
  wrapperClassName = 'w-full',
  leftAdornment,
  rightAdornment,
  clearLabel = 'Clear field',
  clearSize = 'md',
  autoExpand = true,
  autoComplete,
  className = '',
  disabled,
  readOnly,
  type = 'text',
  ...rest
}: ClearableInputProps) {
  const generatedId = useId();
  const resolvedId = id ?? (name ? undefined : generatedId);
  const internalRef = useRef<ClearableInputElement | null>(null);

  const setInputRef = (node: ClearableInputElement | null) => {
    internalRef.current = node;
    assignRef(ref, node);
  };

  const hasValue = String(value).length > 0;
  const showClear = hasValue && !disabled && !readOnly;
  const shouldAutoExpand =
    autoExpand && AUTO_EXPAND_TYPES.has(type) && !requiresNativeInputForAutofill(autoComplete);

  const rightPaddingClass = clearSize === 'sm' ? 'pr-7' : 'pr-8';

  const numberResetClass =
    type === 'number'
      ? '[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none'
      : '';

  const handleClear = () => {
    onClear();
    internalRef.current?.focus();
  };

  return (
    <div className={`relative ${wrapperClassName}`}>
      {leftAdornment}
      {shouldAutoExpand ? (
        <AutoExpandInput
          ref={setInputRef}
          id={resolvedId}
          name={name}
          type={type as AutoExpandInputType}
          autoComplete={autoComplete}
          value={String(value)}
          disabled={disabled}
          readOnly={readOnly}
          onChange={onChange as ChangeEventHandler<HTMLTextAreaElement> | undefined}
          onKeyDown={onKeyDown as KeyboardEventHandler<HTMLTextAreaElement> | undefined}
          onFocus={onFocus as FocusEventHandler<HTMLTextAreaElement> | undefined}
          onBlur={onBlur as FocusEventHandler<HTMLTextAreaElement> | undefined}
          className={`${className} ${rightPaddingClass}`.trim()}
          {...(rest as Omit<
            TextareaHTMLAttributes<HTMLTextAreaElement>,
            'value' | 'onChange' | 'onKeyDown' | 'onFocus' | 'onBlur' | 'rows'
          >)}
        />
      ) : (
        <input
          ref={setInputRef}
          id={resolvedId}
          name={name}
          type={type}
          autoComplete={autoComplete}
          value={value}
          disabled={disabled}
          readOnly={readOnly}
          onChange={onChange as ChangeEventHandler<HTMLInputElement> | undefined}
          onKeyDown={onKeyDown as KeyboardEventHandler<HTMLInputElement> | undefined}
          onFocus={onFocus as FocusEventHandler<HTMLInputElement> | undefined}
          onBlur={onBlur as FocusEventHandler<HTMLInputElement> | undefined}
          className={`${className} ${rightPaddingClass} ${numberResetClass}`.trim()}
          {...rest}
        />
      )}
      {!showClear && rightAdornment}
      {showClear && (
        <button
          type="button"
          tabIndex={-1}
          onMouseDown={(e) => e.preventDefault()}
          onClick={handleClear}
          aria-label={clearLabel}
          title={clearLabel}
          className={`absolute top-1/2 -translate-y-1/2 rounded p-0.5 text-stone-500 transition hover:bg-stone-800/80 hover:text-stone-200 ${
            clearSize === 'sm' ? 'right-1.5' : 'right-2'
          }`}
        >
          <X className={clearSize === 'sm' ? 'h-3.5 w-3.5' : 'h-4 w-4'} />
        </button>
      )}
    </div>
  );
}
