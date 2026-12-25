import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { useState } from 'react';
import { InboxManualMatchModal } from '../src/components/inbox/InboxManualMatchModal';
import type { AudibleBookMatch, AudioIdentifyResult, InboxStagedItem } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

const STAGED_ITEM = {
  id: 'item-1',
  sourceRelativePath: 'Brandon Sanderson/Mistborn/01 The Final Empire.m4b',
  title: 'The Final Empire',
  authors: ['Brandon Sanderson'],
  narrators: ['Michael Kramer'],
} as InboxStagedItem;

const CANDIDATE: AudibleBookMatch = {
  asin: 'B002V0QCYU',
  region: 'us',
  source: 'audible',
  title: 'Mistborn: The Final Empire',
  subtitle: 'Book 1',
  authors: ['Brandon Sanderson'],
  narrators: ['Michael Kramer'],
  seriesList: [{ name: 'Mistborn', sequence: '1' }],
  description: 'A heist story in a world of ash.',
  publisher: 'Macmillan Audio',
  publishedYear: 2008,
  publishedDate: null,
  language: 'English',
  isbn: null,
  durationSec: 88200,
  coverUrl: 'https://m.media-amazon.com/images/I/example.jpg',
  genres: ['Fantasy'],
  tags: ['Epic Fantasy'],
  abridged: false,
  explicit: false,
};

describe('InboxManualMatchModal', () => {
  let dom: DomTestEnvironment;

  beforeEach(() => {
    dom = setupDomEnvironment();
  });

  afterEach(() => {
    cleanup();
    dom.cleanup();
  });

  it('submits search edits, displays error and candidate results, previews covers, and applies a match', () => {
    let title = 'The Final Empire';
    let author = 'Brandon Sanderson';
    let narrator = 'Michael Kramer';
    let asin = '';
    let region: 'us' | 'uk' = 'us';
    let searchCount = 0;
    const captured: {
      applied: AudibleBookMatch | null;
      previewedCover: { src: string; title: string; subtitle?: string | null } | null;
    } = {
      applied: null,
      previewedCover: null,
    };

    const { getByLabelText, getByRole, getByText, rerender } = render(
      <InboxManualMatchModal
        matchingItem={STAGED_ITEM}
        matchProvider="auto"
        matchRegion={region}
        matchQueryTitle={title}
        matchQueryAuthor={author}
        matchQueryNarrator={narrator}
        matchQueryAsin={asin}
        matchSearching={false}
        matchSearchError="Provider timed out"
        matchResults={[]}
        onProviderChange={() => {}}
        onRegionChange={(v) => {
          region = v as 'us' | 'uk';
        }}
        onTitleChange={(v) => {
          title = v;
        }}
        onAuthorChange={(v) => {
          author = v;
        }}
        onNarratorChange={(v) => {
          narrator = v;
        }}
        onAsinChange={(v) => {
          asin = v;
        }}
        onSearch={() => {
          searchCount += 1;
        }}
        onApplyMatch={(c) => {
          captured.applied = c;
        }}
        onPreviewCover={(cover) => {
          captured.previewedCover = cover;
        }}
        onClose={() => {}}
      />
    );

    expect(getByText(STAGED_ITEM.sourceRelativePath)).toBeTruthy();
    expect(getByText('Provider timed out')).toBeTruthy();

    fireEvent.change(getByLabelText('Search title'), { target: { value: 'Mistborn' } });
    fireEvent.change(getByLabelText('Search author'), { target: { value: 'Sanderson' } });
    fireEvent.change(getByLabelText('Search narrator'), { target: { value: 'Sophie Aldred' } });
    fireEvent.change(getByLabelText('Search ASIN'), { target: { value: 'B002V0QCYU' } });
    expect(title).toBe('Mistborn');
    expect(author).toBe('Sanderson');
    expect(narrator).toBe('Sophie Aldred');
    expect(asin).toBe('B002V0QCYU');
    expect(getByLabelText('Audible region')).toBeTruthy();

    fireEvent.submit(getByLabelText('Search title').closest('form')!);
    expect(searchCount).toBe(1);

    // Render candidate with confidence score and cover preview
    rerender(
      <InboxManualMatchModal
        matchingItem={STAGED_ITEM}
        matchProvider="auto"
        matchQueryTitle={title}
        matchQueryAuthor={author}
        matchQueryAsin={asin}
        matchSearching={false}
        matchSearchError={null}
        matchResults={[CANDIDATE]}
        matchConfidences={{
          [CANDIDATE.asin]: {
            score: 96,
            breakdown: 'Title + author + duration match',
            durationLabel: 'exact match',
            sequenceStatus: 'match',
          },
        }}
        onProviderChange={() => {}}
        onTitleChange={() => {}}
        onAuthorChange={() => {}}
        onAsinChange={() => {}}
        onSearch={() => {}}
        onApplyMatch={(c) => {
          captured.applied = c;
        }}
        onPreviewCover={(cover) => {
          captured.previewedCover = cover;
        }}
        onClose={() => {}}
      />
    );

    expect(getByText('Mistborn: The Final Empire')).toBeTruthy();
    expect(getByText('96%')).toBeTruthy();
    expect(getByText('Mistborn #1')).toBeTruthy();

    fireEvent.click(getByLabelText('View larger cover for Mistborn: The Final Empire'));
    expect(captured.previewedCover?.src ?? null).toBe(CANDIDATE.coverUrl);

    // Clicking Select stages the match without auto-committing
    fireEvent.click(getByRole('button', { name: 'Select' }));
    expect(captured.applied).toBeNull();
    expect(getByRole('button', { name: 'Selected' })).toBeTruthy();

    // Clicking Save commits the selected match
    fireEvent.click(getByRole('button', { name: 'Save' }));
    expect(captured.applied?.asin).toBe('B002V0QCYU');
  });

  it('fills top metadata fields, scrolls to top on Select, and saves edited values on Save', () => {
    let applied: AudibleBookMatch | null = null;
    const scrollCalls: Array<ScrollToOptions | undefined> = [];

    function Harness() {
      const [title, setTitle] = useState('The Final Empire');
      const [author, setAuthor] = useState('Brandon Sanderson');
      const [narrator, setNarrator] = useState('');
      const [asin, setAsin] = useState('');

      return (
        <InboxManualMatchModal
          matchingItem={STAGED_ITEM}
          matchProvider="auto"
          matchQueryTitle={title}
          matchQueryAuthor={author}
          matchQueryNarrator={narrator}
          matchQueryAsin={asin}
          matchSearching={false}
          matchSearchError={null}
          matchResults={[CANDIDATE]}
          onProviderChange={() => {}}
          onTitleChange={setTitle}
          onAuthorChange={setAuthor}
          onNarratorChange={setNarrator}
          onAsinChange={setAsin}
          onSearch={() => {}}
          onApplyMatch={(c) => {
            applied = c;
          }}
          onClose={() => {}}
        />
      );
    }

    const { getByLabelText, getByRole, queryByRole } = render(<Harness />);

    // No Save button until a match is selected
    expect(queryByRole('button', { name: 'Save' })).toBeNull();

    const scrollContainer = getByLabelText('Search title').closest('form')!.parentElement!;
    scrollContainer.scrollTop = 320;
    scrollContainer.scrollTo = ((arg?: ScrollToOptions | number) => {
      if (typeof arg === 'object') {
        scrollCalls.push(arg);
        scrollContainer.scrollTop = arg.top ?? 0;
      }
    }) as typeof scrollContainer.scrollTo;

    fireEvent.click(getByRole('button', { name: 'Select' }));

    // Does not auto-commit
    expect(applied).toBeNull();
    // Scrolls to top
    expect(scrollCalls).toEqual([{ top: 0, behavior: 'smooth' }]);
    expect(scrollContainer.scrollTop).toBe(0);
    // Populates top metadata fields
    expect((getByLabelText('Search title') as HTMLInputElement).value).toBe(
      'Mistborn: The Final Empire'
    );
    expect((getByLabelText('Search author') as HTMLInputElement).value).toBe('Brandon Sanderson');
    expect((getByLabelText('Search narrator') as HTMLInputElement).value).toBe('Michael Kramer');
    expect((getByLabelText('Series') as HTMLInputElement).value).toBe('Mistborn');
    expect((getByLabelText('Series number') as HTMLInputElement).value).toBe('1');
    expect((getByLabelText('Search ASIN') as HTMLInputElement).value).toBe('B002V0QCYU');

    // User reviews and tweaks fields before clicking Save
    fireEvent.change(getByLabelText('Search title'), { target: { value: 'The Final Empire' } });
    fireEvent.change(getByLabelText('Search narrator'), {
      target: { value: 'Michael Kramer, Kate Reading' },
    });
    fireEvent.change(getByLabelText('Series'), { target: { value: 'Mistborn Era 1' } });
    fireEvent.change(getByLabelText('Series number'), { target: { value: '01' } });

    fireEvent.click(getByRole('button', { name: 'Save' }));

    expect(applied).not.toBeNull();
    expect(applied!.title).toBe('The Final Empire');
    expect(applied!.authors).toEqual(['Brandon Sanderson']);
    expect(applied!.narrators).toEqual(['Michael Kramer', 'Kate Reading']);
    expect(applied!.seriesList).toEqual([{ name: 'Mistborn Era 1', sequence: '01' }]);
    expect(applied!.asin).toBe('B002V0QCYU');
    // Preserves rich candidate metadata
    expect(applied!.coverUrl).toBe(CANDIDATE.coverUrl);
    expect(applied!.publisher).toBe('Macmillan Audio');
    expect(applied!.genres).toEqual(['Fantasy']);
  });

  it('stages Audio Transcript selection into the top fields and commits on Save', () => {
    let appliedAudio: AudioIdentifyResult | null = null;
    const itemWithTranscript = {
      ...STAGED_ITEM,
      audioTranscript:
        'GraphicAudio presents The Hero of Ages, book three of the Mistborn Saga by Brandon Sanderson, narrated by Terence Aselford.',
    } as InboxStagedItem;

    function Harness() {
      const [title, setTitle] = useState('The Hero of Ages');
      const [author, setAuthor] = useState('Brandon Sanderson');
      const [narrator, setNarrator] = useState('');
      const [asin, setAsin] = useState('');

      return (
        <InboxManualMatchModal
          matchingItem={itemWithTranscript}
          matchProvider="auto"
          matchQueryTitle={title}
          matchQueryAuthor={author}
          matchQueryNarrator={narrator}
          matchQueryAsin={asin}
          matchSearching={false}
          matchSearchError={null}
          matchResults={[]}
          onProviderChange={() => {}}
          onTitleChange={setTitle}
          onAuthorChange={setAuthor}
          onNarratorChange={setNarrator}
          onAsinChange={setAsin}
          onSearch={() => {}}
          onApplyMatch={() => {}}
          onApplyAudioCredits={(detected) => {
            appliedAudio = detected;
          }}
          onClose={() => {}}
        />
      );
    }

    const { getByLabelText, getByRole } = render(<Harness />);

    fireEvent.click(getByRole('button', { name: 'Select' }));
    expect(appliedAudio).toBeNull();

    fireEvent.change(getByLabelText('Search title'), {
      target: { value: 'The Hero of Ages (GraphicAudio)' },
    });
    fireEvent.click(getByRole('button', { name: 'Save' }));

    expect(appliedAudio).not.toBeNull();
    expect(appliedAudio!.title).toBe('The Hero of Ages (GraphicAudio)');
  });

  it('renders external provider links inside the source badge without duplicating provider names', () => {
    const hardcoverCand: AudibleBookMatch = {
      ...CANDIDATE,
      asin: '',
      externalId: 'hc:42',
      source: 'hardcover',
      sourceUrl: 'https://hardcover.app/books/nightblood',
      title: 'Nightblood',
    };
    const appleCand: AudibleBookMatch = {
      ...CANDIDATE,
      asin: '',
      externalId: 'itunes:99',
      source: 'itunes',
      sourceUrl: 'https://books.apple.com/us/audiobook/warbreaker/id99',
      title: 'Warbreaker',
    };
    const fallbackCand: AudibleBookMatch = {
      ...CANDIDATE,
      asin: 'B08KRL2DQT',
      externalId: 'hc:99',
      source: 'hardcover',
      sourceUrl: undefined,
      title: 'Warbreaker (Fallback)',
    };

    const { getAllByText, getByRole } = render(
      <InboxManualMatchModal
        matchingItem={STAGED_ITEM}
        matchProvider="auto"
        matchQueryTitle="Nightblood"
        matchQueryAuthor="Brandon Sanderson"
        matchQueryAsin=""
        matchSearching={false}
        matchSearchError={null}
        matchResults={[hardcoverCand, appleCand, CANDIDATE, fallbackCand]}
        onProviderChange={() => {}}
        onTitleChange={() => {}}
        onAuthorChange={() => {}}
        onAsinChange={() => {}}
        onSearch={() => {}}
        onApplyMatch={() => {}}
        onClose={() => {}}
      />
    );

    const hcLink = getByRole('link', { name: 'Hardcover' });
    expect(hcLink.getAttribute('href')).toBe('https://hardcover.app/books/nightblood');
    // Only two "Hardcover" labels across both Hardcover candidates (no duplicate badge + button)
    expect(getAllByText('Hardcover')).toHaveLength(2);

    const appleLink = getByRole('link', { name: 'Apple Books' });
    expect(appleLink.getAttribute('href')).toBe(
      'https://books.apple.com/us/audiobook/warbreaker/id99'
    );

    const audibleLink = getByRole('link', { name: 'Audible (US)' });
    expect(audibleLink.getAttribute('href')).toBe('https://www.audible.com/pd/B002V0QCYU');

    const fallbackAudibleLink = getByRole('link', { name: 'Audible' });
    expect(fallbackAudibleLink.getAttribute('href')).toBe('https://www.audible.com/pd/B08KRL2DQT');
  });

  it('places the search form, audio identify panel, and results inside a single scroll container', () => {
    const { getByLabelText, getByText } = render(
      <InboxManualMatchModal
        matchingItem={STAGED_ITEM}
        matchProvider="auto"
        matchQueryTitle="The Final Empire"
        matchQueryAuthor="Brandon Sanderson"
        matchQueryAsin=""
        matchSearching={false}
        matchSearchError={null}
        matchResults={[CANDIDATE]}
        onProviderChange={() => {}}
        onTitleChange={() => {}}
        onAuthorChange={() => {}}
        onAsinChange={() => {}}
        onSearch={() => {}}
        onApplyMatch={() => {}}
        onClose={() => {}}
      />
    );

    const form = getByLabelText('Search title').closest('form');
    const scrollContainer = form?.parentElement;
    expect(scrollContainer?.className).toContain('overflow-y-auto');
    expect(scrollContainer?.contains(getByText('Identify from Audio'))).toBe(true);
    expect(scrollContainer?.contains(getByText('Mistborn: The Final Empire'))).toBe(true);
  });

  it('shows a search prompt instead of empty results before the user has searched', () => {
    const { getByText, queryByText } = render(
      <InboxManualMatchModal
        matchingItem={STAGED_ITEM}
        matchProvider="auto"
        matchQueryTitle="The Final Empire"
        matchQueryAuthor="Brandon Sanderson"
        matchQueryAsin=""
        matchSearching={false}
        matchHasSearched={false}
        matchSearchError={null}
        matchResults={[]}
        onProviderChange={() => {}}
        onTitleChange={() => {}}
        onAuthorChange={() => {}}
        onAsinChange={() => {}}
        onSearch={() => {}}
        onApplyMatch={() => {}}
        onClose={() => {}}
      />
    );

    expect(
      getByText('Adjust the search fields above and click the search button to find matches.')
    ).toBeTruthy();
    expect(queryByText(/No .* matches found/i)).toBeNull();
  });

  it('renders audio preview play/pause and 5-second bidirectional seek controls in the modal header', () => {
    let toggleCount = 0;
    const seekDeltas: number[] = [];
    const itemWithTracks = {
      ...STAGED_ITEM,
      tracks: [
        {
          sourceRelativePath: 'Brandon Sanderson/Mistborn/01 The Final Empire.m4b',
          targetFilename: '01 The Final Empire.m4b',
          durationSec: 1200,
          sizeBytes: 1024,
        },
      ],
    } as InboxStagedItem;

    const { getByLabelText, getByText, rerender } = render(
      <InboxManualMatchModal
        matchingItem={itemWithTracks}
        matchProvider="auto"
        matchQueryTitle="The Final Empire"
        matchQueryAuthor="Brandon Sanderson"
        matchQueryAsin=""
        matchSearching={false}
        matchSearchError={null}
        matchResults={[]}
        previewActive={false}
        previewPlaying={false}
        previewLoading={false}
        previewTimeSec={0}
        onTogglePreview={() => {
          toggleCount += 1;
        }}
        onSeekPreview={(delta) => {
          seekDeltas.push(delta);
        }}
        onProviderChange={() => {}}
        onTitleChange={() => {}}
        onAuthorChange={() => {}}
        onAsinChange={() => {}}
        onSearch={() => {}}
        onApplyMatch={() => {}}
        onClose={() => {}}
      />
    );

    const rewindBtn = getByLabelText(
      'Rewind preview of The Final Empire 5 seconds'
    ) as HTMLButtonElement;
    const forwardBtn = getByLabelText(
      'Fast forward preview of The Final Empire 5 seconds'
    ) as HTMLButtonElement;
    // Seek buttons disabled before preview is active
    expect(rewindBtn.disabled).toBe(true);
    expect(forwardBtn.disabled).toBe(true);

    fireEvent.click(getByLabelText('Play preview of The Final Empire'));
    expect(toggleCount).toBe(1);

    // Rerender as active + playing at 12s
    rerender(
      <InboxManualMatchModal
        matchingItem={itemWithTracks}
        matchProvider="auto"
        matchQueryTitle="The Final Empire"
        matchQueryAuthor="Brandon Sanderson"
        matchQueryAsin=""
        matchSearching={false}
        matchSearchError={null}
        matchResults={[]}
        previewActive={true}
        previewPlaying={true}
        previewLoading={false}
        previewTimeSec={12}
        onTogglePreview={() => {
          toggleCount += 1;
        }}
        onSeekPreview={(delta) => {
          seekDeltas.push(delta);
        }}
        onProviderChange={() => {}}
        onTitleChange={() => {}}
        onAuthorChange={() => {}}
        onAsinChange={() => {}}
        onSearch={() => {}}
        onApplyMatch={() => {}}
        onClose={() => {}}
      />
    );

    expect(getByText('0:12')).toBeTruthy();
    fireEvent.click(getByLabelText('Rewind preview of The Final Empire 5 seconds'));
    fireEvent.click(getByLabelText('Fast forward preview of The Final Empire 5 seconds'));
    fireEvent.click(getByLabelText('Pause preview of The Final Empire'));

    expect(seekDeltas).toEqual([-5, 5]);
    expect(toggleCount).toBe(2);
  });
});
