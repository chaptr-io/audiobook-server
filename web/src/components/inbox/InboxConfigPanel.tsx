import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  FolderOpen,
  Info,
  Loader2,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { type Dispatch, type FormEvent, type SetStateAction, useState } from 'react';
import { AUDIBLE_REGION_LABELS, ROUTING_RULE_FIELD_LABELS } from '../../lib/inbox-helpers';
import type {
  AudibleRegion,
  InboxConfigResponse,
  InboxRoutingRule,
  InboxRoutingRuleField,
  LibrarySummary,
} from '../../types/api';
import { ClearableInput } from '../ui/ClearableInput';

interface InboxConfigPanelProps {
  config: InboxConfigResponse | null;
  libraries: LibrarySummary[];
  inboxPathInput: string;
  defaultLibraryIdInput: string;
  regionInput: AudibleRegion;
  autoQuickMatchInput: boolean;
  excludeTranslatorsInput: boolean;
  writeSidecarInput: boolean;
  analyzeLoudnessInput: boolean;
  routingRulesInput: InboxRoutingRule[];
  savingConfig: boolean;
  configError: string | null;
  onInboxPathChange: (val: string) => void;
  onDefaultLibraryIdChange: (val: string) => void;
  onRegionChange: (val: AudibleRegion) => void;
  onAutoQuickMatchChange: (val: boolean) => void;
  onExcludeTranslatorsChange: (val: boolean) => void;
  onWriteSidecarChange: (val: boolean) => void;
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
  writeSidecarInput,
  analyzeLoudnessInput,
  routingRulesInput,
  savingConfig,
  configError,
  onInboxPathChange,
  onDefaultLibraryIdChange,
  onRegionChange,
  onAutoQuickMatchChange,
  onExcludeTranslatorsChange,
  onWriteSidecarChange,
  onAnalyzeLoudnessChange,
  onRoutingRulesChange,
  onOpenFolderBrowser,
  onSaveConfig,
  onClose,
}: InboxConfigPanelProps) {
  const [showRoutingHelp, setShowRoutingHelp] = useState(false);

  const handleAddRoutingRule = () => {
    const firstLibId = libraries[0]?.id ?? '';
    if (!firstLibId) return;
    const id =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `rule-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    onRoutingRulesChange((prev) => [
      ...prev,
      { id, libraryId: firstLibId, field: 'genre', pattern: '', enabled: true },
    ]);
  };

  const handleMoveRoutingRule = (index: number, delta: -1 | 1) => {
    onRoutingRulesChange((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      if (moved) next.splice(target, 0, moved);
      return next;
    });
  };

  return (
    <form
      onSubmit={onSaveConfig}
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
              value={inboxPathInput}
              onChange={(e) => onInboxPathChange(e.target.value)}
              onClear={() => onInboxPathChange('')}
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
          <select
            id="inbox-default-library"
            name="defaultLibraryId"
            value={defaultLibraryIdInput}
            onChange={(e) => onDefaultLibraryIdChange(e.target.value)}
            className="w-full rounded-xl border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100 focus:border-amber-500 focus:outline-none"
          >
            <option value="">First library ({libraries[0]?.name ?? 'Default'})</option>
            {libraries.map((lib) => (
              <option key={lib.id} value={lib.id}>
                {lib.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label
            htmlFor="inbox-audible-region"
            className="mb-1.5 block text-xs font-medium text-stone-300"
          >
            Audible Region
          </label>
          <select
            id="inbox-audible-region"
            name="audibleRegion"
            value={regionInput}
            onChange={(e) => onRegionChange(e.target.value as AudibleRegion)}
            className="w-full rounded-xl border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100 focus:border-amber-500 focus:outline-none"
          >
            {AUDIBLE_REGION_LABELS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="mt-4 border-t border-stone-800 pt-4">
        <div className="mb-2 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setShowRoutingHelp((v) => !v)}
            aria-expanded={showRoutingHelp}
            aria-controls="smart-routing-help"
            className="inline-flex items-center gap-1.5 rounded-lg py-0.5 text-left text-xs font-semibold uppercase tracking-wider text-stone-300 transition hover:text-stone-100 focus:outline-none focus:ring-1 focus:ring-amber-400/60"
          >
            <span>Smart Routing Rules</span>
            <Info className="h-3.5 w-3.5 text-stone-400" />
            {showRoutingHelp ? (
              <ChevronDown className="h-3.5 w-3.5 text-stone-400" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 text-stone-400" />
            )}
          </button>
          <button
            type="button"
            onClick={handleAddRoutingRule}
            disabled={libraries.length === 0}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-stone-700 bg-stone-800 px-2.5 py-1 text-xs font-medium text-stone-200 hover:bg-stone-700 disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5 text-amber-400" />
            Add Rule
          </button>
        </div>

        {showRoutingHelp && (
          <div
            id="smart-routing-help"
            className="mb-3 rounded-xl border border-stone-800 bg-stone-950/80 p-3 text-xs text-stone-300"
          >
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-stone-400">
              Auto-Routing Priority
            </p>
            <ol className="space-y-1.5">
              <li className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-2">
                <span className="inline-flex w-fit shrink-0 items-center rounded-md bg-violet-500/15 px-1.5 py-0.5 text-[11px] font-medium text-violet-300">
                  1. Inbox Subfolder
                </span>
                <span className="text-[11px] leading-relaxed text-stone-400">
                  Files placed in a library-named subfolder (e.g.{' '}
                  <span className="font-mono text-stone-200">inbox/Sci-Fi/...</span>).
                </span>
              </li>
              <li className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-2">
                <span className="inline-flex w-fit shrink-0 items-center rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[11px] font-medium text-amber-300">
                  2. Custom Rules
                </span>
                <span className="text-[11px] leading-relaxed text-stone-400">
                  Your rules below, checked from top to bottom.
                </span>
              </li>
              <li className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-2">
                <span className="inline-flex w-fit shrink-0 items-center rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[11px] font-medium text-emerald-300">
                  3. Existing Series
                </span>
                <span className="text-[11px] leading-relaxed text-stone-400">
                  Matches a series already in one of your libraries.
                </span>
              </li>
              <li className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-2">
                <span className="inline-flex w-fit shrink-0 items-center rounded-md bg-sky-500/15 px-1.5 py-0.5 text-[11px] font-medium text-sky-300">
                  4. Existing Author
                </span>
                <span className="text-[11px] leading-relaxed text-stone-400">
                  Matches an author already in one of your libraries.
                </span>
              </li>
              <li className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-2">
                <span className="inline-flex w-fit shrink-0 items-center rounded-md bg-teal-500/15 px-1.5 py-0.5 text-[11px] font-medium text-teal-300">
                  5. Genre Affinity
                </span>
                <span className="text-[11px] leading-relaxed text-stone-400">
                  For brand-new authors, compares genres &amp; tags across libraries (when 2+
                  libraries have books; distinctive genres weigh more).
                </span>
              </li>
              <li className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-2">
                <span className="inline-flex w-fit shrink-0 items-center rounded-md bg-stone-800 px-1.5 py-0.5 text-[11px] font-medium text-stone-400">
                  6. Default Library
                </span>
                <span className="text-[11px] leading-relaxed text-stone-400">
                  Fallback when none of the above match.
                </span>
              </li>
            </ol>
            <div className="mt-2.5 border-t border-stone-800/80 pt-2 text-[11px] leading-relaxed text-stone-400">
              Matching is{' '}
              <span className="font-medium text-stone-300">case- and punctuation-insensitive</span>.
              Custom rules match <span className="font-medium text-stone-300">substrings</span> and
              stop at the <span className="font-medium text-stone-300">first enabled match</span>.
            </div>
          </div>
        )}

        {routingRulesInput.length > 0 && (
          <div className="space-y-2">
            {routingRulesInput.map((rule, idx) => (
              <div
                key={rule.id}
                className="flex flex-wrap items-center gap-2 rounded-xl border border-stone-800 bg-stone-950/60 p-2"
              >
                <input
                  id={`inbox-rule-enabled-${rule.id}`}
                  name={`ruleEnabled-${idx}`}
                  aria-label={`Enable routing rule ${idx + 1}`}
                  type="checkbox"
                  checked={rule.enabled}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    onRoutingRulesChange((prev) =>
                      prev.map((r) => (r.id === rule.id ? { ...r, enabled: checked } : r))
                    );
                  }}
                  className="h-4 w-4 rounded border-stone-600 bg-stone-950 text-amber-500 focus:ring-amber-500"
                />

                <select
                  id={`inbox-rule-field-${rule.id}`}
                  name={`ruleField-${idx}`}
                  aria-label={`Routing rule ${idx + 1} field`}
                  value={rule.field}
                  onChange={(e) => {
                    const nextField = e.target.value as InboxRoutingRuleField;
                    onRoutingRulesChange((prev) =>
                      prev.map((r) => (r.id === rule.id ? { ...r, field: nextField } : r))
                    );
                  }}
                  className="rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1.5 text-xs text-stone-100 focus:border-amber-500 focus:outline-none"
                >
                  {ROUTING_RULE_FIELD_LABELS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>

                <span className="text-xs text-stone-500">contains</span>

                <ClearableInput
                  id={`inbox-rule-pattern-${rule.id}`}
                  name={`rulePattern-${idx}`}
                  aria-label={`Routing rule ${idx + 1} pattern`}
                  type="text"
                  clearSize="sm"
                  wrapperClassName="min-w-[160px] flex-1"
                  value={rule.pattern}
                  onChange={(e) => {
                    const nextPattern = e.target.value;
                    onRoutingRulesChange((prev) =>
                      prev.map((r) => (r.id === rule.id ? { ...r, pattern: nextPattern } : r))
                    );
                  }}
                  onClear={() => {
                    onRoutingRulesChange((prev) =>
                      prev.map((r) => (r.id === rule.id ? { ...r, pattern: '' } : r))
                    );
                  }}
                  placeholder="e.g. LitRPG, Ray Porter, Tor (case-insensitive)"
                  className="w-full rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1.5 text-xs text-stone-100 placeholder-stone-500 focus:border-amber-500 focus:outline-none"
                />

                <span className="text-xs text-stone-500">→</span>

                <select
                  id={`inbox-rule-library-${rule.id}`}
                  name={`ruleLibrary-${idx}`}
                  aria-label={`Routing rule ${idx + 1} target library`}
                  value={rule.libraryId}
                  onChange={(e) => {
                    const nextLib = e.target.value;
                    onRoutingRulesChange((prev) =>
                      prev.map((r) => (r.id === rule.id ? { ...r, libraryId: nextLib } : r))
                    );
                  }}
                  className="rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1.5 text-xs text-stone-100 focus:border-amber-500 focus:outline-none"
                >
                  {libraries.map((lib) => (
                    <option key={lib.id} value={lib.id}>
                      {lib.name}
                    </option>
                  ))}
                </select>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() => handleMoveRoutingRule(idx, -1)}
                    aria-label={`Move rule ${idx + 1} up`}
                    className="rounded-lg p-1 text-stone-400 hover:bg-stone-800 hover:text-stone-200 disabled:opacity-30"
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === routingRulesInput.length - 1}
                    onClick={() => handleMoveRoutingRule(idx, 1)}
                    aria-label={`Move rule ${idx + 1} down`}
                    className="rounded-lg p-1 text-stone-400 hover:bg-stone-800 hover:text-stone-200 disabled:opacity-30"
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onRoutingRulesChange((prev) => prev.filter((r) => r.id !== rule.id))
                    }
                    aria-label={`Delete rule ${idx + 1}`}
                    className="rounded-lg p-1 text-stone-400 hover:bg-rose-950/60 hover:text-rose-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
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
            Auto-run Audible Quick Match on scan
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
              id="inbox-write-sidecar"
              name="writeSidecar"
              type="checkbox"
              checked={writeSidecarInput}
              onChange={(e) => onWriteSidecarChange(e.target.checked)}
              className="h-4 w-4 rounded border-stone-600 bg-stone-950 text-amber-500 focus:ring-amber-500"
            />
            Write metadata.json & cover sidecar on import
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
          disabled={savingConfig}
          className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-4 py-2 text-sm font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-50"
        >
          {savingConfig && <Loader2 className="h-4 w-4 animate-spin" />}
          Save Settings
        </button>
      </div>
    </form>
  );
}
