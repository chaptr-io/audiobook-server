import { describe, expect, it } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { DEFAULT_THEME_STYLE } from '../src/lib/theme-style';
import { DEFAULT_VISUAL_THEME } from '../src/lib/themes';
import { ThemesPage } from '../src/pages/ThemesPage';

describe('ThemesPage', () => {
  it('renders Surface & Style without a summary pill and clarifies per-device-type sync', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/themes']}>
        <ThemesPage
          theme={DEFAULT_VISUAL_THEME}
          customThemes={[]}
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
      'True pitch-black canvas with crisp contrast. Synced per device type (web browsers sync together; Android devices sync together).'
    );
    expect(html).not.toContain('Subtle borders');
    expect(html).not.toContain('Dramatic shadows');
    expect(html).not.toContain('Sharp corners');
    expect(html).toContain('OLED Black');
    expect(html).toContain('aria-label="Unlock Surface &amp; Style"');
    expect(html).toContain('aria-label="Unlock Color Theme"');
    expect(html).toContain('aria-expanded="false"');
  });
});
