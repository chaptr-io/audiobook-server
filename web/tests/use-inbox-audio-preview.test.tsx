import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { act, cleanup, renderHook } from '@testing-library/react';
import { useInboxAudioPreview } from '../src/components/inbox/useInboxAudioPreview';
import type { InboxStagedItem } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

class FakeAudio {
  src = '';
  preload = '';
  paused = true;
  currentTime = 0;
  duration = 120;
  private listeners = new Map<string, Set<() => void>>();

  addEventListener(event: string, listener: () => void) {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(listener);
  }

  removeEventListener(event: string, listener: () => void) {
    this.listeners.get(event)?.delete(listener);
  }

  getAttribute(name: string) {
    return name === 'src' ? this.src || null : null;
  }

  emit(event: string) {
    for (const listener of this.listeners.get(event) ?? []) {
      listener();
    }
  }

  play() {
    this.paused = false;
    this.emit('playing');
    return Promise.resolve();
  }

  pause() {
    this.paused = true;
    this.emit('pause');
  }

  removeAttribute(name: string) {
    if (name === 'src') {
      this.src = '';
    }
  }

  load() {}
}

function makeItem(id: string): InboxStagedItem {
  return {
    id,
    sourceRelativePath: `${id}.m4b`,
    tracks: [
      {
        filename: `${id}.m4b`,
        sourceRelativePath: `${id}.m4b`,
        targetFilename: `${id}.m4b`,
        title: id,
        discNumber: null,
        trackNumber: 1,
        durationSec: 120,
        sizeBytes: 1024,
      },
    ],
  } as InboxStagedItem;
}

let dom: DomTestEnvironment;
let originalAudio: typeof globalThis.Audio;
let latestAudio: FakeAudio | null = null;

beforeEach(() => {
  dom = setupDomEnvironment();
  originalAudio = globalThis.Audio;
  latestAudio = null;
  globalThis.Audio = function MockAudio() {
    const instance = new FakeAudio();
    latestAudio = instance;
    return instance;
  } as unknown as typeof Audio;
});

afterEach(() => {
  try {
    cleanup();
  } finally {
    globalThis.Audio = originalAudio;
    dom.cleanup();
  }
});

describe('useInboxAudioPreview handleSeekItemPreview', () => {
  it('seeks forward and backward by 5s, clamps to [0, duration], and ignores inactive items', async () => {
    const item1 = makeItem('item-1');
    const item2 = makeItem('item-2');

    const { result } = renderHook(() =>
      useInboxAudioPreview({
        items: [item1, item2],
        isMainPlayerPlaying: false,
        toggleMainPlayerPlay: () => {},
      })
    );

    // Seeking before starting any preview is a no-op
    act(() => {
      result.current.handleSeekItemPreview(item1, 5);
    });
    expect(result.current.previewTimeSec).toBe(0);

    // Start preview on item1
    await act(async () => {
      await result.current.handleToggleItemPreview(item1);
    });
    expect(latestAudio).not.toBeNull();
    expect(result.current.previewItemId).toBe('item-1');

    // Fast forward +5s twice -> 10s
    act(() => {
      result.current.handleSeekItemPreview(item1, 5);
      result.current.handleSeekItemPreview(item1, 5);
    });
    expect(latestAudio!.currentTime).toBe(10);
    expect(result.current.previewTimeSec).toBe(10);

    // Rewind -5s -> 5s
    act(() => {
      result.current.handleSeekItemPreview(item1, -5);
    });
    expect(latestAudio!.currentTime).toBe(5);
    expect(result.current.previewTimeSec).toBe(5);

    // Rewind past 0 clamps to 0
    act(() => {
      result.current.handleSeekItemPreview(item1, -5);
      result.current.handleSeekItemPreview(item1, -5);
    });
    expect(latestAudio!.currentTime).toBe(0);
    expect(result.current.previewTimeSec).toBe(0);

    // Fast forward past duration clamps to duration
    latestAudio!.currentTime = 118;
    act(() => {
      result.current.handleSeekItemPreview(item1, 5);
    });
    expect(latestAudio!.currentTime).toBe(120);
    expect(result.current.previewTimeSec).toBe(120);

    // Seeking another item while item1 is active is ignored
    act(() => {
      result.current.handleSeekItemPreview(item2, -5);
    });
    expect(latestAudio!.currentTime).toBe(120);
    expect(result.current.previewTimeSec).toBe(120);
  });
});
