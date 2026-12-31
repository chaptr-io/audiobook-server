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

export const EBOOK_PREFERRED_PROVIDER_ORDER: ReadonlyArray<Exclude<QuickMatchProvider, 'auto'>> = [
  'hardcover',
  'itunes',
  'google_books',
  'open_library',
];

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
  configuredProviders?: Array<{ id: Exclude<QuickMatchProvider, 'auto'>; enabled: boolean }> | null,
  options?: {
    mediaType?: 'audiobook' | 'ebook';
    ebookProviders?: Array<{ id: Exclude<QuickMatchProvider, 'auto'>; enabled: boolean }> | null;
  }
): Array<{ value: QuickMatchProvider; label: string }> {
  const isEbook = options?.mediaType === 'ebook';
  const configuredEbookProviders = options?.ebookProviders;

  if (isEbook && configuredEbookProviders && configuredEbookProviders.length > 0) {
    const enabledEbookIds = configuredEbookProviders.filter((p) => p.enabled).map((p) => p.id);
    const enabledShortLabels = enabledEbookIds.map((id) => PROVIDER_SHORT_LABELS[id] ?? id);
    const autoLabel =
      enabledShortLabels.length > 0 ? `Auto (${enabledShortLabels.join(' → ')})` : 'Auto';

    const seen = new Set<Exclude<QuickMatchProvider, 'auto'>>();
    const ordered: Array<{ value: QuickMatchProvider; label: string }> = [
      { value: 'auto', label: autoLabel },
    ];
    for (const p of configuredEbookProviders) {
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

  if (!configuredProviders || configuredProviders.length === 0) {
    if (!isEbook) {
      return QUICK_MATCH_PROVIDER_OPTIONS;
    }
    const ebookDefaultAutoLabel = `Auto (${EBOOK_PREFERRED_PROVIDER_ORDER.map((id) => PROVIDER_SHORT_LABELS[id] ?? id).join(' → ')})`;
    return [
      { value: 'auto', label: ebookDefaultAutoLabel },
      ...QUICK_MATCH_PROVIDER_OPTIONS.slice(1),
    ];
  }

  const enabledIds = configuredProviders.filter((p) => p.enabled).map((p) => p.id);
  const autoIds = isEbook
    ? (() => {
        const ebookEnabled = EBOOK_PREFERRED_PROVIDER_ORDER.filter((id) => enabledIds.includes(id));
        return ebookEnabled.length > 0 ? ebookEnabled : enabledIds;
      })()
    : enabledIds;
  const enabledShortLabels = autoIds.map((id) => PROVIDER_SHORT_LABELS[id] ?? id);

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
