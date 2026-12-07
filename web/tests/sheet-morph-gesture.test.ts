import { describe, expect, it } from 'bun:test';
import {
  applySpringTargetBaseStyles,
  type SheetMorphStyleElements,
} from '../src/components/player/useSheetMorphGesture';

function createMockElements(): {
  elements: SheetMorphStyleElements;
  sheet: { style: { opacity: string; transform: string; clipPath: string } };
  scrim: { style: { opacity: string } };
  header: { style: { opacity: string } };
  meta: { style: { opacity: string } };
  controls: { style: { opacity: string } };
  flying: { style: { transform: string } };
} {
  const sheet = {
    style: {
      opacity: '0',
      transform: 'translate3d(0, 100%, 0)',
      clipPath: 'inset(0px 0px 62px 0px)',
    },
  };
  const scrim = { style: { opacity: '0' } };
  const header = { style: { opacity: '0' } };
  const meta = { style: { opacity: '0' } };
  const controls = { style: { opacity: '0' } };
  const flying = { style: { transform: 'translate3d(12px, 728px, 0) scale(0.1250, 0.1250)' } };

  return {
    sheet,
    scrim,
    header,
    meta,
    controls,
    flying,
    elements: {
      sheetEl: sheet,
      scrimEl: scrim,
      headerEl: header,
      metaEl: meta,
      controlsEl: controls,
      flyingEl: flying,
    },
  };
}

describe('applySpringTargetBaseStyles', () => {
  it('pre-seeds settled-open base styles before expand WAAPI starts', () => {
    const { elements, sheet, scrim, header, meta, controls, flying } = createMockElements();
    const finalCover = 'translate3d(35.00px, 140.00px, 0) scale(1.0000, 1.0000)';

    applySpringTargetBaseStyles(elements, 1, finalCover);

    expect(sheet.style.opacity).toBe('1');
    expect(sheet.style.transform).toBe('translate3d(0, 0px, 0)');
    expect(sheet.style.clipPath).toBe('');
    expect(scrim.style.opacity).toBe('1');
    expect(header.style.opacity).toBe('1');
    expect(meta.style.opacity).toBe('1');
    expect(controls.style.opacity).toBe('1');
    expect(flying.style.transform).toBe(finalCover);
  });

  it('pre-seeds settled-closed base styles before collapse WAAPI starts', () => {
    const { elements, sheet, scrim, header, meta, controls, flying } = createMockElements();
    sheet.style.opacity = '1';
    sheet.style.transform = 'translate3d(0, 0px, 0)';
    sheet.style.clipPath = 'inset(0px 0px 24px 0px)';
    scrim.style.opacity = '1';
    header.style.opacity = '1';
    meta.style.opacity = '1';
    controls.style.opacity = '1';
    const collapsedCover = 'translate3d(12.00px, 728.00px, 0) scale(0.1250, 0.1250)';

    applySpringTargetBaseStyles(elements, 0, collapsedCover);

    expect(sheet.style.opacity).toBe('0');
    expect(sheet.style.transform).toBe('translate3d(0, 100%, 0)');
    expect(sheet.style.clipPath).toBe('');
    expect(scrim.style.opacity).toBe('0');
    expect(header.style.opacity).toBe('0');
    expect(meta.style.opacity).toBe('0');
    expect(controls.style.opacity).toBe('0');
    expect(flying.style.transform).toBe(collapsedCover);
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
