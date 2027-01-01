import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { BookmarksModal } from '../src/components/player/BookmarksModal';
import { ChaptersModal } from '../src/components/player/ChaptersModal';
import { AudioBoostEqPanel } from '../src/components/player/controls/AudioBoostEqPanel';
import { FileInfoContent } from '../src/components/player/FileInfoModal';
import { PLAYER_MODAL_PANEL_CLASS } from '../src/components/player/PlayerModalTabs';
import { useDownloadsStore } from '../src/context/DownloadsContext';
import type { BookTimeline } from '../src/lib/chapters';
import type { BookDetail, Track } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

const initialDom = setupDomEnvironment();
const { cleanup, render } = await import('@testing-library/react');
initialDom.cleanup();

const EMPTY_TIMELINE: BookTimeline = {
  tracks: [],
  trackOffsets: [],
  chapters: [],
  totalDurationSec: 0,
  hasSelectableChapters: false,
  chapterSource: 'none',
};

const SAMPLE_TRACK = {
  id: 'track-1',
  filename: 'book.m4b',
  durationSec: 3600,
  sizeBytes: 50_000_000,
  codec: 'aac',
  bitrate: 128_000,
  sampleRate: 44100,
  channels: 2,
} as unknown as Track;

const SAMPLE_BOOK: BookDetail = {
  id: 'book-audit-1',
  title: 'Audit Test Book',
  author: 'Test Author',
  narrator: null,
  series: null,
  seriesIndex: null,
  description: null,
  durationSec: 3600,
  coverUrl: null,
  missingAt: null,
  tracks: [SAMPLE_TRACK],
  chapters: [],
  versions: [],
  activeVersionId: null,
  loudness: null,
} as unknown as BookDetail;

describe('Player UI audit regressions', () => {
  let dom: DomTestEnvironment;

  beforeEach(() => {
    dom = setupDomEnvironment();
  });

  afterEach(() => {
    cleanup();
    useDownloadsStore.setState({ itemsMap: {} });
    dom.cleanup();
  });

  it('uses theme-modal-shadow and animate-modal-in on PLAYER_MODAL_PANEL_CLASS', () => {
    expect(PLAYER_MODAL_PANEL_CLASS).toContain('theme-modal-shadow');
    expect(PLAYER_MODAL_PANEL_CLASS).toContain('animate-modal-in');
    expect(PLAYER_MODAL_PANEL_CLASS).not.toContain('shadow-2xl');
  });

  it('hides Bookmarks and History tabs in ChaptersModal when onSwitchTab is omitted (isPreviewOnly)', () => {
    const html = renderToStaticMarkup(
      <ChaptersModal
        embedded
        bookTitle="Inbox Preview"
        chapters={[]}
        chapterSource="track"
        activeChapterId={null}
        isPlaying={false}
        onSelectChapter={() => {}}
        onClose={() => {}}
      />
    );
    expect(html).not.toContain('Bookmarks');
    expect(html).not.toContain('History');
  });

  it('derives FileInfoContent playback source from live playbackSource even when book is downloaded', () => {
    useDownloadsStore.setState({
      itemsMap: {
        [SAMPLE_BOOK.id]: {
          bookId: SAMPLE_BOOK.id,
          status: 'downloaded',
          bytesDownloaded: 50_000_000,
          totalBytes: 50_000_000,
          syncStatus: 'synced',
        } as never,
      },
    });

    const streamHtml = renderToStaticMarkup(
      <FileInfoContent
        book={SAMPLE_BOOK}
        currentTrack={SAMPLE_TRACK}
        playbackSource="stream"
        context="player"
      />
    );
    expect(streamHtml).toContain('Streaming');
    expect(streamHtml).not.toContain('Downloaded (Offline ready)');

    const localHtml = renderToStaticMarkup(
      <FileInfoContent
        book={SAMPLE_BOOK}
        currentTrack={SAMPLE_TRACK}
        playbackSource="local"
        context="player"
      />
    );
    expect(localHtml).toContain('Downloaded (Offline ready)');
  });

  it('does not render a redundant 0 dB Reset button in mobile AudioBoostEqPanel header', () => {
    const onSetVolumeBoostDb = mock(() => {});
    const { queryByRole } = render(
      <AudioBoostEqPanel
        variant="mobile"
        hasLoudnessAnalysis={false}
        autoNormalizeEnabled={false}
        autoNormalizeGainDb={0}
        drcEnabled={false}
        hasBookAutoNormalizeOverride={false}
        hasBookDrcOverride={false}
        volumeBoostDb={6}
        defaultVolumeBoostDb={6}
        hasBookBoostOverride={false}
        eqPreset="off"
        eqBands={[0, 0, 0, 0, 0]}
        hasBookEqOverride={false}
        onSetAutoNormalizeEnabled={() => {}}
        onSetDrcEnabled={() => {}}
        onResetBookAutoNormalizeToDefault={() => {}}
        onResetBookDrcToDefault={() => {}}
        onSetVolumeBoostDb={onSetVolumeBoostDb}
        onResetBookBoostToDefault={() => {}}
        onSelectEqPreset={() => {}}
        onChangeEqBand={() => {}}
        onResetBookEqToDefault={() => {}}
      />
    );

    expect(queryByRole('button', { name: 'Reset' })).toBeNull();
  });

  it('ignores Escape in BookmarksModal when event is already defaultPrevented', () => {
    const onClose = mock(() => {});
    render(
      <BookmarksModal
        embedded
        bookTitle="Audit Book"
        bookmarks={[]}
        timeline={EMPTY_TIMELINE}
        onCreateBookmark={async () => null}
        onUpdateBookmark={async () => null}
        onDeleteBookmark={async () => {}}
        onJumpToBookmark={() => {}}
        onClose={onClose}
      />
    );

    const preventedEvent = new dom.window.KeyboardEvent('keydown', {
      key: 'Escape',
      cancelable: true,
    });
    preventedEvent.preventDefault();
    dom.window.dispatchEvent(preventedEvent);
    expect(onClose).not.toHaveBeenCalled();

    const normalEvent = new dom.window.KeyboardEvent('keydown', {
      key: 'Escape',
      cancelable: true,
    });
    dom.window.dispatchEvent(normalEvent);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
