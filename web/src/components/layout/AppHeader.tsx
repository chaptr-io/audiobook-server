import { ArrowLeft, Headphones, Search, StickyNote, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useHeaderBackState } from '../../context/HeaderBackContext';
import { WEB_APP_VERSION } from '../../lib/app-version';
import type {
  AuthorSummary,
  BookSummary,
  LibrarySummary,
  NarratorSummary,
  SeriesSummary,
  User,
} from '../../types/api';
import { GlobalSearchBar } from './GlobalSearchBar';
import { LibrarySwitcher } from './LibrarySwitcher';
import { type SwitchableAccount, UserMenu } from './UserMenu';

export interface AppHeaderProps {
  homePath: string;
  pathname: string;
  liveConnected: boolean;
  libraryDataLoading: boolean;
  hasError: boolean;
  bookCount: number;
  seriesCount: number;
  libraries: LibrarySummary[];
  activeLibrary: LibrarySummary | null;
  books: BookSummary[];
  seriesList: SeriesSummary[];
  authorsList: AuthorSummary[];
  narratorsList: NarratorSummary[];
  coverVersions: Record<string, number>;
  refreshKey?: number;
  searchAllLibraries?: boolean;
  onToggleSearchAllLibraries?: (enabled: boolean) => void;
  isAdmin: boolean;
  scanningLibraryIds: Set<string>;
  onSelectLibrary: (libraryId: string) => void;
  onManageLibraries: () => void;
  onAddLibrary: () => void;
  showMobileSearch: boolean;
  autoFocusMobileSearch?: boolean;
  onOpenMobileSearch: () => void;
  onCloseMobileSearch: () => void;
  nativeAppVersion: string | null;
  hasWebUpdate: boolean;
  hasAndroidUpdate: boolean;
  hasAnyAppUpdate: boolean;
  androidApkVersion: string | null;
  latestWebVersion: string | null;
  quickScanning: boolean;
  onQuickScan: () => void;
  user: User | null;
  switchableAccounts: SwitchableAccount[];
  onSwitchAccount: (accountId: string) => void;
  onAddAccount: () => void;
  onRemoveSavedAccount: (accountId: string) => void;
  onOpenAdmin: () => void;
  onOpenChangelog: () => void;
  onOpenSettings: () => void;
  onOpenThemes: () => void;
  onChangeServer?: () => void;
  onLogout: () => void;
  tasksSlot?: ReactNode;
}

export function AppHeader({
  homePath,
  pathname,
  liveConnected,
  libraryDataLoading,
  hasError,
  bookCount,
  seriesCount,
  libraries,
  activeLibrary,
  books,
  seriesList,
  authorsList,
  narratorsList,
  coverVersions,
  refreshKey = 0,
  searchAllLibraries = false,
  onToggleSearchAllLibraries,
  isAdmin,
  scanningLibraryIds,
  onSelectLibrary,
  onManageLibraries,
  onAddLibrary,
  showMobileSearch,
  autoFocusMobileSearch = false,
  onOpenMobileSearch,
  onCloseMobileSearch,
  nativeAppVersion,
  hasWebUpdate,
  hasAndroidUpdate,
  hasAnyAppUpdate,
  androidApkVersion,
  latestWebVersion,
  quickScanning,
  onQuickScan,
  user,
  switchableAccounts,
  onSwitchAccount,
  onAddAccount,
  onRemoveSavedAccount,
  onOpenAdmin,
  onOpenChangelog,
  onOpenSettings,
  onOpenThemes,
  onChangeServer,
  onLogout,
  tasksSlot,
}: AppHeaderProps) {
  const headerBack = useHeaderBackState();
  const brandDetails = (
    <div className="hidden sm:block">
      <div className="flex items-center gap-2">
        <h1 className="text-base font-bold tracking-tight text-stone-100">Audiobook Server</h1>
        <span
          title={liveConnected ? 'Live sync connected' : 'Live sync reconnecting'}
          className={`h-2 w-2 rounded-full transition ${
            liveConnected ? 'bg-emerald-400 ring-2 ring-emerald-400/35' : 'bg-stone-600'
          }`}
        />
      </div>
      <p className="text-[11px] text-stone-500">
        {libraryDataLoading && !hasError
          ? 'Loading…'
          : `${bookCount} ${bookCount === 1 ? 'book' : 'books'} • ${seriesCount} series`}
      </p>
    </div>
  );

  return (
    <header
      data-ambient-chrome="true"
      className="bg-transparent"
      style={{ paddingTop: 'var(--safe-inset-top)' }}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-2.5 px-4 py-2.5 sm:gap-3 sm:px-6 sm:py-3">
        <div className="flex min-w-0 flex-1 items-center gap-2 sm:flex-initial sm:gap-3">
          {headerBack ? (
            <div className="flex shrink-0 items-center gap-2.5 text-left">
              {headerBack.onClick || !headerBack.to ? (
                <button
                  type="button"
                  onClick={headerBack.onClick}
                  disabled={headerBack.disabled}
                  title={headerBack.label}
                  aria-label={headerBack.label}
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-stone-800 bg-stone-900 text-amber-400 transition hover:border-amber-500/40 hover:bg-stone-800 hover:text-amber-300 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <ArrowLeft className="h-5 w-5" />
                </button>
              ) : (
                <Link
                  to={headerBack.to}
                  title={headerBack.label}
                  aria-label={headerBack.label}
                  aria-disabled={headerBack.disabled || undefined}
                  className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-stone-800 bg-stone-900 text-amber-400 transition hover:border-amber-500/40 hover:bg-stone-800 hover:text-amber-300 ${
                    headerBack.disabled ? 'pointer-events-none opacity-50' : ''
                  }`}
                >
                  <ArrowLeft className="h-5 w-5" />
                </Link>
              )}
              <Link to={homePath} className="hidden text-left sm:block">
                {brandDetails}
              </Link>
            </div>
          ) : (
            <Link
              to={homePath}
              aria-label="Home"
              className="flex shrink-0 items-center gap-2.5 text-left"
            >
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-stone-800 bg-stone-900">
                <Headphones className="h-5 w-5 text-amber-400" />
              </div>
              {brandDetails}
            </Link>
          )}

          <LibrarySwitcher
            libraries={libraries}
            activeLibrary={activeLibrary}
            isAdmin={isAdmin}
            scanningLibraryIds={scanningLibraryIds}
            onSelect={onSelectLibrary}
            onManageLibraries={onManageLibraries}
            onAddLibrary={onAddLibrary}
          />
        </div>

        {/* Global search bar */}
        <div
          className={`${
            showMobileSearch ? 'flex' : 'hidden'
          } order-3 w-full items-center gap-2 sm:order-2 sm:flex sm:w-auto sm:min-w-0 sm:max-w-md sm:flex-1`}
        >
          <GlobalSearchBar
            activeLibraryId={activeLibrary?.id ?? null}
            libraries={libraries}
            refreshKey={refreshKey}
            searchAllLibraries={searchAllLibraries}
            onToggleSearchAllLibraries={onToggleSearchAllLibraries}
            books={books}
            seriesList={seriesList}
            authorsList={authorsList}
            narratorsList={narratorsList}
            coverVersions={coverVersions}
            autoFocusMobile={autoFocusMobileSearch}
            onCloseMobile={onCloseMobileSearch}
          />
          <button
            type="button"
            onClick={onCloseMobileSearch}
            aria-label="Close search"
            title="Close search"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-stone-800 bg-stone-900 text-stone-400 transition hover:border-stone-700 hover:text-stone-100 sm:hidden"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Right actions */}
        <div className="order-2 flex shrink-0 items-center gap-1.5 sm:order-3">
          {!showMobileSearch && (
            <button
              type="button"
              onClick={onOpenMobileSearch}
              aria-label="Open search"
              title="Search library"
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-stone-800 bg-stone-900 text-stone-200 transition hover:border-amber-500/40 hover:text-amber-300 sm:hidden"
            >
              <Search className="h-4 w-4" />
            </button>
          )}
          {nativeAppVersion ? (
            <Link
              to={
                hasWebUpdate && !hasAndroidUpdate ? '/changelog?tab=web' : '/changelog?tab=android'
              }
              title={
                hasAndroidUpdate && androidApkVersion
                  ? `Android app v${nativeAppVersion} — v${androidApkVersion} available (view changelog)`
                  : hasWebUpdate && latestWebVersion
                    ? `Web app v${WEB_APP_VERSION} — v${latestWebVersion} available (view changelog)`
                    : `Android app v${nativeAppVersion} — view changelog`
              }
              aria-label={`Android app version ${nativeAppVersion}, view changelog`}
              className={`relative hidden h-7 items-center gap-1.5 rounded-lg border px-2 font-mono text-[11px] font-medium transition sm:inline-flex ${
                pathname === '/changelog'
                  ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                  : 'border-stone-800 bg-stone-900/90 text-stone-400 hover:border-amber-500/40 hover:text-amber-300'
              }`}
            >
              <span>v{nativeAppVersion}</span>
              {hasAnyAppUpdate && (
                <span className="h-1.5 w-1.5 rounded-full bg-amber-400" aria-hidden="true" />
              )}
            </Link>
          ) : (
            <Link
              to="/changelog?tab=web"
              title={
                hasWebUpdate && latestWebVersion
                  ? `Web app v${WEB_APP_VERSION} — v${latestWebVersion} available (view changelog)`
                  : `Web app v${WEB_APP_VERSION} — view changelog`
              }
              aria-label={
                hasWebUpdate && latestWebVersion
                  ? `Web app version ${WEB_APP_VERSION}, version ${latestWebVersion} available, view changelog`
                  : `Web app version ${WEB_APP_VERSION}, view changelog`
              }
              className={`relative hidden h-7 items-center gap-1.5 rounded-lg border px-2 font-mono text-[11px] font-medium transition sm:inline-flex ${
                pathname === '/changelog'
                  ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                  : 'border-stone-800 bg-stone-900/90 text-stone-400 hover:border-amber-500/40 hover:text-amber-300'
              }`}
            >
              <span>v{WEB_APP_VERSION}</span>
              {hasWebUpdate && (
                <span className="h-1.5 w-1.5 rounded-full bg-amber-400" aria-hidden="true" />
              )}
            </Link>
          )}
          <Link
            to="/notes"
            title="Notes scratchpad"
            aria-label="Open Notes scratchpad"
            className={`inline-flex h-9 w-9 items-center justify-center gap-1.5 rounded-xl border text-xs font-medium transition sm:h-7 sm:w-auto sm:rounded-lg sm:px-2 sm:text-[11px] ${
              pathname === '/notes'
                ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                : 'border-stone-800 bg-stone-900/90 text-stone-300 hover:border-amber-500/40 hover:text-amber-300 sm:text-stone-400'
            }`}
          >
            <StickyNote className="h-4 w-4 shrink-0 sm:h-3.5 sm:w-3.5" />
            <span className="hidden sm:inline">Notes</span>
          </Link>
          {tasksSlot}

          {user && (
            <UserMenu
              user={user}
              isAdmin={isAdmin}
              liveConnected={liveConnected}
              isAdminActive={
                pathname === '/admin' ||
                pathname.startsWith('/admin/') ||
                pathname.startsWith('/settings/libraries')
              }
              isSettingsActive={pathname === '/settings'}
              isThemesActive={pathname === '/themes'}
              isChangelogActive={pathname === '/changelog'}
              isScanning={quickScanning || scanningLibraryIds.size > 0}
              switchableAccounts={switchableAccounts}
              onSwitchAccount={onSwitchAccount}
              onAddAccount={onAddAccount}
              onRemoveSavedAccount={onRemoveSavedAccount}
              onOpenAdmin={onOpenAdmin}
              onOpenScan={onQuickScan}
              onOpenChangelog={onOpenChangelog}
              onOpenSettings={onOpenSettings}
              onOpenThemes={onOpenThemes}
              onChangeServer={onChangeServer}
              onLogout={onLogout}
              versionLabel={nativeAppVersion ? `v${nativeAppVersion}` : `v${WEB_APP_VERSION}`}
              hasAppUpdate={hasAnyAppUpdate}
            />
          )}
        </div>
      </div>
    </header>
  );
}
