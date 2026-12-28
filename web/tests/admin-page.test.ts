import { describe, expect, it } from 'bun:test';
import { parseAdminTab } from '../src/pages/AdminPage';

describe('parseAdminTab', () => {
  it('returns valid admin tabs as-is', () => {
    expect(parseAdminTab('libraries')).toBe('libraries');
    expect(parseAdminTab('integrations')).toBe('integrations');
    expect(parseAdminTab('schedules')).toBe('schedules');
    expect(parseAdminTab('backups')).toBe('backups');
    expect(parseAdminTab('data-sync')).toBe('data-sync');
    expect(parseAdminTab('users')).toBe('users');
    expect(parseAdminTab('recycle-bin')).toBe('recycle-bin');
    expect(parseAdminTab('system')).toBe('system');
  });

  it('maps legacy tab aliases to their current targets', () => {
    expect(parseAdminTab('helpers')).toBe('libraries');
    expect(parseAdminTab('logs')).toBe('system');
  });

  it('defaults unknown, removed, or missing values to libraries', () => {
    expect(parseAdminTab('scans')).toBe('libraries');
    expect(parseAdminTab(null)).toBe('libraries');
    expect(parseAdminTab('')).toBe('libraries');
    expect(parseAdminTab('unknown')).toBe('libraries');
  });
});
