import { ArrowRight, ChevronDown } from 'lucide-react';
import { memo, useCallback, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import type { BatchJobItemDetail } from '../../../types/api';

export interface ExpandableTaskItemRowProps {
  icon: React.ReactNode;
  iconClassName: string;
  title: string;
  entityLabel?: string | null;
  statusLabel?: string | null;
  statusBadgeClassName?: string;
  previewText?: string | null;
  message?: string | null;
  messageTone?: 'default' | 'danger' | 'warning';
  details?: BatchJobItemDetail[];
  href?: string | null;
  linkLabel?: string;
  onNavigate?: () => void;
  directNavigate?: boolean;
  trailingSlot?: React.ReactNode;
  isExpanded: boolean;
  onToggle: () => void;
  onHeightChange?: (height: number) => void;
  rowMeasureRef?: (node: Element | null) => void;
  dataIndex?: number;
  compact?: boolean;
  style?: React.CSSProperties;
  children?: React.ReactNode;
}

function getDetailToneClassName(tone: BatchJobItemDetail['tone']): string {
  switch (tone) {
    case 'positive':
      return 'theme-accent-2-text';
    case 'warning':
      return 'text-amber-300';
    case 'danger':
      return 'text-rose-300';
    default:
      return 'text-stone-200';
  }
}

function getMessageToneClassName(tone: ExpandableTaskItemRowProps['messageTone']): string {
  switch (tone) {
    case 'danger':
      return 'text-rose-300';
    case 'warning':
      return 'text-amber-300';
    default:
      return 'text-stone-300';
  }
}

export const ExpandableTaskItemRow = memo(function ExpandableTaskItemRow({
  icon,
  iconClassName,
  title,
  entityLabel,
  statusLabel,
  statusBadgeClassName,
  previewText,
  message,
  messageTone = 'default',
  details,
  href,
  linkLabel,
  onNavigate,
  directNavigate = false,
  trailingSlot,
  isExpanded,
  onToggle,
  onHeightChange,
  rowMeasureRef,
  dataIndex,
  compact = true,
  style,
  children,
}: ExpandableTaskItemRowProps) {
  const rowRef = useRef<HTMLLIElement | null>(null);
  const setCombinedRef = useCallback(
    (node: HTMLLIElement | null) => {
      rowRef.current = node;
      rowMeasureRef?.(node);
    },
    [rowMeasureRef]
  );

  useEffect(() => {
    if (!isExpanded || !onHeightChange) return;
    const el = rowRef.current;
    if (!el) return;

    const reportHeight = () => {
      const measured = Math.ceil(el.getBoundingClientRect().height || el.offsetHeight);
      if (measured > 0) onHeightChange(measured);
    };

    reportHeight();

    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(reportHeight);
    observer.observe(el);
    return () => observer.disconnect();
  }, [isExpanded, onHeightChange]);

  const isDirectLink = Boolean(directNavigate && href);
  const resolvedMessage = message !== undefined ? message : previewText;
  const hasDetails = Boolean(details && details.length > 0);
  const hasExpandedBody =
    !isDirectLink &&
    Boolean(
      (resolvedMessage && resolvedMessage.trim().length > 0) || hasDetails || children || href
    );

  const rowInner = (
    <>
      <span
        className={`mt-0.5 flex shrink-0 self-start items-center justify-center ${
          compact ? 'h-5 w-5 rounded-md' : 'h-7 w-7 rounded-lg'
        } ${iconClassName}`}
      >
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <div
          className={`flex gap-1.5 ${!isDirectLink && isExpanded ? 'flex-wrap items-start' : 'items-center'}`}
        >
          <span
            className={`text-xs font-medium text-stone-100 ${
              !isDirectLink && isExpanded ? 'break-words leading-snug' : 'truncate'
            }`}
          >
            {title}
          </span>
          {entityLabel && (
            <span className="shrink-0 rounded bg-stone-800/90 px-1 py-px text-[9px] font-medium text-stone-400">
              {entityLabel}
            </span>
          )}
          {statusLabel && (
            <span
              className={`shrink-0 rounded px-1 py-px text-[9px] font-medium ${
                statusBadgeClassName ?? 'bg-stone-800 text-stone-300'
              }`}
            >
              {statusLabel}
            </span>
          )}
        </div>
        {(isDirectLink || !isExpanded) && previewText && (
          <p className="mt-0.5 truncate text-[11px] leading-tight text-stone-400">{previewText}</p>
        )}
      </div>
      {isDirectLink ? (
        <ArrowRight
          aria-hidden="true"
          className="h-3.5 w-3.5 shrink-0 self-center text-stone-500 transition-colors group-hover:text-amber-300"
        />
      ) : (
        <ChevronDown
          aria-hidden="true"
          className={`h-3.5 w-3.5 shrink-0 self-center text-stone-500 motion-safe:transition-transform duration-150 ${
            isExpanded ? 'rotate-180 text-amber-300' : ''
          }`}
        />
      )}
    </>
  );

  const rowInteractiveClassName = `group flex min-w-0 flex-1 cursor-pointer items-center text-left transition active:bg-stone-800/80 ${
    compact ? 'gap-2 px-2.5 py-1.5' : 'min-h-[44px] gap-2.5 px-3 py-2'
  }`;

  return (
    <li
      ref={setCombinedRef}
      data-index={dataIndex}
      style={style}
      className={`overflow-hidden border transition-colors ${
        !isDirectLink && isExpanded
          ? 'border-amber-500/40 bg-stone-900/80'
          : 'border-stone-800/80 bg-stone-900/60 hover:border-stone-700 hover:bg-stone-800/60'
      } ${compact ? 'rounded-lg' : 'rounded-xl'}`}
    >
      <div className="flex items-stretch">
        {isDirectLink && href ? (
          <Link
            to={href}
            onClick={() => onNavigate?.()}
            className={rowInteractiveClassName}
            title={linkLabel ? `${linkLabel}: ${title}` : title}
          >
            {rowInner}
          </Link>
        ) : (
          <button
            type="button"
            aria-expanded={isExpanded}
            onClick={onToggle}
            className={rowInteractiveClassName}
          >
            {rowInner}
          </button>
        )}
        {trailingSlot && (
          <div className="flex shrink-0 items-center gap-1 pr-1.5">{trailingSlot}</div>
        )}
      </div>

      {isExpanded && hasExpandedBody && (
        <div className="space-y-2 border-t border-stone-800/70 bg-stone-950/60 px-2.5 py-2 text-[11px]">
          {resolvedMessage && resolvedMessage.trim().length > 0 && (
            <p
              className={`whitespace-pre-wrap break-words leading-relaxed ${getMessageToneClassName(
                messageTone
              )}`}
            >
              {resolvedMessage}
            </p>
          )}

          {hasDetails && (
            <dl className="grid grid-cols-2 gap-x-2.5 gap-y-1.5">
              {details!.map((detail, idx) => (
                <div
                  key={`${detail.label}-${idx}`}
                  className={`min-w-0 ${detail.fullWidth ? 'col-span-2' : ''}`}
                >
                  <dt className="text-[10px] font-medium uppercase tracking-wide text-stone-500">
                    {detail.label}
                  </dt>
                  <dd
                    className={`mt-0.5 break-words leading-snug ${
                      detail.mono ? 'font-mono tabular-nums text-[10.5px]' : 'text-[11px]'
                    } ${getDetailToneClassName(detail.tone)}`}
                  >
                    {detail.value}
                  </dd>
                </div>
              ))}
            </dl>
          )}

          {children}

          {href && (
            <div className="pt-0.5">
              <Link
                to={href}
                onClick={() => onNavigate?.()}
                className="inline-flex items-center gap-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-[11px] font-medium text-amber-300 transition hover:border-amber-400/50 hover:bg-amber-500/20 hover:text-amber-200"
              >
                <span>{linkLabel ?? 'View Detail'}</span>
                <ArrowRight className="h-3 w-3" />
              </Link>
            </div>
          )}
        </div>
      )}
    </li>
  );
});
