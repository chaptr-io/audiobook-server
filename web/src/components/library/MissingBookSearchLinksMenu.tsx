import { ExternalLink, Search, SlidersHorizontal } from 'lucide-react';
import {
  type KeyboardEvent as ReactKeyboardEvent,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Link } from 'react-router-dom';
import { useOptionalPlayerPreferences } from '../../context/PlayerContext';
import {
  buildMissingBookExternalLinks,
  type ExternalLinkSiteId,
  readStoredAudibleRegion,
  readStoredSearchLinksLayout,
} from '../../lib/external-links';
import type { MissingSeriesBookItem } from '../../lib/series-missing';
import { usePopoverDismiss } from '../../lib/usePopoverDismiss';
import { usePopoverPosition } from '../../lib/usePopoverPosition';
import type { AudibleRegion, SearchLinkLayoutItem } from '../../types/api';
import { EXTERNAL_LINK_SITE_VISUALS } from './external-link-visuals';

export interface MissingBookSearchLinksMenuProps {
  item: MissingSeriesBookItem;
  ariaTargetLabel: string;
  seriesName?: string | null;
  searchLinksLayout?: readonly SearchLinkLayoutItem[] | null;
  audibleRegion?: AudibleRegion;
  onOpenChange?: (open: boolean) => void;
  className?: string;
  align?: 'left' | 'right';
}

export function MissingBookSearchLinksMenu({
  item,
  ariaTargetLabel,
  seriesName,
  searchLinksLayout: controlledLayout,
  audibleRegion,
  onOpenChange,
  className,
  align = 'right',
}: MissingBookSearchLinksMenuProps) {
  const playerState = useOptionalPlayerPreferences();
  const [menuOpen, setMenuOpen] = useState(false);
  const focusFirstOnOpenRef = useRef(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const menuId = useId();

  const effectiveLayout =
    controlledLayout !== undefined
      ? controlledLayout
      : playerState
        ? playerState.searchLinksLayout
        : readStoredSearchLinksLayout();

  const links = useMemo(
    () =>
      buildMissingBookExternalLinks(item, {
        region: audibleRegion ?? readStoredAudibleRegion(),
        seriesName,
        searchLinksLayout: effectiveLayout,
      }),
    [item, audibleRegion, seriesName, effectiveLayout]
  );

  const setOpenState = useCallback(
    (next: boolean | ((prev: boolean) => boolean)) => {
      setMenuOpen((prev) => {
        const resolved = typeof next === 'function' ? next(prev) : next;
        if (resolved !== prev) onOpenChange?.(resolved);
        return resolved;
      });
    },
    [onOpenChange]
  );

  const popoverStyle = usePopoverPosition({
    open: menuOpen,
    anchorRef: containerRef,
    panelRef,
    align,
    side: 'bottom',
    offset: 6,
    recomputeKey: links.length,
    topLayer: true,
  });

  usePopoverDismiss({
    open: menuOpen,
    containerRef,
    onClose: () => setOpenState(false),
    returnFocusRef: triggerRef,
  });

  useEffect(() => {
    if (!menuOpen || !focusFirstOnOpenRef.current) return;
    focusFirstOnOpenRef.current = false;
    const first = panelRef.current?.querySelector<HTMLElement>('[role="menuitem"]');
    first?.focus({ preventScroll: true });
  }, [menuOpen]);

  const handleTriggerKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (menuOpen) {
        const first = panelRef.current?.querySelector<HTMLElement>('[role="menuitem"]');
        first?.focus({ preventScroll: true });
      } else {
        focusFirstOnOpenRef.current = true;
        setOpenState(true);
      }
    }
  };

  const handleMenuKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    const items = Array.from(
      panelRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []
    );
    if (items.length === 0) return;
    const currentIndex = items.indexOf(document.activeElement as HTMLElement);
    let nextIndex = 0;
    if (e.key === 'Home') {
      nextIndex = 0;
    } else if (e.key === 'End') {
      nextIndex = items.length - 1;
    } else if (e.key === 'ArrowDown') {
      nextIndex = currentIndex < 0 ? 0 : (currentIndex + 1) % items.length;
    } else {
      nextIndex =
        currentIndex < 0 ? items.length - 1 : (currentIndex - 1 + items.length) % items.length;
    }
    e.preventDefault();
    items[nextIndex]?.focus({ preventScroll: true });
  };

  return (
    <div ref={containerRef} className={className}>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        aria-controls={menuOpen ? menuId : undefined}
        aria-label={`Search links for ${ariaTargetLabel}`}
        title="Search links"
        onClick={() => setOpenState((prev) => !prev)}
        onKeyDown={handleTriggerKeyDown}
        className={`inline-flex h-7 w-7 items-center justify-center rounded-lg border shadow transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70 ${
          menuOpen
            ? 'border-amber-500/60 bg-stone-950/95 text-amber-300'
            : 'border-stone-600/70 bg-stone-950/85 text-stone-200 hover:border-amber-400/70 hover:bg-stone-900 hover:text-amber-200'
        }`}
      >
        <Search className="h-3.5 w-3.5" />
      </button>
      {menuOpen && (
        <div
          id={menuId}
          ref={panelRef}
          popover="manual"
          role="menu"
          aria-label={`Search links for ${ariaTargetLabel}`}
          style={popoverStyle}
          onKeyDown={handleMenuKeyDown}
          className="animate-popover-in absolute z-40 m-0 w-56 overflow-y-auto rounded-xl border border-stone-700/80 bg-stone-900/95 theme-popover-shadow backdrop-blur-xl"
        >
          <div className="py-1">
            {links.length > 0 ? (
              links.map((link) => {
                const siteKey: ExternalLinkSiteId =
                  link.siteId ??
                  (link.id in EXTERNAL_LINK_SITE_VISUALS
                    ? (link.id as ExternalLinkSiteId)
                    : 'custom');
                const visual = EXTERNAL_LINK_SITE_VISUALS[siteKey];
                const Icon = visual.icon;
                const linkAriaLabel =
                  link.siteId === 'audible' && item.source === 'audible'
                    ? `View ${item.title} on Audible`
                    : `Search ${link.label} for ${item.title}`;
                return (
                  <a
                    key={link.id}
                    role="menuitem"
                    href={link.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={linkAriaLabel}
                    onClick={() => setOpenState(false)}
                    className="group/item flex items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none"
                  >
                    <span
                      aria-hidden="true"
                      className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md ring-1 ${visual.badgeClass}`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                    </span>
                    <span className="min-w-0 flex-1 truncate text-xs font-medium text-stone-100 transition group-hover/item:text-amber-200">
                      {link.label}
                    </span>
                    <ExternalLink
                      aria-hidden="true"
                      className="h-3.5 w-3.5 shrink-0 text-stone-500 transition group-hover/item:text-amber-300"
                    />
                  </a>
                );
              })
            ) : (
              <p className="px-3 py-2.5 text-xs text-stone-400">No search links enabled.</p>
            )}
          </div>
          <div className="border-t border-stone-800/90 bg-stone-950/40 p-1.5">
            <Link
              role="menuitem"
              to="/settings?tab=search-links"
              onClick={() => setOpenState(false)}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-stone-300 transition hover:bg-stone-800/90 hover:text-amber-200 focus:bg-stone-800/90 focus:text-amber-200 focus:outline-none"
            >
              <SlidersHorizontal
                className="h-3.5 w-3.5 shrink-0 text-amber-400"
                aria-hidden="true"
              />
              <span>Customize links</span>
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}

export interface MissingBookInlineLinksProps {
  item: MissingSeriesBookItem;
  seriesName?: string | null;
  align?: 'start' | 'end';
  searchLinksLayout?: readonly SearchLinkLayoutItem[] | null;
  audibleRegion?: AudibleRegion;
}

export function MissingBookInlineLinks({
  item,
  seriesName,
  align = 'start',
  searchLinksLayout: controlledLayout,
  audibleRegion,
}: MissingBookInlineLinksProps) {
  const playerState = useOptionalPlayerPreferences();
  const effectiveLayout =
    controlledLayout !== undefined
      ? controlledLayout
      : playerState
        ? playerState.searchLinksLayout
        : readStoredSearchLinksLayout();

  const links = useMemo(
    () =>
      buildMissingBookExternalLinks(item, {
        region: audibleRegion ?? readStoredAudibleRegion(),
        seriesName,
        searchLinksLayout: effectiveLayout,
      }),
    [item, audibleRegion, seriesName, effectiveLayout]
  );

  return (
    <div
      className={`flex flex-wrap items-center gap-1.5 ${
        align === 'end' ? 'justify-end' : 'justify-start'
      }`}
    >
      {links.length > 0 ? (
        links.map((link, idx) => (
          <a
            key={link.id}
            href={link.href}
            target="_blank"
            rel="noopener noreferrer"
            className={`inline-flex max-w-[8.5rem] items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-medium transition ${
              idx === 0
                ? 'border-amber-500/40 bg-stone-950/80 text-amber-300 hover:bg-amber-500/20'
                : 'border-stone-600/70 bg-stone-950/80 text-stone-200 hover:border-stone-400 hover:bg-stone-800 hover:text-stone-50'
            }`}
          >
            <span className="truncate">{link.label}</span>
            <ExternalLink className="h-3 w-3 shrink-0" />
          </a>
        ))
      ) : (
        <Link
          to="/settings?tab=search-links"
          className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-stone-700/80 bg-stone-950/80 px-2.5 py-0.5 text-xs font-medium text-stone-400 transition hover:border-amber-500/40 hover:text-amber-300"
        >
          <SlidersHorizontal className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span>Customize links</span>
        </Link>
      )}
    </div>
  );
}
