import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { Select } from '../src/components/ui/Select';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

const WEB_SRC_DIR = join(import.meta.dir, '..', 'src');

function collectTsxFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectTsxFiles(fullPath));
    } else if (entry.isFile() && entry.name.endsWith('.tsx') && !entry.name.includes('.test.')) {
      results.push(fullPath);
    }
  }
  return results.sort();
}

describe('Select', () => {
  let dom: DomTestEnvironment;

  beforeEach(() => {
    dom = setupDomEnvironment();
  });

  afterEach(async () => {
    await act(async () => {
      cleanup();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    dom.cleanup();
  });

  it('renders selected option label, placeholder fallback, and disabled state', () => {
    const onChange = mock(() => {});
    const { getByRole, rerender } = render(
      <Select
        id="test-select"
        ariaLabel="Choose hour"
        value="07"
        onChange={onChange}
        options={[
          { value: '07', label: '07:00' },
          { value: '08', label: '08:00' },
        ]}
      />
    );

    const trigger = getByRole('combobox', { name: 'Choose hour: 07:00' });
    expect(trigger.textContent).toContain('07:00');
    expect(trigger.getAttribute('aria-haspopup')).toBe('listbox');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');

    rerender(
      <Select
        id="test-select"
        ariaLabel="Choose hour"
        value=""
        placeholder="Assign library…"
        disabled
        onChange={onChange}
        options={[{ value: 'lib-1', label: 'Fiction' }]}
      />
    );

    expect(trigger.textContent).toContain('Assign library…');
    expect((trigger as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });

  it('opens listbox on click, selects an option, and closes', () => {
    const onChange = mock(() => {});
    const { getByRole, queryByRole } = render(
      <Select
        ariaLabel="Region"
        value="us"
        onChange={onChange}
        options={[
          { value: 'us', label: 'United States' },
          { value: 'uk', label: 'United Kingdom' },
          { value: 'ca', label: 'Canada' },
        ]}
      />
    );

    const trigger = getByRole('combobox', { name: 'Region: United States' });
    fireEvent.click(trigger);

    const listbox = getByRole('listbox', { name: 'Region' });
    expect(listbox).toBeTruthy();

    const ukOption = getByRole('option', { name: 'United Kingdom' });
    expect(ukOption.getAttribute('aria-selected')).toBe('false');
    expect(getByRole('option', { name: 'United States' }).getAttribute('aria-selected')).toBe(
      'true'
    );

    fireEvent.click(ukOption);
    expect(onChange).toHaveBeenCalledWith('uk');
    expect(queryByRole('listbox')).toBeNull();
  });

  it('supports keyboard navigation, blocks disabled options, and supports typeahead', async () => {
    const onChange = mock(() => {});
    const { getByRole, queryByRole } = render(
      <Select
        ariaLabel="Format"
        value="a"
        onChange={onChange}
        options={[
          { value: 'a', label: 'Alpha' },
          { value: 'b', label: 'Beta', disabled: true },
          { value: 'c', label: 'Charlie' },
          { value: 'd', label: 'Delta' },
        ]}
      />
    );

    const trigger = getByRole('combobox', { name: 'Format: Alpha' });
    trigger.focus();

    // Open with ArrowDown (starts focused on selected 'Alpha')
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 25));
    });
    const listbox = getByRole('listbox');
    expect(listbox).toBeTruthy();

    // ArrowDown lands on disabled 'Beta'; Enter does not select it
    fireEvent.keyDown(document.activeElement ?? listbox, { key: 'ArrowDown' });
    fireEvent.keyDown(document.activeElement ?? listbox, { key: 'Enter' });
    expect(onChange).not.toHaveBeenCalled();

    // Next ArrowDown lands on 'Charlie'; Enter commits 'c'
    fireEvent.keyDown(document.activeElement ?? listbox, { key: 'ArrowDown' });
    fireEvent.keyDown(document.activeElement ?? listbox, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith('c');
    expect(queryByRole('listbox')).toBeNull();

    // Reopen and use typeahead to jump to 'Delta'
    trigger.focus();
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 25));
    });
    const reopenedListbox = getByRole('listbox');
    fireEvent.keyDown(document.activeElement ?? reopenedListbox, { key: 'd' });
    fireEvent.keyDown(document.activeElement ?? reopenedListbox, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith('d');
  });

  it('closes on Escape and stops propagation so parent modals/menus stay open', () => {
    const onChange = mock(() => {});
    const parentEscape = mock(() => {});
    document.addEventListener('keydown', parentEscape);

    try {
      const { getByRole, queryByRole } = render(
        <Select
          ariaLabel="Status"
          value="all"
          onChange={onChange}
          options={[
            { value: 'all', label: 'All' },
            { value: 'done', label: 'Completed' },
          ]}
        />
      );

      const trigger = getByRole('combobox', { name: 'Status: All' });
      fireEvent.click(trigger);
      expect(getByRole('listbox')).toBeTruthy();

      const escEvent = new window.KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
      });
      act(() => {
        document.dispatchEvent(escEvent);
      });

      expect(escEvent.defaultPrevented).toBe(true);
      expect(queryByRole('listbox')).toBeNull();
      expect(parentEscape).not.toHaveBeenCalled();
    } finally {
      document.removeEventListener('keydown', parentEscape);
    }
  });

  it('renders grouped options and allows selecting across groups', () => {
    const onChange = mock(() => {});
    const { getByRole, getByText } = render(
      <Select
        ariaLabel="Theme"
        value="clean-light"
        onChange={onChange}
        options={[
          {
            label: 'Light themes',
            options: [{ value: 'clean-light', label: 'Clean Light' }],
          },
          {
            label: 'Dark themes',
            options: [{ value: 'warm-stone', label: 'Warm Stone' }],
          },
        ]}
      />
    );

    fireEvent.click(getByRole('combobox', { name: 'Theme: Clean Light' }));
    expect(getByText('Light themes')).toBeTruthy();
    expect(getByText('Dark themes')).toBeTruthy();

    fireEvent.click(getByRole('option', { name: 'Warm Stone' }));
    expect(onChange).toHaveBeenCalledWith('warm-stone');
  });

  it('scrolls only the listbox container without calling scrollIntoView on the page', () => {
    const scrollIntoViewSpy = mock(() => {});
    const origScrollIntoView = window.HTMLElement.prototype.scrollIntoView;
    window.HTMLElement.prototype.scrollIntoView = scrollIntoViewSpy;

    try {
      const { getByRole } = render(
        <Select
          ariaLabel="Hour"
          value="19"
          onChange={() => {}}
          options={Array.from({ length: 24 }, (_, h) => ({
            value: String(h),
            label: `${String(h).padStart(2, '0')}:00`,
          }))}
        />
      );

      fireEvent.click(getByRole('combobox', { name: 'Hour: 19:00' }));
      expect(getByRole('listbox')).toBeTruthy();
      expect(scrollIntoViewSpy).not.toHaveBeenCalled();
    } finally {
      window.HTMLElement.prototype.scrollIntoView = origScrollIntoView;
    }
  });

  it('wraps long option labels in the open dropdown instead of truncating them', () => {
    const longLabel = 'whisper-large-v3-turbo (Best accuracy + speed on GPU, ~1.6 GB)';
    const { getByRole } = render(
      <Select
        ariaLabel="Local Whisper Model"
        value="whisper-large-v3-turbo"
        onChange={() => {}}
        options={[{ value: 'whisper-large-v3-turbo', label: longLabel }]}
      />
    );

    fireEvent.click(getByRole('combobox', { name: `Local Whisper Model: ${longLabel}` }));
    const option = getByRole('option', { name: longLabel });
    const labelEl = option.firstElementChild;
    expect(labelEl?.className).toContain('whitespace-normal');
    expect(labelEl?.className).toContain('break-words');
    expect(labelEl?.className).not.toContain('truncate');
  });

  it('enforces that no raw native <select> tags remain in web/src', () => {
    const files = collectTsxFiles(WEB_SRC_DIR);
    const matches: string[] = [];

    for (const filePath of files) {
      const source = readFileSync(filePath, 'utf8');
      for (const match of source.matchAll(/<select\b/g)) {
        const line = source.slice(0, match.index ?? 0).split('\n').length;
        matches.push(`${relative(join(import.meta.dir, '..'), filePath)}:${line}`);
      }
    }

    expect(matches).toEqual([]);
  });
});
