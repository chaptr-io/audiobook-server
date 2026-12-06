import { type RefObject, useEffect } from 'react';

const pendingWrites = new Map<string, string | null>();
const committedValues = new Map<string, string | null>();
let flushRafId: number | null = null;

function flushCssVarWrites(): void {
  flushRafId = null;
  if (typeof document === 'undefined') {
    pendingWrites.clear();
    return;
  }
  const root = document.documentElement;
  for (const [name, value] of pendingWrites) {
    if (committedValues.get(name) === value) {
      continue;
    }
    if (value === null) {
      if (root.style.getPropertyValue(name) !== '') {
        root.style.removeProperty(name);
      }
      committedValues.set(name, null);
    } else {
      if (root.style.getPropertyValue(name) !== value) {
        root.style.setProperty(name, value);
      }
      committedValues.set(name, value);
    }
  }
  pendingWrites.clear();
}

function scheduleCssVarWrite(cssVarName: string, value: string | null): void {
  pendingWrites.set(cssVarName, value);
  if (flushRafId === null && typeof window !== 'undefined') {
    flushRafId = window.requestAnimationFrame(flushCssVarWrites);
  }
}

/**
 * Measures an element's rendered border-box height (including padding & borders,
 * or 0px when hidden via `display: none`) and keeps a `:root` CSS custom property
 * in sync across responsive breakpoint changes and dynamic content wrapping.
 *
 * Uses ResizeObserver + batched requestAnimationFrame writes to avoid interleaved
 * DOM reads and `:root` style writes (layout thrashing) across concurrent callers.
 */
export function useElementHeightVar(
  ref: RefObject<HTMLElement | null>,
  cssVarName: `--${string}`,
  reobserveKey?: unknown,
  defaultValue?: string
): void {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    let lastValue = '';
    const commitHeight = (rawHeight: number) => {
      const height = Math.round(rawHeight * 100) / 100;
      const nextValue = `${height}px`;
      if (nextValue === lastValue) return;
      lastValue = nextValue;

      if (
        defaultValue !== undefined &&
        nextValue === defaultValue &&
        (committedValues.get(cssVarName) ?? null) === null &&
        typeof document !== 'undefined' &&
        document.documentElement.style.getPropertyValue(cssVarName) === ''
      ) {
        return;
      }

      scheduleCssVarWrite(cssVarName, nextValue);
    };

    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver((entries) => {
        const entry = entries[entries.length - 1];
        if (!entry) return;
        const borderBox = entry.borderBoxSize?.[0];
        const rawHeight = borderBox ? borderBox.blockSize : entry.contentRect.height;
        commitHeight(rawHeight);
      });
      observer.observe(el);

      return () => {
        observer.disconnect();
        scheduleCssVarWrite(cssVarName, null);
      };
    }

    let measureRafId: number | null = null;
    const scheduleMeasure = () => {
      if (measureRafId !== null) return;
      measureRafId = window.requestAnimationFrame(() => {
        measureRafId = null;
        commitHeight(el.getBoundingClientRect().height);
      });
    };

    scheduleMeasure();
    window.addEventListener('resize', scheduleMeasure);

    return () => {
      if (measureRafId !== null) {
        window.cancelAnimationFrame(measureRafId);
      }
      window.removeEventListener('resize', scheduleMeasure);
      scheduleCssVarWrite(cssVarName, null);
    };
  }, [ref, cssVarName, reobserveKey, defaultValue]);
}
