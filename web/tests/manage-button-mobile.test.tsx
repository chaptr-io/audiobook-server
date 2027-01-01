import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  type SelectionBatchActions,
  SelectionManageMenu,
} from '../src/components/batch/SelectionManageMenu';
import { BookManageMenu } from '../src/components/library/BookManageMenu';
import { SeriesManageMenu } from '../src/components/library/SeriesManageMenu';
import { ToolbarMenu } from '../src/components/ui/ToolbarMenu';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

function createSelectionActions(selectedCount: number): SelectionBatchActions {
  return {
    selectedCount,
    visibleCount: 10,
    allVisibleSelected: false,
    allSelectedFinished: false,
    anySelectedHasProgress: true,
    isAdmin: true,
    busyAction: null,
    onSelectAllVisible: () => {},
    onClearSelection: () => {},
    onMarkFinished: () => {},
    onResetProgress: () => {},
    onOpenBatchEdit: () => {},
    onOpenBatchDelete: () => {},
    onOpenQuickMatch: () => {},
    onOpenManualMatch: () => {},
    onRefreshRatings: () => {},
    onOpenOrganize: () => {},
    onOpenConvert: () => {},
    onQuickEmbed: () => {},
    onRescan: () => {},
    onDownload: () => {},
  };
}

function getMenuItemTitles(menu: HTMLElement): string[] {
  return Array.from(
    menu.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemcheckbox"]')
  )
    .map((item) => {
      const titleEl = item.querySelector('span.min-w-0 > span:first-child') ?? item;
      return titleEl.textContent?.trim() ?? '';
    })
    .filter(Boolean);
}

describe('Manage button mobile icon-only collapse', () => {
  it('collapses ToolbarMenu label and chevron below sm by default', () => {
    const html = renderToStaticMarkup(
      <ToolbarMenu open={false} onOpenChange={() => {}}>
        <div />
      </ToolbarMenu>
    );

    expect(html).toContain('<span class="hidden sm:inline">Manage</span>');
    expect(html).toContain('hidden sm:inline h-3.5 w-3.5');
  });

  it('collapses BookManageMenu label and chevron below sm by default', () => {
    const html = renderToStaticMarkup(
      <BookManageMenu
        book={{ id: 'book-1', title: 'Short', missingAt: null }}
        isAdmin
        editing={false}
        onToggleEdit={() => {}}
        isQuickMatching={false}
        canCancelQuickMatch={false}
        isCancellingQuickMatch={false}
        onOpenMatchMetadata={() => {}}
        size="sm"
      />
    );

    expect(html).toContain('h-9 w-9 sm:w-auto sm:px-3');
    expect(html).toContain('<span class="hidden sm:inline">Manage</span>');
    expect(html).toContain('hidden sm:inline');
  });

  it('collapses SeriesManageMenu label and chevron below sm by default', () => {
    const html = renderToStaticMarkup(
      <SeriesManageMenu
        seriesId="series-1"
        seriesName="Short"
        bookCount={3}
        viewMode="grid"
        onViewModeChange={() => {}}
        cardSizePx={180}
        canShrinkCardSize
        canGrowCardSize
        onShrinkCardSize={() => {}}
        onGrowCardSize={() => {}}
        editing={false}
        isQuickMatching={false}
        isCancellingQuickMatch={false}
        protocolHandlerEnabled={false}
        distinctFolders={[]}
        copiedFolderPath={null}
        onOpenFolder={() => {}}
        onCopyFolderPath={() => {}}
      />
    );

    expect(html).toContain('h-9 w-9 sm:w-auto sm:px-3');
    expect(html).toContain('<span class="hidden sm:inline">Manage</span>');
    expect(html).toContain('hidden sm:inline');
  });

  it('collapses SelectionManageMenu label and chevron below sm when size="sm"', () => {
    const html = renderToStaticMarkup(
      <SelectionManageMenu actions={createSelectionActions(2)} size="sm" />
    );

    expect(html).toContain('<span class="hidden sm:inline">Manage (2)</span>');
    expect(html).toContain('hidden sm:inline h-3.5 w-3.5');
  });
});

describe('Manage menu item labels', () => {
  let dom: DomTestEnvironment;

  beforeEach(() => {
    dom = setupDomEnvironment();
  });

  afterEach(() => {
    cleanup();
    dom.cleanup();
  });

  it('omits trailing ellipses from idle SeriesManageMenu item titles', () => {
    const { getByRole } = render(
      <SeriesManageMenu
        seriesId="series-1"
        seriesName="The Locked Tomb Trilogy"
        bookCount={3}
        viewMode="grid"
        onViewModeChange={() => {}}
        cardSizePx={180}
        canShrinkCardSize
        canGrowCardSize
        onShrinkCardSize={() => {}}
        onGrowCardSize={() => {}}
        editing={false}
        onToggleEdit={() => {}}
        onDelete={() => {}}
        isQuickMatching={false}
        isCancellingQuickMatch={false}
        onQuickMatch={() => {}}
        onManualMatch={() => {}}
        onCheckAudible={() => {}}
        onToggleIgnoreMissing={() => {}}
        onEmbedMetadata={() => {}}
        onOrganize={() => {}}
        onConvert={() => {}}
        protocolHandlerEnabled={false}
        distinctFolders={[
          {
            target: { clientPath: '/books/locked-tomb', protocolUri: 'audiobook://open' },
            bookCount: 3,
          },
        ]}
        copiedFolderPath={null}
        onOpenFolder={() => {}}
        onCopyFolderPath={() => {}}
        onOpenClientFolderSetup={() => {}}
      />
    );

    fireEvent.click(getByRole('button', { name: 'Manage series' }));
    const titles = getMenuItemTitles(getByRole('menu'));

    expect(titles).toContain('Manual Match');
    expect(titles).toContain('Merge / Convert Audio');
    expect(titles).toContain('Client Folder Setup');
    for (const title of titles) {
      expect(title).not.toMatch(/(?:…|\.\.\.)$/);
    }
  });

  it('omits trailing ellipses from idle SelectionManageMenu item titles', () => {
    const { getByRole } = render(<SelectionManageMenu actions={createSelectionActions(3)} />);

    fireEvent.click(getByRole('button', { name: 'Manage 3 selected items' }));
    const titles = getMenuItemTitles(getByRole('menu'));

    expect(titles).toContain('Edit Metadata');
    expect(titles).toContain('Manual Match');
    expect(titles).toContain('Organize Files');
    expect(titles).toContain('Merge / Convert Audio');
    expect(titles).toContain('Delete Selected');
    for (const title of titles) {
      expect(title).not.toMatch(/(?:…|\.\.\.)$/);
    }
  });

  it('omits trailing ellipses from idle BookManageMenu item titles', () => {
    const { getByRole } = render(
      <BookManageMenu
        book={{ id: 'book-1', title: 'Gideon the Ninth', missingAt: null }}
        isAdmin
        editing={false}
        onToggleEdit={() => {}}
        onDelete={() => {}}
        isQuickMatching={false}
        canCancelQuickMatch={false}
        isCancellingQuickMatch={false}
        onQuickMatch={() => {}}
        onOpenMatchMetadata={() => {}}
        onEmbedMetadata={() => {}}
        onAnalyzeLoudness={() => {}}
        onRefreshRating={() => {}}
        onOrganize={() => {}}
        onConvert={() => {}}
      />
    );

    fireEvent.click(getByRole('button', { name: 'Manage book' }));
    const titles = getMenuItemTitles(getByRole('menu'));

    expect(titles).toContain('Edit Metadata');
    expect(titles).toContain('Merge / Convert Audio');
    expect(titles).toContain('Organize Files');
    for (const title of titles) {
      expect(title).not.toMatch(/(?:…|\.\.\.)$/);
    }
  });

  it('shows only listener sections in BookManageMenu for non-admin users', () => {
    const { getByRole } = render(
      <BookManageMenu
        book={{ id: 'book-1', title: 'Rogue World', missingAt: null }}
        isAdmin={false}
        canDownload
        downloadStatus={null}
        onDownloadBook={() => {}}
        onAddToCollection={() => {}}
        onUploadEbook={() => {}}
        onToggleEdit={() => {}}
        onDelete={() => {}}
      />
    );

    fireEvent.click(getByRole('button', { name: 'Book actions' }));
    const titles = getMenuItemTitles(getByRole('menu'));

    expect(titles).toEqual(['Download for Offline', 'Add to Collection']);
    expect(titles).not.toContain('Edit Metadata');
    expect(titles).not.toContain('Attach Companion EPUB');
    expect(titles).not.toContain('Delete Audiobook');
  });

  it('renders Downloads, Collections, and Companion Ebook actions for admins in BookManageMenu', () => {
    const { getByRole } = render(
      <BookManageMenu
        book={{ id: 'book-1', title: 'Rogue World', missingAt: null }}
        isAdmin
        canDownload
        downloadStatus="downloaded"
        onRemoveDownload={() => {}}
        onAddToCollection={() => {}}
        ebooks={[
          {
            id: 'ebk-1',
            bookId: 'book-1',
            label: null,
            isPrimary: true,
            format: 'epub',
            createdAt: '2026-12-30T00:00:00Z',
            updatedAt: '2026-12-30T00:00:00Z',
            downloadUrl: '/api/books/book-1/ebooks/ebk-1/file',
            filename: 'rogue-world.epub',
            mimeType: 'application/epub+zip',
            sha256: 'abc123',
            sizeBytes: 1024,
            source: 'upload',
            storageKind: 'library',
            readingProgress: null,
            alignment: {
              ebookId: 'ebk-1',
              status: 'ready',
              matchedRatio: 0.99,
              updatedAt: '2026-12-30T00:00:00Z',
              cueCount: 420,
              durationMs: 3600000,
              ebookSha256: 'abc123',
              versionId: 'v1',
              whisperModel: 'tiny',
            },
          },
        ]}
        onUploadEbook={() => {}}
        onAlignEbook={() => {}}
        onRemoveEbook={() => {}}
        onToggleEdit={() => {}}
        onOpenMatchMetadata={() => {}}
        onDelete={() => {}}
      />
    );

    fireEvent.click(getByRole('button', { name: 'Manage book' }));
    const menu = getByRole('menu');
    const titles = getMenuItemTitles(menu);

    expect(titles).toContain('Remove Offline Download');
    expect(titles).toContain('Add to Collection');
    expect(titles).toContain('Add Another Ebook');
    expect(titles).toContain('Align Audio & EPUB');
    expect(titles).toContain('Remove Companion Ebook');
    expect(titles).toContain('Delete Audiobook');
    expect(menu.textContent).toContain('Re-align · 99% matched');
    for (const title of titles) {
      expect(title).not.toMatch(/(?:…|\.\.\.)$/);
    }
  });

  it('uses standalone ebook labels in BookManageMenu when trackCount is 0', () => {
    const { getByRole } = render(
      <BookManageMenu
        book={{ id: 'book-2', title: 'Death Makes Me Stronger', missingAt: null }}
        isAdmin
        trackCount={0}
        ebooks={[
          {
            id: 'ebk-2',
            bookId: 'book-2',
            label: null,
            isPrimary: true,
            format: 'epub',
            createdAt: '2026-12-30T00:00:00Z',
            updatedAt: '2026-12-30T00:00:00Z',
            downloadUrl: '/api/books/book-2/ebooks/ebk-2/file',
            filename: 'Death Makes Me Stronger.epub',
            mimeType: 'application/epub+zip',
            sha256: 'def456',
            sizeBytes: 576819,
            source: 'scan',
            storageKind: 'library',
            readingProgress: null,
            alignment: null,
          },
        ]}
        onUploadEbook={() => {}}
        onAlignEbook={() => {}}
        onRemoveEbook={() => {}}
        onOrganize={() => {}}
        onDelete={() => {}}
      />
    );

    fireEvent.click(getByRole('button', { name: 'Manage book' }));
    const menu = getByRole('menu');
    const titles = getMenuItemTitles(menu);

    expect(titles).toContain('Add Another Ebook');
    expect(titles).toContain('Delete Ebook');
    expect(titles).not.toContain('Remove Companion Ebook');
    expect(titles).not.toContain('Align Audio & EPUB');
    expect(titles).not.toContain('Delete Audiobook');
    expect(menu.textContent).not.toContain('Companion Ebook');
    expect(menu.textContent).not.toContain('Files & Audio');
    expect(menu.textContent).toContain('Rename & organize folder and ebook file');
  });

  it('focuses the menu container rather than auto-focusing the first item on open', async () => {
    function ControlledToolbarMenu() {
      const [open, setOpen] = useState(false);
      return (
        <ToolbarMenu open={open} onOpenChange={setOpen} title="Manage narrator">
          <button type="button" role="menuitem">
            Download for Offline
          </button>
          <button type="button" role="menuitem">
            Rename Narrator
          </button>
        </ToolbarMenu>
      );
    }

    const { getByRole } = render(<ControlledToolbarMenu />);

    fireEvent.click(getByRole('button', { name: 'Manage narrator' }));
    const menu = getByRole('menu', { name: 'Manage narrator' });
    const firstItem = getByRole('menuitem', { name: 'Download for Offline' });

    await waitFor(() => {
      expect(document.activeElement).toBe(menu);
    });
    expect(document.activeElement).not.toBe(firstItem);

    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(firstItem);
  });
});
