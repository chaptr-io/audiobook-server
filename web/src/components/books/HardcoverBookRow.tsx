import {
  AlertCircle,
  ExternalLink,
  Link2,
  Loader2,
  MoreHorizontal,
  RefreshCw,
  Unlink,
} from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { ApiError, api } from '../../lib/api';
import { usePopoverDismiss } from '../../lib/usePopoverDismiss';
import { usePopoverPosition } from '../../lib/usePopoverPosition';
import type { BookHardcoverStatusResponse, HardcoverBookMapping } from '../../types/api';
import { ConfirmModal } from '../ui/ConfirmModal';
import { HardcoverMatchModal } from './HardcoverMatchModal';

const HARDCOVER_ENABLED_STORAGE_PREFIX = 'audiobook:hardcover-enabled:';
const lastKnownHardcoverEnabledByUser = new Map<string, boolean>();
export const DEFAULT_HARDCOVER_MIN_PROGRESS_PERCENT = 5;

export interface HardcoverRowVisibilityInput {
  hasMapping: boolean;
  isFinished: boolean;
  overallPositionSec: number;
  durationSec: number;
  minProgressPercent?: number | null;
}

export function shouldShowHardcoverBookRow({
  hasMapping,
  isFinished,
  overallPositionSec,
  durationSec,
  minProgressPercent,
}: HardcoverRowVisibilityInput): boolean {
  if (hasMapping || isFinished) return true;
  const posSec = Math.max(0, Number.isFinite(overallPositionSec) ? overallPositionSec : 0);
  if (posSec <= 0) return false;
  const durSec = Math.max(0, Number.isFinite(durationSec) ? durationSec : 0);
  if (durSec <= 0) {
    return posSec >= 60;
  }
  const threshold =
    typeof minProgressPercent === 'number' && Number.isFinite(minProgressPercent)
      ? Math.max(0, Math.min(100, minProgressPercent))
      : DEFAULT_HARDCOVER_MIN_PROGRESS_PERCENT;
  return (posSec / durSec) * 100 >= threshold;
}

function readKnownHardcoverEnabled(userCacheKey: string): boolean {
  const mem = lastKnownHardcoverEnabledByUser.get(userCacheKey);
  if (mem !== undefined) return mem;
  try {
    const raw = window.localStorage.getItem(`${HARDCOVER_ENABLED_STORAGE_PREFIX}${userCacheKey}`);
    if (raw === '1') {
      lastKnownHardcoverEnabledByUser.set(userCacheKey, true);
      return true;
    }
    if (raw === '0') {
      lastKnownHardcoverEnabledByUser.set(userCacheKey, false);
      return false;
    }
  } catch {
    // ignore storage errors
  }
  return false;
}

function writeKnownHardcoverEnabled(userCacheKey: string, enabled: boolean): void {
  lastKnownHardcoverEnabledByUser.set(userCacheKey, enabled);
  try {
    window.localStorage.setItem(
      `${HARDCOVER_ENABLED_STORAGE_PREFIX}${userCacheKey}`,
      enabled ? '1' : '0'
    );
  } catch {
    // ignore storage errors
  }
}

export function clearHardcoverEnabledCache(options?: { clearStorage?: boolean }): void {
  lastKnownHardcoverEnabledByUser.clear();
  if (options?.clearStorage !== false) {
    try {
      for (let i = window.localStorage.length - 1; i >= 0; i--) {
        const key = window.localStorage.key(i);
        if (key?.startsWith(HARDCOVER_ENABLED_STORAGE_PREFIX)) {
          window.localStorage.removeItem(key);
        }
      }
    } catch {
      // ignore storage errors
    }
  }
}

interface HardcoverBookRowProps {
  bookId: string;
  bookTitle: string;
  bookAuthor: string | null;
  userId?: string | null;
  isFinished?: boolean;
  overallPositionSec?: number;
  durationSec?: number;
  initialStatus?: BookHardcoverStatusResponse | null;
  loadingDetail?: boolean;
  onMappingChanged?: (mapping: HardcoverBookMapping | null) => void;
}

export function HardcoverBookRow({
  bookId,
  bookTitle,
  bookAuthor,
  userId,
  isFinished = false,
  overallPositionSec = 0,
  durationSec = 0,
  initialStatus,
  loadingDetail = false,
  onMappingChanged,
}: HardcoverBookRowProps) {
  const userCacheKey = userId ?? '__default__';
  const [localStatus, setLocalStatus] = useState<{
    bookId: string;
    enabled: boolean;
    minProgressPercent?: number;
    mapping: HardcoverBookMapping | null;
  } | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [unlinking, setUnlinking] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [matchModalOpen, setMatchModalOpen] = useState(false);
  const [unlinkModalOpen, setUnlinkModalOpen] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);

  const menuContainerRef = useRef<HTMLDivElement | null>(null);
  const menuTriggerRef = useRef<HTMLButtonElement | null>(null);
  const menuPanelRef = useRef<HTMLDivElement | null>(null);
  const menuId = useId();

  const popoverStyle = usePopoverPosition({
    open: menuOpen,
    anchorRef: menuContainerRef,
    panelRef: menuPanelRef,
    align: 'right',
    side: 'bottom',
    offset: 6,
  });

  const closeMenu = useCallback(() => setMenuOpen(false), []);
  usePopoverDismiss({
    open: menuOpen,
    containerRef: menuContainerRef,
    onClose: closeMenu,
    returnFocusRef: menuTriggerRef,
  });

  // Record known enabled state whenever initialStatus arrives from BookDetail
  useEffect(() => {
    if (initialStatus != null) {
      writeKnownHardcoverEnabled(userCacheKey, initialStatus.enabled);
    }
  }, [initialStatus, userCacheKey]);

  // Reset transient feedback/local overrides and open modals when switching books
  useEffect(() => {
    setFeedback(null);
    setMenuOpen(false);
    setMatchModalOpen(false);
    setUnlinkModalOpen(false);
    setLocalStatus((prev) => (prev?.bookId === bookId ? prev : null));
  }, [bookId]);

  // Fallback fetch only when full detail is loaded without embedded hardcover status
  // (e.g. offline cache or older server response)
  useEffect(() => {
    if (initialStatus != null || loadingDetail) return;
    let active = true;
    void api
      .getBookHardcoverStatus(bookId)
      .then((res) => {
        if (!active) return;
        writeKnownHardcoverEnabled(userCacheKey, res.enabled);
        setLocalStatus({
          bookId,
          enabled: res.enabled,
          minProgressPercent: res.minProgressPercent,
          mapping: res.mapping,
        });
      })
      .catch(() => {
        if (!active) return;
        setLocalStatus({ bookId, enabled: false, mapping: null });
      });
    return () => {
      active = false;
    };
  }, [bookId, initialStatus, loadingDetail, userCacheKey]);

  const resolvedStatus =
    localStatus?.bookId === bookId
      ? localStatus
      : initialStatus != null
        ? {
            bookId,
            enabled: initialStatus.enabled,
            minProgressPercent: initialStatus.minProgressPercent,
            mapping: initialStatus.mapping,
          }
        : null;

  const knownEnabled = readKnownHardcoverEnabled(userCacheKey);

  if (!resolvedStatus) {
    if (
      !knownEnabled ||
      !shouldShowHardcoverBookRow({
        hasMapping: false,
        isFinished,
        overallPositionSec,
        durationSec,
      })
    ) {
      return null;
    }
    return (
      <>
        <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">Hardcover</dt>
        <dd className="min-w-0 text-stone-200">
          <div className="flex h-6 min-w-0 items-center">
            <span
              aria-hidden="true"
              className="inline-block h-4 w-28 animate-pulse rounded bg-stone-800/70"
            />
          </div>
        </dd>
      </>
    );
  }

  if (!resolvedStatus.enabled) return null;

  const mapping = resolvedStatus.mapping;

  if (
    !shouldShowHardcoverBookRow({
      hasMapping: Boolean(mapping),
      isFinished,
      overallPositionSec,
      durationSec,
      minProgressPercent: resolvedStatus.minProgressPercent,
    })
  ) {
    return null;
  }

  const handleSyncNow = async () => {
    setSyncing(true);
    setFeedback(null);
    try {
      const res = await api.syncBookToHardcover(bookId);
      if (res.mapping) {
        setLocalStatus({
          bookId,
          enabled: true,
          minProgressPercent: resolvedStatus.minProgressPercent,
          mapping: res.mapping,
        });
        onMappingChanged?.(res.mapping);
      }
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
      setLocalStatus({
        bookId,
        enabled: true,
        minProgressPercent: resolvedStatus.minProgressPercent,
        mapping: null,
      });
      onMappingChanged?.(null);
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
      <dd className="min-w-0 space-y-1 text-stone-200">
        <div className="flex min-w-0 items-center gap-1.5">
          {mapping ? (
            <>
              <a
                href={mapping.hardcoverUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="group/hc inline-flex min-w-0 items-center gap-1.5 text-amber-300/90 transition hover:text-amber-200"
              >
                <span className="truncate">
                  {mapping.hardcoverTitle || `Book #${mapping.hardcoverBookId}`}
                </span>
                <ExternalLink
                  aria-hidden="true"
                  className="h-3 w-3 shrink-0 text-amber-400/70 transition group-hover/hc:text-amber-200"
                />
              </a>

              <div ref={menuContainerRef} className="relative shrink-0">
                <button
                  ref={menuTriggerRef}
                  type="button"
                  disabled={syncing}
                  aria-haspopup="menu"
                  aria-expanded={menuOpen}
                  aria-controls={menuOpen ? menuId : undefined}
                  aria-label="Hardcover actions"
                  title={syncing ? 'Syncing to Hardcover…' : 'Hardcover actions'}
                  onClick={() => setMenuOpen((prev) => !prev)}
                  className={`inline-flex h-6 w-6 items-center justify-center rounded-md transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60 disabled:opacity-60 ${
                    menuOpen
                      ? 'bg-stone-800 text-stone-100'
                      : 'text-stone-400 hover:bg-stone-800/80 hover:text-stone-200'
                  }`}
                >
                  {syncing ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" />
                  ) : (
                    <MoreHorizontal className="h-3.5 w-3.5" />
                  )}
                </button>

                {menuOpen && (
                  <div
                    id={menuId}
                    ref={menuPanelRef}
                    role="menu"
                    aria-label="Hardcover actions"
                    style={popoverStyle}
                    className="animate-popover-in theme-popover-shadow absolute z-40 w-44 rounded-xl border border-stone-700/80 bg-stone-900/95 py-1 backdrop-blur-xl"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      disabled={syncing}
                      onClick={() => {
                        setMenuOpen(false);
                        void handleSyncNow();
                      }}
                      className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs font-medium text-stone-200 transition hover:bg-stone-800/80 disabled:opacity-50"
                    >
                      <RefreshCw className="h-3.5 w-3.5 shrink-0 text-stone-400" />
                      <span>Sync now</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        setMatchModalOpen(true);
                      }}
                      className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs font-medium text-stone-200 transition hover:bg-stone-800/80"
                    >
                      <Link2 className="h-3.5 w-3.5 shrink-0 text-stone-400" />
                      <span>Change match</span>
                    </button>
                    <div role="separator" className="my-1 border-t border-stone-800/90" />
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        setUnlinkModalOpen(true);
                      }}
                      className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs font-medium text-rose-300 transition hover:bg-rose-500/10"
                    >
                      <Unlink className="h-3.5 w-3.5 shrink-0" />
                      <span>Unlink</span>
                    </button>
                  </div>
                )}
              </div>
            </>
          ) : (
            <>
              <span className="text-stone-500">Not linked</span>
              <span aria-hidden="true" className="text-stone-600">
                ·
              </span>
              <button
                type="button"
                onClick={() => setMatchModalOpen(true)}
                className="text-xs font-medium text-amber-300/90 transition hover:text-amber-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60"
              >
                Match
              </button>
              <button
                type="button"
                onClick={() => void handleSyncNow()}
                disabled={syncing}
                aria-label="Auto-sync to Hardcover"
                title={syncing ? 'Syncing to Hardcover…' : 'Auto-sync to Hardcover'}
                className="inline-flex h-6 w-6 items-center justify-center rounded-md text-stone-400 transition hover:bg-stone-800/80 hover:text-stone-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60 disabled:opacity-50"
              >
                {syncing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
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
          setLocalStatus({
            bookId,
            enabled: true,
            minProgressPercent: resolvedStatus.minProgressPercent,
            mapping: updated,
          });
          onMappingChanged?.(updated);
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
