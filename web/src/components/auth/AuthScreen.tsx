import { Eye, EyeOff, Headphones, KeyRound, Loader2, ShieldCheck, X } from 'lucide-react';
import {
  type FocusEvent,
  type FormEvent,
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../context/AuthContext';
import { ApiError, api } from '../../lib/api';
import { useFormAriaInvalid } from '../../lib/form-validation';
import { detectDeviceName } from '../../lib/format';
import {
  getNativeCurrentServerAccounts,
  isNativeAndroid,
  removeNativeServerProfile,
  startNativeSsoLogin,
  switchNativeServerProfile,
} from '../../lib/native-bridge';
import type { SsoProviderPreset, SsoProviderPublic } from '../../types/api';
import { ClearableInput } from '../ui/ClearableInput';

const LazyRemoveSavedAccountModal = lazy(() =>
  import('./RemoveSavedAccountModal').then((m) => ({ default: m.RemoveSavedAccountModal }))
);

const SSO_ERROR_MESSAGES: Record<string, string> = {
  provider_not_found: 'This SSO provider is not available or has been disabled.',
  provider_discovery_failed: 'Could not connect to the SSO identity provider. Please try again.',
  provider_misconfigured: 'This SSO provider is misconfigured. Contact your server administrator.',
  invalid_state: 'Your SSO sign-in session expired. Please try again.',
  idp_denied: 'Sign-in was cancelled or denied by the identity provider.',
  missing_code: 'The identity provider did not return an authorization code.',
  token_exchange_failed: 'Could not verify your identity with the SSO provider.',
  email_not_allowed: 'Your email address is not allowed to sign in with this provider.',
  domain_not_allowed: 'Your email domain is not allowed to sign in with this provider.',
  group_not_allowed: 'Your account is not in an authorized group for this server.',
  email_unverified: 'Your SSO account email is not verified. Verify your email and try again.',
  account_not_provisioned:
    'No account is provisioned for your email address. Ask your administrator to add you.',
  account_disabled: 'Your account has been disabled by an administrator.',
  admin_auto_link_denied:
    'Automatic SSO email linking is disabled for administrator accounts. Sign in with your password or link your SSO identity first.',
};

function SsoPresetIcon({ preset }: { preset: SsoProviderPreset }) {
  if (preset === 'google') {
    return (
      <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
        <path
          fill="#EA4335"
          d="M12 10.2v3.9h5.4c-.2 1.2-1.4 3.6-5.4 3.6-3.2 0-5.9-2.7-5.9-6s2.7-6 5.9-6c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.8 3.2 14.6 2.2 12 2.2 6.6 2.2 2.2 6.6 2.2 12S6.6 21.8 12 21.8c6.9 0 9.6-4.8 9.6-7.3 0-.5-.1-.9-.1-1.3H12z"
        />
      </svg>
    );
  }
  if (preset === 'pocket_id') {
    return <KeyRound className="h-4 w-4 shrink-0 text-amber-400" />;
  }
  if (preset === 'authentik') {
    return <ShieldCheck className="h-4 w-4 shrink-0 text-orange-400" />;
  }
  return <KeyRound className="h-4 w-4 shrink-0 text-stone-300" />;
}

export function AuthScreen() {
  const { t } = useTranslation('nav');
  const { login, register, savedAccounts, switchAccount, removeSavedAccount } = useAuth();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [registrationOpen, setRegistrationOpen] = useState(false);
  const [isInitialSetup, setIsInitialSetup] = useState(false);
  const [localLoginEnabled, setLocalLoginEnabled] = useState(true);
  const [ssoProviders, setSsoProviders] = useState<SsoProviderPublic[]>([]);
  const [forceLocalLogin, setForceLocalLogin] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('local') === '1';
  });
  const [ssoRedirectingSlug, setSsoRedirectingSlug] = useState<string | null>(null);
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
  const [error, setError] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    const ssoErr = params.get('sso_error');
    if (!ssoErr) return null;
    return SSO_ERROR_MESSAGES[ssoErr] ?? `SSO sign-in failed (${ssoErr}).`;
  });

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
    // Clean up ?sso_error=... from URL bar after displaying it
    const params = new URLSearchParams(window.location.search);
    if (params.has('sso_error')) {
      params.delete('sso_error');
      const nextSearch = params.toString();
      const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
      window.history.replaceState(null, '', nextUrl);
    }

    let active = true;
    api
      .authStatus()
      .then((status) => {
        if (!active) return;
        setRegistrationOpen(status.registrationOpen);
        setIsInitialSetup(status.isInitialSetup);
        setLocalLoginEnabled(status.localLoginEnabled ?? true);
        setSsoProviders(status.ssoProviders ?? []);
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

  const ssoRedirectTimerRef = useRef<number | null>(null);
  useEffect(() => {
    return () => {
      if (ssoRedirectTimerRef.current !== null) {
        window.clearTimeout(ssoRedirectTimerRef.current);
      }
    };
  }, []);

  const handleSsoLogin = (provider: SsoProviderPublic) => {
    setError(null);
    setSsoRedirectingSlug(provider.slug);
    if (isNative && startNativeSsoLogin(provider.slug)) {
      // Android Chrome Custom Tab launched; clear spinner after a brief delay in case user cancels
      if (ssoRedirectTimerRef.current !== null) {
        window.clearTimeout(ssoRedirectTimerRef.current);
      }
      ssoRedirectTimerRef.current = window.setTimeout(() => {
        ssoRedirectTimerRef.current = null;
        setSsoRedirectingSlug(null);
      }, 2000);
      return;
    }
    const qs = new URLSearchParams({ client: 'web' });
    if (deviceName.trim()) {
      qs.set('deviceName', deviceName.trim());
    }
    window.location.assign(
      `/api/auth/sso/${encodeURIComponent(provider.slug)}/start?${qs.toString()}`
    );
  };

  const showLocalForm =
    localLoginEnabled || forceLocalLogin || isInitialSetup || ssoProviders.length === 0;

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
        setError(t('auth.unableToReachServer'));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const formRef = useRef<HTMLFormElement>(null);
  useFormAriaInvalid(formRef);

  const scrollInputIntoView = (target: EventTarget | null) => {
    if (!(
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement
    )) {
      return;
    }
    if (typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  };

  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const handleViewportResize = () => {
      const active = document.activeElement;
      if (active && formRef.current?.contains(active)) {
        scrollInputIntoView(active);
      }
    };
    vv.addEventListener('resize', handleViewportResize);
    return () => {
      vv.removeEventListener('resize', handleViewportResize);
    };
  }, []);

  const handleFormFocusCapture = (e: FocusEvent<HTMLFormElement>) => {
    const target = e.target;
    window.requestAnimationFrame(() => {
      scrollInputIntoView(target);
    });
  };

  return (
    <div
      className="relative isolate flex min-h-dvh items-center justify-center overflow-x-hidden bg-stone-950 px-4"
      style={{
        paddingTop: 'calc(var(--safe-inset-top) + 3rem)',
        paddingBottom: 'calc(var(--safe-inset-bottom) + 3rem)',
      }}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-[28rem] opacity-70"
        style={{
          background:
            'radial-gradient(ellipse 65% 55% at 50% 0%, color-mix(in oklab, var(--theme-accent, #fbbf24) 18%, transparent), transparent 72%)',
        }}
      />
      <div className="relative z-10 w-full max-w-md space-y-6">
        <div className="flex flex-col items-center text-center">
          <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-500/15 shadow-lg shadow-amber-500/10 ring-1 ring-amber-500/30">
            <Headphones className="h-7 w-7 text-amber-400" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-stone-100">{t('auth.appTitle')}</h1>
          <p className="mt-1 text-sm text-stone-400">{t('auth.appSubtitle')}</p>
        </div>

        {displayedAccounts.length > 0 && (
          <div className="rounded-2xl border border-stone-800 bg-stone-900/70 p-4 shadow-xl backdrop-blur">
            <div className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-stone-400">
              {t('auth.savedAccounts')}
            </div>
            <div className="space-y-1.5">
              {displayedAccounts.map((acc) => {
                const isBusy = switchingUserId === acc.id;
                const isAdminAcc = acc.role === 'admin';
                return (
                  <div
                    key={acc.id}
                    className="flex items-stretch justify-between rounded-xl border border-stone-800/80 bg-stone-950/70"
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
                            err instanceof ApiError ? err.message : t('auth.unableToSwitchAccount')
                          );
                          setSwitchingUserId(null);
                        }
                      }}
                      className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 py-2 pl-3 pr-2 text-left transition hover:opacity-90 disabled:opacity-50"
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
                    <div className="flex shrink-0 items-center py-2 pr-3">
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
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <div className="rounded-2xl border border-stone-800 bg-stone-900/70 p-6 shadow-2xl backdrop-blur">
          {ssoProviders.length > 0 && (
            <div className="space-y-2.5">
              {!showLocalForm && (
                <div className="mb-4 text-center">
                  <h2 className="text-base font-semibold text-stone-100">{t('auth.signIn')}</h2>
                </div>
              )}
              {ssoProviders.map((provider) => {
                const isBusy = ssoRedirectingSlug === provider.slug;
                return (
                  <button
                    key={provider.id}
                    type="button"
                    disabled={submitting || ssoRedirectingSlug !== null}
                    onClick={() => handleSsoLogin(provider)}
                    className="flex w-full items-center justify-center gap-2.5 rounded-xl border border-stone-700/80 bg-stone-950 px-4 py-2.5 text-sm font-medium text-stone-100 transition hover:border-amber-500/50 hover:bg-stone-900 disabled:opacity-60"
                  >
                    {isBusy ? (
                      <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
                    ) : (
                      <SsoPresetIcon preset={provider.preset} />
                    )}
                    <span>{t('auth.continueWith', { provider: provider.displayName })}</span>
                  </button>
                );
              })}

              {!showLocalForm && error && (
                <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300">
                  {error}
                </div>
              )}

              {!showLocalForm && (
                <div className="pt-2 text-center">
                  <button
                    type="button"
                    onClick={() => setForceLocalLogin(true)}
                    className="text-xs text-stone-500 transition hover:text-stone-300"
                  >
                    {t('auth.adminLocalSignIn')}
                  </button>
                </div>
              )}

              {showLocalForm && (
                <div className="relative my-5 flex items-center">
                  <div className="flex-grow border-t border-stone-800" />
                  <span className="mx-3 shrink-0 text-[11px] uppercase tracking-wider text-stone-500">
                    {t('auth.orContinueWithPassword')}
                  </span>
                  <div className="flex-grow border-t border-stone-800" />
                </div>
              )}
            </div>
          )}

          {showLocalForm && (
            <>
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
                    {t('auth.signIn')}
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
                    {t('auth.createAccount')}
                  </button>
                </div>
              ) : (
                ssoProviders.length === 0 && (
                  <div className="mb-6 text-center">
                    <h2 className="text-base font-semibold text-stone-100">{t('auth.signIn')}</h2>
                  </div>
                )
              )}

              <form
                ref={formRef}
                onSubmit={handleSubmit}
                onFocusCapture={handleFormFocusCapture}
                className="space-y-4"
              >
                <div>
                  <label
                    htmlFor="auth-username"
                    className="mb-1.5 block text-xs font-medium text-stone-300"
                  >
                    {t('auth.username')}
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
                    {t('auth.password')}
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
                      placeholder={
                        mode === 'register' ? t('auth.passwordPlaceholderNew') : '••••••••'
                      }
                      className="w-full rounded-xl border border-stone-700/80 bg-stone-950 px-3.5 py-2.5 pr-10 text-sm text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500/70 focus:ring-2 focus:ring-amber-500/20"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-200"
                      aria-label={showPassword ? t('auth.hidePassword') : t('auth.showPassword')}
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
                    {t('auth.deviceName')}
                  </label>
                  <ClearableInput
                    id="auth-device-name"
                    name="deviceName"
                    type="text"
                    autoComplete="off"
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
            </>
          )}
        </div>
      </div>

      {pendingRemoveAccount && (
        <Suspense fallback={null}>
          <LazyRemoveSavedAccountModal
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
        </Suspense>
      )}
    </div>
  );
}
