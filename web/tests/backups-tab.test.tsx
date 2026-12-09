import { describe, expect, it } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { BackupsTab } from '../src/components/admin/BackupsTab';

describe('BackupsTab', () => {
  it('renders collapsed panels by default without lock toggles', () => {
    const html = renderToStaticMarkup(<BackupsTab />);

    expect(html).toContain('Create Backup');
    expect(html).toContain('Upload &amp; Restore');
    expect(html).toContain('Saved Backups');
    expect(html).not.toContain('aria-label="Unlock Create Backup"');
    expect(html).not.toContain('aria-label="Unlock Upload &amp; Restore"');
    expect(html).not.toContain('aria-label="Unlock Saved Backups"');
  });

  it('renders the "Include cover art" checkbox unchecked by default when Create Backup is open', () => {
    const html = renderToStaticMarkup(<BackupsTab defaultCreateOpen />);
    const inputMatch = html.match(/<input[^>]*id="backup-include-covers"[^>]*>/);

    expect(inputMatch).not.toBeNull();
    expect(inputMatch?.[0]).toContain('type="checkbox"');
    expect(inputMatch?.[0]).not.toContain('checked');
  });
});
