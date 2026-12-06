import { Eye, EyeOff, Headphones, Loader2, X } from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { ApiError, api } from '../../lib/api';
import { detectDeviceName } from '../../lib/format';
import {
  getNativeCurrentServerAccounts,
  isNativeAndroid,
  removeNativeServerProfile,
  switchNativeServerProfile,
} from '../../lib/native-bridge';
import { ClearableInput } from '../ui/ClearableInput';
import { RemoveSavedAccountModal } from './RemoveSavedAccountModal';

export function AuthScreen() {
  const { login, register, savedAccounts, switchAccount, removeSavedAccount } = useAuth();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [registrationOpen, setRegistrationOpen] = useState(false);
  const [isInitialSetup, setIsInitialSetup] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [deviceName, setDeviceName] = useState(() => detectDeviceName());
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [switchingUserId, setSwitchingUserId] = useState<string | null>(null);
  const [removedNativeIds, setRemovedNativeIds] = useState<Set<string>>(() => new Set());
  const [pendingRemoveAccount, setPendingRemoveAccount] = useState<{
    id: string;
    username: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const isNative = isNativeAndroid();
  const displayedAccounts = isNative
    ? getNativeCurrentServerAccounts()
        .filter((acc) => !acc.isActive && !removedNativeIds.has(acc.id))
        .map((acc) => ({ id: acc.id, username: acc.username, role: acc.role ?? null }))
    : savedAccounts.map((acc) => ({
        id: acc.user.id,
        username: acc.user.username,
        role: acc.user.role,
      }));

  useEffect(() => {
    let active = true;
    api
      .authStatus()
      .then((status) => {
        if (!active) return;
        setRegistrationOpen(status.registrationOpen);
        setIsInitialSetup(status.isInitialSetup);
        if (!status.registrationOpen) {
          setMode('login');
        } else if (status.isInitialSetup) {
          setMode('register');
        }
      })
      .catch(() => {
        // Keep Sign In mode if auth status cannot be fetched
      });
    return () => {
      active = false;
    };
  }, []);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (mode === 'login') {
        await login(username, password, deviceName);
      } else {
        await register(username, password, deviceName);
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Unable to reach server');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="flex min-h-screen items-center justify-center bg-stone-950 px-4"
      style={{
        paddingTop: 'calc(var(--safe-inset-top) + 3rem)',
        paddingBottom: 'calc(var(--safe-inset-bottom) + 3rem)',
      }}
    >
      <div className="w-full max-w-md space-y-6">
        <div className="flex flex-col items-center text-center">
          <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-500/15 ring-1 ring-amber-500/30">
            <Headphones className="h-7 w-7 text-amber-400" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-stone-100">Audiobook Server</h1>
          <p className="mt-1 text-sm text-stone-400">
            Self-hosted library with seamless web &amp; mobile sync
          </p>
        </div>

        {displayedAccounts.length > 0 && (
          <div className="rounded-2xl border border-stone-800 bg-stone-900/70 p-4 shadow-xl backdrop-blur">
            <div className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-stone-400">
              Saved Accounts
            </div>
            <div className="space-y-1.5">
              {displayedAccounts.map((acc) => {
                const isBusy = switchingUserId === acc.id;
                const isAdminAcc = acc.role === 'admin';
                return (
                  <div
                    key={acc.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-stone-800/80 bg-stone-950/70 px-3 py-2"
                  >
                    <button
                      type="button"
                      disabled={switchingUserId !== null || submitting}
                      onClick={async () => {
                        setError(null);
                        setSwitchingUserId(acc.id);
                        if (isNative) {
                          switchNativeServerProfile(acc.id);
                          return;
                        }
                        try {
                          await switchAccount(acc.id);
                        } catch (err) {
                          setUsername(acc.username);
                          setMode('login');
                          setError(
                            err instanceof ApiError ? err.message : 'Unable to switch account'
                          );
                          setSwitchingUserId(null);
                        }
                      }}
                      className="flex min-w-0 flex-1 items-center gap-2.5 text-left transition hover:opacity-90 disabled:opacity-50"
                    >
                      <span
                        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold uppercase ring-1 ${
                          isAdminAcc
                            ? 'bg-amber-500/15 text-amber-300 ring-amber-500/30'
                            : 'bg-stone-800 text-stone-200 ring-stone-700'
                        }`}
                      >
                        {isBusy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          acc.username.trim().charAt(0).toUpperCase()
                        )}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-sm font-medium text-stone-100">
                        {acc.username}
                      </span>
                      {acc.role && (
                        <span
                          className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                            isAdminAcc
                              ? 'bg-amber-500/15 text-amber-300'
                              : 'bg-stone-800 text-stone-400'
                          }`}
                        >
                          {acc.role}
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setPendingRemoveAccount({ id: acc.id, username: acc.username })
                      }
                      disabled={switchingUserId !== null}
                      aria-label={`Remove ${acc.username}`}
                      title={`Remove ${acc.username}`}
                      className="rounded-lg p-1 text-stone-500 transition hover:bg-stone-800 hover:text-rose-300 disabled:opacity-40"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <div className="rounded-2xl border border-stone-800 bg-stone-900/70 p-6 shadow-2xl backdrop-blur">
          {registrationOpen ? (
            <div className="mb-6 grid grid-cols-2 rounded-xl bg-stone-950 p-1 text-sm font-medium">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                }}
                className={`rounded-lg py-2 transition ${
                  mode === 'login'
                    ? 'bg-stone-800 text-stone-100 shadow-sm'
                    : 'text-stone-400 hover:text-stone-200'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setError(null);
                }}
                className={`rounded-lg py-2 transition ${
                  mode === 'register'
                    ? 'bg-stone-800 text-stone-100 shadow-sm'
                    : 'text-stone-400 hover:text-stone-200'
                }`}
              >
                Create Account
              </button>
            </div>
          ) : (
            <div className="mb-6 text-center">
              <h2 className="text-base font-semibold text-stone-100">Sign In</h2>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="auth-username"
                className="mb-1.5 block text-xs font-medium text-stone-300"
              >
                Username
              </label>
              <ClearableInput
                id="auth-username"
                name="username"
                type="text"
                required
                autoFocus
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                onClear={() => setUsername('')}
                clearLabel="Clear username"
                placeholder="admin"
                className="w-full rounded-xl border border-stone-700/80 bg-stone-950 px-3.5 py-2.5 text-sm text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500/70 focus:ring-2 focus:ring-amber-500/20"
              />
            </div>

            <div>
              <label
                htmlFor="auth-password"
                className="mb-1.5 block text-xs font-medium text-stone-300"
              >
                Password
              </label>
              <div className="relative">
                <input
                  id="auth-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={mode === 'register' ? 8 : 1}
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === 'register' ? 'At least 8 characters' : '••••••••'}
                  className="w-full rounded-xl border border-stone-700/80 bg-stone-950 px-3.5 py-2.5 pr-10 text-sm text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500/70 focus:ring-2 focus:ring-amber-500/20"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-200"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div>
              <label
                htmlFor="auth-device-name"
                className="mb-1.5 block text-xs font-medium text-stone-300"
              >
                Device Name
              </label>
              <ClearableInput
                id="auth-device-name"
                name="deviceName"
                type="text"
                value={deviceName}
                onChange={(e) => setDeviceName(e.target.value)}
                onClear={() => setDeviceName('')}
                clearLabel="Clear device name"
                placeholder="Chrome on Windows"
                className="w-full rounded-xl border border-stone-700/80 bg-stone-950 px-3.5 py-2.5 text-sm text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500/70 focus:ring-2 focus:ring-amber-500/20"
              />
            </div>

            {error && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-60"
            >
              {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
              {mode === 'login' ? 'Sign In' : 'Create Account'}
            </button>

            {mode === 'register' && isInitialSetup && (
              <p className="text-center text-xs text-stone-500">
                The first account created automatically becomes server admin.
              </p>
            )}
          </form>
        </div>
      </div>

      {pendingRemoveAccount && (
        <RemoveSavedAccountModal
          username={pendingRemoveAccount.username}
          isNative={isNative}
          onClose={() => setPendingRemoveAccount(null)}
          onConfirm={() => {
            const target = pendingRemoveAccount;
            setPendingRemoveAccount(null);
            if (isNative) {
              setRemovedNativeIds((prev) => new Set(prev).add(target.id));
              removeNativeServerProfile(target.id);
            } else {
              removeSavedAccount(target.id);
            }
          }}
        />
      )}
    </div>
  );
}
