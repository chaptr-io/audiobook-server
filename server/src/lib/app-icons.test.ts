import { describe, expect, it } from 'bun:test';
import {
  APP_ICON_IDS,
  buildWebManifest,
  DEFAULT_APP_ICON,
  isValidAppIcon,
  normalizeAppIcon,
} from './app-icons';

describe('app-icons', () => {
  it('defines 48 unique icon IDs including default', () => {
    expect(APP_ICON_IDS).toHaveLength(48);
    expect(new Set(APP_ICON_IDS).size).toBe(48);
    expect(APP_ICON_IDS[0] as string).toBe(DEFAULT_APP_ICON);
  });

  it('validates and normalizes icon IDs', () => {
    expect(isValidAppIcon('midnight')).toBe(true);
    expect(isValidAppIcon('book')).toBe(true);
    expect(isValidAppIcon('unknown')).toBe(false);
    expect(isValidAppIcon(null)).toBe(false);
    expect(normalizeAppIcon('emerald')).toBe('emerald');
    expect(normalizeAppIcon('invalid')).toBe('default');
  });

  it('builds a web manifest pointing to the selected icon assets', () => {
    const manifest = buildWebManifest('violet');
    const icons = manifest.icons as Array<{ src: string; sizes: string }>;
    expect(icons.map((i) => i.src)).toEqual([
      '/icons/violet/icon-192.png',
      '/icons/violet/icon-512.png',
      '/icons/violet/icon.svg',
    ]);
  });
});
