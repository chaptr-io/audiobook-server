import { describe, expect, it } from 'bun:test';
import {
  APP_ICON_CATEGORIES,
  APP_ICON_OPTIONS,
  APP_ICON_STORAGE_KEY,
  applyWebAppIcon,
  DEFAULT_APP_ICON,
  normalizeAppIcon,
} from '../src/lib/app-icons';

describe('app-icons', () => {
  it('exposes 8 design categories with 6 colorways each (48 unique icons)', () => {
    expect(APP_ICON_CATEGORIES).toHaveLength(8);
    for (const category of APP_ICON_CATEGORIES) {
      expect(category.icons).toHaveLength(6);
    }
    expect(APP_ICON_OPTIONS).toHaveLength(48);
    expect(new Set(APP_ICON_OPTIONS.map((o) => o.id)).size).toBe(48);
    expect(APP_ICON_OPTIONS[0]?.id).toBe(DEFAULT_APP_ICON);
  });

  it('normalizes invalid icon IDs to default', () => {
    expect(normalizeAppIcon('midnight')).toBe('midnight');
    expect(normalizeAppIcon('bogus')).toBe('default');
    expect(normalizeAppIcon(undefined)).toBe('default');
  });

  it('updates favicon, apple-touch-icon, manifest links, and localStorage', () => {
    const links: Record<string, { href: string }> = {
      'link[rel="icon"][type="image/svg+xml"]': { href: '/favicon.svg' },
      'link[rel="icon"]:not([type="image/svg+xml"])': { href: '/favicon.ico' },
      'link[rel="apple-touch-icon"]': { href: '/apple-touch-icon.png' },
      'link[rel="manifest"]': { href: '/manifest.webmanifest' },
    };
    const mockDoc = {
      querySelector: (selector: string) => links[selector] ?? null,
    } as unknown as Document;

    const stored = new Map<string, string>();
    const storage = {
      setItem: (k: string, v: string) => {
        stored.set(k, v);
      },
    };

    applyWebAppIcon('crimson', mockDoc, storage);

    expect(stored.get(APP_ICON_STORAGE_KEY)).toBe('crimson');
    expect(links['link[rel="icon"][type="image/svg+xml"]']?.href).toBe('/icons/crimson/icon.svg');
    expect(links['link[rel="icon"]:not([type="image/svg+xml"])']?.href).toBe(
      '/icons/crimson/icon-192.png'
    );
    expect(links['link[rel="apple-touch-icon"]']?.href).toBe('/icons/crimson/apple-touch-icon.png');
    expect(links['link[rel="manifest"]']?.href).toBe('/manifest.webmanifest?icon=crimson');
  });
});
