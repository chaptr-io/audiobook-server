import { Placeholder } from '@tiptap/extensions';
import { EditorContent, useEditor, useEditorState } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import {
  Bold,
  Check,
  Code2,
  Italic,
  Link2,
  List,
  ListOrdered,
  Redo2,
  Strikethrough,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  normalizeEditorOutputHtml,
  prepareEditorHtml,
  sanitizeSafeHref,
} from '../../lib/safe-html';
import { ClearableInput } from './ClearableInput';

export interface RichTextEditorProps {
  id?: string;
  value: string;
  onChange: (nextValue: string) => void;
  placeholder?: string;
  /** Approximate initial height in rows (controls min-height of the resizable box). */
  rows?: 4 | 5 | 6;
  disabled?: boolean;
  ariaLabel?: string;
}

const MIN_HEIGHT_CLASS: Record<4 | 5 | 6, string> = {
  4: 'min-h-[7.5rem]',
  5: 'min-h-[9rem]',
  6: 'min-h-[11rem]',
};

function normalizeUserLinkInput(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // Auto-prepend https:// for bare domain inputs like "example.com/book"
  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed);
  const candidate = hasScheme ? trimmed : `https://${trimmed}`;
  return sanitizeSafeHref(candidate);
}

export function RichTextEditor({
  id,
  value,
  onChange,
  placeholder = '',
  rows = 5,
  disabled = false,
  ariaLabel,
}: RichTextEditorProps) {
  const generatedId = useId();
  const resolvedId = id ?? generatedId;
  const [sourceMode, setSourceMode] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const [linkError, setLinkError] = useState<string | null>(null);
  const linkInputRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);

  // Track the last value emitted from this component so external updates (like
  // "Copy from Book 1", "Cancel", or switching books) sync into Tiptap without
  // disrupting cursor position during normal typing.
  const lastEmittedRef = useRef<string>(value);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const initialHtml = useMemo(() => prepareEditorHtml(value), []);

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: false,
        codeBlock: false,
        trailingNode: false,
        link: {
          openOnClick: false,
          autolink: true,
          defaultProtocol: 'https',
          protocols: ['http', 'https'],
          isAllowedUri: (url) => sanitizeSafeHref(url) !== null,
          HTMLAttributes: {
            rel: 'noopener noreferrer',
            target: '_blank',
          },
        },
      }),
      Placeholder.configure({
        placeholder,
        showOnlyWhenEditable: true,
      }),
    ],
    content: initialHtml,
    editable: !disabled,
    editorProps: {
      attributes: {
        ...(id ? { id } : {}),
        ...(ariaLabel ? { 'aria-label': ariaLabel } : {}),
        class: 'tiptap px-3 py-2.5 text-sm leading-relaxed text-stone-100',
      },
    },
    onUpdate: ({ editor: ed }) => {
      const next = normalizeEditorOutputHtml(ed.getHTML(), ed.isEmpty);
      lastEmittedRef.current = next;
      onChangeRef.current(next);
    },
  });

  useEffect(() => {
    if (!editor) return;
    editor.setEditable(!disabled);
  }, [editor, disabled]);

  // Sync external `value` changes (e.g. Copy from Book 1, Audible Match apply, book switch)
  useEffect(() => {
    if (!editor || sourceMode) return;
    if (value === lastEmittedRef.current) return;
    lastEmittedRef.current = value;
    const prepared = prepareEditorHtml(value);
    editor.commands.setContent(prepared, { emitUpdate: false });
  }, [editor, value, sourceMode]);

  // Intercept Escape in capture phase while the link bar is open so closing the
  // link bar doesn't also dismiss enclosing modals that listen to window keydown.
  useEffect(() => {
    if (!linkOpen) return;
    const onCaptureKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        setLinkOpen(false);
        setLinkError(null);
        editor?.commands.focus();
      }
    };
    window.addEventListener('keydown', onCaptureKeyDown, true);
    return () => window.removeEventListener('keydown', onCaptureKeyDown, true);
  }, [linkOpen, editor]);

  const toolbarState = useEditorState({
    editor,
    selector: (ctx) => {
      const ed = ctx.editor;
      if (!ed) {
        return {
          bold: false,
          italic: false,
          strike: false,
          link: false,
          bulletList: false,
          orderedList: false,
          canUndo: false,
          canRedo: false,
        };
      }
      return {
        bold: ed.isActive('bold'),
        italic: ed.isActive('italic'),
        strike: ed.isActive('strike'),
        link: ed.isActive('link'),
        bulletList: ed.isActive('bulletList'),
        orderedList: ed.isActive('orderedList'),
        canUndo: ed.can().undo(),
        canRedo: ed.can().redo(),
      };
    },
  });

  const handleToggleLinkBar = () => {
    if (!editor || disabled || sourceMode) return;
    if (linkOpen) {
      setLinkOpen(false);
      setLinkError(null);
      editor.commands.focus();
      return;
    }
    const existingHref = (editor.getAttributes('link').href as string | undefined) ?? '';
    setLinkUrl(existingHref);
    setLinkError(null);
    setLinkOpen(true);
    window.requestAnimationFrame(() => {
      linkInputRef.current?.focus();
      linkInputRef.current?.select();
    });
  };

  const handleApplyLink = () => {
    if (!editor) return;
    const trimmed = linkUrl.trim();
    if (!trimmed) {
      editor.chain().focus().extendMarkRange('link').unsetLink().run();
      setLinkOpen(false);
      setLinkError(null);
      return;
    }

    const safeHref = normalizeUserLinkInput(trimmed);
    if (!safeHref) {
      setLinkError('Enter a valid http:// or https:// URL.');
      return;
    }

    const { empty } = editor.state.selection;
    if (empty && !editor.isActive('link')) {
      editor
        .chain()
        .focus()
        .insertContent({
          type: 'text',
          text: trimmed,
          marks: [{ type: 'link', attrs: { href: safeHref } }],
        })
        .run();
    } else {
      editor.chain().focus().extendMarkRange('link').setLink({ href: safeHref }).run();
    }

    setLinkOpen(false);
    setLinkError(null);
  };

  const handleRemoveLink = () => {
    if (!editor) return;
    editor.chain().focus().extendMarkRange('link').unsetLink().run();
    setLinkOpen(false);
    setLinkError(null);
  };

  const handleToggleSourceMode = () => {
    if (disabled) return;
    setLinkOpen(false);
    setLinkError(null);
    if (sourceMode) {
      // Returning from raw HTML source -> sanitize and load back into visual editor
      if (editor) {
        const prepared = prepareEditorHtml(value);
        editor.commands.setContent(prepared, { emitUpdate: false });
        lastEmittedRef.current = value;
      }
      setSourceMode(false);
    } else {
      setSourceMode(true);
    }
  };

  const controlsDisabled = disabled || sourceMode || !editor;

  const btnClass = (active: boolean, isDisabled: boolean) =>
    `inline-flex h-8 w-8 items-center justify-center transition ${
      isDisabled
        ? 'cursor-not-allowed text-stone-600'
        : active
          ? 'bg-amber-500/20 text-amber-300'
          : 'text-stone-300 hover:bg-stone-800 hover:text-stone-100'
    }`;

  return (
    <div className="space-y-1.5">
      {/* Audiobookshelf-inspired grouped formatting toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {/* Inline formatting: Bold, Italic, Strikethrough, Link */}
        <div className="inline-flex overflow-hidden rounded-lg border border-stone-800 bg-stone-900/90 divide-x divide-stone-800">
          <button
            type="button"
            disabled={controlsDisabled}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => editor?.chain().focus().toggleBold().run()}
            aria-label="Bold"
            aria-pressed={toolbarState?.bold ?? false}
            title="Bold (Ctrl+B)"
            className={btnClass(Boolean(toolbarState?.bold), controlsDisabled)}
          >
            <Bold className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={controlsDisabled}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => editor?.chain().focus().toggleItalic().run()}
            aria-label="Italic"
            aria-pressed={toolbarState?.italic ?? false}
            title="Italic (Ctrl+I)"
            className={btnClass(Boolean(toolbarState?.italic), controlsDisabled)}
          >
            <Italic className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={controlsDisabled}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => editor?.chain().focus().toggleStrike().run()}
            aria-label="Strikethrough"
            aria-pressed={toolbarState?.strike ?? false}
            title="Strikethrough (Ctrl+Shift+S)"
            className={btnClass(Boolean(toolbarState?.strike), controlsDisabled)}
          >
            <Strikethrough className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={controlsDisabled}
            onMouseDown={(e) => e.preventDefault()}
            onClick={handleToggleLinkBar}
            aria-label="Link"
            aria-pressed={Boolean(toolbarState?.link || linkOpen)}
            title="Insert or edit link"
            className={btnClass(Boolean(toolbarState?.link || linkOpen), controlsDisabled)}
          >
            <Link2 className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Lists: Bullet List, Ordered List */}
        <div className="inline-flex overflow-hidden rounded-lg border border-stone-800 bg-stone-900/90 divide-x divide-stone-800">
          <button
            type="button"
            disabled={controlsDisabled}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => editor?.chain().focus().toggleBulletList().run()}
            aria-label="Bullet list"
            aria-pressed={toolbarState?.bulletList ?? false}
            title="Bullet list"
            className={btnClass(Boolean(toolbarState?.bulletList), controlsDisabled)}
          >
            <List className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={controlsDisabled}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => editor?.chain().focus().toggleOrderedList().run()}
            aria-label="Numbered list"
            aria-pressed={toolbarState?.orderedList ?? false}
            title="Numbered list"
            className={btnClass(Boolean(toolbarState?.orderedList), controlsDisabled)}
          >
            <ListOrdered className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* History & HTML Source Toggle */}
        <div className="inline-flex items-center gap-1.5">
          <div className="inline-flex overflow-hidden rounded-lg border border-stone-800 bg-stone-900/90 divide-x divide-stone-800">
            <button
              type="button"
              disabled={controlsDisabled || !toolbarState?.canUndo}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => editor?.chain().focus().undo().run()}
              aria-label="Undo"
              title="Undo (Ctrl+Z)"
              className={btnClass(false, controlsDisabled || !toolbarState?.canUndo)}
            >
              <Undo2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              disabled={controlsDisabled || !toolbarState?.canRedo}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => editor?.chain().focus().redo().run()}
              aria-label="Redo"
              title="Redo (Ctrl+Shift+Z)"
              className={btnClass(false, controlsDisabled || !toolbarState?.canRedo)}
            >
              <Redo2 className="h-3.5 w-3.5" />
            </button>
          </div>

          <button
            type="button"
            disabled={disabled}
            onClick={handleToggleSourceMode}
            aria-label={sourceMode ? 'Switch to visual editor' : 'Edit HTML source'}
            aria-pressed={sourceMode}
            title={sourceMode ? 'Switch to visual editor' : 'Edit raw HTML source'}
            className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-[11px] font-medium transition ${
              disabled
                ? 'cursor-not-allowed border-stone-800 bg-stone-900/60 text-stone-600'
                : sourceMode
                  ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                  : 'border-stone-800 bg-stone-900/90 text-stone-400 hover:bg-stone-800 hover:text-stone-100'
            }`}
          >
            <Code2 className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">HTML</span>
          </button>
        </div>
      </div>

      {/* Inline URL editor bar for links */}
      {linkOpen && !sourceMode && (
        <div className="space-y-1.5 rounded-lg border border-amber-500/30 bg-stone-950/90 p-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <ClearableInput
              ref={linkInputRef}
              name="linkUrl"
              type="text"
              inputMode="url"
              clearSize="sm"
              wrapperClassName="min-w-[160px] flex-1"
              value={linkUrl}
              onChange={(e) => {
                setLinkUrl(e.target.value);
                if (linkError) setLinkError(null);
              }}
              onClear={() => {
                setLinkUrl('');
                if (linkError) setLinkError(null);
              }}
              clearLabel="Clear link URL"
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  e.stopPropagation();
                  handleApplyLink();
                }
              }}
              placeholder="https://example.com"
              className="w-full rounded-md border border-stone-700 bg-stone-900 px-2.5 py-1 text-xs text-stone-100 placeholder:text-stone-500 outline-none focus:border-amber-500"
            />
            <button
              type="button"
              onClick={handleApplyLink}
              className="inline-flex items-center gap-1 rounded-md bg-amber-500 px-2.5 py-1 text-xs font-semibold text-stone-950 transition hover:bg-amber-400"
            >
              <Check className="h-3 w-3" />
              Apply
            </button>
            {toolbarState?.link && (
              <button
                type="button"
                onClick={handleRemoveLink}
                title="Remove link"
                className="inline-flex items-center gap-1 rounded-md border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-xs font-medium text-rose-300 transition hover:bg-rose-500/20"
              >
                <Trash2 className="h-3 w-3" />
                Remove
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setLinkOpen(false);
                setLinkError(null);
                editor?.commands.focus();
              }}
              aria-label="Cancel link"
              className="rounded-md p-1 text-stone-400 transition hover:bg-stone-800 hover:text-stone-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          {linkError && <p className="text-[11px] text-rose-300">{linkError}</p>}
        </div>
      )}

      {/* Editable Surface: Visual WYSIWYG or Raw HTML Source */}
      {sourceMode ? (
        <textarea
          id={resolvedId}
          rows={rows + 1}
          disabled={disabled}
          value={value}
          onChange={(e) => {
            lastEmittedRef.current = e.target.value;
            onChange(e.target.value);
          }}
          placeholder={placeholder}
          aria-label={ariaLabel}
          className="w-full resize-y rounded-xl border border-stone-700 bg-stone-950 px-3 py-2 font-mono text-xs leading-relaxed text-stone-100 placeholder:text-stone-500 outline-none focus:border-amber-500 disabled:opacity-60"
        />
      ) : (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              editor?.commands.focus('end');
            }
          }}
          className={`rich-editor-content ${MIN_HEIGHT_CLASS[rows]} max-h-[28rem] w-full cursor-text resize-y overflow-y-auto rounded-xl border border-stone-700 bg-stone-950 transition focus-within:border-amber-500 ${
            disabled ? 'opacity-60' : ''
          }`}
        >
          <EditorContent editor={editor} className="h-full" />
        </div>
      )}
    </div>
  );
}
