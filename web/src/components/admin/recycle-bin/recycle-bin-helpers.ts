import type { RecycledBookItem } from '../../../types/api';

export const INBOX_FILTER_VALUE = '__inbox__';
export const VERSION_FILTER_VALUE = '__version__';

export const RETENTION_PRESETS = [
  { label: 'Manual only (Off)', value: 0 },
  { label: '7 days', value: 7 },
  { label: '14 days', value: 14 },
  { label: '30 days', value: 30 },
  { label: '60 days', value: 60 },
  { label: '90 days', value: 90 },
] as const;

export type PendingRecycleConfirm =
  | { kind: 'restore_books'; items: RecycledBookItem[] }
  | { kind: 'delete_books'; items: RecycledBookItem[] }
  | { kind: 'empty_bin'; items: RecycledBookItem[]; libraryName: string | null };

export function formatRecycleDisplayTitle(item: RecycledBookItem): string {
  return item.versionLabel ? `${item.title} (${item.versionLabel})` : item.title;
}

export function isRecycledEbook(item: RecycledBookItem): boolean {
  return item.mediaKind === 'ebook';
}

export function getRecycleItemNoun(
  items: RecycledBookItem[],
  count = items.length,
  capitalize = false
): string {
  const allVersions = items.length > 0 && items.every((i) => i.source === 'version');
  const hasVersions = items.some((i) => i.source === 'version');
  const allEbooks =
    items.length > 0 && items.every((i) => i.source !== 'version' && isRecycledEbook(i));
  const hasEbooks = items.some((i) => i.source !== 'version' && isRecycledEbook(i));

  if (allVersions) {
    if (capitalize) return count === 1 ? 'Audio Version' : 'Audio Versions';
    return count === 1 ? 'audio version' : 'audio versions';
  }
  if (allEbooks) {
    return count === 1 ? 'eBook' : 'eBooks';
  }
  if (hasVersions || hasEbooks) {
    if (capitalize) return count === 1 ? 'Item' : 'Items';
    return count === 1 ? 'item' : 'items';
  }
  if (capitalize) return count === 1 ? 'Audiobook' : 'Audiobooks';
  return count === 1 ? 'audiobook' : 'audiobooks';
}
