import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { PaginationBar } from '../src/components/ui/PaginationBar';
import { ANDROID_CHANGELOG } from '../src/data/android-changelog';
import { WEB_APP_VERSION, WEB_CHANGELOG } from '../src/data/web-changelog';
import { CHANGELOG_PAGE_SIZE, ChangelogPage } from '../src/pages/ChangelogPage';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

// Ensure react-dom initializes with DOM globals present so controlled <input> onChange events fire.
const initialDom = setupDomEnvironment();
const { act, cleanup, fireEvent, render, waitFor } = await import('@testing-library/react');
initialDom.cleanup();

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location-search">{location.search}</output>;
}

function setInputValue(input: HTMLInputElement, value: string) {
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
    setter?.call(input, value);
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
  });
}

function getRenderedVersions(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll('section')).map((section) => {
    const badge = section.querySelector('span');
    return badge?.textContent?.trim() ?? '';
  });
}

function createChangelogApiFetchMock() {
  const requestedUrls: string[] = [];

  const fetchMock = mock((input: RequestInfo | URL) => {
    const rawUrl =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

    const parsed = new URL(rawUrl, 'http://localhost');
    if (parsed.pathname !== '/api/changelog') {
      return Promise.resolve(new Response(null, { status: 404 }));
    }
    requestedUrls.push(rawUrl);

    const platform = parsed.searchParams.get('platform') === 'android' ? 'android' : 'web';
    const rawPage = Number.parseInt(parsed.searchParams.get('page') ?? '1', 10);
    const rawLimit = Number.parseInt(
      parsed.searchParams.get('limit') ?? String(CHANGELOG_PAGE_SIZE),
      10
    );
    const rawQuery = (parsed.searchParams.get('q') ?? '').trim().toLowerCase();
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(100, rawLimit)) : 20;
    const requestedPage = Number.isFinite(rawPage) && rawPage >= 1 ? rawPage : 1;

    const allEntries = platform === 'android' ? ANDROID_CHANGELOG : WEB_CHANGELOG;
    const entries = rawQuery
      ? allEntries.filter((entry) => {
          const haystack = [`v${entry.version}`, entry.date, entry.title, ...entry.changes]
            .join(' ')
            .toLowerCase();
          return rawQuery.split(/\s+/).every((token) => haystack.includes(token));
        })
      : allEntries;
    const total = entries.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const page = Math.min(requestedPage, totalPages);
    const startIndex = (page - 1) * limit;

    return Promise.resolve(
      new Response(
        JSON.stringify({
          platform,
          items: entries.slice(startIndex, startIndex + limit),
          page,
          limit,
          total,
          totalPages,
          latestWebVersion: WEB_CHANGELOG[0]?.version ?? null,
          latestAndroidVersion: ANDROID_CHANGELOG[0]?.version ?? null,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );
  });

  return { fetchMock, requestedUrls };
}

describe('ChangelogPage API pagination', () => {
  let dom: DomTestEnvironment;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    dom = setupDomEnvironment();
  });

  afterEach(() => {
    cleanup();
    dom.cleanup();
    globalThis.fetch = originalFetch;
  });

  it('fetches only the active page from /api/changelog and supports Next, Last, and First navigation', async () => {
    const { fetchMock, requestedUrls } = createChangelogApiFetchMock();
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const scrollToMock = mock(() => {});
    window.scrollTo = scrollToMock as unknown as typeof window.scrollTo;

    const totalWeb = WEB_CHANGELOG.length;
    const totalWebPages = Math.ceil(totalWeb / CHANGELOG_PAGE_SIZE);

    const { container, getByRole, getByTestId, getByText } = render(
      <MemoryRouter initialEntries={['/changelog?tab=web']}>
        <ChangelogPage webVersion={WEB_APP_VERSION} installedVersion={null} androidApk={null} />
        <LocationProbe />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(getRenderedVersions(container)).toHaveLength(CHANGELOG_PAGE_SIZE);
    });

    expect(requestedUrls).toEqual([
      `/api/changelog?platform=web&page=1&limit=${CHANGELOG_PAGE_SIZE}`,
    ]);
    expect(getRenderedVersions(container)[0]).toBe(`v${WEB_CHANGELOG[0]!.version}`);
    expect(getByText(`Showing 1–${CHANGELOG_PAGE_SIZE} of ${totalWeb} releases`)).toBeTruthy();
    expect(getByText(`Page 1 of ${totalWebPages}`)).toBeTruthy();

    // Navigate to page 2
    fireEvent.click(getByRole('button', { name: 'Next page' }));
    await waitFor(() => {
      expect(getRenderedVersions(container)[0]).toBe(
        `v${WEB_CHANGELOG[CHANGELOG_PAGE_SIZE]!.version}`
      );
    });
    expect(getByTestId('location-search').textContent).toBe('?tab=web&page=2');
    expect(requestedUrls.at(-1)).toBe(
      `/api/changelog?platform=web&page=2&limit=${CHANGELOG_PAGE_SIZE}`
    );
    expect(scrollToMock).toHaveBeenCalledTimes(1);

    // Navigate to last page
    fireEvent.click(getByRole('button', { name: 'Last page' }));
    await waitFor(() => {
      expect(getRenderedVersions(container)).toContain(`v${WEB_CHANGELOG[totalWeb - 1]!.version}`);
    });
    expect(getByTestId('location-search').textContent).toBe(`?tab=web&page=${totalWebPages}`);
    expect(requestedUrls.at(-1)).toBe(
      `/api/changelog?platform=web&page=${totalWebPages}&limit=${CHANGELOG_PAGE_SIZE}`
    );

    // Navigate back to first page
    fireEvent.click(getByRole('button', { name: 'First page' }));
    await waitFor(() => {
      expect(getRenderedVersions(container)[0]).toBe(`v${WEB_CHANGELOG[0]!.version}`);
    });
    expect(getByTestId('location-search').textContent).toBe('?tab=web');
  });

  it('fetches Android page 1 and resets URL page param when switching tabs', async () => {
    const { fetchMock, requestedUrls } = createChangelogApiFetchMock();
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const totalAndroid = ANDROID_CHANGELOG.length;
    const totalAndroidPages = Math.ceil(totalAndroid / CHANGELOG_PAGE_SIZE);

    const { container, getByRole, getByTestId, getByText } = render(
      <MemoryRouter initialEntries={['/changelog?tab=web&page=3']}>
        <ChangelogPage webVersion={WEB_APP_VERSION} installedVersion={null} androidApk={null} />
        <LocationProbe />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(getRenderedVersions(container)[0]).toBe(
        `v${WEB_CHANGELOG[CHANGELOG_PAGE_SIZE * 2]!.version}`
      );
    });

    // Switch to Android tab -> resets to page 1 and fetches Android page 1
    fireEvent.click(getByRole('tab', { name: /Android/i }));
    await waitFor(() => {
      expect(getRenderedVersions(container)[0]).toBe(`v${ANDROID_CHANGELOG[0]!.version}`);
    });

    expect(getByTestId('location-search').textContent).toBe('?tab=android');
    expect(requestedUrls.at(-1)).toBe(
      `/api/changelog?platform=android&page=1&limit=${CHANGELOG_PAGE_SIZE}`
    );
    expect(getByText(`Showing 1–${CHANGELOG_PAGE_SIZE} of ${totalAndroid} releases`)).toBeTruthy();
    expect(getByText(`Page 1 of ${totalAndroidPages}`)).toBeTruthy();

    // Navigate to Android page 2 and back via Prev
    fireEvent.click(getByRole('button', { name: 'Next page' }));
    await waitFor(() => {
      expect(getRenderedVersions(container)[0]).toBe(
        `v${ANDROID_CHANGELOG[CHANGELOG_PAGE_SIZE]!.version}`
      );
    });
    expect(getByTestId('location-search').textContent).toBe('?tab=android&page=2');

    fireEvent.click(getByRole('button', { name: 'Previous page' }));
    await waitFor(() => {
      expect(getRenderedVersions(container)[0]).toBe(`v${ANDROID_CHANGELOG[0]!.version}`);
    });
    expect(getByTestId('location-search').textContent).toBe('?tab=android');
  });

  it('syncs the URL when the server clamps an out-of-range page and shows a retry UI on failure', async () => {
    const { fetchMock } = createChangelogApiFetchMock();
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const totalAndroid = ANDROID_CHANGELOG.length;
    const totalAndroidPages = Math.ceil(totalAndroid / CHANGELOG_PAGE_SIZE);

    const { container, getByTestId, getByText, unmount } = render(
      <MemoryRouter initialEntries={['/changelog?tab=android&page=999']}>
        <ChangelogPage webVersion={WEB_APP_VERSION} installedVersion={null} androidApk={null} />
        <LocationProbe />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(getByText(`Page ${totalAndroidPages} of ${totalAndroidPages}`)).toBeTruthy();
      expect(getByTestId('location-search').textContent).toBe(
        `?tab=android&page=${totalAndroidPages}`
      );
    });
    expect(getRenderedVersions(container)).toContain(
      `v${ANDROID_CHANGELOG[totalAndroid - 1]!.version}`
    );
    unmount();

    // Failure state with Retry button
    let failNext = true;
    globalThis.fetch = mock((input: RequestInfo | URL) => {
      if (failNext) {
        failNext = false;
        return Promise.reject(new Error('offline'));
      }
      return fetchMock(input);
    }) as unknown as typeof fetch;

    const {
      container: retryContainer,
      getByRole: getByRoleRetry,
      getByText: getByTextRetry,
    } = render(
      <MemoryRouter initialEntries={['/changelog?tab=web']}>
        <ChangelogPage webVersion={WEB_APP_VERSION} installedVersion={null} androidApk={null} />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(getByTextRetry('Failed to load changelog')).toBeTruthy();
    });

    fireEvent.click(getByRoleRetry('button', { name: 'Retry' }));
    await waitFor(() => {
      expect(getRenderedVersions(retryContainer)[0]).toBe(`v${WEB_CHANGELOG[0]!.version}`);
    });
  });

  it('supports independent per-tab search by version/text/date, clearing, and empty state', async () => {
    const { fetchMock, requestedUrls } = createChangelogApiFetchMock();
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const webTarget =
      WEB_CHANGELOG.slice(CHANGELOG_PAGE_SIZE).find(
        (entry) =>
          WEB_CHANGELOG.filter((other) => other.version.includes(entry.version)).length === 1
      ) ?? WEB_CHANGELOG[25]!;
    const androidTarget =
      ANDROID_CHANGELOG.slice(CHANGELOG_PAGE_SIZE).find(
        (entry) =>
          ANDROID_CHANGELOG.filter((other) => other.version.includes(entry.version)).length === 1
      ) ?? ANDROID_CHANGELOG[15]!;

    const { container, getByLabelText, getByRole, getByTestId, getByText } = render(
      <MemoryRouter initialEntries={['/changelog?tab=web']}>
        <ChangelogPage webVersion={WEB_APP_VERSION} installedVersion={null} androidApk={null} />
        <LocationProbe />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(getRenderedVersions(container)).toHaveLength(CHANGELOG_PAGE_SIZE);
    });

    // Search Web tab by version number
    const webInput = getByLabelText('Search Web changelog') as HTMLInputElement;
    setInputValue(webInput, webTarget.version);

    await waitFor(() => {
      expect(getRenderedVersions(container)).toEqual([`v${webTarget.version}`]);
    });
    expect(getByTestId('location-search').textContent).toBe(`?tab=web&q=${webTarget.version}`);
    expect(requestedUrls.at(-1)).toBe(
      `/api/changelog?platform=web&page=1&limit=${CHANGELOG_PAGE_SIZE}&q=${encodeURIComponent(webTarget.version)}`
    );

    // Switch to Android tab -> Android search starts empty, independent of Web search
    fireEvent.click(getByRole('tab', { name: /Android/i }));
    await waitFor(() => {
      expect(getRenderedVersions(container)[0]).toBe(`v${ANDROID_CHANGELOG[0]!.version}`);
    });
    const androidInput = getByLabelText('Search Android changelog') as HTMLInputElement;
    expect(androidInput.value).toBe('');
    expect(getByTestId('location-search').textContent).toBe('?tab=android');

    // Search Android tab for a specific version
    setInputValue(androidInput, androidTarget.version);
    await waitFor(() => {
      expect(getRenderedVersions(container)).toEqual([`v${androidTarget.version}`]);
    });
    expect(getByTestId('location-search').textContent).toBe(
      `?tab=android&q=${androidTarget.version}`
    );

    // Switch back to Web tab -> restores Web's saved search query
    fireEvent.click(getByRole('tab', { name: /Web/i }));
    await waitFor(() => {
      expect(getRenderedVersions(container)).toEqual([`v${webTarget.version}`]);
    });
    expect((getByLabelText('Search Web changelog') as HTMLInputElement).value).toBe(
      webTarget.version
    );

    // Search for a term with no matches and use Clear search button
    setInputValue(
      getByLabelText('Search Web changelog') as HTMLInputElement,
      'definitely-no-match-xyz'
    );
    await waitFor(() => {
      expect(getByText('No matching Web releases for "definitely-no-match-xyz".')).toBeTruthy();
    });

    fireEvent.click(getByRole('button', { name: 'Clear search' }));
    await waitFor(() => {
      expect(getRenderedVersions(container)).toHaveLength(CHANGELOG_PAGE_SIZE);
    });
    expect(getByTestId('location-search').textContent).toBe('?tab=web');
  });

  it('defaults to the Web tab on Android when there is a Web update and no Android update', async () => {
    const { fetchMock, requestedUrls } = createChangelogApiFetchMock();
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const latestAndroid = ANDROID_CHANGELOG[0]!.version;
    const latestWeb = WEB_CHANGELOG[0]!.version;

    // 1) When latestWebVersion is already known, loads Web tab immediately without fetching Android first
    const { container, getByRole, unmount } = render(
      <MemoryRouter initialEntries={['/changelog']}>
        <ChangelogPage
          webVersion="0.0.1"
          latestWebVersion={latestWeb}
          installedVersion={latestAndroid}
          androidApk={{ available: true, version: latestAndroid, sizeBytes: 1024, updatedAt: null }}
        />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(getRenderedVersions(container)[0]).toBe(`v${latestWeb}`);
    });
    expect(requestedUrls).toEqual([
      `/api/changelog?platform=web&page=1&limit=${CHANGELOG_PAGE_SIZE}`,
    ]);
    expect(getByRole('tab', { name: /Web/i }).getAttribute('aria-selected')).toBe('true');

    // User can still manually switch to the Android tab
    fireEvent.click(getByRole('tab', { name: /Android/i }));
    await waitFor(() => {
      expect(getRenderedVersions(container)[0]).toBe(`v${latestAndroid}`);
    });
    expect(getByRole('tab', { name: /Android/i }).getAttribute('aria-selected')).toBe('true');
    unmount();

    // 2) When latestWebVersion is not passed yet, switches to Web once API reveals a Web update
    const { container: deferredContainer, unmount: unmountDeferred } = render(
      <MemoryRouter initialEntries={['/changelog']}>
        <ChangelogPage
          webVersion="0.0.1"
          installedVersion={latestAndroid}
          androidApk={{ available: true, version: latestAndroid, sizeBytes: 1024, updatedAt: null }}
        />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(getRenderedVersions(deferredContainer)[0]).toBe(`v${latestWeb}`);
    });
    unmountDeferred();

    // 3) When an Android update IS available alongside a Web update, stays on Android tab
    const { container: androidUpdateContainer } = render(
      <MemoryRouter initialEntries={['/changelog']}>
        <ChangelogPage
          webVersion="0.0.1"
          latestWebVersion={latestWeb}
          installedVersion="0.0.1"
          androidApk={{ available: true, version: latestAndroid, sizeBytes: 1024, updatedAt: null }}
        />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(getRenderedVersions(androidUpdateContainer)[0]).toBe(`v${latestAndroid}`);
    });
  });

  it('syncs the search input when URL query changes via browser history navigation', async () => {
    const { fetchMock } = createChangelogApiFetchMock();
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const targetVersion = WEB_CHANGELOG[0]!.version;
    function NavHelper() {
      const navigate = useNavigate();
      return (
        <>
          <button
            type="button"
            onClick={() =>
              void navigate(`/changelog?tab=web&q=${encodeURIComponent(targetVersion)}`)
            }
          >
            Go searched
          </button>
          <button type="button" onClick={() => void navigate(-1)}>
            Go back
          </button>
        </>
      );
    }

    const { container, getByLabelText, getByRole } = render(
      <MemoryRouter initialEntries={['/changelog?tab=web']}>
        <NavHelper />
        <ChangelogPage webVersion={WEB_APP_VERSION} installedVersion={null} androidApk={null} />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(getRenderedVersions(container)).toHaveLength(CHANGELOG_PAGE_SIZE);
    });

    const searchInput = getByLabelText('Search Web changelog') as HTMLInputElement;
    expect(searchInput.value).toBe('');

    fireEvent.click(getByRole('button', { name: 'Go searched' }));

    await waitFor(() => {
      expect((getByLabelText('Search Web changelog') as HTMLInputElement).value).toBe(
        targetVersion
      );
      expect(getRenderedVersions(container)).toContain(`v${targetVersion}`);
    });

    fireEvent.click(getByRole('button', { name: 'Go back' }));

    await waitFor(() => {
      expect((getByLabelText('Search Web changelog') as HTMLInputElement).value).toBe('');
      expect(getRenderedVersions(container)).toHaveLength(CHANGELOG_PAGE_SIZE);
    });
  });

  it('hides PaginationBar when there is only a single page', () => {
    const { container } = render(
      <PaginationBar
        currentPage={1}
        totalPages={1}
        totalItems={5}
        pageSize={20}
        onPageChange={() => {}}
      />
    );
    expect(container.firstChild).toBeNull();
  });
});
