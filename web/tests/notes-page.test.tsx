import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { NotesPage } from '../src/pages/NotesPage';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

function setOnlineStatus(online: boolean): void {
  Object.defineProperty(window.navigator, 'onLine', {
    configurable: true,
    value: online,
  });
}

describe('NotesPage (DOM behavioral tests)', () => {
  let dom: DomTestEnvironment;
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    dom = setupDomEnvironment();
    setOnlineStatus(true);
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({ content: 'Initial note', updatedAt: '2026-12-08T00:00:00.000Z' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as unknown as typeof fetch;
  });

  afterEach(async () => {
    await act(async () => {
      cleanup();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    globalThis.fetch = origFetch;
    setOnlineStatus(true);
    dom.cleanup();
  });

  it('loads server note into the editor and caches it in localStorage', async () => {
    const { getByRole, getByText } = render(
      <MemoryRouter>
        <NotesPage userId="user-1" />
      </MemoryRouter>
    );

    const textarea = getByRole('textbox') as HTMLTextAreaElement;
    await waitFor(() => {
      expect(textarea.value).toBe('Initial note');
    });

    expect(getByText(/2 words/i)).toBeTruthy();
    const cachedRaw = localStorage.getItem('audiobook_user_note_v1:user-1');
    expect(cachedRaw).toContain('Initial note');
    expect(cachedRaw).toContain('"pendingSync":false');
  });

  it('retries GET instead of PUT when clicking Retry after an initial load error', async () => {
    const methods: string[] = [];
    let getAttempt = 0;

    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const method = (init?.method ?? 'GET').toUpperCase();
      methods.push(method);
      if (method === 'GET') {
        getAttempt += 1;
        if (getAttempt === 1) {
          return new Response(JSON.stringify({ error: 'Server error' }), {
            status: 500,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(
          JSON.stringify({
            content: 'Recovered server note',
            updatedAt: '2026-12-08T01:00:00.000Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ content: '', updatedAt: null }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as unknown as typeof fetch;

    const { getByRole, getByText } = render(
      <MemoryRouter>
        <NotesPage userId="user-1" />
      </MemoryRouter>
    );

    const retryButton = await waitFor(() => getByRole('button', { name: /Sync failed · Retry/i }));
    fireEvent.click(retryButton);

    const textarea = getByRole('textbox') as HTMLTextAreaElement;
    await waitFor(() => {
      expect(textarea.value).toBe('Recovered server note');
    });
    expect(getByText('Saved')).toBeTruthy();
    expect(methods).toEqual(['GET', 'GET']);
  });

  it('fetches server note and transitions out of Offline on reconnect when no local edits are pending', async () => {
    setOnlineStatus(false);
    let getCalls = 0;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'GET') {
        getCalls += 1;
        return new Response(
          JSON.stringify({ content: 'Fresh server note', updatedAt: '2026-12-08T02:00:00.000Z' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new Error(`Unexpected ${method}`);
    }) as unknown as typeof fetch;

    const { getByRole, getByText } = render(
      <MemoryRouter>
        <NotesPage userId="user-1" />
      </MemoryRouter>
    );

    expect(getByText(/Saved locally · Offline/i)).toBeTruthy();
    expect(getCalls).toBe(0);

    setOnlineStatus(true);
    window.dispatchEvent(new window.Event('online'));

    const textarea = getByRole('textbox') as HTMLTextAreaElement;
    await waitFor(() => {
      expect(textarea.value).toBe('Fresh server note');
    });
    expect(getByText('Saved')).toBeTruthy();
    expect(getCalls).toBe(1);
  });

  it('does not clobber a newer remount edit when an older unmount flush resolves', async () => {
    let resolveFirstPut: ((res: Response) => void) | null = null;
    const putBodies: string[] = [];

    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'GET') {
        return new Response(
          JSON.stringify({ content: 'Initial note', updatedAt: '2026-12-08T00:00:00.000Z' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      const bodyText = typeof init?.body === 'string' ? init.body : '';
      putBodies.push(bodyText);
      if (putBodies.length === 1) {
        return await new Promise<Response>((resolve) => {
          resolveFirstPut = resolve;
        });
      }
      return new Response(
        JSON.stringify({ content: 'Newer edit', updatedAt: '2026-12-08T03:00:00.000Z' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as unknown as typeof fetch;

    const firstRender = render(
      <MemoryRouter>
        <NotesPage userId="user-1" />
      </MemoryRouter>
    );

    const firstTextarea = firstRender.getByRole('textbox') as HTMLTextAreaElement;
    await waitFor(() => {
      expect(firstTextarea.value).toBe('Initial note');
    });

    // Type edit 1 and unmount immediately before debounce fires -> triggers unmount flush PUT
    fireEvent.change(firstTextarea, { target: { value: 'Older edit' } });
    firstRender.unmount();

    await waitFor(() => {
      expect(resolveFirstPut).not.toBeNull();
    });

    // Simulate remount and newer edit while the old unmount PUT is still in flight
    setOnlineStatus(false);
    const secondRender = render(
      <MemoryRouter>
        <NotesPage userId="user-1" />
      </MemoryRouter>
    );
    const secondTextarea = secondRender.getByRole('textbox') as HTMLTextAreaElement;
    fireEvent.change(secondTextarea, { target: { value: 'Newer edit' } });

    // Now resolve the older unmount PUT
    resolveFirstPut!(
      new Response(
        JSON.stringify({ content: 'Older edit', updatedAt: '2026-12-08T02:30:00.000Z' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );
    await new Promise((r) => setTimeout(r, 20));

    const cached = JSON.parse(localStorage.getItem('audiobook_user_note_v1:user-1') ?? '{}') as {
      content?: string;
      pendingSync?: boolean;
    };
    expect(cached.content).toBe('Newer edit');
    expect(cached.pendingSync).toBe(true);
  });

  it('does not flush User A pending save when userId switches to User B', async () => {
    const putCalls: string[] = [];

    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'PUT') {
        putCalls.push(typeof init?.body === 'string' ? init.body : '');
      }
      return new Response(
        JSON.stringify({ content: 'Server note', updatedAt: '2026-12-08T00:00:00.000Z' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as unknown as typeof fetch;

    const { getByRole, rerender } = render(
      <MemoryRouter>
        <NotesPage userId="user-a" />
      </MemoryRouter>
    );

    const textarea = getByRole('textbox') as HTMLTextAreaElement;
    await waitFor(() => {
      expect(textarea.value).toBe('Server note');
    });

    fireEvent.change(textarea, { target: { value: 'Unsaved edit for A' } });

    rerender(
      <MemoryRouter>
        <NotesPage userId="user-b" />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect((getByRole('textbox') as HTMLTextAreaElement).value).toBe('Server note');
    });

    expect(putCalls).toEqual([]);
    const cachedA = JSON.parse(localStorage.getItem('audiobook_user_note_v1:user-a') ?? '{}') as {
      content?: string;
      pendingSync?: boolean;
    };
    expect(cachedA.content).toBe('Unsaved edit for A');
    expect(cachedA.pendingSync).toBe(true);
  });

  it('updates mounted NotesPage when USER_NOTE_SYNCED_EVENT fires for matching user and content', async () => {
    localStorage.setItem(
      'audiobook_user_note_v1:user-a',
      JSON.stringify({
        content: 'Offline draft',
        updatedAt: null,
        pendingSync: true,
      })
    );
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });

    const { getByRole, findByText } = render(
      <MemoryRouter>
        <NotesPage userId="user-a" />
      </MemoryRouter>
    );

    expect((getByRole('textbox') as HTMLTextAreaElement).value).toBe('Offline draft');

    await act(async () => {
      window.dispatchEvent(
        new window.CustomEvent('audiobook:user-note-synced', {
          detail: {
            userId: 'user-a',
            content: 'Offline draft',
            updatedAt: '2026-04-01T12:00:00.000Z',
          },
        })
      );
    });

    expect(await findByText(/Saved/i)).toBeTruthy();
  });
});
