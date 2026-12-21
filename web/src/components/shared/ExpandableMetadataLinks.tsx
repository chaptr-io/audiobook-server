import { ChevronDown, ChevronUp } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

export interface ExpandableMetadataLinkItem {
  key: string;
  label: string;
  href: string;
}

interface ExpandableMetadataLinksProps {
  items: ReadonlyArray<string | ExpandableMetadataLinkItem>;
  singularLabel: string;
  pluralLabel: string;
  getHref?: (item: string) => string;
  initialVisibleCount?: number;
  resetKey?: string | number;
}

export function ExpandableMetadataLinks({
  items,
  singularLabel,
  pluralLabel,
  getHref,
  initialVisibleCount = 0,
  resetKey,
}: ExpandableMetadataLinksProps) {
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    setExpanded(false);
  }, [resetKey]);

  if (items.length === 0) return null;

  const normalized: ExpandableMetadataLinkItem[] = items.map((item) =>
    typeof item === 'string'
      ? { key: item, label: item, href: getHref ? getHref(item) : '#' }
      : item
  );

  const renderLinks = (list: ExpandableMetadataLinkItem[]) =>
    list.map((item, idx) => (
      <span key={item.key}>
        <Link to={item.href} className="text-amber-300/90 transition hover:text-amber-200">
          {item.label}
        </Link>
        {idx < list.length - 1 && <span className="text-stone-500">, </span>}
      </span>
    ));

  if (normalized.length <= initialVisibleCount) {
    return <>{renderLinks(normalized)}</>;
  }

  const hiddenCount = normalized.length - initialVisibleCount;
  const hiddenLabel = hiddenCount === 1 ? singularLabel : pluralLabel;

  if (!expanded) {
    if (initialVisibleCount === 0) {
      return (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setExpanded(true)}
            aria-expanded={false}
            className="inline-flex items-center gap-1.5 rounded-md border border-stone-800 bg-stone-900/70 px-2.5 py-0.5 text-xs font-medium text-stone-300 transition hover:border-amber-500/40 hover:bg-stone-800 hover:text-amber-200"
          >
            <ChevronDown className="h-3.5 w-3.5 text-stone-400" aria-hidden="true" />
            Show {hiddenCount} {hiddenLabel}
          </button>
        </div>
      );
    }

    return (
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span>{renderLinks(normalized.slice(0, initialVisibleCount))}</span>
        <button
          type="button"
          onClick={() => setExpanded(true)}
          aria-expanded={false}
          aria-label={`Show ${hiddenCount} more ${hiddenLabel}`}
          className="inline-flex items-center gap-1 rounded-md border border-stone-800 bg-stone-900/70 px-2 py-0.5 text-[11px] font-medium text-stone-300 transition hover:border-amber-500/40 hover:bg-stone-800 hover:text-amber-200"
        >
          <ChevronDown className="h-3 w-3 text-stone-400" aria-hidden="true" />+{hiddenCount} more
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      <div>{renderLinks(normalized)}</div>
      <button
        type="button"
        onClick={() => setExpanded(false)}
        aria-expanded={true}
        className="inline-flex items-center gap-1 rounded-md border border-stone-800 bg-stone-900/70 px-2 py-0.5 text-[11px] font-medium text-stone-400 transition hover:border-stone-700 hover:text-stone-200"
      >
        <ChevronUp className="h-3 w-3" aria-hidden="true" />
        {initialVisibleCount > 0 ? 'Show less' : 'Hide'}
      </button>
    </div>
  );
}
