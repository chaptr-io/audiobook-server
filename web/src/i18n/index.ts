import i18n, { type PostProcessorModule } from 'i18next';
import { initReactI18next } from 'react-i18next';
import {
  applyDocumentLocale,
  normalizeUiLocalePreference,
  readStoredUiLocale,
  resolveEffectiveLocale,
  type SupportedLocale,
  type UiLocalePreference,
  writeStoredUiLocale,
} from './locale';
import enBook from './locales/en/book.json';
import enCommon from './locales/en/common.json';
import enLibrary from './locales/en/library.json';
import enNav from './locales/en/nav.json';
import enPlayer from './locales/en/player.json';
import enSettings from './locales/en/settings.json';
import { pseudoLocalize } from './pseudo';
import { I18N_NAMESPACES, type I18nNamespace } from './types';

export {
  applyDocumentLocale,
  detectBrowserLocale,
  getLocaleDirection,
  isSupportedLocale,
  normalizeUiLocalePreference,
  readStoredUiLocale,
  resolveEffectiveLocale,
  SUPPORTED_LOCALES,
  UI_LOCALE_STORAGE_KEY,
  writeStoredUiLocale,
  type SupportedLocale,
  type UiLocalePreference,
} from './locale';
export { pseudoLocalize } from './pseudo';
export { I18N_NAMESPACES, type I18nNamespace } from './types';

const pseudoPostProcessor: PostProcessorModule = {
  type: 'postProcessor',
  name: 'pseudo',
  process(value: string) {
    return pseudoLocalize(value);
  },
};

const loadedLocales = new Set<SupportedLocale>(['en']);
let activePreference: UiLocalePreference = readStoredUiLocale();
let activeResolvedLocale: SupportedLocale = resolveEffectiveLocale(activePreference);

const localeChangeListeners = new Set<(locale: SupportedLocale) => void>();

export function onActiveLocaleChange(listener: (locale: SupportedLocale) => void): () => void {
  localeChangeListeners.add(listener);
  return () => {
    localeChangeListeners.delete(listener);
  };
}

export function getActiveUiLocalePreference(): UiLocalePreference {
  return activePreference;
}

export function getActiveResolvedLocale(): SupportedLocale {
  return activeResolvedLocale;
}

async function ensureLocaleLoaded(locale: SupportedLocale): Promise<void> {
  if (loadedLocales.has(locale)) return;
  if (locale === 'es') {
    const [common, nav, player, library, book, settings] = await Promise.all([
      import('./locales/es/common.json'),
      import('./locales/es/nav.json'),
      import('./locales/es/player.json'),
      import('./locales/es/library.json'),
      import('./locales/es/book.json'),
      import('./locales/es/settings.json'),
    ]);
    const bundles: Record<I18nNamespace, Record<string, unknown>> = {
      common: common.default,
      nav: nav.default,
      player: player.default,
      library: library.default,
      book: book.default,
      settings: settings.default,
    };
    for (const ns of I18N_NAMESPACES) {
      i18n.addResourceBundle(locale, ns, bundles[ns], true, true);
    }
    loadedLocales.add(locale);
  }
}

void i18n
  .use(pseudoPostProcessor)
  .use(initReactI18next)
  .init({
    lng: activeResolvedLocale,
    fallbackLng: 'en',
    ns: [...I18N_NAMESPACES],
    defaultNS: 'common',
    resources: {
      en: {
        common: enCommon,
        nav: enNav,
        player: enPlayer,
        library: enLibrary,
        book: enBook,
        settings: enSettings,
      },
    },
    postProcess: activePreference === 'pseudo' ? ['pseudo'] : false,
    interpolation: {
      escapeValue: false,
    },
    returnNull: false,
  });

applyDocumentLocale(activeResolvedLocale);

if (activeResolvedLocale !== 'en') {
  void ensureLocaleLoaded(activeResolvedLocale).then(() => {
    void i18n.changeLanguage(activeResolvedLocale);
  });
}

export async function setAppUiLocale(rawPreference: unknown): Promise<SupportedLocale> {
  const preference = normalizeUiLocalePreference(rawPreference);
  const resolved = resolveEffectiveLocale(preference);

  activePreference = preference;
  activeResolvedLocale = resolved;
  writeStoredUiLocale(preference);

  await ensureLocaleLoaded(resolved);
  i18n.options.postProcess = preference === 'pseudo' ? ['pseudo'] : false;
  await i18n.changeLanguage(resolved);
  applyDocumentLocale(resolved);

  for (const listener of localeChangeListeners) {
    listener(resolved);
  }
  return resolved;
}

export default i18n;
