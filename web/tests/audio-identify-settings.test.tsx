import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { AudioIdentifySettingsSection } from '../src/components/admin/AudioIdentifySettingsSection';
import { api } from '../src/lib/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

let domEnv: DomTestEnvironment | null = null;

beforeEach(() => {
  domEnv = setupDomEnvironment();
});

afterEach(async () => {
  await act(async () => {
    cleanup();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  domEnv?.cleanup();
  domEnv = null;
});

describe('AudioIdentifySettingsSection', () => {
  it('loads settings, switches provider, and saves changes', async () => {
    const getSpy = mock(async () => ({
      enabled: false,
      provider: 'gemini' as const,
      geminiModel: 'gemini-2.5-flash',
      openaiBaseUrl: 'https://api.openai.com/v1',
      openaiModel: 'whisper-1',
      introSeconds: 60,
      outroSeconds: 45,
      autoFallbackInInbox: false,
      hasApiKey: false,
      configured: false,
    }));
    const updateSpy = mock(async (patch: Record<string, unknown>) => ({
      enabled: Boolean(patch.enabled ?? false),
      provider: (patch.provider as 'gemini' | 'openai_compatible') ?? 'gemini',
      geminiModel: (patch.geminiModel as string) ?? 'gemini-2.5-flash',
      openaiBaseUrl: (patch.openaiBaseUrl as string) ?? 'https://api.openai.com/v1',
      openaiModel: (patch.openaiModel as string) ?? 'whisper-1',
      introSeconds: (patch.introSeconds as number) ?? 60,
      outroSeconds: (patch.outroSeconds as number) ?? 45,
      autoFallbackInInbox: Boolean(patch.autoFallbackInInbox ?? false),
      hasApiKey: Boolean(patch.apiKey),
      configured: Boolean(patch.apiKey) || patch.provider === 'openai_compatible',
    }));

    const origGet = api.getAudioIdentifySettings;
    const origUpdate = api.updateAudioIdentifySettings;
    api.getAudioIdentifySettings = getSpy;
    api.updateAudioIdentifySettings = updateSpy as typeof api.updateAudioIdentifySettings;

    try {
      const { getByRole, getByText } = render(<AudioIdentifySettingsSection />);

      await waitFor(() => {
        expect(getSpy).toHaveBeenCalledTimes(1);
      });

      fireEvent.click(getByText('Audio Intro Identification'));

      const enableSwitch = getByRole('switch', { name: 'Enable Audio Intro Identification' });
      await waitFor(() => {
        expect(enableSwitch.hasAttribute('disabled')).toBe(false);
        expect(enableSwitch.getAttribute('aria-disabled')).not.toBe('true');
      });
      fireEvent.click(enableSwitch);

      await waitFor(() => {
        expect(updateSpy).toHaveBeenCalledWith({ enabled: true });
        expect(getByText('Audio identification settings saved.')).toBeTruthy();
      });

      // Regression: subsequent saves must not unmount the status banner while in flight,
      // which previously shrank the bottom of the page and caused the scroll position to jump.
      let resolveSecondSave!: (
        value: Awaited<ReturnType<typeof api.updateAudioIdentifySettings>>
      ) => void;
      api.updateAudioIdentifySettings = mock(
        () =>
          new Promise<Awaited<ReturnType<typeof api.updateAudioIdentifySettings>>>((resolve) => {
            resolveSecondSave = resolve;
          })
      ) as typeof api.updateAudioIdentifySettings;

      fireEvent.click(getByRole('button', { name: 'Save Settings' }));

      expect(getByText('Audio identification settings saved.')).toBeTruthy();

      await act(async () => {
        resolveSecondSave({
          enabled: true,
          provider: 'gemini',
          geminiModel: 'gemini-2.5-flash',
          openaiBaseUrl: 'https://api.openai.com/v1',
          openaiModel: 'whisper-1',
          introSeconds: 60,
          outroSeconds: 45,
          autoFallbackInInbox: false,
          hasApiKey: false,
          configured: false,
        });
      });

      expect(getByText('Audio identification settings saved.')).toBeTruthy();
    } finally {
      api.getAudioIdentifySettings = origGet;
      api.updateAudioIdentifySettings = origUpdate;
    }
  });
});
