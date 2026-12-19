import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { cleanup, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Sidebar, type SidebarCounts } from '../src/components/layout/Sidebar';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

const SAMPLE_COUNTS: SidebarCounts = {
  books: 10,
  series: 2,
  authors: 4,
  downloads: 0,
  inbox: 0,
  issues: 0,
};

describe('MobileBottomNav native inset caching', () => {
  let dom: DomTestEnvironment;
  let origMatchMedia: typeof window.matchMedia;
  let origAudiobookNative: unknown;
  let origMutationObserver: PropertyDescriptor | undefined;

  beforeEach(() => {
    dom = setupDomEnvironment();
    origMutationObserver = Object.getOwnPropertyDescriptor(globalThis, 'MutationObserver');
    Object.defineProperty(globalThis, 'MutationObserver', {
      configurable: true,
      writable: true,
      value: dom.window.MutationObserver,
    });
    origMatchMedia = window.matchMedia;
    origAudiobookNative = (window as { AudiobookNative?: unknown }).AudiobookNative;
    window.matchMedia = (() => ({
      matches: false,
      media: '(min-width: 768px)',
      onchange: null,
      addListener() {},
      removeListener() {},
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
    (window as { AudiobookNative?: unknown }).AudiobookNative = {
      isAndroid: () => true,
      syncNavState: () => {},
    };
    window.localStorage.setItem('use_native_android_player', 'true');
  });

  afterEach(() => {
    cleanup();
    window.matchMedia = origMatchMedia;
    if (origAudiobookNative === undefined) {
      Reflect.deleteProperty(window, 'AudiobookNative');
    } else {
      (window as { AudiobookNative?: unknown }).AudiobookNative = origAudiobookNative;
    }
    if (origMutationObserver) {
      Object.defineProperty(globalThis, 'MutationObserver', origMutationObserver);
    } else {
      Reflect.deleteProperty(globalThis, 'MutationObserver');
    }
    dom.cleanup();
  });

  it('skips redundant sessionStorage.setItem calls when unrelated root style vars mutate', async () => {
    const rootStyle = document.documentElement.style;
    rootStyle.setProperty('--native-inset-top', '28px');
    rootStyle.setProperty('--native-inset-bottom', '16px');
    rootStyle.setProperty('--native-bottom-chrome-height', '120px');

    const calls: Array<[string, string]> = [];
    const origSetItem = window.sessionStorage.setItem.bind(window.sessionStorage);
    const origDescriptor = Object.getOwnPropertyDescriptor(window.sessionStorage, 'setItem');
    Object.defineProperty(window.sessionStorage, 'setItem', {
      configurable: true,
      writable: true,
      value: (key: string, value: string) => {
        calls.push([key, value]);
        origSetItem(key, value);
      },
    });

    try {
      render(
        <MemoryRouter initialEntries={['/library/lib-1/books']}>
          <Sidebar
            activeLibraryId="lib-1"
            collapsed={false}
            isAdmin={false}
            showDownloads={true}
            counts={SAMPLE_COUNTS}
            onToggleCollapse={() => {}}
          />
        </MemoryRouter>
      );

      expect(calls).toEqual([
        ['audiobook_native_insets', JSON.stringify({ top: 28, bottom: 16, bottomChrome: 120 })],
      ]);

      // Mutate an unrelated scroll-driven CSS custom property repeatedly
      rootStyle.setProperty('--ambient-scroll-progress', '0.25');
      rootStyle.setProperty('--ambient-scroll-progress', '0.50');
      rootStyle.setProperty('--ambient-scroll-progress', '0.75');
      await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(calls).toHaveLength(1);

      // Mutating an actual native inset value must re-persist once
      rootStyle.setProperty('--native-bottom-chrome-height', '136px');
      await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(calls).toEqual([
        ['audiobook_native_insets', JSON.stringify({ top: 28, bottom: 16, bottomChrome: 120 })],
        ['audiobook_native_insets', JSON.stringify({ top: 28, bottom: 16, bottomChrome: 136 })],
      ]);
    } finally {
      if (origDescriptor) {
        Object.defineProperty(window.sessionStorage, 'setItem', origDescriptor);
      } else {
        Reflect.deleteProperty(window.sessionStorage, 'setItem');
      }
    }
  });
});
