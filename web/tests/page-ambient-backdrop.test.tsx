import { describe, expect, it } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { PageAmbientBackdropView } from '../src/components/layout/PageAmbientBackdrop';
import { ThemeStyleControls } from '../src/components/settings/ThemeStyleControls';
import {
  DEFAULT_THEME_STYLE,
  getThemeStyleSummaryParts,
  isDefaultThemeStyle,
  normalizeThemeStyle,
  normalizeThemeStyleOverride,
  resolveEffectiveThemeStyle,
} from '../src/lib/theme-style';

describe('pageAmbientBackdrop theme style setting', () => {
  it('defaults to enabled and normalizes overrides cleanly', () => {
    expect(DEFAULT_THEME_STYLE.pageAmbientBackdrop).toBe(true);
    expect(DEFAULT_THEME_STYLE.pageAmbientIntensity).toBe(100);
    expect(DEFAULT_THEME_STYLE.pageAmbientSize).toBe(100);
    expect(DEFAULT_THEME_STYLE.pageAmbientPosition).toBe(0);
    expect(isDefaultThemeStyle({ ...DEFAULT_THEME_STYLE })).toBe(true);
    expect(isDefaultThemeStyle({ ...DEFAULT_THEME_STYLE, pageAmbientBackdrop: false })).toBe(false);
    expect(isDefaultThemeStyle({ ...DEFAULT_THEME_STYLE, pageAmbientIntensity: 140 })).toBe(false);

    expect(
      normalizeThemeStyleOverride({
        pageAmbientBackdrop: false,
        pageAmbientIntensity: 999,
        pageAmbientSize: 10,
        pageAmbientPosition: -250,
      })
    ).toEqual({
      pageAmbientBackdrop: false,
      pageAmbientIntensity: 200,
      pageAmbientSize: 50,
      pageAmbientPosition: -100,
    });
    expect(normalizeThemeStyleOverride({ pageAmbientBackdrop: 'yes' })).toBeUndefined();

    const merged = normalizeThemeStyle({ pageAmbientBackdrop: false });
    expect(merged.pageAmbientBackdrop).toBe(false);
    expect(getThemeStyleSummaryParts(merged)).toContain('No page glow');
    expect(getThemeStyleSummaryParts(DEFAULT_THEME_STYLE)).not.toContain('No page glow');

    const tuned = normalizeThemeStyle({
      pageAmbientIntensity: 150,
      pageAmbientSize: 130,
      pageAmbientPosition: 40,
    });
    expect(getThemeStyleSummaryParts(tuned)).toEqual([
      'Page glow 150%',
      'Glow size 130%',
      'Glow pos +40%',
    ]);

    const effective = resolveEffectiveThemeStyle(DEFAULT_THEME_STYLE, {
      pageAmbientBackdrop: false,
      pageAmbientIntensity: 125,
    });
    expect(effective.pageAmbientBackdrop).toBe(false);
    expect(effective.pageAmbientIntensity).toBe(125);
  });

  it('renders the Page top glow switch, reset, and Header glass controls in ThemeStyleControls', () => {
    const htmlOn = renderToStaticMarkup(
      <ThemeStyleControls value={DEFAULT_THEME_STYLE} onChange={() => {}} />
    );
    expect(htmlOn).toContain('Page top glow');
    expect(htmlOn).toContain('aria-label="Enable page top glow"');
    expect(htmlOn).toContain('aria-checked="true"');
    expect(htmlOn).toContain('Intensity');
    expect(htmlOn).toContain('Size');
    expect(htmlOn).toContain('Location');
    expect(htmlOn).toContain('Chrome style');
    expect(htmlOn).toContain('Glass');
    expect(htmlOn).toContain('Classic');
    expect(htmlOn).toContain('Fill opacity');
    expect(htmlOn).toContain('Blur');
    expect(htmlOn).toContain('Specular sheen');
    expect(htmlOn).toContain('Color boost');
    expect(htmlOn).toContain('Pill shape');
    expect(htmlOn).toContain('aria-label="What Shadows affects"');
    expect(htmlOn).not.toContain('title="Reset page top glow to default"');
    expect(htmlOn).not.toContain('title="Reset chrome style to default"');

    const htmlCustomized = renderToStaticMarkup(
      <ThemeStyleControls
        value={{
          ...DEFAULT_THEME_STYLE,
          borders: 'subtle',
          shadows: 'dramatic',
          radius: 'rounded',
          pageAmbientIntensity: 140,
          headerGlassOpacity: 30,
          surfaceEffect: 'paper-grain',
          chameleonMode: 'accent',
          circadianEnabled: true,
        }}
        onChange={() => {}}
      />
    );
    expect(htmlCustomized).toContain('title="Reset borders to default"');
    expect(htmlCustomized).toContain('title="Reset shadows to default"');
    expect(htmlCustomized).toContain('title="Reset corners to default"');
    expect(htmlCustomized).toContain('title="Reset page top glow to default"');
    expect(htmlCustomized).toContain('title="Reset chrome style to default"');
    expect(htmlCustomized).toContain('title="Reset surface effect to default"');
    expect(htmlCustomized).toContain('title="Reset cover-art adaptive to default"');
    expect(htmlCustomized).not.toContain('title="Reset circadian auto-switch to default"');
    expect(htmlCustomized).not.toContain('Live surface preview');
    expect(htmlCustomized).not.toContain('Reset style');

    const htmlOff = renderToStaticMarkup(
      <ThemeStyleControls
        value={{ ...DEFAULT_THEME_STYLE, pageAmbientBackdrop: false }}
        onChange={() => {}}
      />
    );
    expect(htmlOff).toContain('aria-checked="false"');
    expect(htmlOff).not.toContain('page top glow intensity');

    const htmlClassic = renderToStaticMarkup(
      <ThemeStyleControls
        value={{ ...DEFAULT_THEME_STYLE, chromeStyle: 'classic' }}
        onChange={() => {}}
      />
    );
    expect(htmlClassic).toContain('title="Reset chrome style to default"');
    expect(htmlClassic).not.toContain('Fill opacity');
    expect(htmlClassic).not.toContain('Specular sheen');
    expect(htmlClassic).not.toContain('Pill shape');
  });
});

describe('PageAmbientBackdropView', () => {
  it('omits the cover glow when disabled while keeping the compositor-synced scroll fade scrim', () => {
    const html = renderToStaticMarkup(
      <PageAmbientBackdropView coverSrc="/api/books/1/cover?size=thumb" enabled={false} />
    );
    expect(html).not.toContain('data-testid="page-ambient-backdrop"');
    expect(html).toContain('data-testid="page-header-scroll-scrim"');
    expect(html).toContain('page-header-scroll-scrim');
    expect(html).not.toContain('transition-opacity');
    expect(html).toContain('var(--page-scrim-scroll-progress, 0)');
  });

  it('renders an inert aria-hidden backdrop container when enabled', () => {
    const html = renderToStaticMarkup(<PageAmbientBackdropView coverSrc={null} enabled={true} />);
    expect(html).toContain('data-testid="page-ambient-backdrop"');
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('pointer-events-none');
    expect(html).toContain('data-active="false"');
  });
});
