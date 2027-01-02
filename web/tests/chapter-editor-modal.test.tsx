import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { ChapterEditorModal } from '../src/components/book-detail/ChapterEditorModal';
import { api } from '../src/lib/api';
import type { BookDetail } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

mock.module('../src/context/PlayerContext', () => ({
  usePlayerShallow: (selector: (state: unknown) => unknown) =>
    selector({
      isPlaying: false,
      togglePlay: mock(async () => {}),
    }),
}));

function makeBookDetail(): BookDetail {
  return {
    id: 'book-1',
    title: 'Test Audiobook',
    durationSec: 600,
    asin: null,
    tracks: [
      {
        id: 't1',
        index: 0,
        filename: 'test.m4b',
        durationSec: 600,
        streamUrl: '/api/books/book-1/tracks/t1/stream',
      },
    ],
    chapters: [
      { id: 'c1', index: 0, title: 'Opening', startSec: 0, endSec: 300 },
      { id: 'c2', index: 1, title: 'Ending', startSec: 300, endSec: 600 },
    ],
  } as unknown as BookDetail;
}

describe('ChapterEditorModal', () => {
  let dom: DomTestEnvironment;
  const origGetLatestSilence = api.getLatestSilenceDetect;
  const origUpdateChapters = api.updateBookChapters;

  beforeEach(() => {
    dom = setupDomEnvironment();
    api.getLatestSilenceDetect = mock(async () => ({
      status: 'none',
    })) as typeof api.getLatestSilenceDetect;
    api.updateBookChapters = mock(async () => ({
      chapters: [],
      sidecarUpdated: true,
    })) as typeof api.updateBookChapters;
  });

  afterEach(() => {
    api.getLatestSilenceDetect = origGetLatestSilence;
    api.updateBookChapters = origUpdateChapters;
    cleanup();
    dom.cleanup();
  });

  it('tracks dirty state from serialized snapshot and saves edited chapters', async () => {
    const onClose = mock(() => {});
    const onSaved = mock(async () => {});
    const view = render(
      <ChapterEditorModal
        isOpen={true}
        detail={makeBookDetail()}
        chapterBookStartById={
          new Map([
            ['c1', 0],
            ['c2', 300],
          ])
        }
        onClose={onClose}
        onSaved={onSaved}
      />
    );

    const saveBtn = view.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(true);
    expect(view.getByText('Saved to DB & metadata.json')).toBeTruthy();

    // Wait for modal to settle and modify a title via toolbar Auto-Number
    fireEvent.click(view.getByRole('button', { name: 'Auto-Number' }));
    expect(view.getByText('Unsaved changes')).toBeTruthy();
    expect(saveBtn.disabled).toBe(false);

    fireEvent.click(saveBtn);

    await waitFor(() => {
      expect(api.updateBookChapters).toHaveBeenCalledTimes(1);
    });
    expect(onSaved).toHaveBeenCalledWith(false);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('toggles collapsible tool panels and clears chapters through confirmation', () => {
    const view = render(
      <ChapterEditorModal
        isOpen={true}
        detail={makeBookDetail()}
        chapterBookStartById={
          new Map([
            ['c1', 0],
            ['c2', 300],
          ])
        }
        onClose={() => {}}
        onSaved={() => {}}
      />
    );

    fireEvent.click(view.getByRole('button', { name: 'Detect Silence' }));
    expect(view.getByLabelText('Noise Threshold (dB)')).toBeTruthy();

    fireEvent.click(view.getByRole('button', { name: 'Shift Times' }));
    expect(view.queryByLabelText('Noise Threshold (dB)')).toBeNull();
    expect(view.getByLabelText(/Offset in seconds/i)).toBeTruthy();

    fireEvent.click(view.getByRole('button', { name: 'Clear All' }));
    const confirmBtns = view.getAllByRole('button', { name: 'Clear All' });
    fireEvent.click(confirmBtns[confirmBtns.length - 1]!);

    expect(view.getByText('No chapters yet.')).toBeTruthy();
    expect(view.getByText('Unsaved changes')).toBeTruthy();
  });
});
