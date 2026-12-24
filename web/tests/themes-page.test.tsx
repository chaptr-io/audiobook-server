import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { ChromeStyleControls } from '../src/components/settings/ChromeStyleControls';
import { ThemeStyleControls } from '../src/components/settings/ThemeStyleControls';
import { applyChromeStyleDefaults, DEFAULT_THEME_STYLE } from '../src/lib/theme-style';
import { DEFAULT_VISUAL_THEME, makeCustomThemeId } from '../src/lib/themes';
import { ThemesPage } from '../src/pages/ThemesPage';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

describe('ThemesPage', () => {
  it('renders Appearance Sync, Surface & Style, and Color Theme with sync description', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/themes']}>
        <ThemesPage
          theme={DEFAULT_VISUAL_THEME}
          customThemes={[]}
          favoriteThemes={['oled-black']}
          themeStyle={{
            ...DEFAULT_THEME_STYLE,
            borders: 'subtle',
            shadows: 'dramatic',
            radius: 'sharp',
            ambientGlow: 100,
          }}
          appearanceSyncMode="local"
          remotePreferencesSnapshot={null}
          onUpdatePreferences={() => {}}
          onSetAppearanceSyncMode={() => {}}
        />
      </MemoryRouter>
    );

    expect(html).toContain('Appearance Sync');
    expect(html).toContain('This device only');
    expect(html).toContain('Surface &amp; Style');
    expect(html).toContain('Chrome Style');
    expect(html).toContain('Color Theme');
    expect(html.indexOf('Appearance Sync')).toBeLessThan(html.indexOf('Color Theme'));
    expect(html.indexOf('Color Theme')).toBeLessThan(html.indexOf('Chrome Style'));
    expect(html.indexOf('Chrome Style')).toBeLessThan(html.indexOf('Surface &amp; Style'));
    expect(html).toContain(
      'Cozy charcoal stone with warm amber accents. Theme and style are saved locally on this device; favorites and custom themes sync across your account.'
    );
    expect(html).not.toContain('Subtle borders');
    expect(html).not.toContain('Dramatic shadows');
    expect(html).not.toContain('Sharp corners');
    expect(html).toContain('Warm Stone');
    expect(html).not.toContain('aria-label="Unlock Surface &amp; Style"');
    expect(html).not.toContain('aria-label="Unlock Color Theme"');
    expect(html).toContain('aria-expanded="false"');
  });

  it('renders Glass, Classic Translucent, Classic Solid, and Classic Hidden preset buttons in ChromeStyleControls', () => {
    const glassHtml = renderToStaticMarkup(
      <ChromeStyleControls idPrefix="test" value={DEFAULT_THEME_STYLE} onChange={() => {}} />
    );
    expect(glassHtml).toContain('Glass');
    expect(glassHtml).toContain('Classic Translucent');
    expect(glassHtml).toContain('Classic Solid');
    expect(glassHtml).toContain('Classic Hidden');
    expect(glassHtml).not.toContain('Glass Defaults');
    expect(glassHtml).not.toContain('Classic Solid Defaults');
    expect(glassHtml).not.toContain('Classic Hidden Defaults');

    const classicHiddenHtml = renderToStaticMarkup(
      <ChromeStyleControls
        idPrefix="test"
        value={applyChromeStyleDefaults(DEFAULT_THEME_STYLE, 'classic-hidden')}
        onChange={() => {}}
      />
    );
    expect(classicHiddenHtml).toContain('Classic Translucent');
    expect(classicHiddenHtml).toContain('Classic Solid');
    expect(classicHiddenHtml).toContain('Classic Hidden');
  });

  it('renders master Borders and Shadows cards with collapsible Customize per component drawers and Reset state', () => {
    const defaultHtml = renderToStaticMarkup(
      <ThemeStyleControls
        idPrefix="test-default"
        value={DEFAULT_THEME_STYLE}
        accentHex="#fbbf24"
        onChange={() => {}}
      />
    );
    expect(defaultHtml).toContain('Borders');
    expect(defaultHtml).toContain('Shadows');
    expect(defaultHtml.match(/Customize per component/g)?.length).toBe(2);
    expect(
      defaultHtml.match(/aria-expanded="false"[^>]*>[\s\S]*?Customize per component/g)?.length
    ).toBe(2);
    expect(defaultHtml).toContain('Standard');
    expect(defaultHtml).not.toContain('title="Reset borders to default"');
    expect(defaultHtml).not.toContain('title="Reset shadows to default"');
    expect(defaultHtml).not.toContain('customized</span>');
    expect(defaultHtml).toMatch(/aria-checked="true"[^>]*>Subtle<\/button>/);

    const customHtml = renderToStaticMarkup(
      <ThemeStyleControls
        idPrefix="test-custom"
        value={{
          ...DEFAULT_THEME_STYLE,
          borderOverrides: {
            cards: 'none',
            headers: 'subtle',
          },
          shadowOverrides: {
            cards: { shadows: 'dramatic', shadowStrength: 165 },
            modals: { shadowTint: 'accent' },
          },
        }}
        accentHex="#fbbf24"
        onChange={() => {}}
      />
    );
    expect(customHtml).toContain('title="Reset borders to default"');
    expect(customHtml).toContain('title="Reset shadows to default"');
    expect(customHtml.match(/>Custom<\/span>/g)?.length).toBe(2);
    expect(customHtml.match(/2 customized/g)?.length).toBe(2);

    const standardHtml = renderToStaticMarkup(
      <ThemeStyleControls
        idPrefix="test-standard"
        value={{
          ...DEFAULT_THEME_STYLE,
          borders: 'default',
          borderStrength: 100,
          borderOverrides: {},
          shadows: 'default',
          shadowStrength: 100,
          shadowOverrides: {},
        }}
        accentHex="#fbbf24"
        onChange={() => {}}
      />
    );
    expect(standardHtml).toContain('title="Reset borders to default"');
    expect(standardHtml).toContain('title="Reset shadows to default"');
    expect(standardHtml).toContain('>Standard</span>');
  });
});

describe('ThemesPage custom theme editor regressions', () => {
  let dom: DomTestEnvironment;

  beforeEach(() => {
    dom = setupDomEnvironment();
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    window.localStorage.clear();
    dom.cleanup();
  });

  it('preserves accentSecondary in custom theme draft and avoids clobbering customNameDraft mid-typing', () => {
    const customTheme = {
      id: 'my-custom',
      name: 'My Theme',
      mode: 'dark' as const,
      bg: '#111111',
      surface: '#222222',
      border: '#333333',
      text: '#eeeeee',
      muted: '#999999',
      accent: '#fbbf24',
      accentSecondary: '#38bdf8',
    };

    const patches: Array<Record<string, unknown>> = [];
    const renderPage = (themes = [customTheme]) => (
      <MemoryRouter initialEntries={['/themes?tab=custom']}>
        <ThemesPage
          theme={makeCustomThemeId('my-custom')}
          customThemes={themes}
          themeStyle={DEFAULT_THEME_STYLE}
          appearanceSyncMode="local"
          remotePreferencesSnapshot={null}
          onUpdatePreferences={(patch) => patches.push(patch as Record<string, unknown>)}
          onSetAppearanceSyncMode={() => {}}
        />
      </MemoryRouter>
    );

    const view = render(renderPage());
    // Open the Color Theme SettingsPanel
    fireEvent.click(view.getByRole('button', { name: /Color Theme/i }));

    // Secondary accent value should be preserved in the editor (not reset to "Auto")
    expect(view.getByText('#38bdf8')).toBeTruthy();

    // Typing a trailing space in the theme name should not be clobbered on prop re-sync
    const nameInput = view.getByLabelText('Theme name') as HTMLInputElement;
    fireEvent.change(nameInput, { target: { value: 'My Theme ' } });
    expect(nameInput.value).toBe('My Theme ');

    view.rerender(renderPage([{ ...customTheme }]));
    expect(nameInput.value).toBe('My Theme ');

    // Clicking Dark/Light mode saves immediately and preserves accentSecondary
    fireEvent.click(view.getByRole('button', { name: 'light' }));
    const lastPatch = patches[patches.length - 1] as {
      customThemes?: Array<{ accentSecondary?: string }>;
    };
    expect(lastPatch?.customThemes?.[0]?.accentSecondary).toBe('#38bdf8');
  });
});
