import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Info, Plus, Trash2 } from 'lucide-react';
import { type Dispatch, type SetStateAction, useState } from 'react';
import { ROUTING_RULE_FIELD_LABELS } from '../../lib/inbox-helpers';
import type { InboxRoutingRule, InboxRoutingRuleField, LibrarySummary } from '../../types/api';
import { ClearableInput } from '../ui/ClearableInput';
import { Select } from '../ui/Select';

export type SmartRoutingContext = 'inbox' | 'discovery';

export interface SmartRoutingRulesEditorProps {
  rules: InboxRoutingRule[];
  libraries: LibrarySummary[];
  onChange: Dispatch<SetStateAction<InboxRoutingRule[]>>;
  context?: SmartRoutingContext;
  idPrefix?: string;
  showEmptyHint?: boolean;
  disabled?: boolean;
}

export function sanitizeRoutingRules(rules: InboxRoutingRule[]): InboxRoutingRule[] {
  return rules
    .map((r) => ({ ...r, pattern: r.pattern.trim() }))
    .filter((r) => r.pattern.length > 0 && r.libraryId.length > 0);
}

export function SmartRoutingRulesEditor({
  rules,
  libraries,
  onChange,
  context = 'inbox',
  idPrefix = 'routing-rule',
  showEmptyHint = false,
  disabled = false,
}: SmartRoutingRulesEditorProps) {
  const [showRoutingHelp, setShowRoutingHelp] = useState(false);

  const handleAddRule = () => {
    const firstLibId = libraries[0]?.id ?? '';
    if (!firstLibId || disabled) return;
    const id =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `rule-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    onChange((prev) => [
      ...prev,
      { id, libraryId: firstLibId, field: 'genre', pattern: '', enabled: true },
    ]);
  };

  const handleMoveRule = (index: number, delta: -1 | 1) => {
    if (disabled) return;
    onChange((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      if (moved) next.splice(target, 0, moved);
      return next;
    });
  };

  const helpId = `${idPrefix}-smart-routing-help`;
  const isDiscovery = context === 'discovery';

  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setShowRoutingHelp((v) => !v)}
          aria-expanded={showRoutingHelp}
          aria-controls={helpId}
          className="inline-flex items-center gap-1.5 rounded-lg py-0.5 text-left text-xs font-semibold uppercase tracking-wider text-stone-300 transition hover:text-stone-100 focus:outline-none focus:ring-1 focus:ring-amber-400/60"
        >
          <span>Smart Routing Rules</span>
          <Info className="h-3.5 w-3.5 text-stone-400" aria-hidden="true" />
          {showRoutingHelp ? (
            <ChevronDown className="h-3.5 w-3.5 text-stone-400" aria-hidden="true" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 text-stone-400" aria-hidden="true" />
          )}
        </button>
        <button
          type="button"
          onClick={handleAddRule}
          disabled={disabled || libraries.length === 0}
          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-stone-700 bg-stone-800 px-2.5 py-1 text-xs font-medium text-stone-200 hover:bg-stone-700 disabled:opacity-50"
        >
          <Plus className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
          Add Rule
        </button>
      </div>

      {showRoutingHelp && (
        <div
          id={helpId}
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
                {isDiscovery ? (
                  <>
                    Inbox imports only: files placed in a library-named subfolder (e.g.{' '}
                    <span className="font-mono text-stone-200">inbox/Sci-Fi/...</span>).
                  </>
                ) : (
                  <>
                    Files placed in a library-named subfolder (e.g.{' '}
                    <span className="font-mono text-stone-200">inbox/Sci-Fi/...</span>).
                  </>
                )}
              </span>
            </li>
            <li className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-2">
              <span className="inline-flex w-fit shrink-0 items-center rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[11px] font-medium text-emerald-300">
                2. Existing Series
              </span>
              <span className="text-[11px] leading-relaxed text-stone-400">
                Matches a series already in one of your libraries.
              </span>
            </li>
            <li className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-2">
              <span className="inline-flex w-fit shrink-0 items-center rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[11px] font-medium text-amber-300">
                3. Custom Rules
              </span>
              <span className="text-[11px] leading-relaxed text-stone-400">
                Your rules below, checked from top to bottom (shared by Inbox and Add New).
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
                {isDiscovery
                  ? 'Fallback to your active or first library when none of the above match.'
                  : 'Fallback when none of the above match.'}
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

      {rules.length === 0 && showEmptyHint && (
        <div className="rounded-xl border border-dashed border-stone-800 bg-stone-950/40 px-4 py-5 text-center text-xs text-stone-400">
          No custom routing rules yet. Click{' '}
          <span className="font-medium text-stone-200">Add Rule</span> to route matching genres,
          authors, narrators, or keywords to a specific library.
        </div>
      )}

      {rules.length > 0 && (
        <div className="space-y-2">
          {rules.map((rule, idx) => (
            <div
              key={rule.id}
              className="flex flex-wrap items-center gap-2 rounded-xl border border-stone-800 bg-stone-950/60 p-2"
            >
              <input
                id={`${idPrefix}-enabled-${rule.id}`}
                name={`ruleEnabled-${idx}`}
                aria-label={`Enable routing rule ${idx + 1}`}
                type="checkbox"
                disabled={disabled}
                checked={rule.enabled}
                onChange={(e) => {
                  const checked = e.target.checked;
                  onChange((prev) =>
                    prev.map((r) => (r.id === rule.id ? { ...r, enabled: checked } : r))
                  );
                }}
                className="h-4 w-4 rounded border-stone-600 bg-stone-950 text-amber-500 focus:ring-amber-500 disabled:opacity-50"
              />

              <Select
                id={`${idPrefix}-field-${rule.id}`}
                ariaLabel={`Routing rule ${idx + 1} field`}
                value={rule.field}
                disabled={disabled}
                onChange={(v) => {
                  const nextField = v as InboxRoutingRuleField;
                  onChange((prev) =>
                    prev.map((r) => (r.id === rule.id ? { ...r, field: nextField } : r))
                  );
                }}
                variant="surface"
                triggerClassName="border-stone-700"
                options={ROUTING_RULE_FIELD_LABELS}
              />

              <span className="text-xs text-stone-500">contains</span>

              <ClearableInput
                id={`${idPrefix}-pattern-${rule.id}`}
                name={`rulePattern-${idx}`}
                aria-label={`Routing rule ${idx + 1} pattern`}
                type="text"
                disabled={disabled}
                value={rule.pattern}
                onChange={(e) => {
                  const nextPattern = e.target.value;
                  onChange((prev) =>
                    prev.map((r) => (r.id === rule.id ? { ...r, pattern: nextPattern } : r))
                  );
                }}
                onClear={() => {
                  onChange((prev) =>
                    prev.map((r) => (r.id === rule.id ? { ...r, pattern: '' } : r))
                  );
                }}
                clearLabel={`Clear routing rule ${idx + 1} pattern`}
                clearSize="sm"
                wrapperClassName="min-w-[160px] flex-1"
                placeholder="e.g. LitRPG, Ray Porter, Tor (case-insensitive)"
                className="w-full rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1.5 text-xs text-stone-100 placeholder-stone-500 focus:border-amber-500 focus:outline-none disabled:opacity-50"
              />

              <span className="text-xs text-stone-500">→</span>

              <Select
                id={`${idPrefix}-library-${rule.id}`}
                ariaLabel={`Routing rule ${idx + 1} target library`}
                value={rule.libraryId}
                disabled={disabled}
                onChange={(nextLib) => {
                  onChange((prev) =>
                    prev.map((r) => (r.id === rule.id ? { ...r, libraryId: nextLib } : r))
                  );
                }}
                variant="surface"
                triggerClassName="border-stone-700"
                options={libraries.map((lib) => ({ value: lib.id, label: lib.name }))}
              />

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={disabled || idx === 0}
                  onClick={() => handleMoveRule(idx, -1)}
                  aria-label={`Move rule ${idx + 1} up`}
                  className="rounded-lg p-1 text-stone-400 hover:bg-stone-800 hover:text-stone-200 disabled:opacity-30"
                >
                  <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  disabled={disabled || idx === rules.length - 1}
                  onClick={() => handleMoveRule(idx, 1)}
                  aria-label={`Move rule ${idx + 1} down`}
                  className="rounded-lg p-1 text-stone-400 hover:bg-stone-800 hover:text-stone-200 disabled:opacity-30"
                >
                  <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onChange((prev) => prev.filter((r) => r.id !== rule.id))}
                  aria-label={`Delete rule ${idx + 1}`}
                  className="rounded-lg p-1 text-stone-400 hover:bg-rose-950/60 hover:text-rose-300 disabled:opacity-30"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
