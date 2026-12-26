import { Menu } from '@base-ui/react/menu';
import { ExternalLink, Search, SlidersHorizontal } from 'lucide-react';
import { useCallback, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { usePlayerShallow } from '../../context/PlayerContext';
import {
  buildMissingBookExternalLinks,
  type ExternalLinkSiteId,
  readStoredAudibleRegion,
  readStoredSearchLinksLayout,
} from '../../lib/external-links';
import {
  getFloatingViewportPadding,
  handleMenuItemsKeyDown,
  mapHorizontalAlign,
  usePopoverScrollMask,
} from '../../lib/floating-viewport';
import type { MissingSeriesBookItem } from '../../lib/series-missing';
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
  const { mounted, searchLinksLayout } = usePlayerShallow((s) => ({
    mounted: s.mounted,
    searchLinksLayout: s.searchLinksLayout,
  }));
  const [menuOpen, setMenuOpen] = useState(false);
  const popupRef = useRef<HTMLDivElement | null>(null);
  const [popupEl, setPopupEl] = useState<HTMLDivElement | null>(null);

  const effectiveLayout =
    controlledLayout !== undefined
      ? controlledLayout
      : mounted
        ? searchLinksLayout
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

  const scrollMaskStyle = usePopoverScrollMask(menuOpen, popupEl, links.length);

  const menuOpenRef = useRef(menuOpen);
  menuOpenRef.current = menuOpen;

  const setOpenState = useCallback(
    (next: boolean | ((prev: boolean) => boolean)) => {
      const prev = menuOpenRef.current;
      const resolved = typeof next === 'function' ? next(prev) : next;
      menuOpenRef.current = resolved;
      setMenuOpen(resolved);
      if (resolved !== prev) onOpenChange?.(resolved);
    },
    [onOpenChange]
  );

  return (
    <div className={className}>
      <Menu.Root open={menuOpen} onOpenChange={(nextOpen) => setOpenState(nextOpen)} modal={false}>
        <Menu.Trigger
          aria-label={`Search links for ${ariaTargetLabel}`}
          title="Search links"
          className={`inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border shadow transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70 ${
            menuOpen
              ? 'border-amber-500/60 bg-stone-950/95 text-amber-300'
              : 'border-stone-600/70 bg-stone-950/85 text-stone-200 hover:border-amber-400/70 hover:bg-stone-900 hover:text-amber-200'
          }`}
        >
          <Search className="h-3.5 w-3.5" />
        </Menu.Trigger>
        {menuOpen && (
          <Menu.Portal>
            <Menu.Positioner
              side="bottom"
              align={mapHorizontalAlign(align)}
              sideOffset={6}
              collisionPadding={getFloatingViewportPadding(8)}
              className="z-[64]"
            >
              <Menu.Popup
                ref={(el) => {
                  popupRef.current = el;
                  setPopupEl(el);
                }}
                aria-label={`Search links for ${ariaTargetLabel}`}
                style={scrollMaskStyle}
                onKeyDown={(e) => handleMenuItemsKeyDown(e, popupRef.current)}
                className="animate-popover-in m-0 max-h-[var(--available-height)] w-56 overflow-y-auto rounded-xl border border-stone-700/80 bg-stone-900/95 theme-popover-shadow backdrop-blur-xl outline-none"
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
                        <Menu.LinkItem
                          key={link.id}
                          href={link.href}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={linkAriaLabel}
                          onClick={() => setOpenState(false)}
                          className="group/item flex items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none data-[highlighted]:bg-stone-800/90"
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
                        </Menu.LinkItem>
                      );
                    })
                  ) : (
                    <p className="px-3 py-2.5 text-xs text-stone-400">No search links enabled.</p>
                  )}
                </div>
                <div className="border-t border-stone-800/90 bg-stone-950/40 p-1.5">
                  <Menu.Item
                    render={
                      <Link to="/settings?tab=search-links" onClick={() => setOpenState(false)} />
                    }
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-stone-300 transition hover:bg-stone-800/90 hover:text-amber-200 focus:bg-stone-800/90 focus:text-amber-200 focus:outline-none data-[highlighted]:bg-stone-800/90 data-[highlighted]:text-amber-200"
                  >
                    <SlidersHorizontal
                      className="h-3.5 w-3.5 shrink-0 text-amber-400"
                      aria-hidden="true"
                    />
                    <span>Customize links</span>
                  </Menu.Item>
                </div>
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        )}
      </Menu.Root>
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
  const { mounted, searchLinksLayout } = usePlayerShallow((s) => ({
    mounted: s.mounted,
    searchLinksLayout: s.searchLinksLayout,
  }));
  const effectiveLayout =
    controlledLayout !== undefined
      ? controlledLayout
      : mounted
        ? searchLinksLayout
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
