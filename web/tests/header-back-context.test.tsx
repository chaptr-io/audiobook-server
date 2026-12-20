import { describe, expect, it } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { AppHeader, type AppHeaderProps } from '../src/components/layout/AppHeader';
import { HeaderBackProvider } from '../src/context/HeaderBackContext';

function createHeaderProps(): AppHeaderProps {
  return {
    homePath: '/libraries/lib-1',
    pathname: '/libraries/lib-1/books/book-1',
    liveConnected: true,
    libraries: [],
    activeLibrary: null,
    books: [],
    seriesList: [],
    authorsList: [],
    narratorsList: [],
    coverVersions: {},
    isAdmin: true,
    scanningLibraryIds: new Set(),
    onSelectLibrary: () => {},
    onManageLibraries: () => {},
    onAddLibrary: () => {},
    showMobileSearch: false,
    onOpenMobileSearch: () => {},
    onCloseMobileSearch: () => {},
    nativeAppVersion: null,
    hasWebUpdate: false,
    hasAndroidUpdate: false,
    hasAnyAppUpdate: false,
    androidApkVersion: null,
    latestWebVersion: null,
    quickScanning: false,
    onQuickScan: () => {},
    user: null,
    switchableAccounts: [],
    onSwitchAccount: () => {},
    onAddAccount: () => {},
    onRemoveSavedAccount: () => {},
    onOpenAdmin: () => {},
    onOpenChangelog: () => {},
    onOpenSettings: () => {},
    onOpenThemes: () => {},
    onLogout: () => {},
  };
}

describe('AppHeader home-to-back button behavior', () => {
  it('renders the Home link by default when no back action is registered', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <HeaderBackProvider>
          <AppHeader {...createHeaderProps()} />
        </HeaderBackProvider>
      </MemoryRouter>
    );

    expect(html).toContain('aria-label="Home"');
    expect(html).toContain('href="/libraries/lib-1"');
    expect(html).not.toContain('aria-label="Back to Authors"');
  });

  it('morphs the upper-left Home icon into a Back Link when a `to` back action is registered', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <HeaderBackProvider
          initialBack={{ to: '/libraries/lib-1/authors', label: 'Back to Authors' }}
        >
          <AppHeader {...createHeaderProps()} />
        </HeaderBackProvider>
      </MemoryRouter>
    );

    expect(html).toContain('aria-label="Back to Authors"');
    expect(html).toContain('href="/libraries/lib-1/authors"');
    expect(html).not.toContain('aria-label="Home"');
  });

  it('renders a disabled Back button when an `onClick` back action is registered with disabled=true', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <HeaderBackProvider initialBack={{ onClick: () => {}, label: 'Back', disabled: true }}>
          <AppHeader {...createHeaderProps()} />
        </HeaderBackProvider>
      </MemoryRouter>
    );

    expect(html).toContain('<button');
    expect(html).toContain('aria-label="Back"');
    expect(html).toContain('disabled=""');
    expect(html).not.toContain('aria-label="Home"');
  });

  it('renders the library switcher without the brand title or live status dot', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <HeaderBackProvider>
          <AppHeader {...createHeaderProps()} />
        </HeaderBackProvider>
      </MemoryRouter>
    );

    expect(html).toContain('data-header-library-switcher="true"');
    expect(html).not.toContain('data-header-brand-details="true"');
    expect(html).not.toContain('Advanced Audiobook Server');
    expect(html).not.toContain('Live sync connected');
  });
});
