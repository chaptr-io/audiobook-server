import type { User } from '../types/api';

export function canUserDownload(user: User | null | undefined): boolean {
  if (!user) return true;
  if (user.role === 'admin') return true;
  return user.permissions?.canDownload ?? true;
}

export function isUserRestricted(user: User): boolean {
  if (user.role === 'admin') return false;
  if (user.isActive === false) return true;
  const p = user.permissions;
  if (!p) return false;
  return !p.canAccessAllLibraries || !p.canDownload || !p.canAccessExplicit;
}
