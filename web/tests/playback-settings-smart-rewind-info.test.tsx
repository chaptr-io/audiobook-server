import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { PlaybackSettingsSection } from '../src/components/admin/PlaybackSettingsSection';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

describe('PlaybackSettingsSection smart rewind info', () => {
  let dom: DomTestEnvironment;

  beforeEach(() => {
    dom = setupDomEnvironment();
  });

  afterEach(() => {
    cleanup();
    dom.cleanup();
  });

  function renderAndExpandSkipPanel(smartRewindMaxSec = 15) {
    const view = render(
      <PlaybackSettingsSection
        useChapterTrack={false}
        showChapterSkipButtons={true}
        rewindSec={15}
        forwardSec={15}
        smartRewindEnabled={true}
        smartRewindMaxSec={smartRewindMaxSec}
        headsetRewindToneEnabled={false}
        headsetRewindTonePreset="soft_chime"
        headsetRewindToneLoudness={null}
        onUpdatePreferences={() => {}}
      />
    );

    const smartRewindHeader = view.getByRole('button', { name: /^Smart Rewind/i });
    fireEvent.click(smartRewindHeader);
    return view;
  }

  it('toggles the exact smart rewind explanation panel when clicking the info icon', () => {
    const view = renderAndExpandSkipPanel(15);

    const infoButton = view.getByRole('button', { name: 'How smart rewind works' });
    expect(infoButton.getAttribute('aria-expanded')).toBe('false');
    expect(view.queryByText(/Never rewinds past/i)).toBeNull();

    fireEvent.click(infoButton);

    expect(infoButton.getAttribute('aria-expanded')).toBe('true');
    expect(view.getByText(/Max rewind \(15s\)/)).toBeTruthy();
    expect(view.getByText('Under 10s')).toBeTruthy();
    expect(view.getByText('10s – 1 min')).toBeTruthy();
    expect(view.getByText('1 – 10 min')).toBeTruthy();
    expect(view.getByText('10 – 60 min')).toBeTruthy();
    expect(view.getByText('60+ min')).toBeTruthy();
    expect(view.getByText(/Never rewinds past/i)).toBeTruthy();
    expect(view.getByText(/stops at the start of the current chapter/i)).toBeTruthy();

    fireEvent.click(infoButton);

    expect(infoButton.getAttribute('aria-expanded')).toBe('false');
    expect(view.queryByText(/Never rewinds past/i)).toBeNull();
  });

  it('reflects the configured smartRewindMaxSec in the tier breakdown', () => {
    const view = renderAndExpandSkipPanel(60);

    fireEvent.click(view.getByRole('button', { name: 'How smart rewind works' }));

    expect(view.getByText(/Max rewind \(60s\)/)).toBeTruthy();
    expect(view.getByText('9s')).toBeTruthy();
    expect(view.getByText('21s')).toBeTruthy();
    expect(view.getByText('39s')).toBeTruthy();
  });
});
