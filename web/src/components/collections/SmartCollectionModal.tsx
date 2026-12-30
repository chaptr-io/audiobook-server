import {
  AlertCircle,
  BookOpen,
  Check,
  ChevronDown,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ApiError, api } from '../../lib/api';
import { useAppQuery, useAppQueryClient } from '../../lib/query-client';
import { queryKeys } from '../../lib/query-keys';
import type {
  CollectionSummary,
  SmartCollectionCondition,
  SmartCollectionOptions,
  SmartCollectionPreview,
  SmartCollectionRules,
} from '../../types/api';
import { ClearableInput } from '../ui/ClearableInput';
import { Modal } from '../ui/Modal';
import { Select, type SelectOption, type SelectOptionGroup } from '../ui/Select';
import {
  createDefaultCondition,
  isConditionComplete,
  SMART_FIELD_CONFIGS,
  SMART_FIELD_MAP,
  SMART_OPERATOR_LABELS,
  SMART_SORT_OPTIONS,
  SMART_STATUS_LABELS,
  type SmartField,
  type SmartOperator,
} from './smart-collection-format';
import {
  SMART_COLLECTION_TEMPLATES,
  type SmartCollectionTemplate,
} from './smart-collection-templates';

export interface SmartCollectionModalProps {
  isAdmin: boolean;
  editing?: CollectionSummary | null;
  initialDraft?: {
    name: string;
    description?: string | null;
    rules: SmartCollectionRules;
  } | null;
  onClose: () => void;
  onSaved?: (collectionId: string) => void;
}

const DEFAULT_RULES: SmartCollectionRules = {
  match: 'all',
  conditions: [createDefaultCondition('status')],
  sortBy: 'recently_added',
  limit: null,
  libraryId: null,
  libraryIds: null,
};

function getSelectedLibraryIds(rules: SmartCollectionRules): string[] {
  if (rules.libraryIds && rules.libraryIds.length > 0) return rules.libraryIds;
  if (rules.libraryId) return [rules.libraryId];
  return [];
}

function serializeSmartCollectionSnapshot(
  name: string,
  description: string,
  isShared: boolean,
  rules: SmartCollectionRules
): string {
  return JSON.stringify({
    name: name.trim(),
    description: description.trim(),
    isShared,
    rules: {
      match: rules.match ?? 'all',
      conditions: rules.conditions,
      sortBy: rules.sortBy ?? 'recently_added',
      limit: rules.limit ?? null,
      libraryIds: [...getSelectedLibraryIds(rules)].sort(),
      seriesMode: rules.seriesMode ?? 'all',
    },
  });
}

interface MultiValuePickerProps {
  id: string;
  values: string[];
  suggestions: string[];
  placeholder?: string;
  onChange: (next: string[]) => void;
}

function MultiValuePicker({
  id,
  values,
  suggestions,
  placeholder,
  onChange,
}: MultiValuePickerProps) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const lowerSelected = useMemo(() => new Set(values.map((v) => v.toLowerCase())), [values]);

  const filteredSuggestions = useMemo(() => {
    const q = query.trim().toLowerCase();
    return suggestions
      .filter((s) => !lowerSelected.has(s.toLowerCase()))
      .filter((s) => (!q ? true : s.toLowerCase().includes(q)))
      .slice(0, 12);
  }, [suggestions, lowerSelected, query]);

  const addValue = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    if (lowerSelected.has(trimmed.toLowerCase())) {
      setQuery('');
      return;
    }
    onChange([...values, trimmed]);
    setQuery('');
  };

  const removeValue = (target: string) => {
    onChange(values.filter((v) => v !== target));
  };

  return (
    <div ref={containerRef} className="relative w-full space-y-1.5">
      {values.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {values.map((val) => (
            <span
              key={val}
              className="inline-flex max-w-full items-center gap-1 rounded-lg border border-amber-500/30 bg-amber-500/15 px-2 py-0.5 text-xs font-medium text-amber-200"
            >
              <span className="truncate">{val}</span>
              <button
                type="button"
                onClick={() => removeValue(val)}
                aria-label={`Remove ${val}`}
                className="shrink-0 rounded text-amber-300/80 hover:text-amber-100"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
        </div>
      )}
      <ClearableInput
        id={id}
        name={id}
        type="text"
        value={query}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        onClear={() => setQuery('')}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            const firstMatch = filteredSuggestions[0];
            if (firstMatch && query.trim()) {
              addValue(firstMatch);
            } else if (query.trim()) {
              addValue(query);
            }
          }
        }}
        placeholder={values.length > 0 ? 'Add another…' : (placeholder ?? 'Type or pick…')}
        className="w-full rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-xs text-stone-100 placeholder:text-stone-500 focus:border-amber-500 focus:outline-none"
      />
      {open && (filteredSuggestions.length > 0 || query.trim().length > 0) && (
        <div className="absolute left-0 right-0 z-30 mt-1 max-h-44 overflow-y-auto rounded-xl border border-stone-700 bg-stone-900 py-1 shadow-xl">
          {filteredSuggestions.map((item) => (
            <button
              key={item}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                addValue(item);
              }}
              className="flex w-full items-center justify-between px-3 py-1.5 text-left text-xs text-stone-200 hover:bg-stone-800"
            >
              <span className="truncate">{item}</span>
              <Plus className="h-3 w-3 shrink-0 text-stone-500" />
            </button>
          ))}
          {query.trim().length > 0 &&
            !filteredSuggestions.some((s) => s.toLowerCase() === query.trim().toLowerCase()) &&
            !lowerSelected.has(query.trim().toLowerCase()) && (
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  addValue(query);
                }}
                className="flex w-full items-center gap-1.5 border-t border-stone-800 px-3 py-1.5 text-left text-xs text-amber-300 hover:bg-stone-800"
              >
                <Plus className="h-3 w-3 shrink-0" />
                <span className="truncate">Add &ldquo;{query.trim()}&rdquo;</span>
              </button>
            )}
        </div>
      )}
    </div>
  );
}

interface LibraryMultiSelectDropdownProps {
  id: string;
  libraries: Array<{ id: string; name: string }>;
  selectedIds: string[];
  onToggle: (libraryId: string) => void;
  onSelectAll: () => void;
}

function LibraryMultiSelectDropdown({
  id,
  libraries,
  selectedIds,
  onToggle,
  onSelectAll,
}: LibraryMultiSelectDropdownProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  const summaryLabel = useMemo(() => {
    if (selectedIds.length === 0) return 'All accessible libraries';
    const selectedNames = libraries
      .filter((lib) => selectedIds.includes(lib.id))
      .map((lib) => lib.name);
    if (selectedNames.length === 0) return `${selectedIds.length} selected`;
    if (selectedNames.length <= 2) return selectedNames.join(', ');
    return `${selectedNames.slice(0, 2).join(', ')} +${selectedNames.length - 2}`;
  }, [libraries, selectedIds]);

  return (
    <div ref={containerRef} className="relative">
      <button
        id={id}
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-2 rounded-xl border border-stone-700 bg-stone-950 px-3 py-2 text-left text-sm text-stone-100 transition hover:border-stone-600 focus:border-amber-500 focus:outline-none"
      >
        <span className="truncate">{summaryLabel}</span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-stone-400 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div
          role="listbox"
          aria-multiselectable="true"
          className="absolute left-0 right-0 z-30 mt-1.5 max-h-56 overflow-y-auto rounded-xl border border-stone-700 bg-stone-900 py-1 shadow-xl"
        >
          <button
            type="button"
            role="option"
            aria-selected={selectedIds.length === 0}
            onClick={onSelectAll}
            className={`flex w-full items-center gap-2.5 px-3 py-2 text-left text-xs transition ${
              selectedIds.length === 0
                ? 'bg-amber-500/12 font-medium text-amber-200'
                : 'text-stone-200 hover:bg-stone-800'
            }`}
          >
            <span
              className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                selectedIds.length === 0
                  ? 'border-amber-500 bg-amber-500 text-stone-950'
                  : 'border-stone-600 bg-stone-950'
              }`}
            >
              {selectedIds.length === 0 && <Check className="h-3 w-3 stroke-[2.5]" />}
            </span>
            <span className="truncate">All accessible libraries</span>
          </button>

          {libraries.length > 0 && <div className="my-1 border-t border-stone-800" />}

          {libraries.map((lib) => {
            const active = selectedIds.includes(lib.id);
            return (
              <button
                key={lib.id}
                type="button"
                role="option"
                aria-selected={active}
                onClick={() => onToggle(lib.id)}
                className={`flex w-full items-center gap-2.5 px-3 py-2 text-left text-xs transition ${
                  active
                    ? 'bg-amber-500/12 font-medium text-amber-200'
                    : 'text-stone-200 hover:bg-stone-800'
                }`}
              >
                <span
                  className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                    active
                      ? 'border-amber-500 bg-amber-500 text-stone-950'
                      : 'border-stone-600 bg-stone-950'
                  }`}
                >
                  {active && <Check className="h-3 w-3 stroke-[2.5]" />}
                </span>
                <span className="truncate">{lib.name}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

const FIELD_GROUPS = ['Listening', 'Metadata', 'Length & Dates', 'Ratings & Flags'] as const;

const MATCH_OPTIONS: ReadonlyArray<SelectOption<'all' | 'any'>> = [
  { value: 'all', label: 'ALL' },
  { value: 'any', label: 'ANY' },
];

const FIELD_OPTION_GROUPS: ReadonlyArray<SelectOptionGroup<SmartField>> = FIELD_GROUPS.map(
  (grp) => ({
    label: grp,
    options: SMART_FIELD_CONFIGS.filter((c) => c.group === grp).map((c) => ({
      value: c.field,
      label: c.label,
    })),
  })
);

const STATUS_OPTIONS: ReadonlyArray<SelectOption> = Object.entries(SMART_STATUS_LABELS).map(
  ([val, label]) => ({
    value: val,
    label: val === 'unfinished' ? 'Unfinished (Unread & In Progress)' : label,
  })
);

const BOOLEAN_OPTIONS: ReadonlyArray<SelectOption<'true' | 'false'>> = [
  { value: 'true', label: 'Yes' },
  { value: 'false', label: 'No' },
];

export function SmartCollectionModal({
  isAdmin,
  editing = null,
  initialDraft = null,
  onClose,
  onSaved,
}: SmartCollectionModalProps) {
  const formId = useId();
  const queryClient = useAppQueryClient();

  const [name, setName] = useState(editing?.name ?? initialDraft?.name ?? '');
  const [description, setDescription] = useState(
    editing?.description ?? initialDraft?.description ?? ''
  );
  const [isShared, setIsShared] = useState(editing?.isShared ?? false);
  const [rules, setRules] = useState<SmartCollectionRules>(
    editing?.smartRules ?? initialDraft?.rules ?? DEFAULT_RULES
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [preview, setPreview] = useState<SmartCollectionPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const optionsQuery = useAppQuery({
    queryKey: queryKeys.collections.smartOptions(),
    queryFn: ({ signal }) => api.getSmartCollectionOptions(signal),
    staleTime: 60_000,
  });
  const options: SmartCollectionOptions | undefined = optionsQuery.data;

  const allConditionsComplete = useMemo(
    () => rules.conditions.length > 0 && rules.conditions.every(isConditionComplete),
    [rules.conditions]
  );

  const initialSnapshot = useMemo(
    () =>
      editing
        ? serializeSmartCollectionSnapshot(
            editing.name ?? '',
            editing.description ?? '',
            editing.isShared ?? false,
            editing.smartRules ?? DEFAULT_RULES
          )
        : null,
    [editing]
  );

  const hasChanges = useMemo(() => {
    if (!editing || initialSnapshot === null) return true;
    return serializeSmartCollectionSnapshot(name, description, isShared, rules) !== initialSnapshot;
  }, [editing, initialSnapshot, name, description, isShared, rules]);

  // Debounced live preview whenever rules are complete
  useEffect(() => {
    if (!allConditionsComplete) {
      setPreview(null);
      setPreviewLoading(false);
      return;
    }

    const controller = new AbortController();
    setPreviewLoading(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await api.previewSmartCollection(rules, controller.signal);
        if (!controller.signal.aborted) {
          setPreview(res);
        }
      } catch {
        if (!controller.signal.aborted) {
          setPreview(null);
        }
      } finally {
        if (!controller.signal.aborted) {
          setPreviewLoading(false);
        }
      }
    }, 250);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [rules, allConditionsComplete]);

  const applyTemplate = (tpl: SmartCollectionTemplate) => {
    setName(tpl.name);
    setDescription(tpl.description);
    setRules({
      ...tpl.rules,
      conditions: tpl.rules.conditions.map((c) => ({
        ...c,
        values: c.values ? [...c.values] : undefined,
      })),
    });
    setError(null);
  };

  const updateCondition = (index: number, next: SmartCollectionCondition) => {
    setRules((prev) => ({
      ...prev,
      conditions: prev.conditions.map((c, i) => (i === index ? next : c)),
    }));
  };

  const handleFieldChange = (index: number, nextField: SmartField) => {
    updateCondition(index, createDefaultCondition(nextField));
  };

  const handleOperatorChange = (index: number, nextOp: SmartOperator) => {
    const current = rules.conditions[index];
    if (!current) return;
    const cfg = SMART_FIELD_MAP.get(current.field);
    const updated: SmartCollectionCondition = {
      field: current.field,
      operator: nextOp,
    };

    if (nextOp === 'is_empty' || nextOp === 'is_not_empty') {
      updateCondition(index, updated);
      return;
    }
    if (current.field === 'status') {
      updated.value = current.value ?? 'unfinished';
    } else if (cfg?.valueKind === 'boolean') {
      updated.boolValue = current.boolValue ?? true;
    } else if (nextOp === 'any_of' || nextOp === 'none_of') {
      updated.values = current.values ?? (current.value?.trim() ? [current.value.trim()] : []);
    } else if (nextOp === 'contains' || nextOp === 'not_contains') {
      updated.value = current.value ?? current.values?.[0] ?? '';
    } else if (nextOp === 'between') {
      const min = current.numberValue ?? (cfg?.valueKind === 'year' ? 2000 : 5);
      updated.numberValue = min;
      updated.numberValueMax =
        current.numberValueMax ?? (cfg?.valueKind === 'year' ? new Date().getFullYear() : min + 10);
    } else {
      updated.numberValue = current.numberValue ?? (cfg?.valueKind === 'days' ? 30 : 10);
    }

    updateCondition(index, updated);
  };

  const addCondition = () => {
    if (rules.conditions.length >= 25) return;
    const usedFields = new Set(rules.conditions.map((c) => c.field));
    const fallbackField: SmartField = !usedFields.has('genre')
      ? 'genre'
      : !usedFields.has('durationHours')
        ? 'durationHours'
        : 'narrator';
    setRules((prev) => ({
      ...prev,
      conditions: [...prev.conditions, createDefaultCondition(fallbackField)],
    }));
  };

  const removeCondition = (index: number) => {
    if (rules.conditions.length <= 1) return;
    setRules((prev) => ({
      ...prev,
      conditions: prev.conditions.filter((_, i) => i !== index),
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || !allConditionsComplete || saving || (editing && !hasChanges)) return;

    setSaving(true);
    setError(null);
    try {
      let savedId: string;
      if (editing) {
        await api.updateCollection(editing.id, {
          name: trimmed,
          description: description.trim() || null,
          ...(isAdmin ? { isShared } : {}),
          smartRules: rules,
        });
        savedId = editing.id;
      } else {
        const created = await api.createCollection({
          name: trimmed,
          description: description.trim() || null,
          isShared: isAdmin ? isShared : false,
          isSmart: true,
          smartRules: rules,
        });
        savedId = created.collection.id;
      }

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.collections.all }),
        queryClient.invalidateQueries({ queryKey: queryKeys.home.collections() }),
      ]);
      onSaved?.(savedId);
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to save smart collection');
    } finally {
      setSaving(false);
    }
  };

  const selectedLibraryIds = useMemo(() => getSelectedLibraryIds(rules), [rules]);

  const toggleLibraryId = (libId: string) => {
    setRules((prev) => {
      const current = getSelectedLibraryIds(prev);
      const next = current.includes(libId)
        ? current.filter((id) => id !== libId)
        : [...current, libId];
      return {
        ...prev,
        libraryId: null,
        libraryIds: next.length > 0 ? next : null,
      };
    });
  };

  const selectAllLibraries = () => {
    setRules((prev) => ({
      ...prev,
      libraryId: null,
      libraryIds: null,
    }));
  };

  const showTemplates = !editing && !initialDraft;

  return (
    <Modal
      variant="sheet"
      onClose={onClose}
      disableClose={saving}
      ariaLabel={editing ? 'Edit Smart Collection' : 'New Smart Collection'}
      panelClassName="max-w-2xl rounded-t-2xl sm:rounded-2xl border border-stone-800 bg-stone-900 shadow-2xl"
    >
      <div className="flex shrink-0 items-center justify-between border-b border-stone-800 px-5 py-4">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-amber-400" />
          <h2 className="text-base font-semibold text-stone-100">
            {editing ? 'Edit Smart Collection' : 'New Smart Collection'}
          </h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          disabled={saving}
          aria-label="Close"
          className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-800 hover:text-stone-200 disabled:opacity-50"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {error && (
            <div className="flex items-center gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Starter Templates */}
          {showTemplates && (
            <div className="space-y-2">
              <div className="text-xs font-medium text-stone-300">Quick Templates</div>
              <div className="flex flex-wrap gap-1.5">
                {SMART_COLLECTION_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => applyTemplate(tpl)}
                    className="inline-flex items-center gap-1.5 rounded-full border border-stone-700/80 bg-stone-950/70 px-2.5 py-1 text-xs text-stone-200 transition hover:border-amber-500/50 hover:bg-amber-500/10 hover:text-amber-200"
                    title={tpl.description}
                  >
                    <Sparkles className="h-3 w-3 text-amber-400" />
                    <span>{tpl.name}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Name & Library Scope */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label
                htmlFor={`${formId}-name`}
                className="block text-xs font-medium text-stone-300"
              >
                Name
              </label>
              <ClearableInput
                id={`${formId}-name`}
                name="name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                onClear={() => setName('')}
                placeholder="e.g. Unfinished Sci-Fi under 12h"
                maxLength={120}
                required
                className="w-full rounded-xl border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100 placeholder:text-stone-500 focus:border-amber-500 focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor={`${formId}-libraries`}
                className="block text-xs font-medium text-stone-300"
              >
                Library Scope
              </label>
              <LibraryMultiSelectDropdown
                id={`${formId}-libraries`}
                libraries={options?.libraries ?? []}
                selectedIds={selectedLibraryIds}
                onToggle={toggleLibraryId}
                onSelectAll={selectAllLibraries}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor={`${formId}-description`}
              className="block text-xs font-medium text-stone-300"
            >
              Description (optional)
            </label>
            <textarea
              id={`${formId}-description`}
              name="description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={2}
              maxLength={1000}
              placeholder="Optional notes about this dynamic shelf…"
              className="w-full rounded-xl border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100 placeholder:text-stone-500 focus:border-amber-500 focus:outline-none"
            />
          </div>

          {/* Rules Section */}
          <div className="space-y-3 rounded-xl border border-stone-800 bg-stone-950/60 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs text-stone-300">
                <span>Match</span>
                <Select
                  id={`${formId}-match`}
                  ariaLabel="Match mode"
                  value={rules.match ?? 'all'}
                  onChange={(val) =>
                    setRules((prev) => ({
                      ...prev,
                      match: val,
                    }))
                  }
                  options={MATCH_OPTIONS}
                  size="xs"
                  variant="surface"
                  className="w-20"
                  triggerClassName="font-semibold text-amber-300"
                />
                <span>of these rules:</span>
              </div>

              <button
                type="button"
                onClick={addCondition}
                disabled={rules.conditions.length >= 25}
                className="inline-flex items-center gap-1 rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1 text-xs font-medium text-stone-200 hover:border-amber-500/50 hover:text-amber-200 disabled:opacity-40"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Rule
              </button>
            </div>

            <div className="space-y-2.5">
              {rules.conditions.map((cond, idx) => {
                const cfg = SMART_FIELD_MAP.get(cond.field) ?? SMART_FIELD_CONFIGS[0]!;
                const suggestions = cfg.optionsKey && options ? options[cfg.optionsKey] : [];
                const hideValue = cond.operator === 'is_empty' || cond.operator === 'is_not_empty';

                return (
                  <div
                    key={`${idx}-${cond.field}`}
                    className="rounded-xl border border-stone-800/90 bg-stone-900/70 p-2.5"
                  >
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
                      {/* Field */}
                      <Select
                        id={`${formId}-field-${idx}`}
                        ariaLabel={`Rule ${idx + 1} field`}
                        value={cond.field}
                        onChange={(val) => handleFieldChange(idx, val)}
                        options={FIELD_OPTION_GROUPS}
                        size="sm"
                        className="w-full sm:w-40 sm:shrink-0"
                      />

                      {/* Operator */}
                      <Select
                        id={`${formId}-op-${idx}`}
                        ariaLabel={`Rule ${idx + 1} operator`}
                        value={cond.operator}
                        onChange={(val) => handleOperatorChange(idx, val)}
                        options={cfg.operators.map((op) => ({
                          value: op,
                          label: SMART_OPERATOR_LABELS[op],
                        }))}
                        size="sm"
                        className="w-full sm:w-36 sm:shrink-0"
                      />

                      {/* Value Editor */}
                      <div className="min-w-0 flex-1">
                        {hideValue ? (
                          <div className="py-1.5 text-xs italic text-stone-500">
                            No value needed
                          </div>
                        ) : cond.field === 'status' ? (
                          <Select
                            id={`${formId}-val-${idx}`}
                            ariaLabel={`Rule ${idx + 1} status`}
                            value={cond.value ?? 'unfinished'}
                            onChange={(val) => updateCondition(idx, { ...cond, value: val })}
                            options={STATUS_OPTIONS}
                            size="sm"
                            className="w-full"
                          />
                        ) : cfg.valueKind === 'boolean' ? (
                          <Select
                            id={`${formId}-bool-${idx}`}
                            ariaLabel={`Rule ${idx + 1} value`}
                            value={cond.boolValue ? 'true' : 'false'}
                            onChange={(val) =>
                              updateCondition(idx, {
                                ...cond,
                                boolValue: val === 'true',
                              })
                            }
                            options={BOOLEAN_OPTIONS}
                            size="sm"
                            className="w-full"
                          />
                        ) : cond.operator === 'any_of' || cond.operator === 'none_of' ? (
                          <MultiValuePicker
                            id={`${formId}-multi-${idx}`}
                            values={cond.values ?? []}
                            suggestions={suggestions}
                            placeholder={cfg.placeholder}
                            onChange={(vals) => updateCondition(idx, { ...cond, values: vals })}
                          />
                        ) : cond.operator === 'contains' || cond.operator === 'not_contains' ? (
                          <ClearableInput
                            id={`${formId}-text-${idx}`}
                            name={`text-${idx}`}
                            type="text"
                            value={cond.value ?? ''}
                            onChange={(e) =>
                              updateCondition(idx, { ...cond, value: e.target.value })
                            }
                            onClear={() => updateCondition(idx, { ...cond, value: '' })}
                            placeholder={cfg.placeholder ?? 'Enter text…'}
                            className="w-full rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-xs text-stone-100 placeholder:text-stone-500 focus:border-amber-500 focus:outline-none"
                          />
                        ) : cond.operator === 'between' ? (
                          <div className="flex items-center gap-1.5">
                            <input
                              id={`${formId}-min-${idx}`}
                              name={`min-${idx}`}
                              type="number"
                              min={cfg.valueKind === 'rating' ? 0 : undefined}
                              max={cfg.valueKind === 'rating' ? 5 : undefined}
                              step={
                                cfg.valueKind === 'rating'
                                  ? '0.1'
                                  : cond.field === 'durationHours'
                                    ? '0.5'
                                    : '1'
                              }
                              value={cond.numberValue ?? ''}
                              onChange={(e) =>
                                updateCondition(idx, {
                                  ...cond,
                                  numberValue:
                                    e.target.value === '' ? undefined : Number(e.target.value),
                                })
                              }
                              placeholder="Min"
                              className="w-full rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-xs text-stone-100 focus:border-amber-500 focus:outline-none"
                            />
                            <span className="text-xs text-stone-500">to</span>
                            <input
                              id={`${formId}-max-${idx}`}
                              name={`max-${idx}`}
                              type="number"
                              min={cfg.valueKind === 'rating' ? 0 : undefined}
                              max={cfg.valueKind === 'rating' ? 5 : undefined}
                              step={
                                cfg.valueKind === 'rating'
                                  ? '0.1'
                                  : cond.field === 'durationHours'
                                    ? '0.5'
                                    : '1'
                              }
                              value={cond.numberValueMax ?? ''}
                              onChange={(e) =>
                                updateCondition(idx, {
                                  ...cond,
                                  numberValueMax:
                                    e.target.value === '' ? undefined : Number(e.target.value),
                                })
                              }
                              placeholder="Max"
                              className="w-full rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-xs text-stone-100 focus:border-amber-500 focus:outline-none"
                            />
                            {cfg.unit && (
                              <span className="shrink-0 text-xs text-stone-400">{cfg.unit}</span>
                            )}
                          </div>
                        ) : (
                          <div className="flex items-center gap-1.5">
                            <input
                              id={`${formId}-num-${idx}`}
                              name={`num-${idx}`}
                              type="number"
                              min={
                                cfg.valueKind === 'days'
                                  ? 1
                                  : cfg.valueKind === 'rating'
                                    ? 0
                                    : undefined
                              }
                              max={cfg.valueKind === 'rating' ? 5 : undefined}
                              step={
                                cfg.valueKind === 'rating'
                                  ? '0.1'
                                  : cond.field === 'durationHours' || cond.field === 'seriesIndex'
                                    ? '0.5'
                                    : '1'
                              }
                              value={cond.numberValue ?? ''}
                              onChange={(e) =>
                                updateCondition(idx, {
                                  ...cond,
                                  numberValue:
                                    e.target.value === '' ? undefined : Number(e.target.value),
                                })
                              }
                              placeholder={cfg.placeholder}
                              className="w-full rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-xs text-stone-100 focus:border-amber-500 focus:outline-none"
                            />
                            {cfg.unit && (
                              <span className="shrink-0 text-xs text-stone-400">{cfg.unit}</span>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Remove button */}
                      {rules.conditions.length > 1 && (
                        <button
                          type="button"
                          onClick={() => removeCondition(idx)}
                          aria-label={`Remove rule ${idx + 1}`}
                          className="self-end rounded-lg p-1.5 text-stone-500 hover:bg-stone-800 hover:text-red-400 sm:self-auto"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Sort & Limit */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label
                htmlFor={`${formId}-sort`}
                className="block text-xs font-medium text-stone-300"
              >
                Sort Order
              </label>
              <Select
                id={`${formId}-sort`}
                ariaLabel="Sort Order"
                value={rules.sortBy ?? 'recently_added'}
                onChange={(val) =>
                  setRules((prev) => ({
                    ...prev,
                    sortBy: val,
                  }))
                }
                options={SMART_SORT_OPTIONS}
                size="md"
                className="w-full"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor={`${formId}-limit`}
                className="block text-xs font-medium text-stone-300"
              >
                Max Books (optional)
              </label>
              <input
                id={`${formId}-limit`}
                name="limit"
                type="number"
                min={1}
                max={500}
                value={rules.limit ?? ''}
                onChange={(e) => {
                  const val = e.target.value.trim();
                  if (!val) {
                    setRules((prev) => ({ ...prev, limit: null }));
                    return;
                  }
                  const parsed = Math.max(1, Math.min(500, Math.floor(Number(val))));
                  if (Number.isFinite(parsed)) {
                    setRules((prev) => ({ ...prev, limit: parsed }));
                  }
                }}
                placeholder="No limit"
                className="w-full rounded-xl border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100 placeholder:text-stone-500 focus:border-amber-500 focus:outline-none"
              />
            </div>
          </div>

          {/* Series Gating Toggle */}
          <label
            htmlFor={`${formId}-next-in-series`}
            className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-stone-800 bg-stone-950/60 px-3 py-2.5 text-xs text-stone-300"
          >
            <input
              id={`${formId}-next-in-series`}
              name="nextInSeries"
              type="checkbox"
              checked={rules.seriesMode === 'next_in_series'}
              onChange={(e) =>
                setRules((prev) => ({
                  ...prev,
                  seriesMode: e.target.checked ? 'next_in_series' : 'all',
                }))
              }
              className="mt-0.5 h-4 w-4 rounded border-stone-600 bg-stone-900 text-amber-500 focus:ring-amber-500"
            />
            <span>
              <span className="font-medium text-stone-200">One per series (next unread only)</span>
              <span className="block text-stone-400">
                Only include the earliest unfinished book in a series when all earlier books are in
                your library and finished. Standalone books are unaffected.
              </span>
            </span>
          </label>

          {/* Admin Share Toggle */}
          {isAdmin && (
            <label
              htmlFor={`${formId}-shared`}
              className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-stone-800 bg-stone-950/60 px-3 py-2.5 text-xs text-stone-300"
            >
              <input
                id={`${formId}-shared`}
                name="isShared"
                type="checkbox"
                checked={isShared}
                onChange={(e) => setIsShared(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-stone-600 bg-stone-900 text-amber-500 focus:ring-amber-500"
              />
              <span>
                <span className="font-medium text-stone-200">Share with all users</span>
                <span className="block text-stone-400">
                  Evaluates dynamically per viewer (each user sees their own listening status,
                  ratings, and accessible libraries).
                </span>
              </span>
            </label>
          )}

          {/* Live Match Preview */}
          <div className="rounded-xl border border-stone-800 bg-stone-950/70 p-3">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-medium text-stone-300">Live Preview</span>
              {previewLoading ? (
                <span className="inline-flex items-center gap-1.5 text-stone-400">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" />
                  Evaluating…
                </span>
              ) : !allConditionsComplete ? (
                <span className="text-stone-500">Complete all rules to preview matches</span>
              ) : preview ? (
                <span className="font-semibold text-amber-300">
                  Matches {preview.bookCount} {preview.bookCount === 1 ? 'book' : 'books'}
                </span>
              ) : null}
            </div>

            {preview && preview.previewBooks.length > 0 && (
              <div className="mt-2.5 flex gap-2 overflow-x-auto pb-1">
                {preview.previewBooks.slice(0, 8).map((book) => (
                  <div
                    key={book.id}
                    className="w-12 shrink-0"
                    title={`${book.title}${book.author ? ` — ${book.author}` : ''}`}
                  >
                    <div className="aspect-square w-12 overflow-hidden rounded-lg border border-stone-800 bg-stone-900">
                      {book.coverUrl ? (
                        <img
                          src={book.coverUrl}
                          alt={book.title}
                          className="h-full w-full object-cover"
                          loading="lazy"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-stone-600">
                          <BookOpen className="h-4 w-4" />
                        </div>
                      )}
                    </div>
                  </div>
                ))}
                {preview.bookCount > 8 && (
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg border border-stone-800 bg-stone-900 text-[11px] font-medium text-stone-400">
                    +{preview.bookCount - 8}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="flex shrink-0 justify-end gap-2 border-t border-stone-800 px-5 py-3.5">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="rounded-xl border border-stone-700 px-4 py-2 text-xs font-medium text-stone-300 hover:bg-stone-800 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={
              !name.trim() || !allConditionsComplete || saving || (Boolean(editing) && !hasChanges)
            }
            className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {editing ? 'Save Smart Collection' : 'Create Smart Collection'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
