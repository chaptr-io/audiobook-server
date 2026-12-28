import { Loader2, RotateCcw, Save } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { ApiError, api } from '../../lib/api';
import {
  DEFAULT_ORGANIZATION_CONFIG,
  validateOrganizationConfigClient,
} from '../../lib/organizer-preview';
import { invalidateCatalogQueries } from '../../lib/query-client';
import type { LibraryOrganizationConfig } from '../../types/api';
import { SettingsPanel } from '../settings/SettingsPanel';
import { LibraryOrganizationSchemaSection } from './LibraryOrganizationSchemaSection';

export function ServerOrganizationSettingsSection() {
  const [config, setConfig] = useState<LibraryOrganizationConfig>({
    ...DEFAULT_ORGANIZATION_CONFIG,
  });
  const [savedSnapshot, setSavedSnapshot] = useState<string>(() =>
    JSON.stringify(DEFAULT_ORGANIZATION_CONFIG)
  );
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void api
      .getDefaultOrganizationSettings()
      .then((res) => {
        if (!active) return;
        const merged = { ...DEFAULT_ORGANIZATION_CONFIG, ...res };
        setConfig(merged);
        setSavedSnapshot(JSON.stringify(merged));
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof ApiError ? err.message : 'Failed to load default organization');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const validationError = useMemo(() => validateOrganizationConfigClient(config), [config]);
  const isDirty = JSON.stringify(config) !== savedSnapshot;
  const isBuiltInDefault = JSON.stringify(config) === JSON.stringify(DEFAULT_ORGANIZATION_CONFIG);

  const handleSave = async () => {
    if (saving || validationError) return;
    setSaving(true);
    setError(null);
    setStatusMessage(null);
    try {
      const updated = await api.updateDefaultOrganizationSettings(config);
      const merged = { ...DEFAULT_ORGANIZATION_CONFIG, ...updated };
      setConfig(merged);
      setSavedSnapshot(JSON.stringify(merged));
      setStatusMessage('Saved server-default organization settings');
      invalidateCatalogQueries();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to save organization settings');
    } finally {
      setSaving(false);
    }
  };

  const handleReset = () => {
    setConfig({ ...DEFAULT_ORGANIZATION_CONFIG });
    setStatusMessage(null);
    setError(null);
  };

  return (
    <SettingsPanel
      title="Default Folder & File Organization"
      summary="Server default for all libraries"
      defaultOpen={false}
      bodyClassName="p-4"
    >
      <div className="space-y-3">
        <p className="text-xs text-stone-400">
          All libraries inherit this organization schema by default. Individual libraries can
          optionally override it from their Edit Library page.
        </p>

        {loading ? (
          <div className="flex items-center gap-2 py-4 text-xs text-stone-400">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            Loading server organization settings…
          </div>
        ) : (
          <>
            <LibraryOrganizationSchemaSection
              bare
              organization={config}
              onChange={(updater) => {
                setStatusMessage(null);
                setConfig(updater);
              }}
              expanded={true}
              onToggleExpanded={() => {}}
              libraryNamePreview="Audiobooks"
              validationError={validationError}
            />

            {error && (
              <div className="rounded-lg border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-xs text-rose-200">
                {error}
              </div>
            )}
            {statusMessage && (
              <div className="rounded-lg border border-emerald-500/40 bg-emerald-950/40 px-3 py-2 text-xs text-emerald-200">
                {statusMessage}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={saving || isBuiltInDefault}
                onClick={handleReset}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1.5 text-xs font-medium text-stone-300 transition hover:bg-stone-800 disabled:opacity-40 sm:px-3"
              >
                <RotateCcw className="h-3.5 w-3.5 shrink-0" />
                Reset to Defaults
              </button>
              <button
                type="button"
                disabled={saving || !isDirty || Boolean(validationError)}
                onClick={() => void handleSave()}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-40 sm:px-3.5"
              >
                {saving ? (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                ) : (
                  <Save className="h-3.5 w-3.5 shrink-0" />
                )}
                {saving ? 'Saving…' : 'Save Server Default'}
              </button>
            </div>
          </>
        )}
      </div>
    </SettingsPanel>
  );
}
