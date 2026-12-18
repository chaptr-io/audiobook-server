import { describe, expect, it } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { ChromeStyleControls } from '../src/components/settings/ChromeStyleControls';
import { applyChromeStyleDefaults, DEFAULT_THEME_STYLE } from '../src/lib/theme-style';
import { DEFAULT_VISUAL_THEME } from '../src/lib/themes';
import { ThemesPage } from '../src/pages/ThemesPage';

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
});
