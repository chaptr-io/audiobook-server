import {
  ArrowDown,
  ArrowUp,
  Check,
  ExternalLink,
  GripVertical,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { type FormEvent, type PointerEvent, useId, useMemo, useRef, useState } from 'react';
import {
  AUDIBLE_REGION_TLD,
  buildCustomSearchUrl,
  getCustomSearchHost,
  isDefaultSearchLinksLayout,
  isSearchLinkPresetId,
  isValidCustomSearchUrlTemplate,
  makeCustomSearchLinkLayoutId,
  MAX_CUSTOM_SEARCH_LINKS,
  normalizeCustomSearchLinks,
  parseCustomSearchLinkLayoutId,
  readStoredAudibleRegion,
  resolveSearchLinksLayout,
  SEARCH_LINK_PRESETS,
  type SearchLinkPresetMeta,
  syncCustomLinksOrderWithLayout,
} from '../../lib/external-links';
import type { CustomSearchLink, SearchLinkLayoutItem } from '../../types/api';
import { EXTERNAL_LINK_SITE_VISUALS } from '../library/external-link-visuals';
import { SettingsPanel } from '../settings/SettingsPanel';
import { ClearableInput } from '../ui/ClearableInput';

const PLACEHOLDER_TOKENS = [
  { token: '{title}', hint: 'Book title' },
  { token: '{author}', hint: 'Primary author' },
  { token: '{author_first}', hint: 'Primary author first name' },
  { token: '{author_last}', hint: 'Primary author last name' },
  { token: '{series}', hint: 'Series name' },
  { token: '{sequence}', hint: 'Series book number' },
] as const;

const SAMPLE_PREVIEW_PARAMS = {
  title: 'The Way of Kings',
  author: 'Brandon Sanderson',
  series: 'The Stormlight Archive',
  sequence: '1',
};

const PRESET_META_MAP = new Map<string, SearchLinkPresetMeta>(
  SEARCH_LINK_PRESETS.map((preset) => [preset.id, preset])
);

function generateCustomLinkId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().slice(0, 12);
  }
  return `link-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export interface SearchLinksPatch {
  customSearchLinks?: CustomSearchLink[];
  searchLinksLayout?: SearchLinkLayoutItem[] | null;
}

export interface CustomSearchLinksSectionProps {
  links: CustomSearchLink[];
  layout: SearchLinkLayoutItem[] | null;
  onChange: (patch: SearchLinksPatch) => void;
}

export function CustomSearchLinksSection({
  links,
  layout,
  onChange,
}: CustomSearchLinksSectionProps) {
  const [label, setLabel] = useState('');
  const [urlTemplate, setUrlTemplate] = useState('');
  const [addError, setAddError] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editLabel, setEditLabel] = useState('');
  const [editUrlTemplate, setEditUrlTemplate] = useState('');
  const [editError, setEditError] = useState<string | null>(null);

  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);

  const labelInputId = useId();
  const urlInputId = useId();
  const editLabelInputId = useId();
  const editUrlInputId = useId();

  const resolvedLayout = useMemo(() => resolveSearchLinksLayout(layout, links), [layout, links]);
  const enabledCount = useMemo(
    () => resolvedLayout.filter((entry) => entry.enabled).length,
    [resolvedLayout]
  );
  const isDefault = useMemo(
    () => !layout || isDefaultSearchLinksLayout(resolvedLayout, links),
    [layout, resolvedLayout, links]
  );

  const customLinkById = useMemo(() => new Map(links.map((item) => [item.id, item])), [links]);

  const firstEnabledCustomId = useMemo(() => {
    for (const entry of resolvedLayout) {
      if (!entry.enabled) continue;
      const customId = parseCustomSearchLinkLayoutId(entry.id);
      if (customId && customLinkById.has(customId)) return customId;
    }
    return null;
  }, [resolvedLayout, customLinkById]);

  const sampleRegion = useMemo(() => readStoredAudibleRegion(), []);
  const regionTld = AUDIBLE_REGION_TLD[sampleRegion];

  const livePreviewUrl = useMemo(() => {
    const trimmed = urlTemplate.trim();
    if (!trimmed || !isValidCustomSearchUrlTemplate(trimmed)) return null;
    return buildCustomSearchUrl(trimmed, SAMPLE_PREVIEW_PARAMS);
  }, [urlTemplate]);

  const handleToggleEnabled = (layoutId: string) => {
    const nextLayout = resolvedLayout.map((item) =>
      item.id === layoutId ? { ...item, enabled: !item.enabled } : item
    );
    onChange({ searchLinksLayout: nextLayout });
  };

  const handleMoveTo = (fromIndex: number, toIndex: number) => {
    if (
      fromIndex === toIndex ||
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= resolvedLayout.length ||
      toIndex >= resolvedLayout.length
    ) {
      return;
    }
    const nextLayout = [...resolvedLayout];
    const [moved] = nextLayout.splice(fromIndex, 1);
    if (!moved) return;
    nextLayout.splice(toIndex, 0, moved);
    onChange({
      customSearchLinks: syncCustomLinksOrderWithLayout(links, nextLayout),
      searchLinksLayout: nextLayout,
    });
  };

  const handleResetDefaults = () => {
    onChange({ searchLinksLayout: null });
  };

  const handlePointerDown = (e: PointerEvent<HTMLButtonElement>, index: number) => {
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture is unavailable
    }
    setDragIndex(index);
    setDragOverIndex(index);
  };

  const handlePointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    if (dragIndex === null || !listRef.current) return;
    e.preventDefault();
    const rowEls = Array.from(listRef.current.children) as HTMLElement[];
    let targetIndex = dragIndex;
    for (let i = 0; i < rowEls.length; i += 1) {
      const rect = rowEls[i]!.getBoundingClientRect();
      const midY = rect.top + rect.height / 2;
      if (e.clientY < midY) {
        targetIndex = i;
        break;
      }
      targetIndex = i;
    }
    if (targetIndex !== dragOverIndex) {
      setDragOverIndex(targetIndex);
    }
  };

  const finishPointerDrag = (e: PointerEvent<HTMLButtonElement>) => {
    if (dragIndex === null) return;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore
    }
    if (dragOverIndex !== null && dragIndex !== dragOverIndex) {
      handleMoveTo(dragIndex, dragOverIndex);
    }
    setDragIndex(null);
    setDragOverIndex(null);
  };

  const handleAdd = (e: FormEvent) => {
    e.preventDefault();
    const trimmedLabel = label.trim().slice(0, 40);
    const trimmedUrl = urlTemplate.trim().slice(0, 500);
    if (!trimmedLabel) {
      setAddError('Enter a short name for this link.');
      return;
    }
    if (!isValidCustomSearchUrlTemplate(trimmedUrl)) {
      setAddError(
        'Enter a valid http(s) URL containing at least one placeholder (e.g. {title} or {author}).'
      );
      return;
    }
    if (links.length >= MAX_CUSTOM_SEARCH_LINKS) {
      setAddError(`You can add up to ${MAX_CUSTOM_SEARCH_LINKS} custom search links.`);
      return;
    }
    const newId = generateCustomLinkId();
    const nextLinks = normalizeCustomSearchLinks([
      ...links,
      { id: newId, label: trimmedLabel, urlTemplate: trimmedUrl },
    ]);
    const patch: SearchLinksPatch = { customSearchLinks: nextLinks };
    if (layout !== null) {
      patch.searchLinksLayout = [
        ...resolvedLayout,
        { id: makeCustomSearchLinkLayoutId(newId), enabled: true },
      ];
    }
    onChange(patch);
    setLabel('');
    setUrlTemplate('');
    setAddError(null);
  };

  const startEditing = (item: CustomSearchLink) => {
    setEditingId(item.id);
    setEditLabel(item.label);
    setEditUrlTemplate(item.urlTemplate);
    setEditError(null);
  };

  const cancelEditing = () => {
    setEditingId(null);
    setEditLabel('');
    setEditUrlTemplate('');
    setEditError(null);
  };

  const handleSaveEdit = (e: FormEvent) => {
    e.preventDefault();
    if (!editingId) return;
    const trimmedLabel = editLabel.trim().slice(0, 40);
    const trimmedUrl = editUrlTemplate.trim().slice(0, 500);
    if (!trimmedLabel) {
      setEditError('Enter a short name for this link.');
      return;
    }
    if (!isValidCustomSearchUrlTemplate(trimmedUrl)) {
      setEditError(
        'Enter a valid http(s) URL containing at least one placeholder (e.g. {title} or {author}).'
      );
      return;
    }
    const nextLinks = normalizeCustomSearchLinks(
      links.map((item) =>
        item.id === editingId ? { ...item, label: trimmedLabel, urlTemplate: trimmedUrl } : item
      )
    );
    onChange({ customSearchLinks: nextLinks });
    cancelEditing();
  };

  const handleRemove = (id: string) => {
    if (editingId === id) {
      cancelEditing();
    }
    const nextLinks = links.filter((item) => item.id !== id);
    const patch: SearchLinksPatch = { customSearchLinks: nextLinks };
    if (layout !== null) {
      const removedLayoutId = makeCustomSearchLinkLayoutId(id);
      patch.searchLinksLayout = resolvedLayout.filter((item) => item.id !== removedLayoutId);
    }
    onChange(patch);
  };

  const insertToken = (token: string) => {
    setUrlTemplate((prev) => `${prev}${token}`);
    if (addError) setAddError(null);
  };

  return (
    <div className="space-y-4">
      {/* Unified Search Links Card */}
      <SettingsPanel
        title="Search Links"
        summary={`${enabledCount} / ${resolvedLayout.length} enabled`}
        defaultOpen
        bodyClassName="space-y-4 p-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <p className="min-w-0 flex-1 text-xs leading-relaxed text-stone-400">
            Enable, disable, and reorder built-in presets and custom search links together. This
            order applies to Book, Series, and Missing/Upcoming book menus and syncs across your
            devices.
          </p>
          {!isDefault && (
            <button
              type="button"
              onClick={handleResetDefaults}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-stone-700/80 bg-stone-900 px-2.5 py-1.5 text-xs font-medium text-stone-300 transition hover:border-amber-500/40 hover:bg-stone-800 hover:text-amber-200"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Reset to defaults</span>
            </button>
          )}
        </div>

        <ul ref={listRef} className="space-y-2.5">
          {resolvedLayout.map((entry, index) => {
            const isDragging = dragIndex === index;
            const isDragOver = dragOverIndex === index && dragIndex !== index;
            const rowStateClass = isDragging
              ? 'border-amber-500/60 bg-stone-800/80 opacity-60'
              : isDragOver
                ? 'border-amber-400 bg-amber-500/10'
                : entry.enabled
                  ? 'border-stone-800 bg-stone-950/60'
                  : 'border-stone-800/60 bg-stone-950/30 opacity-60';

            if (isSearchLinkPresetId(entry.id)) {
              const preset = PRESET_META_MAP.get(entry.id)!;
              const visual = EXTERNAL_LINK_SITE_VISUALS[preset.id];
              const Icon = visual.icon;
              const displayHost =
                preset.id === 'audible'
                  ? `audible.${regionTld}`
                  : preset.id === 'amazon'
                    ? `amazon.${regionTld}`
                    : preset.host;

              return (
                <li
                  key={entry.id}
                  className={`flex flex-col gap-3 rounded-xl border p-3.5 transition sm:flex-row sm:items-center sm:justify-between ${rowStateClass}`}
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <button
                      type="button"
                      onPointerDown={(e) => handlePointerDown(e, index)}
                      onPointerMove={handlePointerMove}
                      onPointerUp={finishPointerDrag}
                      onPointerCancel={finishPointerDrag}
                      className="-ml-1 shrink-0 cursor-grab touch-none select-none rounded p-1 text-stone-500 transition hover:text-stone-300 active:cursor-grabbing"
                      title="Drag to reorder"
                      aria-label={`Drag to reorder ${preset.label}`}
                    >
                      <GripVertical className="h-4 w-4" aria-hidden="true" />
                    </button>

                    <span
                      aria-hidden="true"
                      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ring-1 ${visual.badgeClass}`}
                    >
                      <Icon className="h-4 w-4" />
                    </span>

                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-medium text-stone-100">{preset.label}</span>
                        <span className="rounded-md border border-stone-800 bg-stone-900 px-1.5 py-0.5 text-[10px] font-medium text-stone-400">
                          Preset
                        </span>
                        <span className="rounded-md border border-stone-800 bg-stone-900 px-1.5 py-0.5 text-[10px] font-medium text-stone-400">
                          {displayHost}
                        </span>
                      </div>
                      <p className="text-[11px] text-stone-400">{preset.description}</p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-1.5 sm:shrink-0">
                    <button
                      type="button"
                      onClick={() => handleMoveTo(index, index - 1)}
                      disabled={index === 0}
                      aria-label={`Move ${preset.label} up`}
                      title="Move up"
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-stone-800 bg-stone-900/80 text-stone-400 transition hover:border-stone-700 hover:bg-stone-800 hover:text-stone-100 disabled:cursor-not-allowed disabled:opacity-35"
                    >
                      <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleMoveTo(index, index + 1)}
                      disabled={index === resolvedLayout.length - 1}
                      aria-label={`Move ${preset.label} down`}
                      title="Move down"
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-stone-800 bg-stone-900/80 text-stone-400 transition hover:border-stone-700 hover:bg-stone-800 hover:text-stone-100 disabled:cursor-not-allowed disabled:opacity-35"
                    >
                      <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={entry.enabled}
                      aria-label={
                        entry.enabled ? `Disable ${preset.label}` : `Enable ${preset.label}`
                      }
                      onClick={() => handleToggleEnabled(entry.id)}
                      className={`relative ml-1 inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/60 ${
                        entry.enabled
                          ? 'border-amber-500/60 bg-amber-500'
                          : 'border-stone-700 bg-stone-800'
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className={`inline-block h-4 w-4 rounded-full bg-stone-950 shadow transition-transform ${
                          entry.enabled ? 'translate-x-5.5' : 'translate-x-1'
                        }`}
                      />
                    </button>
                  </div>
                </li>
              );
            }

            const customId = parseCustomSearchLinkLayoutId(entry.id);
            const item = customId ? customLinkById.get(customId) : undefined;
            if (!item) return null;

            const host = getCustomSearchHost(item.urlTemplate);
            const isEditing = editingId === item.id;
            const customVisual = EXTERNAL_LINK_SITE_VISUALS.custom;
            const CustomIcon = customVisual.icon;

            if (isEditing) {
              return (
                <li
                  key={entry.id}
                  className="rounded-xl border border-amber-500/40 bg-stone-950/80 p-3.5"
                >
                  <form onSubmit={handleSaveEdit} className="space-y-3">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <label
                          htmlFor={editLabelInputId}
                          className="block text-[11px] font-medium text-stone-300"
                        >
                          Label
                        </label>
                        <ClearableInput
                          id={editLabelInputId}
                          type="text"
                          value={editLabel}
                          maxLength={40}
                          clearSize="sm"
                          onChange={(e) => {
                            setEditLabel(e.target.value);
                            if (editError) setEditError(null);
                          }}
                          onClear={() => {
                            setEditLabel('');
                            if (editError) setEditError(null);
                          }}
                          className="w-full rounded-lg border border-stone-700/80 bg-stone-900 px-3 py-2 text-xs text-stone-100 placeholder:text-stone-500 outline-none focus:border-amber-500"
                        />
                      </div>
                      <div className="space-y-1">
                        <label
                          htmlFor={editUrlInputId}
                          className="block text-[11px] font-medium text-stone-300"
                        >
                          URL template
                        </label>
                        <ClearableInput
                          id={editUrlInputId}
                          type="url"
                          value={editUrlTemplate}
                          maxLength={500}
                          clearSize="sm"
                          onChange={(e) => {
                            setEditUrlTemplate(e.target.value);
                            if (editError) setEditError(null);
                          }}
                          onClear={() => {
                            setEditUrlTemplate('');
                            if (editError) setEditError(null);
                          }}
                          className="w-full rounded-lg border border-stone-700/80 bg-stone-900 px-3 py-2 font-mono text-xs text-stone-100 placeholder:text-stone-500 outline-none focus:border-amber-500"
                        />
                      </div>
                    </div>
                    {editError && <p className="text-xs text-red-400">{editError}</p>}
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={cancelEditing}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700/80 bg-stone-900 px-3 py-1.5 text-xs font-medium text-stone-300 transition hover:bg-stone-800 hover:text-stone-100"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                        Cancel
                      </button>
                      <button
                        type="submit"
                        className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-stone-950 transition hover:bg-amber-400"
                      >
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        Save
                      </button>
                    </div>
                  </form>
                </li>
              );
            }

            return (
              <li
                key={entry.id}
                className={`flex flex-col gap-3 rounded-xl border p-3.5 transition sm:flex-row sm:items-center sm:justify-between ${rowStateClass}`}
              >
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                  <button
                    type="button"
                    onPointerDown={(e) => handlePointerDown(e, index)}
                    onPointerMove={handlePointerMove}
                    onPointerUp={finishPointerDrag}
                    onPointerCancel={finishPointerDrag}
                    className="-ml-1 shrink-0 cursor-grab touch-none select-none rounded p-1 text-stone-500 transition hover:text-stone-300 active:cursor-grabbing"
                    title="Drag to reorder"
                    aria-label={`Drag to reorder ${item.label}`}
                  >
                    <GripVertical className="h-4 w-4" aria-hidden="true" />
                  </button>

                  <span
                    aria-hidden="true"
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ring-1 ${customVisual.badgeClass}`}
                  >
                    <CustomIcon className="h-4 w-4" />
                  </span>

                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-medium text-stone-100">{item.label}</span>
                      {host && (
                        <span className="rounded-md border border-stone-800 bg-stone-900 px-1.5 py-0.5 text-[10px] font-medium text-stone-400">
                          {host}
                        </span>
                      )}
                      {item.id === firstEnabledCustomId && links.length > 1 && (
                        <span className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                          Primary
                        </span>
                      )}
                    </div>
                    <p className="break-all font-mono text-[11px] text-stone-400">
                      {item.urlTemplate}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-1.5 sm:shrink-0">
                  <button
                    type="button"
                    onClick={() => handleMoveTo(index, index - 1)}
                    disabled={index === 0}
                    aria-label={`Move ${item.label} up`}
                    title="Move up"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-stone-800 bg-stone-900/80 text-stone-400 transition hover:border-stone-700 hover:bg-stone-800 hover:text-stone-100 disabled:cursor-not-allowed disabled:opacity-35"
                  >
                    <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleMoveTo(index, index + 1)}
                    disabled={index === resolvedLayout.length - 1}
                    aria-label={`Move ${item.label} down`}
                    title="Move down"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-stone-800 bg-stone-900/80 text-stone-400 transition hover:border-stone-700 hover:bg-stone-800 hover:text-stone-100 disabled:cursor-not-allowed disabled:opacity-35"
                  >
                    <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => startEditing(item)}
                    aria-label={`Edit ${item.label}`}
                    title="Edit"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-stone-800 bg-stone-900/80 text-stone-400 transition hover:border-stone-700 hover:bg-stone-800 hover:text-stone-100"
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRemove(item.id)}
                    aria-label={`Remove ${item.label}`}
                    title="Remove"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-stone-800 bg-stone-900/80 text-stone-400 transition hover:border-red-500/40 hover:bg-red-500/15 hover:text-red-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={entry.enabled}
                    aria-label={entry.enabled ? `Disable ${item.label}` : `Enable ${item.label}`}
                    onClick={() => handleToggleEnabled(entry.id)}
                    className={`relative ml-1 inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/60 ${
                      entry.enabled
                        ? 'border-amber-500/60 bg-amber-500'
                        : 'border-stone-700 bg-stone-800'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`inline-block h-4 w-4 rounded-full bg-stone-950 shadow transition-transform ${
                        entry.enabled ? 'translate-x-5.5' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      </SettingsPanel>

      {/* Add New Link Card */}
      <SettingsPanel
        title="Add a Custom Search Link"
        summary={`${links.length} / ${MAX_CUSTOM_SEARCH_LINKS}`}
        bodyClassName="space-y-4 p-4"
      >
        <p className="text-xs leading-relaxed text-stone-400">
          Include at least one placeholder (such as{' '}
          <code className="rounded bg-stone-800 px-1 py-0.5 text-[11px] text-amber-300">
            {'{title}'}
          </code>{' '}
          or{' '}
          <code className="rounded bg-stone-800 px-1 py-0.5 text-[11px] text-amber-300">
            {'{author}'}
          </code>
          ) where the search term should go. Adjacent placeholders are automatically separated by a
          space. Tap any placeholder below to append it to your URL template.
        </p>

        <form onSubmit={handleAdd} className="mt-4 space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor={labelInputId} className="block text-xs font-medium text-stone-300">
                Label
              </label>
              <ClearableInput
                id={labelInputId}
                type="text"
                value={label}
                maxLength={40}
                placeholder="e.g. Library Catalog"
                onChange={(e) => {
                  setLabel(e.target.value);
                  if (addError) setAddError(null);
                }}
                onClear={() => {
                  setLabel('');
                  if (addError) setAddError(null);
                }}
                className="w-full rounded-xl border border-stone-700/80 bg-stone-900 px-3.5 py-2.5 text-sm text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500/70 focus:ring-2 focus:ring-amber-500/20"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor={urlInputId} className="block text-xs font-medium text-stone-300">
                URL template
              </label>
              <ClearableInput
                id={urlInputId}
                type="url"
                value={urlTemplate}
                maxLength={500}
                placeholder="https://example.com/search?q={author}{title}"
                onChange={(e) => {
                  setUrlTemplate(e.target.value);
                  if (addError) setAddError(null);
                }}
                onClear={() => {
                  setUrlTemplate('');
                  if (addError) setAddError(null);
                }}
                className="w-full rounded-xl border border-stone-700/80 bg-stone-900 px-3.5 py-2.5 font-mono text-xs text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500/70 focus:ring-2 focus:ring-amber-500/20"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-medium text-stone-400">Placeholders:</span>
            {PLACEHOLDER_TOKENS.map(({ token, hint }) => (
              <button
                key={token}
                type="button"
                onClick={() => insertToken(token)}
                title={hint}
                className="rounded-md border border-stone-700/80 bg-stone-900 px-2 py-1 font-mono text-[11px] text-stone-300 transition hover:border-stone-600 hover:bg-stone-800"
              >
                {token}
              </button>
            ))}
          </div>

          {livePreviewUrl && (
            <div className="rounded-xl border border-stone-800 bg-stone-950/70 px-3 py-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-stone-400">
                  Sample preview (The Way of Kings · Brandon Sanderson)
                </span>
                <a
                  href={livePreviewUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-amber-400 hover:text-amber-300"
                >
                  Open
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>
              </div>
              <p className="mt-1 break-all font-mono text-[11px] text-stone-300">
                {livePreviewUrl}
              </p>
            </div>
          )}

          {addError && <p className="text-xs text-red-400">{addError}</p>}

          <div className="flex items-center justify-end">
            <button
              type="submit"
              disabled={links.length >= MAX_CUSTOM_SEARCH_LINKS}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2.5 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add Custom Link
            </button>
          </div>
        </form>
      </SettingsPanel>
    </div>
  );
}
