import { type FormEvent, useCallback, useMemo, useState } from 'react';
import { ApiError } from '../../lib/api/client';
import { inboxApi } from '../../lib/api/inbox';
import { librariesApi } from '../../lib/api/libraries';
import { useAppRefresh } from '../../lib/app-refresh';
import { useAppQueryClient } from '../../lib/query-client';
import { queryKeys } from '../../lib/query-keys';
import type {
  AudibleRegion,
  FilesystemBrowseResponse,
  InboxConfigResponse,
  InboxRoutingRule,
} from '../../types/api';
import { sanitizeRoutingRules } from '../shared/SmartRoutingRulesEditor';

interface UseInboxConfigOptions {
  initialConfig: InboxConfigResponse | null;
  hasCachedConfig: () => boolean;
  onInboxCountChanged?: (count?: number) => void;
}

export function useInboxConfig({
  initialConfig,
  hasCachedConfig,
  onInboxCountChanged,
}: UseInboxConfigOptions) {
  const queryClient = useAppQueryClient();

  const [config, setConfig] = useState<InboxConfigResponse | null>(initialConfig);
  const [loadingConfig, setLoadingConfig] = useState(initialConfig == null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Editable settings form state
  const [inboxPathInput, setInboxPathInput] = useState('');
  const [defaultLibraryIdInput, setDefaultLibraryIdInput] = useState('');
  const [regionInput, setRegionInput] = useState<AudibleRegion>('us');
  const [autoQuickMatchInput, setAutoQuickMatchInput] = useState(true);
  const [excludeTranslatorsInput, setExcludeTranslatorsInput] = useState(true);
  const [analyzeLoudnessInput, setAnalyzeLoudnessInput] = useState(true);
  const [routingRulesInput, setRoutingRulesInput] = useState<InboxRoutingRule[]>([]);
  const [savingConfig, setSavingConfig] = useState(false);
  const [configError, setConfigError] = useState<string | null>(null);

  // Server folder browser modal state
  const [browsing, setBrowsing] = useState(false);
  const [browseData, setBrowseData] = useState<FilesystemBrowseResponse | null>(null);
  const [browseLoading, setBrowseLoading] = useState(false);
  const [browseError, setBrowseError] = useState<string | null>(null);

  const loadConfig = useCallback(async () => {
    if (!hasCachedConfig()) {
      setLoadingConfig(true);
    }
    setConfigError(null);
    try {
      const res = await queryClient.fetchQuery({
        queryKey: queryKeys.inbox.config(),
        queryFn: () => inboxApi.getInboxConfig(),
        staleTime: 0,
      });
      setConfig(res);
      setInboxPathInput(res.inboxPath ?? '');
      setDefaultLibraryIdInput(res.defaultLibraryId ?? '');
      setRegionInput(res.audibleRegion);
      setAutoQuickMatchInput(res.autoQuickMatch);
      setExcludeTranslatorsInput(res.excludeTranslators ?? true);
      setAnalyzeLoudnessInput(res.analyzeLoudness ?? true);
      setRoutingRulesInput(res.routingRules ?? []);
      if (!res.valid) {
        setSettingsOpen(true);
      }
    } catch (err) {
      setConfigError(err instanceof ApiError ? err.message : 'Failed to load inbox settings');
      setSettingsOpen(true);
    } finally {
      setLoadingConfig(false);
    }
  }, [hasCachedConfig, queryClient]);

  useAppRefresh(loadConfig);

  const loadDirectory = useCallback(async (path?: string) => {
    setBrowseLoading(true);
    setBrowseError(null);
    try {
      const res = await librariesApi.browseFilesystem(path);
      setBrowseData(res);
    } catch (err) {
      setBrowseError(err instanceof ApiError ? err.message : 'Unable to browse directory');
    } finally {
      setBrowseLoading(false);
    }
  }, []);

  const openFolderBrowser = useCallback(() => {
    setBrowsing(true);
    void loadDirectory(inboxPathInput.trim() || undefined);
  }, [inboxPathInput, loadDirectory]);

  const handleSaveConfig = useCallback(
    async (e: FormEvent) => {
      e.preventDefault();
      setSavingConfig(true);
      setConfigError(null);
      try {
        const sanitizedRules = sanitizeRoutingRules(routingRulesInput);
        const updated = await inboxApi.updateInboxConfig({
          inboxPath: inboxPathInput.trim() || null,
          defaultLibraryId: defaultLibraryIdInput || null,
          audibleRegion: regionInput,
          autoQuickMatch: autoQuickMatchInput,
          excludeTranslators: excludeTranslatorsInput,
          analyzeLoudness: analyzeLoudnessInput,
          routingRules: sanitizedRules,
        });
        setConfig(updated);
        setInboxPathInput(updated.inboxPath ?? '');
        setDefaultLibraryIdInput(updated.defaultLibraryId ?? '');
        setRegionInput(updated.audibleRegion);
        setAutoQuickMatchInput(updated.autoQuickMatch);
        setExcludeTranslatorsInput(updated.excludeTranslators ?? true);
        setAnalyzeLoudnessInput(updated.analyzeLoudness ?? true);
        setRoutingRulesInput(updated.routingRules ?? []);
        onInboxCountChanged?.();
        if (updated.valid) {
          setSettingsOpen(false);
        }
      } catch (err) {
        setConfigError(err instanceof ApiError ? err.message : 'Failed to save inbox settings');
      } finally {
        setSavingConfig(false);
      }
    },
    [
      analyzeLoudnessInput,
      autoQuickMatchInput,
      defaultLibraryIdInput,
      excludeTranslatorsInput,
      inboxPathInput,
      onInboxCountChanged,
      regionInput,
      routingRulesInput,
    ]
  );

  const resetConfigDrafts = useCallback(() => {
    if (!config) return;
    setInboxPathInput(config.inboxPath ?? '');
    setDefaultLibraryIdInput(config.defaultLibraryId ?? '');
    setRegionInput(config.audibleRegion);
    setAutoQuickMatchInput(config.autoQuickMatch);
    setExcludeTranslatorsInput(config.excludeTranslators ?? true);
    setAnalyzeLoudnessInput(config.analyzeLoudness ?? true);
    setRoutingRulesInput(config.routingRules ?? []);
    setConfigError(null);
  }, [config]);

  const isConfigDirty = useMemo(() => {
    if (!config) return false;
    return (
      inboxPathInput.trim() !== (config.inboxPath ?? '').trim() ||
      (defaultLibraryIdInput || '') !== (config.defaultLibraryId ?? '') ||
      regionInput !== config.audibleRegion ||
      autoQuickMatchInput !== config.autoQuickMatch ||
      excludeTranslatorsInput !== (config.excludeTranslators ?? true) ||
      analyzeLoudnessInput !== (config.analyzeLoudness ?? true) ||
      JSON.stringify(routingRulesInput) !== JSON.stringify(config.routingRules ?? [])
    );
  }, [
    analyzeLoudnessInput,
    autoQuickMatchInput,
    config,
    defaultLibraryIdInput,
    excludeTranslatorsInput,
    inboxPathInput,
    regionInput,
    routingRulesInput,
  ]);

  return {
    config,
    loadingConfig,
    settingsOpen,
    setSettingsOpen,
    inboxPathInput,
    setInboxPathInput,
    defaultLibraryIdInput,
    setDefaultLibraryIdInput,
    regionInput,
    setRegionInput,
    autoQuickMatchInput,
    setAutoQuickMatchInput,
    excludeTranslatorsInput,
    setExcludeTranslatorsInput,
    analyzeLoudnessInput,
    setAnalyzeLoudnessInput,
    routingRulesInput,
    setRoutingRulesInput,
    savingConfig,
    configError,
    isConfigDirty,
    resetConfigDrafts,
    loadConfig,
    handleSaveConfig,
    browsing,
    setBrowsing,
    browseData,
    browseLoading,
    browseError,
    loadDirectory,
    openFolderBrowser,
  };
}
