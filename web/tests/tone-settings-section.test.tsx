import { describe, expect, it } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  ToneSettingsSection,
  type ToneSettingsSectionProps,
} from '../src/components/admin/ToneSettingsSection';

function buildProps(overrides: Partial<ToneSettingsSectionProps> = {}): ToneSettingsSectionProps {
  return {
    shakeToResetSleepTimer: false,
    shakeToResetIntensity: 50,
    shakeToResetWindowSec: 0,
    sleepTimerResetToneEnabled: false,
    sleepTimerResetTonePreset: 'soft_chime',
    sleepTimerResetToneLoudness: 80,
    sleepTimerWarningToneEnabled: false,
    sleepTimerWarningLeadSec: 30,
    sleepTimerWarningTonePreset: 'soft_chime',
    sleepTimerWarningToneLoudness: 80,
    onUpdatePreferences: () => {},
    ...overrides,
  };
}

describe('ToneSettingsSection', () => {
  it('renders both panels collapsed by default on page load', () => {
    const html = renderToStaticMarkup(
      <ToneSettingsSection
        {...buildProps({
          shakeToResetSleepTimer: true,
          sleepTimerWarningToneEnabled: true,
        })}
      />
    );

    expect(html).toContain('Shake to Reset');
    expect(html).toContain('Ending Warning');
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('Shake to reset sleep timer');
    expect(html).not.toContain('About to sleep warning');
  });

  it('collapses dependent controls when both master toggles are off', () => {
    const html = renderToStaticMarkup(
      <ToneSettingsSection {...buildProps({ defaultPanelsOpen: true })} />
    );

    expect(html).toContain('Shake to Reset');
    expect(html).toContain('Ending Warning');
    expect(html).toContain('Shake to reset sleep timer');
    expect(html).toContain('About to sleep warning');

    expect(html).not.toContain('Shake intensity');
    expect(html).not.toContain('Active window');
    expect(html).not.toContain('Confirmation tone');
    expect(html).not.toContain('Warn before sleep');
    expect(html).not.toContain('Sound preset');
    expect(html).not.toContain('Preview');
  });

  it('orders Shake intensity and Active window before Confirmation tone when enabled', () => {
    const html = renderToStaticMarkup(
      <ToneSettingsSection
        {...buildProps({
          defaultPanelsOpen: true,
          shakeToResetSleepTimer: true,
          sleepTimerResetToneEnabled: false,
        })}
      />
    );

    const intensityIdx = html.indexOf('Shake intensity');
    const windowIdx = html.indexOf('Active window');
    const toneIdx = html.indexOf('Confirmation tone');

    expect(intensityIdx).toBeGreaterThan(-1);
    expect(windowIdx).toBeGreaterThan(intensityIdx);
    expect(toneIdx).toBeGreaterThan(windowIdx);

    // Shake intensity slider starts locked
    expect(html).toContain('aria-label="Unlock shake intensity"');

    // Confirmation tone is still off, so its sound preset and volume stay hidden
    expect(html).not.toContain('Sound preset');
    expect(html).not.toContain('Tone volume');
  });

  it('shows Sound preset, Preview, and locked Tone volume when Confirmation tone is enabled', () => {
    const html = renderToStaticMarkup(
      <ToneSettingsSection
        {...buildProps({
          defaultPanelsOpen: true,
          shakeToResetSleepTimer: true,
          sleepTimerResetToneEnabled: true,
          sleepTimerResetToneLoudness: 62,
        })}
      />
    );

    expect(html).toContain('Sound preset');
    expect(html).toContain('Preview');
    expect(html).toContain('Tone volume');
    expect(html).toContain('62%');
    expect(html).toContain('aria-label="Unlock tone volume"');
    // Preset value (0 = Anytime) keeps custom duration form collapsed by default
    expect(html).not.toContain('Shake window minutes');
  });

  it('auto-expands custom duration inputs only for non-preset values', () => {
    const presetHtml = renderToStaticMarkup(
      <ToneSettingsSection
        {...buildProps({
          defaultPanelsOpen: true,
          shakeToResetSleepTimer: true,
          shakeToResetWindowSec: 60,
          sleepTimerWarningToneEnabled: true,
          sleepTimerWarningLeadSec: 30,
        })}
      />
    );
    expect(presetHtml).not.toContain('Shake window minutes');
    expect(presetHtml).not.toContain('Warning lead minutes');

    const customHtml = renderToStaticMarkup(
      <ToneSettingsSection
        {...buildProps({
          defaultPanelsOpen: true,
          shakeToResetSleepTimer: true,
          shakeToResetWindowSec: 95,
          sleepTimerWarningToneEnabled: true,
          sleepTimerWarningLeadSec: 45,
        })}
      />
    );
    expect(customHtml).toContain('Shake window minutes');
    expect(customHtml).toContain('Warning lead minutes');
  });

  it('disables Preview button and displays Muted when tone loudness is 0', () => {
    const html = renderToStaticMarkup(
      <ToneSettingsSection
        {...buildProps({
          defaultPanelsOpen: true,
          sleepTimerWarningToneEnabled: true,
          sleepTimerWarningToneLoudness: 0,
        })}
      />
    );

    expect(html).toContain('Muted');
    expect(html).toContain('disabled=""');
    expect(html).toContain('Increase volume above 0% to preview');
  });

  it('renders sleep timer volume fade-out slider and custom seconds input when enabled', () => {
    const html = renderToStaticMarkup(
      <ToneSettingsSection
        {...buildProps({
          defaultPanelsOpen: true,
          sleepTimerFadeOutEnabled: true,
          sleepTimerFadeOutSec: 45,
        })}
      />
    );

    expect(html).toContain('Volume Fade Out');
    expect(html).toContain('Fade out before sleep');
    expect(html).toContain('name="sleepTimerFadeOutSec"');
    expect(html).toContain('name="sleepTimerFadeOutSecInput"');
    expect(html).toContain('value="45"');
  });
});
