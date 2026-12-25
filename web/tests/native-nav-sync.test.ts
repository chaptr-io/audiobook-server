import { afterEach, describe, expect, it } from 'bun:test';
import {
  hideNativeNavState,
  type NativeNavStatePayload,
  resetNativeNavSyncCacheForTests,
  syncNativeNavState,
} from '../src/lib/native-bridge';

const originalWindow = (globalThis as { window?: unknown }).window;

function installMockBridge(syncNavState: (rawJson: string) => void) {
  (globalThis as { window?: unknown }).window = {
    AudiobookNative: {
      isAndroid: () => true,
      syncNavState,
    },
  };
}

afterEach(() => {
  resetNativeNavSyncCacheForTests();
  if (originalWindow === undefined) {
    Reflect.deleteProperty(globalThis, 'window');
  } else {
    (globalThis as { window?: unknown }).window = originalWindow;
  }
});

describe('syncNativeNavState & hideNativeNavState', () => {
  it('deduplicates identical nav payloads sent to the same Android bridge', () => {
    const calls: string[] = [];
    installMockBridge((raw) => calls.push(raw));

    const payload: NativeNavStatePayload = {
      visible: true,
      activeKey: 'home',
      primary: [{ key: 'home', label: 'Home', to: '/', isActive: true, badge: null }],
      overflow: [],
      hasMoreBadge: false,
    };

    expect(syncNativeNavState(payload)).toBe(true);
    expect(syncNativeNavState({ ...payload })).toBe(true);
    expect(calls).toHaveLength(1);
    expect(JSON.parse(calls[0]!)).toEqual(payload);

    expect(syncNativeNavState({ ...payload, activeKey: 'library' })).toBe(true);
    expect(calls).toHaveLength(2);
  });

  it('hides native nav chrome via hideNativeNavState without repeating identical hide calls', () => {
    const calls: string[] = [];
    installMockBridge((raw) => calls.push(raw));

    expect(hideNativeNavState()).toBe(true);
    expect(hideNativeNavState()).toBe(true);
    expect(calls).toHaveLength(1);
    expect(JSON.parse(calls[0]!)).toEqual({
      visible: false,
      activeKey: null,
      primary: [],
      overflow: [],
      hasMoreBadge: false,
    });
  });

  it('re-sends the payload when the native bridge instance changes', () => {
    const callsA: string[] = [];
    const callsB: string[] = [];
    const payload: NativeNavStatePayload = {
      visible: true,
      activeKey: 'home',
      primary: [],
      overflow: [],
      hasMoreBadge: false,
    };

    installMockBridge((raw) => callsA.push(raw));
    expect(syncNativeNavState(payload)).toBe(true);

    installMockBridge((raw) => callsB.push(raw));
    expect(syncNativeNavState(payload)).toBe(true);

    expect(callsA).toHaveLength(1);
    expect(callsB).toHaveLength(1);
  });
});
