import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  type SelectionBatchActions,
  SelectionManageMenu,
} from '../src/components/batch/SelectionManageMenu';
import { StickyToolbar } from '../src/components/ui/StickyToolbar';
import {
  computePageHeaderScrimProgress,
  createStickyControlsScrollState,
  PAGE_HEADER_SCRIM_SCROLL_FADE_PX,
  STICKY_HEADER_SCROLL_FADE_PX,
  STICKY_HEADER_UP_REVEAL_DEADZONE_PX,
  updateStickyControlsScroll,
} from '../src/lib/sticky-header-scroll';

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

describe('sticky header directional scroll visibility', () => {
  it('starts fully visible at top and fades smoothly to hidden over 56px of downward scroll', () => {
    const state = createStickyControlsScrollState(0);

    expect(updateStickyControlsScroll(state, { scrollY: 0 })).toEqual({
      visibility: 1,
      hidden: false,
    });

    const halfway = updateStickyControlsScroll(state, {
      scrollY: STICKY_HEADER_SCROLL_FADE_PX / 2,
    });
    expect(halfway.visibility).toBeCloseTo(0.5, 5);
    expect(halfway.hidden).toBe(false);

    const faded = updateStickyControlsScroll(state, {
      scrollY: STICKY_HEADER_SCROLL_FADE_PX,
    });
    expect(faded).toEqual({ visibility: 0, hidden: true });

    const deeper = updateStickyControlsScroll(state, { scrollY: 600 });
    expect(deeper).toEqual({ visibility: 0, hidden: true });
  });

  it('ignores tiny upward jitter below the deadzone and reveals smoothly once scrolling up past it', () => {
    const state = createStickyControlsScrollState(0);
    updateStickyControlsScroll(state, { scrollY: 500 });

    // Small upward jitter below deadzone stays hidden
    const jitter = updateStickyControlsScroll(state, {
      scrollY: 500 - (STICKY_HEADER_UP_REVEAL_DEADZONE_PX - 2),
    });
    expect(jitter).toEqual({ visibility: 0, hidden: true });

    // Continuing up past the deadzone starts revealing
    const revealing = updateStickyControlsScroll(state, {
      scrollY: 500 - STICKY_HEADER_UP_REVEAL_DEADZONE_PX - STICKY_HEADER_SCROLL_FADE_PX / 2,
    });
    expect(revealing.visibility).toBeCloseTo(0.5, 5);
    expect(revealing.hidden).toBe(false);

    // Scrolling up further reaches full visibility
    const revealed = updateStickyControlsScroll(state, {
      scrollY: 500 - STICKY_HEADER_UP_REVEAL_DEADZONE_PX - STICKY_HEADER_SCROLL_FADE_PX,
    });
    expect(revealed).toEqual({ visibility: 1, hidden: false });

    // Scrolling down again fades back out
    const reHidden = updateStickyControlsScroll(state, {
      scrollY: 500 - STICKY_HEADER_UP_REVEAL_DEADZONE_PX,
    });
    expect(reHidden).toEqual({ visibility: 0, hidden: true });
  });

  it('always restores full visibility at scrollY <= 0 and ignores bottom overscroll bounce', () => {
    const state = createStickyControlsScrollState(0);
    updateStickyControlsScroll(state, {
      scrollY: 1200,
      innerHeight: 800,
      scrollHeight: 2000,
    });

    // Bounce upward while still pinned to bottom edge should not reveal
    const bounce = updateStickyControlsScroll(state, {
      scrollY: 1199,
      innerHeight: 800,
      scrollHeight: 2000,
    });
    expect(bounce).toEqual({ visibility: 0, hidden: true });

    // Jumping back to top (or negative overscroll) resets immediately to visible
    expect(updateStickyControlsScroll(state, { scrollY: -10 })).toEqual({
      visibility: 1,
      hidden: false,
    });
  });

  it('clamps hidden offset near the top so scrolling back to 0 smoothly reaches visibility 1', () => {
    const state = createStickyControlsScrollState(0);
    updateStickyControlsScroll(state, { scrollY: 100 });

    // Scroll up directly to y = 28 (within fade range of top)
    const nearTop = updateStickyControlsScroll(state, { scrollY: 28 });
    expect(nearTop.visibility).toBeGreaterThanOrEqual(0.5);
    expect(nearTop.hidden).toBe(false);
  });

  it('computes a linear scrim fade progress over a wider distance than the sticky header fade', () => {
    expect(PAGE_HEADER_SCRIM_SCROLL_FADE_PX).toBeGreaterThan(STICKY_HEADER_SCROLL_FADE_PX);
    expect(computePageHeaderScrimProgress(-20)).toBe(0);
    expect(computePageHeaderScrimProgress(0)).toBe(0);
    expect(computePageHeaderScrimProgress(PAGE_HEADER_SCRIM_SCROLL_FADE_PX * 0.25)).toBeCloseTo(
      0.25,
      5
    );
    expect(computePageHeaderScrimProgress(PAGE_HEADER_SCRIM_SCROLL_FADE_PX / 2)).toBeCloseTo(
      0.5,
      5
    );
    expect(computePageHeaderScrimProgress(PAGE_HEADER_SCRIM_SCROLL_FADE_PX * 0.75)).toBeCloseTo(
      0.75,
      5
    );
    expect(computePageHeaderScrimProgress(PAGE_HEADER_SCRIM_SCROLL_FADE_PX)).toBe(1);
    expect(computePageHeaderScrimProgress(PAGE_HEADER_SCRIM_SCROLL_FADE_PX + 200)).toBe(1);
  });
});

describe('StickyToolbar and SelectionManageMenu sticky-pin attributes', () => {
  it('marks StickyToolbar controls and pins secondary children when sticky', () => {
    const html = renderToStaticMarkup(
      <StickyToolbar
        singleRow
        left={<h1>Library</h1>}
        controls={<button type="button">Filter</button>}
      >
        <div>Bulk actions</div>
      </StickyToolbar>
    );

    expect(html).toContain('data-sticky-page-header="true"');
    expect(html).toContain('data-sticky-header-left="true"');
    expect(html).toContain('data-sticky-header-controls="true"');
    expect(html).toContain('data-sticky-header-children="true"');
    expect(html).toContain('data-sticky-pin="true"');
  });

  it('pins SelectionManageMenu so it stays visible when items are selected while scrolled', () => {
    const htmlSelected = renderToStaticMarkup(
      <SelectionManageMenu actions={createSelectionActions(3)} size="sm" />
    );
    expect(htmlSelected).toContain('data-sticky-pin="true"');
    expect(htmlSelected).toContain('Manage (3)');

    const htmlEmpty = renderToStaticMarkup(
      <SelectionManageMenu actions={createSelectionActions(0)} size="sm" />
    );
    expect(htmlEmpty).toBe('');
  });

  it('keeps open/focused sticky header controls visible without being overridden by chained :not() specificity', () => {
    const css = readFileSync(join(import.meta.dir, '..', 'src', 'index.css'), 'utf8');
    // Chained :not([data-sticky-pin="true"]):not(:has([data-sticky-pin="true"])) has specificity (0,5,1),
    // which beats the (0,4,1) override for open/focused popovers and hides them when the keyboard scrolls the page.
    expect(css).not.toContain(':not([data-sticky-pin="true"]):not(:has([data-sticky-pin="true"]))');
    expect(css).toContain(':not([data-sticky-pin="true"], :has([data-sticky-pin="true"]))');
    expect(css).toContain(':focus-within,');
  });
});
