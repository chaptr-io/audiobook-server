import { AlertCircle, AlertTriangle, FolderOpen, Loader2, X } from 'lucide-react';
import { type Dispatch, type FormEvent, type SetStateAction, useMemo } from 'react';
import { areRoutingRulesEqual } from '../../lib/form-dirty';
import { AUDIBLE_REGION_LABELS } from '../../lib/inbox-helpers';
import type {
  AudibleRegion,
  InboxConfigResponse,
  InboxRoutingRule,
  LibrarySummary,
} from '../../types/api';
import { SmartRoutingRulesEditor } from '../shared/SmartRoutingRulesEditor';
import { ClearableInput } from '../ui/ClearableInput';
import { Select } from '../ui/Select';

interface InboxConfigPanelProps {
  config: InboxConfigResponse | null;
  libraries: LibrarySummary[];
  inboxPathInput: string;
  defaultLibraryIdInput: string;
  regionInput: AudibleRegion;
  autoQuickMatchInput: boolean;
  excludeTranslatorsInput: boolean;
  analyzeLoudnessInput: boolean;
  routingRulesInput: InboxRoutingRule[];
  savingConfig: boolean;
  configError: string | null;
  onInboxPathChange: (val: string) => void;
  onDefaultLibraryIdChange: (val: string) => void;
  onRegionChange: (val: AudibleRegion) => void;
  onAutoQuickMatchChange: (val: boolean) => void;
  onExcludeTranslatorsChange: (val: boolean) => void;
  onAnalyzeLoudnessChange: (val: boolean) => void;
  onRoutingRulesChange: Dispatch<SetStateAction<InboxRoutingRule[]>>;
  onOpenFolderBrowser: () => void;
  onSaveConfig: (e: FormEvent) => void;
  onClose: () => void;
}

export function InboxConfigPanel({
  config,
  libraries,
  inboxPathInput,
  defaultLibraryIdInput,
  regionInput,
  autoQuickMatchInput,
  excludeTranslatorsInput,
  analyzeLoudnessInput,
  routingRulesInput,
  savingConfig,
  configError,
  onInboxPathChange,
  onDefaultLibraryIdChange,
  onRegionChange,
  onAutoQuickMatchChange,
  onExcludeTranslatorsChange,
  onAnalyzeLoudnessChange,
  onRoutingRulesChange,
  onOpenFolderBrowser,
  onSaveConfig,
  onClose,
}: InboxConfigPanelProps) {
  const canSave = useMemo(() => {
    if (!config || !config.valid) return true;
    return (
      inboxPathInput.trim() !== (config.inboxPath ?? '').trim() ||
      defaultLibraryIdInput !== (config.defaultLibraryId ?? '') ||
      regionInput !== config.audibleRegion ||
      autoQuickMatchInput !== config.autoQuickMatch ||
      excludeTranslatorsInput !== config.excludeTranslators ||
      analyzeLoudnessInput !== config.analyzeLoudness ||
      !areRoutingRulesEqual(routingRulesInput, config.routingRules ?? [])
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

  return (
    <form
      onSubmit={(e) => {
        if (!canSave) {
          e.preventDefault();
          return;
        }
        onSaveConfig(e);
      }}
      className="rounded-2xl border border-stone-800 bg-stone-900/70 p-5 shadow-lg"
    >
      <div className="mb-4 flex items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-stone-100">Inbox Configuration</h2>
          <p className="text-xs text-stone-400">
            Choose a server directory separate from your library folders where new downloads land.
          </p>
        </div>
        {config?.valid && (
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-stone-400 hover:bg-stone-800 hover:text-stone-200"
            aria-label="Close configuration"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {configError && (
        <div className="mb-4 flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-950/40 px-3.5 py-2.5 text-sm text-rose-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          <span>{configError}</span>
        </div>
      )}

      {!configError && config && !config.valid && config.error && (
        <div className="mb-4 flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-950/30 px-3.5 py-2.5 text-sm text-amber-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
          <span>{config.error}</span>
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <div className="md:col-span-2">
          <label
            htmlFor="inbox-path-input"
            className="mb-1.5 block text-xs font-medium text-stone-300"
          >
            Inbox Directory Path (inside server container)
          </label>
          <div className="flex gap-2">
            <ClearableInput
              id="inbox-path-input"
              name="inboxPath"
              type="text"
              value={inboxPathInput}
              onChange={(e) => onInboxPathChange(e.target.value)}
              onClear={() => onInboxPathChange('')}
              clearLabel="Clear inbox path"
              wrapperClassName="min-w-0 flex-1"
              placeholder="/audiobooks/_inbox or /inbox"
              className="w-full rounded-xl border border-stone-700 bg-stone-950 px-3 py-2 font-mono text-sm text-stone-100 placeholder-stone-500 focus:border-amber-500 focus:outline-none"
            />
            <button
              type="button"
              onClick={onOpenFolderBrowser}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-stone-700 bg-stone-800 px-3.5 py-2 text-sm font-medium text-stone-200 transition hover:bg-stone-700"
            >
              <FolderOpen className="h-4 w-4 text-amber-400" />
              Browse
            </button>
          </div>
        </div>

        <div>
          <label
            htmlFor="inbox-default-library"
            className="mb-1.5 block text-xs font-medium text-stone-300"
          >
            Default Target Library (when no series/author match)
          </label>
          <Select
            id="inbox-default-library"
            value={defaultLibraryIdInput}
            onChange={onDefaultLibraryIdChange}
            size="md"
            className="w-full"
            options={[
              { value: '', label: `First library (${libraries[0]?.name ?? 'Default'})` },
              ...libraries.map((lib) => ({ value: lib.id, label: lib.name })),
            ]}
          />
        </div>

        <div>
          <label
            htmlFor="inbox-audible-region"
            className="mb-1.5 block text-xs font-medium text-stone-300"
          >
            Audible Region
          </label>
          <Select
            id="inbox-audible-region"
            value={regionInput}
            onChange={(v) => onRegionChange(v as AudibleRegion)}
            size="md"
            className="w-full"
            options={AUDIBLE_REGION_LABELS}
          />
        </div>
      </div>

      <div className="mt-4 border-t border-stone-800 pt-4">
        <SmartRoutingRulesEditor
          rules={routingRulesInput}
          libraries={libraries}
          onChange={onRoutingRulesChange}
          context="inbox"
          idPrefix="inbox-rule"
        />
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-4 border-t border-stone-800 pt-4">
        <div className="flex flex-wrap items-center gap-5">
          <label className="flex cursor-pointer items-center gap-2 text-sm text-stone-300">
            <input
              id="inbox-auto-quick-match"
              name="autoQuickMatch"
              type="checkbox"
              checked={autoQuickMatchInput}
              onChange={(e) => onAutoQuickMatchChange(e.target.checked)}
              className="h-4 w-4 rounded border-stone-600 bg-stone-950 text-amber-500 focus:ring-amber-500"
            />
            Auto-run Quick Match on scan
          </label>
          <label className="flex cursor-pointer items-center gap-2 text-sm text-stone-300">
            <input
              id="inbox-exclude-translators"
              name="excludeTranslators"
              type="checkbox"
              checked={excludeTranslatorsInput}
              onChange={(e) => onExcludeTranslatorsChange(e.target.checked)}
              className="h-4 w-4 rounded border-stone-600 bg-stone-950 text-amber-500 focus:ring-amber-500"
            />
            Exclude translators from authors
          </label>
          <label className="flex cursor-pointer items-center gap-2 text-sm text-stone-300">
            <input
              id="inbox-analyze-loudness"
              name="analyzeLoudness"
              type="checkbox"
              checked={analyzeLoudnessInput}
              onChange={(e) => onAnalyzeLoudnessChange(e.target.checked)}
              className="h-4 w-4 rounded border-stone-600 bg-stone-950 text-amber-500 focus:ring-amber-500"
            />
            Analyze loudness on import
          </label>
        </div>

        <button
          type="submit"
          disabled={savingConfig || !canSave}
          className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-4 py-2 text-sm font-semibold text-stone-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {savingConfig && <Loader2 className="h-4 w-4 animate-spin" />}
          Save Settings
        </button>
      </div>
    </form>
  );
}
