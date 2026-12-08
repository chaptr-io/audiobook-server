import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { cleanup, render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { NotesPage } from '../src/pages/NotesPage';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

describe('NotesPage (DOM behavioral tests)', () => {
  let dom: DomTestEnvironment;
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    dom = setupDomEnvironment();
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({ content: 'Initial note', updatedAt: '2026-12-08T00:00:00.000Z' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as unknown as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
    cleanup();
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
});
