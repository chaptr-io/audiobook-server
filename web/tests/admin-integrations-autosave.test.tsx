import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AutoMatchSettingsSection } from '../src/components/admin/AutoMatchSettingsSection';
import { GoogleBooksSettingsSection } from '../src/components/admin/GoogleBooksSettingsSection';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

const INITIAL_AUTO_MATCH = {
  providers: [
    { id: 'audible', enabled: true },
    { id: 'hardcover', enabled: true },
    { id: 'itunes', enabled: true },
    { id: 'google_books', enabled: true },
    { id: 'open_library', enabled: true },
    { id: 'librivox', enabled: false },
    { id: 'internet_archive', enabled: false },
  ],
  ebookProviders: [
    { id: 'hardcover', enabled: true },
    { id: 'google_books', enabled: true },
    { id: 'open_library', enabled: true },
  ],
  enrichAudibleWithAudnexus: true,
  minConfidence: 60,
  confidentMatchThreshold: 85,
};

function expandPanel(container: HTMLElement, titleText: string) {
  const buttons = Array.from(container.querySelectorAll('button'));
  const headerBtn = buttons.find((btn) => btn.textContent?.includes(titleText));
  if (!headerBtn) throw new Error(`Panel header not found: ${titleText}`);
  fireEvent.click(headerBtn);
}

describe('Admin Integrations Tab Auto-Save', () => {
  let dom: DomTestEnvironment;
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    dom = setupDomEnvironment();
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
    cleanup();
    dom.cleanup();
  });

  describe('AutoMatchSettingsSection', () => {
    it('omits the Save button and coalesces rapid provider reorders into a single auto-save', async () => {
      const putPayloads: unknown[] = [];
      let serverState = structuredClone(INITIAL_AUTO_MATCH);

      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url.endsWith('/api/admin/auto-match-settings') && method === 'GET') {
          return new Response(JSON.stringify(serverState), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.endsWith('/api/admin/auto-match-settings') && method === 'PUT') {
          const body = JSON.parse(String(init?.body ?? '{}'));
          putPayloads.push(body);
          serverState = body;
          return new Response(JSON.stringify(serverState), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
      }) as unknown as typeof fetch;

      const { container, getByLabelText, getByText, queryByText } = render(
        <MemoryRouter>
          <AutoMatchSettingsSection />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(getByText('5/7 providers enabled')).toBeTruthy();
      });

      expandPanel(container, 'Auto Match Providers & Rules');

      // Manual save and full-section Reset to Defaults buttons are gone
      expect(queryByText('Save Auto Match Settings')).toBeNull();
      expect(queryByText('Reset to Defaults')).toBeNull();
      expect(getByLabelText('Reset Quick Match acceptance floor to default')).toBeTruthy();
      expect(getByLabelText('Reset Confident match threshold to default')).toBeTruthy();

      // Move Apple Books / iTunes up twice rapidly (index 2 -> 1 -> 0)
      fireEvent.click(getByLabelText('Move Apple Books / iTunes up'));
      fireEvent.click(getByLabelText('Move Apple Books / iTunes up'));

      await waitFor(() => {
        expect(putPayloads.length).toBe(1);
      });

      const saved = putPayloads[0] as typeof INITIAL_AUTO_MATCH;
      expect(saved.providers[0]?.id).toBe('itunes');
      expect(saved.providers[1]?.id).toBe('audible');
      expect(saved.providers[2]?.id).toBe('hardcover');
      await waitFor(() => {
        expect(getByText('Saved')).toBeTruthy();
      });
    });

    it('reorders and toggles ebook providers independently and auto-saves ebookProviders', async () => {
      const putPayloads: unknown[] = [];
      let serverState = structuredClone(INITIAL_AUTO_MATCH);

      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url.endsWith('/api/admin/auto-match-settings') && method === 'GET') {
          return new Response(JSON.stringify(serverState), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.endsWith('/api/admin/auto-match-settings') && method === 'PUT') {
          const body = JSON.parse(String(init?.body ?? '{}'));
          putPayloads.push(body);
          serverState = body;
          return new Response(JSON.stringify(serverState), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
      }) as unknown as typeof fetch;

      const { container, getByLabelText, getByText } = render(
        <MemoryRouter>
          <AutoMatchSettingsSection />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(getByText('5/7 providers enabled')).toBeTruthy();
      });

      expandPanel(container, 'Auto Match Providers & Rules');

      fireEvent.click(getByLabelText('Move ebook Google Books up'));
      fireEvent.click(getByLabelText('Toggle ebook Open Library'));

      await waitFor(() => {
        expect(putPayloads.length).toBe(1);
      });

      const saved = putPayloads[0] as typeof INITIAL_AUTO_MATCH;
      expect(saved.ebookProviders).toEqual([
        { id: 'google_books', enabled: true },
        { id: 'hardcover', enabled: true },
        { id: 'open_library', enabled: false },
      ]);
      // Audiobook providers unchanged
      expect(saved.providers).toEqual(INITIAL_AUTO_MATCH.providers);
    });

    it('auto-saves toggle switches, clamps and saves numeric input on blur, and resets each slider independently', async () => {
      const putPayloads: unknown[] = [];
      let serverState = structuredClone(INITIAL_AUTO_MATCH);

      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url.endsWith('/api/admin/auto-match-settings') && method === 'GET') {
          return new Response(JSON.stringify(serverState), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.endsWith('/api/admin/auto-match-settings') && method === 'PUT') {
          const body = JSON.parse(String(init?.body ?? '{}'));
          putPayloads.push(body);
          serverState = body;
          return new Response(JSON.stringify(serverState), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
      }) as unknown as typeof fetch;

      const { container, getByLabelText, getByText } = render(
        <MemoryRouter>
          <AutoMatchSettingsSection />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(getByText('5/7 providers enabled')).toBeTruthy();
      });

      expandPanel(container, 'Auto Match Providers & Rules');

      const resetMinBtn = getByLabelText(
        'Reset Quick Match acceptance floor to default'
      ) as HTMLButtonElement;
      const resetConfidentBtn = getByLabelText(
        'Reset Confident match threshold to default'
      ) as HTMLButtonElement;
      expect(resetMinBtn.disabled).toBe(true);
      expect(resetConfidentBtn.disabled).toBe(true);

      // Toggle Audnexus enrichment switch
      fireEvent.click(getByLabelText('Toggle Audnexus enrichment'));
      await waitFor(() => {
        expect(putPayloads.length).toBe(1);
      });
      expect((putPayloads[0] as typeof INITIAL_AUTO_MATCH).enrichAudibleWithAudnexus).toBe(false);

      // Enter out-of-range acceptance floor and blur -> clamps to confidentMatchThreshold (85) and saves immediately
      const minInput = getByLabelText('Quick Match acceptance floor') as HTMLInputElement;
      fireEvent.change(minInput, { target: { value: '99' } });
      fireEvent.blur(minInput);

      await waitFor(() => {
        expect(putPayloads.length).toBe(2);
      });
      expect(minInput.value).toBe('85');
      expect((putPayloads[1] as typeof INITIAL_AUTO_MATCH).minConfidence).toBe(85);
      expect(resetMinBtn.disabled).toBe(false);

      // Change confident threshold -> saves immediately on blur
      const confidentInput = getByLabelText('Confident match threshold') as HTMLInputElement;
      fireEvent.change(confidentInput, { target: { value: '75' } });
      fireEvent.blur(confidentInput);

      await waitFor(() => {
        expect(putPayloads.length).toBe(3);
      });
      expect((putPayloads[2] as typeof INITIAL_AUTO_MATCH).confidentMatchThreshold).toBe(75);
      expect(resetConfidentBtn.disabled).toBe(false);

      // Reset acceptance floor only — preserves enrichAudibleWithAudnexus and confidentMatchThreshold
      fireEvent.click(resetMinBtn);
      await waitFor(() => {
        expect(putPayloads.length).toBe(4);
      });
      expect((putPayloads[3] as typeof INITIAL_AUTO_MATCH).minConfidence).toBe(60);
      expect((putPayloads[3] as typeof INITIAL_AUTO_MATCH).confidentMatchThreshold).toBe(75);
      expect((putPayloads[3] as typeof INITIAL_AUTO_MATCH).enrichAudibleWithAudnexus).toBe(false);
      expect(minInput.value).toBe('60');
      expect(resetMinBtn.disabled).toBe(true);

      // Reset confident threshold only — preserves enrichAudibleWithAudnexus
      fireEvent.click(resetConfidentBtn);
      await waitFor(() => {
        expect(putPayloads.length).toBe(5);
      });
      expect((putPayloads[4] as typeof INITIAL_AUTO_MATCH).confidentMatchThreshold).toBe(85);
      expect((putPayloads[4] as typeof INITIAL_AUTO_MATCH).enrichAudibleWithAudnexus).toBe(false);
      expect(confidentInput.value).toBe('85');
      expect(resetConfidentBtn.disabled).toBe(true);
    });

    it('surfaces an error message when auto-save fails', async () => {
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url.endsWith('/api/admin/auto-match-settings') && method === 'GET') {
          return new Response(JSON.stringify(INITIAL_AUTO_MATCH), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.endsWith('/api/admin/auto-match-settings') && method === 'PUT') {
          return new Response(JSON.stringify({ error: 'Database unavailable' }), {
            status: 500,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
      }) as unknown as typeof fetch;

      const { container, getByLabelText, getByText } = render(
        <MemoryRouter>
          <AutoMatchSettingsSection />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(getByText('5/7 providers enabled')).toBeTruthy();
      });

      expandPanel(container, 'Auto Match Providers & Rules');
      fireEvent.click(getByLabelText('Toggle Audnexus enrichment'));

      await waitFor(() => {
        expect(getByText('Database unavailable')).toBeTruthy();
      });
    });
  });

  describe('GoogleBooksSettingsSection', () => {
    it('omits the Save button, auto-saves API key on blur, and supports Clear', async () => {
      const putPayloads: unknown[] = [];
      let serverState: { hasApiKey: boolean; configured: boolean; source: 'none' | 'db' | 'env' } =
        { hasApiKey: false, configured: false, source: 'none' };

      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url.endsWith('/api/admin/google-books-settings') && method === 'GET') {
          return new Response(JSON.stringify(serverState), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.endsWith('/api/admin/google-books-settings') && method === 'PUT') {
          const body = JSON.parse(String(init?.body ?? '{}'));
          putPayloads.push(body);
          if (body.clear) {
            serverState = { hasApiKey: false, configured: false, source: 'none' };
          } else {
            serverState = { hasApiKey: true, configured: true, source: 'db' };
          }
          return new Response(JSON.stringify(serverState), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
      }) as unknown as typeof fetch;

      const { getByLabelText, getByText, queryByRole } = render(
        <GoogleBooksSettingsSection autoOpen />
      );

      await waitFor(() => {
        expect(getByText('Anonymous (no key)')).toBeTruthy();
      });

      // Manual Save button is removed
      expect(queryByRole('button', { name: 'Save' })).toBeNull();

      const input = getByLabelText('API Key') as HTMLInputElement;
      fireEvent.focus(input);
      fireEvent.change(input, { target: { value: 'AIzaTestKey123' } });
      fireEvent.blur(input);

      await waitFor(() => {
        expect(putPayloads.length).toBe(1);
      });
      expect(putPayloads[0]).toEqual({ apiKey: 'AIzaTestKey123' });

      await waitFor(() => {
        expect(input.value).toBe('');
        expect(getByText('Google Books API key saved.')).toBeTruthy();
        expect(getByText('Configured')).toBeTruthy();
      });

      // Clear button still works
      fireEvent.click(getByText('Clear'));
      await waitFor(() => {
        expect(putPayloads.length).toBe(2);
      });
      expect(putPayloads[1]).toEqual({ clear: true });
      await waitFor(() => {
        expect(getByText('Google Books API key cleared.')).toBeTruthy();
      });
    });

    it('auto-saves via debounce while focused without clearing mid-focus, and does not re-save on blur', async () => {
      const putPayloads: unknown[] = [];

      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url.endsWith('/api/admin/google-books-settings') && method === 'GET') {
          return new Response(
            JSON.stringify({ hasApiKey: false, configured: false, source: 'none' }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.endsWith('/api/admin/google-books-settings') && method === 'PUT') {
          const body = JSON.parse(String(init?.body ?? '{}'));
          putPayloads.push(body);
          return new Response(JSON.stringify({ hasApiKey: true, configured: true, source: 'db' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
      }) as unknown as typeof fetch;

      const { getByLabelText, getByText } = render(<GoogleBooksSettingsSection autoOpen />);

      await waitFor(() => {
        expect(getByText('Anonymous (no key)')).toBeTruthy();
      });

      const input = getByLabelText('API Key') as HTMLInputElement;
      fireEvent.focus(input);
      fireEvent.change(input, { target: { value: 'AIzaDebouncedKey' } });

      // Wait for the 800ms debounce to fire
      await waitFor(
        () => {
          expect(putPayloads.length).toBe(1);
        },
        { timeout: 2000 }
      );
      expect(putPayloads[0]).toEqual({ apiKey: 'AIzaDebouncedKey' });
      // Still focused, so input value is not yanked away
      expect(input.value).toBe('AIzaDebouncedKey');

      // Blurring clears the input without triggering a duplicate PUT
      fireEvent.blur(input);
      expect(input.value).toBe('');
      await new Promise((r) => setTimeout(r, 50));
      expect(putPayloads.length).toBe(1);
    });
  });
});
