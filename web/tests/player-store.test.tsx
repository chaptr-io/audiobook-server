import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { act, cleanup, render } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  useOptionalPlayerPreferences,
  useOptionalPlayerState,
  usePlayerSelector,
  usePlayerShallow,
  usePlayerTimeSelector,
} from '../src/context/PlayerContext';
import { releaseActivePlayerIfTargetingBooks } from '../src/context/player/release-audio-handle';
import { resetPlayerStores, usePlayerStore, usePlayerTimeStore } from '../src/stores/player-store';
import type { BookDetail, Chapter } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

describe('player Zustand stores & selector isolation', () => {
  let dom: DomTestEnvironment;

  beforeEach(() => {
    dom = setupDomEnvironment();
    resetPlayerStores();
  });

  afterEach(() => {
    cleanup();
    resetPlayerStores();
    dom.cleanup();
  });

  it('isolates PlayerStore selectors from high-frequency PlayerTimeStore ticks and unrelated fields', () => {
    let isPlayingRenders = 0;
    let chapterRenders = 0;

    function PlayingProbe() {
      isPlayingRenders += 1;
      const isPlaying = usePlayerSelector((s) => s.isPlaying);
      return <span>{String(isPlaying)}</span>;
    }

    function ChapterProbe() {
      chapterRenders += 1;
      const activeChapter = usePlayerTimeSelector((s) => s.activeChapter);
      return <span>{activeChapter?.title ?? 'none'}</span>;
    }

    render(
      <>
        <PlayingProbe />
        <ChapterProbe />
      </>
    );
    expect(isPlayingRenders).toBe(1);
    expect(chapterRenders).toBe(1);

    const ch1 = { id: 'ch-1', title: 'Chapter 1', startSec: 0, endSec: 600 } as Chapter;

    // Update activeChapter once
    act(() => {
      usePlayerTimeStore.setState({ activeChapter: ch1, currentTime: 10, overallTime: 10 });
    });
    expect(isPlayingRenders).toBe(1);
    expect(chapterRenders).toBe(2);

    // High-frequency time ticks with same activeChapter -> neither probe re-renders
    act(() => {
      usePlayerTimeStore.setState({ currentTime: 10.25, overallTime: 10.25 });
      usePlayerTimeStore.setState({ currentTime: 10.5, overallTime: 10.5 });
      usePlayerTimeStore.setState({ currentTime: 10.75, overallTime: 10.75 });
    });
    expect(isPlayingRenders).toBe(1);
    expect(chapterRenders).toBe(2);

    // Unrelated PlayerStore fields (volume, eqPreset, rewindSec) -> PlayingProbe does NOT re-render
    act(() => {
      usePlayerStore.setState({ volume: 0.5, eqPreset: 'vocal_clarity', rewindSec: 15 });
    });
    expect(isPlayingRenders).toBe(1);

    // Flipping isPlaying -> only PlayingProbe re-renders
    act(() => {
      usePlayerStore.setState({ isPlaying: true });
    });
    expect(isPlayingRenders).toBe(2);
    expect(chapterRenders).toBe(2);
  });

  it('releases active player imperatively via releaseActivePlayerIfTargetingBooks without subscribing', async () => {
    const closePlayer = mock(() => {});
    usePlayerStore.setState({
      mounted: true,
      book: { id: 'book-42', title: 'Active Book' } as BookDetail,
      closePlayer,
    });

    const skipped = await releaseActivePlayerIfTargetingBooks(['book-99'], 0);
    expect(skipped).toBe(false);
    expect(closePlayer).toHaveBeenCalledTimes(0);

    const released = await releaseActivePlayerIfTargetingBooks(['book-42'], 0);
    expect(released).toBe(true);
    expect(closePlayer).toHaveBeenCalledTimes(1);
  });

  it('resets stores cleanly and returns safe defaults during SSR without PlayerProvider', () => {
    usePlayerStore.setState({
      mounted: true,
      isPlaying: true,
      searchAllLibraries: true,
    });
    usePlayerTimeStore.setState({ mounted: true, currentTime: 42 });

    resetPlayerStores();
    expect(usePlayerStore.getState().mounted).toBe(false);
    expect(usePlayerStore.getState().isPlaying).toBe(false);
    expect(usePlayerTimeStore.getState().currentTime).toBe(0);

    function SsrProbe() {
      const optState = useOptionalPlayerState();
      const optPrefs = useOptionalPlayerPreferences();
      const { mounted, isPlaying } = usePlayerShallow((s) => ({
        mounted: s.mounted,
        isPlaying: s.isPlaying,
      }));
      return (
        <div>
          {String(optState === null)}:{String(optPrefs === null)}:{String(mounted)}:
          {String(isPlaying)}
        </div>
      );
    }

    const html = renderToStaticMarkup(<SsrProbe />);
    expect(html).toContain('true:true:false:false');
  });
});
