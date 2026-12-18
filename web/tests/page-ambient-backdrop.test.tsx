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
  });

  it('omits the ambient backdrop washes when disabled and renders no top header scroll scrim', () => {
    const html = renderToStaticMarkup(
      <PageAmbientBackdropView coverSrc="/api/books/1/cover" enabled={false} />
    );

    expect(html).not.toContain('data-testid="page-ambient-backdrop"');
    expect(html).not.toContain('data-testid="page-header-scroll-scrim"');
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
