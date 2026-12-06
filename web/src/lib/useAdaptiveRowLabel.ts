import { useLayoutEffect, useState, type RefObject } from 'react';

let cachedMeasureContext: CanvasRenderingContext2D | null | undefined;

function getMeasureContext(): CanvasRenderingContext2D | null {
  if (cachedMeasureContext !== undefined) return cachedMeasureContext;
  if (typeof document === 'undefined') {
    cachedMeasureContext = null;
    return null;
  }
  const canvas = document.createElement('canvas');
  cachedMeasureContext = canvas.getContext('2d');
  return cachedMeasureContext;
}

function getComputedFont(el: Element): string {
  const style = window.getComputedStyle(el);
  const fontStyle = style.fontStyle || 'normal';
  const fontWeight = style.fontWeight || '400';
  const fontSize = style.fontSize || '16px';
  const fontFamily = style.fontFamily || 'sans-serif';
  return `${fontStyle} ${fontWeight} ${fontSize} ${fontFamily}`;
}

function measureTextWidth(text: string, font: string): number {
  if (!text) return 0;
  const ctx = getMeasureContext();
  if (!ctx) return Math.ceil(text.length * 8);
  ctx.font = font;
  return Math.ceil(ctx.measureText(text).width);
}

function parsePx(value: string | null | undefined): number {
  if (!value) return 0;
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function parseColumnGap(style: CSSStyleDeclaration): number {
  return parsePx(style.columnGap) || parsePx(style.gap);
}

function measureLeftNaturalWidth(
  leftEl: HTMLElement,
  titleEl: HTMLElement,
  titleText: string,
): number {
  const titleNaturalWidth = measureTextWidth(titleText, getComputedFont(titleEl));
  const leftGap = parseColumnGap(window.getComputedStyle(leftEl));
  const children = Array.from(leftEl.children).filter(
    (child): child is HTMLElement => child instanceof HTMLElement,
  );

  let total = 0;
  let visibleCount = 0;

  for (const child of children) {
    if (child === titleEl) {
      total += titleNaturalWidth;
      visibleCount += 1;
    } else if (child.contains(titleEl)) {
      // Title is nested inside a wrapper (e.g. title + status badges in BookDetailPage).
      const titleParent = titleEl.parentElement;
      if (titleParent && titleParent !== leftEl) {
        const innerGap = parseColumnGap(window.getComputedStyle(titleParent));
        const innerChildren = Array.from(titleParent.children).filter(
          (inner): inner is HTMLElement => inner instanceof HTMLElement,
        );
        let innerTotal = 0;
        let innerCount = 0;
        for (const inner of innerChildren) {
          innerTotal += inner === titleEl ? titleNaturalWidth : inner.offsetWidth;
          innerCount += 1;
        }
        if (innerCount > 1) {
          innerTotal += innerGap * (innerCount - 1);
        }
        total += innerTotal;
      } else {
        total += titleNaturalWidth;
      }
      visibleCount += 1;
    } else {
      total += child.offsetWidth;
      visibleCount += 1;
    }
  }

  if (visibleCount > 1) {
    total += leftGap * (visibleCount - 1);
  }

  return total;
}

export interface AdaptiveRowFitInput {
  availableRowWidth: number;
  leftNaturalWidth: number;
  otherControlsWidth: number;
  expandedButtonWidth: number;
  rowGap: number;
  safetyMargin?: number;
}

/**
 * Pure decision helper: returns true when the Manage button should collapse to
 * icon-only because the single-line title and expanded button do not fit on the row.
 */
export function shouldCollapseRowLabel({
  availableRowWidth,
  leftNaturalWidth,
  otherControlsWidth,
  expandedButtonWidth,
  rowGap,
  safetyMargin = 8,
}: AdaptiveRowFitInput): boolean {
  if (availableRowWidth <= 0) return true;
  const needed =
    leftNaturalWidth + rowGap + otherControlsWidth + expandedButtonWidth + safetyMargin;
  return needed > availableRowWidth;
}

export interface UseAdaptiveRowLabelOptions {
  rowRef: RefObject<HTMLElement | null>;
  leftRef: RefObject<HTMLElement | null>;
  titleRef: RefObject<HTMLElement | null>;
  controlsRef: RefObject<HTMLElement | null>;
  /** Title text rendered inside titleRef. */
  title: string;
  /** Label text rendered inside the expanded Manage button (e.g. "Manage", "Downloading 45%"). */
  label: string;
  /** Extra horizontal breathing room in px between title and controls (default 8). */
  safetyMargin?: number;
  /** Disable measurement when the Manage button is not rendered. */
  enabled?: boolean;
}

/**
 * Measures a single-row detail header and returns `true` when the Manage button
 * should collapse to icon-only on mobile viewports, or `false` when there is
 * enough horizontal room for both the full single-line title and the expanded
 * Manage button label.
 */
export function useAdaptiveRowLabel({
  rowRef,
  leftRef,
  titleRef,
  controlsRef,
  title,
  label,
  safetyMargin = 8,
  enabled = true,
}: UseAdaptiveRowLabelOptions): boolean {
  const [collapseLabel, setCollapseLabel] = useState(true);

  useLayoutEffect(() => {
    if (!enabled) {
      setCollapseLabel(true);
      return;
    }

    const rowEl = rowRef.current;
    const leftEl = leftRef.current;
    const titleEl = titleRef.current;
    const controlsEl = controlsRef.current;

    if (!rowEl || !leftEl || !titleEl || !controlsEl) {
      return;
    }

    const evaluate = () => {
      const rowStyle = window.getComputedStyle(rowEl);
      const availableRowWidth =
        rowEl.clientWidth - parsePx(rowStyle.paddingLeft) - parsePx(rowStyle.paddingRight);
      const rowGap = parseColumnGap(rowStyle);

      const manageEl = controlsEl.querySelector<HTMLElement>('[data-adaptive-manage]');
      if (!manageEl) {
        setCollapseLabel(true);
        return;
      }

      const manageButton = manageEl.querySelector('button') ?? manageEl;
      const labelFont = getComputedFont(manageButton);
      const labelTextWidth = measureTextWidth(label, labelFont);
      // Expanded button width: border (2) + px-2.5 (20) + icon (14) + gap (6) + label + gap (6) + chevron (14) + rounding (2) = 64 + label
      const expandedButtonWidth = 64 + labelTextWidth;

      // Subtracting manageEl.offsetWidth from controlsEl.offsetWidth leaves the exact width
      // of all sibling controls plus all flex gaps, invariant to collapsed/expanded state.
      const otherControlsWidth = Math.max(0, controlsEl.offsetWidth - manageEl.offsetWidth);
      const leftNaturalWidth = measureLeftNaturalWidth(leftEl, titleEl, title);

      const nextCollapse = shouldCollapseRowLabel({
        availableRowWidth,
        leftNaturalWidth,
        otherControlsWidth,
        expandedButtonWidth,
        rowGap,
        safetyMargin,
      });

      setCollapseLabel((prev) => (prev === nextCollapse ? prev : nextCollapse));
    };

    evaluate();

    const observer =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            evaluate();
          })
        : null;
    observer?.observe(rowEl);
    observer?.observe(controlsEl);

    let cancelled = false;
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      void document.fonts.ready.then(() => {
        if (!cancelled) evaluate();
      });
    }

    return () => {
      cancelled = true;
      observer?.disconnect();
    };
  }, [rowRef, leftRef, titleRef, controlsRef, title, label, safetyMargin, enabled]);

  return collapseLabel;
}
