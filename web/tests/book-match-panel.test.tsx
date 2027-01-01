import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { toast } from 'sonner';
import { BookMatchPanel } from '../src/components/library/BookMatchPanel';
import { api } from '../src/lib/api';
import type { BookDetail } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

const BOOK_DETAIL = {
  id: 'book-1',
  title: 'Magical Girl Crystal Genocide',
  subtitle: null,
  author: 'Raven Stagger',
  authors: [{ id: 'author-1', name: 'Raven Stagger' }],
  narrator: 'Dori Sachs',
  narrators: [{ id: 'narrator-1', name: 'Dori Sachs' }],
  series: 'The Shattered Earth',
  seriesIndex: '1',
  seriesList: [{ name: 'The Shattered Earth', sequence: '1' }],
  publisher: 'Soundbooth Theater',
  publishedYear: 2024,
  publishedDate: null,
  description: null,
  genres: [],
  tags: [],
  language: 'English',
  asin: null,
  isbn: null,
  explicit: false,
  abridged: false,
  dramatized: false,
  durationSec: 36000,
  coverUrl: null,
  fullPath: '/audiobooks/Raven Stagger/Magical Girl Crystal Genocide.m4b',
  audioTranscript: null,
  tracks: [],
} as unknown as BookDetail;

describe('BookMatchPanel', () => {
  let dom: DomTestEnvironment;
  let searchSpy: ReturnType<typeof spyOn>;
  let settingsSpy: ReturnType<typeof spyOn>;

  beforeEach(() => {
    dom = setupDomEnvironment();
    searchSpy = spyOn(api, 'searchBookAudible').mockResolvedValue({
      items: [],
      confidences: {},
      suggestedQueries: [],
      searchInfo: {
        appliedTitle: 'Magical Girl Crystal Genocide',
        appliedAuthor: 'Raven Stagger',
        mode: 'title',
        fallbackUsed: false,
        note: null,
        attempts: 1,
      },
    });
    settingsSpy = spyOn(api, 'getAutoMatchSettings').mockResolvedValue({
      providers: [{ id: 'audible', enabled: true }],
      ebookProviders: [
        { id: 'hardcover', enabled: true },
        { id: 'google_books', enabled: true },
        { id: 'open_library', enabled: true },
      ],
      enrichAudibleWithAudnexus: true,
      minConfidence: 60,
      confidentMatchThreshold: 85,
    });
  });

  afterEach(() => {
    searchSpy.mockRestore();
    settingsSpy.mockRestore();
    cleanup();
    dom.cleanup();
  });

  it('renders editable publisher field initialized from detail and sends it on manual search', async () => {
    const { getByLabelText, getByRole } = render(
      <BookMatchPanel detail={BOOK_DETAIL} onClose={() => {}} onApplied={() => {}} />
    );

    await waitFor(() => {
      expect(searchSpy).toHaveBeenCalledTimes(1);
    });

    const publisherInput = getByLabelText('Publisher') as HTMLInputElement;
    expect(publisherInput.value).toBe('Soundbooth Theater');

    fireEvent.change(publisherInput, { target: { value: 'GraphicAudio' } });
    expect(publisherInput.value).toBe('GraphicAudio');

    fireEvent.click(getByRole('button', { name: 'Search' }));

    await waitFor(() => {
      expect(searchSpy).toHaveBeenCalledTimes(2);
    });

    const manualCall = searchSpy.mock.calls[1] as [string, Record<string, unknown>];
    expect(manualCall[0]).toBe('book-1');
    expect(manualCall[1]).toMatchObject({
      mode: 'manual',
      title: 'Magical Girl Crystal Genocide',
      author: 'Raven Stagger',
      narrator: 'Dori Sachs',
      publisher: 'GraphicAudio',
    });
  });

  it('closes the modal and shows a styled feedback toast when applying selected detected audio fields', async () => {
    const updateBookSpy = spyOn(api, 'updateBook').mockResolvedValue({
      book: {
        ...BOOK_DETAIL,
        publisher: 'GraphicAudio',
      } as unknown as Awaited<ReturnType<typeof api.updateBook>>['book'],
      sidecarWritten: true,
    });
    const customToastSpy = spyOn(toast, 'custom').mockImplementation(() => 'toast-1');
    const rawSuccessSpy = spyOn(toast, 'success').mockImplementation(() => 'toast-raw');
    const appliedPayloads: Array<{ keepOpen?: boolean; statusLabel?: string }> = [];

    const detailWithTranscript = {
      ...BOOK_DETAIL,
      audioTranscript:
        'GraphicAudio presents Magical Girl Crystal Genocide by Raven Stagger, narrated by Dori Sachs.',
    } as unknown as BookDetail;

    try {
      const { getByRole } = render(
        <BookMatchPanel
          detail={detailWithTranscript}
          onClose={() => {}}
          onApplied={(res) => {
            appliedPayloads.push({ keepOpen: res.keepOpen, statusLabel: res.statusLabel });
          }}
        />
      );

      await waitFor(() => {
        expect(searchSpy).toHaveBeenCalledTimes(1);
      });

      fireEvent.click(getByRole('button', { name: 'Identify from Audio (Saved)' }));
      fireEvent.click(getByRole('checkbox', { name: /Publisher:/i }));
      fireEvent.click(getByRole('button', { name: 'Apply selected (1)' }));

      await waitFor(() => {
        expect(appliedPayloads).toHaveLength(1);
      });

      expect(updateBookSpy).toHaveBeenCalledWith('book-1', {
        publisher: 'GraphicAudio',
        writeSidecar: true,
      });
      expect(appliedPayloads[0]?.keepOpen).toBeUndefined();
      expect(appliedPayloads[0]?.statusLabel).toBe('Applied 1 detected field to book metadata');
      expect(rawSuccessSpy).not.toHaveBeenCalled();
      expect(customToastSpy).toHaveBeenCalledTimes(1);
    } finally {
      updateBookSpy.mockRestore();
      customToastSpy.mockRestore();
      rawSuccessSpy.mockRestore();
    }
  });

  it('searches with only the checked detected audio fields when clicking Search selected', async () => {
    const detailWithTranscript = {
      ...BOOK_DETAIL,
      audioTranscript:
        'GraphicAudio presents Different Title by Different Author, narrated by Different Narrator.',
    } as unknown as BookDetail;

    const { getByLabelText, getByRole } = render(
      <BookMatchPanel detail={detailWithTranscript} onClose={() => {}} onApplied={() => {}} />
    );

    await waitFor(() => {
      expect(searchSpy).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(getByRole('button', { name: 'Identify from Audio (Saved)' }));
    fireEvent.click(getByRole('checkbox', { name: /Publisher:/i }));
    fireEvent.click(getByRole('button', { name: 'Search selected' }));

    await waitFor(() => {
      expect(searchSpy).toHaveBeenCalledTimes(2);
    });

    const manualCall = searchSpy.mock.calls[1] as [string, Record<string, unknown>];
    expect(manualCall[1]).toMatchObject({
      mode: 'manual',
      title: '',
      author: '',
      narrator: '',
      publisher: 'GraphicAudio',
      series: '',
      seriesIndex: '',
    });
    expect((getByLabelText('Title') as HTMLInputElement).value).toBe('');
    expect((getByLabelText('Author') as HTMLInputElement).value).toBe('');
    expect((getByLabelText('Narrator') as HTMLInputElement).value).toBe('');
    expect((getByLabelText('Publisher') as HTMLInputElement).value).toBe('GraphicAudio');
    expect((getByLabelText('Series') as HTMLInputElement).value).toBe('');
    expect((getByLabelText('Number') as HTMLInputElement).value).toBe('');
  });

  it('returns from match comparison to search results on browser/Android back instead of leaving the page', async () => {
    searchSpy.mockResolvedValueOnce({
      items: [
        {
          asin: 'B09TEST123',
          region: 'us',
          source: 'audible',
          title: 'Magical Girl Crystal Genocide',
          subtitle: null,
          authors: ['Raven Stagger'],
          narrators: ['Dori Sachs'],
          seriesList: [],
          description: 'Test description',
          publisher: 'Soundbooth Theater',
          publishedYear: 2024,
          publishedDate: null,
          language: 'English',
          isbn: null,
          durationSec: 36000,
          coverUrl: null,
          genres: [],
          tags: [],
          abridged: false,
          explicit: false,
        },
      ],
      confidences: {},
      suggestedQueries: [],
      searchInfo: {
        appliedTitle: 'Magical Girl Crystal Genocide',
        appliedAuthor: 'Raven Stagger',
        mode: 'title',
        fallbackUsed: false,
        note: null,
        attempts: 1,
      },
    });

    let closeCalls = 0;
    const scrollCalls: Array<ScrollToOptions> = [];
    const origScrollTo = window.scrollTo;
    Object.defineProperty(window, 'scrollY', { value: 480, writable: true, configurable: true });
    window.scrollTo = ((arg?: ScrollToOptions | number) => {
      if (typeof arg === 'object' && arg !== null) {
        scrollCalls.push(arg);
        if (typeof arg.top === 'number') {
          Object.defineProperty(window, 'scrollY', {
            value: arg.top,
            writable: true,
            configurable: true,
          });
        }
      }
    }) as typeof window.scrollTo;

    try {
      const { getByRole, queryByRole } = render(
        <BookMatchPanel
          detail={BOOK_DETAIL}
          onClose={() => {
            closeCalls += 1;
          }}
          onApplied={() => {}}
        />
      );

      await waitFor(() => {
        expect(getByRole('button', { name: /by Raven Stagger/i })).toBeTruthy();
      });

      fireEvent.click(getByRole('button', { name: /by Raven Stagger/i }));

      await waitFor(() => {
        expect(getByRole('button', { name: /Apply Selected Metadata/i })).toBeTruthy();
        expect(scrollCalls.at(-1)).toEqual({ top: 0, behavior: 'instant' });
      });

      // Simulate Android hardware/gesture Back (popstate without the modal history marker)
      window.history.replaceState({}, '');
      window.dispatchEvent(new window.Event('popstate'));

      await waitFor(() => {
        expect(queryByRole('button', { name: /Apply Selected Metadata/i })).toBeNull();
        expect(getByRole('button', { name: /by Raven Stagger/i })).toBeTruthy();
        expect(scrollCalls.at(-1)).toEqual({ top: 480, behavior: 'instant' });
      });
      expect(closeCalls).toBe(0);
    } finally {
      window.scrollTo = origScrollTo;
    }
  });

  it('renders provider queries sent above search results, collapsed by default and expandable', async () => {
    searchSpy.mockResolvedValueOnce({
      items: [],
      confidences: {},
      suggestedQueries: [],
      searchInfo: {
        appliedTitle: 'Unique',
        appliedAuthor: 'Sean Oswald',
        mode: 'title',
        fallbackUsed: true,
        note: null,
        attempts: 2,
        requests: [
          {
            provider: 'audible',
            region: 'us',
            mode: 'title',
            params: { title: 'Unique', author: 'Sean Oswald' },
            url: 'https://api.audible.com/1.0/catalog/products?title=Unique&author=Sean+Oswald',
            resultCount: 0,
            status: 'ok',
          },
          {
            provider: 'google_books',
            mode: 'title',
            params: { q: 'intitle:Unique inauthor:"Sean Oswald"' },
            url: 'https://www.googleapis.com/books/v1/volumes?q=intitle%3AUnique',
            resultCount: 0,
            status: 'ok',
          },
        ],
      },
    });

    const { getByRole, queryByTestId, getByTestId, getByText, queryByText } = render(
      <BookMatchPanel detail={BOOK_DETAIL} onClose={() => {}} onApplied={() => {}} />
    );

    await waitFor(() => {
      expect(getByTestId('provider-search-requests')).toBeTruthy();
    });

    const toggleBtn = getByRole('button', { name: /Provider queries sent/i });
    expect(toggleBtn.textContent?.trim()).toBe('Provider queries sent');
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('false');
    expect(queryByTestId('provider-search-requests-body')).toBeNull();

    fireEvent.click(toggleBtn);
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('true');
    expect(getByTestId('provider-search-requests-body')).toBeTruthy();
    expect(queryByText('title')).toBeNull();
    expect(getByText('intitle:Unique inauthor:"Sean Oswald"')).toBeTruthy();
    expect(
      getByText('https://api.audible.com/1.0/catalog/products?title=Unique&author=Sean+Oswald')
    ).toBeTruthy();
  });

  it('cleanly unmounts results with duplicate ASINs while searching instead of leaving them inside the loading flex container', async () => {
    const duplicateItems = [
      {
        asin: '1774240327',
        region: 'us' as const,
        source: 'audible' as const,
        title: 'The Wandering Inn',
        subtitle: null,
        authors: ['pirateaba'],
        narrators: ['Andrea Parsneau'],
        seriesList: [],
        description: 'Desc',
        publisher: 'Podium Audio',
        publishedYear: 2019,
        publishedDate: null,
        language: 'English',
        isbn: null,
        durationSec: 36000,
        coverUrl: null,
        genres: [],
        tags: [],
        abridged: false,
        explicit: false,
      },
      {
        asin: '1774248182',
        region: 'us' as const,
        source: 'audible' as const,
        title: 'He Who Fights with Monsters',
        subtitle: null,
        authors: ['Shirtaloon'],
        narrators: ['Heath Miller'],
        seriesList: [],
        description: 'Desc',
        publisher: 'Podium Audio',
        publishedYear: 2021,
        publishedDate: null,
        language: 'English',
        isbn: null,
        durationSec: 36000,
        coverUrl: null,
        genres: [],
        tags: [],
        abridged: false,
        explicit: false,
      },
      {
        asin: '1774248182',
        region: 'uk' as const,
        source: 'audible' as const,
        title: 'He Who Fights with Monsters',
        subtitle: null,
        authors: ['Shirtaloon'],
        narrators: ['Heath Miller'],
        seriesList: [],
        description: 'Desc',
        publisher: 'Podium Audio',
        publishedYear: 2021,
        publishedDate: null,
        language: 'English',
        isbn: null,
        durationSec: 36000,
        coverUrl: null,
        genres: [],
        tags: [],
        abridged: false,
        explicit: false,
      },
    ];

    let resolveSecondSearch!: (value: Awaited<ReturnType<typeof api.searchBookAudible>>) => void;
    searchSpy.mockResolvedValueOnce({
      items: duplicateItems,
      confidences: {},
      suggestedQueries: [],
      searchInfo: {
        appliedTitle: '',
        appliedAuthor: '',
        mode: 'title',
        fallbackUsed: false,
        note: null,
        attempts: 1,
        requests: [],
      },
    });
    searchSpy.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSecondSearch = resolve;
        })
    );

    const detailWithTranscript = {
      ...BOOK_DETAIL,
      audioTranscript: 'Podium Audio presents Unique by Sean Oswald, narrated by Travis Baldree.',
    } as unknown as BookDetail;

    const { getByRole, getByText, queryByText } = render(
      <BookMatchPanel detail={detailWithTranscript} onClose={() => {}} onApplied={() => {}} />
    );

    await waitFor(() => {
      expect(getByText('The Wandering Inn')).toBeTruthy();
    });

    fireEvent.click(getByRole('button', { name: 'Identify from Audio (Saved)' }));
    fireEvent.click(getByRole('checkbox', { name: /Publisher:/i }));
    fireEvent.click(getByRole('button', { name: 'Search selected' }));

    await waitFor(() => {
      expect(getByText(/Searching /i)).toBeTruthy();
    });

    expect(queryByText('He Who Fights with Monsters')).toBeNull();
    expect(queryByText('The Wandering Inn')).toBeNull();

    resolveSecondSearch({
      items: duplicateItems,
      confidences: {},
      suggestedQueries: [],
      searchInfo: {
        appliedTitle: '',
        appliedAuthor: '',
        mode: 'title',
        fallbackUsed: false,
        note: null,
        attempts: 1,
        requests: [],
      },
    });

    await waitFor(() => {
      expect(getByText('The Wandering Inn')).toBeTruthy();
    });
  });

  it('hides Narrator, Region, and Identify from Audio for ebook-only books', async () => {
    const ebookDetail = {
      ...BOOK_DETAIL,
      hasAudio: false,
      narrator: null,
      narrators: [],
    } as unknown as BookDetail;

    const { queryByLabelText, queryByText } = render(
      <BookMatchPanel detail={ebookDetail} onApplied={() => {}} onClose={() => {}} />
    );

    await waitFor(() => {
      expect(searchSpy).toHaveBeenCalled();
    });

    expect(queryByLabelText('Narrator')).toBeNull();
    expect(queryByLabelText('Region')).toBeNull();
    expect(queryByText(/Identify from Audio/i)).toBeNull();
  });

  it('unchecks empty provider fields by default so existing values are preserved unless manually checked', async () => {
    const applySpy = spyOn(api, 'applyAudibleMatch').mockResolvedValue({
      book: BOOK_DETAIL as unknown as Awaited<ReturnType<typeof api.applyAudibleMatch>>['book'],
      sidecarWritten: true,
      coverUpdated: false,
      coverError: null,
      embedJob: null,
    });

    searchSpy.mockResolvedValueOnce({
      items: [
        {
          asin: '',
          externalId: 'hc-123',
          region: 'us',
          source: 'hardcover',
          title: 'Death Makes Me Stronger',
          subtitle: null,
          authors: ['Eric Vall'],
          narrators: [],
          seriesList: [{ name: 'Death Makes Me Stronger', sequence: '1' }],
          description: 'A superhero story.',
          publisher: null,
          publishedYear: 2025,
          publishedDate: '2025-06-11',
          language: null,
          isbn: null,
          durationSec: null,
          coverUrl: null,
          genres: ['Fantasy'],
          tags: [],
          abridged: false,
          explicit: false,
          dramatized: undefined,
        },
      ],
      confidences: {},
      suggestedQueries: [],
      searchInfo: {
        appliedTitle: 'Death Makes Me Stronger',
        appliedAuthor: 'Eric Vall',
        mode: 'title',
        fallbackUsed: false,
        note: null,
        attempts: 1,
      },
    });

    try {
      const { getByLabelText, getByRole, queryByText, getByText } = render(
        <BookMatchPanel detail={BOOK_DETAIL} onClose={() => {}} onApplied={() => {}} />
      );

      await waitFor(() => {
        expect(getByRole('button', { name: /by Eric Vall/i })).toBeTruthy();
      });

      fireEvent.click(getByRole('button', { name: /by Eric Vall/i }));

      await waitFor(() => {
        expect(getByRole('button', { name: /Apply Selected Metadata/i })).toBeTruthy();
      });

      // Provider-supplied fields are checked by default
      expect((getByLabelText('Apply Title') as HTMLInputElement).checked).toBe(true);
      expect((getByLabelText('Apply Authors') as HTMLInputElement).checked).toBe(true);
      expect((getByLabelText('Apply Series') as HTMLInputElement).checked).toBe(true);
      expect((getByLabelText('Apply Publish Date') as HTMLInputElement).checked).toBe(true);
      expect((getByLabelText('Apply Genres') as HTMLInputElement).checked).toBe(true);
      expect((getByLabelText('Apply Description') as HTMLInputElement).checked).toBe(true);
      expect((getByLabelText('Apply Explicit') as HTMLInputElement).checked).toBe(true);
      expect((getByLabelText('Apply Abridged') as HTMLInputElement).checked).toBe(true);

      // Empty or omitted provider fields are unchecked by default
      expect((getByLabelText('Apply Subtitle') as HTMLInputElement).checked).toBe(false);
      expect((getByLabelText('Apply Narrators') as HTMLInputElement).checked).toBe(false);
      expect((getByLabelText('Apply Publisher') as HTMLInputElement).checked).toBe(false);
      expect((getByLabelText('Apply Tags') as HTMLInputElement).checked).toBe(false);
      expect((getByLabelText('Apply Language') as HTMLInputElement).checked).toBe(false);
      expect((getByLabelText('Apply ASIN') as HTMLInputElement).checked).toBe(false);
      expect((getByLabelText('Apply ISBN') as HTMLInputElement).checked).toBe(false);
      expect((getByLabelText('Apply Dramatized') as HTMLInputElement).checked).toBe(false);

      // No "(clears field)" warning while empty fields remain unchecked
      expect(queryByText(/clears field/i)).toBeNull();

      // Applying with defaults preserves existing publisher, language, narrators, dramatized
      fireEvent.click(getByRole('button', { name: /Apply Selected Metadata/i }));

      await waitFor(() => {
        expect(applySpy).toHaveBeenCalledTimes(1);
      });

      const firstPayload = applySpy.mock.calls[0]?.[1] as Record<string, unknown>;
      expect(firstPayload).not.toHaveProperty('publisher');
      expect(firstPayload).not.toHaveProperty('language');
      expect(firstPayload).not.toHaveProperty('narrators');
      expect(firstPayload).not.toHaveProperty('dramatized');
      expect(firstPayload.title).toBe('Death Makes Me Stronger');

      // Manually checking Publisher shows "(clears field)" and sends null on Apply
      fireEvent.click(getByLabelText('Apply Publisher'));
      expect((getByLabelText('Apply Publisher') as HTMLInputElement).checked).toBe(true);
      expect(getByText('— (clears field)')).toBeTruthy();

      fireEvent.click(getByRole('button', { name: /Apply Selected Metadata/i }));

      await waitFor(() => {
        expect(applySpy).toHaveBeenCalledTimes(2);
      });

      const secondPayload = applySpy.mock.calls[1]?.[1] as Record<string, unknown>;
      expect(secondPayload.publisher).toBeNull();
    } finally {
      applySpy.mockRestore();
    }
  });
});
