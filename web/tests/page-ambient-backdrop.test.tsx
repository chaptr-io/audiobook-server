import { describe, expect, it } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { PageAmbientBackdropView } from '../src/components/layout/PageAmbientBackdrop';
import { Sidebar } from '../src/components/layout/Sidebar';

describe('PageAmbientBackdropView', () => {
  it('renders full-bleed overlapping washes without narrow desktop max-w caps', () => {
    const html = renderToStaticMarkup(
      <PageAmbientBackdropView
        coverSrc="/api/books/1/cover"
        enabled={true}
        intensity={100}
        size={75}
        position={25}
      />
    );

    expect(html).toContain('data-testid="page-ambient-backdrop"');
    expect(html).toContain('data-testid="page-ambient-wash-primary"');
    expect(html).toContain('data-testid="page-ambient-wash-secondary"');
    expect(html).toContain('data-testid="page-ambient-wash-accent"');

    // Washes must scale across wide desktop viewports instead of capping at 780-960px.
    expect(html).not.toMatch(/max-w-\[\d+px\]/);

    // Vertical scaling via scaleY keeps horizontal full-bleed intact when size < 100%.
    expect(html).toContain('transform:translateY(40px) scaleY(0.75)');
    expect(html).not.toContain('scale(0.75)');

    // Uses a theme-bg bottom fade overlay without forcing a GPU-tiled layer, opacity transition,
    // or CSS mask-image (prevents Chromium/WebView partial-damage tile tearing during nav clicks).
    expect(html).toContain('data-testid="page-ambient-fade"');
    expect(html).toContain('var(--theme-bg-rgb, 12 10 9)');
    expect(html).not.toContain('mask-image');
    expect(html).not.toContain('translateZ(0)');
    expect(html).not.toContain('backface-visibility:hidden');
    expect(html).not.toContain('transition-[background,opacity]');
    expect(html).not.toContain('transition-opacity');
  });

  it('omits wash transform at default size and position to avoid nested composited layers', () => {
    const html = renderToStaticMarkup(
      <PageAmbientBackdropView
        coverSrc="/api/books/1/cover"
        enabled={true}
        intensity={100}
        size={100}
        position={0}
      />
    );

    expect(html).toContain('data-testid="page-ambient-washes"');
    expect(html).not.toContain('translateY(');
    expect(html).not.toContain('scaleY(');
  });

  it('omits the ambient backdrop washes when disabled and renders no top header scroll scrim', () => {
    const html = renderToStaticMarkup(
      <PageAmbientBackdropView coverSrc="/api/books/1/cover" enabled={false} />
    );

    expect(html).not.toContain('data-testid="page-ambient-backdrop"');
    expect(html).not.toContain('data-testid="page-header-scroll-scrim"');
  });

  it('renders precomputed palettes synchronously on first render with data-active="true"', () => {
    const html = renderToStaticMarkup(
      <PageAmbientBackdropView
        coverSrc="/api/books/1/cover?v=abc"
        precomputedPalette={{
          primary: [42, 110, 160],
          secondary: [30, 75, 115],
          accent: [64, 132, 185],
          glow: [85, 155, 210],
        }}
        enabled={true}
        intensity={100}
      />
    );

    expect(html).toContain('data-active="true"');
    expect(html).toContain('rgba(42, 110, 160, 0.56)');
    expect(html).toContain('rgba(30, 75, 115, 0.46)');
    expect(html).toContain('rgba(64, 132, 185, 0.34)');
    expect(html).not.toContain('transition-opacity');
  });
});

describe('Sidebar desktop ambient continuity', () => {
  it('uses a transparent desktop sidebar background so the top ambient glow has no hard seam', () => {
    const prevWindow = globalThis.window;
    const fakeMatchMedia = () => ({
      matches: true,
      media: '(min-width: 768px)',
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    });
    if (prevWindow) {
      const prevMatchMedia = prevWindow.matchMedia;
      prevWindow.matchMedia = fakeMatchMedia as unknown as typeof window.matchMedia;
      try {
        const html = renderToStaticMarkup(
          <MemoryRouter initialEntries={['/library']}>
            <Sidebar
              activeLibraryId="lib-1"
              collapsed={false}
              isAdmin={false}
              showDownloads={false}
              counts={{
                books: 10,
                series: 2,
                authors: 3,
                narrators: 4,
                collections: 1,
                downloads: 0,
                inbox: 0,
                issues: 0,
                recycleBin: 0,
              }}
              onToggleCollapse={() => {}}
            />
          </MemoryRouter>
        );
        expect(html).toContain('<aside');
        expect(html).toContain('bg-transparent');
        expect(html).not.toContain('bg-stone-950/80');
      } finally {
        prevWindow.matchMedia = prevMatchMedia;
      }
    } else {
      (globalThis as unknown as { window: { matchMedia: typeof fakeMatchMedia } }).window = {
        matchMedia: fakeMatchMedia,
      };
      try {
        const html = renderToStaticMarkup(
          <MemoryRouter initialEntries={['/library']}>
            <Sidebar
              activeLibraryId="lib-1"
              collapsed={false}
              isAdmin={false}
              showDownloads={false}
              counts={{
                books: 10,
                series: 2,
                authors: 3,
                narrators: 4,
                collections: 1,
                downloads: 0,
                inbox: 0,
                issues: 0,
                recycleBin: 0,
              }}
              onToggleCollapse={() => {}}
            />
          </MemoryRouter>
        );
        expect(html).toContain('<aside');
        expect(html).toContain('bg-transparent');
        expect(html).not.toContain('bg-stone-950/80');
      } finally {
        delete (globalThis as unknown as { window?: unknown }).window;
      }
    }
  });
});
