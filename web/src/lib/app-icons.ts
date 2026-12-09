export const APP_ICON_STORAGE_KEY = 'audiobook_app_icon';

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

export interface AppIconOption {
  id: AppIconId;
  colorName: string;
  previewUrl: string;
}

export interface AppIconCategory {
  id: 'headphones' | 'book' | 'wave' | 'bookmark' | 'vinyl' | 'play' | 'mic' | 'cassette';
  name: string;
  icons: readonly AppIconOption[];
}

export const APP_ICON_CATEGORIES: readonly AppIconCategory[] = [
  {
    id: 'headphones',
    name: 'Headphones',
    icons: [
      { id: 'default', colorName: 'Amber', previewUrl: '/icons/default/icon.svg' },
      { id: 'midnight', colorName: 'Midnight', previewUrl: '/icons/midnight/icon.svg' },
      { id: 'emerald', colorName: 'Emerald', previewUrl: '/icons/emerald/icon.svg' },
      { id: 'crimson', colorName: 'Crimson', previewUrl: '/icons/crimson/icon.svg' },
      { id: 'violet', colorName: 'Violet', previewUrl: '/icons/violet/icon.svg' },
      { id: 'paper', colorName: 'Paper', previewUrl: '/icons/paper/icon.svg' },
    ],
  },
  {
    id: 'book',
    name: 'Open Book',
    icons: [
      { id: 'book', colorName: 'Amber', previewUrl: '/icons/book/icon.svg' },
      { id: 'book-midnight', colorName: 'Midnight', previewUrl: '/icons/book-midnight/icon.svg' },
      { id: 'book-emerald', colorName: 'Emerald', previewUrl: '/icons/book-emerald/icon.svg' },
      { id: 'book-crimson', colorName: 'Crimson', previewUrl: '/icons/book-crimson/icon.svg' },
      { id: 'book-violet', colorName: 'Violet', previewUrl: '/icons/book-violet/icon.svg' },
      { id: 'book-paper', colorName: 'Paper', previewUrl: '/icons/book-paper/icon.svg' },
    ],
  },
  {
    id: 'wave',
    name: 'Soundwave',
    icons: [
      { id: 'wave-amber', colorName: 'Amber', previewUrl: '/icons/wave-amber/icon.svg' },
      { id: 'wave-midnight', colorName: 'Midnight', previewUrl: '/icons/wave-midnight/icon.svg' },
      { id: 'wave-emerald', colorName: 'Emerald', previewUrl: '/icons/wave-emerald/icon.svg' },
      { id: 'wave-crimson', colorName: 'Crimson', previewUrl: '/icons/wave-crimson/icon.svg' },
      { id: 'wave-violet', colorName: 'Violet', previewUrl: '/icons/wave-violet/icon.svg' },
      { id: 'wave-paper', colorName: 'Paper', previewUrl: '/icons/wave-paper/icon.svg' },
    ],
  },
  {
    id: 'bookmark',
    name: 'Bookmark',
    icons: [
      { id: 'bookmark-amber', colorName: 'Amber', previewUrl: '/icons/bookmark-amber/icon.svg' },
      {
        id: 'bookmark-midnight',
        colorName: 'Midnight',
        previewUrl: '/icons/bookmark-midnight/icon.svg',
      },
      {
        id: 'bookmark-emerald',
        colorName: 'Emerald',
        previewUrl: '/icons/bookmark-emerald/icon.svg',
      },
      {
        id: 'bookmark-crimson',
        colorName: 'Crimson',
        previewUrl: '/icons/bookmark-crimson/icon.svg',
      },
      { id: 'bookmark-violet', colorName: 'Violet', previewUrl: '/icons/bookmark-violet/icon.svg' },
      { id: 'bookmark-paper', colorName: 'Paper', previewUrl: '/icons/bookmark-paper/icon.svg' },
    ],
  },
  {
    id: 'vinyl',
    name: 'Vinyl',
    icons: [
      { id: 'vinyl-amber', colorName: 'Amber', previewUrl: '/icons/vinyl-amber/icon.svg' },
      { id: 'vinyl-midnight', colorName: 'Midnight', previewUrl: '/icons/vinyl-midnight/icon.svg' },
      { id: 'vinyl-emerald', colorName: 'Emerald', previewUrl: '/icons/vinyl-emerald/icon.svg' },
      { id: 'vinyl-crimson', colorName: 'Crimson', previewUrl: '/icons/vinyl-crimson/icon.svg' },
      { id: 'vinyl-violet', colorName: 'Violet', previewUrl: '/icons/vinyl-violet/icon.svg' },
      { id: 'vinyl-paper', colorName: 'Paper', previewUrl: '/icons/vinyl-paper/icon.svg' },
    ],
  },
  {
    id: 'play',
    name: 'Play',
    icons: [
      { id: 'play-amber', colorName: 'Amber', previewUrl: '/icons/play-amber/icon.svg' },
      { id: 'play-midnight', colorName: 'Midnight', previewUrl: '/icons/play-midnight/icon.svg' },
      { id: 'play-emerald', colorName: 'Emerald', previewUrl: '/icons/play-emerald/icon.svg' },
      { id: 'play-crimson', colorName: 'Crimson', previewUrl: '/icons/play-crimson/icon.svg' },
      { id: 'play-violet', colorName: 'Violet', previewUrl: '/icons/play-violet/icon.svg' },
      { id: 'play-paper', colorName: 'Paper', previewUrl: '/icons/play-paper/icon.svg' },
    ],
  },
  {
    id: 'mic',
    name: 'Microphone',
    icons: [
      { id: 'mic-amber', colorName: 'Amber', previewUrl: '/icons/mic-amber/icon.svg' },
      { id: 'mic-midnight', colorName: 'Midnight', previewUrl: '/icons/mic-midnight/icon.svg' },
      { id: 'mic-emerald', colorName: 'Emerald', previewUrl: '/icons/mic-emerald/icon.svg' },
      { id: 'mic-crimson', colorName: 'Crimson', previewUrl: '/icons/mic-crimson/icon.svg' },
      { id: 'mic-violet', colorName: 'Violet', previewUrl: '/icons/mic-violet/icon.svg' },
      { id: 'mic-paper', colorName: 'Paper', previewUrl: '/icons/mic-paper/icon.svg' },
    ],
  },
  {
    id: 'cassette',
    name: 'Cassette',
    icons: [
      { id: 'cassette-amber', colorName: 'Amber', previewUrl: '/icons/cassette-amber/icon.svg' },
      {
        id: 'cassette-midnight',
        colorName: 'Midnight',
        previewUrl: '/icons/cassette-midnight/icon.svg',
      },
      {
        id: 'cassette-emerald',
        colorName: 'Emerald',
        previewUrl: '/icons/cassette-emerald/icon.svg',
      },
      {
        id: 'cassette-crimson',
        colorName: 'Crimson',
        previewUrl: '/icons/cassette-crimson/icon.svg',
      },
      { id: 'cassette-violet', colorName: 'Violet', previewUrl: '/icons/cassette-violet/icon.svg' },
      { id: 'cassette-paper', colorName: 'Paper', previewUrl: '/icons/cassette-paper/icon.svg' },
    ],
  },
] as const;

export const APP_ICON_OPTIONS: readonly AppIconOption[] = APP_ICON_CATEGORIES.flatMap(
  (category) => category.icons
);

const VALID_APP_ICON_SET = new Set<string>(APP_ICON_IDS);

export function isValidAppIcon(value: unknown): value is AppIconId {
  return typeof value === 'string' && VALID_APP_ICON_SET.has(value);
}

export function normalizeAppIcon(
  value: unknown,
  fallback: AppIconId = DEFAULT_APP_ICON
): AppIconId {
  return isValidAppIcon(value) ? value : fallback;
}

export function readStoredAppIcon(
  storage: Pick<Storage, 'getItem'> | null = typeof localStorage !== 'undefined'
    ? localStorage
    : null
): AppIconId {
  if (!storage) return DEFAULT_APP_ICON;
  try {
    return normalizeAppIcon(storage.getItem(APP_ICON_STORAGE_KEY));
  } catch {
    return DEFAULT_APP_ICON;
  }
}

export function applyWebAppIcon(
  iconId: AppIconId,
  doc: Document | null = typeof document !== 'undefined' ? document : null,
  storage: Pick<Storage, 'setItem'> | null = typeof localStorage !== 'undefined'
    ? localStorage
    : null
): void {
  const safeId = normalizeAppIcon(iconId);
  if (storage) {
    try {
      storage.setItem(APP_ICON_STORAGE_KEY, safeId);
    } catch {
      // Ignore storage errors (private mode / quota)
    }
  }
  if (!doc) return;

  const svgHref = `/icons/${safeId}/icon.svg`;
  const appleTouchHref = `/icons/${safeId}/apple-touch-icon.png`;
  const manifestHref =
    safeId === DEFAULT_APP_ICON
      ? '/manifest.webmanifest'
      : `/manifest.webmanifest?icon=${encodeURIComponent(safeId)}`;

  const svgIconLink = doc.querySelector<HTMLLinkElement>('link[rel="icon"][type="image/svg+xml"]');
  if (svgIconLink) {
    svgIconLink.href = svgHref;
  }

  const fallbackIconLink = doc.querySelector<HTMLLinkElement>(
    'link[rel="icon"]:not([type="image/svg+xml"])'
  );
  if (fallbackIconLink) {
    fallbackIconLink.href = `/icons/${safeId}/icon-192.png`;
  }

  const appleTouchLink = doc.querySelector<HTMLLinkElement>('link[rel="apple-touch-icon"]');
  if (appleTouchLink) {
    appleTouchLink.href = appleTouchHref;
  }

  const manifestLink = doc.querySelector<HTMLLinkElement>('link[rel="manifest"]');
  if (manifestLink) {
    manifestLink.href = manifestHref;
  }
}
