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

      fireEvent.click(getByText('Audio Identification'));

      // Regression: API key password input must opt out of browser saved-login autofill
      // so Chrome does not pair it with the top GlobalSearchBar and autofill username/password.
      const apiKeyInput = document.getElementById('audio-identify-api-key');
      expect(apiKeyInput?.getAttribute('autocomplete')).toBe('new-password');

      const enableSwitch = getByRole('switch', { name: 'Enable Audio Intro Identification' });
      const saveButton = getByRole('button', { name: 'Save Settings' });
      await waitFor(() => {
        expect(enableSwitch.hasAttribute('disabled')).toBe(false);
        expect(enableSwitch.getAttribute('aria-disabled')).not.toBe('true');
      });
      // Save button starts disabled until a field is modified
      expect(saveButton.hasAttribute('disabled')).toBe(true);

      // Toggling the switch must not auto-save; it marks the form dirty until Save Settings is clicked
      fireEvent.click(enableSwitch);
      expect(updateSpy).not.toHaveBeenCalled();
      expect(saveButton.hasAttribute('disabled')).toBe(false);
      expect(getByText('Unsaved changes')).toBeTruthy();

      fireEvent.click(saveButton);

      await waitFor(() => {
        expect(updateSpy).toHaveBeenCalledWith({
          enabled: true,
          provider: 'gemini',
          geminiModel: 'gemini-2.5-flash',
          openaiBaseUrl: 'https://api.openai.com/v1',
          openaiModel: 'whisper-1',
          introSeconds: 60,
          outroSeconds: 45,
          autoFallbackInInbox: false,
        });
        expect(getByText('Audio identification settings saved.')).toBeTruthy();
        expect(saveButton.hasAttribute('disabled')).toBe(true);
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

      fireEvent.click(
        getByRole('switch', { name: 'Toggle automatic Inbox audio identification fallback' })
      );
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
          autoFallbackInInbox: true,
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

  it('switches Local Whisper compute device between CPU, Vulkan GPU, and NVIDIA CUDA', async () => {
    const getSpy = mock(async () => ({
      enabled: true,
      provider: 'openai_compatible' as const,
      geminiModel: 'gemini-3.5-flash-lite',
      openaiBaseUrl: 'http://whisper:8000/v1',
      openaiModel: 'Systran/faster-whisper-small',
      introSeconds: 60,
      outroSeconds: 45,
      autoFallbackInInbox: false,
      hasApiKey: false,
      configured: true,
    }));
    const updateSpy = mock(async (patch: Record<string, unknown>) => ({
      enabled: true,
      provider: 'openai_compatible' as const,
      geminiModel: 'gemini-3.5-flash-lite',
      openaiBaseUrl: (patch.openaiBaseUrl as string) ?? 'http://whisper:8000/v1',
      openaiModel: (patch.openaiModel as string) ?? 'Systran/faster-whisper-small',
      introSeconds: 60,
      outroSeconds: 45,
      autoFallbackInInbox: false,
      hasApiKey: false,
      configured: true,
    }));

    const origGet = api.getAudioIdentifySettings;
    const origUpdate = api.updateAudioIdentifySettings;
    const origGetContainers = api.getWhisperContainers;
    api.getAudioIdentifySettings = getSpy;
    api.updateAudioIdentifySettings = updateSpy as typeof api.updateAudioIdentifySettings;
    api.getWhisperContainers = mock(async () => ({
      available: true,
      reason: null,
      composeProject: 'audiobook-server',
      containers: [
        {
          id: 'cpu' as const,
          serviceName: 'whisper',
          label: 'CPU (Speaches)',
          baseUrl: 'http://whisper:8000/v1',
          profile: 'whisper',
          devFlag: '--whisper',
          state: 'running' as const,
          dockerState: 'running',
          statusText: 'Up 2 hours',
          containerName: 'audiobook-server-whisper-1',
          canStart: false,
          canStop: true,
        },
        {
          id: 'nvidia' as const,
          serviceName: 'whisper-nvidia',
          label: 'NVIDIA GPU (CUDA)',
          baseUrl: 'http://whisper-nvidia:8000/v1',
          profile: 'whisper-nvidia',
          devFlag: '--whisper-nvidia',
          state: 'not_created' as const,
          dockerState: null,
          statusText: null,
          containerName: null,
          canStart: false,
          canStop: false,
        },
        {
          id: 'vulkan' as const,
          serviceName: 'whisper-vulkan',
          label: 'AMD / Intel GPU (Vulkan)',
          baseUrl: 'http://whisper-vulkan:8000/v1',
          profile: 'whisper-vulkan',
          devFlag: '--whisper-vulkan',
          state: 'stopped' as const,
          dockerState: 'exited',
          statusText: 'Exited (0) 5 minutes ago',
          containerName: 'audiobook-server-whisper-vulkan-1',
          canStart: true,
          canStop: false,
        },
      ],
    }));

    try {
      const { getByLabelText, getByRole, getByText, queryByLabelText } = render(
        <AudioIdentifySettingsSection />
      );

      await waitFor(() => {
        expect(getSpy).toHaveBeenCalledTimes(1);
      });

      fireEvent.click(getByText('Audio Identification'));

      const computeTrigger = await waitFor(() => {
        const el = getByLabelText('Compute Device');
        expect(el.hasAttribute('disabled')).toBe(false);
        return el;
      });
      expect(queryByLabelText('Local Whisper Model')).toBeTruthy();
      expect(getByText('http://whisper:8000/v1')).toBeTruthy();

      // Switch to AMD / Intel GPU (Vulkan) — updates local state without auto-saving
      fireEvent.click(computeTrigger);
      fireEvent.click(
        await waitFor(() => getByRole('option', { name: 'AMD / Intel GPU & iGPU — Vulkan' }))
      );

      expect(updateSpy).not.toHaveBeenCalled();
      expect(queryByLabelText('Local Whisper Model')).toBeTruthy();
      expect(getByText('http://whisper-vulkan:8000/v1')).toBeTruthy();

      // Switching to Vulkan defaults to large-v3-turbo (Recommended); verify option label and save explicitly
      fireEvent.click(getByLabelText('Local Whisper Model'));
      fireEvent.click(
        await waitFor(() =>
          getByRole('option', {
            name: 'whisper-large-v3-turbo (Recommended — best accuracy, faster than medium, ~1.6 GB VRAM)',
          })
        )
      );
      expect(updateSpy).not.toHaveBeenCalled();

      fireEvent.click(getByRole('button', { name: 'Save Settings' }));
      await waitFor(() => {
        expect(updateSpy).toHaveBeenCalledWith({
          enabled: true,
          provider: 'openai_compatible',
          geminiModel: 'gemini-3.5-flash-lite',
          openaiBaseUrl: 'http://whisper-vulkan:8000/v1',
          openaiModel: 'large-v3-turbo',
          introSeconds: 60,
          outroSeconds: 45,
          autoFallbackInInbox: false,
        });
      });

      // Switch to NVIDIA GPU (CUDA) — defaults to faster-whisper-large-v3, then save explicitly
      fireEvent.click(getByLabelText('Compute Device'));
      fireEvent.click(
        await waitFor(() => getByRole('option', { name: 'NVIDIA GPU — CUDA (Speaches)' }))
      );
      expect(queryByLabelText('Local Whisper Model')).toBeTruthy();
      expect(getByText('http://whisper-nvidia:8000/v1')).toBeTruthy();

      fireEvent.click(getByRole('button', { name: 'Save Settings' }));
      await waitFor(() => {
        expect(updateSpy).toHaveBeenCalledWith({
          enabled: true,
          provider: 'openai_compatible',
          geminiModel: 'gemini-3.5-flash-lite',
          openaiBaseUrl: 'http://whisper-nvidia:8000/v1',
          openaiModel: 'Systran/faster-whisper-large-v3',
          introSeconds: 60,
          outroSeconds: 45,
          autoFallbackInInbox: false,
        });
      });
    } finally {
      api.getAudioIdentifySettings = origGet;
      api.updateAudioIdentifySettings = origUpdate;
      api.getWhisperContainers = origGetContainers;
    }
  });

  it('displays Whisper Docker containers and lets admin start and stop them', async () => {
    const getSpy = mock(async () => ({
      enabled: true,
      provider: 'openai_compatible' as const,
      geminiModel: 'gemini-3.5-flash-lite',
      openaiBaseUrl: 'http://whisper-vulkan:8000/v1',
      openaiModel: 'small',
      introSeconds: 60,
      outroSeconds: 45,
      autoFallbackInInbox: false,
      hasApiKey: false,
      configured: true,
    }));

    const containersResponse = {
      available: true,
      reason: null,
      composeProject: 'audiobook-server',
      containers: [
        {
          id: 'cpu' as const,
          serviceName: 'whisper',
          label: 'CPU (Speaches)',
          baseUrl: 'http://whisper:8000/v1',
          profile: 'whisper',
          devFlag: '--whisper',
          state: 'running' as const,
          dockerState: 'running',
          statusText: 'Up 3 hours',
          containerName: 'audiobook-server-whisper-1',
          canStart: false,
          canStop: true,
        },
        {
          id: 'nvidia' as const,
          serviceName: 'whisper-nvidia',
          label: 'NVIDIA GPU (CUDA)',
          baseUrl: 'http://whisper-nvidia:8000/v1',
          profile: 'whisper-nvidia',
          devFlag: '--whisper-nvidia',
          state: 'not_created' as const,
          dockerState: null,
          statusText: null,
          containerName: null,
          canStart: false,
          canStop: false,
        },
        {
          id: 'vulkan' as const,
          serviceName: 'whisper-vulkan',
          label: 'AMD / Intel GPU (Vulkan)',
          baseUrl: 'http://whisper-vulkan:8000/v1',
          profile: 'whisper-vulkan',
          devFlag: '--whisper-vulkan',
          state: 'stopped' as const,
          dockerState: 'exited',
          statusText: 'Exited (0) 2 minutes ago',
          containerName: 'audiobook-server-whisper-vulkan-1',
          canStart: true,
          canStop: false,
        },
      ],
    };

    const getContainersSpy = mock(async () => containersResponse);
    const controlSpy = mock(async (id: 'cpu' | 'nvidia' | 'vulkan', action: 'start' | 'stop') => {
      const updatedContainers = containersResponse.containers.map((c) => {
        if (c.id !== id) return c;
        return action === 'start'
          ? {
              ...c,
              state: 'running' as const,
              dockerState: 'running',
              statusText: 'Up 1 second',
              canStart: false,
              canStop: true,
            }
          : {
              ...c,
              state: 'stopped' as const,
              dockerState: 'exited',
              statusText: 'Exited (0) Just now',
              canStart: true,
              canStop: false,
            };
      });
      return {
        changed: true,
        container: updatedContainers.find((c) => c.id === id)!,
        available: true,
        reason: null,
        composeProject: 'audiobook-server',
        containers: updatedContainers,
      };
    });

    const origGet = api.getAudioIdentifySettings;
    const origGetContainers = api.getWhisperContainers;
    const origControl = api.controlWhisperContainer;
    api.getAudioIdentifySettings = getSpy;
    api.getWhisperContainers = getContainersSpy;
    api.controlWhisperContainer = controlSpy;

    try {
      const { getByRole, getByText, queryByText } = render(<AudioIdentifySettingsSection />);

      await waitFor(() => {
        expect(getSpy).toHaveBeenCalledTimes(1);
      });

      fireEvent.click(getByText('Audio Identification'));

      await waitFor(() => {
        expect(getByText('Whisper Containers')).toBeTruthy();
        expect(getByText('1 running')).toBeTruthy();
      });
      // Collapsed by default
      expect(queryByText('CPU (Speaches)')).toBeNull();

      fireEvent.click(getByText('Whisper Containers'));

      await waitFor(() => {
        expect(getByText('CPU (Speaches)')).toBeTruthy();
        expect(getByText('AMD / Intel GPU (Vulkan)')).toBeTruthy();
      });
      // Unconfigured & unselected containers (e.g. NVIDIA GPU) are hidden
      expect(queryByText('NVIDIA GPU (CUDA)')).toBeNull();

      fireEvent.click(getByRole('button', { name: 'Start' }));

      await waitFor(() => {
        expect(controlSpy).toHaveBeenCalledWith('vulkan', 'start');
        expect(getByText('Started AMD / Intel GPU (Vulkan).')).toBeTruthy();
      });
    } finally {
      api.getAudioIdentifySettings = origGet;
      api.getWhisperContainers = origGetContainers;
      api.controlWhisperContainer = origControl;
    }
  });

  it('shows unavailable banner when Docker proxy is disabled', async () => {
    const origGet = api.getAudioIdentifySettings;
    const origGetContainers = api.getWhisperContainers;
    api.getAudioIdentifySettings = mock(async () => ({
      enabled: true,
      provider: 'openai_compatible' as const,
      geminiModel: 'gemini-3.5-flash-lite',
      openaiBaseUrl: 'http://whisper:8000/v1',
      openaiModel: 'Systran/faster-whisper-small',
      introSeconds: 60,
      outroSeconds: 45,
      autoFallbackInInbox: false,
      hasApiKey: false,
      configured: true,
    }));
    api.getWhisperContainers = mock(async () => ({
      available: false,
      reason: 'Docker container controls are disabled (DOCKER_PROXY_URL is not configured).',
      composeProject: null,
      containers: [
        {
          id: 'cpu' as const,
          serviceName: 'whisper',
          label: 'CPU (Speaches)',
          baseUrl: 'http://whisper:8000/v1',
          profile: 'whisper',
          devFlag: '--whisper',
          state: 'not_created' as const,
          dockerState: null,
          statusText: null,
          containerName: null,
          canStart: false,
          canStop: false,
        },
      ],
    }));

    try {
      const { getByText, queryByRole } = render(<AudioIdentifySettingsSection />);
      await waitFor(() => {
        expect(getByText('Audio Identification')).toBeTruthy();
      });
      fireEvent.click(getByText('Audio Identification'));

      await waitFor(() => {
        expect(getByText('Whisper Containers')).toBeTruthy();
        expect(getByText('Unavailable')).toBeTruthy();
      });
      fireEvent.click(getByText('Whisper Containers'));

      await waitFor(() => {
        expect(
          getByText('Docker container controls are disabled (DOCKER_PROXY_URL is not configured).')
        ).toBeTruthy();
      });
      expect(queryByRole('button', { name: 'Start' })).toBeNull();
      expect(queryByRole('button', { name: 'Stop' })).toBeNull();
    } finally {
      api.getAudioIdentifySettings = origGet;
      api.getWhisperContainers = origGetContainers;
    }
  });

  it('filters Compute Device options to backends supported by the host', async () => {
    const origGet = api.getAudioIdentifySettings;
    const origGetContainers = api.getWhisperContainers;
    api.getAudioIdentifySettings = mock(async () => ({
      enabled: true,
      provider: 'openai_compatible' as const,
      geminiModel: 'gemini-3.5-flash-lite',
      openaiBaseUrl: 'http://whisper-vulkan:8000/v1',
      openaiModel: 'small',
      introSeconds: 60,
      outroSeconds: 45,
      autoFallbackInInbox: false,
      hasApiKey: false,
      configured: true,
      supportedWhisperBackends: ['cpu', 'vulkan'] as Array<'cpu' | 'nvidia' | 'vulkan'>,
    }));
    api.getWhisperContainers = mock(async () => ({
      available: true,
      reason: null,
      composeProject: 'audiobook-server',
      containers: [],
    }));

    try {
      const { getByLabelText, getByRole, getByText, queryByRole } = render(
        <AudioIdentifySettingsSection />
      );
      await waitFor(() => {
        expect(getByText('Audio Identification')).toBeTruthy();
      });
      fireEvent.click(getByText('Audio Identification'));

      const computeTrigger = await waitFor(() => getByLabelText('Compute Device'));
      fireEvent.click(computeTrigger);

      await waitFor(() => {
        expect(getByRole('option', { name: 'CPU' })).toBeTruthy();
        expect(getByRole('option', { name: 'AMD / Intel GPU & iGPU — Vulkan' })).toBeTruthy();
      });
      expect(queryByRole('option', { name: 'NVIDIA GPU — CUDA (Speaches)' })).toBeNull();
    } finally {
      api.getAudioIdentifySettings = origGet;
      api.getWhisperContainers = origGetContainers;
    }
  });
});
