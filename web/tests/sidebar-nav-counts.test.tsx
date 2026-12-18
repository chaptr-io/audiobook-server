import { describe, expect, it } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { NAV_COUNT_KEYS, Sidebar, type SidebarCounts } from '../src/components/layout/Sidebar';

const SAMPLE_COUNTS: SidebarCounts = {
  books: 42,
  series: 5,
  authors: 17,
  downloads: 3,
  inbox: 4,
  issues: 2,
};

function withMatchMedia<T>(matches: boolean, fn: () => T): T {
  const prevWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = {
    ...(typeof prevWindow === 'object' && prevWindow !== null ? prevWindow : {}),
    matchMedia: () => ({
      matches,
      addEventListener() {},
      removeEventListener() {},
    }),
  };
  try {
    return fn();
  } finally {
    if (prevWindow === undefined) {
      Reflect.deleteProperty(globalThis, 'window');
    } else {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
  }
}

function withDesktopMatchMedia<T>(fn: () => T): T {
  return withMatchMedia(true, fn);
}

function getAnchorByHref(html: string, href: string): string {
  const escapedHref = href.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = html.match(new RegExp(`<a\\b[^>]*href="${escapedHref}"[^>]*>[\\s\\S]*?<\\/a>`));
  expect(match).not.toBeNull();
  return match?.[0] ?? '';
}

describe('Sidebar navigation counts', () => {
  it('omits narrators from NAV_COUNT_KEYS while preserving other counted nav items', () => {
    expect(NAV_COUNT_KEYS.narrators).toBeUndefined();
    expect(NAV_COUNT_KEYS).toEqual({
      library: 'books',
      authors: 'authors',
      downloads: 'downloads',
      inbox: 'inbox',
    });
  });

  it('renders expanded desktop sidebar without a count badge on Narrators', () => {
    const html = withDesktopMatchMedia(() =>
      renderToStaticMarkup(
        <MemoryRouter initialEntries={['/library/lib-1/books']}>
          <Sidebar
            activeLibraryId="lib-1"
            collapsed={false}
            isAdmin={true}
            showDownloads={true}
            counts={SAMPLE_COUNTS}
            onToggleCollapse={() => {}}
          />
        </MemoryRouter>
      )
    );

    const narratorsLink = getAnchorByHref(html, '/library/lib-1/narrators');
    expect(narratorsLink).toContain('Narrators');
    expect(narratorsLink).not.toContain('rounded-full');

    const libraryLink = getAnchorByHref(html, '/library/lib-1/books');
    expect(libraryLink).toContain('Library');
    expect(libraryLink).toContain('42');

    const authorsLink = getAnchorByHref(html, '/library/lib-1/authors');
    expect(authorsLink).toContain('Authors');
    expect(authorsLink).toContain('17');

    const downloadsLink = getAnchorByHref(html, '/downloads');
    expect(downloadsLink).toContain('Downloads');
    expect(downloadsLink).toContain('3');

    const inboxLink = getAnchorByHref(html, '/inbox');
    expect(inboxLink).toContain('Inbox');
    expect(inboxLink).toContain('4');
  });

  it('omits the count from the collapsed Narrators tooltip while keeping counts on other tooltips', () => {
    const html = withDesktopMatchMedia(() =>
      renderToStaticMarkup(
        <MemoryRouter initialEntries={['/library/lib-1/books']}>
          <Sidebar
            activeLibraryId="lib-1"
            collapsed={true}
            isAdmin={true}
            showDownloads={true}
            counts={SAMPLE_COUNTS}
            onToggleCollapse={() => {}}
          />
        </MemoryRouter>
      )
    );

    const narratorsLink = getAnchorByHref(html, '/library/lib-1/narrators');
    expect(narratorsLink).toContain('title="Narrators"');

    const libraryLink = getAnchorByHref(html, '/library/lib-1/books');
    expect(libraryLink).toContain('title="Library (42)"');

    const authorsLink = getAnchorByHref(html, '/library/lib-1/authors');
    expect(authorsLink).toContain('title="Authors (17)"');
  });

  it('keeps the desktop collapse button above the fixed player bar', () => {
    const html = withDesktopMatchMedia(() =>
      renderToStaticMarkup(
        <MemoryRouter initialEntries={['/library/lib-1/books']}>
          <Sidebar
            activeLibraryId="lib-1"
            collapsed={false}
            isAdmin={true}
            showDownloads={true}
            counts={SAMPLE_COUNTS}
            onToggleCollapse={() => {}}
          />
        </MemoryRouter>
      )
    );

    expect(html).toContain(
      'h-[calc(100dvh-var(--app-header-height,65px)-var(--app-player-height,0px))]'
    );
    expect(html).toMatch(/<nav[^>]*class="[^"]*min-h-0 flex-1[^"]*overflow-y-auto[^"]*"/);
    expect(html).toMatch(
      /<button[^>]*aria-label="Collapse sidebar"[^>]*class="[^"]*shrink-0[^"]*"/
    );
  });

  it('keeps the mobile dock backdrop, player slot, and bottom nav inside a single fixed container', () => {
    const html = withMatchMedia(false, () =>
      renderToStaticMarkup(
        <MemoryRouter initialEntries={['/library/lib-1/home']}>
          <Sidebar
            activeLibraryId="lib-1"
            collapsed={false}
            isAdmin={true}
            showDownloads={true}
            counts={SAMPLE_COUNTS}
            onToggleCollapse={() => {}}
          />
        </MemoryRouter>
      )
    );

    expect(html).toMatch(
      /<div[^>]*data-mobile-dock="true"[^>]*class="[^"]*fixed inset-x-0 bottom-0[^"]*"/
    );
    expect(html).toMatch(
      /<div[^>]*data-mobile-dock-backdrop="true"[^>]*class="[^"]*absolute inset-0[^"]*"/
    );
    expect(html).not.toMatch(/<div[^>]*data-mobile-dock-backdrop="true"[^>]*class="[^"]*fixed/);
    expect(html).toMatch(/<div[^>]*data-mobile-player-dock="true"[^>]*class="[^"]*relative/);
    expect(html).not.toMatch(/<div[^>]*data-mobile-player-dock="true"[^>]*class="[^"]*fixed/);
    expect(html).toMatch(/<nav[^>]*data-mobile-bottom-nav="true"[^>]*class="[^"]*relative/);
    expect(html).not.toMatch(/<nav[^>]*data-mobile-bottom-nav="true"[^>]*class="[^"]*fixed/);
  });
});
