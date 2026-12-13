import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { ScanLibrariesModal } from '../src/components/admin/ScanLibrariesModal';
import type { LibrarySummary } from '../src/types/api';

const makeLibrary = (id: string, name: string, bookCount: number): LibrarySummary => ({
  id,
  name,
  rootPath: `/audiobooks/${id}`,
  bookCount,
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
    expect(userMenuSrc).toContain('Scan Libraries');
    expect(userMenuSrc.indexOf('<span>Admin</span>')).toBeLessThan(
      userMenuSrc.indexOf('<span>Scan Libraries</span>')
    );
  });
});
