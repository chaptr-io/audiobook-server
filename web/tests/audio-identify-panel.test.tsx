import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import {
  AudioIdentifyPanel,
  buildAudioSearchParams,
  buildSelectedAudioSearchResult,
  type SelectedAudioMetadata,
} from '../src/components/shared/AudioIdentifyPanel';
import type { AudioIdentifyResult } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

const DETECTED_RESULT: AudioIdentifyResult = {
  provider: 'openai_compatible',
  model: 'whisper-1',
  title: 'On Basilisk Station',
  subtitle: null,
  authors: ['David Weber'],
  narrators: ['Allison Johnson'],
  series: 'Honor Harrington',
  seriesIndex: '2',
  publisher: 'Audible. Audible Frontiers',
  publishedYear: 1993,
  abridged: true,
  dramatized: true,
  transcript: 'Audible presents On Basilisk Station by David Weber.',
  elapsedMs: 26700,
};

describe('AudioIdentifyPanel', () => {
  let dom: DomTestEnvironment;

  beforeEach(() => {
    dom = setupDomEnvironment();
  });

  afterEach(() => {
    cleanup();
    dom.cleanup();
  });

  it('stacks detected items vertically with Author under Title, unchecked by default, and applies only checked items', async () => {
    const applied: SelectedAudioMetadata[] = [];

    const { getByRole, getByTestId, queryByText } = render(
      <AudioIdentifyPanel
        onIdentify={async () => DETECTED_RESULT}
        onUseForSearch={() => {}}
        onApplySelected={async (selection) => {
          applied.push(selection);
        }}
      />
    );

    fireEvent.click(getByRole('button', { name: 'Identify from Audio' }));

    const list = await waitFor(() => getByTestId('detected-audio-fields'));
    const labels = Array.from(list.querySelectorAll('label')).map((el) => el.textContent?.trim());

    expect(labels).toEqual([
      'Title: On Basilisk Station',
      'Author: David Weber',
      'Narrator: Allison Johnson',
      'Series: Honor Harrington #2',
      'Publisher: Audible. Audible Frontiers',
      'Published Year: 1993',
      'Edition: Dramatized / GraphicAudio',
      'Format: Abridged',
    ]);

    expect(queryByText(/Keep detected/i)).toBeNull();

    const checkboxes = Array.from(
      list.querySelectorAll('input[type="checkbox"]')
    ) as HTMLInputElement[];
    expect(checkboxes.length).toBe(8);
    expect(checkboxes.every((cb) => !cb.checked)).toBe(true);

    const applyBtn = getByRole('button', { name: 'Apply selected' }) as HTMLButtonElement;
    expect(applyBtn.disabled).toBe(true);

    fireEvent.click(getByRole('checkbox', { name: /Author:/i }));
    fireEvent.click(getByRole('checkbox', { name: /Series:/i }));
    fireEvent.click(getByRole('checkbox', { name: /Published Year:/i }));
    fireEvent.click(getByRole('checkbox', { name: /Edition:/i }));
    fireEvent.click(getByRole('checkbox', { name: /Format:/i }));

    const activeApplyBtn = getByRole('button', { name: 'Apply selected (5)' }) as HTMLButtonElement;
    expect(activeApplyBtn.disabled).toBe(false);

    fireEvent.click(activeApplyBtn);

    await waitFor(() => {
      expect(applied).toHaveLength(1);
    });

    expect(applied[0]).toEqual({
      fields: ['authors', 'series', 'publishedYear', 'dramatized', 'abridged'],
      authors: ['David Weber'],
      series: { name: 'Honor Harrington', sequence: '2' },
      publishedYear: 1993,
      dramatized: true,
      abridged: true,
      transcript: 'Audible presents On Basilisk Station by David Weber.',
    });

    await waitFor(() => {
      expect(checkboxes.every((cb) => !cb.checked)).toBe(true);
    });
  });

  it('keeps the saved transcript collapsed until the user clicks Show transcript', () => {
    const savedTranscript =
      'Podium Audio presents Unique, Book 12 of Welcome to the Multiverse, written by Sean Oswald, performed by Travis Bouldry.';

    const { getByRole, queryByText } = render(
      <AudioIdentifyPanel initialTranscript={savedTranscript} onUseForSearch={() => {}} />
    );

    fireEvent.click(getByRole('button', { name: 'Identify from Audio (Saved)' }));

    expect(getByRole('button', { name: 'Show transcript' })).toBeTruthy();
    expect(queryByText(savedTranscript)).toBeNull();

    fireEvent.click(getByRole('button', { name: 'Show transcript' }));
    expect(getByRole('button', { name: 'Hide transcript' })).toBeTruthy();
    expect(queryByText(savedTranscript)).not.toBeNull();
  });

  it('collapses and re-expands like Provider queries sent without re-running identification', async () => {
    let identifyCalls = 0;

    const { getByRole, queryByTestId } = render(
      <AudioIdentifyPanel
        onIdentify={async () => {
          identifyCalls += 1;
          return DETECTED_RESULT;
        }}
        onUseForSearch={() => {}}
      />
    );

    const headerBtn = getByRole('button', { name: 'Identify from Audio' });
    expect(headerBtn.getAttribute('aria-expanded')).toBe('false');
    expect(queryByTestId('audio-identify-panel-body')).toBeNull();

    fireEvent.click(headerBtn);
    await waitFor(() => {
      expect(queryByTestId('audio-identify-panel-body')).not.toBeNull();
    });
    expect(headerBtn.getAttribute('aria-expanded')).toBe('true');
    expect(identifyCalls).toBe(1);

    // Clicking the header collapses the panel without re-running onIdentify
    fireEvent.click(headerBtn);
    expect(headerBtn.getAttribute('aria-expanded')).toBe('false');
    expect(queryByTestId('audio-identify-panel-body')).toBeNull();
    expect(identifyCalls).toBe(1);

    // Clicking again re-expands the already-loaded result
    fireEvent.click(headerBtn);
    expect(headerBtn.getAttribute('aria-expanded')).toBe('true');
    expect(queryByTestId('audio-identify-panel-body')).not.toBeNull();
    expect(identifyCalls).toBe(1);
  });

  it('classifies detected fields against currentMetadata as new, differs (with Current value), or same', async () => {
    const { getByRole, getByTestId } = render(
      <AudioIdentifyPanel
        currentMetadata={{
          title: '  on basilisk station ',
          authors: ['David Weber'],
          narrators: [],
          series: 'Honor Harrington',
          seriesIndex: '1',
          publisher: null,
          publishedYear: 1992,
          dramatized: false,
          abridged: true,
        }}
        onIdentify={async () => DETECTED_RESULT}
        onUseForSearch={() => {}}
        onApplySelected={() => {}}
      />
    );

    fireEvent.click(getByRole('button', { name: 'Identify from Audio' }));

    const list = await waitFor(() => getByTestId('detected-audio-fields'));
    const rows = Array.from(list.querySelectorAll('label'));
    const byStatus = rows.map((row) => ({
      status: row.getAttribute('data-diff-status'),
      text: row.textContent?.replace(/\s+/g, ' ').trim(),
    }));

    expect(byStatus).toEqual([
      { status: 'same', text: 'Title: On Basilisk StationSame' },
      { status: 'same', text: 'Author: David WeberSame' },
      { status: 'new', text: 'Narrator: Allison JohnsonNew' },
      {
        status: 'differs',
        text: 'Series: Honor Harrington #2DiffersCurrent: Honor Harrington #1',
      },
      { status: 'new', text: 'Publisher: Audible. Audible FrontiersNew' },
      { status: 'differs', text: 'Published Year: 1993DiffersCurrent: 1992' },
      { status: 'new', text: 'Edition: Dramatized / GraphicAudioNew' },
      { status: 'same', text: 'Format: AbridgedSame' },
    ]);
  });

  it('searches using only checked fields via Search selected and disables it for non-searchable fields only', async () => {
    const searchPayloads: AudioIdentifyResult[] = [];

    const { getByRole } = render(
      <AudioIdentifyPanel
        onIdentify={async () => DETECTED_RESULT}
        onUseForSearch={(res) => {
          searchPayloads.push(res);
        }}
        onApplySelected={() => {}}
      />
    );

    fireEvent.click(getByRole('button', { name: 'Identify from Audio' }));

    const searchSelectedBtn = (await waitFor(() =>
      getByRole('button', { name: 'Search selected' })
    )) as HTMLButtonElement;
    expect(searchSelectedBtn.disabled).toBe(true);

    // Selecting only non-searchable fields keeps Search selected disabled
    fireEvent.click(getByRole('checkbox', { name: /Published Year:/i }));
    fireEvent.click(getByRole('checkbox', { name: /Format:/i }));
    expect(searchSelectedBtn.disabled).toBe(true);

    // Selecting searchable fields enables Search selected and passes only checked fields
    fireEvent.click(getByRole('checkbox', { name: /Author:/i }));
    fireEvent.click(getByRole('checkbox', { name: /Narrator:/i }));
    expect(searchSelectedBtn.disabled).toBe(false);

    fireEvent.click(searchSelectedBtn);

    expect(searchPayloads).toHaveLength(1);
    expect(searchPayloads[0]).toMatchObject({
      title: null,
      subtitle: null,
      authors: ['David Weber'],
      narrators: ['Allison Johnson'],
      series: null,
      seriesIndex: null,
      publisher: null,
      publishedYear: 1993,
      dramatized: false,
      abridged: true,
    });
  });

  it('builds search params strictly from selected fields including series-only and dramatized-only', () => {
    expect(
      buildAudioSearchParams(
        buildSelectedAudioSearchResult(DETECTED_RESULT, new Set(['publisher']))
      )
    ).toEqual({
      title: '',
      author: '',
      narrator: '',
      publisher: 'Audible. Audible Frontiers',
      series: '',
      seriesIndex: '',
    });

    expect(
      buildAudioSearchParams(buildSelectedAudioSearchResult(DETECTED_RESULT, new Set(['series'])))
    ).toEqual({
      title: 'Honor Harrington 2',
      author: '',
      narrator: '',
      publisher: '',
      series: 'Honor Harrington',
      seriesIndex: '2',
    });

    expect(
      buildAudioSearchParams(
        buildSelectedAudioSearchResult(DETECTED_RESULT, new Set(['dramatized']))
      )
    ).toEqual({
      title: 'GraphicAudio',
      author: '',
      narrator: '',
      publisher: '',
      series: '',
      seriesIndex: '',
    });

    expect(
      buildAudioSearchParams(
        buildSelectedAudioSearchResult(DETECTED_RESULT, new Set(['title', 'dramatized']))
      )
    ).toEqual({
      title: 'On Basilisk Station (GraphicAudio)',
      author: '',
      narrator: '',
      publisher: '',
      series: '',
      seriesIndex: '',
    });
  });
});
