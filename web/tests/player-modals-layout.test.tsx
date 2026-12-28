import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { BookmarksModal } from '../src/components/player/BookmarksModal';
import { ChaptersModal } from '../src/components/player/ChaptersModal';
import { PlaybackHistoryModal } from '../src/components/player/PlaybackHistoryModal';
import { PLAYER_MODAL_PANEL_CLASS } from '../src/components/player/PlayerModalTabs';
import type { BookTimeline } from '../src/lib/chapters';
import type { PlaybackPositionHistoryEntry } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

const initialDom = setupDomEnvironment();
const { cleanup, fireEvent, render, waitFor } = await import('@testing-library/react');
initialDom.cleanup();

const EMPTY_TIMELINE: BookTimeline = {
  tracks: [],
  trackOffsets: [],
  chapters: [],
  totalDurationSec: 0,
  hasSelectableChapters: false,
  chapterSource: 'none',
};

const SAMPLE_HISTORY_ENTRY: PlaybackPositionHistoryEntry = {
  id: 'hist-1',
  bookId: 'book-1',
  trackId: 'track-1',
  positionSec: 120,
  chapterTitle: 'Chapter 1',
  reason: 'seek',
  createdAt: new Date().toISOString(),
};

describe('Tabbed player modals sizing consistency', () => {
  it('uses a fixed desktop height without viewport-relative vh/dvh units', () => {
    expect(PLAYER_MODAL_PANEL_CLASS).toContain('sm:h-[42rem]');
    expect(PLAYER_MODAL_PANEL_CLASS).not.toMatch(/\b\d*d?vh\b/);
  });

  it('applies identical panel sizing classes across Chapters, Bookmarks, and History modals', () => {
    const chaptersHtml = renderToStaticMarkup(
      <ChaptersModal
        bookTitle="Assassins' Academy"
        chapters={[]}
        chapterSource="chapter"
        activeChapterId={null}
        isPlaying={false}
        onSelectChapter={() => {}}
        onSwitchTab={() => {}}
        onClose={() => {}}
      />
    );

    const bookmarksHtml = renderToStaticMarkup(
      <BookmarksModal
        bookTitle="Assassins' Academy"
        bookmarks={[]}
        timeline={EMPTY_TIMELINE}
        onSwitchTab={() => {}}
        onCreateBookmark={async () => null}
        onUpdateBookmark={async () => null}
        onDeleteBookmark={async () => {}}
        onJumpToBookmark={() => {}}
        onClose={() => {}}
      />
    );

    const historyHtml = renderToStaticMarkup(
      <PlaybackHistoryModal
        isOpen
        bookTitle="Assassins' Academy"
        entries={[]}
        onSwitchTab={() => {}}
        onClose={() => {}}
        onJump={() => {}}
        onClear={() => {}}
      />
    );

    for (const html of [chaptersHtml, bookmarksHtml, historyHtml]) {
      expect(html).toContain('ui-modal-panel');
      expect(html).toContain('max-h-full');
      expect(html).toContain(PLAYER_MODAL_PANEL_CLASS);
      expect(html).toContain('mt-0.5 truncate text-xs text-stone-400');
    }
  });

  it('omits nested <dialog> wrappers when rendered in embedded mode inside a persistent modal shell', () => {
    const chaptersHtml = renderToStaticMarkup(
      <ChaptersModal
        embedded
        bookTitle="Assassins' Academy"
        chapters={[]}
        chapterSource="chapter"
        activeChapterId={null}
        isPlaying={false}
        onSelectChapter={() => {}}
        onSwitchTab={() => {}}
        onClose={() => {}}
      />
    );

    const bookmarksHtml = renderToStaticMarkup(
      <BookmarksModal
        embedded
        bookTitle="Assassins' Academy"
        bookmarks={[]}
        timeline={EMPTY_TIMELINE}
        onSwitchTab={() => {}}
        onCreateBookmark={async () => null}
        onUpdateBookmark={async () => null}
        onDeleteBookmark={async () => {}}
        onJumpToBookmark={() => {}}
        onClose={() => {}}
      />
    );

    const historyHtml = renderToStaticMarkup(
      <PlaybackHistoryModal
        embedded
        isOpen
        bookTitle="Assassins' Academy"
        entries={[]}
        onSwitchTab={() => {}}
        onClose={() => {}}
        onJump={() => {}}
        onClear={() => {}}
      />
    );

    for (const html of [chaptersHtml, bookmarksHtml, historyHtml]) {
      expect(html).not.toContain('<dialog');
      expect(html).toContain('role="tablist"');
      expect(html).toContain('Close');
    }
  });

  it('uses fixed desktop heights without viewport-relative vh/dvh units on other tabbed modals', () => {
    const playerSettingsSrc = readFileSync(
      join(import.meta.dir, '../src/components/player/PlayerSettingsModal.tsx'),
      'utf8'
    );
    expect(playerSettingsSrc).toContain('md:h-[42rem]');
    expect(playerSettingsSrc).not.toContain('md:h-auto');
    expect(playerSettingsSrc).not.toMatch(/\b\d+d?vh\b/);
    expect(playerSettingsSrc).toContain('backdropClassName="max-md:bg-stone-950"');
    expect(playerSettingsSrc).toContain('viewportClassName="max-md:!p-0"');
    expect(playerSettingsSrc).not.toContain('md:!p-4');
    expect(playerSettingsSrc).toContain('<Tabs.List');

    const fileInfoSrc = readFileSync(
      join(import.meta.dir, '../src/components/player/FileInfoModal.tsx'),
      'utf8'
    );
    expect(fileInfoSrc).toContain('backdropClassName="max-md:bg-stone-950"');
    expect(fileInfoSrc).toContain('viewportClassName="max-md:!p-0"');
    expect(fileInfoSrc).not.toContain('md:!p-4');
    expect(fileInfoSrc).not.toMatch(/\b\d+d?vh\b/);

    const mobileSheetSrc = readFileSync(
      join(import.meta.dir, '../src/components/player/MobileNowPlayingSheet.tsx'),
      'utf8'
    );
    expect(mobileSheetSrc).not.toContain('max-h-[82dvh]');
    expect(mobileSheetSrc).toContain('variant="sheet"');
    expect(mobileSheetSrc).toContain('modal-sheet-safe-bottom');

    const scheduleModalSrc = readFileSync(
      join(import.meta.dir, '../src/components/admin/ScheduleModal.tsx'),
      'utf8'
    );
    expect(scheduleModalSrc).toContain('sm:h-[42rem]');
    expect(scheduleModalSrc).not.toMatch(/\b\d+d?vh\b/);

    const batchManualMatchSrc = readFileSync(
      join(import.meta.dir, '../src/components/batch/BatchManualMatchModal.tsx'),
      'utf8'
    );
    expect(batchManualMatchSrc).toContain('sm:h-[34rem]');
    expect(batchManualMatchSrc).not.toMatch(/\b\d+d?vh\b/);
  });
});

describe('PlaybackHistoryModal clear confirmation', () => {
  let dom: DomTestEnvironment;

  beforeEach(() => {
    dom = setupDomEnvironment();
  });

  afterEach(() => {
    cleanup();
    dom.cleanup();
  });

  it('requires confirmation before invoking onClear', async () => {
    const onClear = mock(async () => {});
    const { getByRole, queryByText, getByText } = render(
      <PlaybackHistoryModal
        embedded
        isOpen
        bookTitle="Assassins' Academy"
        entries={[SAMPLE_HISTORY_ENTRY]}
        onClose={() => {}}
        onJump={() => {}}
        onClear={onClear}
      />
    );

    fireEvent.click(getByRole('button', { name: 'Clear' }));
    expect(onClear).not.toHaveBeenCalled();
    expect(getByText('Clear Playback History?')).toBeTruthy();

    fireEvent.click(getByRole('button', { name: 'Cancel' }));
    expect(onClear).not.toHaveBeenCalled();
    expect(queryByText('Clear Playback History?')).toBeNull();

    fireEvent.click(getByRole('button', { name: 'Clear' }));
    fireEvent.click(getByRole('button', { name: 'Clear History' }));

    await waitFor(() => {
      expect(onClear).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(queryByText('Clear Playback History?')).toBeNull();
    });
  });
});
