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

export function withoutMobilePlayerExpandedState(
  state: unknown
): Record<string, unknown> | null {
  if (!state || typeof state !== 'object' || Array.isArray(state)) return null;
  const next = { ...(state as Record<string, unknown>) };
  delete next.mobilePlayerExpanded;
  return Object.keys(next).length > 0 ? next : null;
}
