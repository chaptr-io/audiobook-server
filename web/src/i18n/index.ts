import i18n, { type PostProcessorModule } from 'i18next';
import { initReactI18next } from 'react-i18next';
import { syncNativeUiLocale } from '../lib/native-bridge';
import {
  applyDocumentLocale,
  normalizeUiLocalePreference,
  readStoredUiLocale,
  resolveEffectiveLocale,
  type SupportedLocale,
  type UiLocalePreference,
  writeStoredUiLocale,
} from './locale';
import enAdmin from './locales/en/admin.json';
import enBatch from './locales/en/batch.json';
import enBook from './locales/en/book.json';
import enCollections from './locales/en/collections.json';
import enCommon from './locales/en/common.json';
import enInbox from './locales/en/inbox.json';
import enLibrary from './locales/en/library.json';
import enNav from './locales/en/nav.json';
import enPlayer from './locales/en/player.json';
import enSettings from './locales/en/settings.json';
import enStats from './locales/en/stats.json';
import { pseudoLocalize } from './pseudo';
import { I18N_NAMESPACES, type I18nNamespace } from './types';

export {
  applyDocumentLocale,
  detectBrowserLocale,
  getLocaleDirection,
  LOCALE_ENDONYMS,
  normalizeUiLocalePreference,
  readStoredUiLocale,
  resolveEffectiveLocale,
  SUPPORTED_LOCALES,
  type SupportedLocale,
  type UiLocalePreference,
} from './locale';
export { pseudoLocalize } from './pseudo';

const pseudoPostProcessor: PostProcessorModule = {
  type: 'postProcessor',
  name: 'pseudo',
  process(value: string) {
    return pseudoLocalize(value);
  },
};

type NamespaceBundle = Record<I18nNamespace, Record<string, unknown>>;

async function loadTuple(
  loaders: readonly [
    Promise<{ default: Record<string, unknown> }>,
    Promise<{ default: Record<string, unknown> }>,
    Promise<{ default: Record<string, unknown> }>,
    Promise<{ default: Record<string, unknown> }>,
    Promise<{ default: Record<string, unknown> }>,
    Promise<{ default: Record<string, unknown> }>,
    Promise<{ default: Record<string, unknown> }>,
    Promise<{ default: Record<string, unknown> }>,
    Promise<{ default: Record<string, unknown> }>,
    Promise<{ default: Record<string, unknown> }>,
    Promise<{ default: Record<string, unknown> }>,
  ]
): Promise<NamespaceBundle> {
  const [common, nav, player, library, book, settings, inbox, admin, stats, collections, batch] =
    await Promise.all(loaders);
  return {
    common: common.default,
    nav: nav.default,
    player: player.default,
    library: library.default,
    book: book.default,
    settings: settings.default,
    inbox: inbox.default,
    admin: admin.default,
    stats: stats.default,
    collections: collections.default,
    batch: batch.default,
  };
}

const LOCALE_LOADERS: Record<Exclude<SupportedLocale, 'en'>, () => Promise<NamespaceBundle>> = {
  es: () =>
    loadTuple([
      import('./locales/es/common.json'),
      import('./locales/es/nav.json'),
      import('./locales/es/player.json'),
      import('./locales/es/library.json'),
      import('./locales/es/book.json'),
      import('./locales/es/settings.json'),
      import('./locales/es/inbox.json'),
      import('./locales/es/admin.json'),
      import('./locales/es/stats.json'),
      import('./locales/es/collections.json'),
      import('./locales/es/batch.json'),
    ]),
  de: () =>
    loadTuple([
      import('./locales/de/common.json'),
      import('./locales/de/nav.json'),
      import('./locales/de/player.json'),
      import('./locales/de/library.json'),
      import('./locales/de/book.json'),
      import('./locales/de/settings.json'),
      import('./locales/de/inbox.json'),
      import('./locales/de/admin.json'),
      import('./locales/de/stats.json'),
      import('./locales/de/collections.json'),
      import('./locales/de/batch.json'),
    ]),
  fr: () =>
    loadTuple([
      import('./locales/fr/common.json'),
      import('./locales/fr/nav.json'),
      import('./locales/fr/player.json'),
      import('./locales/fr/library.json'),
      import('./locales/fr/book.json'),
      import('./locales/fr/settings.json'),
      import('./locales/fr/inbox.json'),
      import('./locales/fr/admin.json'),
      import('./locales/fr/stats.json'),
      import('./locales/fr/collections.json'),
      import('./locales/fr/batch.json'),
    ]),
  'pt-BR': () =>
    loadTuple([
      import('./locales/pt-BR/common.json'),
      import('./locales/pt-BR/nav.json'),
      import('./locales/pt-BR/player.json'),
      import('./locales/pt-BR/library.json'),
      import('./locales/pt-BR/book.json'),
      import('./locales/pt-BR/settings.json'),
      import('./locales/pt-BR/inbox.json'),
      import('./locales/pt-BR/admin.json'),
      import('./locales/pt-BR/stats.json'),
      import('./locales/pt-BR/collections.json'),
      import('./locales/pt-BR/batch.json'),
    ]),
  it: () =>
    loadTuple([
      import('./locales/it/common.json'),
      import('./locales/it/nav.json'),
      import('./locales/it/player.json'),
      import('./locales/it/library.json'),
      import('./locales/it/book.json'),
      import('./locales/it/settings.json'),
      import('./locales/it/inbox.json'),
      import('./locales/it/admin.json'),
      import('./locales/it/stats.json'),
      import('./locales/it/collections.json'),
      import('./locales/it/batch.json'),
    ]),
  nl: () =>
    loadTuple([
      import('./locales/nl/common.json'),
      import('./locales/nl/nav.json'),
      import('./locales/nl/player.json'),
      import('./locales/nl/library.json'),
      import('./locales/nl/book.json'),
      import('./locales/nl/settings.json'),
      import('./locales/nl/inbox.json'),
      import('./locales/nl/admin.json'),
      import('./locales/nl/stats.json'),
      import('./locales/nl/collections.json'),
      import('./locales/nl/batch.json'),
    ]),
  pl: () =>
    loadTuple([
      import('./locales/pl/common.json'),
      import('./locales/pl/nav.json'),
      import('./locales/pl/player.json'),
      import('./locales/pl/library.json'),
      import('./locales/pl/book.json'),
      import('./locales/pl/settings.json'),
      import('./locales/pl/inbox.json'),
      import('./locales/pl/admin.json'),
      import('./locales/pl/stats.json'),
      import('./locales/pl/collections.json'),
      import('./locales/pl/batch.json'),
    ]),
  ja: () =>
    loadTuple([
      import('./locales/ja/common.json'),
      import('./locales/ja/nav.json'),
      import('./locales/ja/player.json'),
      import('./locales/ja/library.json'),
      import('./locales/ja/book.json'),
      import('./locales/ja/settings.json'),
      import('./locales/ja/inbox.json'),
      import('./locales/ja/admin.json'),
      import('./locales/ja/stats.json'),
      import('./locales/ja/collections.json'),
      import('./locales/ja/batch.json'),
    ]),
  'zh-CN': () =>
    loadTuple([
      import('./locales/zh-CN/common.json'),
      import('./locales/zh-CN/nav.json'),
      import('./locales/zh-CN/player.json'),
      import('./locales/zh-CN/library.json'),
      import('./locales/zh-CN/book.json'),
      import('./locales/zh-CN/settings.json'),
      import('./locales/zh-CN/inbox.json'),
      import('./locales/zh-CN/admin.json'),
      import('./locales/zh-CN/stats.json'),
      import('./locales/zh-CN/collections.json'),
      import('./locales/zh-CN/batch.json'),
    ]),
  ru: () =>
    loadTuple([
      import('./locales/ru/common.json'),
      import('./locales/ru/nav.json'),
      import('./locales/ru/player.json'),
      import('./locales/ru/library.json'),
      import('./locales/ru/book.json'),
      import('./locales/ru/settings.json'),
      import('./locales/ru/inbox.json'),
      import('./locales/ru/admin.json'),
      import('./locales/ru/stats.json'),
      import('./locales/ru/collections.json'),
      import('./locales/ru/batch.json'),
    ]),
  ko: () =>
    loadTuple([
      import('./locales/ko/common.json'),
      import('./locales/ko/nav.json'),
      import('./locales/ko/player.json'),
      import('./locales/ko/library.json'),
      import('./locales/ko/book.json'),
      import('./locales/ko/settings.json'),
      import('./locales/ko/inbox.json'),
      import('./locales/ko/admin.json'),
      import('./locales/ko/stats.json'),
      import('./locales/ko/collections.json'),
      import('./locales/ko/batch.json'),
    ]),
  sv: () =>
    loadTuple([
      import('./locales/sv/common.json'),
      import('./locales/sv/nav.json'),
      import('./locales/sv/player.json'),
      import('./locales/sv/library.json'),
      import('./locales/sv/book.json'),
      import('./locales/sv/settings.json'),
      import('./locales/sv/inbox.json'),
      import('./locales/sv/admin.json'),
      import('./locales/sv/stats.json'),
      import('./locales/sv/collections.json'),
      import('./locales/sv/batch.json'),
    ]),
  nb: () =>
    loadTuple([
      import('./locales/nb/common.json'),
      import('./locales/nb/nav.json'),
      import('./locales/nb/player.json'),
      import('./locales/nb/library.json'),
      import('./locales/nb/book.json'),
      import('./locales/nb/settings.json'),
      import('./locales/nb/inbox.json'),
      import('./locales/nb/admin.json'),
      import('./locales/nb/stats.json'),
      import('./locales/nb/collections.json'),
      import('./locales/nb/batch.json'),
    ]),
  da: () =>
    loadTuple([
      import('./locales/da/common.json'),
      import('./locales/da/nav.json'),
      import('./locales/da/player.json'),
      import('./locales/da/library.json'),
      import('./locales/da/book.json'),
      import('./locales/da/settings.json'),
      import('./locales/da/inbox.json'),
      import('./locales/da/admin.json'),
      import('./locales/da/stats.json'),
      import('./locales/da/collections.json'),
      import('./locales/da/batch.json'),
    ]),
  ar: () =>
    loadTuple([
      import('./locales/ar/common.json'),
      import('./locales/ar/nav.json'),
      import('./locales/ar/player.json'),
      import('./locales/ar/library.json'),
      import('./locales/ar/book.json'),
      import('./locales/ar/settings.json'),
      import('./locales/ar/inbox.json'),
      import('./locales/ar/admin.json'),
      import('./locales/ar/stats.json'),
      import('./locales/ar/collections.json'),
      import('./locales/ar/batch.json'),
    ]),
  he: () =>
    loadTuple([
      import('./locales/he/common.json'),
      import('./locales/he/nav.json'),
      import('./locales/he/player.json'),
      import('./locales/he/library.json'),
      import('./locales/he/book.json'),
      import('./locales/he/settings.json'),
      import('./locales/he/inbox.json'),
      import('./locales/he/admin.json'),
      import('./locales/he/stats.json'),
      import('./locales/he/collections.json'),
      import('./locales/he/batch.json'),
    ]),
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
  if (loadedLocales.has(locale) || locale === 'en') return;
  const bundles = await LOCALE_LOADERS[locale]();
  for (const ns of I18N_NAMESPACES) {
    i18n.addResourceBundle(locale, ns, bundles[ns], true, true);
  }
  loadedLocales.add(locale);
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
        inbox: enInbox,
        admin: enAdmin,
        stats: enStats,
        collections: enCollections,
        batch: enBatch,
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
  syncNativeUiLocale(preference);

  for (const listener of localeChangeListeners) {
    listener(resolved);
  }
  return resolved;
}

export default i18n;
