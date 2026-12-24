import { Eye, EyeOff, Loader2, UserPlus, X } from 'lucide-react';
import { type FormEvent, useRef, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { ApiError } from '../../lib/api';
import { useFormAriaInvalid } from '../../lib/form-validation';
import { detectDeviceName } from '../../lib/format';
import { ClearableInput } from '../ui/ClearableInput';
import { Modal } from '../ui/Modal';

interface AddAccountModalProps {
  initialUsername?: string;
  initialMessage?: string | null;
  onBeforeSwitch?: () => void;
  onClose: () => void;
}

export function AddAccountModal({
  initialUsername = '',
  initialMessage = null,
  onBeforeSwitch,
  onClose,
}: AddAccountModalProps) {
  const { addAccount } = useAuth();
  const formRef = useRef<HTMLFormElement>(null);
  useFormAriaInvalid(formRef);
  const [username, setUsername] = useState(initialUsername);
  const [password, setPassword] = useState('');
  const [deviceName, setDeviceName] = useState(() => detectDeviceName());
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(initialMessage);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await addAccount(username, password, deviceName, { onBeforeReload: onBeforeSwitch });
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Unable to reach server');
      }
      setSubmitting(false);
    }
  };

  return (
    <Modal
      onClose={onClose}
      disableClose={submitting}
      ariaLabelledBy="add-account-title"
      panelClassName="max-w-md rounded-2xl border border-stone-800 bg-stone-950 shadow-2xl"
    >
      <div className="overflow-y-auto p-6">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/30">
              <UserPlus className="h-4 w-4" />
            </div>
            <div>
              <h2 id="add-account-title" className="text-base font-semibold text-stone-100">
                Add Account
              </h2>
              <p className="text-xs text-stone-400">
                Sign in with another account on this server to switch quickly.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="rounded-lg p-1.5 text-stone-400 transition hover:bg-stone-900 hover:text-stone-200 disabled:opacity-50"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form ref={formRef} onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="add-acc-username"
              className="mb-1.5 block text-xs font-medium text-stone-300"
            >
              Username
            </label>
            <ClearableInput
              id="add-acc-username"
              name="username"
              type="text"
              required
              autoFocus={!initialUsername}
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              onClear={() => setUsername('')}
              clearLabel="Clear username"
              placeholder="username"
              className="w-full rounded-xl border border-stone-700/80 bg-stone-900 px-3.5 py-2.5 text-sm text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500/70 focus:ring-2 focus:ring-amber-500/20"
            />
          </div>

          <div>
            <label
              htmlFor="add-acc-password"
              className="mb-1.5 block text-xs font-medium text-stone-300"
            >
              Password
            </label>
            <div className="relative">
              <input
                id="add-acc-password"
                name="password"
                type={showPassword ? 'text' : 'password'}
                required
                autoFocus={!!initialUsername}
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full rounded-xl border border-stone-700/80 bg-stone-900 px-3.5 py-2.5 pr-10 text-sm text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500/70 focus:ring-2 focus:ring-amber-500/20"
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
              htmlFor="add-acc-device"
              className="mb-1.5 block text-xs font-medium text-stone-300"
            >
              Device Name
            </label>
            <ClearableInput
              id="add-acc-device"
              name="deviceName"
              type="text"
              autoComplete="off"
              value={deviceName}
              onChange={(e) => setDeviceName(e.target.value)}
              onClear={() => setDeviceName('')}
              clearLabel="Clear device name"
              placeholder="Chrome on Linux"
              className="w-full rounded-xl border border-stone-700/80 bg-stone-900 px-3.5 py-2.5 text-sm text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500/70 focus:ring-2 focus:ring-amber-500/20"
            />
          </div>

          {error && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="rounded-xl border border-stone-800 px-4 py-2 text-xs font-medium text-stone-300 transition hover:bg-stone-900 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || !username.trim() || !password}
              className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-60"
            >
              {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Sign In
            </button>
          </div>
        </form>
      </div>
    </Modal>
  );
}
