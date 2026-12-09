import { describe, expect, it } from 'bun:test';
import { parseAdminTab } from '../src/pages/AdminPage';

describe('parseAdminTab', () => {
  it('returns valid consolidated tabs directly', () => {
    expect(parseAdminTab('libraries')).toBe('libraries');
    expect(parseAdminTab('schedules')).toBe('schedules');
    expect(parseAdminTab('backups')).toBe('backups');
    expect(parseAdminTab('users')).toBe('users');
    expect(parseAdminTab('recycle-bin')).toBe('recycle-bin');
    expect(parseAdminTab('system')).toBe('system');
  });

  it('maps legacy tab query params to their consolidated tabs', () => {
    expect(parseAdminTab('helpers')).toBe('libraries');
    expect(parseAdminTab('logs')).toBe('system');
  });

  it('falls back to libraries for removed scans tab, null, or unknown values', () => {
    expect(parseAdminTab('scans')).toBe('libraries');
    expect(parseAdminTab(null)).toBe('libraries');
    expect(parseAdminTab('')).toBe('libraries');
    expect(parseAdminTab('nonexistent')).toBe('libraries');
  });
});
