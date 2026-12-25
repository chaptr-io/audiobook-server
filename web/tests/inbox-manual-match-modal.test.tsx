import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { InboxManualMatchModal } from '../src/components/inbox/InboxManualMatchModal';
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
  source: 'audible:us',
  title: 'Mistborn: The Final Empire',
  subtitle: 'Book 1',
  authors: ['Brandon Sanderson'],
  narrators: ['Michael Kramer'],
  seriesList: [{ name: 'Mistborn', sequence: '1' }],
  description: 'A heist story in a world of ash.',
  publisher: 'Macmillan Audio',
  publishedYear: 2008,
  language: 'English',
  isbn: null,
  durationSec: 88200,
  coverUrl: 'https://m.media-amazon.com/images/I/example.jpg',
  genres: ['Fantasy'],
  tags: ['Epic Fantasy'],
  abridged: false,
  explicit: false,
} as AudibleBookMatch;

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
    let applied: AudibleBookMatch | null = null;
    let previewedCover: { src: string; title: string; subtitle?: string | null } | null = null;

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
          applied = c;
        }}
        onPreviewCover={(cover) => {
          previewedCover = cover;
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
            tier: 'high',
            breakdown: 'Title + author + duration match',
            durationLabel: 'Exact',
          },
        }}
        onProviderChange={() => {}}
        onTitleChange={() => {}}
        onAuthorChange={() => {}}
        onAsinChange={() => {}}
        onSearch={() => {}}
        onApplyMatch={(c) => {
          applied = c;
        }}
        onPreviewCover={(cover) => {
          previewedCover = cover;
        }}
        onClose={() => {}}
      />
    );

    expect(getByText('Mistborn: The Final Empire')).toBeTruthy();
    expect(getByText('96%')).toBeTruthy();
    expect(getByText('Mistborn #1')).toBeTruthy();

    fireEvent.click(getByLabelText('View larger cover for Mistborn: The Final Empire'));
    expect(previewedCover?.src).toBe(CANDIDATE.coverUrl);

    fireEvent.click(getByRole('button', { name: 'Apply' }));
    expect(applied?.asin).toBe('B002V0QCYU');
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
});
