import type { NavPageKey } from './library-routes';

export const MOBILE_PRIMARY_NAV_KEYS = [
  'home',
  'library',
  'authors',
  'collections',
] as const satisfies readonly NavPageKey[];

const PRIMARY_KEY_SET = new Set<NavPageKey>(MOBILE_PRIMARY_NAV_KEYS);

/**
 * Splits top-level navigation pages into the 4 primary mobile bottom-bar tabs
 * (in canonical order) and the remaining overflow items shown in the "More" sheet.
 */
export function partitionMobileNavPages<T extends { key: NavPageKey }>(
  pages: T[]
): { primary: T[]; overflow: T[] } {
  const byKey = new Map<NavPageKey, T>();
  for (const page of pages) {
    byKey.set(page.key, page);
  }

  const primary: T[] = [];
  for (const key of MOBILE_PRIMARY_NAV_KEYS) {
    const match = byKey.get(key);
    if (match) {
      primary.push(match);
    }
  }

  const overflow = pages.filter((page) => !PRIMARY_KEY_SET.has(page.key));
  return { primary, overflow };
}

/**
 * Returns true when the active navigation section lives inside the mobile "More" sheet.
 */
export function isMoreNavActive<T extends { key: NavPageKey }>(
  activeNavKey: NavPageKey | null,
  overflow: T[]
): boolean {
  if (!activeNavKey) return false;
  return overflow.some((item) => item.key === activeNavKey);
}
