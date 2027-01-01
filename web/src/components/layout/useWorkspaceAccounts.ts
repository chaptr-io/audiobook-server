import { useCallback, useMemo, useState } from 'react';
import { ApiError } from '../../lib/api/client';
import { clearHomeCaches } from '../../lib/home-cache';
import { clearCachedLibraries } from '../../lib/library-cache';
import {
  addNativeAccountForCurrentServer,
  getNativeCurrentServerAccounts,
  isNativeAndroid,
  openNativeServerSettings,
  removeNativeServerProfile,
  switchNativeServerProfile,
} from '../../lib/native-bridge';
import { clearCachedPlayerStandby } from '../../lib/player-standby-cache';
import { clearAppQueryCache } from '../../lib/query-client';
import type { User } from '../../types/api';
import type { AddAccountState, PendingRemoveAccount } from './WorkspaceModals';

interface SavedAccountSummary {
  user: User;
}

interface UseWorkspaceAccountsOptions {
  user: User | null;
  savedAccounts: SavedAccountSummary[];
  switchAccount: (targetUserId: string, options?: { onBeforeReload?: () => void }) => Promise<void>;
  removeSavedAccount: (targetUserId: string) => void;
  hasActivePlayerBook: boolean;
  closePlayerSilently: () => void;
}

export function clearWorkspaceSessionCaches(): void {
  clearAppQueryCache();
  clearCachedLibraries();
  clearHomeCaches();
  clearCachedPlayerStandby();
}

export function useWorkspaceAccounts({
  user,
  savedAccounts,
  switchAccount,
  removeSavedAccount,
  hasActivePlayerBook,
  closePlayerSilently,
}: UseWorkspaceAccountsOptions) {
  const [addAccountState, setAddAccountState] = useState<AddAccountState>({ open: false });
  const [accountSwitchError, setAccountSwitchError] = useState<string | null>(null);
  const [removedNativeProfileIds, setRemovedNativeProfileIds] = useState<Set<string>>(
    () => new Set()
  );
  const [pendingRemoveAccount, setPendingRemoveAccount] = useState<PendingRemoveAccount | null>(
    null
  );

  const switchableAccounts = useMemo(
    () =>
      isNativeAndroid()
        ? getNativeCurrentServerAccounts()
            .filter((acc) => !acc.isActive && !removedNativeProfileIds.has(acc.id))
            .map((acc) => ({
              id: acc.id,
              username: acc.username,
              role: acc.role ?? null,
            }))
        : savedAccounts
            .filter((acc) => acc.user.id !== user?.id)
            .map((acc) => ({
              id: acc.user.id,
              username: acc.user.username,
              role: acc.user.role,
            })),
    [removedNativeProfileIds, savedAccounts, user?.id]
  );

  const handleSwitchAccount = useCallback(
    async (targetId: string) => {
      if (isNativeAndroid()) {
        clearWorkspaceSessionCaches();
        switchNativeServerProfile(targetId);
        return;
      }
      const target = savedAccounts.find((a) => a.user.id === targetId);
      setAccountSwitchError(null);
      try {
        await switchAccount(targetId, {
          onBeforeReload: () => {
            clearWorkspaceSessionCaches();
            if (hasActivePlayerBook) {
              closePlayerSilently();
            }
          },
        });
      } catch (err) {
        if (err instanceof ApiError && err.status === 401 && target) {
          setAddAccountState({
            open: true,
            initialUsername: target.user.username,
            initialMessage: `Session for ${target.user.username} expired. Please sign in again.`,
          });
        } else {
          setAccountSwitchError(
            err instanceof Error && err.message
              ? err.message
              : 'Unable to switch accounts. Please try again.'
          );
        }
      }
    },
    [closePlayerSilently, hasActivePlayerBook, savedAccounts, switchAccount]
  );

  const handleAddAccount = useCallback(() => {
    if (isNativeAndroid()) {
      clearWorkspaceSessionCaches();
      if (!addNativeAccountForCurrentServer()) {
        openNativeServerSettings();
      }
      return;
    }
    setAddAccountState({ open: true });
  }, []);

  const handleRemoveSavedAccount = useCallback(
    (targetId: string) => {
      if (isNativeAndroid()) {
        const target = getNativeCurrentServerAccounts().find((a) => a.id === targetId);
        setPendingRemoveAccount({
          id: targetId,
          username: target?.username ?? 'this account',
        });
        return;
      }
      const target = savedAccounts.find((a) => a.user.id === targetId);
      setPendingRemoveAccount({
        id: targetId,
        username: target?.user.username ?? 'this account',
      });
    },
    [savedAccounts]
  );

  const handleConfirmRemoveAccount = useCallback(() => {
    if (!pendingRemoveAccount) return;
    const target = pendingRemoveAccount;
    setPendingRemoveAccount(null);
    if (isNativeAndroid()) {
      setRemovedNativeProfileIds((prev) => new Set(prev).add(target.id));
      removeNativeServerProfile(target.id);
    } else {
      removeSavedAccount(target.id);
    }
  }, [pendingRemoveAccount, removeSavedAccount]);

  return {
    addAccountState,
    setAddAccountState,
    accountSwitchError,
    setAccountSwitchError,
    pendingRemoveAccount,
    setPendingRemoveAccount,
    switchableAccounts,
    handleSwitchAccount,
    handleAddAccount,
    handleRemoveSavedAccount,
    handleConfirmRemoveAccount,
  };
}
