export const UI_LOCALE_STORAGE_KEY = 'audiobook_ui_locale';

export const SUPPORTED_LOCALES = [
  'en',
  'es',
  'de',
  'fr',
  'pt-BR',
  'it',
  'nl',
  'pl',
  'ja',
  'zh-CN',
  'ru',
  'ko',
  'sv',
  'nb',
  'da',
  'ar',
  'he',
] as const;
export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];
export type UiLocalePreference = 'auto' | SupportedLocale | 'pseudo';

export const LOCALE_ENDONYMS: Record<SupportedLocale, string> = {
  en: 'English',
  es: 'Español',
  de: 'Deutsch',
  fr: 'Français',
  'pt-BR': 'Português (Brasil)',
  it: 'Italiano',
  nl: 'Nederlands',
  pl: 'Polski',
  ja: '日本語',
  'zh-CN': '简体中文',
  ru: 'Русский',
  ko: '한국어',
  sv: 'Svenska',
  nb: 'Norsk bokmål',
  da: 'Dansk',
  ar: 'العربية',
  he: 'עברית',
};

const CANONICAL_BY_LOWER = new Map<string, SupportedLocale>(
  SUPPORTED_LOCALES.map((loc) => [loc.toLowerCase(), loc])
);
const BASE_FALLBACK_MAP: Record<string, SupportedLocale> = {
  pt: 'pt-BR',
  zh: 'zh-CN',
  no: 'nb',
  iw: 'he',
};
const RTL_LOCALE_SET = new Set<string>(['ar', 'fa', 'he', 'ur']);

function matchSupportedLocale(raw: string): SupportedLocale | null {
  const lower = raw.trim().toLowerCase().replace(/_/g, '-');
  if (!lower) return null;
  const exact = CANONICAL_BY_LOWER.get(lower);
  if (exact) return exact;
  const base = lower.split('-')[0] ?? '';
  const baseExact = CANONICAL_BY_LOWER.get(base);
  if (baseExact) return baseExact;
  return BASE_FALLBACK_MAP[base] ?? null;
}

export function normalizeUiLocalePreference(raw: unknown): UiLocalePreference {
  if (typeof raw !== 'string') return 'auto';
  const trimmed = raw.trim();
  if (trimmed === 'auto') return 'auto';
  if (trimmed === 'pseudo') return 'pseudo';
  return matchSupportedLocale(trimmed) ?? 'auto';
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
    const matched = matchSupportedLocale(candidate);
    if (matched) return matched;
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
