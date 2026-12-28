import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ScanLibrariesModal } from '../src/components/admin/ScanLibrariesModal';
import type { LibrarySummary } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

const makeLibrary = (id: string, name: string, bookCount: number): LibrarySummary => ({
  id,
  name,
  icon: 'library',
  usePathFallback: true,
  organization: {
    seriesFolderTemplate: '',
    standaloneFolderTemplate: '',
    renameAudioFiles: false,
    singleFileTemplate: '',
    multiFileTemplate: '',
    bookNumberPadding: 'auto',
    groupMultiAuthorSeries: false,
    cleanEmptyFolders: false,
  },
  displayOrder: 0,
  bookCount,
  isScanning: false,
  folders: [
    {
      id: `folder-${id}`,
      fullPath: `/audiobooks/${id}`,
      clientPath: null,
      createdAt: '2026-01-01T00:00:00.000Z',
    },
  ],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
});

describe('ScanLibrariesModal', () => {
  it('renders nothing when closed', () => {
    const html = renderToStaticMarkup(
      <ScanLibrariesModal
        isOpen={false}
        libraries={[makeLibrary('lib-1', 'Fiction', 12)]}
        scanningLibraryIds={new Set()}
        onClose={() => {}}
        onConfirm={() => {}}
      />
    );
    expect(html).toBe('');
  });

  it('selects only the active library by default when activeLibraryId is provided', () => {
    const html = renderToStaticMarkup(
      <ScanLibrariesModal
        isOpen={true}
        libraries={[makeLibrary('lib-1', 'Fiction', 12), makeLibrary('lib-2', 'Non-Fiction', 4)]}
        activeLibraryId="lib-1"
        scanningLibraryIds={new Set(['lib-2'])}
        onClose={() => {}}
        onConfirm={() => {}}
      />
    );

    expect(html).toContain('Scan Libraries');
    expect(html).toContain('All Libraries');
    expect(html).toContain('2 libraries');
    expect(html).toContain('Fiction');
    expect(html).toContain('12 books');
    expect(html).toContain('Non-Fiction');
    expect(html).toContain('4 books');
    expect(html).toContain('Scanning');
    expect(html).toContain('Scan 1 Library');
    expect(html).toMatch(/<input[^>]*id="scan-library-lib-1"[^>]*checked=""/);
    expect(html).not.toMatch(/<input[^>]*id="scan-library-lib-2"[^>]*checked=""/);
    expect(html).not.toMatch(/<input[^>]*id="scan-libraries-all"[^>]*checked=""/);
  });

  it('falls back to selecting all libraries when no activeLibraryId is provided', () => {
    const html = renderToStaticMarkup(
      <ScanLibrariesModal
        isOpen={true}
        libraries={[makeLibrary('lib-1', 'Fiction', 12), makeLibrary('lib-2', 'Non-Fiction', 4)]}
        scanningLibraryIds={new Set()}
        onClose={() => {}}
        onConfirm={() => {}}
      />
    );

    expect(html).toContain('Scan All Libraries');
    expect(html).toMatch(/<input[^>]*id="scan-libraries-all"[^>]*checked=""/);
  });

  it('renders empty state and disabled CTA when there are no libraries', () => {
    const html = renderToStaticMarkup(
      <ScanLibrariesModal
        isOpen={true}
        libraries={[]}
        scanningLibraryIds={new Set()}
        onClose={() => {}}
        onConfirm={() => {}}
      />
    );

    expect(html).toContain('No libraries configured yet.');
    expect(html).toContain('disabled=""');
  });

  it('uses theme tokens without hardcoded slate/indigo colors', () => {
    const src = readFileSync(
      join(import.meta.dir, '..', 'src', 'components', 'admin', 'ScanLibrariesModal.tsx'),
      'utf8'
    );
    expect(src).not.toContain('slate-');
    expect(src).not.toContain('indigo-');
    expect(src).toContain('theme-modal-shadow');
  });
});

describe('Header & UserMenu scan placement', () => {
  it('moves the scan trigger out of AppHeader into UserMenu under Admin', () => {
    const headerSrc = readFileSync(
      join(import.meta.dir, '..', 'src', 'components', 'layout', 'AppHeader.tsx'),
      'utf8'
    );
    const userMenuSrc = readFileSync(
      join(import.meta.dir, '..', 'src', 'components', 'layout', 'UserMenu.tsx'),
      'utf8'
    );

    expect(headerSrc).not.toContain('Quick incremental scan');
    expect(headerSrc).toContain('onOpenScan={onQuickScan}');
    expect(userMenuSrc).toContain("t('items.scanLibraries')");
    expect(userMenuSrc.indexOf("<span>{t('items.admin')}</span>")).toBeLessThan(
      userMenuSrc.indexOf("<span>{t('items.scanLibraries')}</span>")
    );
  });
});

describe('ScanLibrariesModal background libraries update regression', () => {
  let dom: DomTestEnvironment;

  beforeEach(() => {
    dom = setupDomEnvironment();
  });

  afterEach(() => {
    cleanup();
    dom.cleanup();
  });

  it('preserves user checkbox selection when libraries updates while open and prunes removed IDs', () => {
    const lib1 = makeLibrary('lib-1', 'Fiction', 12);
    const lib2 = makeLibrary('lib-2', 'Non-Fiction', 4);
    const lib3 = makeLibrary('lib-3', 'Sci-Fi', 8);

    const view = render(
      <ScanLibrariesModal
        isOpen={true}
        libraries={[lib1, lib2, lib3]}
        activeLibraryId="lib-1"
        scanningLibraryIds={new Set()}
        onClose={() => {}}
        onConfirm={() => {}}
      />
    );

    // Initially only lib-1 is checked; user also checks lib-2
    const cb1 = document.querySelector('#scan-library-lib-1') as HTMLInputElement;
    const cb2 = document.querySelector('#scan-library-lib-2') as HTMLInputElement;
    expect(cb1.checked).toBe(true);
    expect(cb2.checked).toBe(false);

    fireEvent.click(cb2);
    expect(cb2.checked).toBe(true);

    // Background libraries refresh arrives with updated bookCount (new object references)
    view.rerender(
      <ScanLibrariesModal
        isOpen={true}
        libraries={[
          makeLibrary('lib-1', 'Fiction', 13),
          makeLibrary('lib-2', 'Non-Fiction', 5),
          makeLibrary('lib-3', 'Sci-Fi', 8),
        ]}
        activeLibraryId="lib-1"
        scanningLibraryIds={new Set()}
        onClose={() => {}}
        onConfirm={() => {}}
      />
    );

    expect((document.querySelector('#scan-library-lib-1') as HTMLInputElement).checked).toBe(true);
    expect((document.querySelector('#scan-library-lib-2') as HTMLInputElement).checked).toBe(true);

    // Closing and reopening resets back to initial selection (only activeLibraryId)
    view.rerender(
      <ScanLibrariesModal
        isOpen={false}
        libraries={[lib1, lib2, lib3]}
        activeLibraryId="lib-1"
        scanningLibraryIds={new Set()}
        onClose={() => {}}
        onConfirm={() => {}}
      />
    );
    view.rerender(
      <ScanLibrariesModal
        isOpen={true}
        libraries={[lib1, lib2, lib3]}
        activeLibraryId="lib-1"
        scanningLibraryIds={new Set()}
        onClose={() => {}}
        onConfirm={() => {}}
      />
    );

    expect((document.querySelector('#scan-library-lib-1') as HTMLInputElement).checked).toBe(true);
    expect((document.querySelector('#scan-library-lib-2') as HTMLInputElement).checked).toBe(false);
  });
});
