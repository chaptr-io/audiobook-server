import { afterEach, describe, expect, it } from 'bun:test';
import i18n, {
  applyDocumentLocale,
  detectBrowserLocale,
  getActiveResolvedLocale,
  getActiveUiLocalePreference,
  getLocaleDirection,
  normalizeUiLocalePreference,
  pseudoLocalize,
  resolveEffectiveLocale,
  setAppUiLocale,
} from '../src/i18n';
import { localizeServerError } from '../src/i18n/server-messages';
import { naturalCompare } from '../src/lib/sort';

describe('i18n locale resolution & switching', () => {
  afterEach(async () => {
    await setAppUiLocale('en');
  });

  it('normalizes supported, regional, auto, pseudo, and unknown locale values', () => {
    expect(normalizeUiLocalePreference('auto')).toBe('auto');
    expect(normalizeUiLocalePreference('en')).toBe('en');
    expect(normalizeUiLocalePreference('es')).toBe('es');
    expect(normalizeUiLocalePreference('es-MX')).toBe('es');
    expect(normalizeUiLocalePreference('en-GB')).toBe('en');
    expect(normalizeUiLocalePreference('fr-FR')).toBe('fr');
    expect(normalizeUiLocalePreference('de-AT')).toBe('de');
    expect(normalizeUiLocalePreference('pt')).toBe('pt-BR');
    expect(normalizeUiLocalePreference('pt-BR')).toBe('pt-BR');
    expect(normalizeUiLocalePreference('zh-Hans')).toBe('zh-CN');
    expect(normalizeUiLocalePreference('no')).toBe('nb');
    expect(normalizeUiLocalePreference('iw')).toBe('he');
    expect(normalizeUiLocalePreference('pseudo')).toBe('pseudo');
    expect(normalizeUiLocalePreference('xx-YY')).toBe('auto');
    expect(normalizeUiLocalePreference(null)).toBe('auto');
    expect(normalizeUiLocalePreference('')).toBe('auto');
  });

  it('detects browser locale with fallback to English', () => {
    expect(detectBrowserLocale(['es-ES', 'en-US'])).toBe('es');
    expect(detectBrowserLocale(['fr-FR', 'es-AR'])).toBe('fr');
    expect(detectBrowserLocale(['de-DE', 'ja-JP'])).toBe('de');
    expect(detectBrowserLocale(['zh-CN', 'en-US'])).toBe('zh-CN');
    expect(detectBrowserLocale(['xx-YY', 'zz-ZZ'])).toBe('en');
    expect(detectBrowserLocale([])).toBe('en');
  });

  it('resolves effective locale and document direction', () => {
    expect(resolveEffectiveLocale('auto', ['es-MX'])).toBe('es');
    expect(resolveEffectiveLocale('pseudo', ['es-MX'])).toBe('en');
    expect(resolveEffectiveLocale('es', ['en-US'])).toBe('es');
    expect(getLocaleDirection('en')).toBe('ltr');
    expect(getLocaleDirection('es')).toBe('ltr');
    expect(getLocaleDirection('ar-SA')).toBe('rtl');
    expect(getLocaleDirection('he')).toBe('rtl');
  });

  it('pseudo-localizes strings while preserving interpolation placeholders', () => {
    const out = pseudoLocalize('Hello {{name}}, {{count}} books');
    expect(out).toContain('{{name}}');
    expect(out).toContain('{{count}}');
    expect(out.startsWith('[!! ')).toBe(true);
    expect(out.endsWith('!!]')).toBe(true);
    expect(out).not.toContain('Hello');
  });

  it('switches between en, es, and pseudo and applies document lang/dir', async () => {
    const fakeDoc = { documentElement: { lang: 'en', dir: 'ltr' } as HTMLElement };

    await setAppUiLocale('es');
    applyDocumentLocale(getActiveResolvedLocale(), fakeDoc);
    expect(getActiveUiLocalePreference()).toBe('es');
    expect(getActiveResolvedLocale()).toBe('es');
    expect(i18n.t('nav:items.settings')).toBe('Ajustes');
    expect(i18n.t('settings:title')).toBe('Ajustes');
    expect(fakeDoc.documentElement.lang).toBe('es');
    expect(fakeDoc.documentElement.dir).toBe('ltr');

    await setAppUiLocale('pseudo');
    expect(getActiveUiLocalePreference()).toBe('pseudo');
    expect(getActiveResolvedLocale()).toBe('en');
    expect(i18n.t('nav:items.settings')).toMatch(/^\[!! .*!!\]$/);

    await setAppUiLocale('en');
    applyDocumentLocale(getActiveResolvedLocale(), fakeDoc);
    expect(i18n.t('nav:items.settings')).toBe('Settings');
    expect(fakeDoc.documentElement.lang).toBe('en');
    expect(fakeDoc.documentElement.dir).toBe('ltr');
  });

  it('keeps naturalCompare working across locale changes', async () => {
    await setAppUiLocale('es');
    expect(naturalCompare('Book 2', 'Book 10')).toBeLessThan(0);
    await setAppUiLocale('en');
    expect(naturalCompare('Book 2', 'Book 10')).toBeLessThan(0);
  });

  it('localizes structured server error codes with English fallback', async () => {
    await setAppUiLocale('es');
    expect(localizeServerError('NOT_FOUND', 'Not found')).toBe(
      'No se encontró el elemento solicitado.'
    );
    expect(localizeServerError('UNKNOWN_CODE', 'Raw fallback')).toBe('Raw fallback');
  });

  it('exposes ebook reader keys and omits stale languageEnglish/languageSpanish keys', () => {
    expect(i18n.t('book:reader.settingsTitle')).toBe('Reader Settings');
    expect(i18n.t('book:reader.switchEbookCountTitle', { count: 3 })).toBe(
      'Switch ebook (3 files)'
    );
    expect(i18n.t('book:reader.chapterPageProgress', { current: 2, total: 9 })).toBe('Page 2 of 9');
    expect(i18n.exists('settings:display.languageEnglish')).toBe(false);
    expect(i18n.exists('settings:display.languageSpanish')).toBe(false);
  });

  it('resolves CLDR plural suffixes including optional few/many forms', async () => {
    const ns = '__plural_test__';
    i18n.addResourceBundle(
      'ru',
      ns,
      {
        item_one: '{{count}} один',
        item_few: '{{count}} несколько',
        item_many: '{{count}} много',
        item_other: '{{count}} другое',
      },
      true,
      true
    );
    try {
      await setAppUiLocale('ru');
      expect(i18n.t(`${ns}:item` as never, { count: 1 } as never) as unknown).toBe('1 один');
      expect(i18n.t(`${ns}:item` as never, { count: 2 } as never) as unknown).toBe('2 несколько');
      expect(i18n.t(`${ns}:item` as never, { count: 5 } as never) as unknown).toBe('5 много');
    } finally {
      i18n.removeResourceBundle('ru', ns);
    }
  });
});

describe('i18n test preload guards', () => {
  it('throws on missing translation keys without an explicit defaultValue', () => {
    expect(() => i18n.t('common:__nonexistent_test_key__' as never)).toThrow(
      'Missing i18n translation key in test'
    );
    const fallbackResult: unknown = i18n.t(
      'common:__nonexistent_test_key__' as never,
      { defaultValue: 'Explicit fallback' } as never
    );
    expect(fallbackResult).toBe('Explicit fallback');
  });

  it('switches locale without a local afterEach', async () => {
    await setAppUiLocale('es');
    expect(getActiveResolvedLocale()).toBe('es');
  });

  it('resets locale back to en automatically via preload afterEach', () => {
    expect(getActiveUiLocalePreference()).toBe('en');
    expect(getActiveResolvedLocale()).toBe('en');
    expect(i18n.language).toBe('en');
    expect(i18n.t('nav:items.settings')).toBe('Settings');
  });
});
