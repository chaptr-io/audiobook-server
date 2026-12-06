import { AlertCircle, Filter, Loader2, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { api, ApiError } from '../../lib/api';
import { normalizeDistinctTitleFiltersClient } from '../../lib/organizer-preview';
import { useModalBackHandler } from '../../lib/useModalBackHandler';
import {
  DistinctTitleFiltersEditor,
  type DistinctTitleTestSample,
} from '../admin/DistinctTitleFiltersEditor';
import type { DistinctTitleFilters, LibrarySummary } from '../../types/api';

interface SmartTitleFiltersModalProps {
  library: LibrarySummary;
  initialTestSample?: DistinctTitleTestSample;
  onClose: () => void;
  onSaved: (updated: LibrarySummary) => void;
}

export function SmartTitleFiltersModal({
  library,
  initialTestSample,
  onClose,
  onSaved,
}: SmartTitleFiltersModalProps) {
  const savedFilters = useMemo(
    () => normalizeDistinctTitleFiltersClient(library.organization?.distinctTitleFilters),
    [library.organization?.distinctTitleFilters]
  );

  const [draftFilters, setDraftFilters] = useState<DistinctTitleFilters>(savedFilters);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useModalBackHandler(onClose, { canClose: () => !saving });

  const normalizedDraft = useMemo(
    () => normalizeDistinctTitleFiltersClient(draftFilters),
    [draftFilters]
  );

  const isDirty = useMemo(
    () => JSON.stringify(normalizedDraft) !== JSON.stringify(savedFilters),
    [normalizedDraft, savedFilters]
  );

  const activeCount =
    normalizedDraft.ignoredPhrases.length + normalizedDraft.extraGenreKeywords.length;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, saving]);

  const handleSave = async () => {
    if (saving || !isDirty) return;
    setSaving(true);
    setError(null);
    try {
      const updated = await api.updateLibrary(library.id, {
        organization: {
          distinctTitleFilters: normalizedDraft,
        },
      });
      onSaved(updated);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to save smart title filters');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      onClick={(e) => {
        e.stopPropagation();
        if (!saving) onClose();
      }}
    >
      <div
        className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-stone-800 bg-stone-950 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-stone-800 px-5 py-4">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/30">
              <Filter className="h-4.5 w-4.5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-base font-semibold text-stone-100">Smart Title Filters</h2>
                <span className="rounded-full bg-stone-800 px-2 py-0.5 text-[10px] font-medium text-stone-400">
                  {activeCount} active
                </span>
              </div>
              <p className="truncate text-xs text-stone-400" title={`Library: ${library.name}`}>
                Library: {library.name}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="Close smart title filters"
            className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-800 hover:text-stone-100 disabled:opacity-50"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {error && (
            <div className="mb-4 flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-300">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <DistinctTitleFiltersEditor
            value={draftFilters}
            onChange={setDraftFilters}
            initialTestSample={initialTestSample}
          />
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-stone-800 bg-stone-950/80 px-5 py-3.5">
          <p className="text-[11px] text-stone-500">
            Applies to <code className="text-stone-400">{'{distinct_title}'}</code> across this
            library and refreshes the preview.
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="rounded-xl border border-stone-700 bg-stone-900 px-4 py-2 text-xs font-medium text-stone-300 transition hover:bg-stone-800 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving || !isDirty}
              onClick={() => void handleSave()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-45"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {saving ? 'Saving…' : 'Save Filters'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
