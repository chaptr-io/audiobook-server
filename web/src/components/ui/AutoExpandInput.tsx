import {
  type ChangeEvent,
  type KeyboardEvent,
  type Ref,
  type TextareaHTMLAttributes,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
} from 'react';

export type AutoExpandInputType = 'text' | 'search' | 'url' | 'email';

export interface AutoExpandInputProps extends Omit<
  TextareaHTMLAttributes<HTMLTextAreaElement>,
  'rows'
> {
  ref?: Ref<HTMLTextAreaElement>;
  /** Semantic input type used to infer mobile inputMode / enterKeyHint. */
  type?: AutoExpandInputType;
}

function assignRef<T>(ref: Ref<T> | undefined, value: T | null) {
  if (typeof ref === 'function') {
    ref(value);
  } else if (ref && typeof ref === 'object') {
    (ref as { current: T | null }).current = value;
  }
}

export function sanitizeSingleLineValue(raw: string): string {
  return raw.replace(/[\r\n]+/g, ' ');
}

function supportsFieldSizing(): boolean {
  return (
    typeof CSS !== 'undefined' &&
    typeof CSS.supports === 'function' &&
    CSS.supports('field-sizing', 'content')
  );
}

function measurePlaceholderHeight(el: HTMLTextAreaElement, cs: CSSStyleDeclaration | null): number {
  if (!el.placeholder || typeof document === 'undefined' || !el.parentElement) return 0;
  if (el.offsetWidth === 0) return 0;
  const mirror = el.cloneNode(false) as HTMLTextAreaElement;
  mirror.removeAttribute('id');
  mirror.removeAttribute('name');
  mirror.setAttribute('aria-hidden', 'true');
  mirror.tabIndex = -1;
  mirror.value = el.placeholder;
  mirror.style.position = 'absolute';
  mirror.style.visibility = 'hidden';
  mirror.style.pointerEvents = 'none';
  mirror.style.height = '0px';
  mirror.style.minHeight = '0';
  mirror.style.width = `${el.offsetWidth}px`;
  if (cs) {
    mirror.style.boxSizing = cs.boxSizing;
  }
  el.parentElement.appendChild(mirror);
  const scrollHeight = mirror.scrollHeight;
  mirror.remove();
  return scrollHeight;
}

function syncTextareaHeight(el: HTMLTextAreaElement | null) {
  if (!el || supportsFieldSizing()) return;
  el.style.height = 'auto';
  const cs = typeof window !== 'undefined' ? window.getComputedStyle(el) : null;
  const borderY = cs
    ? (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0)
    : 0;
  const contentHeight =
    !el.value && el.placeholder
      ? Math.max(el.scrollHeight, measurePlaceholderHeight(el, cs))
      : el.scrollHeight;
  if (contentHeight > 0) {
    el.style.height = `${contentHeight + borderY}px`;
  }
}

function getDefaultInputMode(
  type: AutoExpandInputType | undefined
): TextareaHTMLAttributes<HTMLTextAreaElement>['inputMode'] {
  if (type === 'url') return 'url';
  if (type === 'email') return 'email';
  if (type === 'search') return 'search';
  return undefined;
}

/**
 * Single-line-semantics text input backed by a `rows={1}` textarea that
 * automatically wraps and expands vertically whenever text exceeds the box width.
 */
export function AutoExpandInput({
  ref,
  id,
  name,
  type = 'text',
  value,
  defaultValue,
  onChange,
  onKeyDown,
  className = '',
  inputMode,
  enterKeyHint,
  ...rest
}: AutoExpandInputProps) {
  const generatedId = useId();
  const resolvedId = id ?? (name ? undefined : generatedId);
  const internalRef = useRef<HTMLTextAreaElement | null>(null);

  const setTextareaRef = (node: HTMLTextAreaElement | null) => {
    internalRef.current = node;
    assignRef(ref, node);
  };

  useLayoutEffect(() => {
    syncTextareaHeight(internalRef.current);
  }, [value, rest.placeholder]);

  useEffect(() => {
    const el = internalRef.current;
    if (!el || supportsFieldSizing() || typeof ResizeObserver === 'undefined') return;
    let lastWidth = -1;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth !== lastWidth) {
        lastWidth = el.clientWidth;
        syncTextareaHeight(el);
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    onKeyDown?.(e);
    if (e.defaultPrevented) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      const form = e.currentTarget.form;
      if (form) {
        if (typeof form.requestSubmit === 'function') {
          form.requestSubmit();
        } else {
          form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        }
      }
    }
  };

  const handleChange = (e: ChangeEvent<HTMLTextAreaElement>) => {
    const raw = e.target.value;
    if (/[\r\n]/.test(raw)) {
      const cleaned = sanitizeSingleLineValue(raw);
      e.target.value = cleaned;
      if (e.currentTarget && e.currentTarget !== e.target) {
        e.currentTarget.value = cleaned;
      }
    }
    onChange?.(e);
    syncTextareaHeight(e.currentTarget);
  };

  return (
    <textarea
      ref={setTextareaRef}
      id={resolvedId}
      name={name}
      rows={1}
      value={value}
      defaultValue={defaultValue}
      inputMode={inputMode ?? getDefaultInputMode(type)}
      enterKeyHint={enterKeyHint ?? (type === 'search' ? 'search' : undefined)}
      onKeyDown={handleKeyDown}
      onChange={handleChange}
      className={`block resize-none overflow-hidden [field-sizing:content] ${className}`.trim()}
      {...rest}
    />
  );
}
