import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { cleanup, fireEvent, render } from '@testing-library/react';
import {
  CustomSearchLinksSection,
  type SearchLinksPatch,
} from '../src/components/admin/CustomSearchLinksSection';
import { SETTINGS_PANEL_STATE_STORAGE_KEY } from '../src/components/settings/SettingsPanel';
import type { CustomSearchLink, SearchLinkLayoutItem } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

const sampleLinks: CustomSearchLink[] = [
  { id: 'abb', label: 'abb', urlTemplate: 'https://abb.example.org/?s={title}' },
  { id: 'ext', label: 'ext.to', urlTemplate: 'https://ext.example.org/?q={title}' },
];

describe('CustomSearchLinksSection', () => {
  let dom: DomTestEnvironment;

  beforeEach(() => {
    dom = setupDomEnvironment();
  });

  afterEach(() => {
    cleanup();
    localStorage.removeItem(SETTINGS_PANEL_STATE_STORAGE_KEY);
    dom.cleanup();
  });

  it('renders all 5 built-in presets and custom links in unified order', () => {
    const { getAllByRole, queryAllByRole } = render(
      <CustomSearchLinksSection links={sampleLinks} layout={null} onChange={() => {}} />
    );

    const switches = getAllByRole('switch');
    expect(switches).toHaveLength(7);
    expect(switches.map((el) => el.getAttribute('aria-label'))).toEqual([
      'Disable Audible',
      'Disable Goodreads',
      'Disable The StoryGraph',
      'Disable Hardcover',
      'Disable Amazon',
      'Disable abb',
      'Disable ext.to',
    ]);
    expect(queryAllByRole('link', { name: 'Test' })).toHaveLength(0);
  });

  it('toggles a preset off via searchLinksLayout', () => {
    const onChange = mock((_patch: SearchLinksPatch) => {});
    const { getByRole } = render(
      <CustomSearchLinksSection links={sampleLinks} layout={null} onChange={onChange} />
    );

    fireEvent.click(getByRole('switch', { name: 'Disable Goodreads' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    const patch = onChange.mock.calls[0]?.[0];
    expect(patch?.customSearchLinks).toBeUndefined();
    expect(patch?.searchLinksLayout).toEqual([
      { id: 'audible', enabled: true },
      { id: 'goodreads', enabled: false },
      { id: 'storygraph', enabled: true },
      { id: 'hardcover', enabled: true },
      { id: 'amazon', enabled: true },
      { id: 'custom:abb', enabled: true },
      { id: 'custom:ext', enabled: true },
    ]);
  });

  it('moves a custom link above a preset and syncs customSearchLinks order atomically', () => {
    const onChange = mock((_patch: SearchLinksPatch) => {});
    const { getByRole } = render(
      <CustomSearchLinksSection links={sampleLinks} layout={null} onChange={onChange} />
    );

    // Move "abb" (index 5) up above "Amazon" (index 4)
    fireEvent.click(getByRole('button', { name: 'Move abb up' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    const patch = onChange.mock.calls[0]?.[0];
    expect(patch?.searchLinksLayout?.map((i) => i.id)).toEqual([
      'audible',
      'goodreads',
      'storygraph',
      'hardcover',
      'custom:abb',
      'amazon',
      'custom:ext',
    ]);
    expect(patch?.customSearchLinks?.map((c) => c.id)).toEqual(['abb', 'ext']);
  });

  it('adds and removes custom links while keeping searchLinksLayout in sync atomically', () => {
    const initialLayout: SearchLinkLayoutItem[] = [
      { id: 'custom:abb', enabled: true },
      { id: 'audible', enabled: true },
      { id: 'goodreads', enabled: false },
      { id: 'storygraph', enabled: true },
      { id: 'hardcover', enabled: true },
      { id: 'amazon', enabled: true },
      { id: 'custom:ext', enabled: true },
    ];
    const onChange = mock((_patch: SearchLinksPatch) => {});
    const { getByLabelText, getByRole } = render(
      <CustomSearchLinksSection links={sampleLinks} layout={initialLayout} onChange={onChange} />
    );

    // Expand the creation panel and add a new custom link
    fireEvent.click(getByRole('button', { name: /Add a Custom Search Link/i }));
    fireEvent.change(getByLabelText('Label'), { target: { value: 'Library' } });
    fireEvent.change(getByLabelText('URL template'), {
      target: { value: 'https://library.example.org/?q={title}' },
    });
    fireEvent.click(getByRole('button', { name: 'Add Custom Link' }));

    expect(onChange).toHaveBeenCalledTimes(1);
    const addPatch = onChange.mock.calls[0]?.[0];
    expect(addPatch?.customSearchLinks).toHaveLength(3);
    const addedId = addPatch?.customSearchLinks?.[2]?.id;
    expect(addedId).toBeTruthy();
    expect(addPatch?.searchLinksLayout?.[addPatch.searchLinksLayout.length - 1]).toEqual({
      id: `custom:${addedId}`,
      enabled: true,
    });

    // Remove an existing custom link
    fireEvent.click(getByRole('button', { name: 'Remove abb' }));
    expect(onChange).toHaveBeenCalledTimes(2);
    const removePatch = onChange.mock.calls[1]?.[0];
    expect(removePatch?.customSearchLinks?.map((c) => c.id)).toEqual(['ext']);
    expect(removePatch?.searchLinksLayout?.some((i) => i.id === 'custom:abb')).toBe(false);
  });

  it('shows Reset to defaults when customized and resets searchLinksLayout to null', () => {
    const customLayout: SearchLinkLayoutItem[] = [
      { id: 'custom:ext', enabled: true },
      { id: 'audible', enabled: true },
      { id: 'goodreads', enabled: false },
      { id: 'storygraph', enabled: true },
      { id: 'hardcover', enabled: true },
      { id: 'amazon', enabled: true },
      { id: 'custom:abb', enabled: true },
    ];
    const onChange = mock((_patch: SearchLinksPatch) => {});
    const { getByRole } = render(
      <CustomSearchLinksSection links={sampleLinks} layout={customLayout} onChange={onChange} />
    );

    fireEvent.click(getByRole('button', { name: 'Reset to defaults' }));
    expect(onChange).toHaveBeenCalledWith({ searchLinksLayout: null });
  });
});
