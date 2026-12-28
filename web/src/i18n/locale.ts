export const UI_LOCALE_STORAGE_KEY = 'audiobook_ui_locale';

export const SUPPORTED_LOCALES = ['en', 'es'] as const;
export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];
export type UiLocalePreference = 'auto' | SupportedLocale | 'pseudo';

const SUPPORTED_LOCALE_SET = new Set<string>(SUPPORTED_LOCALES);
const RTL_LOCALE_SET = new Set<string>(['ar', 'fa', 'he', 'ur']);

export function isSupportedLocale(value: unknown): value is SupportedLocale {
  return typeof value === 'string' && SUPPORTED_LOCALE_SET.has(value);
}

export function normalizeUiLocalePreference(raw: unknown): UiLocalePreference {
  if (typeof raw !== 'string') return 'auto';
  const trimmed = raw.trim();
  if (trimmed === 'auto') return 'auto';
  if (trimmed === 'pseudo') return 'pseudo';
  const lower = trimmed.toLowerCase();
  if (isSupportedLocale(lower)) return lower;
  const base = lower.split('-')[0];
  if (isSupportedLocale(base)) return base;
  return 'auto';
}

export function detectBrowserLocale(
  languages: readonly string[] | undefined = typeof navigator !== 'undefined'
    ? navigator.languages?.length
      ? navigator.languages
      : navigator.language
        ? [navigator.language]
        : []
    : []
): SupportedLocale {
  for (const candidate of languages ?? []) {
    if (!candidate) continue;
    const lower = candidate.toLowerCase();
    if (isSupportedLocale(lower)) return lower;
    const base = lower.split('-')[0];
    if (isSupportedLocale(base)) return base;
  }
  return 'en';
}

export function resolveEffectiveLocale(
  preference: UiLocalePreference,
  browserLanguages?: readonly string[]
): SupportedLocale {
  if (preference === 'pseudo') return 'en';
  if (preference === 'auto') return detectBrowserLocale(browserLanguages);
  return preference;
}

export function getLocaleDirection(locale: string): 'ltr' | 'rtl' {
  const base = locale.toLowerCase().split('-')[0] ?? '';
  return RTL_LOCALE_SET.has(base) ? 'rtl' : 'ltr';
}

export function readStoredUiLocale(
  storage: Pick<Storage, 'getItem'> | null = typeof localStorage !== 'undefined'
    ? localStorage
    : null
): UiLocalePreference {
  if (!storage) return 'auto';
  try {
    return normalizeUiLocalePreference(storage.getItem(UI_LOCALE_STORAGE_KEY));
  } catch {
    return 'auto';
  }
}

export function writeStoredUiLocale(
  preference: UiLocalePreference,
  storage: Pick<Storage, 'setItem'> | null = typeof localStorage !== 'undefined'
    ? localStorage
    : null
): void {
  if (!storage) return;
  try {
    storage.setItem(UI_LOCALE_STORAGE_KEY, preference);
  } catch {
    // ignore storage errors
  }
}

export function applyDocumentLocale(
  locale: SupportedLocale,
  doc: Pick<Document, 'documentElement'> | null = typeof document !== 'undefined' ? document : null
): void {
  if (!doc?.documentElement) return;
  doc.documentElement.lang = locale;
  doc.documentElement.dir = getLocaleDirection(locale);
}
