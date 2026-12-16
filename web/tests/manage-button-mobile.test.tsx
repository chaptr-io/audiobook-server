import { describe, expect, it } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  type SelectionBatchActions,
  SelectionManageMenu,
} from '../src/components/batch/SelectionManageMenu';
import { BookManageMenu } from '../src/components/library/BookManageMenu';
import { SeriesManageMenu } from '../src/components/library/SeriesManageMenu';
import { ToolbarMenu } from '../src/components/ui/ToolbarMenu';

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
    onOpenOrganize: () => {},
    onQuickEmbed: () => {},
    onRescan: () => {},
    onDownload: () => {},
  };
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
        editing={false}
        onToggleEdit={() => {}}
        matchingAudible={false}
        isQuickMatching={false}
        canCancelQuickMatch={false}
        isCancellingQuickMatch={false}
        onToggleAudibleMatch={() => {}}
        size="sm"
      />
    );

    expect(html).toContain('h-[30px] w-[30px] sm:h-auto sm:w-auto');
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

    expect(html).toContain('h-[30px] w-[30px] sm:h-auto sm:w-auto');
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
