import type { QuickMatchProvider } from '../types/api';

export const DEFAULT_MATCH_PROVIDER: QuickMatchProvider = 'auto';

export const QUICK_MATCH_PROVIDER_OPTIONS: Array<{ value: QuickMatchProvider; label: string }> = [
  {
    value: 'auto',
    label: 'Auto (Audible → Apple Books → Google Books → Hardcover → Open Library)',
  },
  { value: 'audible', label: 'Audible' },
  { value: 'itunes', label: 'Apple Books (iTunes)' },
  { value: 'google_books', label: 'Google Books' },
  { value: 'open_library', label: 'Open Library' },
  { value: 'hardcover', label: 'Hardcover' },
  { value: 'librivox', label: 'LibriVox' },
  { value: 'internet_archive', label: 'Internet Archive' },
];

export function providerSupportsRegion(provider: QuickMatchProvider): boolean {
  return provider === 'auto' || provider === 'audible' || provider === 'itunes';
}
