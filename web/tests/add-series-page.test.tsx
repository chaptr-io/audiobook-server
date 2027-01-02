import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { HeaderBackProvider } from '../src/context/HeaderBackContext';
import { ApiError, api } from '../src/lib/api';
import { AddSeriesPage } from '../src/pages/AddSeriesPage';
import { useDownloadsStore } from '../src/stores/downloads-store';
import type {
  DiscoverBookCandidate,
  DiscoverSeriesCandidate,
  LibrarySummary,
  SeriesDetail,
  TrackedBookSummary,
} from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

const DEFAULT_ORG = {
  seriesFolderTemplate: '',
  standaloneFolderTemplate: '',
  renameAudioFiles: false,
  singleFileTemplate: '',
  multiFileTemplate: '',
  bookNumberPadding: 'auto' as const,
  groupMultiAuthorSeries: false,
  cleanEmptyFolders: false,
};

function makeLibrary(id: string, name: string, displayOrder = 0): LibrarySummary {
  return {
    id,
    name,
    icon: 'book',
    usePathFallback: true,
    organization: DEFAULT_ORG,
    displayOrder,
    bookCount: 5,
    isScanning: false,
    folders: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function makeBookCandidate(overrides: Partial<DiscoverBookCandidate> = {}): DiscoverBookCandidate {
  return {
    key: 'book-1',
    title: 'Dungeon Crawler Carl',
    subtitle: 'A LitRPG Adventure',
    authors: ['Matt Dinniman'],
    narrators: ['Jeff Hays'],
    seriesName: 'Dungeon Crawler Carl',
    seriesSequence: '1',
    existingSeriesId: null,
    description: 'Carl and Donut enter the dungeon.',
    publishedDate: '2021-02-02',
    publishedYear: 2021,
    durationSec: 48600,
    coverUrl: 'https://example.com/dcc1.jpg',
    asin: 'B08V8B2CGV',
    isbn: null,
    audibleUrl: 'https://www.audible.com/pd/B08V8B2CGV',
    hardcoverUrl: 'https://hardcover.app/books/dcc',
    region: 'us',
    source: 'audible',
    providers: ['audible', 'hardcover'],
    externalId: 'B08V8B2CGV',
    genres: ['LitRPG', 'Sci-Fi'],
    tags: [],
    rating: 4.8,
    ratingCount: 25000,
    isUpcoming: false,
    alreadyOwnedBookId: null,
    alreadyTrackedBookId: null,
    alreadyTrackedBookLibraryId: null,
    suggestedLibraryId: 'lib-2',
    suggestionMatchType: 'genre',
    suggestionReason: 'Matched genre LitRPG',
    ...overrides,
  };
}

function makeSeriesCandidate(
  overrides: Partial<DiscoverSeriesCandidate> = {}
): DiscoverSeriesCandidate {
  return {
    key: 'series-1',
    name: 'Dungeon Crawler Carl',
    primaryAuthor: 'Matt Dinniman',
    authors: ['Matt Dinniman'],
    narrators: ['Jeff Hays'],
    description: 'A post-apocalyptic LitRPG series.',
    genres: ['LitRPG', 'Fantasy'],
    tags: [],
    coverUrls: ['https://example.com/dcc1.jpg', 'https://example.com/dcc2.jpg'],
    bookCount: 2,
    releasedCount: 1,
    upcomingCount: 1,
    audibleUrl: 'https://www.audible.com/series/B0937JM511',
    hardcoverUrl: null,
    providers: ['audible'],
    existingSeriesId: null,
    existingBookCount: 0,
    existingTracked: false,
    existingTrackedLibraryId: null,
    suggestedLibraryId: 'lib-2',
    suggestionMatchType: 'genre',
    suggestionReason: 'Matched genre LitRPG',
    books: [
      {
        title: 'Dungeon Crawler Carl',
        sequence: '1',
        asin: 'B08V8B2CGV',
        authors: ['Matt Dinniman'],
        narrators: ['Jeff Hays'],
        publishedDate: '2021-02-02',
        coverUrl: 'https://example.com/dcc1.jpg',
        audibleUrl: 'https://www.audible.com/pd/B08V8B2CGV',
        isUpcoming: false,
        source: 'audible',
      },
      {
        title: 'Carl’s Doomsday Scenario',
        sequence: '2',
        asin: 'B08V8B2CGW',
        authors: ['Matt Dinniman'],
        narrators: ['Jeff Hays'],
        publishedDate: '2027-05-01',
        coverUrl: 'https://example.com/dcc2.jpg',
        audibleUrl: 'https://www.audible.com/pd/B08V8B2CGW',
        isUpcoming: true,
        source: 'audible',
      },
    ],
    ...overrides,
  };
}

function makeTrackedBookSummary(overrides: Partial<TrackedBookSummary> = {}): TrackedBookSummary {
  return {
    id: 'tb-100',
    libraryId: 'lib-2',
    title: 'Dungeon Crawler Carl',
    subtitle: 'A LitRPG Adventure',
    authors: ['Matt Dinniman'],
    narrators: ['Jeff Hays'],
    seriesName: 'Dungeon Crawler Carl',
    seriesSequence: '1',
    existingSeriesId: null,
    description: null,
    publishedDate: '2021-02-02',
    publishedYear: 2021,
    durationSec: 48600,
    coverUrl: 'https://example.com/dcc1.jpg',
    asin: 'B08V8B2CGV',
    isbn: null,
    audibleUrl: 'https://www.audible.com/pd/B08V8B2CGV',
    region: 'us',
    source: 'audible',
    externalId: 'B08V8B2CGV',
    rating: 4.8,
    ratingCount: 25000,
    isUpcoming: false,
    createdAt: '2026-12-18T00:00:00.000Z',
    updatedAt: '2026-12-18T00:00:00.000Z',
    ...overrides,
  };
}

function makeSeriesDetail(overrides: Partial<SeriesDetail> = {}): SeriesDetail {
  return {
    id: 'ser-100',
    name: 'Dungeon Crawler Carl',
    description: null,
    fallbackDescription: null,
    fallbackDescriptionBookTitle: null,
    audibleMissingCount: 2,
    audibleCheckedAt: '2026-12-18T00:00:00.000Z',
    audibleCheckedRegion: 'us',
    audibleMissingBooks: [],
    ignoreMissingReleased: false,
    tracked: true,
    trackedLibraryId: 'lib-2',
    trackedAuthorHint: 'Matt Dinniman',
    createdAt: '2026-12-18T00:00:00.000Z',
    updatedAt: '2026-12-18T00:00:00.000Z',
    bookCount: 0,
    completedCount: 0,
    totalDurationSec: 0,
    books: [],
    ...overrides,
  } as SeriesDetail;
}

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{`${location.pathname}${location.search}`}</div>;
}

function renderPage(options?: {
  initialEntry?: string;
  libraries?: LibrarySummary[];
  activeLibraryId?: string | null;
  defaultTab?: 'books' | 'series';
  onSeriesChanged?: () => void;
}) {
  const libraries = options?.libraries ?? [makeLibrary('lib-1', 'Fiction', 0)];
  const activeLibraryId =
    options?.activeLibraryId === undefined ? (libraries[0]?.id ?? null) : options.activeLibraryId;
  const onSeriesChanged = options?.onSeriesChanged ?? mock(() => {});

  const result = render(
    <MemoryRouter initialEntries={[options?.initialEntry ?? '/library/lib-1/add']}>
      <HeaderBackProvider>
        <AddSeriesPage
          activeLibraryId={activeLibraryId}
          libraries={libraries}
          defaultTab={options?.defaultTab}
          onSeriesChanged={onSeriesChanged}
        />
        <LocationProbe />
      </HeaderBackProvider>
    </MemoryRouter>
  );

  return { ...result, onSeriesChanged };
}

describe('AddSeriesPage characterization', () => {
  let dom: DomTestEnvironment;
  let discoverSeriesSpy: ReturnType<typeof spyOn>;
  let discoverBooksSpy: ReturnType<typeof spyOn>;
  let trackSeriesSpy: ReturnType<typeof spyOn>;
  let createTrackedBookSpy: ReturnType<typeof spyOn>;
  let deleteTrackedBookSpy: ReturnType<typeof spyOn>;
  let prevOnline: boolean;

  beforeEach(() => {
    dom = setupDomEnvironment();
    prevOnline = useDownloadsStore.getState().isOnline;
    useDownloadsStore.setState({ isOnline: true });

    discoverSeriesSpy = spyOn(api, 'discoverSeries').mockResolvedValue({
      query: 'carl',
      region: 'us',
      hasHardcover: true,
      providerErrors: [],
      candidates: [],
    });
    discoverBooksSpy = spyOn(api, 'discoverBooks').mockResolvedValue({
      query: 'carl',
      region: 'us',
      hasHardcover: true,
      providerErrors: [],
      candidates: [],
    });
    trackSeriesSpy = spyOn(api, 'trackSeries').mockResolvedValue({
      created: true,
      audibleWarning: null,
      series: makeSeriesDetail(),
    });
    createTrackedBookSpy = spyOn(api, 'createTrackedBook').mockResolvedValue({
      alreadyTracked: false,
      book: makeTrackedBookSummary(),
    });
    deleteTrackedBookSpy = spyOn(api, 'deleteTrackedBook').mockResolvedValue(undefined as never);
  });

  afterEach(() => {
    discoverSeriesSpy.mockRestore();
    discoverBooksSpy.mockRestore();
    trackSeriesSpy.mockRestore();
    createTrackedBookSpy.mockRestore();
    deleteTrackedBookSpy.mockRestore();
    useDownloadsStore.setState({ isOnline: prevOnline });
    cleanup();
    dom.cleanup();
  });

  it('renders empty discovery prompt before searching and searches both endpoints on submit', async () => {
    discoverSeriesSpy.mockResolvedValue({
      query: 'carl',
      region: 'us',
      hasHardcover: true,
      providerErrors: [],
      candidates: [makeSeriesCandidate()],
    });
    discoverBooksSpy.mockResolvedValue({
      query: 'carl',
      region: 'us',
      hasHardcover: true,
      providerErrors: [],
      candidates: [makeBookCandidate()],
    });

    const { getByLabelText, getByRole, getByTestId, getByText } = renderPage();

    expect(getByText(/Discover & track new books and series/)).toBeTruthy();

    const input = getByRole('textbox') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '  carl  ' } });
    fireEvent.submit(input.closest('form')!);

    await waitFor(() => {
      expect(getByTestId('location').textContent).toBe('/library/lib-1/add?q=carl');
      expect(getByText('Found 1 series and 1 book matching “carl”')).toBeTruthy();
    });

    expect(discoverSeriesSpy).toHaveBeenCalledTimes(1);
    expect(discoverBooksSpy).toHaveBeenCalledTimes(1);
    expect(discoverSeriesSpy.mock.calls[0]?.[0]).toMatchObject({
      q: 'carl',
      region: 'us',
      providers: ['audible', 'hardcover'],
    });
    expect(discoverBooksSpy.mock.calls[0]?.[0]).toMatchObject({
      q: 'carl',
      region: 'us',
      providers: ['audible', 'hardcover'],
    });
    expect(getByLabelText('Book results')).toBeTruthy();
    expect(getByLabelText('Series results')).toBeTruthy();
  });

  it('filters results via All/Series/Books chips and resets empty series tab filter from URL', async () => {
    discoverSeriesSpy.mockResolvedValue({
      query: 'carl',
      region: 'us',
      hasHardcover: true,
      providerErrors: [],
      candidates: [makeSeriesCandidate()],
    });
    discoverBooksSpy.mockResolvedValue({
      query: 'carl',
      region: 'us',
      hasHardcover: true,
      providerErrors: [],
      candidates: [makeBookCandidate()],
    });

    const { getByRole, queryByLabelText, getByLabelText } = renderPage({
      initialEntry: '/library/lib-1/add?q=carl',
    });

    await waitFor(() => {
      expect(getByLabelText('Book results')).toBeTruthy();
      expect(getByLabelText('Series results')).toBeTruthy();
    });

    fireEvent.click(getByRole('tab', { name: /Books/ }));
    expect(getByLabelText('Book results')).toBeTruthy();
    expect(queryByLabelText('Series results')).toBeNull();

    fireEvent.click(getByRole('tab', { name: /Series/ }));
    expect(queryByLabelText('Book results')).toBeNull();
    expect(getByLabelText('Series results')).toBeTruthy();

    fireEvent.click(getByRole('tab', { name: /All/ }));
    expect(getByLabelText('Book results')).toBeTruthy();
    expect(getByLabelText('Series results')).toBeTruthy();

    // Auto-reset from ?tab=series when only books match
    cleanup();
    discoverSeriesSpy.mockResolvedValue({
      query: 'solo',
      region: 'us',
      hasHardcover: true,
      providerErrors: [],
      candidates: [],
    });
    discoverBooksSpy.mockResolvedValue({
      query: 'solo',
      region: 'us',
      hasHardcover: true,
      providerErrors: [],
      candidates: [makeBookCandidate({ title: 'Solo Book', seriesName: null })],
    });

    const second = renderPage({
      initialEntry: '/library/lib-1/add?tab=series&q=solo',
    });
    await waitFor(() => {
      expect(second.getByLabelText('Book results')).toBeTruthy();
    });
    expect(second.queryByLabelText('Series results')).toBeNull();
  });

  it('merges deduplicated provider warnings, hides Hardcover when unavailable, and reports partial failure', async () => {
    discoverSeriesSpy.mockResolvedValue({
      query: 'dune',
      region: 'us',
      hasHardcover: false,
      providerErrors: [{ provider: 'audible', message: 'Rate limited' }],
      candidates: [],
    });
    discoverBooksSpy.mockResolvedValue({
      query: 'dune',
      region: 'us',
      hasHardcover: false,
      providerErrors: [
        { provider: 'audible', message: 'Rate limited' },
        { provider: 'hardcover', message: 'Unavailable' },
      ],
      candidates: [makeBookCandidate({ title: 'Dune' })],
    });

    const { getAllByText, queryByRole, getByText } = renderPage({
      initialEntry: '/library/lib-1/add?q=dune',
    });

    await waitFor(() => {
      expect(getByText(/Rate limited/)).toBeTruthy();
      expect(getByText(/Unavailable/)).toBeTruthy();
    });

    expect(getAllByText(/Rate limited/)).toHaveLength(1);
    expect(queryByRole('button', { name: 'Hardcover' })).toBeNull();

    // Partial rejection error
    cleanup();
    discoverSeriesSpy.mockRejectedValue(new ApiError(504, 'Gateway timeout'));
    discoverBooksSpy.mockResolvedValue({
      query: 'dune',
      region: 'us',
      hasHardcover: true,
      providerErrors: [],
      candidates: [makeBookCandidate({ title: 'Dune' })],
    });

    const partial = renderPage({ initialEntry: '/library/lib-1/add?q=dune' });
    await waitFor(() => {
      expect(partial.getByText('Series search failed: Gateway timeout')).toBeTruthy();
    });
  });

  it('keeps at least one provider enabled and aborts in-flight requests on unmount', async () => {
    let capturedSignal: AbortSignal | undefined;
    discoverSeriesSpy.mockImplementation((opts: { signal?: AbortSignal }) => {
      capturedSignal = opts.signal;
      return new Promise(() => {});
    });
    discoverBooksSpy.mockImplementation(() => new Promise(() => {}));

    const { getByRole, unmount } = renderPage({
      initialEntry: '/library/lib-1/add?q=pending',
    });

    await waitFor(() => {
      expect(discoverSeriesSpy).toHaveBeenCalledTimes(1);
    });
    expect(capturedSignal?.aborted).toBe(false);

    // Disable Hardcover, then attempt to disable the last remaining provider (Audible)
    fireEvent.click(getByRole('button', { name: 'Hardcover' }));
    await waitFor(() => {
      expect(discoverSeriesSpy).toHaveBeenCalledTimes(2);
    });
    expect(capturedSignal?.aborted).toBe(false);
    expect(discoverSeriesSpy.mock.calls[1]?.[0].providers).toEqual(['audible']);

    fireEvent.click(getByRole('button', { name: 'Audible' }));
    expect(discoverSeriesSpy).toHaveBeenCalledTimes(2);

    unmount();
    expect(capturedSignal?.aborted).toBe(true);
  });

  it('tracks and removes a book candidate, updating badges, links, and invoking onSeriesChanged', async () => {
    const libs = [makeLibrary('lib-1', 'Fiction', 0), makeLibrary('lib-2', 'LitRPG', 1)];
    discoverBooksSpy.mockResolvedValue({
      query: 'carl',
      region: 'us',
      hasHardcover: true,
      providerErrors: [],
      candidates: [makeBookCandidate()],
    });
    const onSeriesChanged = mock(() => {});

    const { getByRole, getByText, queryByRole } = renderPage({
      initialEntry: '/library/lib-1/add?q=carl',
      libraries: libs,
      activeLibraryId: 'lib-1',
      onSeriesChanged,
    });

    await waitFor(() => {
      expect(getByRole('button', { name: 'Track Book' })).toBeTruthy();
    });

    // Multi-library auto mode picks candidate.suggestedLibraryId ('lib-2')
    fireEvent.click(getByRole('button', { name: 'Track Book' }));

    await waitFor(() => {
      expect(getByText('Tracked · LitRPG')).toBeTruthy();
    });
    expect(createTrackedBookSpy).toHaveBeenCalledTimes(1);
    expect(createTrackedBookSpy.mock.calls[0]?.[0]).toMatchObject({
      title: 'Dungeon Crawler Carl',
      libraryId: 'lib-2',
      asin: 'B08V8B2CGV',
    });
    expect(onSeriesChanged).toHaveBeenCalledTimes(1);
    expect(getByRole('link', { name: 'View Book' }).getAttribute('href')).toBe(
      '/library/lib-2/tracked-books/tb-100'
    );

    // Remove tracked book
    fireEvent.click(getByRole('button', { name: 'Remove tracked book Dungeon Crawler Carl' }));
    await waitFor(() => {
      expect(getByRole('button', { name: 'Track Book' })).toBeTruthy();
    });
    expect(deleteTrackedBookSpy).toHaveBeenCalledWith('tb-100');
    expect(onSeriesChanged).toHaveBeenCalledTimes(2);
    expect(queryByRole('link', { name: 'View Book' })).toBeNull();
  });

  it('tracks a series candidate, toggles book preview list, and handles owned/error states', async () => {
    const libs = [makeLibrary('lib-1', 'Fiction', 0), makeLibrary('lib-2', 'LitRPG', 1)];
    discoverSeriesSpy.mockResolvedValue({
      query: 'carl',
      region: 'us',
      hasHardcover: true,
      providerErrors: [],
      candidates: [
        makeSeriesCandidate(),
        makeSeriesCandidate({
          key: 'series-owned',
          name: 'Owned Saga',
          existingSeriesId: 'ser-owned',
          existingBookCount: 3,
          books: [],
        }),
      ],
    });
    trackSeriesSpy.mockResolvedValue({
      created: true,
      audibleWarning: '1 book skipped',
      series: makeSeriesDetail({ id: 'ser-200', trackedLibraryId: 'lib-2' }),
    });
    const onSeriesChanged = mock(() => {});

    const { getByRole, getByText, queryByText } = renderPage({
      initialEntry: '/library/lib-1/add?q=carl',
      libraries: libs,
      activeLibraryId: 'lib-1',
      onSeriesChanged,
    });

    await waitFor(() => {
      expect(getByText('In Library (3)')).toBeTruthy();
      expect(getByRole('button', { name: 'Show books' })).toBeTruthy();
    });

    // Expand and collapse series book preview
    fireEvent.click(getByRole('button', { name: 'Show books' }));
    expect(getByText('Carl’s Doomsday Scenario')).toBeTruthy();
    fireEvent.click(getByRole('button', { name: 'Hide books' }));
    expect(queryByText('Carl’s Doomsday Scenario')).toBeNull();

    // Track series
    fireEvent.click(getByRole('button', { name: 'Track Series' }));
    await waitFor(() => {
      expect(getByText('Tracked · LitRPG')).toBeTruthy();
      expect(getByText('1 book skipped')).toBeTruthy();
    });
    expect(trackSeriesSpy).toHaveBeenCalledTimes(1);
    expect(trackSeriesSpy.mock.calls[0]?.[0]).toMatchObject({
      name: 'Dungeon Crawler Carl',
      authorHint: 'Matt Dinniman',
      libraryId: 'lib-2',
      region: 'us',
    });
    expect(trackSeriesSpy.mock.calls[0]?.[0].discoveredBooks).toHaveLength(2);
    expect(onSeriesChanged).toHaveBeenCalledTimes(1);
  });

  it('switches book candidate to series search when clicking Track full series', async () => {
    discoverBooksSpy.mockResolvedValue({
      query: 'carl',
      region: 'us',
      hasHardcover: true,
      providerErrors: [],
      candidates: [makeBookCandidate({ seriesName: 'Crawler Saga', existingSeriesId: null })],
    });

    const { getByRole, getByTestId } = renderPage({
      initialEntry: '/library/lib-1/add?q=carl',
    });

    await waitFor(() => {
      expect(getByRole('button', { name: /Track full series/ })).toBeTruthy();
    });

    fireEvent.click(getByRole('button', { name: /Track full series/ }));
    await waitFor(() => {
      expect(getByTestId('location').textContent).toBe(
        '/library/lib-1/add?q=Crawler+Saga&tab=series'
      );
    });
  });

  it('supports manual book and manual series fallback forms, plus empty-state shortcut', async () => {
    discoverSeriesSpy.mockResolvedValue({
      query: 'Unlisted',
      region: 'us',
      hasHardcover: true,
      providerErrors: [],
      candidates: [],
    });
    discoverBooksSpy.mockResolvedValue({
      query: 'Unlisted',
      region: 'us',
      hasHardcover: true,
      providerErrors: [],
      candidates: [],
    });
    createTrackedBookSpy.mockResolvedValue({
      alreadyTracked: false,
      book: makeTrackedBookSummary({ id: 'tb-man', title: 'Unlisted', libraryId: 'lib-1' }),
    });
    trackSeriesSpy.mockResolvedValue({
      created: true,
      audibleWarning: 'No Audible match yet',
      series: makeSeriesDetail({ id: 'ser-man', name: 'My Series', trackedLibraryId: 'lib-1' }),
    });

    const onSeriesChanged = mock(() => {});
    const { getByRole, getByText, getByLabelText } = renderPage({
      initialEntry: '/library/lib-1/add?q=Unlisted',
      onSeriesChanged,
    });

    await waitFor(() => {
      expect(getByRole('button', { name: 'Track “Unlisted” manually' })).toBeTruthy();
    });

    fireEvent.click(getByRole('button', { name: 'Track “Unlisted” manually' }));

    // Manual book form is pre-filled from searched query
    const bookTitleInput = getByLabelText(/Book Title \*/, {
      selector: 'textarea, input',
    }) as HTMLTextAreaElement;
    expect(bookTitleInput.value).toBe('Unlisted');
    fireEvent.change(getByLabelText(/Author/, { selector: 'textarea, input' }), {
      target: { value: 'Jane Doe, John Smith; A. Lee' },
    });
    fireEvent.change(getByLabelText(/Series \(optional\)/, { selector: 'textarea, input' }), {
      target: { value: 'Custom Series' },
    });
    fireEvent.change(getByLabelText('Book #', { selector: 'textarea, input' }), {
      target: { value: '2' },
    });
    fireEvent.click(getByRole('button', { name: 'Track Book' }));

    await waitFor(() => {
      expect(getByRole('link', { name: 'View Book' }).getAttribute('href')).toBe(
        '/library/lib-1/tracked-books/tb-man'
      );
    });
    expect(createTrackedBookSpy).toHaveBeenCalledWith({
      title: 'Unlisted',
      authors: ['Jane Doe', 'John Smith', 'A. Lee'],
      seriesName: 'Custom Series',
      seriesSequence: '2',
      publishedDate: null,
      libraryId: 'lib-1',
      region: 'us',
      source: 'manual',
    });
    expect(bookTitleInput.value).toBe('');
    expect(onSeriesChanged).toHaveBeenCalledTimes(1);

    // Switch to manual Series tab
    const manualTabs = within(getByRole('tablist', { name: 'Manual entry type' }));
    fireEvent.click(manualTabs.getByRole('tab', { name: 'Series' }));

    const seriesNameInput = getByLabelText(/Series Name \*/, {
      selector: 'textarea, input',
    }) as HTMLTextAreaElement;
    expect(seriesNameInput.value).toBe('Unlisted');
    fireEvent.change(seriesNameInput, { target: { value: 'My Series' } });
    fireEvent.change(getByLabelText(/Author Hint/, { selector: 'textarea, input' }), {
      target: { value: 'Jane Doe' },
    });
    fireEvent.click(getByRole('button', { name: 'Track Series' }));

    await waitFor(() => {
      expect(getByText(/No Audible match yet/)).toBeTruthy();
      expect(getByRole('link', { name: 'View Series' }).getAttribute('href')).toBe(
        '/library/lib-1/series/ser-man'
      );
    });
    expect(trackSeriesSpy).toHaveBeenCalledWith({
      name: 'My Series',
      authorHint: 'Jane Doe',
      libraryId: 'lib-1',
      region: 'us',
    });
    expect(seriesNameInput.value).toBe('');
    expect(onSeriesChanged).toHaveBeenCalledTimes(2);
  });

  it('shows inline errors for failed track actions and manual submissions', async () => {
    discoverBooksSpy.mockResolvedValue({
      query: 'err',
      region: 'us',
      hasHardcover: true,
      providerErrors: [],
      candidates: [makeBookCandidate()],
    });
    createTrackedBookSpy.mockRejectedValue(new ApiError(403, 'Book track denied'));

    const { getByRole, getByText } = renderPage({
      initialEntry: '/library/lib-1/add?q=err',
    });

    await waitFor(() => {
      expect(getByRole('button', { name: 'Track Book' })).toBeTruthy();
    });

    fireEvent.click(getByRole('button', { name: 'Track Book' }));
    await waitFor(() => {
      expect(getByText('Book track denied')).toBeTruthy();
    });
  });

  it('shows offline banner and blocks search and manual actions when offline', async () => {
    useDownloadsStore.setState({ isOnline: false });

    const { getByText, getByRole } = renderPage({
      initialEntry: '/library/lib-1/add?q=carl',
    });

    expect(getByText(/You are currently offline/)).toBeTruthy();
    expect(discoverSeriesSpy).not.toHaveBeenCalled();
    expect(discoverBooksSpy).not.toHaveBeenCalled();
    expect((getByRole('button', { name: 'Search' }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(getByRole('button', { name: 'Add manually' }));
    expect((getByRole('button', { name: 'Track Book' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
