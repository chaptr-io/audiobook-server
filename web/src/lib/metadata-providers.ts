import type { QuickMatchProvider } from '../types/api';

export const DEFAULT_MATCH_PROVIDER: QuickMatchProvider = 'auto';

const PROVIDER_LABELS: Record<Exclude<QuickMatchProvider, 'auto'>, string> = {
  audible: 'Audible',
  itunes: 'Apple Books (iTunes)',
  google_books: 'Google Books',
  open_library: 'Open Library',
  hardcover: 'Hardcover',
  librivox: 'LibriVox',
  internet_archive: 'Internet Archive',
};

const PROVIDER_SHORT_LABELS: Record<Exclude<QuickMatchProvider, 'auto'>, string> = {
  audible: 'Audible',
  itunes: 'Apple Books',
  google_books: 'Google Books',
  open_library: 'Open Library',
  hardcover: 'Hardcover',
  librivox: 'LibriVox',
  internet_archive: 'Internet Archive',
};

export const QUICK_MATCH_PROVIDER_OPTIONS: Array<{ value: QuickMatchProvider; label: string }> = [
  {
    value: 'auto',
    label: 'Auto (Audible → Apple Books → Google Books → Hardcover → Open Library)',
  },
  { value: 'audible', label: PROVIDER_LABELS.audible },
  { value: 'itunes', label: PROVIDER_LABELS.itunes },
  { value: 'google_books', label: PROVIDER_LABELS.google_books },
  { value: 'open_library', label: PROVIDER_LABELS.open_library },
  { value: 'hardcover', label: PROVIDER_LABELS.hardcover },
  { value: 'librivox', label: PROVIDER_LABELS.librivox },
  { value: 'internet_archive', label: PROVIDER_LABELS.internet_archive },
];

export function buildQuickMatchProviderOptions(
  configuredProviders?: Array<{ id: Exclude<QuickMatchProvider, 'auto'>; enabled: boolean }> | null
): Array<{ value: QuickMatchProvider; label: string }> {
  if (!configuredProviders || configuredProviders.length === 0) {
    return QUICK_MATCH_PROVIDER_OPTIONS;
  }

  const enabledShortLabels = configuredProviders
    .filter((p) => p.enabled)
    .map((p) => PROVIDER_SHORT_LABELS[p.id] ?? p.id);

  const autoLabel =
    enabledShortLabels.length > 0 ? `Auto (${enabledShortLabels.join(' → ')})` : 'Auto';

  const seen = new Set<Exclude<QuickMatchProvider, 'auto'>>();
  const ordered: Array<{ value: QuickMatchProvider; label: string }> = [
    { value: 'auto', label: autoLabel },
  ];

  for (const p of configuredProviders) {
    if (seen.has(p.id)) continue;
    seen.add(p.id);
    ordered.push({ value: p.id, label: PROVIDER_LABELS[p.id] ?? p.id });
  }

  for (const opt of QUICK_MATCH_PROVIDER_OPTIONS) {
    if (opt.value === 'auto' || seen.has(opt.value)) continue;
    ordered.push(opt);
  }

  return ordered;
}

export function providerSupportsRegion(provider: QuickMatchProvider): boolean {
  return provider === 'auto' || provider === 'audible' || provider === 'itunes';
}
