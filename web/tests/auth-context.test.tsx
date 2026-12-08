import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { cleanup, render, waitFor } from '@testing-library/react';
import { AuthProvider, useAuth } from '../src/context/AuthContext';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

function AuthProbe() {
  const { user, loading, isOfflineAuth } = useAuth();
  return (
    <div>
      <span data-testid="loading">{String(loading)}</span>
      <span data-testid="user">{user ? user.username : 'none'}</span>
      <span data-testid="offline">{String(isOfflineAuth)}</span>
    </div>
  );
}

describe('AuthProvider (DOM behavioral tests)', () => {
  let dom: DomTestEnvironment;
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    dom = setupDomEnvironment();
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      })) as unknown as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
    cleanup();
    dom.cleanup();
  });

  it('resolves unauthenticated state cleanly when /api/auth/me returns 401', async () => {
    const { getByTestId } = render(
      <AuthProvider>
        <AuthProbe />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(getByTestId('loading').textContent).toBe('false');
    });
    expect(getByTestId('user').textContent).toBe('none');
    expect(getByTestId('offline').textContent).toBe('false');
  });
});
