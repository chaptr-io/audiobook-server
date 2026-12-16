import { describe, expect, it } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { DEFAULT_THEME_STYLE } from '../src/lib/theme-style';
import { DEFAULT_VISUAL_THEME } from '../src/lib/themes';
import { ThemesPage } from '../src/pages/ThemesPage';

describe('ThemesPage', () => {
  it('renders Surface & Style without a summary pill and clarifies local theme vs account favorites', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/themes']}>
        <ThemesPage
          theme={DEFAULT_VISUAL_THEME}
          customThemes={[]}
          favoriteThemes={['oled-black']}
          themeStyle={{
            ...DEFAULT_THEME_STYLE,
            borderIntensity: 'subtle',
            shadowDepth: 'dramatic',
            cornerRadius: 'sharp',
            ambientGlow: true,
          }}
          onUpdatePreferences={() => {}}
        />
      </MemoryRouter>
    );

    expect(html).toContain('Surface &amp; Style');
    expect(html).toContain('Color Theme');
    expect(html).toContain(
      'Cozy charcoal stone with warm amber accents. Selected theme is saved locally on this device; favorites and custom themes sync across your account.'
    );
    expect(html).not.toContain('Subtle borders');
    expect(html).not.toContain('Dramatic shadows');
    expect(html).not.toContain('Sharp corners');
    expect(html).toContain('Warm Stone');
    expect(html).not.toContain('aria-label="Unlock Surface &amp; Style"');
    expect(html).not.toContain('aria-label="Unlock Color Theme"');
    expect(html).toContain('aria-expanded="false"');
  });
});
