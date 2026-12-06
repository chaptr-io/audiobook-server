import { AlertCircle, ExternalLink, Link2, Loader2, RefreshCw, Unlink } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ApiError, api } from '../../lib/api';
import type { HardcoverBookMapping } from '../../types/api';
import { ConfirmModal } from '../ui/ConfirmModal';
import { HardcoverMatchModal } from './HardcoverMatchModal';

interface HardcoverBookRowProps {
  bookId: string;
  bookTitle: string;
  bookAuthor: string | null;
}

export function HardcoverBookRow({ bookId, bookTitle, bookAuthor }: HardcoverBookRowProps) {
  const [enabled, setEnabled] = useState(false);
  const [mapping, setMapping] = useState<HardcoverBookMapping | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [unlinking, setUnlinking] = useState(false);
  const [matchModalOpen, setMatchModalOpen] = useState(false);
  const [unlinkModalOpen, setUnlinkModalOpen] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await api.getBookHardcoverStatus(bookId);
      setEnabled(res.enabled);
      setMapping(res.mapping);
    } catch {
      setEnabled(false);
    }
  }, [bookId]);

  useEffect(() => {
    setFeedback(null);
    void load();
  }, [load]);

  if (!enabled) return null;

  const handleSyncNow = async () => {
    setSyncing(true);
    setFeedback(null);
    try {
      const res = await api.syncBookToHardcover(bookId);
      if (res.mapping) setMapping(res.mapping);
      setFeedback({
        type: res.status === 'failed' ? 'error' : 'ok',
        text: res.message,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Hardcover sync failed',
      });
    } finally {
      setSyncing(false);
    }
  };

  const handleUnlink = async () => {
    setUnlinking(true);
    setFeedback(null);
    try {
      await api.unlinkBookHardcoverMatch(bookId);
      setMapping(null);
      setUnlinkModalOpen(false);
      setFeedback({ type: 'ok', text: 'Unlinked from Hardcover.' });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Failed to unlink',
      });
    } finally {
      setUnlinking(false);
    }
  };

  return (
    <>
      <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">Hardcover</dt>
      <dd className="min-w-0 space-y-1.5 text-stone-200">
        <div className="flex flex-wrap items-center gap-2">
          {mapping ? (
            <>
              <a
                href={mapping.hardcoverUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-amber-300/90 underline decoration-amber-400/40 underline-offset-4 transition hover:text-amber-200"
              >
                <span className="max-w-[220px] truncate">
                  {mapping.hardcoverTitle || `Book #${mapping.hardcoverBookId}`}
                </span>
                <ExternalLink aria-hidden="true" className="h-3 w-3 shrink-0" />
              </a>
              <button
                type="button"
                onClick={() => void handleSyncNow()}
                disabled={syncing}
                className="inline-flex items-center gap-1 rounded-md border border-stone-700 bg-stone-800/80 px-2 py-0.5 text-[11px] font-medium text-stone-200 transition hover:bg-stone-700 disabled:opacity-50"
              >
                {syncing ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <RefreshCw className="h-3 w-3" />
                )}
                Sync
              </button>
              <button
                type="button"
                onClick={() => setMatchModalOpen(true)}
                className="inline-flex items-center gap-1 rounded-md border border-stone-700 bg-stone-800/80 px-2 py-0.5 text-[11px] font-medium text-stone-300 transition hover:bg-stone-700"
              >
                <Link2 className="h-3 w-3" />
                Change
              </button>
              <button
                type="button"
                onClick={() => setUnlinkModalOpen(true)}
                aria-label="Unlink Hardcover book"
                className="inline-flex items-center gap-1 rounded-md border border-stone-800 bg-stone-900 px-1.5 py-0.5 text-[11px] text-stone-400 transition hover:border-rose-500/40 hover:text-rose-300"
              >
                <Unlink className="h-3 w-3" />
              </button>
            </>
          ) : (
            <>
              <span className="text-xs text-stone-400">Not linked</span>
              <button
                type="button"
                onClick={() => setMatchModalOpen(true)}
                className="inline-flex items-center gap-1 rounded-md border border-stone-700 bg-stone-800/80 px-2 py-0.5 text-[11px] font-medium text-amber-300 transition hover:bg-stone-700"
              >
                <Link2 className="h-3 w-3" />
                Match
              </button>
              <button
                type="button"
                onClick={() => void handleSyncNow()}
                disabled={syncing}
                className="inline-flex items-center gap-1 rounded-md border border-stone-700 bg-stone-800/80 px-2 py-0.5 text-[11px] font-medium text-stone-200 transition hover:bg-stone-700 disabled:opacity-50"
              >
                {syncing ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <RefreshCw className="h-3 w-3" />
                )}
                Auto-Sync
              </button>
            </>
          )}
        </div>

        {mapping?.lastError && !feedback && (
          <p className="flex items-center gap-1 text-[11px] text-rose-300">
            <AlertCircle className="h-3 w-3 shrink-0" />
            <span>{mapping.lastError}</span>
          </p>
        )}

        {feedback && (
          <p
            className={`text-[11px] ${
              feedback.type === 'error' ? 'text-rose-300' : 'text-emerald-300'
            }`}
          >
            {feedback.text}
          </p>
        )}
      </dd>

      <HardcoverMatchModal
        isOpen={matchModalOpen}
        bookId={bookId}
        bookTitle={bookTitle}
        bookAuthor={bookAuthor}
        currentMapping={mapping}
        onClose={() => setMatchModalOpen(false)}
        onMatched={(updated, syncMessage) => {
          setMapping(updated);
          setFeedback({
            type: 'ok',
            text: syncMessage || 'Linked to Hardcover.',
          });
        }}
      />

      {unlinkModalOpen && (
        <ConfirmModal
          title="Unlink from Hardcover?"
          message="This removes the local link between this audiobook and Hardcover. Nothing will be deleted from your Hardcover account."
          confirmLabel="Unlink"
          tone="danger"
          busy={unlinking}
          onClose={() => setUnlinkModalOpen(false)}
          onConfirm={() => void handleUnlink()}
        />
      )}
    </>
  );
}
