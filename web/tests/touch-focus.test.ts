import { describe, expect, it } from 'bun:test';
import { installTouchFocusGuards, type TouchFocusDocumentLike } from '../src/lib/touch-focus';

class MockDocument extends EventTarget implements TouchFocusDocumentLike {
  activeElement: { tagName?: string; blur?: () => void } | null = null;
}

describe('installTouchFocusGuards', () => {
  it('blurs a focused button after a touch pointerdown and click', () => {
    const doc = new MockDocument();
    let blurred = false;
    doc.activeElement = {
      tagName: 'BUTTON',
      blur: () => {
        blurred = true;
      },
    };

    const cleanup = installTouchFocusGuards(doc);
    doc.dispatchEvent(Object.assign(new Event('pointerdown'), { pointerType: 'touch' }));
    doc.dispatchEvent(new Event('click'));

    expect(blurred).toBe(true);
    cleanup();
  });

  it('does not blur an input element on touch click', () => {
    const doc = new MockDocument();
    let blurred = false;
    doc.activeElement = {
      tagName: 'INPUT',
      blur: () => {
        blurred = true;
      },
    };

    const cleanup = installTouchFocusGuards(doc);
    doc.dispatchEvent(Object.assign(new Event('pointerdown'), { pointerType: 'touch' }));
    doc.dispatchEvent(new Event('click'));

    expect(blurred).toBe(false);
    cleanup();
  });

  it('preserves button focus for mouse clicks and keyboard navigation', () => {
    const doc = new MockDocument();
    let blurred = false;
    doc.activeElement = {
      tagName: 'BUTTON',
      blur: () => {
        blurred = true;
      },
    };

    const cleanup = installTouchFocusGuards(doc);
    doc.dispatchEvent(Object.assign(new Event('pointerdown'), { pointerType: 'mouse' }));
    doc.dispatchEvent(new Event('click'));
    expect(blurred).toBe(false);

    // Even if a touch happened earlier, a non-media keydown clears touch state
    doc.dispatchEvent(Object.assign(new Event('pointerdown'), { pointerType: 'touch' }));
    doc.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Tab' }));
    doc.dispatchEvent(new Event('click'));
    expect(blurred).toBe(false);
    cleanup();
  });

  it('blurs a focused button when a hardware media keydown arrives', () => {
    const doc = new MockDocument();
    let blurred = false;
    doc.activeElement = {
      tagName: 'BUTTON',
      blur: () => {
        blurred = true;
      },
    };

    const cleanup = installTouchFocusGuards(doc);
    doc.dispatchEvent(Object.assign(new Event('keydown'), { key: 'MediaPlayPause' }));

    expect(blurred).toBe(true);
    cleanup();
  });

  it('removes event listeners when cleanup is called', () => {
    const doc = new MockDocument();
    let blurred = false;
    doc.activeElement = {
      tagName: 'BUTTON',
      blur: () => {
        blurred = true;
      },
    };

    const cleanup = installTouchFocusGuards(doc);
    cleanup();

    doc.dispatchEvent(Object.assign(new Event('pointerdown'), { pointerType: 'touch' }));
    doc.dispatchEvent(new Event('click'));
    doc.dispatchEvent(Object.assign(new Event('keydown'), { key: 'MediaPlayPause' }));

    expect(blurred).toBe(false);
  });
});
