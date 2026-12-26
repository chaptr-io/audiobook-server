import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { act, cleanup, waitFor } from '@testing-library/react';
import { useAppVersionAndInbox } from '../src/hooks/useAppVersionAndInbox';
import { scansApi } from '../src/lib/api/scans';
import type { User } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';
import { renderWithQueryClient } from './helpers/query-test-utils';

const ADMIN_USER: User = {
  id: 'admin-1',
  username: 'admin',
  role: 'admin',
  isActive: true,
  hasPassword: true,
  permissions: {
    canAccessAllLibraries: true,
    allowedLibraryIds: [],
    canDownload: true,
    canAccessExplicit: true,
  },
  createdAt: '2026-01-01T00:00:00.000Z',
};

function HookProbe({
  user,
  isAdmin,
  startupReady,
  onState,
}: {
  user: User | null;
  isAdmin: boolean;
  startupReady: boolean;
  onState: (state: ReturnType<typeof useAppVersionAndInbox>) => void;
}) {
  const state = useAppVersionAndInbox({ user, isAdmin, startupReady });
  onState(state);
  return null;
}

describe('useAppVersionAndInbox (TanStack Query)', () => {
  let dom: DomTestEnvironment;
  const originalFetch = globalThis.fetch;
  const spies: Array<{ mockRestore: () => void }> = [];

  beforeEach(() => {
    dom = setupDomEnvironment();
    (
      window as unknown as { requestIdleCallback?: (cb: () => void) => number }
    ).requestIdleCallback = (cb: () => void) => {
      return Number(globalThis.setTimeout(cb, 0));
    };
    (window as unknown as { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback = (
      id: number
    ) => {
      globalThis.clearTimeout(id);
    };
  });

  afterEach(() => {
    for (const spy of spies.splice(0)) {
      spy.mockRestore();
    }
    globalThis.fetch = originalFetch;
    cleanup();
    dom.cleanup();
  });

  it('fetches web version, android APK, and inbox count after startupReady and applies SSE push updates', async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/changelog')) {
        return new Response(JSON.stringify({ latestWebVersion: '9.9.9', items: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/inbox/count')) {
        return new Response(JSON.stringify({ count: 3 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(null, { status: 404 });
    }) as unknown as typeof fetch;

    const apkSpy = spyOn(scansApi, 'androidApkInfo').mockResolvedValue({
      available: true,
      filename: 'audiobook-server-v2.0.0.apk',
      version: '2.0.0',
      sizeBytes: 1024,
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
    spies.push(apkSpy);

    let latest: ReturnType<typeof useAppVersionAndInbox> | null = null;
    renderWithQueryClient(
      <HookProbe
        user={ADMIN_USER}
        isAdmin={true}
        startupReady={true}
        onState={(s) => {
          latest = s;
        }}
      />
    );

    await waitFor(() => {
      expect(latest?.latestWebVersion).toBe('9.9.9');
      expect(latest?.androidApk?.version).toBe('2.0.0');
      expect(latest?.inboxCount).toBe(3);
    });

    // Apply SSE push updates directly to QueryClient cache without refetching
    act(() => {
      latest?.applyAndroidApkUpdate({
        available: true,
        filename: 'audiobook-server-v2.1.0.apk',
        version: '2.1.0',
        sizeBytes: 2048,
        updatedAt: '2026-01-02T00:00:00.000Z',
      });
      latest?.handleInboxCountChanged(7);
    });

    await waitFor(() => {
      expect(latest?.androidApk?.version).toBe('2.1.0');
      expect(latest?.inboxCount).toBe(7);
    });
  });
});
