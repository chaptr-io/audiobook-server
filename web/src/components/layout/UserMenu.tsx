import { Popover } from '@base-ui/react/popover';
import {
  ArrowLeftRight,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  History,
  LogOut,
  Palette,
  RefreshCw,
  Server,
  Settings,
  Shield,
  StickyNote,
  UserPlus,
  UserRound,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { runSpeculativePreload } from '../../lib/chunk-recovery';
import { getFloatingViewportPadding, handleMenuItemsKeyDown } from '../../lib/floating-viewport';
import {
  loadAdminPage,
  loadNotesPage,
  loadSettingsPage,
  loadThemesPage,
} from '../../lib/route-preload';
import type { User } from '../../types/api';
import { ScrollableMenuArea } from '../ui/ScrollableMenuArea';

export interface SwitchableAccount {
  id: string;
  username: string;
  role?: string | null;
}

export interface UserMenuProps {
  user: User;
  isAdmin: boolean;
  liveConnected: boolean;
  isAdminActive: boolean;
  isSettingsActive?: boolean;
  isThemesActive?: boolean;
  isNotesActive?: boolean;
  isChangelogActive?: boolean;
  isScanning?: boolean;
  switchableAccounts?: SwitchableAccount[];
  onSwitchAccount?: (accountId: string) => void;
  onAddAccount?: () => void;
  onRemoveSavedAccount?: (accountId: string) => void;
  onOpenAdmin: () => void;
  onOpenScan?: () => void;
  onOpenSettings: () => void;
  onOpenThemes: () => void;
  onOpenNotes: () => void;
  onOpenChangelog?: () => void;
  onChangeServer?: () => void;
  onLogout: () => void;
  versionLabel?: string;
  hasAppUpdate?: boolean;
}

export function UserMenu({
  user,
  isAdmin,
  liveConnected,
  isAdminActive,
  isSettingsActive = false,
  isThemesActive = false,
  isNotesActive = false,
  isChangelogActive = false,
  isScanning = false,
  switchableAccounts,
  onSwitchAccount,
  onAddAccount,
  onRemoveSavedAccount,
  onOpenAdmin,
  onOpenScan,
  onOpenSettings,
  onOpenThemes,
  onOpenNotes,
  onOpenChangelog,
  onChangeServer,
  onLogout,
  versionLabel,
  hasAppUpdate = false,
}: UserMenuProps) {
  const { t } = useTranslation('nav');
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<'main' | 'accounts'>('main');
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open || hasAppUpdate) return;
    void runSpeculativePreload(loadSettingsPage);
    void runSpeculativePreload(loadThemesPage);
    void runSpeculativePreload(loadNotesPage);
    if (isAdmin) {
      void runSpeculativePreload(loadAdminPage);
    }
  }, [open, isAdmin, hasAppUpdate]);

  useEffect(() => {
    if (!open) {
      setView('main');
      return;
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (view === 'accounts') {
          setView('main');
        } else {
          setOpen(false);
          triggerRef.current?.focus({ preventScroll: true });
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [open, view]);

  const initial = user.username.trim().charAt(0).toUpperCase();
  const savedCount = switchableAccounts?.length ?? 0;
  const hasAccountSwitcher = Boolean(onAddAccount || onChangeServer);

  const runAction = (action: () => void) => {
    setOpen(false);
    action();
  };

  return (
    <div className="relative">
      <Popover.Root
        open={open}
        onOpenChange={(nextOpen, eventDetails) => {
          if (!nextOpen && eventDetails.reason === 'escape-key' && view === 'accounts') {
            eventDetails.cancel();
            setView('main');
            return;
          }
          setOpen(nextOpen);
        }}
        modal={false}
      >
        <Popover.Trigger
          ref={triggerRef}
          aria-haspopup="menu"
          aria-label={`${user.username} — Account menu`}
          title={`${user.username} — Account & settings`}
          className={`relative inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border px-2 text-xs font-medium transition lg:gap-2 lg:px-2.5 ${
            open || isAdminActive || isSettingsActive || isThemesActive || isNotesActive
              ? 'border-amber-500/40 bg-amber-500/10 text-stone-100'
              : 'border-stone-800 bg-stone-900 text-stone-200 hover:border-stone-700 hover:bg-stone-800'
          }`}
        >
          <span
            aria-hidden="true"
            className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold uppercase ring-1 ${
              isAdmin
                ? 'bg-amber-500/15 text-amber-300 ring-amber-500/30'
                : 'bg-stone-800 text-stone-200 ring-stone-700'
            }`}
          >
            {initial ? (
              <span
                aria-hidden="true"
                data-initial={initial}
                className="leading-none after:content-[attr(data-initial)]"
              />
            ) : (
              <UserRound className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </span>
          <span className="hidden max-w-[110px] truncate lg:inline">{user.username}</span>
          <ChevronDown
            className={`h-3.5 w-3.5 shrink-0 text-stone-500 transition-transform ${
              open ? 'rotate-180 text-stone-300' : ''
            }`}
          />
          {hasAppUpdate && (
            <span
              aria-hidden="true"
              className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-amber-400 ring-2 ring-stone-950 sm:hidden"
            />
          )}
        </Popover.Trigger>

        {open && (
          <Popover.Portal>
            <Popover.Positioner
              side="bottom"
              align="end"
              sideOffset={6}
              collisionPadding={getFloatingViewportPadding(8)}
              className="z-[64]"
            >
              <Popover.Popup
                ref={menuRef}
                role="menu"
                aria-label="Account menu"
                initialFocus={menuRef}
                onKeyDown={(e) => handleMenuItemsKeyDown(e, menuRef.current)}
                className="animate-popover-in flex max-h-[var(--available-height)] w-60 flex-col overflow-hidden rounded-xl border border-stone-800 bg-stone-950/98 theme-popover-shadow backdrop-blur-xl outline-none"
              >
                <ScrollableMenuArea surface="950">
                  {view === 'main' ? (
                    <>
                      <div className="border-b border-stone-800/80 px-3.5 py-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-xs font-semibold text-stone-100">
                            {user.username}
                          </span>
                          <span
                            className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                              isAdmin
                                ? 'bg-amber-500/15 text-amber-300'
                                : 'bg-stone-800 text-stone-400'
                            }`}
                          >
                            {user.role}
                          </span>
                        </div>
                        <div className="mt-1 flex items-center gap-1.5 text-[11px] text-stone-400">
                          <span
                            aria-hidden="true"
                            className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                              liveConnected
                                ? 'bg-emerald-400 ring-2 ring-emerald-400/35'
                                : 'bg-stone-600'
                            }`}
                          />
                          <span>
                            {liveConnected
                              ? t('status.liveSyncConnected')
                              : t('status.liveSyncReconnecting')}
                          </span>
                        </div>
                      </div>

                      <div className="py-1">
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => runAction(onOpenSettings)}
                          className={`relative flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs transition ${
                            isSettingsActive
                              ? 'bg-amber-500/12 font-semibold text-amber-200'
                              : 'text-stone-300 hover:bg-stone-900 hover:text-stone-100'
                          }`}
                        >
                          {isSettingsActive && (
                            <span className="absolute inset-y-1 left-0 w-0.5 rounded-r bg-amber-400" />
                          )}
                          <Settings
                            className={`h-3.5 w-3.5 shrink-0 ${
                              isSettingsActive ? 'text-amber-400' : 'text-stone-400'
                            }`}
                          />
                          <span>{t('items.settings')}</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => runAction(onOpenThemes)}
                          className={`relative flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs transition ${
                            isThemesActive
                              ? 'bg-amber-500/12 font-semibold text-amber-200'
                              : 'text-stone-300 hover:bg-stone-900 hover:text-stone-100'
                          }`}
                        >
                          {isThemesActive && (
                            <span className="absolute inset-y-1 left-0 w-0.5 rounded-r bg-amber-400" />
                          )}
                          <Palette
                            className={`h-3.5 w-3.5 shrink-0 ${
                              isThemesActive ? 'text-amber-400' : 'text-stone-400'
                            }`}
                          />
                          <span>{t('items.themes')}</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => runAction(onOpenNotes)}
                          className={`relative flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs transition ${
                            isNotesActive
                              ? 'bg-amber-500/12 font-semibold text-amber-200'
                              : 'text-stone-300 hover:bg-stone-900 hover:text-stone-100'
                          }`}
                        >
                          {isNotesActive && (
                            <span className="absolute inset-y-1 left-0 w-0.5 rounded-r bg-amber-400" />
                          )}
                          <StickyNote
                            className={`h-3.5 w-3.5 shrink-0 ${
                              isNotesActive ? 'text-amber-400' : 'text-stone-400'
                            }`}
                          />
                          <span>{t('items.notes')}</span>
                        </button>
                        {isAdmin && (
                          <>
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => runAction(onOpenAdmin)}
                              className={`relative flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs transition ${
                                isAdminActive
                                  ? 'bg-amber-500/12 font-semibold text-amber-200'
                                  : 'text-stone-300 hover:bg-stone-900 hover:text-stone-100'
                              }`}
                            >
                              {isAdminActive && (
                                <span className="absolute inset-y-1 left-0 w-0.5 rounded-r bg-amber-400" />
                              )}
                              <Shield className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                              <span>{t('items.admin')}</span>
                            </button>
                            {onOpenScan && (
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => runAction(onOpenScan)}
                                className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs text-stone-300 transition hover:bg-stone-900 hover:text-stone-100"
                              >
                                <RefreshCw
                                  className={`h-3.5 w-3.5 shrink-0 text-amber-400 ${
                                    isScanning ? 'animate-spin' : ''
                                  }`}
                                />
                                <span>{t('items.scanLibraries')}</span>
                              </button>
                            )}
                          </>
                        )}
                      </div>

                      {hasAccountSwitcher && (
                        <div className="border-t border-stone-800/80 py-1">
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => setView('accounts')}
                            className="flex w-full items-center justify-between gap-2 px-3.5 py-2 text-left text-xs text-stone-300 transition hover:bg-stone-900 hover:text-stone-100"
                          >
                            <span className="flex min-w-0 items-center gap-2.5">
                              <ArrowLeftRight className="h-3.5 w-3.5 shrink-0 text-stone-400" />
                              <span className="truncate">{t('items.switchAccount')}</span>
                            </span>
                            <span className="flex shrink-0 items-center gap-1.5">
                              {savedCount > 0 && (
                                <span className="rounded-full bg-stone-800 px-1.5 py-0.5 text-[10px] font-medium text-stone-300">
                                  {savedCount}
                                </span>
                              )}
                              <ChevronRight className="h-3.5 w-3.5 text-stone-500" />
                            </span>
                          </button>
                        </div>
                      )}

                      <div className="border-t border-stone-800/80 py-1">
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => runAction(onLogout)}
                          className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs text-stone-300 transition hover:bg-rose-500/10 hover:text-rose-300"
                        >
                          <LogOut className="h-3.5 w-3.5 shrink-0" />
                          <span>{t('items.signOut')}</span>
                        </button>
                      </div>

                      {onOpenChangelog && (
                        <div className="border-t border-stone-800/80">
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => runAction(onOpenChangelog)}
                            className={`flex w-full items-center justify-between gap-2 px-3.5 py-2 text-left text-[11px] transition ${
                              isChangelogActive
                                ? 'bg-amber-500/10 text-amber-300'
                                : 'text-stone-400 hover:bg-stone-900 hover:text-stone-200'
                            }`}
                          >
                            <span className="flex items-center gap-2">
                              <History className="h-3 w-3 shrink-0" />
                              <span>
                                {versionLabel ? (
                                  <>
                                    <span className="font-mono">{versionLabel}</span> ·{' '}
                                    {t('items.whatsNew')}
                                  </>
                                ) : (
                                  t('items.whatsNew')
                                )}
                              </span>
                            </span>
                            {hasAppUpdate && (
                              <span
                                className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400"
                                aria-hidden="true"
                              />
                            )}
                          </button>
                        </div>
                      )}
                    </>
                  ) : (
                    <>
                      <div className="border-b border-stone-800/80 px-2 py-1.5">
                        <button
                          type="button"
                          onClick={() => setView('main')}
                          className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-left text-xs font-semibold text-stone-200 transition hover:bg-stone-900 hover:text-stone-100"
                        >
                          <ChevronLeft className="h-3.5 w-3.5 shrink-0 text-stone-400" />
                          <span>Switch Account</span>
                        </button>
                      </div>

                      <div className="border-b border-stone-800/80 px-3.5 py-2">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-2">
                            <span
                              aria-hidden="true"
                              className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold uppercase ring-1 ${
                                isAdmin
                                  ? 'bg-amber-500/15 text-amber-300 ring-amber-500/30'
                                  : 'bg-stone-800 text-stone-200 ring-stone-700'
                              }`}
                            >
                              {initial || <UserRound className="h-3 w-3" />}
                            </span>
                            <span className="truncate text-xs font-medium text-stone-100">
                              {user.username}
                            </span>
                          </div>
                          <span className="shrink-0 rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-semibold uppercase text-emerald-300">
                            Active
                          </span>
                        </div>
                      </div>

                      {switchableAccounts && switchableAccounts.length > 0 && (
                        <div className="border-b border-stone-800/80 py-1">
                          {switchableAccounts.map((acc) => {
                            const accInitial = acc.username.trim().charAt(0).toUpperCase();
                            const accIsAdmin = acc.role === 'admin';
                            return (
                              <div
                                key={acc.id}
                                className="flex items-center justify-between gap-1 px-2 py-0.5"
                              >
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() =>
                                    onSwitchAccount && runAction(() => onSwitchAccount(acc.id))
                                  }
                                  className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-1.5 py-1.5 text-left text-xs text-stone-200 transition hover:bg-stone-900"
                                >
                                  <span
                                    aria-hidden="true"
                                    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold uppercase ring-1 ${
                                      accIsAdmin
                                        ? 'bg-amber-500/15 text-amber-300 ring-amber-500/30'
                                        : 'bg-stone-800 text-stone-300 ring-stone-700'
                                    }`}
                                  >
                                    {accInitial || <UserRound className="h-3 w-3" />}
                                  </span>
                                  <span className="min-w-0 flex-1 truncate">{acc.username}</span>
                                  {acc.role && (
                                    <span
                                      className={`shrink-0 rounded px-1.5 py-0.5 text-[9px] font-semibold uppercase ${
                                        accIsAdmin
                                          ? 'bg-amber-500/15 text-amber-300'
                                          : 'bg-stone-800 text-stone-400'
                                      }`}
                                    >
                                      {acc.role}
                                    </span>
                                  )}
                                </button>
                                {onRemoveSavedAccount && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      runAction(() => onRemoveSavedAccount(acc.id));
                                    }}
                                    title={`Remove ${acc.username}`}
                                    aria-label={`Remove ${acc.username} from saved accounts`}
                                    className="rounded p-1 text-stone-500 transition hover:bg-stone-900 hover:text-rose-300"
                                  >
                                    <X className="h-3 w-3" />
                                  </button>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}

                      <div className="py-1">
                        {onAddAccount && (
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => runAction(onAddAccount)}
                            className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs text-stone-300 transition hover:bg-stone-900 hover:text-stone-100"
                          >
                            <UserPlus className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                            <span>Add Account</span>
                          </button>
                        )}
                        {onChangeServer && (
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => runAction(onChangeServer)}
                            className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs text-stone-300 transition hover:bg-stone-900 hover:text-stone-100"
                          >
                            <Server className="h-3.5 w-3.5 shrink-0 text-stone-400" />
                            <span>Manage Servers</span>
                          </button>
                        )}
                      </div>
                    </>
                  )}
                </ScrollableMenuArea>
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        )}
      </Popover.Root>
    </div>
  );
}
