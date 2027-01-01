import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { toast } from 'sonner';
import { InboxManualMatchModal } from '../src/components/inbox/InboxManualMatchModal';
import type { SelectedAudioMetadata } from '../src/components/shared/AudioIdentifyPanel';
import type { AudibleBookMatch, InboxStagedItem } from '../src/types/api';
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

  it('keeps search inputs untouched on Select, scrolls to the selected match panel, and saves candidate metadata on Save', () => {
    let applied: AudibleBookMatch | null = null;
    let appliedFields: Set<string> | undefined;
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
          onApplyMatch={(c, fields) => {
            applied = c;
            appliedFields = fields;
          }}
          onClose={() => {}}
        />
      );
    }

    const { getByLabelText, getByRole, queryByRole } = render(<Harness />);

    // No Save button until a match is selected
    expect(queryByRole('button', { name: 'Save' })).toBeNull();

    const scrollContainer = getByLabelText('Search title').closest('form')!.parentElement!;
    scrollContainer.scrollTop = 500;
    scrollContainer.scrollTo = ((arg?: ScrollToOptions | number) => {
      if (typeof arg === 'object') {
        scrollCalls.push(arg);
        scrollContainer.scrollTop = arg.top ?? 0;
      }
    }) as typeof scrollContainer.scrollTo;

    const origGetRect = HTMLElement.prototype.getBoundingClientRect;
    const rectSpy = spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      function (this: HTMLElement) {
        if (this === scrollContainer) {
          return { top: 100 } as DOMRect;
        }
        if (this.getAttribute('data-testid') === 'inbox-selected-match-panel') {
          // Panel sits 280px below the top of the scroll container (at scrollTop 500, rect.top = -120)
          return { top: -120 } as DOMRect;
        }
        return origGetRect.call(this);
      }
    );

    try {
      fireEvent.click(getByRole('button', { name: 'Select' }));
    } finally {
      rectSpy.mockRestore();
    }

    // Does not auto-commit
    expect(applied).toBeNull();
    // Scrolls to the top of the selected match panel (500 + (-120 - 100) - 12 = 268)
    expect(scrollCalls).toEqual([{ top: 268, behavior: 'smooth' }]);
    expect(scrollContainer.scrollTop).toBe(268);
    // Leaves search query inputs untouched
    expect((getByLabelText('Search title') as HTMLInputElement).value).toBe('The Final Empire');
    expect((getByLabelText('Search author') as HTMLInputElement).value).toBe('Brandon Sanderson');
    expect((getByLabelText('Search narrator') as HTMLInputElement).value).toBe('');
    expect((getByLabelText('Search ASIN') as HTMLInputElement).value).toBe('');

    // Changed fields default checked; Same fields (Authors) default unchecked
    expect((getByLabelText('Apply Title') as HTMLInputElement).checked).toBe(true);
    expect((getByLabelText('Apply Authors') as HTMLInputElement).checked).toBe(false);

    fireEvent.click(getByRole('button', { name: 'Save' }));

    expect(applied).not.toBeNull();
    expect(applied!.title).toBe('Mistborn: The Final Empire');
    expect(applied!.authors).toEqual(['Brandon Sanderson']);
    expect(applied!.narrators).toEqual(['Michael Kramer']);
    expect(applied!.seriesList).toEqual([{ name: 'Mistborn', sequence: '1' }]);
    expect(applied!.asin).toBe('B002V0QCYU');
    expect(applied!.coverUrl).toBe(CANDIDATE.coverUrl);
    expect(applied!.publisher).toBe('Macmillan Audio');
    expect(applied!.genres).toEqual(['Fantasy']);
    expect(appliedFields?.has('title')).toBe(true);
    expect(appliedFields?.has('authors')).toBe(false);
  });

  it('applies only checked detected audio fields, shows a styled toast, and closes the modal', async () => {
    const appliedSelections: SelectedAudioMetadata[] = [];
    let closed = false;
    const customToastSpy = spyOn(toast, 'custom').mockImplementation(() => 'toast-1');
    const rawSuccessSpy = spyOn(toast, 'success').mockImplementation(() => 'toast-raw');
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
          onApplyAudioCredits={(selection) => {
            appliedSelections.push(selection);
          }}
          onClose={() => {
            closed = true;
          }}
        />
      );
    }

    try {
      const { getByRole, queryByTestId, queryByText } = render(<Harness />);

      expect(queryByTestId('audio-transcript-match-card')).toBeNull();
      expect(queryByText(/Keep detected/i)).toBeNull();

      fireEvent.click(getByRole('button', { name: 'Identify from Audio (Saved)' }));

      expect(queryByText(/Keep detected/i)).toBeNull();

      const applyButton = getByRole('button', { name: 'Apply selected' }) as HTMLButtonElement;
      expect(applyButton.disabled).toBe(true);

      const narratorCheckbox = getByRole('checkbox', { name: /Narrator:/i }) as HTMLInputElement;
      const publisherCheckbox = getByRole('checkbox', { name: /Publisher:/i }) as HTMLInputElement;
      expect(narratorCheckbox.checked).toBe(false);
      expect(publisherCheckbox.checked).toBe(false);

      fireEvent.click(narratorCheckbox);
      fireEvent.click(publisherCheckbox);

      const enabledApplyButton = getByRole('button', {
        name: 'Apply selected (2)',
      }) as HTMLButtonElement;
      expect(enabledApplyButton.disabled).toBe(false);

      fireEvent.click(enabledApplyButton);

      await waitFor(() => {
        expect(closed).toBe(true);
      });

      expect(rawSuccessSpy).not.toHaveBeenCalled();
      expect(customToastSpy).toHaveBeenCalledTimes(1);
      expect(appliedSelections).toHaveLength(1);
      expect(appliedSelections[0]!.fields).toEqual(['narrators', 'publisher']);
      expect(appliedSelections[0]!.narrators).toEqual(['Terence Aselford']);
      expect(appliedSelections[0]!.publisher).toBe('GraphicAudio');
      expect(appliedSelections[0]!.title).toBeUndefined();
      expect(appliedSelections[0]!.authors).toBeUndefined();
    } finally {
      customToastSpy.mockRestore();
      rawSuccessSpy.mockRestore();
    }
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

  it('renders audio preview controls and Read button in the modal header for combo items', () => {
    let toggleCount = 0;
    let readCount = 0;
    const seekDeltas: number[] = [];
    const itemWithTracksAndEbook = {
      ...STAGED_ITEM,
      sourceKind: 'folder',
      tracks: [
        {
          sourceRelativePath: 'Brandon Sanderson/Mistborn/01 The Final Empire.m4b',
          filename: '01 The Final Empire.m4b',
          targetFilename: '01 The Final Empire.m4b',
          title: 'The Final Empire',
          trackNumber: 1,
          discNumber: 1,
          durationSec: 1200,
          sizeBytes: 1024,
        },
      ],
      ebook: {
        sourceRelativePath: 'Brandon Sanderson/Mistborn/The Final Empire.epub',
        filename: 'The Final Empire.epub',
        targetFilename: 'The Final Empire.epub',
        sizeBytes: 512,
      },
    } as InboxStagedItem;

    const { getByLabelText, getByText, rerender } = render(
      <InboxManualMatchModal
        matchingItem={itemWithTracksAndEbook}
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
        onOpenEbookPreview={() => {
          readCount += 1;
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

    const readBtn = getByLabelText('Read preview of The Final Empire');
    fireEvent.click(readBtn);
    expect(readCount).toBe(1);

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
        matchingItem={itemWithTracksAndEbook}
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

  it('renders editable publisher search input and applies candidate publisher on Save without overwriting search query', () => {
    const captured: { applied: AudibleBookMatch | null } = { applied: null };
    const searched: Array<{ publisher?: string }> = [];

    function ControlledWrapper() {
      const [title, setTitle] = useState('The Final Empire');
      const [author, setAuthor] = useState('Brandon Sanderson');
      const [narrator, setNarrator] = useState('Michael Kramer');
      const [publisher, setPublisher] = useState('Tor Audio');
      const [asin, setAsin] = useState('');

      return (
        <InboxManualMatchModal
          matchingItem={{ ...STAGED_ITEM, publisher: 'Tor Audio' }}
          matchProvider="auto"
          matchQueryTitle={title}
          matchQueryAuthor={author}
          matchQueryNarrator={narrator}
          matchQueryPublisher={publisher}
          matchQueryAsin={asin}
          matchSearching={false}
          matchSearchError={null}
          matchResults={[CANDIDATE]}
          onProviderChange={() => {}}
          onTitleChange={setTitle}
          onAuthorChange={setAuthor}
          onNarratorChange={setNarrator}
          onPublisherChange={setPublisher}
          onAsinChange={setAsin}
          onSearch={(overrides) => {
            searched.push({ publisher: overrides?.publisher ?? publisher });
          }}
          onApplyMatch={(match) => {
            captured.applied = match;
          }}
          onClose={() => {}}
        />
      );
    }

    const { getByLabelText, getByRole } = render(<ControlledWrapper />);

    const publisherInput = getByLabelText('Search publisher') as HTMLInputElement;
    expect(publisherInput.value).toBe('Tor Audio');

    fireEvent.change(publisherInput, { target: { value: 'GraphicAudio' } });
    fireEvent.click(getByRole('button', { name: 'Search metadata' }));
    expect(searched).toEqual([{ publisher: 'GraphicAudio' }]);

    // Search fields collapse automatically after performing a search; re-expanding preserves query
    const toggleBtn = getByRole('button', { name: /Search Fields/i });
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggleBtn);
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('true');

    // Selecting candidate keeps search publisher input intact and applies candidate's publisher on Save
    fireEvent.click(getByRole('button', { name: 'Select' }));
    expect((getByLabelText('Search publisher') as HTMLInputElement).value).toBe('GraphicAudio');

    fireEvent.click(getByRole('button', { name: 'Save' }));
    expect(captured.applied?.publisher).toBe('Macmillan Audio');
  });

  it('renders provider queries sent above results collapsed by default and expands on click', () => {
    const { getByRole, queryByTestId, getByTestId, getByText } = render(
      <InboxManualMatchModal
        matchingItem={STAGED_ITEM}
        matchProvider="auto"
        matchRegion="us"
        matchQueryTitle="The Final Empire"
        matchQueryAuthor="Brandon Sanderson"
        matchQueryAsin=""
        matchSearching={false}
        matchHasSearched={true}
        matchSearchError={null}
        matchResults={[CANDIDATE]}
        matchSearchInfo={{
          appliedTitle: 'The Final Empire',
          appliedAuthor: 'Brandon Sanderson',
          mode: 'title',
          fallbackUsed: false,
          note: null,
          attempts: 1,
          requests: [
            {
              provider: 'audible',
              region: 'us',
              mode: 'title',
              params: { title: 'The Final Empire', author: 'Brandon Sanderson' },
              url: 'https://api.audible.com/1.0/catalog/products?title=The+Final+Empire',
              resultCount: 1,
              status: 'ok',
            },
          ],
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

    const toggleBtn = getByRole('button', { name: /Provider queries sent/i });
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('false');
    expect(queryByTestId('provider-search-requests-body')).toBeNull();

    fireEvent.click(toggleBtn);
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('true');
    expect(getByTestId('provider-search-requests-body')).toBeTruthy();
    expect(
      getByText('https://api.audible.com/1.0/catalog/products?title=The+Final+Empire')
    ).toBeTruthy();
  });

  it('searches with only the checked detected audio fields when clicking Search selected', () => {
    const searchCalls: Array<{
      title?: string;
      author?: string;
      narrator?: string;
      publisher?: string;
      series?: string;
      seriesIndex?: string;
      asin?: string;
    }> = [];

    function ControlledWrapper() {
      const [title, setTitle] = useState('The Final Empire');
      const [author, setAuthor] = useState('Brandon Sanderson');
      const [narrator, setNarrator] = useState('Michael Kramer');
      const [publisher, setPublisher] = useState('Tor Audio');
      const [asin, setAsin] = useState('B002V0QCYU');

      return (
        <InboxManualMatchModal
          matchingItem={{
            ...STAGED_ITEM,
            publisher: 'Tor Audio',
            audioTranscript:
              'Podium Audio presents Unique by Sean Oswald, narrated by Travis Baldree.',
          }}
          matchProvider="auto"
          matchQueryTitle={title}
          matchQueryAuthor={author}
          matchQueryNarrator={narrator}
          matchQueryPublisher={publisher}
          matchQueryAsin={asin}
          matchSearching={false}
          matchSearchError={null}
          matchResults={[]}
          onProviderChange={() => {}}
          onTitleChange={setTitle}
          onAuthorChange={setAuthor}
          onNarratorChange={setNarrator}
          onPublisherChange={setPublisher}
          onAsinChange={setAsin}
          onSearch={(overrides) => {
            searchCalls.push(overrides ?? {});
          }}
          onApplyMatch={() => {}}
          onClose={() => {}}
        />
      );
    }

    const { getByLabelText, getByRole } = render(<ControlledWrapper />);

    fireEvent.click(getByRole('button', { name: 'Identify from Audio (Saved)' }));
    fireEvent.click(getByRole('checkbox', { name: /Publisher:/i }));
    fireEvent.click(getByRole('button', { name: 'Search selected' }));

    expect(searchCalls).toEqual([
      {
        title: '',
        author: '',
        narrator: '',
        publisher: 'Podium Audio',
        series: '',
        seriesIndex: '',
        asin: '',
      },
    ]);
    // Auto-collapses search fields on Search selected; re-expanding shows updated query inputs
    fireEvent.click(getByRole('button', { name: /Search Fields/i }));
    expect((getByLabelText('Search title') as HTMLInputElement).value).toBe('');
    expect((getByLabelText('Search author') as HTMLInputElement).value).toBe('');
    expect((getByLabelText('Search narrator') as HTMLInputElement).value).toBe('');
    expect((getByLabelText('Search publisher') as HTMLInputElement).value).toBe('Podium Audio');
    expect((getByLabelText('Search ASIN') as HTMLInputElement).value).toBe('');
  });

  it('hides Identify from Audio, Audible region, and narrator fields and uses ebook Auto provider label for ebook items', () => {
    const ebookItem = {
      ...STAGED_ITEM,
      id: 'ebook-item-1',
      mediaKind: 'ebook',
      sourceRelativePath: 'Brandon Sanderson/Mistborn/The Final Empire.epub',
      tracks: [],
      narrators: [],
    } as InboxStagedItem;

    const { getByLabelText, queryByLabelText, queryByText } = render(
      <InboxManualMatchModal
        matchingItem={ebookItem}
        matchProvider="auto"
        matchQueryTitle="The Final Empire"
        matchQueryAuthor="Brandon Sanderson"
        matchQueryAsin=""
        matchSearching={false}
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

    expect(queryByText(/Identify from Audio/i)).toBeNull();
    expect(queryByLabelText('Audible region')).toBeNull();
    expect(queryByLabelText('Search narrator')).toBeNull();
    const providerTrigger = getByLabelText('Metadata provider');
    expect(providerTrigger.textContent).toContain(
      'Auto (Hardcover → Apple Books → Google Books → Open Library)'
    );
  });

  it('allows unchecking individual fields before saving a selected provider match', () => {
    let appliedFields: Set<string> | undefined;

    const { getByLabelText, getByRole } = render(
      <InboxManualMatchModal
        matchingItem={STAGED_ITEM}
        matchProvider="auto"
        matchQueryTitle={STAGED_ITEM.title}
        matchQueryAuthor={STAGED_ITEM.authors.join(', ')}
        matchQueryNarrator={STAGED_ITEM.narrators.join(', ')}
        matchQueryAsin=""
        matchSearching={false}
        matchSearchError={null}
        matchResults={[CANDIDATE]}
        onProviderChange={() => {}}
        onTitleChange={() => {}}
        onAuthorChange={() => {}}
        onNarratorChange={() => {}}
        onAsinChange={() => {}}
        onSearch={() => {}}
        onApplyMatch={(_cand, fields) => {
          appliedFields = fields;
        }}
        onClose={() => {}}
      />
    );

    fireEvent.click(getByRole('button', { name: 'Select' }));

    // Uncheck Publisher and Cover
    fireEvent.click(getByLabelText('Apply Publisher'));
    fireEvent.click(getByLabelText('Apply Cover'));

    fireEvent.click(getByRole('button', { name: 'Save' }));
    expect(appliedFields).toBeDefined();
    expect(appliedFields?.has('publisher')).toBe(false);
    expect(appliedFields?.has('cover')).toBe(false);
    expect(appliedFields?.has('title')).toBe(true);
    expect(appliedFields?.has('genres')).toBe(true);
  });

  it('shows side-by-side Before and After values including covers for a selected match', () => {
    const itemWithExistingMeta: InboxStagedItem = {
      ...STAGED_ITEM,
      title: 'Mistborn 01 - The Final Empire',
      publisher: 'Old Publisher',
      description: '<p>Old <b>summary</b></p>',
      coverUrl: 'https://example.com/old-cover.jpg',
    };

    function ControlledHarness() {
      const [title, setTitle] = useState(itemWithExistingMeta.title);
      const [author, setAuthor] = useState(itemWithExistingMeta.authors.join(', '));
      const [narrator, setNarrator] = useState(itemWithExistingMeta.narrators.join(', '));
      const [publisher, setPublisher] = useState(itemWithExistingMeta.publisher ?? '');
      const [asin, setAsin] = useState('');

      return (
        <InboxManualMatchModal
          matchingItem={itemWithExistingMeta}
          matchProvider="auto"
          matchQueryTitle={title}
          matchQueryAuthor={author}
          matchQueryNarrator={narrator}
          matchQueryPublisher={publisher}
          matchQueryAsin={asin}
          matchSearching={false}
          matchSearchError={null}
          matchResults={[CANDIDATE]}
          onProviderChange={() => {}}
          onTitleChange={setTitle}
          onAuthorChange={setAuthor}
          onNarratorChange={setNarrator}
          onPublisherChange={setPublisher}
          onAsinChange={setAsin}
          onSearch={() => {}}
          onApplyMatch={() => {}}
          onClose={() => {}}
        />
      );
    }

    const { getByAltText, getByLabelText, getByRole, getByTestId } = render(<ControlledHarness />);

    fireEvent.click(getByRole('button', { name: 'Select' }));

    const diffList = getByTestId('inbox-match-diff-list');
    expect(diffList.textContent).toContain('Current Staged');
    expect(diffList.textContent).toContain('New Staged');
    // Current Staged values are visible on the left; New values are editable inputs on the right
    expect(diffList.textContent).toContain('Mistborn 01 - The Final Empire');
    expect((getByLabelText('New Title') as HTMLInputElement).value).toBe(
      'Mistborn: The Final Empire'
    );
    expect(diffList.textContent).toContain('Old Publisher');
    expect((getByLabelText('New Publisher') as HTMLInputElement).value).toBe('Macmillan Audio');
    // HTML stripped from before description as well as editable new description
    expect(diffList.textContent).toContain('Old summary');
    expect((getByLabelText('New Description') as HTMLTextAreaElement).value).toBe(
      'A heist story in a world of ash.'
    );
    // Changed vs Same indicators per row
    const titleRow = getByLabelText('Apply Title').closest('[data-differs]');
    const authorsRow = getByLabelText('Apply Authors').closest('[data-differs]');
    expect(titleRow?.getAttribute('data-differs')).toBe('true');
    expect(titleRow?.textContent).toContain('Changed');
    expect(authorsRow?.getAttribute('data-differs')).toBe('false');
    expect(authorsRow?.textContent).toContain('Same');
    // Cover before and after thumbnails render side-by-side
    expect((getByAltText('Before cover') as HTMLImageElement).getAttribute('src')).toBe(
      'https://example.com/old-cover.jpg'
    );
    expect((getByAltText('After cover') as HTMLImageElement).getAttribute('src')).toBe(
      CANDIDATE.coverUrl
    );
  });

  it('renders unchecked New Staged values as plain text and lets the user edit checked values inline', () => {
    let applied: AudibleBookMatch | null = null;
    let appliedFields: Set<string> | undefined;

    const { getByLabelText, queryByLabelText, getByRole } = render(
      <InboxManualMatchModal
        matchingItem={STAGED_ITEM}
        matchProvider="auto"
        matchQueryTitle={STAGED_ITEM.title}
        matchQueryAuthor={STAGED_ITEM.authors.join(', ')}
        matchQueryAsin=""
        matchSearching={false}
        matchSearchError={null}
        matchResults={[CANDIDATE]}
        onProviderChange={() => {}}
        onTitleChange={() => {}}
        onAuthorChange={() => {}}
        onAsinChange={() => {}}
        onSearch={() => {}}
        onApplyMatch={(match, fields) => {
          applied = match;
          appliedFields = fields;
        }}
        onClose={() => {}}
      />
    );

    fireEvent.click(getByRole('button', { name: 'Select' }));

    // Authors starts as Same (unchecked) -> plain text, no input rendered
    const authorsCheckbox = getByLabelText('Apply Authors') as HTMLInputElement;
    expect(authorsCheckbox.checked).toBe(false);
    expect(queryByLabelText('New Authors')).toBeNull();

    // Checking Authors turns it into an editable input
    fireEvent.click(authorsCheckbox);
    expect(authorsCheckbox.checked).toBe(true);
    fireEvent.change(getByLabelText('New Authors'), {
      target: { value: 'Brandon Sanderson, Co-Author' },
    });

    // Editing Title, Series, and Publisher in the New Staged column
    fireEvent.change(getByLabelText('New Title'), { target: { value: 'Custom Title' } });
    fireEvent.change(getByLabelText('New Series'), { target: { value: 'Mistborn Era 1' } });
    fireEvent.change(getByLabelText('New Series number'), { target: { value: '01' } });
    fireEvent.change(getByLabelText('New Publisher'), { target: { value: 'Dragonsteel Audio' } });

    fireEvent.click(getByRole('button', { name: 'Save' }));

    expect(applied).not.toBeNull();
    expect(applied!.title).toBe('Custom Title');
    expect(applied!.authors).toEqual(['Brandon Sanderson', 'Co-Author']);
    expect(applied!.seriesList).toEqual([{ name: 'Mistborn Era 1', sequence: '01' }]);
    expect(applied!.publisher).toBe('Dragonsteel Audio');
    expect(appliedFields?.has('authors')).toBe(true);
    expect(appliedFields?.has('title')).toBe(true);
  });

  it('cancels a selected match and restores pre-selection search inputs without applying', () => {
    let applied: AudibleBookMatch | null = null;

    function ControlledHarness() {
      const [title, setTitle] = useState('The Final Empire');
      const [author, setAuthor] = useState('Brandon Sanderson');
      const [narrator, setNarrator] = useState('');
      const [publisher, setPublisher] = useState('Tor Audio');
      const [asin, setAsin] = useState('');

      return (
        <InboxManualMatchModal
          matchingItem={{ ...STAGED_ITEM, publisher: 'Tor Audio' }}
          matchProvider="auto"
          matchQueryTitle={title}
          matchQueryAuthor={author}
          matchQueryNarrator={narrator}
          matchQueryPublisher={publisher}
          matchQueryAsin={asin}
          matchSearching={false}
          matchSearchError={null}
          matchResults={[CANDIDATE]}
          onProviderChange={() => {}}
          onTitleChange={setTitle}
          onAuthorChange={setAuthor}
          onNarratorChange={setNarrator}
          onPublisherChange={setPublisher}
          onAsinChange={setAsin}
          onSearch={() => {}}
          onApplyMatch={(match) => {
            applied = match;
          }}
          onClose={() => {}}
        />
      );
    }

    const { getByLabelText, getByRole, queryByRole, queryByTestId } = render(<ControlledHarness />);

    fireEvent.click(getByRole('button', { name: 'Select' }));
    expect(queryByTestId('inbox-match-diff-list')).not.toBeNull();
    expect((getByLabelText('Search title') as HTMLInputElement).value).toBe('The Final Empire');

    fireEvent.click(getByRole('button', { name: 'Cancel' }));

    expect(applied).toBeNull();
    expect(queryByTestId('inbox-match-diff-list')).toBeNull();
    expect(queryByRole('button', { name: 'Save' })).toBeNull();
    expect((getByLabelText('Search title') as HTMLInputElement).value).toBe('The Final Empire');
    expect((getByLabelText('Search publisher') as HTMLInputElement).value).toBe('Tor Audio');
    expect((getByLabelText('Search ASIN') as HTMLInputElement).value).toBe('');
  });

  it('keeps Save enabled when all candidate fields match the item (0 changed)', () => {
    let appliedFields: Set<string> | undefined;
    const identicalCandidate: AudibleBookMatch = {
      ...CANDIDATE,
      title: STAGED_ITEM.title,
      subtitle: null,
      authors: STAGED_ITEM.authors,
      narrators: [],
      seriesList: [],
      publisher: null,
      publishedYear: null,
      publishedDate: null,
      description: null,
      genres: [],
      tags: [],
      language: null,
      asin: '',
      isbn: null,
      coverUrl: null,
      explicit: false,
      abridged: false,
      dramatized: false,
    };

    const { getByRole, getByLabelText } = render(
      <InboxManualMatchModal
        matchingItem={STAGED_ITEM}
        matchProvider="auto"
        matchQueryTitle={STAGED_ITEM.title}
        matchQueryAuthor={STAGED_ITEM.authors.join(', ')}
        matchQueryAsin=""
        matchSearching={false}
        matchSearchError={null}
        matchResults={[identicalCandidate]}
        onProviderChange={() => {}}
        onTitleChange={() => {}}
        onAuthorChange={() => {}}
        onAsinChange={() => {}}
        onSearch={() => {}}
        onApplyMatch={(_c, fields) => {
          appliedFields = fields;
        }}
        onClose={() => {}}
      />
    );

    fireEvent.click(getByRole('button', { name: 'Select' }));
    expect((getByLabelText('Apply Title') as HTMLInputElement).checked).toBe(false);
    expect((getByLabelText('Apply Authors') as HTMLInputElement).checked).toBe(false);

    const saveBtn = getByRole('button', { name: 'Save' }) as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(false);
    fireEvent.click(saveBtn);
    expect(appliedFields?.size).toBe(0);
  });

  it('shows Audiobook/Ebook mode toggle for combo items and switches to ebook mode', () => {
    const comboItem: InboxStagedItem = {
      ...STAGED_ITEM,
      mediaKind: 'audiobook',
      tracks: [
        {
          filename: '01.m4b',
          sourceRelativePath: 'Undying Mercenaries/01.m4b',
          targetFilename: '01.m4b',
          title: 'Chapter 1',
          discNumber: null,
          trackNumber: 1,
          durationSec: 3600,
          sizeBytes: 1024,
        },
      ],
      ebook: {
        filename: 'Steel World.epub',
        sourceRelativePath: 'Undying Mercenaries/Steel World.epub',
        targetFilename: 'Steel World.epub',
        sizeBytes: 512_000,
      },
    };
    const modeChanges: Array<'audiobook' | 'ebook'> = [];

    const { getByRole, queryByLabelText, queryByText, rerender } = render(
      <InboxManualMatchModal
        matchingItem={comboItem}
        matchProvider="auto"
        matchMediaType="audiobook"
        matchQueryTitle="Steel World"
        matchQueryAuthor="B. V. Larson"
        matchQueryNarrator="Mark Boyett"
        matchQueryAsin=""
        matchSearching={false}
        matchSearchError={null}
        matchResults={[]}
        onProviderChange={() => {}}
        onMediaTypeChange={(next) => modeChanges.push(next)}
        onTitleChange={() => {}}
        onAuthorChange={() => {}}
        onNarratorChange={() => {}}
        onAsinChange={() => {}}
        onSearch={() => {}}
        onApplyMatch={() => {}}
        onClose={() => {}}
      />
    );

    const audiobookBtn = getByRole('button', { name: 'Audiobook' });
    const ebookBtn = getByRole('button', { name: 'Ebook' });
    expect(audiobookBtn.getAttribute('aria-pressed')).toBe('true');
    expect(ebookBtn.getAttribute('aria-pressed')).toBe('false');
    expect(queryByLabelText('Search narrator')).not.toBeNull();
    expect(queryByLabelText('Audible region')).not.toBeNull();
    expect(queryByText('Identify from Audio')).not.toBeNull();

    fireEvent.click(ebookBtn);
    expect(modeChanges).toEqual(['ebook']);

    rerender(
      <InboxManualMatchModal
        matchingItem={comboItem}
        matchProvider="auto"
        matchMediaType="ebook"
        matchQueryTitle="Steel World"
        matchQueryAuthor="B. V. Larson"
        matchQueryNarrator="Mark Boyett"
        matchQueryAsin=""
        matchSearching={false}
        matchSearchError={null}
        matchResults={[]}
        onProviderChange={() => {}}
        onMediaTypeChange={(next) => modeChanges.push(next)}
        onTitleChange={() => {}}
        onAuthorChange={() => {}}
        onNarratorChange={() => {}}
        onAsinChange={() => {}}
        onSearch={() => {}}
        onApplyMatch={() => {}}
        onClose={() => {}}
      />
    );

    expect(getByRole('button', { name: 'Ebook' }).getAttribute('aria-pressed')).toBe('true');
    expect(queryByLabelText('Search narrator')).toBeNull();
    expect(queryByLabelText('Audible region')).toBeNull();
    expect(queryByText('Identify from Audio')).toBeNull();
  });

  it('preserves non-ISO publishedYear/publishedDate when unedited and resolves ISBN confidence badges', () => {
    let applied: AudibleBookMatch | null = null;
    const isbnCandidate: AudibleBookMatch = {
      ...CANDIDATE,
      asin: '',
      externalId: null,
      isbn: '9780765311788',
      source: 'open_library',
      publishedYear: 2024,
      publishedDate: 'May 14, 2024',
    };

    const { getByRole, getByText } = render(
      <InboxManualMatchModal
        matchingItem={STAGED_ITEM}
        matchProvider="auto"
        matchQueryTitle={STAGED_ITEM.title}
        matchQueryAuthor={STAGED_ITEM.authors.join(', ')}
        matchQueryAsin=""
        matchSearching={false}
        matchSearchError={null}
        matchResults={[isbnCandidate]}
        matchConfidences={{
          'open_library:9780765311788': {
            score: 92,
            breakdown: 'Strong ISBN match',
            durationLabel: null,
            sequenceStatus: 'neutral',
          },
        }}
        onProviderChange={() => {}}
        onTitleChange={() => {}}
        onAuthorChange={() => {}}
        onAsinChange={() => {}}
        onSearch={() => {}}
        onApplyMatch={(match) => {
          applied = match;
        }}
        onClose={() => {}}
      />
    );

    // #17: ISBN-only candidate resolves matchConfidences badge
    expect(getByText(/92%/)).toBeDefined();

    // #14: Unedited human-readable publishedDate preserves publishedYear and publishedDate on Save
    fireEvent.click(getByRole('button', { name: 'Select' }));
    fireEvent.click(getByRole('button', { name: 'Save' }));
    expect(applied).not.toBeNull();
    expect((applied as AudibleBookMatch | null)?.publishedYear).toBe(2024);
    expect((applied as AudibleBookMatch | null)?.publishedDate).toBe('May 14, 2024');
  });

  it('does not auto-check empty provider subtitle, series, or omitted boolean flags when staged item has values', () => {
    let appliedFields: Set<string> | undefined;
    const itemWithExisting: InboxStagedItem = {
      ...STAGED_ITEM,
      subtitle: 'Existing Subtitle',
      series: 'Existing Series',
      seriesIndex: '2',
      dramatized: true,
    };
    const sparseCandidate: AudibleBookMatch = {
      ...CANDIDATE,
      subtitle: null,
      seriesList: [],
      dramatized: undefined,
    };

    const { getByRole } = render(
      <InboxManualMatchModal
        matchingItem={itemWithExisting}
        matchProvider="auto"
        matchQueryTitle={itemWithExisting.title}
        matchQueryAuthor={itemWithExisting.authors.join(', ')}
        matchQueryAsin=""
        matchSearching={false}
        matchSearchError={null}
        matchResults={[sparseCandidate]}
        onProviderChange={() => {}}
        onTitleChange={() => {}}
        onAuthorChange={() => {}}
        onAsinChange={() => {}}
        onSearch={() => {}}
        onApplyMatch={(_match, fields) => {
          appliedFields = fields;
        }}
        onClose={() => {}}
      />
    );

    fireEvent.click(getByRole('button', { name: 'Select' }));
    fireEvent.click(getByRole('button', { name: 'Save' }));

    expect(appliedFields).toBeDefined();
    expect(appliedFields?.has('title')).toBe(true);
    expect(appliedFields?.has('subtitle')).toBe(false);
    expect(appliedFields?.has('series')).toBe(false);
    expect(appliedFields?.has('dramatized')).toBe(false);
  });
});
