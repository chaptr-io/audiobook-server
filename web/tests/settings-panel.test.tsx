import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { cleanup, fireEvent, render } from '@testing-library/react';
import {
  getSavedSettingsPanelOpen,
  SETTINGS_PANEL_STATE_STORAGE_KEY,
  SettingsPanel,
} from '../src/components/settings/SettingsPanel';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

describe('SettingsPanel persistence', () => {
  let dom: DomTestEnvironment;

  beforeEach(() => {
    dom = setupDomEnvironment();
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    window.localStorage.clear();
    dom.cleanup();
  });

  it('remembers expanded state across remounts', () => {
    const first = render(
      <SettingsPanel title="Surface & Style">
        <div>Panel body</div>
      </SettingsPanel>
    );

    const button = first.getByRole('button', { name: /Surface & Style/i });
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(first.queryByText('Panel body')).toBeNull();

    fireEvent.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(first.getByText('Panel body')).toBeTruthy();
    expect(getSavedSettingsPanelOpen('Surface & Style')).toBe(true);

    first.unmount();

    const second = render(
      <SettingsPanel title="Surface & Style">
        <div>Panel body</div>
      </SettingsPanel>
    );

    expect(
      second.getByRole('button', { name: /Surface & Style/i }).getAttribute('aria-expanded')
    ).toBe('true');
    expect(second.getByText('Panel body')).toBeTruthy();
  });

  it('remembers collapsed state for a defaultOpen panel across remounts', () => {
    const first = render(
      <SettingsPanel title="Scheduled Tasks" defaultOpen>
        <div>Tasks content</div>
      </SettingsPanel>
    );

    const button = first.getByRole('button', { name: /Scheduled Tasks/i });
    expect(button.getAttribute('aria-expanded')).toBe('true');

    fireEvent.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(getSavedSettingsPanelOpen('Scheduled Tasks')).toBe(false);

    first.unmount();

    const second = render(
      <SettingsPanel title="Scheduled Tasks" defaultOpen>
        <div>Tasks content</div>
      </SettingsPanel>
    );

    expect(
      second.getByRole('button', { name: /Scheduled Tasks/i }).getAttribute('aria-expanded')
    ).toBe('false');
    expect(second.queryByText('Tasks content')).toBeNull();
  });

  it('persists multiple sibling panels independently without clobbering each other', () => {
    const view = render(
      <>
        <SettingsPanel title="Libraries">
          <div>Libraries body</div>
        </SettingsPanel>
        <SettingsPanel title="Users">
          <div>Users body</div>
        </SettingsPanel>
      </>
    );

    fireEvent.click(view.getByRole('button', { name: /Libraries/i }));
    fireEvent.click(view.getByRole('button', { name: /Users/i }));

    expect(getSavedSettingsPanelOpen('Libraries')).toBe(true);
    expect(getSavedSettingsPanelOpen('Users')).toBe(true);

    fireEvent.click(view.getByRole('button', { name: /Libraries/i }));
    expect(getSavedSettingsPanelOpen('Libraries')).toBe(false);
    expect(getSavedSettingsPanelOpen('Users')).toBe(true);
  });

  it('honors autoOpen even when the panel was previously collapsed without overwriting saved state', () => {
    window.localStorage.setItem(
      SETTINGS_PANEL_STATE_STORAGE_KEY,
      JSON.stringify({ 'Desktop Helper': false })
    );

    const view = render(
      <SettingsPanel title="Desktop Helper" autoOpen>
        <div>Helper body</div>
      </SettingsPanel>
    );

    expect(
      view.getByRole('button', { name: /Desktop Helper/i }).getAttribute('aria-expanded')
    ).toBe('true');
    expect(view.getByText('Helper body')).toBeTruthy();
    expect(getSavedSettingsPanelOpen('Desktop Helper')).toBe(false);
  });

  it('supports custom storageKey and persist={false}', () => {
    const view = render(
      <>
        <SettingsPanel title="Color Theme" storageKey="themes.color">
          <div>Color body</div>
        </SettingsPanel>
        <SettingsPanel title="Ephemeral Panel" persist={false}>
          <div>Ephemeral body</div>
        </SettingsPanel>
      </>
    );

    fireEvent.click(view.getByRole('button', { name: /Color Theme/i }));
    fireEvent.click(view.getByRole('button', { name: /Ephemeral Panel/i }));

    expect(getSavedSettingsPanelOpen('themes.color')).toBe(true);
    expect(getSavedSettingsPanelOpen('Color Theme')).toBeUndefined();
    expect(getSavedSettingsPanelOpen('Ephemeral Panel')).toBeUndefined();
  });

  it('falls back cleanly when localStorage contains malformed JSON', () => {
    window.localStorage.setItem(SETTINGS_PANEL_STATE_STORAGE_KEY, '{not-valid-json');

    const view = render(
      <SettingsPanel title="Diagnostics">
        <div>Diagnostics body</div>
      </SettingsPanel>
    );

    expect(view.getByRole('button', { name: /Diagnostics/i }).getAttribute('aria-expanded')).toBe(
      'false'
    );
  });

  it('re-opens a collapsed panel each time autoOpenKey increments', () => {
    const view = render(
      <SettingsPanel title="Google Books" autoOpenKey={0}>
        <div>Google Books body</div>
      </SettingsPanel>
    );

    const toggle = view.getByRole('button', { name: /Google Books/i });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');

    // First trigger opens
    view.rerender(
      <SettingsPanel title="Google Books" autoOpenKey={1}>
        <div>Google Books body</div>
      </SettingsPanel>
    );
    expect(toggle.getAttribute('aria-expanded')).toBe('true');

    // User collapses
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');

    // Second trigger re-opens
    view.rerender(
      <SettingsPanel title="Google Books" autoOpenKey={2}>
        <div>Google Books body</div>
      </SettingsPanel>
    );
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
  });
});
