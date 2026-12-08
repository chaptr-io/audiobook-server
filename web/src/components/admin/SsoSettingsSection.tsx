import { Check, Copy, KeyRound, Loader2, Pencil, Plus, Trash2, X } from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { ApiError, api } from '../../lib/api';
import { useModalBackHandler } from '../../lib/useModalBackHandler';
import type {
  AdminSsoProvider,
  CreateSsoProviderPayload,
  DiscoverSsoProviderResponse,
  SsoProviderPreset,
} from '../../types/api';
import { SettingsPanel } from '../settings/SettingsPanel';
import { ClearableInput } from '../ui/ClearableInput';
import { ConfirmModal } from '../ui/ConfirmModal';

interface SsoSettingsSectionProps {
  disableLocalLogin: boolean;
  savingDisableLocalLogin: boolean;
  onToggleDisableLocalLogin: (nextValue: boolean) => void;
  onStatusMessage?: (msg: string) => void;
}

const PRESET_DEFAULTS: Record<
  SsoProviderPreset,
  { label: string; slug: string; displayName: string; issuerUrl: string; scopes: string }
> = {
  google: {
    label: 'Google',
    slug: 'google',
    displayName: 'Google',
    issuerUrl: 'https://accounts.google.com',
    scopes: 'openid email profile',
  },
  pocket_id: {
    label: 'Pocket ID',
    slug: 'pocket-id',
    displayName: 'Pocket ID',
    issuerUrl: '',
    scopes: 'openid email profile groups',
  },
  authentik: {
    label: 'Authentik',
    slug: 'authentik',
    displayName: 'Authentik',
    issuerUrl: '',
    scopes: 'openid email profile groups',
  },
  generic: {
    label: 'Generic OIDC',
    slug: 'oidc',
    displayName: 'Single Sign-On',
    issuerUrl: '',
    scopes: 'openid email profile',
  },
};

function parseCsvOrLines(text: string): string[] {
  return Array.from(
    new Set(
      text
        .split(/[\n,]+/)
        .map((s) => s.trim())
        .filter(Boolean)
    )
  );
}

interface ProviderModalProps {
  editing: AdminSsoProvider | null;
  onClose: () => void;
  onSaved: (provider: AdminSsoProvider, isNew: boolean) => void;
}

function SsoProviderModal({ editing, onClose, onSaved }: ProviderModalProps) {
  const [preset, setPreset] = useState<SsoProviderPreset>(editing?.preset ?? 'google');
  const [displayName, setDisplayName] = useState(
    editing?.displayName ?? PRESET_DEFAULTS.google.displayName
  );
  const [slug, setSlug] = useState(editing?.slug ?? PRESET_DEFAULTS.google.slug);
  const [enabled, setEnabled] = useState(editing?.enabled ?? true);
  const [issuerUrl, setIssuerUrl] = useState(
    editing?.issuerUrl ?? PRESET_DEFAULTS.google.issuerUrl
  );
  const [clientId, setClientId] = useState(editing?.clientId ?? '');
  const [clientSecret, setClientSecret] = useState('');
  const [clearClientSecret, setClearClientSecret] = useState(false);
  const [scopes, setScopes] = useState(editing?.scopes ?? PRESET_DEFAULTS.google.scopes);
  const [autoRegister, setAutoRegister] = useState(editing?.autoRegister ?? false);
  const [allowedEmailsText, setAllowedEmailsText] = useState(
    editing?.allowedEmails.join('\n') ?? ''
  );
  const [allowedDomainsText, setAllowedDomainsText] = useState(
    editing?.allowedDomains.join('\n') ?? ''
  );
  const [allowedGroupsText, setAllowedGroupsText] = useState(
    editing?.allowedGroups.join('\n') ?? ''
  );
  const [groupsClaim, setGroupsClaim] = useState(editing?.groupsClaim ?? 'groups');

  const [discovering, setDiscovering] = useState(false);
  const [discoveryResult, setDiscoveryResult] = useState<DiscoverSsoProviderResponse | null>(null);
  const [discoveryError, setDiscoveryError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedCallback, setCopiedCallback] = useState(false);

  useModalBackHandler(onClose, { canClose: () => !saving });

  const normalizedSlug = slug
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const previewCallbackUrl = `${window.location.origin}/api/auth/sso/${encodeURIComponent(normalizedSlug || 'provider')}/callback`;

  const applyPreset = (nextPreset: SsoProviderPreset) => {
    setPreset(nextPreset);
    if (!editing) {
      const def = PRESET_DEFAULTS[nextPreset];
      setDisplayName(def.displayName);
      setSlug(def.slug);
      setIssuerUrl(def.issuerUrl);
      setScopes(def.scopes);
      setDiscoveryResult(null);
      setDiscoveryError(null);
    }
  };

  const handleCopyCallback = async () => {
    try {
      await navigator.clipboard.writeText(previewCallbackUrl);
      setCopiedCallback(true);
      setTimeout(() => setCopiedCallback(false), 1800);
    } catch {
      // Clipboard may be unavailable
    }
  };

  const handleTestDiscovery = async () => {
    if (!issuerUrl.trim()) {
      setDiscoveryError('Enter an Issuer URL first.');
      return;
    }
    setDiscovering(true);
    setDiscoveryError(null);
    setDiscoveryResult(null);
    try {
      const res = await api.discoverSsoProvider(issuerUrl.trim());
      setDiscoveryResult(res);
    } catch (err) {
      setDiscoveryError(err instanceof ApiError ? err.message : 'OIDC discovery failed');
    } finally {
      setDiscovering(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const basePayload: CreateSsoProviderPayload = {
        slug: slug.trim(),
        displayName: displayName.trim(),
        preset,
        enabled,
        issuerUrl: issuerUrl.trim(),
        clientId: clientId.trim(),
        scopes: scopes.trim() || 'openid email profile',
        autoRegister,
        allowedEmails: parseCsvOrLines(allowedEmailsText),
        allowedDomains: parseCsvOrLines(allowedDomainsText),
        allowedGroups: parseCsvOrLines(allowedGroupsText),
        groupsClaim: groupsClaim.trim() || 'groups',
      };

      if (editing) {
        const res = await api.updateSsoProvider(editing.id, {
          ...basePayload,
          ...(clientSecret.trim() ? { clientSecret: clientSecret.trim() } : {}),
          ...(clearClientSecret ? { clearClientSecret: true } : {}),
        });
        onSaved(res.provider, false);
      } else {
        const res = await api.createSsoProvider({
          ...basePayload,
          ...(clientSecret.trim() ? { clientSecret: clientSecret.trim() } : {}),
        });
        onSaved(res.provider, true);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to save SSO provider');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-stone-800 bg-stone-900 shadow-2xl">
        <div className="flex items-center justify-between border-b border-stone-800 px-5 py-4">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-amber-400" />
            <h3 className="text-sm font-semibold text-stone-100">
              {editing ? `Edit SSO Provider: ${editing.displayName}` : 'Add OIDC SSO Provider'}
            </h3>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="Close SSO provider modal"
            className="rounded-lg p-1 text-stone-400 transition hover:bg-stone-800 hover:text-stone-200 disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 space-y-4 overflow-y-auto p-5 text-xs">
          {error && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-rose-300">
              {error}
            </div>
          )}

          {/* Preset selector */}
          <div>
            <div className="mb-1.5 font-medium text-stone-300">Provider Preset</div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {(['google', 'pocket_id', 'authentik', 'generic'] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => applyPreset(p)}
                  className={`rounded-xl border px-3 py-2 text-center font-medium transition ${
                    preset === p
                      ? 'border-amber-500/60 bg-amber-500/15 text-amber-300'
                      : 'border-stone-800 bg-stone-950 text-stone-400 hover:border-stone-700 hover:text-stone-200'
                  }`}
                >
                  {PRESET_DEFAULTS[p].label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="sso-display-name" className="mb-1 block font-medium text-stone-300">
                Display Name
              </label>
              <ClearableInput
                id="sso-display-name"
                name="displayName"
                type="text"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                onClear={() => setDisplayName('')}
                clearLabel="Clear display name"
                placeholder="Google"
                className="w-full rounded-xl border border-stone-700/80 bg-stone-950 px-3 py-2 text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500/70"
              />
            </div>

            <div>
              <label htmlFor="sso-slug" className="mb-1 block font-medium text-stone-300">
                URL Slug
              </label>
              <ClearableInput
                id="sso-slug"
                name="slug"
                type="text"
                required
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                onClear={() => setSlug('')}
                clearLabel="Clear slug"
                placeholder="google"
                className="w-full rounded-xl border border-stone-700/80 bg-stone-950 px-3 py-2 font-mono text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500/70"
              />
            </div>
          </div>

          {/* Copyable callback URL */}
          <div className="rounded-xl border border-stone-800 bg-stone-950/70 p-3">
            <div className="mb-1 flex items-center justify-between gap-2">
              <span className="font-medium text-stone-300">Redirect / Callback URL</span>
              <button
                type="button"
                onClick={() => void handleCopyCallback()}
                className="inline-flex items-center gap-1 rounded-md border border-stone-700 bg-stone-900 px-2 py-0.5 text-[11px] text-stone-300 transition hover:border-stone-600 hover:text-stone-100"
              >
                {copiedCallback ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-400" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" />
                    Copy
                  </>
                )}
              </button>
            </div>
            <code className="block break-all text-[11px] text-amber-300/90">
              {previewCallbackUrl}
            </code>
            <p className="mt-1 text-[11px] text-stone-500">
              Add this exact Redirect URI in your OIDC provider. Android SSO also uses this same
              callback URL.
            </p>
          </div>

          {/* Issuer URL + Test Discovery */}
          <div>
            <div className="mb-1 flex items-center justify-between gap-2">
              <label htmlFor="sso-issuer-url" className="font-medium text-stone-300">
                Issuer URL
              </label>
              <button
                type="button"
                disabled={discovering || !issuerUrl.trim()}
                onClick={() => void handleTestDiscovery()}
                className="inline-flex items-center gap-1 rounded-md border border-stone-700 bg-stone-800 px-2 py-0.5 text-[11px] font-medium text-stone-200 transition hover:border-amber-500/50 hover:text-amber-300 disabled:opacity-50"
              >
                {discovering && <Loader2 className="h-3 w-3 animate-spin" />}
                Test Discovery
              </button>
            </div>
            <ClearableInput
              id="sso-issuer-url"
              name="issuerUrl"
              type="url"
              required
              value={issuerUrl}
              onChange={(e) => setIssuerUrl(e.target.value)}
              onClear={() => setIssuerUrl('')}
              clearLabel="Clear issuer URL"
              placeholder="https://accounts.google.com"
              className="w-full rounded-xl border border-stone-700/80 bg-stone-950 px-3 py-2 text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500/70"
            />
            {discoveryResult && (
              <div className="mt-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] text-emerald-300">
                Discovery succeeded ({discoveryResult.issuer})
              </div>
            )}
            {discoveryError && (
              <div className="mt-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-300">
                {discoveryError}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="sso-client-id" className="mb-1 block font-medium text-stone-300">
                Client ID
              </label>
              <ClearableInput
                id="sso-client-id"
                name="clientId"
                type="text"
                required
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
                onClear={() => setClientId('')}
                clearLabel="Clear client ID"
                placeholder="your-client-id"
                className="w-full rounded-xl border border-stone-700/80 bg-stone-950 px-3 py-2 text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500/70"
              />
            </div>

            <div>
              <label htmlFor="sso-client-secret" className="mb-1 block font-medium text-stone-300">
                Client Secret{' '}
                <span className="font-normal text-stone-500">
                  {editing?.hasClientSecret
                    ? '(saved — leave blank to keep)'
                    : '(optional for PKCE)'}
                </span>
              </label>
              <input
                id="sso-client-secret"
                name="clientSecret"
                type="password"
                autoComplete="new-password"
                disabled={clearClientSecret}
                value={clientSecret}
                onChange={(e) => setClientSecret(e.target.value)}
                placeholder={editing?.hasClientSecret ? '••••••••••••' : 'Optional'}
                className="w-full rounded-xl border border-stone-700/80 bg-stone-950 px-3 py-2 text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500/70 disabled:opacity-50"
              />
              {editing?.hasClientSecret && (
                <label className="mt-1 inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-stone-400">
                  <input
                    id="sso-clear-secret"
                    name="clearClientSecret"
                    type="checkbox"
                    checked={clearClientSecret}
                    onChange={(e) => {
                      setClearClientSecret(e.target.checked);
                      if (e.target.checked) setClientSecret('');
                    }}
                    className="rounded border-stone-700 bg-stone-950 text-amber-500"
                  />
                  Remove saved client secret
                </label>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="sso-scopes" className="mb-1 block font-medium text-stone-300">
                Scopes
              </label>
              <ClearableInput
                id="sso-scopes"
                name="scopes"
                type="text"
                value={scopes}
                onChange={(e) => setScopes(e.target.value)}
                onClear={() => setScopes('')}
                clearLabel="Clear scopes"
                placeholder="openid email profile"
                className="w-full rounded-xl border border-stone-700/80 bg-stone-950 px-3 py-2 text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500/70"
              />
            </div>

            <div>
              <label htmlFor="sso-groups-claim" className="mb-1 block font-medium text-stone-300">
                Groups Claim Name
              </label>
              <ClearableInput
                id="sso-groups-claim"
                name="groupsClaim"
                type="text"
                value={groupsClaim}
                onChange={(e) => setGroupsClaim(e.target.value)}
                onClear={() => setGroupsClaim('')}
                clearLabel="Clear groups claim"
                placeholder="groups"
                className="w-full rounded-xl border border-stone-700/80 bg-stone-950 px-3 py-2 text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500/70"
              />
            </div>
          </div>

          {/* Access Policy */}
          <div className="space-y-3 rounded-xl border border-stone-800 bg-stone-950/60 p-3.5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="font-medium text-stone-200">Auto-register new users</div>
                <p className="mt-0.5 text-[11px] text-stone-400">
                  {autoRegister
                    ? 'Anyone passing the filters below gets an account automatically on first sign-in.'
                    : 'Invite-only (recommended): only pre-created users whose email matches can sign in.'}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={autoRegister}
                aria-label="Auto-register new users"
                onClick={() => setAutoRegister((v) => !v)}
                className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition ${
                  autoRegister
                    ? 'border-amber-500/60 bg-amber-500'
                    : 'border-stone-700 bg-stone-800'
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-stone-950 shadow transition ${
                    autoRegister ? 'translate-x-4' : 'translate-x-0.5'
                  }`}
                />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 border-t border-stone-800/80 pt-3 sm:grid-cols-3">
              <div>
                <label
                  htmlFor="sso-allowed-emails"
                  className="mb-1 block font-medium text-stone-300"
                >
                  Allowed Emails
                </label>
                <textarea
                  id="sso-allowed-emails"
                  name="allowedEmails"
                  rows={2}
                  value={allowedEmailsText}
                  onChange={(e) => setAllowedEmailsText(e.target.value)}
                  placeholder="Optional (one per line)"
                  className="w-full rounded-lg border border-stone-700/80 bg-stone-950 px-2.5 py-1.5 text-[11px] text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500/70"
                />
              </div>

              <div>
                <label
                  htmlFor="sso-allowed-domains"
                  className="mb-1 block font-medium text-stone-300"
                >
                  Allowed Domains
                </label>
                <textarea
                  id="sso-allowed-domains"
                  name="allowedDomains"
                  rows={2}
                  value={allowedDomainsText}
                  onChange={(e) => setAllowedDomainsText(e.target.value)}
                  placeholder="example.com"
                  className="w-full rounded-lg border border-stone-700/80 bg-stone-950 px-2.5 py-1.5 text-[11px] text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500/70"
                />
              </div>

              <div>
                <label
                  htmlFor="sso-allowed-groups"
                  className="mb-1 block font-medium text-stone-300"
                >
                  Allowed Groups
                </label>
                <textarea
                  id="sso-allowed-groups"
                  name="allowedGroups"
                  rows={2}
                  value={allowedGroupsText}
                  onChange={(e) => setAllowedGroupsText(e.target.value)}
                  placeholder="audiobooks"
                  className="w-full rounded-lg border border-stone-700/80 bg-stone-950 px-2.5 py-1.5 text-[11px] text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500/70"
                />
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 pt-1">
            <label className="inline-flex cursor-pointer items-center gap-2 text-stone-300">
              <input
                id="sso-enabled"
                name="enabled"
                type="checkbox"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
                className="rounded border-stone-700 bg-stone-950 text-amber-500"
              />
              Enable this provider on the sign-in screen
            </label>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={onClose}
                className="rounded-xl border border-stone-700 bg-stone-900 px-3.5 py-2 font-medium text-stone-300 transition hover:bg-stone-800 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-60"
              >
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {editing ? 'Save Provider' : 'Add Provider'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

export function SsoSettingsSection({
  disableLocalLogin,
  savingDisableLocalLogin,
  onToggleDisableLocalLogin,
  onStatusMessage,
}: SsoSettingsSectionProps) {
  const [providers, setProviders] = useState<AdminSsoProvider[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingProvider, setEditingProvider] = useState<AdminSsoProvider | null>(null);
  const [pendingDelete, setPendingDelete] = useState<AdminSsoProvider | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const loadProviders = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listSsoProviders();
      setProviders(res.providers);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load SSO providers');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadProviders();
  }, [loadProviders]);

  const enabledProviderCount = providers.filter((p) => p.enabled).length;

  const handleToggleEnabled = async (provider: AdminSsoProvider) => {
    setTogglingId(provider.id);
    setError(null);
    try {
      const res = await api.updateSsoProvider(provider.id, { enabled: !provider.enabled });
      setProviders((prev) => prev.map((p) => (p.id === provider.id ? res.provider : p)));
      onStatusMessage?.(
        res.provider.enabled
          ? `Enabled SSO provider "${res.provider.displayName}".`
          : `Disabled SSO provider "${res.provider.displayName}".`
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to update provider');
    } finally {
      setTogglingId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    setError(null);
    try {
      await api.deleteSsoProvider(pendingDelete.id);
      setProviders((prev) => prev.filter((p) => p.id !== pendingDelete.id));
      onStatusMessage?.(`Deleted SSO provider "${pendingDelete.displayName}".`);
      setPendingDelete(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to delete provider');
    } finally {
      setDeleting(false);
    }
  };

  const ssoSummary = loading
    ? '…'
    : providers.length === 0
      ? 'Not configured'
      : `${enabledProviderCount}/${providers.length} active`;

  return (
    <>
      <SettingsPanel title="Single Sign-On (SSO)" summary={ssoSummary} bodyClassName="p-4">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-stone-400">
            Connect OpenID Connect (OIDC) providers and configure local login visibility.
          </p>
          <button
            type="button"
            onClick={() => {
              setEditingProvider(null);
              setModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3 py-1.5 text-xs font-semibold text-stone-950 transition hover:bg-amber-400"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Provider
          </button>
        </div>

        {error && (
          <div className="mb-4 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300">
            {error}
          </div>
        )}

        {/* Disable local password login toggle */}
        <div className="mb-4 flex items-center justify-between gap-4 rounded-xl border border-stone-800/90 bg-stone-950/60 px-4 py-3">
          <div className="min-w-0">
            <div className="text-xs font-medium text-stone-200">Hide local password login</div>
            <p className="mt-0.5 text-[11px] text-stone-400">
              {enabledProviderCount === 0
                ? 'Enable at least one OIDC provider first.'
                : disableLocalLogin
                  ? 'Password sign-in is hidden for regular users. Admins can still recover via ?local=1.'
                  : 'Show both SSO buttons and local username/password sign-in.'}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={disableLocalLogin}
            aria-label="Hide local password login"
            disabled={savingDisableLocalLogin || (enabledProviderCount === 0 && !disableLocalLogin)}
            onClick={() => onToggleDisableLocalLogin(!disableLocalLogin)}
            className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition focus:outline-none focus:ring-2 focus:ring-amber-500/40 disabled:cursor-not-allowed disabled:opacity-50 ${
              disableLocalLogin
                ? 'border-amber-500/60 bg-amber-500'
                : 'border-stone-700 bg-stone-800'
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-stone-950 shadow transition ${
                disableLocalLogin ? 'translate-x-5' : 'translate-x-1'
              }`}
            />
          </button>
        </div>

        {loading ? (
          <div className="flex h-20 items-center justify-center">
            <Loader2 className="h-5 w-5 animate-spin text-amber-400" />
          </div>
        ) : providers.length === 0 ? (
          <div className="rounded-xl border border-dashed border-stone-800 bg-stone-950/40 px-4 py-6 text-center text-xs text-stone-400">
            No OIDC providers configured yet. Add Google, Pocket ID, Authentik, or any OpenID
            Connect provider.
          </div>
        ) : (
          <div className="space-y-2.5">
            {providers.map((provider) => (
              <div
                key={provider.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-stone-800/90 bg-stone-950/60 px-4 py-3 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-stone-100">{provider.displayName}</span>
                    <span className="rounded-md bg-stone-800 px-1.5 py-0.5 font-mono text-[10px] text-stone-400">
                      {provider.slug}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                        provider.autoRegister
                          ? 'bg-sky-500/15 text-sky-300'
                          : 'bg-stone-800 text-stone-400'
                      }`}
                    >
                      {provider.autoRegister ? 'Auto-register' : 'Invite-only'}
                    </span>
                  </div>
                  <div className="mt-1 truncate text-[11px] text-stone-400">
                    {provider.issuerUrl}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={provider.enabled}
                    aria-label={`Enable ${provider.displayName}`}
                    disabled={togglingId === provider.id}
                    onClick={() => void handleToggleEnabled(provider)}
                    className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition disabled:opacity-50 ${
                      provider.enabled
                        ? 'border-emerald-500/60 bg-emerald-500'
                        : 'border-stone-700 bg-stone-800'
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 transform rounded-full bg-stone-950 shadow transition ${
                        provider.enabled ? 'translate-x-4' : 'translate-x-0.5'
                      }`}
                    />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingProvider(provider);
                      setModalOpen(true);
                    }}
                    aria-label={`Edit ${provider.displayName}`}
                    className="rounded-lg border border-stone-700 bg-stone-900 p-1.5 text-stone-300 transition hover:border-stone-600 hover:text-stone-100"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingDelete(provider)}
                    aria-label={`Delete ${provider.displayName}`}
                    className="rounded-lg border border-stone-700 bg-stone-900 p-1.5 text-stone-400 transition hover:border-rose-500/50 hover:text-rose-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </SettingsPanel>

      {modalOpen && (
        <SsoProviderModal
          editing={editingProvider}
          onClose={() => {
            setModalOpen(false);
            setEditingProvider(null);
          }}
          onSaved={(saved, isNew) => {
            setProviders((prev) =>
              isNew ? [...prev, saved] : prev.map((p) => (p.id === saved.id ? saved : p))
            );
            setModalOpen(false);
            setEditingProvider(null);
            onStatusMessage?.(
              isNew
                ? `Added SSO provider "${saved.displayName}".`
                : `Updated SSO provider "${saved.displayName}".`
            );
          }}
        />
      )}

      {pendingDelete && (
        <ConfirmModal
          title={`Delete ${pendingDelete.displayName}?`}
          message="Deleting this provider will also unlink all user SSO identities associated with it. Users without a password will not be able to sign in until linked to another provider or given a password."
          confirmLabel="Delete Provider"
          tone="danger"
          busy={deleting}
          onClose={() => setPendingDelete(null)}
          onConfirm={handleConfirmDelete}
        />
      )}
    </>
  );
}
