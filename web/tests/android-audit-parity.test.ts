import { afterEach, describe, expect, it, mock } from 'bun:test';
import {
  type AudiobookNativeBridge,
  getNativeDownloadsSnapshot,
  nativePlayBook,
  nativeResetBookAudioOverride,
} from '../src/lib/native-bridge';

type WindowLike = { AudiobookNative?: Partial<AudiobookNativeBridge> };
const g = globalThis as unknown as { window?: WindowLike };

let hadWindowBefore = false;
let prevBridge: Partial<AudiobookNativeBridge> | undefined;

function setBridge(bridge: Partial<AudiobookNativeBridge>) {
  hadWindowBefore = typeof g.window !== 'undefined';
  if (!g.window) {
    g.window = {};
  }
  prevBridge = g.window.AudiobookNative;
  g.window.AudiobookNative = bridge;
}

describe('Android audit parity bridge helpers', () => {
  afterEach(() => {
    if (!hadWindowBefore) {
      delete g.window;
    } else if (g.window) {
      if (prevBridge === undefined) {
        delete g.window.AudiobookNative;
      } else {
        g.window.AudiobookNative = prevBridge;
      }
    }
  });

  it('nativePlayBook uses playBookWithVersion when available and falls back to 4-arg playBook on older APKs', () => {
    const playBook = mock(() => {});
    const playBookWithVersion = mock(() => {});
    setBridge({ isAndroid: () => true, playBook, playBookWithVersion });

    expect(nativePlayBook('book-1', 't-1', 42, true, 'ver-2')).toBe(true);
    expect(playBookWithVersion).toHaveBeenCalledWith('book-1', 't-1', 42, true, 'ver-2');
    expect(playBook).not.toHaveBeenCalled();

    g.window!.AudiobookNative = { isAndroid: () => true, playBook };
    expect(nativePlayBook('book-1', 't-1', 42, true, 'ver-2')).toBe(true);
    expect(playBook).toHaveBeenCalledWith('book-1', 't-1', 42, true);
  });

  it('nativeResetBookAudioOverride feature-detects resetBookAudioOverride cleanly', () => {
    const resetBookAudioOverride = mock(() => {});
    setBridge({ isAndroid: () => true, resetBookAudioOverride });
    expect(nativeResetBookAudioOverride('rate')).toBe(true);
    expect(resetBookAudioOverride).toHaveBeenCalledWith('rate');

    g.window!.AudiobookNative = { isAndroid: () => true };
    expect(nativeResetBookAudioOverride('rate')).toBe(false);
  });

  it('getNativeDownloadsSnapshot rejects malformed empty object JSON instead of throwing on items iteration', () => {
    setBridge({
      isAndroid: () => true,
      getDownloadsJson: () => '{}',
    });
    expect(getNativeDownloadsSnapshot()).toBeNull();

    g.window!.AudiobookNative = {
      isAndroid: () => true,
      getDownloadsJson: () =>
        JSON.stringify({ items: [], totalBytes: 0, availableBytes: 1000, pendingSyncCount: 0 }),
    };
    expect(getNativeDownloadsSnapshot()?.items).toEqual([]);
  });
});
