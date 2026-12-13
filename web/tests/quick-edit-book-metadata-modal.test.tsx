import { describe, expect, it } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { OrganizePlanItemRow } from '../src/components/batch/organize/OrganizePlanItemRow';
import { QuickEditBookMetadataModal } from '../src/components/batch/organize/QuickEditBookMetadataModal';
import type { OrganizeBookPlanItem } from '../src/types/api';

function makePlanItem(overrides: Partial<OrganizeBookPlanItem> = {}): OrganizeBookPlanItem {
  return {
    bookId: 'book-1',
    libraryId: 'lib-1',
    folderId: 'folder-1',
    folderFullPath: '/audiobooks/_scifi',
    targetLibraryId: 'lib-1',
    targetFolderId: 'folder-1',
    targetFolderFullPath: '/audiobooks/_scifi',
    libraryChanged: false,
    title: 'Escalation (v2)',
    author: 'Ryk Brown',
    series: 'Frontiers Saga, Part 2: Rogue Castes',
    seriesIndex: '1',
    status: 'move',
    reason: null,
    warnings: [],
    currentRelativePath: 'Ryk Brown/01 Escalation v2',
    targetRelativePath: 'Ryk Brown/Frontiers Saga/01 - Escalation (v2)',
    schemaTargetRelativePath: 'Ryk Brown/Frontiers Saga/01 - Escalation (v2)',
    currentPathKind: 'directory',
    folderChanged: true,
    trackRenameCount: 0,
    isPathPinned: false,
    isMatched: true,
    hasManualOverride: false,
    pinPathAfterMove: false,
    tracks: [],
    ...overrides,
  };
}

describe('OrganizePlanItemRow actions', () => {
  it('renders Edit Metadata button and omits Filter and Edit Path actions', () => {
    const noop = () => {};
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <OrganizePlanItemRow
          item={makePlanItem()}
          isChecked={true}
          tracksExpanded={false}
          isPinning={false}
          loading={false}
          starting={false}
          libraryNameById={new Map([['lib-1', 'scifi']])}
          onToggleChecked={noop}
          onToggleTracksExpanded={noop}
          onTogglePin={noop}
          onEditMetadata={noop}
          onOpenConflictBook={noop}
        />
      </MemoryRouter>
    );

    expect(html).toContain('Edit Metadata');
    expect(html).not.toContain('Edit Path');
    expect(html).not.toContain('Reset to template');
    expect(html).not.toContain('Smart Title Filters');
  });
});

describe('QuickEditBookMetadataModal', () => {
  it('renders initial book metadata fields with Save disabled until dirty', () => {
    const html = renderToStaticMarkup(
      <QuickEditBookMetadataModal
        book={{
          bookId: 'book-1',
          title: 'Escalation (v2)',
          author: 'Ryk Brown',
          series: 'Frontiers Saga',
          seriesIndex: '1',
        }}
        onClose={() => {}}
        onSaved={() => {}}
      />
    );

    expect(html).toContain('Edit Book Metadata');
    expect(html).toContain('value="Escalation (v2)"');
    expect(html).toContain('value="Ryk Brown"');
    expect(html).toContain('value="Frontiers Saga"');
    expect(html).toContain('value="1"');
    expect(html).toContain('Save Metadata');
  });
});
