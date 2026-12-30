import { AlertCircle, Loader2, RefreshCw, X } from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { ApiError } from '../../lib/api/client';
import { inboxApi } from '../../lib/api/inbox';
import { areRoutingRulesEqual } from '../../lib/form-dirty';
import type { InboxRoutingRule, LibrarySummary } from '../../types/api';
import { Modal } from '../ui/Modal';
import {
  type SmartRoutingContext,
  SmartRoutingRulesEditor,
  sanitizeRoutingRules,
} from './SmartRoutingRulesEditor';

export interface SmartRoutingRulesModalProps {
  libraries: LibrarySummary[];
  context?: SmartRoutingContext;
  onClose: () => void;
  onSaved?: (rules: InboxRoutingRule[]) => void;
}

export function SmartRoutingRulesModal({
  libraries,
  context = 'discovery',
  onClose,
  onSaved,
}: SmartRoutingRulesModalProps) {
  const [rules, setRules] = useState<InboxRoutingRule[]>([]);
  const [initialRules, setInitialRules] = useState<InboxRoutingRule[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const hasChanges = useMemo(
    () => !areRoutingRulesEqual(rules, initialRules),
    [rules, initialRules]
  );

  const loadRules = useCallback(async (isCancelled?: () => boolean) => {
    setLoading(true);
    setLoadError(null);
    try {
      const cfg = await inboxApi.getInboxConfig();
      if (isCancelled?.()) return;
      const loadedRules = cfg.routingRules ?? [];
      setRules(loadedRules);
      setInitialRules(loadedRules);
    } catch (err) {
      if (isCancelled?.()) return;
      setLoadError(err instanceof ApiError ? err.message : 'Failed to load routing rules');
    } finally {
      if (!isCancelled?.()) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void loadRules(() => cancelled);
    return () => {
      cancelled = true;
    };
  }, [loadRules]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (loading || saving || loadError || !hasChanges) return;
    setSaving(true);
    setSaveError(null);
    try {
      const sanitized = sanitizeRoutingRules(rules);
      const updated = await inboxApi.updateInboxConfig({ routingRules: sanitized });
      const savedRules = updated.routingRules ?? sanitized;
      setRules(savedRules);
      setInitialRules(savedRules);
      onSaved?.(savedRules);
      onClose();
    } catch (err) {
      setSaveError(err instanceof ApiError ? err.message : 'Failed to save routing rules');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      onClose={onClose}
      disableClose={saving}
      closeOnBackdropClick={false}
      ariaLabelledBy="smart-routing-modal-title"
      panelClassName="max-w-3xl rounded-2xl border border-stone-800 bg-stone-900 shadow-2xl"
    >
      <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-stone-800 px-5 py-4">
          <div className="min-w-0">
            <h2 id="smart-routing-modal-title" className="text-base font-semibold text-stone-100">
              Smart Routing Rules
            </h2>
            <p className="mt-0.5 text-xs text-stone-400">
              Shared across Add New auto-library suggestions and Inbox imports.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label="Close routing rules"
            className="rounded-lg p-1 text-stone-400 transition hover:bg-stone-800 hover:text-stone-200 disabled:opacity-40"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {saveError && (
            <div className="mb-4 flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-950/40 px-3.5 py-2.5 text-sm text-rose-200">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
              <span>{saveError}</span>
            </div>
          )}

          {loading ? (
            <div className="flex items-center justify-center gap-2 py-10 text-sm text-stone-400">
              <Loader2 className="h-4 w-4 animate-spin text-amber-400" aria-hidden="true" />
              <span>Loading routing rules…</span>
            </div>
          ) : loadError ? (
            <div className="flex flex-col items-start gap-3 rounded-xl border border-rose-500/40 bg-rose-950/40 px-4 py-3 text-sm text-rose-200">
              <div className="flex items-start gap-2">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
                <span>{loadError}</span>
              </div>
              <button
                type="button"
                onClick={() => void loadRules()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 bg-stone-800 px-3 py-1.5 text-xs font-medium text-stone-200 transition hover:bg-stone-700"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Retry
              </button>
            </div>
          ) : (
            <SmartRoutingRulesEditor
              rules={rules}
              libraries={libraries}
              onChange={setRules}
              context={context}
              idPrefix="modal-routing-rule"
              showEmptyHint
              disabled={saving}
            />
          )}
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-stone-800 px-5 py-3.5">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="rounded-xl border border-stone-700 bg-stone-800 px-3.5 py-2 text-xs font-semibold text-stone-200 transition hover:bg-stone-700 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={loading || Boolean(loadError) || saving || !hasChanges}
            className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
            <span>{saving ? 'Saving…' : 'Save Rules'}</span>
          </button>
        </div>
      </form>
    </Modal>
  );
}
