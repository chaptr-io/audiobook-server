export const APP_ICON_IDS = [
  'default',
  'midnight',
  'emerald',
  'crimson',
  'violet',
  'paper',
  'book',
  'book-midnight',
  'book-emerald',
  'book-crimson',
  'book-violet',
  'book-paper',
  'wave-amber',
  'wave-midnight',
  'wave-emerald',
  'wave-crimson',
  'wave-violet',
  'wave-paper',
  'bookmark-amber',
  'bookmark-midnight',
  'bookmark-emerald',
  'bookmark-crimson',
  'bookmark-violet',
  'bookmark-paper',
  'vinyl-amber',
  'vinyl-midnight',
  'vinyl-emerald',
  'vinyl-crimson',
  'vinyl-violet',
  'vinyl-paper',
  'play-amber',
  'play-midnight',
  'play-emerald',
  'play-crimson',
  'play-violet',
  'play-paper',
  'mic-amber',
  'mic-midnight',
  'mic-emerald',
  'mic-crimson',
  'mic-violet',
  'mic-paper',
  'cassette-amber',
  'cassette-midnight',
  'cassette-emerald',
  'cassette-crimson',
  'cassette-violet',
  'cassette-paper',
] as const;

export type AppIconId = (typeof APP_ICON_IDS)[number];

export const DEFAULT_APP_ICON: AppIconId = 'default';

const VALID_APP_ICON_SET = new Set<string>(APP_ICON_IDS);

export function isValidAppIcon(value: unknown): value is AppIconId {
  return typeof value === 'string' && VALID_APP_ICON_SET.has(value);
}

export function normalizeAppIcon(value: unknown): AppIconId {
  return isValidAppIcon(value) ? value : DEFAULT_APP_ICON;
}

export function buildWebManifest(iconId: AppIconId): Record<string, unknown> {
  const iconBase = `/icons/${iconId}`;
  return {
    name: 'Audiobook Server',
    short_name: 'Audiobooks',
    description: 'Self-hosted audiobook streaming server',
    start_url: '/',
    display: 'standalone',
    background_color: '#0c0a09',
    theme_color: '#0c0a09',
    icons: [
      {
        src: `${iconBase}/icon-192.png`,
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: `${iconBase}/icon-512.png`,
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any maskable',
      },
      {
        src: `${iconBase}/icon.svg`,
        sizes: 'any',
        type: 'image/svg+xml',
      },
    ],
  };
}
