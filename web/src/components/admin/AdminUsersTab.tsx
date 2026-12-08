import { ChevronDown, ChevronUp, Loader2, Unlink, UserPlus } from 'lucide-react';
import { type Dispatch, type SetStateAction, useState } from 'react';
import { ApiError, api } from '../../lib/api';
import { isUserRestricted } from '../../lib/permissions';
import type { LibrarySummary, User } from '../../types/api';
import { SettingsPanel } from '../settings/SettingsPanel';
import { ClearableInput } from '../ui/ClearableInput';
import { CreateUserModal } from './CreateUserModal';
import { SsoSettingsSection } from './SsoSettingsSection';

interface AdminUsersTabProps {
  users: User[];
  libraries: LibrarySummary[];
  currentUserId: string | null;
  loadingAdminData: boolean;
  allowRegistration: boolean;
  savingRegistration: boolean;
  disableLocalLogin: boolean;
  savingDisableLocalLogin: boolean;
  onToggleRegistration: () => void;
  onToggleDisableLocalLogin: (nextValue: boolean) => void;
  onUsersChange: Dispatch<SetStateAction<User[]>>;
  onStatusMessage: (msg: string | null) => void;
  onStatusError: (err: string | null) => void;
}

export function AdminUsersTab({
  users,
  libraries,
  currentUserId,
  loadingAdminData,
  allowRegistration,
  savingRegistration,
  disableLocalLogin,
  savingDisableLocalLogin,
  onToggleRegistration,
  onToggleDisableLocalLogin,
  onUsersChange,
  onStatusMessage,
  onStatusError,
}: AdminUsersTabProps) {
  const [createUserModalOpen, setCreateUserModalOpen] = useState(false);
  const [unlinkingIdentityId, setUnlinkingIdentityId] = useState<string | null>(null);
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [draftEmail, setDraftEmail] = useState('');
  const [draftRole, setDraftRole] = useState<'admin' | 'user'>('user');
  const [draftIsActive, setDraftIsActive] = useState(true);
  const [draftCanAccessAllLibraries, setDraftCanAccessAllLibraries] = useState(true);
  const [draftAllowedLibraryIds, setDraftAllowedLibraryIds] = useState<string[]>([]);
  const [draftCanDownload, setDraftCanDownload] = useState(true);
  const [draftCanAccessExplicit, setDraftCanAccessExplicit] = useState(true);
  const [savingUser, setSavingUser] = useState(false);
  const [userEditError, setUserEditError] = useState<string | null>(null);

  const openUserEditor = (target: User) => {
    if (editingUserId === target.id) {
      setEditingUserId(null);
      setUserEditError(null);
      return;
    }
    setEditingUserId(target.id);
    setDraftEmail(target.email ?? '');
    setDraftRole(target.role);
    setDraftIsActive(target.isActive ?? true);
    setDraftCanAccessAllLibraries(target.permissions?.canAccessAllLibraries ?? true);
    setDraftAllowedLibraryIds(target.permissions?.allowedLibraryIds ?? []);
    setDraftCanDownload(target.permissions?.canDownload ?? true);
    setDraftCanAccessExplicit(target.permissions?.canAccessExplicit ?? true);
    setUserEditError(null);
  };

  const toggleDraftLibrary = (libraryId: string) => {
    setDraftAllowedLibraryIds((prev) =>
      prev.includes(libraryId) ? prev.filter((id) => id !== libraryId) : [...prev, libraryId]
    );
  };

  const handleSaveUserPermissions = async (target: User) => {
    setSavingUser(true);
    setUserEditError(null);
    onStatusError(null);
    onStatusMessage(null);
    try {
      const res = await api.updateAdminUser(target.id, {
        email: draftEmail.trim() || null,
        role: draftRole,
        isActive: draftIsActive,
        canAccessAllLibraries: draftCanAccessAllLibraries,
        allowedLibraryIds: draftAllowedLibraryIds,
        canDownload: draftCanDownload,
        canAccessExplicit: draftCanAccessExplicit,
      });
      onUsersChange((prev) => prev.map((u) => (u.id === target.id ? res.user : u)));
      setEditingUserId(null);
      onStatusMessage(`Updated permissions for "${res.user.username}".`);
    } catch (err) {
      setUserEditError(err instanceof ApiError ? err.message : 'Failed to update user permissions');
    } finally {
      setSavingUser(false);
    }
  };

  const handleUnlinkSsoIdentity = async (userId: string, identityId: string) => {
    setUnlinkingIdentityId(identityId);
    setUserEditError(null);
    try {
      await api.unlinkUserSsoIdentity(userId, identityId);
      onUsersChange((prev) =>
        prev.map((u) =>
          u.id === userId
            ? { ...u, ssoIdentities: (u.ssoIdentities ?? []).filter((id) => id.id !== identityId) }
            : u
        )
      );
      onStatusMessage('Unlinked SSO identity.');
    } catch (err) {
      setUserEditError(err instanceof ApiError ? err.message : 'Failed to unlink SSO identity');
    } finally {
      setUnlinkingIdentityId(null);
    }
  };

  const activeAdminCount = users.filter((u) => u.role === 'admin' && (u.isActive ?? true)).length;

  return (
    <div className="space-y-4">
      <SettingsPanel
        title="Users"
        summary={loadingAdminData ? '…' : `${users.length}`}
        bodyClassName="p-4"
      >
        {loadingAdminData ? (
          <div className="flex h-36 items-center justify-center">
            <Loader2 className="h-6 w-6 animate-spin text-amber-400" />
          </div>
        ) : (
          <>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-stone-400">
                Manage accounts, library permissions, and self-registration.
              </p>
              <button
                type="button"
                onClick={() => setCreateUserModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3 py-1.5 text-xs font-semibold text-stone-950 transition hover:bg-amber-400"
              >
                <UserPlus className="h-3.5 w-3.5" />
                Add User
              </button>
            </div>

            <div className="mb-4 flex items-center justify-between gap-4 rounded-xl border border-stone-800/90 bg-stone-950/60 px-4 py-3">
              <div className="min-w-0">
                <div className="text-xs font-medium text-stone-200">
                  Allow new user registration
                </div>
                <p className="mt-0.5 text-[11px] text-stone-400">
                  {allowRegistration
                    ? 'New accounts can be created from the sign-in screen.'
                    : 'Registration is closed; only existing accounts can sign in.'}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={allowRegistration}
                aria-label="Allow new user registration"
                disabled={savingRegistration}
                onClick={onToggleRegistration}
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition focus:outline-none focus:ring-2 focus:ring-amber-500/40 disabled:cursor-not-allowed disabled:opacity-60 ${
                  allowRegistration
                    ? 'border-amber-500/60 bg-amber-500'
                    : 'border-stone-700 bg-stone-800'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-stone-950 shadow transition ${
                    allowRegistration ? 'translate-x-5' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            <div className="divide-y divide-stone-800/70">
              {users.map((u) => {
                const isEditing = editingUserId === u.id;
                const isSelf = Boolean(currentUserId && u.id === currentUserId);
                const isActive = u.isActive ?? true;
                const isLastActiveAdmin = u.role === 'admin' && isActive && activeAdminCount <= 1;
                const lockAdminStatus = isSelf || isLastActiveAdmin;
                const restricted = isUserRestricted(u);

                return (
                  <div key={u.id} className="py-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <span className="truncate font-medium text-stone-200">{u.username}</span>
                        {u.email && (
                          <span className="truncate text-xs text-stone-400">{u.email}</span>
                        )}
                        {isSelf && <span className="text-[11px] text-stone-500">(you)</span>}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {u.hasPassword === false && (
                          <span className="rounded-full bg-sky-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase text-sky-300">
                            SSO-only
                          </span>
                        )}
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                            u.role === 'admin'
                              ? 'bg-amber-500/15 text-amber-300'
                              : 'bg-stone-800 text-stone-400'
                          }`}
                        >
                          {u.role}
                        </span>
                        {!isActive && (
                          <span className="rounded-full bg-rose-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase text-rose-300">
                            Disabled
                          </span>
                        )}
                        {isActive && restricted && (
                          <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase text-amber-300">
                            Restricted
                          </span>
                        )}
                        <span className="text-xs text-stone-500">
                          {new Date(u.createdAt).toLocaleDateString()}
                        </span>
                        <button
                          type="button"
                          onClick={() => openUserEditor(u)}
                          aria-expanded={isEditing}
                          className={`ml-1 inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                            isEditing
                              ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                              : 'border-stone-700 bg-stone-900 text-stone-300 hover:border-stone-600 hover:text-stone-100'
                          }`}
                        >
                          <span>Permissions</span>
                          {isEditing ? (
                            <ChevronUp className="h-3 w-3" />
                          ) : (
                            <ChevronDown className="h-3 w-3" />
                          )}
                        </button>
                      </div>
                    </div>

                    {isEditing && (
                      <div className="mt-3 space-y-3 rounded-xl border border-stone-800 bg-stone-950/75 p-4 text-xs">
                        {userEditError && (
                          <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-300">
                            {userEditError}
                          </div>
                        )}

                        {/* Email & SSO identities */}
                        <div className="space-y-2.5 border-b border-stone-800/80 pb-3">
                          <div>
                            <label
                              htmlFor={`user-email-${u.id}`}
                              className="mb-1 block font-medium text-stone-200"
                            >
                              Email (for SSO matching)
                            </label>
                            <ClearableInput
                              id={`user-email-${u.id}`}
                              name="email"
                              type="email"
                              disabled={savingUser}
                              value={draftEmail}
                              onChange={(e) => setDraftEmail(e.target.value)}
                              onClear={() => setDraftEmail('')}
                              clearLabel="Clear email"
                              placeholder="user@example.com"
                              className="w-full rounded-lg border border-stone-700/80 bg-stone-900 px-3 py-1.5 text-xs text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500/70"
                            />
                          </div>
                          {(u.ssoIdentities?.length ?? 0) > 0 && (
                            <div className="space-y-1.5">
                              <div className="font-medium text-stone-300">
                                Linked SSO Identities
                              </div>
                              {u.ssoIdentities?.map((ident) => (
                                <div
                                  key={ident.id}
                                  className="flex items-center justify-between gap-2 rounded-lg border border-stone-800 bg-stone-900/70 px-2.5 py-1.5"
                                >
                                  <div className="min-w-0">
                                    <span className="font-medium text-stone-200">
                                      {ident.providerName}
                                    </span>
                                    {ident.email && (
                                      <span className="ml-1.5 text-stone-400">({ident.email})</span>
                                    )}
                                  </div>
                                  <button
                                    type="button"
                                    disabled={unlinkingIdentityId === ident.id}
                                    onClick={() => void handleUnlinkSsoIdentity(u.id, ident.id)}
                                    className="inline-flex items-center gap-1 rounded-md border border-stone-700 bg-stone-950 px-2 py-0.5 text-[11px] text-stone-300 transition hover:border-rose-500/50 hover:text-rose-300 disabled:opacity-50"
                                  >
                                    {unlinkingIdentityId === ident.id ? (
                                      <Loader2 className="h-3 w-3 animate-spin" />
                                    ) : (
                                      <Unlink className="h-3 w-3" />
                                    )}
                                    Unlink
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        {/* Role */}
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="font-medium text-stone-200">Account role</div>
                            {lockAdminStatus && (
                              <p className="mt-0.5 text-[11px] text-stone-500">
                                {isSelf
                                  ? 'You cannot demote or disable your own account.'
                                  : 'At least one active admin is required.'}
                              </p>
                            )}
                          </div>
                          <div className="inline-flex rounded-lg border border-stone-800 bg-stone-900 p-0.5">
                            {(['user', 'admin'] as const).map((roleOption) => {
                              const selected = draftRole === roleOption;
                              const disabledOption = lockAdminStatus && roleOption === 'user';
                              return (
                                <button
                                  key={roleOption}
                                  type="button"
                                  disabled={savingUser || disabledOption}
                                  onClick={() => setDraftRole(roleOption)}
                                  className={`rounded-md px-2.5 py-1 text-[11px] font-semibold capitalize transition disabled:cursor-not-allowed disabled:opacity-45 ${
                                    selected
                                      ? 'bg-amber-500 text-stone-950'
                                      : 'text-stone-300 hover:text-stone-100'
                                  }`}
                                >
                                  {roleOption}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {/* Account active */}
                        <div className="flex items-center justify-between gap-3 border-t border-stone-800/80 pt-3">
                          <div className="min-w-0">
                            <div className="font-medium text-stone-200">Account active</div>
                            <p className="mt-0.5 text-[11px] text-stone-400">
                              Suspended accounts are immediately signed out and blocked from signing
                              in.
                            </p>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={draftIsActive}
                            aria-label={`Account active for ${u.username}`}
                            disabled={savingUser || lockAdminStatus}
                            onClick={() => setDraftIsActive((v) => !v)}
                            className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition disabled:cursor-not-allowed disabled:opacity-45 ${
                              draftIsActive
                                ? 'border-emerald-500/60 bg-emerald-500'
                                : 'border-stone-700 bg-stone-800'
                            }`}
                          >
                            <span
                              className={`inline-block h-3.5 w-3.5 transform rounded-full bg-stone-950 shadow transition ${
                                draftIsActive ? 'translate-x-4' : 'translate-x-0.5'
                              }`}
                            />
                          </button>
                        </div>

                        {draftRole === 'admin' && (
                          <div className="rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200/90">
                            Admins always have full access to all libraries, downloads, and explicit
                            content. Any restrictions saved below will apply if demoted to User.
                          </div>
                        )}

                        {/* Library access */}
                        <div className="space-y-2 border-t border-stone-800/80 pt-3">
                          <div className="flex items-center justify-between gap-3">
                            <div className="min-w-0">
                              <div className="font-medium text-stone-200">Access all libraries</div>
                              <p className="mt-0.5 text-[11px] text-stone-400">
                                {draftCanAccessAllLibraries
                                  ? 'User can browse and listen to every library.'
                                  : 'Restrict user to the selected libraries below.'}
                              </p>
                            </div>
                            <button
                              type="button"
                              role="switch"
                              aria-checked={draftCanAccessAllLibraries}
                              aria-label={`Access all libraries for ${u.username}`}
                              disabled={savingUser}
                              onClick={() => setDraftCanAccessAllLibraries((v) => !v)}
                              className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition disabled:opacity-45 ${
                                draftCanAccessAllLibraries
                                  ? 'border-amber-500/60 bg-amber-500'
                                  : 'border-stone-700 bg-stone-800'
                              }`}
                            >
                              <span
                                className={`inline-block h-3.5 w-3.5 transform rounded-full bg-stone-950 shadow transition ${
                                  draftCanAccessAllLibraries ? 'translate-x-4' : 'translate-x-0.5'
                                }`}
                              />
                            </button>
                          </div>

                          {!draftCanAccessAllLibraries && (
                            <div className="space-y-1.5 rounded-lg border border-stone-800 bg-stone-900/60 p-2.5">
                              <div className="flex items-center justify-between text-[11px] text-stone-400">
                                <span>
                                  Allowed libraries ({draftAllowedLibraryIds.length}/
                                  {libraries.length})
                                </span>
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    disabled={savingUser}
                                    onClick={() =>
                                      setDraftAllowedLibraryIds(libraries.map((l) => l.id))
                                    }
                                    className="text-amber-400 hover:text-amber-300"
                                  >
                                    Select all
                                  </button>
                                  <button
                                    type="button"
                                    disabled={savingUser}
                                    onClick={() => setDraftAllowedLibraryIds([])}
                                    className="text-stone-400 hover:text-stone-200"
                                  >
                                    Clear
                                  </button>
                                </div>
                              </div>
                              {libraries.length === 0 ? (
                                <p className="text-[11px] text-stone-500">
                                  No libraries configured.
                                </p>
                              ) : (
                                <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
                                  {libraries.map((lib) => {
                                    const checked = draftAllowedLibraryIds.includes(lib.id);
                                    return (
                                      <label
                                        key={lib.id}
                                        className={`flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1.5 transition ${
                                          checked
                                            ? 'border-amber-500/40 bg-amber-500/10 text-stone-100'
                                            : 'border-stone-800 bg-stone-950/60 text-stone-400 hover:border-stone-700'
                                        }`}
                                      >
                                        <input
                                          id={`user-lib-${u.id}-${lib.id}`}
                                          name="allowedLibraryIds"
                                          type="checkbox"
                                          checked={checked}
                                          disabled={savingUser}
                                          onChange={() => toggleDraftLibrary(lib.id)}
                                          className="h-3.5 w-3.5 rounded border-stone-700 bg-stone-900 text-amber-500 focus:ring-amber-500/40"
                                        />
                                        <span className="truncate">{lib.name}</span>
                                      </label>
                                    );
                                  })}
                                </div>
                              )}
                              {draftAllowedLibraryIds.length === 0 && (
                                <p className="text-[11px] text-amber-300/90">
                                  User will see 0 libraries until at least one is selected.
                                </p>
                              )}
                            </div>
                          )}
                        </div>

                        {/* Capabilities */}
                        <div className="space-y-2.5 border-t border-stone-800/80 pt-3">
                          <div className="flex items-center justify-between gap-3">
                            <div className="min-w-0">
                              <div className="font-medium text-stone-200">Can download files</div>
                              <p className="mt-0.5 text-[11px] text-stone-400">
                                Allow offline downloads, track/file downloads, and batch ZIP
                                exports.
                              </p>
                            </div>
                            <button
                              type="button"
                              role="switch"
                              aria-checked={draftCanDownload}
                              aria-label={`Can download files for ${u.username}`}
                              disabled={savingUser}
                              onClick={() => setDraftCanDownload((v) => !v)}
                              className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition disabled:opacity-45 ${
                                draftCanDownload
                                  ? 'border-amber-500/60 bg-amber-500'
                                  : 'border-stone-700 bg-stone-800'
                              }`}
                            >
                              <span
                                className={`inline-block h-3.5 w-3.5 transform rounded-full bg-stone-950 shadow transition ${
                                  draftCanDownload ? 'translate-x-4' : 'translate-x-0.5'
                                }`}
                              />
                            </button>
                          </div>

                          <div className="flex items-center justify-between gap-3">
                            <div className="min-w-0">
                              <div className="font-medium text-stone-200">
                                Can access explicit content
                              </div>
                              <p className="mt-0.5 text-[11px] text-stone-400">
                                When off, books marked explicit are hidden across the library.
                              </p>
                            </div>
                            <button
                              type="button"
                              role="switch"
                              aria-checked={draftCanAccessExplicit}
                              aria-label={`Can access explicit content for ${u.username}`}
                              disabled={savingUser}
                              onClick={() => setDraftCanAccessExplicit((v) => !v)}
                              className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition disabled:opacity-45 ${
                                draftCanAccessExplicit
                                  ? 'border-amber-500/60 bg-amber-500'
                                  : 'border-stone-700 bg-stone-800'
                              }`}
                            >
                              <span
                                className={`inline-block h-3.5 w-3.5 transform rounded-full bg-stone-950 shadow transition ${
                                  draftCanAccessExplicit ? 'translate-x-4' : 'translate-x-0.5'
                                }`}
                              />
                            </button>
                          </div>
                        </div>

                        {/* Actions */}
                        <div className="flex items-center justify-end gap-2 border-t border-stone-800/80 pt-3">
                          <button
                            type="button"
                            disabled={savingUser}
                            onClick={() => {
                              setEditingUserId(null);
                              setUserEditError(null);
                            }}
                            className="rounded-lg border border-stone-700 bg-stone-900 px-3 py-1.5 text-xs font-medium text-stone-300 transition hover:bg-stone-800 hover:text-stone-100 disabled:opacity-50"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={savingUser}
                            onClick={() => void handleSaveUserPermissions(u)}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3.5 py-1.5 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-60"
                          >
                            {savingUser && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                            Save permissions
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </SettingsPanel>

      <SsoSettingsSection
        disableLocalLogin={disableLocalLogin}
        savingDisableLocalLogin={savingDisableLocalLogin}
        onToggleDisableLocalLogin={onToggleDisableLocalLogin}
        onStatusMessage={(msg) => onStatusMessage(msg)}
      />

      {createUserModalOpen && (
        <CreateUserModal
          onClose={() => setCreateUserModalOpen(false)}
          onCreated={(created) => {
            onUsersChange((prev) => [...prev, created]);
            setCreateUserModalOpen(false);
            onStatusMessage(`Created user "${created.username}".`);
          }}
        />
      )}
    </div>
  );
}
