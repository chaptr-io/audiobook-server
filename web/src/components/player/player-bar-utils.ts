export const MOBILE_COMPACT_VIEWPORT_HEIGHT = 780;
const MOBILE_MIN_COVER_PX = 136;
const MOBILE_MAX_COVER_PX = 340;
const MOBILE_COMPACT_CHROME_HEIGHT_PX = 420;
const MOBILE_STANDARD_CHROME_HEIGHT_PX = 460;

export interface MobilePlayerLayout {
  isCompact: boolean;
  coverMaxWidthPx: number;
}

export function computeMobilePlayerLayout(viewportHeight: number): MobilePlayerLayout {
  const safeHeight = Number.isFinite(viewportHeight) && viewportHeight > 0 ? viewportHeight : 800;
  const isCompact = safeHeight < MOBILE_COMPACT_VIEWPORT_HEIGHT;
  const reservedChromePx = isCompact
    ? MOBILE_COMPACT_CHROME_HEIGHT_PX
    : MOBILE_STANDARD_CHROME_HEIGHT_PX;
  const availableForCoverPx = Math.round(safeHeight - reservedChromePx);
  const ratioCapPx = Math.round(safeHeight * 0.42);
  const coverMaxWidthPx = Math.max(
    MOBILE_MIN_COVER_PX,
    Math.min(MOBILE_MAX_COVER_PX, availableForCoverPx, ratioCapPx)
  );
  return { isCompact, coverMaxWidthPx };
}

export function formatRate(rate: number): string {
  return `${rate.toFixed(3).replace(/\.?0+$/, '')}x`;
}

export function isMobilePlayerExpandedState(state: unknown): boolean {
  return Boolean(
    state &&
      typeof state === 'object' &&
      !Array.isArray(state) &&
      (state as Record<string, unknown>).mobilePlayerExpanded === true
  );
}

export function withoutMobilePlayerExpandedState(state: unknown): Record<string, unknown> | null {
  if (!state || typeof state !== 'object' || Array.isArray(state)) return null;
  const next = { ...(state as Record<string, unknown>) };
  delete next.mobilePlayerExpanded;
  return Object.keys(next).length > 0 ? next : null;
}
