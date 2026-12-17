import { describe, expect, it } from 'bun:test';
import {
  applySpringTargetBaseStyles,
  type SheetMorphStyleElements,
} from '../src/components/player/useSheetMorphGesture';

function createMockElements(): {
  elements: SheetMorphStyleElements;
  sheetClip: { style: { transform: string } };
  sheet: { style: { opacity: string; transform: string; clipPath: string } };
  sheetBg: { style: { opacity: string } };
  backdrop: { style: { opacity: string } };
  scrim: { style: { opacity: string; transform: string } };
  header: { style: { opacity: string } };
  meta: { style: { opacity: string } };
  controls: { style: { opacity: string } };
  flying: { style: { transform: string } };
  miniBarContainer: { style: { opacity: string; transform: string } };
  bottomNav: { style: { transform: string } };
} {
  const sheetClip = { style: { transform: 'translate3d(0, 0px, 0)' } };
  const sheet = {
    style: {
      opacity: '0',
      transform: 'translate3d(0, 100%, 0)',
      clipPath: 'inset(0px 0px 62px 0px)',
    },
  };
  const sheetBg = { style: { opacity: '0' } };
  const backdrop = { style: { opacity: '0' } };
  const scrim = { style: { opacity: '0', transform: 'translate3d(0, 0px, 0)' } };
  const header = { style: { opacity: '0' } };
  const meta = { style: { opacity: '0' } };
  const controls = { style: { opacity: '0' } };
  const flying = { style: { transform: 'translate3d(12px, 728px, 0) scale(0.1250, 0.1250)' } };
  const miniBarContainer = { style: { opacity: '1', transform: 'translate3d(0, 0px, 0)' } };
  const bottomNav = { style: { transform: 'translate3d(0, 0px, 0)' } };

  return {
    sheetClip,
    sheet,
    sheetBg,
    backdrop,
    scrim,
    header,
    meta,
    controls,
    flying,
    miniBarContainer,
    bottomNav,
    elements: {
      sheetClipEl: sheetClip,
      sheetEl: sheet,
      sheetBgEl: sheetBg,
      backdropEl: backdrop,
      scrimEl: scrim,
      headerEl: header,
      metaEl: meta,
      controlsEl: controls,
      flyingEl: flying,
      miniBarContainerEl: miniBarContainer,
      bottomNavEl: bottomNav,
    },
  };
}

describe('applySpringTargetBaseStyles', () => {
  it('pre-seeds settled-open base styles before expand WAAPI starts', () => {
    const {
      elements,
      sheetClip,
      sheet,
      sheetBg,
      backdrop,
      scrim,
      header,
      meta,
      controls,
      flying,
      miniBarContainer,
      bottomNav,
    } = createMockElements();
    const finalCover = 'translate3d(35.00px, 140.00px, 0) scale(1.0000, 1.0000)';

    applySpringTargetBaseStyles(elements, 1, finalCover, 62);

    expect(sheetClip.style.transform).toBe('translate3d(0, 0px, 0)');
    expect(sheet.style.opacity).toBe('1');
    expect(sheet.style.transform).toBe('translate3d(0, 0px, 0)');
    expect(sheet.style.clipPath).toBe('');
    expect(sheetBg.style.opacity).toBe('1');
    expect(backdrop.style.opacity).toBe('1');
    expect(scrim.style.opacity).toBe('1');
    expect(scrim.style.transform).toBe('translate3d(0, 0px, 0)');
    expect(header.style.opacity).toBe('1');
    expect(meta.style.opacity).toBe('1');
    expect(controls.style.opacity).toBe('1');
    expect(flying.style.transform).toBe(finalCover);
    expect(miniBarContainer.style.opacity).toBe('0');
    expect(miniBarContainer.style.transform).toBe('translate3d(0, 62.00px, 0)');
    expect(bottomNav.style.transform).toBe('translate3d(0, 62.00px, 0)');
  });

  it('pre-seeds settled-closed base styles before collapse WAAPI starts', () => {
    const {
      elements,
      sheetClip,
      sheet,
      sheetBg,
      backdrop,
      scrim,
      header,
      meta,
      controls,
      flying,
      miniBarContainer,
      bottomNav,
    } = createMockElements();
    sheet.style.opacity = '1';
    sheet.style.transform = 'translate3d(0, 0px, 0)';
    sheet.style.clipPath = 'inset(0px 0px 24px 0px)';
    sheetBg.style.opacity = '1';
    backdrop.style.opacity = '1';
    scrim.style.opacity = '1';
    header.style.opacity = '1';
    meta.style.opacity = '1';
    controls.style.opacity = '1';
    miniBarContainer.style.opacity = '0';
    miniBarContainer.style.transform = 'translate3d(0, 62.00px, 0)';
    bottomNav.style.transform = 'translate3d(0, 62.00px, 0)';
    const collapsedCover = 'translate3d(12.00px, 728.00px, 0) scale(0.1250, 0.1250)';

    applySpringTargetBaseStyles(elements, 0, collapsedCover, 62);

    expect(sheetClip.style.transform).toBe('translate3d(0, -62.00px, 0)');
    expect(sheet.style.opacity).toBe('0');
    expect(sheet.style.transform).toBe('translate3d(0, 100%, 0)');
    expect(sheet.style.clipPath).toBe('');
    expect(sheetBg.style.opacity).toBe('0');
    expect(backdrop.style.opacity).toBe('0');
    expect(scrim.style.opacity).toBe('0');
    expect(scrim.style.transform).toBe('translate3d(0, -62.00px, 0)');
    expect(header.style.opacity).toBe('0');
    expect(meta.style.opacity).toBe('0');
    expect(controls.style.opacity).toBe('0');
    expect(flying.style.transform).toBe(collapsedCover);
    expect(miniBarContainer.style.opacity).toBe('1');
    expect(miniBarContainer.style.transform).toBe('translate3d(0, 0px, 0)');
    expect(bottomNav.style.transform).toBe('translate3d(0, 0px, 0)');
  });

  it('handles missing optional element refs without throwing', () => {
    expect(() =>
      applySpringTargetBaseStyles(
        {
          sheetEl: null,
          scrimEl: null,
          headerEl: null,
          metaEl: null,
          controlsEl: null,
          flyingEl: null,
        },
        1
      )
    ).not.toThrow();
  });
});
