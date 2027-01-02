import {
  Activity,
  AlertTriangle,
  BarChart3,
  BookHeadphones,
  Folders,
  HardDriveDownload,
  Home,
  Inbox,
  LayoutGrid,
  Mic,
  PanelLeftClose,
  PanelLeftOpen,
  Trash2,
  UserRound,
  X,
} from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  extractLibraryIdFromPath,
  getActiveNavKey,
  getExactTopLevelNavKey,
  getNavPages,
  isEbookReaderPathname,
  type NavPageKey,
} from '../../lib/library-routes';
import { isMoreNavActive, partitionMobileNavPages } from '../../lib/mobile-nav';
import {
  hideNativeNavState,
  NATIVE_NAVIGATE_EVENT,
  supportsNativeBottomChrome,
  syncNativeNavState,
  useNativeBottomChrome,
} from '../../lib/native-bridge';
import { prefetchNavData } from '../../lib/nav-prefetch';
import { preloadNavRoute } from '../../lib/route-preload';
import { useElementHeightVar } from '../../lib/useElementHeightVar';
import { DESKTOP_MEDIA_QUERY, useMediaQuery } from '../../lib/useMediaQuery';
import { Modal } from '../ui/Modal';

export interface SidebarCounts {
  books: number;
  series: number;
  authors: number;
  downloads: number;
  inbox: number;
  issues: number;
}

export const NAV_COUNT_KEYS: Partial<Record<NavPageKey, keyof SidebarCounts>> = {
  library: 'books',
  authors: 'authors',
  downloads: 'downloads',
  inbox: 'inbox',
};

interface SidebarProps {
  activeLibraryId: string | null;
  collapsed: boolean;
  isAdmin: boolean;
  showDownloads?: boolean;
  counts: SidebarCounts;
  onToggleCollapse: () => void;
  onMobilePlayerSlotChange?: (el: HTMLDivElement | null) => void;
}

interface NavItemEntry {
  key: NavPageKey;
  label: string;
  to: string;
  icon: typeof Home;
  countKey?: keyof SidebarProps['counts'];
  isActive: boolean;
}

interface MobileBottomNavProps {
  pathname: string;
  isAdmin: boolean;
  activeNavKey: NavPageKey | null;
  navItems: NavItemEntry[];
  counts: SidebarProps['counts'];
  onPlayerSlotChange?: (el: HTMLDivElement | null) => void;
}

const PERSONAL_NAV_KEYS = new Set<NavPageKey>(['stats', 'collections', 'downloads']);
const ADMIN_NAV_KEYS = new Set<NavPageKey>(['inbox', 'history', 'recycle-bin', 'issues']);

function formatCompactBadgeCount(count: number): string {
  return count > 99 ? '99+' : String(count);
}

/**
 * Returns true when the current URL is already at `target` (ignoring purely sort-only
 * query params like `sort`/`dir` so clicking an active top-level nav item scrolls to top
 * instead of pushing a duplicate history entry or dropping the user's sort preference).
 */
function isSameTopLevelUrl(pathname: string, search: string, target: string): boolean {
  if (`${pathname}${search}` === target) return true;
  if (pathname !== target || !search) return false;
  const params = new URLSearchParams(search);
  for (const key of params.keys()) {
    if (key !== 'sort' && key !== 'dir') {
      return false;
    }
  }
  return true;
}

function MobileBottomNav({
  pathname,
  isAdmin,
  activeNavKey,
  navItems,
  counts,
  onPlayerSlotChange,
}: MobileBottomNavProps) {
  const bottomNavRef = useRef<HTMLElement | null>(null);
  useElementHeightVar(bottomNavRef, '--app-bottom-nav-height', undefined, '0px');

  const [moreOpen, setMoreOpen] = useState(false);

  useEffect(() => {
    setMoreOpen(false);
  }, [pathname]);

  const { primary: primaryItems, overflow: overflowItems } = useMemo(
    () => partitionMobileNavPages(navItems),
    [navItems]
  );

  const navigate = useNavigate();
  const useNativeChrome = useNativeBottomChrome();

  useEffect(() => {
    if (!useNativeChrome) return;
    const onNativeNavigate = (ev: Event) => {
      const path = (ev as CustomEvent<string>).detail;
      if (typeof path === 'string' && path) {
        if (isSameTopLevelUrl(pathname, window.location.search, path)) {
          if (window.scrollY > 0) {
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }
        } else if (path === pathname && window.scrollY > 0) {
          window.scrollTo({ top: 0, behavior: 'smooth' });
        } else {
          void navigate(path);
        }
      }
    };
    window.addEventListener(NATIVE_NAVIGATE_EVENT, onNativeNavigate);
    return () => {
      window.removeEventListener(NATIVE_NAVIGATE_EVENT, onNativeNavigate);
    };
  }, [navigate, pathname, useNativeChrome]);

  const isReaderRoute = isEbookReaderPathname(pathname);

  useEffect(() => {
    if (!useNativeChrome) return;
    if (isReaderRoute) {
      hideNativeNavState();
      return;
    }
    const primary = primaryItems.map((item) => ({
      key: item.key,
      label: item.label,
      to: item.to,
      isActive: item.isActive,
      badge:
        item.key === 'downloads' && counts.downloads > 0
          ? formatCompactBadgeCount(counts.downloads)
          : null,
    }));
    const overflow = overflowItems.map((item) => ({
      key: item.key,
      label: item.label,
      to: item.to,
      isActive: item.isActive,
      badge:
        item.key === 'downloads' && counts.downloads > 0
          ? formatCompactBadgeCount(counts.downloads)
          : item.key === 'inbox' && counts.inbox > 0
            ? formatCompactBadgeCount(counts.inbox)
            : item.key === 'issues' && counts.issues > 0
              ? formatCompactBadgeCount(counts.issues)
              : null,
    }));
    syncNativeNavState({
      visible: true,
      activeKey: activeNavKey,
      primary,
      overflow,
      hasMoreBadge: counts.inbox > 0 || counts.issues > 0,
    });
  }, [
    activeNavKey,
    counts.downloads,
    counts.inbox,
    counts.issues,
    isReaderRoute,
    overflowItems,
    primaryItems,
    useNativeChrome,
  ]);

  useLayoutEffect(() => {
    if (!useNativeChrome) return;
    document.documentElement.style.setProperty(
      '--app-bottom-nav-height',
      'var(--native-bottom-chrome-height, 0px)'
    );
    let lastPersistedInsetsKey: string | null = null;
    const persistCachedInsets = () => {
      try {
        const rootStyle = document.documentElement.style;
        const top = parseInt(rootStyle.getPropertyValue('--native-inset-top'), 10);
        const bottom = parseInt(rootStyle.getPropertyValue('--native-inset-bottom'), 10);
        const bottomChrome = parseInt(
          rootStyle.getPropertyValue('--native-bottom-chrome-height'),
          10
        );
        if (
          Number.isFinite(top) &&
          Number.isFinite(bottom) &&
          Number.isFinite(bottomChrome) &&
          bottomChrome > 0
        ) {
          const nextKey = `${top}|${bottom}|${bottomChrome}`;
          if (nextKey === lastPersistedInsetsKey) return;
          lastPersistedInsetsKey = nextKey;
          window.sessionStorage.setItem(
            'audiobook_native_insets',
            JSON.stringify({ top, bottom, bottomChrome })
          );
        }
      } catch {
        // Ignore storage errors
      }
    };
    persistCachedInsets();
    const observer = new MutationObserver(persistCachedInsets);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['style'],
    });
    return () => {
      observer.disconnect();
      document.documentElement.style.setProperty('--app-bottom-nav-height', '0px');
    };
  }, [useNativeChrome]);

  if (useNativeChrome) {
    return (
      <div
        aria-hidden="true"
        className="native-chrome-glass-backdrop pointer-events-none fixed inset-x-0 bottom-0 z-[31] backdrop-blur-md md:hidden"
        style={{
          height: 'max(0px, calc(var(--native-bottom-chrome-height, 0px) - 1px))',
          transform: 'translateZ(0)',
        }}
      />
    );
  }

  const exactTopLevelKey = getExactTopLevelNavKey(pathname, isAdmin);
  const moreActive = isMoreNavActive(activeNavKey, overflowItems);
  const issuesItem = overflowItems.find((item) => item.key === 'issues') ?? null;
  const standardOverflowItems = overflowItems.filter((item) => item.key !== 'issues');
  const hasIssuesBadge = Boolean(issuesItem && counts.issues > 0);
  const isIssuesActive = issuesItem?.isActive ?? false;

  return (
    <>
      <div
        data-mobile-dock="true"
        className="pointer-events-none fixed inset-x-0 bottom-0 z-[32] flex flex-col md:hidden"
      >
        <div
          data-mobile-dock-backdrop="true"
          aria-hidden="true"
          className="mobile-bottom-dock ambient-glass-bar pointer-events-none absolute inset-0 border-t border-stone-800/80 bg-stone-950/80 theme-sheet-shadow backdrop-blur-md"
        />
        <div
          ref={onPlayerSlotChange}
          data-mobile-player-dock="true"
          className="pointer-events-auto relative z-[1] w-full"
        />
        <nav
          ref={bottomNavRef}
          data-mobile-bottom-nav="true"
          aria-label="Primary navigation"
          className="pointer-events-auto relative z-[1] w-full"
          style={{
            paddingBottom: 'var(--safe-inset-bottom)',
          }}
        >
          <div data-mobile-bottom-nav-surface="true" className="relative grid grid-cols-5">
            {primaryItems.map((item) => {
              const Icon = item.icon;
              const isActive = item.isActive;
              const downloadBadge =
                item.key === 'downloads' && counts.downloads > 0
                  ? formatCompactBadgeCount(counts.downloads)
                  : null;

              return (
                <Link
                  key={item.key}
                  to={item.to}
                  aria-current={isActive ? 'page' : undefined}
                  data-mobile-nav-item="true"
                  data-mobile-nav-active={isActive ? 'true' : undefined}
                  onPointerEnter={() => {
                    preloadNavRoute(item.key);
                    prefetchNavData(item.key, extractLibraryIdFromPath(item.to));
                  }}
                  onFocus={() => {
                    preloadNavRoute(item.key);
                    prefetchNavData(item.key, extractLibraryIdFromPath(item.to));
                  }}
                  onTouchStart={() => {
                    preloadNavRoute(item.key);
                    prefetchNavData(item.key, extractLibraryIdFromPath(item.to));
                  }}
                  onClick={(e) => {
                    setMoreOpen(false);
                    if (isActive && exactTopLevelKey === item.key) {
                      if (window.scrollY > 0) {
                        e.preventDefault();
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      } else if (isSameTopLevelUrl(pathname, window.location.search, item.to)) {
                        e.preventDefault();
                      }
                    }
                  }}
                  className={`relative flex min-h-[54px] flex-col items-center justify-center gap-0.5 px-1 py-1.5 transition active:scale-95 ${
                    isActive ? 'text-amber-400' : 'text-stone-400 hover:text-stone-200'
                  }`}
                >
                  {isActive && (
                    <span
                      aria-hidden="true"
                      data-mobile-nav-indicator="true"
                      className="absolute top-0 h-0.5 w-7 rounded-full bg-amber-400"
                    />
                  )}
                  <span
                    data-mobile-nav-icon="true"
                    className="relative flex items-center justify-center"
                  >
                    <Icon className="h-5 w-5 shrink-0" />
                    {downloadBadge && (
                      <span
                        className={`absolute -right-2.5 -top-1 rounded-full px-1 text-[9px] font-bold leading-3.5 ring-1 ring-stone-950 ${
                          isActive
                            ? 'bg-amber-500/25 text-amber-200'
                            : 'bg-stone-800 text-stone-300'
                        }`}
                      >
                        {downloadBadge}
                      </span>
                    )}
                  </span>
                  <span
                    data-mobile-nav-label="true"
                    className="max-w-full truncate text-[10px] font-medium leading-tight"
                  >
                    {item.label}
                  </span>
                </Link>
              );
            })}

            <button
              type="button"
              onClick={() => setMoreOpen((v) => !v)}
              aria-expanded={moreOpen}
              aria-haspopup="dialog"
              data-mobile-nav-item="true"
              data-mobile-nav-active={moreOpen || moreActive ? 'true' : undefined}
              data-mobile-nav-issues-active={isIssuesActive && !moreOpen ? 'true' : undefined}
              aria-label={
                hasIssuesBadge
                  ? `More navigation (${counts.issues} library ${counts.issues === 1 ? 'issue' : 'issues'})`
                  : 'More navigation'
              }
              className={`relative flex min-h-[54px] flex-col items-center justify-center gap-0.5 px-1 py-1.5 transition active:scale-95 ${
                moreOpen || moreActive
                  ? isIssuesActive && !moreOpen
                    ? 'text-rose-400'
                    : 'text-amber-400'
                  : 'text-stone-400 hover:text-stone-200'
              }`}
            >
              {(moreOpen || moreActive) && (
                <span
                  aria-hidden="true"
                  data-mobile-nav-indicator="true"
                  className={`absolute top-0 h-0.5 w-7 rounded-full ${
                    isIssuesActive && !moreOpen ? 'bg-rose-400' : 'bg-amber-400'
                  }`}
                />
              )}
              <span
                data-mobile-nav-icon="true"
                className="relative flex items-center justify-center"
              >
                <LayoutGrid className="h-5 w-5 shrink-0" />
                {hasIssuesBadge && (
                  <span className="absolute -right-2.5 -top-1 h-4 min-w-[16px] rounded-full bg-rose-500 px-1 text-center text-[9px] font-bold leading-4 text-white ring-1 ring-stone-950">
                    {formatCompactBadgeCount(counts.issues)}
                  </span>
                )}
              </span>
              <span
                data-mobile-nav-label="true"
                className="max-w-full truncate text-[10px] font-medium leading-tight"
              >
                More
              </span>
            </button>
          </div>
        </nav>
      </div>

      {moreOpen &&
        (() => {
          const browseOverflowItems = standardOverflowItems.filter(
            (item) => !ADMIN_NAV_KEYS.has(item.key)
          );
          const adminOverflowItems = standardOverflowItems.filter((item) =>
            ADMIN_NAV_KEYS.has(item.key)
          );
          const hasAdminOverflow = adminOverflowItems.length > 0 || Boolean(issuesItem);
          const renderOverflowCard = (item: NavItemEntry) => {
            const Icon = item.icon;
            const isActive = item.isActive;
            const count = item.countKey ? counts[item.countKey] : null;
            return (
              <Link
                key={item.key}
                to={item.to}
                onPointerEnter={() => {
                  preloadNavRoute(item.key);
                  prefetchNavData(item.key, extractLibraryIdFromPath(item.to));
                }}
                onFocus={() => {
                  preloadNavRoute(item.key);
                  prefetchNavData(item.key, extractLibraryIdFromPath(item.to));
                }}
                onTouchStart={() => {
                  preloadNavRoute(item.key);
                  prefetchNavData(item.key, extractLibraryIdFromPath(item.to));
                }}
                onClick={() => setMoreOpen(false)}
                className={`flex items-center justify-between gap-2 rounded-xl border px-3.5 py-3 text-sm font-medium transition ${
                  isActive
                    ? 'border-amber-500/40 bg-amber-500/15 text-amber-200'
                    : 'border-stone-800/70 bg-stone-900/50 text-stone-200 hover:border-stone-700 hover:bg-stone-900/75'
                }`}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <Icon
                    className={`h-4 w-4 shrink-0 ${isActive ? 'text-amber-400' : 'text-stone-400'}`}
                  />
                  <span className="truncate">{item.label}</span>
                </span>
                {count !== null && count > 0 && (
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                      isActive ? 'bg-amber-500/20 text-amber-200' : 'bg-stone-800 text-stone-400'
                    }`}
                  >
                    {count}
                  </span>
                )}
              </Link>
            );
          };

          return (
            <Modal
              onClose={() => setMoreOpen(false)}
              variant="sheet"
              ariaLabel="More navigation"
              backdropClassName="md:hidden"
              viewportClassName="md:hidden"
              panelClassName="ambient-glass-popover animate-sheet-up relative overflow-y-auto rounded-t-2xl border-t border-stone-800 bg-stone-950/98 px-4 pt-2.5 modal-sheet-safe-bottom theme-sheet-shadow backdrop-blur-xl"
            >
              <div
                className="mx-auto mb-2.5 h-1 w-10 rounded-full bg-stone-700"
                aria-hidden="true"
              />
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-stone-400">
                  Browse
                </h2>
                <button
                  type="button"
                  onClick={() => setMoreOpen(false)}
                  aria-label="Close more navigation"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-stone-400 transition hover:bg-stone-900 hover:text-stone-100"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {browseOverflowItems.length > 0 && (
                <div className="grid grid-cols-2 gap-2">
                  {browseOverflowItems.map(renderOverflowCard)}
                </div>
              )}

              {hasAdminOverflow && (
                <div
                  className={
                    browseOverflowItems.length > 0 ? 'mt-4 border-t border-stone-800/80 pt-3' : ''
                  }
                >
                  <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-stone-400">
                    Library Admin
                  </h3>
                  <div className="grid grid-cols-2 gap-2">
                    {adminOverflowItems.map(renderOverflowCard)}

                    {issuesItem && (
                      <Link
                        to={issuesItem.to}
                        onPointerEnter={() => preloadNavRoute('issues')}
                        onFocus={() => preloadNavRoute('issues')}
                        onTouchStart={() => preloadNavRoute('issues')}
                        onClick={() => setMoreOpen(false)}
                        className={`col-span-2 flex items-center justify-between gap-2 rounded-xl border px-3.5 py-3 text-sm font-medium transition ${
                          isIssuesActive
                            ? 'border-rose-500/60 bg-rose-600/25 text-rose-100'
                            : 'border-rose-500/30 bg-rose-950/60 text-rose-200 hover:bg-rose-900/50 hover:text-rose-100'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
                          <span className="truncate">Library Issues</span>
                        </span>
                        <span
                          className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ${
                            isIssuesActive
                              ? 'bg-rose-500 text-white'
                              : 'bg-rose-500/30 text-rose-200'
                          }`}
                        >
                          {counts.issues}
                        </span>
                      </Link>
                    )}
                  </div>
                </div>
              )}
            </Modal>
          );
        })()}
    </>
  );
}

export function Sidebar({
  activeLibraryId,
  collapsed,
  isAdmin,
  showDownloads = true,
  counts,
  onToggleCollapse,
  onMobilePlayerSlotChange,
}: SidebarProps) {
  const { t } = useTranslation('nav');
  const { pathname, search } = useLocation();
  const isDesktop = useMediaQuery(DESKTOP_MEDIA_QUERY);
  const useNativeChrome = useNativeBottomChrome();

  useEffect(() => {
    if (!supportsNativeBottomChrome()) return;
    if (isDesktop || !useNativeChrome) {
      hideNativeNavState();
    }
  }, [isDesktop, useNativeChrome]);

  const hasIssues = counts.issues > 0;
  const navPages = getNavPages(activeLibraryId, isAdmin, hasIssues, showDownloads);
  const activeNavKey = getActiveNavKey(pathname, isAdmin, search);
  const exactTopLevelKey = getExactTopLevelNavKey(pathname, isAdmin);

  const navMeta: Record<
    NavPageKey,
    {
      icon: typeof Home;
      isActive: boolean;
    }
  > = {
    home: {
      icon: Home,
      isActive: activeNavKey === 'home',
    },
    library: {
      icon: BookHeadphones,
      isActive: activeNavKey === 'library',
    },
    authors: {
      icon: UserRound,
      isActive: activeNavKey === 'authors',
    },
    narrators: {
      icon: Mic,
      isActive: activeNavKey === 'narrators',
    },
    stats: {
      icon: BarChart3,
      isActive: activeNavKey === 'stats',
    },
    collections: {
      icon: Folders,
      isActive: activeNavKey === 'collections',
    },
    downloads: {
      icon: HardDriveDownload,
      isActive: activeNavKey === 'downloads',
    },
    inbox: {
      icon: Inbox,
      isActive: activeNavKey === 'inbox',
    },
    issues: {
      icon: AlertTriangle,
      isActive: activeNavKey === 'issues',
    },
    history: {
      icon: Activity,
      isActive: activeNavKey === 'history',
    },
    'recycle-bin': {
      icon: Trash2,
      isActive: activeNavKey === 'recycle-bin',
    },
  };

  const navLabels: Record<NavPageKey, string> = {
    home: t('items.home'),
    library: t('items.library'),
    authors: t('items.authors'),
    narrators: t('items.narrators'),
    stats: t('items.stats'),
    collections: t('items.collections'),
    downloads: t('items.downloads'),
    inbox: t('items.inbox'),
    issues: t('items.issues'),
    history: t('items.history'),
    'recycle-bin': t('items.recycleBin'),
  };

  const allNavItems: NavItemEntry[] = navPages.map((page) => ({
    ...page,
    label: navLabels[page.key] ?? page.label,
    ...navMeta[page.key],
    countKey: NAV_COUNT_KEYS[page.key],
  }));
  const navItems = allNavItems.filter((item) => item.key !== 'issues');

  const issuesPage = navPages.find((page) => page.key === 'issues') ?? null;
  const isIssuesActive = navMeta.issues.isActive;

  if (!isDesktop) {
    return (
      <MobileBottomNav
        pathname={pathname}
        isAdmin={isAdmin}
        activeNavKey={activeNavKey}
        navItems={allNavItems}
        counts={counts}
        onPlayerSlotChange={onMobilePlayerSlotChange}
      />
    );
  }

  return (
    <aside
      data-desktop-sidebar="true"
      style={{ viewTransitionName: 'app-sidebar' }}
      className={`relative z-[25] hidden shrink-0 bg-transparent transition-all duration-200 md:flex md:flex-col ${
        collapsed ? 'w-20' : 'w-56'
      }`}
    >
      <div
        data-desktop-sidebar-sticky="true"
        className={`sticky top-[var(--app-header-height,65px)] flex h-[calc(100dvh-var(--app-header-height,65px)-var(--app-player-height,0px))] flex-col gap-2 ${
          collapsed ? 'p-2' : 'p-2.5'
        }`}
      >
        <nav
          aria-label="Primary navigation"
          className="-m-0.5 min-h-0 flex-1 space-y-1 overflow-y-auto p-0.5"
        >
          {(() => {
            const browseItems = navItems.filter(
              (item) => !PERSONAL_NAV_KEYS.has(item.key) && !ADMIN_NAV_KEYS.has(item.key)
            );
            const personalItems = navItems.filter((item) => PERSONAL_NAV_KEYS.has(item.key));
            const adminItems = navItems.filter((item) => ADMIN_NAV_KEYS.has(item.key));
            const hasAdminSection = adminItems.length > 0 || Boolean(issuesPage);

            const renderDesktopItem = (item: NavItemEntry) => {
              const Icon = item.icon;
              const isActive = item.isActive;
              const count = item.countKey ? counts[item.countKey] : null;
              return (
                <Link
                  key={item.key}
                  to={item.to}
                  title={
                    collapsed
                      ? count !== null && count > 0
                        ? `${item.label} (${count})`
                        : item.label
                      : undefined
                  }
                  onPointerEnter={() => {
                    preloadNavRoute(item.key);
                    prefetchNavData(item.key, extractLibraryIdFromPath(item.to));
                  }}
                  onFocus={() => {
                    preloadNavRoute(item.key);
                    prefetchNavData(item.key, extractLibraryIdFromPath(item.to));
                  }}
                  onTouchStart={() => {
                    preloadNavRoute(item.key);
                    prefetchNavData(item.key, extractLibraryIdFromPath(item.to));
                  }}
                  onClick={(e) => {
                    if (
                      isActive &&
                      exactTopLevelKey === item.key &&
                      isSameTopLevelUrl(pathname, search, item.to)
                    ) {
                      e.preventDefault();
                      if (window.scrollY > 0) {
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }
                    }
                  }}
                  className={`flex w-full rounded-xl font-medium transition ${
                    collapsed
                      ? 'flex-col items-center justify-center gap-1 px-1 py-2 text-center'
                      : 'items-center justify-between px-3 py-2.5 text-sm'
                  } ${
                    isActive
                      ? 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30'
                      : 'text-stone-400 hover:bg-stone-900 hover:text-stone-100'
                  }`}
                >
                  {collapsed ? (
                    <>
                      <Icon className="h-4 w-4 shrink-0" />
                      <span className="max-w-full truncate text-[10px] leading-tight">
                        {item.label}
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="flex items-center gap-3 overflow-hidden">
                        <Icon className="h-4 w-4 shrink-0" />
                        <span className="truncate">{item.label}</span>
                      </span>
                      {count !== null && count > 0 && (
                        <span
                          className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                            isActive
                              ? 'bg-amber-500/20 text-amber-200'
                              : 'bg-stone-900 text-stone-400'
                          }`}
                        >
                          {count}
                        </span>
                      )}
                    </>
                  )}
                </Link>
              );
            };

            const renderSectionHeader = (label: string) =>
              collapsed ? (
                <div className="my-2 border-t border-stone-800/80" aria-hidden="true" />
              ) : (
                <div className="px-3 pb-1 pt-3 text-[10px] font-semibold uppercase tracking-wider text-stone-400">
                  {label}
                </div>
              );

            return (
              <>
                {browseItems.map(renderDesktopItem)}

                {personalItems.length > 0 && (
                  <>
                    {renderSectionHeader('Personal')}
                    {personalItems.map(renderDesktopItem)}
                  </>
                )}

                {hasAdminSection && (
                  <>
                    {renderSectionHeader('Admin')}
                    {adminItems.map(renderDesktopItem)}
                    {issuesPage && (
                      <Link
                        to={issuesPage.to}
                        title={collapsed ? `Issues (${counts.issues})` : undefined}
                        onPointerEnter={() => preloadNavRoute('issues')}
                        onFocus={() => preloadNavRoute('issues')}
                        onTouchStart={() => preloadNavRoute('issues')}
                        className={`relative flex w-full rounded-xl font-medium transition ${
                          collapsed
                            ? 'flex-col items-center justify-center gap-1 px-1 py-2 text-center'
                            : 'items-center justify-between px-3 py-2.5 text-sm'
                        } ${
                          isIssuesActive
                            ? 'bg-rose-600/25 text-rose-100 ring-1 ring-rose-500/50'
                            : 'bg-rose-950/60 text-rose-300 ring-1 ring-rose-500/25 hover:bg-rose-900/50 hover:text-rose-100'
                        }`}
                      >
                        {collapsed ? (
                          <>
                            <AlertTriangle className="h-4 w-4 shrink-0" />
                            <span className="max-w-full truncate text-[10px] leading-tight">
                              Issues
                            </span>
                            <span className="absolute right-1.5 top-1 min-w-[16px] rounded-full bg-rose-500 px-1 text-center text-[10px] font-bold leading-4 text-white shadow">
                              {counts.issues}
                            </span>
                          </>
                        ) : (
                          <>
                            <span className="flex items-center gap-3 overflow-hidden">
                              <AlertTriangle className="h-4 w-4 shrink-0" />
                              <span className="truncate">Issues</span>
                            </span>
                            <span
                              className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                                isIssuesActive
                                  ? 'bg-rose-500 text-white'
                                  : 'bg-rose-500/25 text-rose-200'
                              }`}
                            >
                              {counts.issues}
                            </span>
                          </>
                        )}
                      </Link>
                    )}
                  </>
                )}
              </>
            );
          })()}
        </nav>

        <button
          type="button"
          onClick={onToggleCollapse}
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className="flex w-full shrink-0 items-center justify-center gap-2 rounded-xl border border-stone-800/80 bg-stone-900/50 px-3 py-2 text-xs text-stone-400 transition hover:bg-stone-900 hover:text-stone-200"
        >
          {collapsed ? (
            <PanelLeftOpen className="h-4 w-4" />
          ) : (
            <>
              <PanelLeftClose className="h-4 w-4" />
              <span>Collapse</span>
            </>
          )}
        </button>
      </div>
    </aside>
  );
}
