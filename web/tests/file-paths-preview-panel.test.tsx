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
    isMatched: true,
    hasManualOverride: false,
    tracks: [],
    ...overrides,
  };
}

function renderOrganizeRow(item: OrganizeBookPlanItem, defaultPathsExpanded = true): string {
  const noop = () => {};
  return renderToStaticMarkup(
    <MemoryRouter>
      <OrganizePlanItemRow
        item={item}
        isChecked={false}
        tracksExpanded={false}
        defaultPathsExpanded={defaultPathsExpanded}
        loading={false}
        starting={false}
        libraryNameById={new Map()}
        onToggleChecked={noop}
        onToggleTracksExpanded={noop}
        onEditMetadata={noop}
        onOpenConflictBook={noop}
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

  it('collapses destination and track filenames by default without a separate source dropdown', () => {
    const html = renderToStaticMarkup(
      <FilePathsPreviewPanel
        destination={{
          rootPrefix: '/audiobooks/_litrpg/',
          relativePath: 'Author/Book',
          firstFilename: 'Target.m4b',
        }}
        source={{
          rootPrefix: '/inbox/',
          relativePath: 'Book',
          firstFilename: 'Source.m4b',
        }}
        tracks={[
          {
            key: 't1',
            currentFilename: 'Source.m4b',
            targetFilename: 'Target.m4b',
          },
        ]}
        tracksExpanded={false}
        onToggleTracksExpanded={() => {}}
      />
    );

    expect(html).not.toContain('<span>Source</span>');
    expect(html).toContain('<span>Destination</span>');
    expect(html).toContain('Track filenames (1)');
    expect(html).not.toContain('Source.m4b');
    expect(html).not.toContain('Target.m4b');
    expect((html.match(/aria-expanded="false"/g) ?? []).length).toBe(2);
  });

  it('shows source with red minus and destination with green plus inside the destination dropdown', () => {
    const html = renderToStaticMarkup(
      <FilePathsPreviewPanel
        destination={{
          rootPrefix: '/audiobooks/_litrpg/',
          relativePath: 'Author/Book',
          firstFilename: 'Target.m4b',
          defaultExpanded: true,
        }}
        source={{
          rootPrefix: '/inbox/',
          relativePath: 'Book',
          firstFilename: 'Source.m4b',
        }}
        tracksExpanded={false}
        onToggleTracksExpanded={() => {}}
      />
    );

    expect(html).not.toContain('<span>Source</span>');
    expect(html).toContain('<span>Destination</span>');
    expect(html).toContain('aria-label="Source"');
    expect(html).toContain('text-rose-400">-</span>');
    expect(html).toContain('Source.m4b');
    expect(html).toContain('aria-label="Destination"');
    expect(html).toContain('text-emerald-400">+</span>');
    expect(html).toContain('Target.m4b');
  });

  it('shows path contents directly without the Destination toggle when collapsiblePaths is false', () => {
    const html = renderToStaticMarkup(
      <FilePathsPreviewPanel
        collapsiblePaths={false}
        destination={{
          rootPrefix: '/audiobooks/_litrpg/',
          relativePath: 'Author/Book',
          firstFilename: 'Target.m4b',
        }}
        source={{
          rootPrefix: '/inbox/',
          relativePath: 'Book',
          firstFilename: 'Source.m4b',
        }}
        tracksExpanded={false}
        onToggleTracksExpanded={() => {}}
      />
    );

    expect(html).not.toContain('<span>Destination</span>');
    expect(html).toContain('Source.m4b');
    expect(html).toContain('Target.m4b');
  });
});

describe('OrganizePlanItemRow standalone file paths', () => {
  it('collapses destination by default without a separate source dropdown', () => {
    const noop = () => {};
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <OrganizePlanItemRow
          item={makePlanItem({
            status: 'move',
            targetRelativePath: 'Sean Oswald/Draconic Core/Draconic Core 01 - Beginnings',
          })}
          isChecked={true}
          tracksExpanded={false}
          loading={false}
          starting={false}
          libraryNameById={new Map()}
          onToggleChecked={noop}
          onToggleTracksExpanded={noop}
          onEditMetadata={noop}
          onOpenConflictBook={noop}
        />
      </MemoryRouter>
    );

    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('<span>Source</span>');
    expect(html).toContain('<span>Destination</span>');
    expect(html).not.toContain('Draconic Core 01 - Beginnings.m4b');
  });

  it('highlights the filename with theme-accent-2-text for skipped standalone file items', () => {
    const html = renderOrganizeRow(makePlanItem());

    expect(html).toContain(
      '<span class="text-amber-300">Sean Oswald/Draconic Core/Draconic Core 01 - Beginnings</span><span class="text-stone-500">/</span><span class="theme-accent-2-text">Draconic Core 01 - Beginnings.m4b</span>'
    );
  });

  it('does not duplicate the filename for unchanged standalone file items', () => {
    const html = renderOrganizeRow(
      makePlanItem({
        status: 'unchanged',
        reason: null,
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

  it('links the series text to the library series page only when seriesId is present', () => {
    const SERIES_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    const linkedHtml = renderOrganizeRow(
      makePlanItem({
        libraryId: 'lib-1',
        series: 'Draconic Core',
        seriesId: SERIES_ID,
        seriesIndex: '1',
      })
    );
    expect(linkedHtml).toContain(`href="/library/lib-1/series/${SERIES_ID}"`);
    expect(linkedHtml).toContain('>Draconic Core #1</a>');

    const unlinkedHtml = renderOrganizeRow(
      makePlanItem({
        libraryId: 'lib-1',
        series: 'Draconic Core',
        seriesId: null,
        seriesIndex: '1',
      })
    );
    expect(unlinkedHtml).not.toContain(`/series/${SERIES_ID}`);
    expect(unlinkedHtml).toContain('>Draconic Core #1</p>');
  });
});
