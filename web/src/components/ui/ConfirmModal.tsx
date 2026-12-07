import { AlertTriangle, HelpCircle, Loader2, Trash2, X } from 'lucide-react';
import { type ReactNode, useEffect, useId, useState } from 'react';
import { useModalBackHandler } from '../../lib/useModalBackHandler';

export type ConfirmModalTone = 'danger' | 'warning' | 'default';

export interface ConfirmModalProps {
  title: string;
  message: ReactNode;
  confirmLabel?: string;
  confirmingLabel?: string;
  cancelLabel?: string;
  tone?: ConfirmModalTone;
  icon?: ReactNode;
  busy?: boolean;
  onConfirm: () => Promise<void> | void;
  onClose: () => void;
}

const TONE_STYLES: Record<ConfirmModalTone, { iconBg: string; confirmBtn: string }> = {
  danger: {
    iconBg: 'bg-rose-500/15 text-rose-400',
    confirmBtn: 'bg-rose-600 text-white hover:bg-rose-500',
  },
  warning: {
    iconBg: 'bg-amber-500/15 text-amber-400',
    confirmBtn: 'bg-amber-500 text-stone-950 hover:bg-amber-400',
  },
  default: {
    iconBg: 'bg-stone-800 text-stone-200',
    confirmBtn: 'bg-stone-100 text-stone-950 hover:bg-stone-50',
  },
};

function DefaultToneIcon({ tone }: { tone: ConfirmModalTone }) {
  if (tone === 'danger') return <Trash2 className="h-4 w-4" />;
  if (tone === 'warning') return <AlertTriangle className="h-4 w-4" />;
  return <HelpCircle className="h-4 w-4" />;
}

export function ConfirmModal({
  title,
  message,
  confirmLabel = 'Confirm',
  confirmingLabel,
  cancelLabel = 'Cancel',
  tone = 'danger',
  icon,
  busy: externalBusy = false,
  onConfirm,
  onClose,
}: ConfirmModalProps) {
  const titleId = useId();
  const [submitting, setSubmitting] = useState(false);
  const isBusy = externalBusy || submitting;

  useModalBackHandler(onClose, { canClose: () => !isBusy });

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isBusy) onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isBusy, onClose]);

  const handleConfirm = async () => {
    if (isBusy) return;
    setSubmitting(true);
    try {
      await onConfirm();
    } finally {
      setSubmitting(false);
    }
  };

  const styles = TONE_STYLES[tone];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onClick={() => {
        if (!isBusy) onClose();
      }}
      className="animate-backdrop-in fixed inset-0 z-[60] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="animate-modal-in w-full max-w-sm overflow-hidden rounded-2xl border border-stone-800 bg-stone-900 theme-modal-shadow"
      >
        <div className="flex items-center justify-between gap-3 border-b border-stone-800 px-5 py-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <div
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${styles.iconBg}`}
            >
              {icon ?? <DefaultToneIcon tone={tone} />}
            </div>
            <h2 id={titleId} className="truncate text-base font-semibold text-stone-100">
              {title}
            </h2>
          </div>
          <button
            type="button"
            disabled={isBusy}
            onClick={onClose}
            aria-label={`Close ${title}`}
            className="shrink-0 rounded-lg p-1.5 text-stone-400 transition hover:bg-stone-800 hover:text-stone-100 disabled:opacity-50"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="px-5 py-4 text-xs leading-relaxed text-stone-300">{message}</div>

        <div className="flex items-center justify-end gap-2 border-t border-stone-800 bg-stone-950/60 px-5 py-3.5">
          <button
            type="button"
            disabled={isBusy}
            onClick={onClose}
            className="rounded-xl border border-stone-700 bg-stone-900 px-4 py-2 text-xs font-medium text-stone-300 transition hover:bg-stone-800 disabled:opacity-50"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={isBusy}
            onClick={handleConfirm}
            className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold transition disabled:opacity-50 ${styles.confirmBtn}`}
          >
            {isBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {isBusy ? (confirmingLabel ?? `${confirmLabel}…`) : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
