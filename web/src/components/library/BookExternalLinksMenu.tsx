import { Popover } from '@base-ui/react/popover';
import { ChevronDown, ExternalLink, Globe, Link2, SlidersHorizontal } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { usePlayerShallow } from '../../context/PlayerContext';
import {
  AUDIBLE_REGION_OPTIONS,
  buildBookExternalLinks,
  buildCustomSearchUrl,
  buildSeriesExternalLinks,
  cleanSeriesSearchName,
  type ExternalLinkItem,
  type ExternalLinkSiteId,
  getPrimaryAuthor,
  isValidAudibleRegion,
  normalizeCustomSearchLinks,
  parseCustomSearchLinkLayoutId,
  readStoredCustomSearchLinks,
  readStoredSearchLinksLayout,
  resolveSearchLinksLayout,
} from '../../lib/external-links';
import {
  getFloatingViewportPadding,
  handleMenuItemsKeyDown,
  mapHorizontalAlign,
} from '../../lib/floating-viewport';
import type { MissingSeriesBookItem } from '../../lib/series-missing';
import { ScrollableMenuArea } from '../ui/ScrollableMenuArea';
import type {
  AudibleRegion,
  BookSummary,
  CustomSearchLink,
  SearchLinkLayoutItem,
} from '../../types/api';
import { Select } from '../ui/Select';
import { EXTERNAL_LINK_SITE_VISUALS } from './external-link-visuals';

interface MissingSequenceLink {
  key: string;
  badge: string;
  href: string;
  label: string;
}

interface ExternalLinksMenuProps {
  links: ExternalLinkItem[];
  ariaLabel: string;
  resetKey: string;
  region: AudibleRegion;
  onRegionChange: (region: AudibleRegion) => void;
  align?: 'left' | 'right';
  size?: 'md' | 'sm' | 'xs';
  variant?: 'default' | 'ghost';
  /** Render as a square icon button in narrow containers (< @lg) and reveal label + chevron at @lg+. */
  responsiveCompact?: boolean;
  /** Render as a square icon-only button on mobile (< sm) and reveal label + chevron at sm+. */
  iconOnlyOnMobile?: boolean;
  /** Hide the "Links" text label while keeping the icon and dropdown chevron. */
  hideLabel?: boolean;
  /** Hide the "Links" text label on mobile (< sm) while keeping the icon and dropdown chevron. */
  hideLabelOnMobile?: boolean;
  missingSequenceLinks?: MissingSequenceLink[];
  missingSequenceSectionLabel?: string;
  customSearchLinks?: CustomSearchLink[];
  disabled?: boolean;
}

interface BookExternalLinksMenuProps {
  book: Pick<BookSummary, 'id' | 'title' | 'author' | 'authors' | 'asin'>;
  region: AudibleRegion;
  onRegionChange: (region: AudibleRegion) => void;
  customSearchLinks?: CustomSearchLink[];
  searchLinksLayout?: SearchLinkLayoutItem[] | null;
  onCustomSearchLinksChange?: (links: CustomSearchLink[]) => void;
  align?: 'left' | 'right';
  size?: 'md' | 'sm' | 'xs';
  variant?: 'default' | 'ghost';
  /** Render as a square icon button in narrow containers (< @lg) and reveal label + chevron at @lg+. */
  responsiveCompact?: boolean;
  /** Render as a square icon-only button on mobile (< sm) and reveal label + chevron at sm+. */
  iconOnlyOnMobile?: boolean;
  /** Hide the "Links" text label while keeping the icon and dropdown chevron. */
  hideLabel?: boolean;
  /** Hide the "Links" text label on mobile (< sm) while keeping the icon and dropdown chevron. */
  hideLabelOnMobile?: boolean;
  disabled?: boolean;
}

interface SeriesExternalLinksMenuProps {
  series: {
    id: string;
    name: string;
    author?: string | null;
    authors?: Array<{ name: string }>;
  };
  missingSequences?: number[];
  missingBooks?: MissingSeriesBookItem[];
  region: AudibleRegion;
  onRegionChange: (region: AudibleRegion) => void;
  customSearchLinks?: CustomSearchLink[];
  searchLinksLayout?: SearchLinkLayoutItem[] | null;
  onCustomSearchLinksChange?: (links: CustomSearchLink[]) => void;
  align?: 'left' | 'right';
  size?: 'md' | 'sm';
  responsiveCompact?: boolean;
  /** Render as a square icon-only button on mobile (< sm) and reveal label + chevron at sm+. */
  iconOnlyOnMobile?: boolean;
}

export function ExternalLinksMenuInner({
  links,
  ariaLabel,
  resetKey,
  region,
  onRegionChange,
  align = 'left',
  size = 'md',
  variant = 'default',
  responsiveCompact = false,
  iconOnlyOnMobile = false,
  hideLabel = false,
  hideLabelOnMobile = false,
  missingSequenceLinks,
  missingSequenceSectionLabel,
  customSearchLinks,
  disabled = false,
}: ExternalLinksMenuProps) {
  const [open, setOpen] = useState(false);
  const [instantClose, setInstantClose] = useState(false);
  const popupRef = useRef<HTMLDivElement | null>(null);
  const regionSelectId = useId();

  // Close popover when switching to a different entity or when disabled
  useEffect(() => {
    setOpen(false);
  }, [resetKey]);

  useEffect(() => {
    if (disabled) {
      setOpen(false);
    }
  }, [disabled]);

  const isGhost = variant === 'ghost';

  const sizeClass = isGhost
    ? responsiveCompact
      ? 'h-9 w-9 @lg:w-auto @lg:px-2.5'
      : 'h-9 px-2.5'
    : size === 'xs'
      ? hideLabel
        ? 'h-[26px] px-1.5'
        : hideLabelOnMobile
          ? 'h-[26px] px-1.5 sm:h-auto sm:px-2.5 sm:py-1'
          : 'px-2.5 py-1'
      : size === 'sm'
        ? iconOnlyOnMobile
          ? 'h-9 w-9 sm:w-auto sm:px-3'
          : 'h-9 px-3'
        : responsiveCompact
          ? 'h-10 w-10 @lg:w-auto @lg:px-3.5'
          : 'h-10 px-3.5';

  const iconClass =
    size === 'xs'
      ? 'h-3 w-3 shrink-0'
      : isGhost
        ? 'h-3.5 w-3.5 shrink-0'
        : size === 'sm'
          ? 'h-4 w-4 shrink-0 sm:h-3.5 sm:w-3.5'
          : 'h-4 w-4 shrink-0';

  const buttonToneClass = isGhost
    ? open
      ? 'bg-amber-500/15 text-amber-200 ring-1 ring-inset ring-amber-500/35'
      : 'text-stone-400 hover:bg-stone-800/80 hover:text-stone-100'
    : open
      ? 'border border-amber-500/40 bg-amber-500/15 text-amber-200'
      : size === 'xs'
        ? 'border border-amber-500/30 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20'
        : size === 'sm'
          ? 'border border-stone-800 bg-stone-900 text-stone-200 hover:border-amber-500/40 hover:text-amber-300'
          : 'border border-stone-800 bg-stone-900 text-stone-300 hover:border-stone-700 hover:bg-stone-800 hover:text-stone-100';

  const radiusClass = isGhost || size === 'xs' ? 'rounded-lg' : 'rounded-xl';

  return (
    <div className={`relative ${responsiveCompact || isGhost ? 'shrink-0' : ''}`}>
      <Popover.Root
        open={open && !disabled}
        onOpenChange={(nextOpen) => {
          if (disabled && nextOpen) return;
          if (nextOpen) setInstantClose(false);
          setOpen(nextOpen);
        }}
        modal={false}
      >
        <Popover.Trigger
          disabled={disabled}
          aria-haspopup="menu"
          aria-label="External links"
          title={
            links.length > 0
              ? `External links (${links.map((l) => l.label).join(', ')})`
              : 'External search links'
          }
          className={`inline-flex cursor-pointer items-center justify-center ${
            hideLabel && size === 'xs'
              ? 'gap-1'
              : hideLabelOnMobile && size === 'xs'
                ? 'gap-1 sm:gap-1.5'
                : 'gap-1.5'
          } whitespace-nowrap text-xs font-medium disabled:cursor-not-allowed disabled:opacity-50 ${
            instantClose ? 'transition-none' : 'transition'
          } ${radiusClass} ${sizeClass} ${buttonToneClass}`}
        >
          <Link2
            className={`${iconClass} ${!isGhost && size === 'sm' && !open ? 'text-amber-400' : ''}`}
          />
          {!hideLabel && (
            <span
              className={
                iconOnlyOnMobile || hideLabelOnMobile
                  ? 'hidden sm:inline'
                  : responsiveCompact
                    ? 'hidden @lg:inline'
                    : undefined
              }
            >
              Links
            </span>
          )}
          <ChevronDown
            className={`${size === 'xs' ? 'h-3 w-3' : 'h-3.5 w-3.5'} shrink-0 ${
              instantClose ? 'transition-none' : 'transition-transform'
            } ${
              iconOnlyOnMobile ? 'hidden sm:inline' : responsiveCompact ? 'hidden @lg:inline' : ''
            } ${
              open
                ? 'rotate-180 text-amber-300'
                : size === 'xs'
                  ? 'text-amber-300/80'
                  : isGhost
                    ? 'text-stone-500'
                    : 'text-stone-400'
            }`}
          />
        </Popover.Trigger>

        {open && !disabled && (
          <Popover.Portal>
            <Popover.Positioner
              side="bottom"
              align={mapHorizontalAlign(align)}
              sideOffset={6}
              collisionPadding={getFloatingViewportPadding(8)}
              className="z-[64]"
            >
              <Popover.Popup
                ref={popupRef}
                role="menu"
                aria-label={ariaLabel}
                initialFocus={popupRef}
                onKeyDown={(e) => handleMenuItemsKeyDown(e, popupRef.current)}
                className="animate-popover-in m-0 flex max-h-[var(--available-height)] w-64 flex-col overflow-hidden rounded-xl border border-stone-700/80 bg-stone-900/95 theme-popover-shadow backdrop-blur-xl outline-none"
              >
                <ScrollableMenuArea>
                  <div className="py-1.5">
                    {links.length > 0 ? (
                      links.map((link) => {
                        const siteKey: ExternalLinkSiteId =
                          link.siteId ??
                          (link.id in EXTERNAL_LINK_SITE_VISUALS
                            ? (link.id as ExternalLinkSiteId)
                            : 'custom');
                        const visual = EXTERNAL_LINK_SITE_VISUALS[siteKey];
                        const Icon = visual.icon;
                        return (
                          <a
                            key={link.id}
                            role="menuitem"
                            href={link.href}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={() => {
                              setInstantClose(true);
                              setOpen(false);
                            }}
                            className="group flex items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none"
                          >
                            <span
                              aria-hidden="true"
                              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ring-1 ${visual.badgeClass}`}
                            >
                              <Icon className="h-3.5 w-3.5" />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-xs font-medium text-stone-100 transition group-hover:text-amber-200">
                                {link.label}
                              </span>
                              <span className="block truncate text-[11px] text-stone-400">
                                {link.description}
                              </span>
                            </span>
                            <ExternalLink
                              aria-hidden="true"
                              className="h-3.5 w-3.5 shrink-0 text-stone-500 transition group-hover:text-amber-300"
                            />
                          </a>
                        );
                      })
                    ) : (
                      <p className="px-3 py-2.5 text-xs text-stone-400">No search links enabled.</p>
                    )}
                  </div>

                  {missingSequenceLinks && missingSequenceLinks.length > 0 && (
                    <div className="border-t border-stone-800/90 px-3 py-2">
                      <div className="mb-1.5 text-[11px] font-medium text-stone-400">
                        {missingSequenceSectionLabel ?? 'Missing books'}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {missingSequenceLinks.map((item) => (
                          <a
                            key={item.key}
                            role="menuitem"
                            href={item.href}
                            target="_blank"
                            rel="noopener noreferrer"
                            title={item.label}
                            onClick={() => {
                              setInstantClose(true);
                              setOpen(false);
                            }}
                            className="inline-flex max-w-[140px] items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-300 transition hover:border-emerald-400/50 hover:bg-emerald-500/20 hover:text-emerald-200 focus:outline-none focus:ring-1 focus:ring-emerald-400/50"
                          >
                            <span className="truncate">{item.badge}</span>
                            <ExternalLink
                              aria-hidden="true"
                              className="h-2.5 w-2.5 shrink-0 opacity-80"
                            />
                          </a>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="space-y-2 border-t border-stone-800/90 bg-stone-950/40 px-3 py-2">
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor={regionSelectId}
                        className="inline-flex items-center gap-1.5 text-[11px] font-medium text-stone-400"
                      >
                        <Globe className="h-3.5 w-3.5 shrink-0 text-stone-500" aria-hidden="true" />
                        Region
                      </label>
                      <Select
                        id={regionSelectId}
                        value={region}
                        ariaLabel="Audible and Amazon storefront region"
                        onChange={(v) => {
                          if (isValidAudibleRegion(v)) {
                            onRegionChange(v);
                          }
                        }}
                        size="xs"
                        variant="surface"
                        align="right"
                        triggerClassName="border-stone-700/80 font-medium"
                        options={AUDIBLE_REGION_OPTIONS.map((opt) => ({
                          value: opt.value,
                          label: opt.shortLabel,
                        }))}
                      />
                    </div>

                    <Link
                      to="/settings?tab=search-links"
                      onClick={() => setOpen(false)}
                      className="flex w-full items-center justify-between gap-2 rounded-md border border-stone-800 bg-stone-900/80 px-2.5 py-1.5 text-[11px] font-medium text-stone-300 transition hover:border-stone-700 hover:bg-stone-800 hover:text-stone-100"
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <SlidersHorizontal className="h-3 w-3 text-amber-400" aria-hidden="true" />
                        Customize search links
                      </span>
                      {customSearchLinks && customSearchLinks.length > 0 && (
                        <span className="rounded bg-stone-800 px-1.5 py-0.5 text-[10px] text-stone-400">
                          {customSearchLinks.length}
                        </span>
                      )}
                    </Link>
                  </div>
                </ScrollableMenuArea>
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        )}
      </Popover.Root>
    </div>
  );
}

function ExternalLinksMenu(props: ExternalLinksMenuProps) {
  return <ExternalLinksMenuInner {...props} />;
}

export function BookExternalLinksMenu({
  book,
  region,
  onRegionChange,
  customSearchLinks: controlledCustomSearchLinks,
  searchLinksLayout: controlledSearchLinksLayout,
  align = 'left',
  size = 'md',
  variant = 'default',
  responsiveCompact = false,
  iconOnlyOnMobile = false,
  hideLabel = false,
  hideLabelOnMobile = false,
  disabled = false,
}: BookExternalLinksMenuProps) {
  const { mounted, searchLinksLayout } = usePlayerShallow((s) => ({
    mounted: s.mounted,
    searchLinksLayout: s.searchLinksLayout,
  }));
  const [localCustomLinks] = useState<CustomSearchLink[]>(() =>
    controlledCustomSearchLinks !== undefined ? [] : readStoredCustomSearchLinks()
  );

  const customSearchLinks =
    controlledCustomSearchLinks !== undefined
      ? normalizeCustomSearchLinks(controlledCustomSearchLinks)
      : localCustomLinks;

  const effectiveSearchLinksLayout =
    controlledSearchLinksLayout !== undefined
      ? controlledSearchLinksLayout
      : mounted
        ? searchLinksLayout
        : readStoredSearchLinksLayout();

  const links = useMemo(
    () => buildBookExternalLinks(book, region, customSearchLinks, effectiveSearchLinksLayout),
    [
      book.title,
      book.author,
      book.authors,
      book.asin,
      region,
      customSearchLinks,
      effectiveSearchLinksLayout,
    ]
  );

  return (
    <ExternalLinksMenu
      links={links}
      ariaLabel={`External links for ${book.title}`}
      resetKey={book.id}
      region={region}
      onRegionChange={onRegionChange}
      align={align}
      size={size}
      variant={variant}
      responsiveCompact={responsiveCompact}
      iconOnlyOnMobile={iconOnlyOnMobile}
      hideLabel={hideLabel}
      hideLabelOnMobile={hideLabelOnMobile}
      customSearchLinks={customSearchLinks}
      disabled={disabled}
    />
  );
}

export function SeriesExternalLinksMenu({
  series,
  missingSequences,
  missingBooks,
  region,
  onRegionChange,
  customSearchLinks: controlledCustomSearchLinks,
  searchLinksLayout: controlledSearchLinksLayout,
  align = 'right',
  size = 'sm',
  responsiveCompact = false,
  iconOnlyOnMobile = false,
}: SeriesExternalLinksMenuProps) {
  const { mounted, searchLinksLayout } = usePlayerShallow((s) => ({
    mounted: s.mounted,
    searchLinksLayout: s.searchLinksLayout,
  }));
  const [localCustomLinks] = useState<CustomSearchLink[]>(() =>
    controlledCustomSearchLinks !== undefined ? [] : readStoredCustomSearchLinks()
  );

  const customSearchLinks =
    controlledCustomSearchLinks !== undefined
      ? normalizeCustomSearchLinks(controlledCustomSearchLinks)
      : localCustomLinks;

  const effectiveSearchLinksLayout =
    controlledSearchLinksLayout !== undefined
      ? controlledSearchLinksLayout
      : mounted
        ? searchLinksLayout
        : readStoredSearchLinksLayout();

  const links = useMemo(
    () => buildSeriesExternalLinks(series, region, customSearchLinks, effectiveSearchLinksLayout),
    [
      series.name,
      series.author,
      series.authors,
      region,
      customSearchLinks,
      effectiveSearchLinksLayout,
    ]
  );

  const firstCustomLink = useMemo(() => {
    const resolved = resolveSearchLinksLayout(effectiveSearchLinksLayout, customSearchLinks);
    for (const entry of resolved) {
      if (!entry.enabled) continue;
      const customId = parseCustomSearchLinkLayoutId(entry.id);
      if (!customId) continue;
      const found = customSearchLinks.find((link) => link.id === customId);
      if (found) return found;
    }
    return undefined;
  }, [effectiveSearchLinksLayout, customSearchLinks]);
  const missingSequenceLinks = useMemo<MissingSequenceLink[] | undefined>(() => {
    if (!firstCustomLink) return undefined;
    const cleanedSeries = cleanSeriesSearchName(series.name);
    const author = getPrimaryAuthor(series) ?? '';

    if (missingBooks && missingBooks.length > 0) {
      return missingBooks.map((book) => {
        const matchedLink =
          book.customSearchLinks.find((link) => link.id === firstCustomLink.id) ??
          book.customSearchLinks[0];
        const href =
          matchedLink?.href ??
          buildCustomSearchUrl(firstCustomLink.urlTemplate, {
            title: book.source === 'audible' ? book.title : undefined,
            series: cleanedSeries,
            author: book.authorLabel ?? author,
            sequence: book.sequence ?? undefined,
          });
        const badge = book.sequence ? `#${book.sequence}` : book.title;
        const label =
          book.source === 'audible'
            ? `Search ${firstCustomLink.label} for ${book.title}${book.sequence ? ` (#${book.sequence})` : ''}`
            : `Search ${firstCustomLink.label} for ${series.name}${book.sequence ? ` #${book.sequence}` : ''}`;
        return {
          key: book.key,
          badge,
          href,
          label,
        };
      });
    }

    if (!missingSequences || missingSequences.length === 0) return undefined;
    return missingSequences.map((sequence) => {
      const href = buildCustomSearchUrl(firstCustomLink.urlTemplate, {
        series: cleanedSeries,
        author,
        sequence,
      });
      return {
        key: `seq-${sequence}`,
        badge: `#${sequence}`,
        href,
        label: `Search ${firstCustomLink.label} for ${series.name} #${sequence}`,
      };
    });
  }, [missingBooks, missingSequences, series.name, series.author, series.authors, firstCustomLink]);

  return (
    <ExternalLinksMenu
      links={links}
      ariaLabel={`External links for ${series.name} series`}
      resetKey={series.id}
      region={region}
      onRegionChange={onRegionChange}
      align={align}
      size={size}
      responsiveCompact={responsiveCompact}
      iconOnlyOnMobile={iconOnlyOnMobile}
      missingSequenceLinks={missingSequenceLinks}
      missingSequenceSectionLabel={
        firstCustomLink ? `Missing books on ${firstCustomLink.label}` : undefined
      }
      customSearchLinks={customSearchLinks}
    />
  );
}
