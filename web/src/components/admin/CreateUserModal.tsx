import { Loader2, UserPlus, X } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { ApiError, api } from '../../lib/api';
import { useModalBackHandler } from '../../lib/useModalBackHandler';
import type { User } from '../../types/api';
import { ClearableInput } from '../ui/ClearableInput';

interface CreateUserModalProps {
  onClose: () => void;
  onCreated: (user: User) => void;
}

export function CreateUserModal({ onClose, onCreated }: CreateUserModalProps) {
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [ssoOnly, setSsoOnly] = useState(true);
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<'user' | 'admin'>('user');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useModalBackHandler(onClose, { canClose: () => !saving });

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const res = await api.createAdminUser({
        username: username.trim(),
        email: email.trim() || null,
        password: ssoOnly ? undefined : password,
        role,
      });
      onCreated(res.user);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to create user');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-stone-800 bg-stone-900 shadow-2xl">
        <div className="flex items-center justify-between border-b border-stone-800 px-5 py-4">
          <div className="flex items-center gap-2">
            <UserPlus className="h-4 w-4 text-amber-400" />
            <h3 className="text-sm font-semibold text-stone-100">Add User</h3>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="Close add user modal"
            className="rounded-lg p-1 text-stone-400 transition hover:bg-stone-800 hover:text-stone-200 disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5 text-xs">
          {error && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-rose-300">
              {error}
            </div>
          )}

          <div>
            <label htmlFor="create-user-username" className="mb-1 block font-medium text-stone-300">
              Username
            </label>
            <ClearableInput
              id="create-user-username"
              name="username"
              type="text"
              required
              autoFocus
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              onClear={() => setUsername('')}
              clearLabel="Clear username"
              placeholder="jane.doe"
              className="w-full rounded-xl border border-stone-700/80 bg-stone-950 px-3 py-2 text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500/70"
            />
          </div>

          <div>
            <label htmlFor="create-user-email" className="mb-1 block font-medium text-stone-300">
              Email {ssoOnly ? '(required for SSO matching)' : '(optional)'}
            </label>
            <ClearableInput
              id="create-user-email"
              name="email"
              type="email"
              required={ssoOnly}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              onClear={() => setEmail('')}
              clearLabel="Clear email"
              placeholder="jane@example.com"
              className="w-full rounded-xl border border-stone-700/80 bg-stone-950 px-3 py-2 text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500/70"
            />
          </div>

          <div className="flex items-center justify-between gap-3 rounded-xl border border-stone-800 bg-stone-950/60 px-3.5 py-2.5">
            <div>
              <div className="font-medium text-stone-200">SSO-only account (no password)</div>
              <p className="mt-0.5 text-[11px] text-stone-400">
                Matches automatically by verified email on first SSO sign-in.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={ssoOnly}
              aria-label="SSO-only account"
              onClick={() => setSsoOnly((v) => !v)}
              className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition ${
                ssoOnly ? 'border-amber-500/60 bg-amber-500' : 'border-stone-700 bg-stone-800'
              }`}
            >
              <span
                className={`inline-block h-3.5 w-3.5 transform rounded-full bg-stone-950 shadow transition ${
                  ssoOnly ? 'translate-x-4' : 'translate-x-0.5'
                }`}
              />
            </button>
          </div>

          {!ssoOnly && (
            <div>
              <label
                htmlFor="create-user-password"
                className="mb-1 block font-medium text-stone-300"
              >
                Password
              </label>
              <input
                id="create-user-password"
                name="password"
                type="password"
                required
                minLength={8}
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="At least 8 characters"
                className="w-full rounded-xl border border-stone-700/80 bg-stone-950 px-3 py-2 text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500/70"
              />
            </div>
          )}

          <div className="flex items-center justify-between gap-2">
            <span className="font-medium text-stone-300">Role</span>
            <div className="inline-flex rounded-lg border border-stone-800 bg-stone-950 p-0.5">
              {(['user', 'admin'] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setRole(r)}
                  className={`rounded-md px-3 py-1 text-[11px] font-semibold capitalize transition ${
                    role === r
                      ? 'bg-amber-500 text-stone-950'
                      : 'text-stone-400 hover:text-stone-200'
                  }`}
                >
                  {r}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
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
              Create User
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
