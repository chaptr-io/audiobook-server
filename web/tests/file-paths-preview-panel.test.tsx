import { describe, expect, it } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { OrganizePlanItemRow } from '../src/components/batch/organize/OrganizePlanItemRow';
import { FilePathsPreviewPanel } from '../src/components/shared/FilePathsPreviewPanel';
import type { OrganizeBookPlanItem } from '../src/types/api';

function makePlanItem(overrides: Partial<OrganizeBookPlanItem> = {}): OrganizeBookPlanItem {
  return {
    bookId: 'book-1',
    libraryId: 'lib-1',
    folderId: 'folder-1',
    folderFullPath: '/audiobooks/_litrpg',
    targetLibraryId: 'lib-1',
    targetFolderId: 'folder-1',
    targetFolderFullPath: '/audiobooks/_litrpg',
    libraryChanged: false,
    title: 'Beginnings',
    author: 'Sean Oswald, Aaron Holloway',
    series: 'Draconic Core',
    seriesIndex: '1',
    status: 'skipped',
    reason: 'Source path does not exist on disk',
    warnings: [],
    currentRelativePath:
      'Sean Oswald/Draconic Core/Draconic Core 01 - Beginnings/Draconic Core 01 - Beginnings.m4b',
    targetRelativePath:
      'Sean Oswald/Draconic Core/Draconic Core 01 - Beginnings/Draconic Core 01 - Beginnings.m4b',
    schemaTargetRelativePath:
      'Sean Oswald/Draconic Core/Draconic Core 01 - Beginnings/Draconic Core 01 - Beginnings.m4b',
    currentPathKind: 'file',
    folderChanged: false,
    trackRenameCount: 0,
    isPathPinned: false,
    isMatched: true,
    hasManualOverride: false,
    pinPathAfterMove: false,
    tracks: [],
    ...overrides,
  };
}

function renderOrganizeRow(item: OrganizeBookPlanItem): string {
  const noop = () => {};
  return renderToStaticMarkup(
    <MemoryRouter>
      <OrganizePlanItemRow
        item={item}
        isChecked={false}
        tracksExpanded={false}
        isEditing={false}
        isPinning={false}
        loading={false}
        starting={false}
        applyingEditor={false}
        itemLibrary={null}
        libraryNameById={new Map()}
        onToggleChecked={noop}
        onToggleTracksExpanded={noop}
        onStartEdit={noop}
        onCancelEdit={noop}
        onApplyOverride={noop}
        onResetOverride={noop}
        onTogglePin={noop}
        onOpenTitleFilters={noop}
        onOpenConflictBook={noop}
        onOpenCoverLightbox={noop}
      />
    </MemoryRouter>
  );
}

describe('FilePathsPreviewPanel', () => {
  it('renders filename with theme-accent-2-text without double slash when relativePath is empty', () => {
    const html = renderToStaticMarkup(
      <FilePathsPreviewPanel
        destination={{
          rootPrefix: '/audiobooks/_litrpg/',
          relativePath: '',
          firstFilename: 'Book.m4b',
          editInputId: 'dest-edit',
          editValue: '',
          onEditValueChange: () => {},
          onToggleEdit: () => {},
        }}
        source={{
          rootPrefix: '/audiobooks/_litrpg/',
          relativePath: '',
          firstFilename: 'Book.m4b',
          defaultExpanded: true,
        }}
        tracksExpanded={false}
        onToggleTracksExpanded={() => {}}
      />
    );

    expect(html).toContain(
      '<span class="text-stone-500">/audiobooks/_litrpg/</span><span class="theme-accent-2-text">Book.m4b</span>'
    );
    expect(html).not.toContain('/audiobooks/_litrpg//');
  });
});

describe('OrganizePlanItemRow standalone file paths', () => {
  it('highlights the filename with theme-accent-2-text for skipped standalone file items', () => {
    const html = renderOrganizeRow(makePlanItem());

    expect(html).toContain(
      '<span class="text-amber-300">Sean Oswald/Draconic Core/Draconic Core 01 - Beginnings</span><span class="text-stone-500">/</span><span class="theme-accent-2-text">Draconic Core 01 - Beginnings.m4b</span>'
    );
  });

  it('does not duplicate the filename for pinned standalone file items', () => {
    const html = renderOrganizeRow(
      makePlanItem({
        status: 'pinned',
        reason: null,
        isPathPinned: true,
        tracks: [
          {
            trackId: 't-1',
            currentRelativePath:
              'Sean Oswald/Draconic Core/Draconic Core 01 - Beginnings/Draconic Core 01 - Beginnings.m4b',
            targetRelativePath:
              'Sean Oswald/Draconic Core/Draconic Core 01 - Beginnings/Draconic Core 01 - Beginnings.m4b',
            currentFilename: 'Draconic Core 01 - Beginnings.m4b',
            targetFilename: 'Draconic Core 01 - Beginnings.m4b',
            schemaTargetFilename: 'Draconic Core 01 - Beginnings.m4b',
            hasManualOverride: false,
            changed: false,
          },
        ],
      })
    );

    expect(html).toContain(
      '<span class="theme-accent-2-text">Draconic Core 01 - Beginnings.m4b</span>'
    );
    expect(html).not.toContain(
      'Draconic Core 01 - Beginnings.m4b</span><span class="text-stone-500">/</span><span class="theme-accent-2-text">Draconic Core 01 - Beginnings.m4b'
    );
  });

  it('handles root-level standalone file items without a leading double slash', () => {
    const html = renderOrganizeRow(
      makePlanItem({
        currentRelativePath: 'Beginnings.m4b',
        targetRelativePath: 'Beginnings.m4b',
        schemaTargetRelativePath: 'Beginnings.m4b',
      })
    );

    expect(html).toContain(
      '<span class="text-stone-500">/audiobooks/_litrpg/</span><span class="theme-accent-2-text">Beginnings.m4b</span>'
    );
  });

  it('highlights the filename with theme-accent-2-text even when currentPathKind is folder and tracks is empty', () => {
    const html = renderOrganizeRow(
      makePlanItem({
        currentPathKind: 'folder',
        tracks: [],
      })
    );

    expect(html).toContain(
      '<span class="text-amber-300">Sean Oswald/Draconic Core/Draconic Core 01 - Beginnings</span><span class="text-stone-500">/</span><span class="theme-accent-2-text">Draconic Core 01 - Beginnings.m4b</span>'
    );
  });
});
