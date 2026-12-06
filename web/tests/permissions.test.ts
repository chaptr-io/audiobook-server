import { describe, expect, it } from 'bun:test';
import { getNavPages } from '../src/lib/library-routes';
import { canUserDownload, isUserRestricted } from '../src/lib/permissions';
import type { User } from '../src/types/api';

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: 'user-1',
    username: 'listener',
    role: 'user',
    isActive: true,
    permissions: {
      canAccessAllLibraries: true,
      canDownload: true,
      canAccessExplicit: true,
      allowedLibraryIds: [],
    },
    createdAt: '2026-11-27T00:00:00.000Z',
    ...overrides,
  };
}

describe('Web permissions helpers & nav gating', () => {
  it('allows downloads for admins even if stored canDownload is false', () => {
    const admin = makeUser({
      role: 'admin',
      permissions: {
        canAccessAllLibraries: false,
        canDownload: false,
        canAccessExplicit: false,
        allowedLibraryIds: [],
      },
    });
    expect(canUserDownload(admin)).toBe(true);
    expect(isUserRestricted(admin)).toBe(false);
  });

  it('respects canDownload and restriction flags for standard users', () => {
    const unrestricted = makeUser();
    expect(canUserDownload(unrestricted)).toBe(true);
    expect(isUserRestricted(unrestricted)).toBe(false);

    const noDownload = makeUser({
      permissions: {
        canAccessAllLibraries: true,
        canDownload: false,
        canAccessExplicit: true,
        allowedLibraryIds: [],
      },
    });
    expect(canUserDownload(noDownload)).toBe(false);
    expect(isUserRestricted(noDownload)).toBe(true);

    const suspended = makeUser({ isActive: false });
    expect(isUserRestricted(suspended)).toBe(true);
  });

  it('omits Downloads nav item when showDownloads is false', () => {
    const pagesWithDownloads = getNavPages('lib-1', false, false, true);
    expect(pagesWithDownloads.some((p) => p.key === 'downloads')).toBe(true);

    const pagesWithoutDownloads = getNavPages('lib-1', false, false, false);
    expect(pagesWithoutDownloads.some((p) => p.key === 'downloads')).toBe(false);
  });
});
