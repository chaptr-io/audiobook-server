import {
  ArrowDown,
  ArrowUp,
  Check,
  ExternalLink,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { type FormEvent, useId, useMemo, useState } from 'react';
import {
  buildCustomSearchUrl,
  getCustomSearchHost,
  isValidCustomSearchUrlTemplate,
  MAX_CUSTOM_SEARCH_LINKS,
  normalizeCustomSearchLinks,
} from '../../lib/external-links';
import type { CustomSearchLink } from '../../types/api';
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

function generateCustomLinkId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().slice(0, 12);
  }
  return `link-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export interface CustomSearchLinksSectionProps {
  links: CustomSearchLink[];
  onChange: (nextLinks: CustomSearchLink[]) => void;
}

export function CustomSearchLinksSection({ links, onChange }: CustomSearchLinksSectionProps) {
  const [label, setLabel] = useState('');
  const [urlTemplate, setUrlTemplate] = useState('');
  const [addError, setAddError] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editLabel, setEditLabel] = useState('');
  const [editUrlTemplate, setEditUrlTemplate] = useState('');
  const [editError, setEditError] = useState<string | null>(null);

  const labelInputId = useId();
  const urlInputId = useId();
  const editLabelInputId = useId();
  const editUrlInputId = useId();

  const livePreviewUrl = useMemo(() => {
    const trimmed = urlTemplate.trim();
    if (!trimmed || !isValidCustomSearchUrlTemplate(trimmed)) return null;
    return buildCustomSearchUrl(trimmed, SAMPLE_PREVIEW_PARAMS);
  }, [urlTemplate]);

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
    const next = normalizeCustomSearchLinks([
      ...links,
      { id: generateCustomLinkId(), label: trimmedLabel, urlTemplate: trimmedUrl },
    ]);
    onChange(next);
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
    const next = normalizeCustomSearchLinks(
      links.map((item) =>
        item.id === editingId ? { ...item, label: trimmedLabel, urlTemplate: trimmedUrl } : item
      )
    );
    onChange(next);
    cancelEditing();
  };

  const handleRemove = (id: string) => {
    if (editingId === id) {
      cancelEditing();
    }
    onChange(links.filter((item) => item.id !== id));
  };

  const handleMove = (index: number, direction: -1 | 1) => {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= links.length) return;
    const next = [...links];
    const [moved] = next.splice(index, 1);
    if (!moved) return;
    next.splice(targetIndex, 0, moved);
    onChange(next);
  };

  const insertToken = (token: string) => {
    setUrlTemplate((prev) => `${prev}${token}`);
    if (addError) setAddError(null);
  };

  return (
    <div className="space-y-5">
      {/* Configured Links Card */}
      <section className="rounded-2xl border border-stone-800/80 bg-stone-900/50 p-4 sm:p-5">
        <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
              <Search className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-stone-100">Custom Search Links</h2>
              <p className="mt-0.5 text-xs text-stone-400">
                Add external search URLs that appear in Book &amp; Series external link menus and
                missing-book cards. Synced across your devices.
              </p>
            </div>
          </div>
          <span className="rounded-full border border-stone-800 bg-stone-950/70 px-2.5 py-1 text-[11px] font-medium text-stone-400">
            {links.length} / {MAX_CUSTOM_SEARCH_LINKS}
          </span>
        </div>

        {links.length > 0 ? (
          <ul className="space-y-2.5">
            {links.map((item, index) => {
              const host = getCustomSearchHost(item.urlTemplate);
              const sampleUrl = buildCustomSearchUrl(item.urlTemplate, SAMPLE_PREVIEW_PARAMS);
              const isEditing = editingId === item.id;

              if (isEditing) {
                return (
                  <li
                    key={item.id}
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
                          <X className="h-3.5 w-3.5" />
                          Cancel
                        </button>
                        <button
                          type="submit"
                          className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-stone-950 transition hover:bg-amber-400"
                        >
                          <Check className="h-3.5 w-3.5" />
                          Save
                        </button>
                      </div>
                    </form>
                  </li>
                );
              }

              return (
                <li
                  key={item.id}
                  className="flex flex-col gap-3 rounded-xl border border-stone-800 bg-stone-950/60 p-3.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium text-stone-100">{item.label}</span>
                      {host && (
                        <span className="rounded-md border border-stone-800 bg-stone-900 px-1.5 py-0.5 text-[10px] font-medium text-stone-400">
                          {host}
                        </span>
                      )}
                      {index === 0 && links.length > 1 && (
                        <span className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                          Primary
                        </span>
                      )}
                    </div>
                    <p className="break-all font-mono text-[11px] text-stone-400">
                      {item.urlTemplate}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 sm:shrink-0">
                    {links.length > 1 && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleMove(index, -1)}
                          disabled={index === 0}
                          aria-label={`Move ${item.label} up`}
                          title="Move up"
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-stone-800 bg-stone-900/80 text-stone-400 transition hover:border-stone-700 hover:bg-stone-800 hover:text-stone-100 disabled:cursor-not-allowed disabled:opacity-35"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleMove(index, 1)}
                          disabled={index === links.length - 1}
                          aria-label={`Move ${item.label} down`}
                          title="Move down"
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-stone-800 bg-stone-900/80 text-stone-400 transition hover:border-stone-700 hover:bg-stone-800 hover:text-stone-100 disabled:cursor-not-allowed disabled:opacity-35"
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                      </>
                    )}
                    <a
                      href={sampleUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={`Test ${item.label} with a sample search`}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-stone-800 bg-stone-900/80 px-2.5 text-xs font-medium text-stone-300 transition hover:border-stone-700 hover:bg-stone-800 hover:text-stone-100"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      <span>Test</span>
                    </a>
                    <button
                      type="button"
                      onClick={() => startEditing(item)}
                      aria-label={`Edit ${item.label}`}
                      title="Edit"
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-stone-800 bg-stone-900/80 text-stone-400 transition hover:border-stone-700 hover:bg-stone-800 hover:text-stone-100"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRemove(item.id)}
                      aria-label={`Remove ${item.label}`}
                      title="Remove"
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-stone-800 bg-stone-900/80 text-stone-400 transition hover:border-red-500/40 hover:bg-red-500/15 hover:text-red-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="rounded-xl border border-dashed border-stone-800 bg-stone-950/40 px-4 py-8 text-center">
            <Search className="mx-auto mb-2 h-6 w-6 text-stone-600" />
            <p className="text-xs font-medium text-stone-300">No custom search links yet</p>
            <p className="mt-1 text-xs text-stone-500">
              Add your favorite library catalog, bookstore, or search engine below.
            </p>
          </div>
        )}
      </section>

      {/* Add New Link Card */}
      <section className="rounded-2xl border border-stone-800/80 bg-stone-900/50 p-4 sm:p-5">
        <h3 className="text-sm font-semibold text-stone-100">Add a Custom Search Link</h3>
        <p className="mt-1 text-xs leading-relaxed text-stone-400">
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
                  <ExternalLink className="h-3 w-3" />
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
              <Plus className="h-4 w-4" />
              Add Custom Link
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
