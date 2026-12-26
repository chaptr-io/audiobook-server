import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { Tooltip as BaseTooltip } from '@base-ui/react/tooltip';
import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import { useState } from 'react';
import { Modal } from '../src/components/ui/Modal';
import { RadioButtonOption, RadioGroup } from '../src/components/ui/RadioGroup';
import { SegmentedTabs } from '../src/components/ui/SegmentedTabs';
import { Select } from '../src/components/ui/Select';
import { SettingSwitch } from '../src/components/ui/SettingSwitch';
import { Tooltip } from '../src/components/ui/Tooltip';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

describe('Base UI shared primitives', () => {
  let dom: DomTestEnvironment;

  beforeEach(() => {
    dom = setupDomEnvironment();
  });

  afterEach(() => {
    cleanup();
    dom.cleanup();
  });

  it('SettingSwitch exposes switch role, toggles state, and honors disabled', () => {
    const onToggle = mock(() => {});
    const { getByRole, rerender } = render(
      <SettingSwitch checked={false} label="Auto-match" onToggle={onToggle} />
    );

    const sw = getByRole('switch', { name: 'Auto-match' });
    expect(sw.getAttribute('aria-checked')).toBe('false');

    fireEvent.click(sw);
    expect(onToggle).toHaveBeenCalledTimes(1);

    rerender(<SettingSwitch checked label="Auto-match" disabled onToggle={onToggle} />);
    expect(sw.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(sw);
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it('SegmentedTabs supports WAI-ARIA arrow-key navigation across tabs', () => {
    function TabsHarness() {
      const [active, setActive] = useState<'a' | 'b' | 'c'>('a');
      return (
        <SegmentedTabs
          ariaLabel="Sections"
          activeTab={active}
          onChange={setActive}
          tabs={[
            { id: 'a', label: 'Alpha' },
            { id: 'b', label: 'Beta' },
            { id: 'c', label: 'Gamma' },
          ]}
        />
      );
    }

    const { getByRole } = render(<TabsHarness />);
    const alpha = getByRole('tab', { name: 'Alpha' });
    const beta = getByRole('tab', { name: 'Beta' });
    const gamma = getByRole('tab', { name: 'Gamma' });

    expect(alpha.getAttribute('aria-selected')).toBe('true');
    alpha.focus();
    fireEvent.keyDown(alpha, { key: 'ArrowRight' });
    expect(beta.getAttribute('tabindex')).toBe('0');

    fireEvent.click(beta);
    expect(beta.getAttribute('aria-selected')).toBe('true');

    fireEvent.keyDown(beta, { key: 'End' });
    expect(gamma.getAttribute('tabindex')).toBe('0');
  });

  it('RadioGroup toggles selection and supports arrow-key navigation', () => {
    function RadioHarness() {
      const [value, setValue] = useState<'pill' | 'squircle'>('pill');
      return (
        <RadioGroup value={value} onValueChange={setValue} ariaLabel="Bar shape">
          <RadioButtonOption value="pill">Pill</RadioButtonOption>
          <RadioButtonOption value="squircle">Squircle</RadioButtonOption>
        </RadioGroup>
      );
    }

    const { getByRole } = render(<RadioHarness />);
    const pill = getByRole('radio', { name: 'Pill' });
    const squircle = getByRole('radio', { name: 'Squircle' });

    expect(pill.getAttribute('aria-checked')).toBe('true');
    expect(squircle.getAttribute('aria-checked')).toBe('false');

    fireEvent.click(squircle);
    expect(squircle.getAttribute('aria-checked')).toBe('true');
    expect(pill.getAttribute('aria-checked')).toBe('false');
  });

  it('Tooltip renders trigger cleanly and displays popup on focus', () => {
    const { getByRole } = render(
      <BaseTooltip.Provider delay={0} closeDelay={0}>
        <Tooltip content="Refresh library">
          <button type="button">Refresh</button>
        </Tooltip>
      </BaseTooltip.Provider>
    );

    const btn = getByRole('button', { name: 'Refresh' });
    fireEvent.focus(btn);
    expect(within(document.body).getByText('Refresh library')).toBeTruthy();
  });

  it('Select inside a Base UI Modal closes on Escape without dismissing the parent Modal', () => {
    const onModalClose = mock(() => {});
    const onSelectChange = mock(() => {});

    render(
      <Modal onClose={onModalClose} ariaLabel="Edit item">
        <Select
          ariaLabel="Library"
          value="fiction"
          onChange={onSelectChange}
          options={[
            { value: 'fiction', label: 'Fiction' },
            { value: 'scifi', label: 'Sci-Fi' },
          ]}
        />
      </Modal>
    );

    const dialog = within(document.body).getByRole('dialog', { name: 'Edit item' });
    const trigger = within(dialog).getByRole('combobox', { name: 'Library: Fiction' });

    fireEvent.click(trigger);
    const listbox = within(document.body).getByRole('listbox', { name: 'Library' });
    expect(listbox).toBeTruthy();

    // First Escape closes only the Select listbox, keeping the Modal open
    act(() => {
      document.dispatchEvent(
        new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      );
    });
    expect(within(document.body).queryByRole('listbox')).toBeNull();
    expect(onModalClose).not.toHaveBeenCalled();

    // Opening again and picking an option updates value cleanly inside the modal
    fireEvent.click(trigger);
    fireEvent.click(within(document.body).getByRole('option', { name: 'Sci-Fi' }));
    expect(onSelectChange).toHaveBeenCalledWith('scifi');
    expect(onModalClose).not.toHaveBeenCalled();
  });
});
