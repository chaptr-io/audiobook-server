import { ChevronDown, ChevronUp } from 'lucide-react';
import { memo, type ReactNode, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { renderSafeHtml } from '../../lib/safe-html';

interface RichTextProps {
  content: string;
  /** Collapse block elements into inline spans (safe for compact previews inside buttons). */
  inline?: boolean;
  /** Render safe http/https links as clickable <a> tags (default true; forced false when inline=true). */
  allowLinks?: boolean;
  className?: string;
}

export const RichText = memo(function RichText({
  content,
  inline = false,
  allowLinks = true,
  className = '',
}: RichTextProps) {
  const rendered = useMemo(
    () => renderSafeHtml(content, { inline, allowLinks }),
    [content, inline, allowLinks]
  );

  if (inline) {
    return <span className={`block ${className}`}>{rendered.nodes}</span>;
  }

  if (rendered.mode === 'plain') {
    return <p className={`whitespace-pre-line ${className}`}>{rendered.nodes}</p>;
  }

  if (rendered.mode === 'inline-html') {
    return <div className={`whitespace-pre-line ${className}`}>{rendered.nodes}</div>;
  }

  return <div className={`space-y-2.5 ${className}`}>{rendered.nodes}</div>;
});

interface ExpandableRichTextProps {
  content: string;
  /** Approximate number of visible lines when collapsed (default 5). */
  collapsedLines?: 4 | 5;
  /** Optional key (e.g. entity ID) that resets expanded state when changed. */
  resetKey?: string;
  /** Text classes applied to the rendered rich text content. */
  className?: string;
  /** Optional wrapper classes around content + footer controls. */
  wrapperClassName?: string;
  /** Optional inline caption/metadata rendered next to the Read more / Show less toggle. */
  footerExtra?: ReactNode;
}

const COLLAPSED_MAX_HEIGHT: Record<4 | 5, string> = {
  // leading-relaxed is 1.625 line-height -> 4 lines = 6.5em, 5 lines = 8.125em (tiny buffer avoids subpixel false positives)
  4: 'max-h-[6.65em]',
  5: 'max-h-[8.3em]',
};

export function ExpandableRichText({
  content,
  collapsedLines = 5,
  resetKey,
  className = 'text-sm leading-relaxed text-stone-300 [&_strong]:text-stone-100',
  wrapperClassName = 'space-y-2',
  footerExtra,
}: ExpandableRichTextProps) {
  const [expanded, setExpanded] = useState(false);
  const [isOverflowing, setIsOverflowing] = useState(false);
  const contentRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    setExpanded(false);
  }, [resetKey]);

  useLayoutEffect(() => {
    const el = contentRef.current;
    if (!el || expanded) return;

    const updateOverflow = (observedHeight?: number) => {
      const visibleHeight =
        observedHeight !== undefined ? Math.ceil(observedHeight) : el.clientHeight;
      const nextOverflowing = el.scrollHeight > visibleHeight + 2;
      setIsOverflowing((prev) => (prev === nextOverflowing ? prev : nextOverflowing));
    };

    // Measure synchronously before paint so the "Read more" button never pops in a frame late
    updateOverflow();

    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver((entries) => {
        const entry = entries[entries.length - 1];
        const borderBox = entry?.borderBoxSize?.[0];
        const observedHeight = borderBox ? borderBox.blockSize : entry?.contentRect.height;
        updateOverflow(observedHeight);
      });
      observer.observe(el);
      return () => observer.disconnect();
    }

    return undefined;
  }, [content, expanded, collapsedLines]);

  const showToggle = expanded || isOverflowing;
  const shouldClamp = !expanded;
  const shouldFade = !expanded && isOverflowing;

  return (
    <div className={wrapperClassName}>
      <div
        ref={contentRef}
        className={`${className} ${
          shouldClamp ? `${COLLAPSED_MAX_HEIGHT[collapsedLines]} overflow-clip` : ''
        } ${shouldFade ? 'rich-text-clamped-fade' : ''}`}
      >
        <RichText content={content} />
      </div>
      {(showToggle || footerExtra) && (
        <div className="flex flex-wrap items-center gap-3">
          {showToggle && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              aria-expanded={expanded}
              className="inline-flex items-center gap-1 text-xs font-medium text-stone-400 transition hover:text-amber-300"
            >
              {expanded ? (
                <>
                  Show less <ChevronUp className="h-3.5 w-3.5" />
                </>
              ) : (
                <>
                  Read more <ChevronDown className="h-3.5 w-3.5" />
                </>
              )}
            </button>
          )}
          {footerExtra}
        </div>
      )}
    </div>
  );
}
