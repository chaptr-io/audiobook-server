import { Check, CloudOff, Loader2, RefreshCw, StickyNote } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PageHeader } from '../components/ui/PageHeader';
import { useHeaderBackAction } from '../context/HeaderBackContext';
import { api } from '../lib/api';
import { SERVER_RECONNECTED_EVENT } from '../lib/events';
import {
  readCachedNote,
  USER_NOTE_SYNCED_EVENT,
  type UserNoteSyncedEventDetail,
  writeCachedNote,
} from '../lib/notes-cache';
import { deletePendingNoteIfUnchanged, savePendingNote } from '../lib/offline-db';

export interface NotesPageProps {
  userId: string | null;
}

type SyncState = 'loading' | 'saved' | 'saving' | 'offline' | 'error';

const AUTO_SAVE_DEBOUNCE_MS = 600;
const MAX_NOTE_LENGTH = 200_000;

function notifyPendingSyncChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new window.CustomEvent('audiobook:pending-sync-changed'));
  }
}

function formatUpdatedAt(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

export function NotesPage({ userId }: NotesPageProps) {
  const initialCache = useMemo(() => readCachedNote(userId), [userId]);

  const [content, setContent] = useState<string>(() => initialCache?.content ?? '');
  const [updatedAt, setUpdatedAt] = useState<string | null>(() => initialCache?.updatedAt ?? null);
  const [syncState, setSyncState] = useState<SyncState>(() =>
    initialCache?.pendingSync ? 'offline' : 'loading'
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const latestContentRef = useRef(content);
  latestContentRef.current = content;

  const updatedAtRef = useRef(updatedAt);
  updatedAtRef.current = updatedAt;

  const userIdRef = useRef(userId);
  userIdRef.current = userId;

  const pendingSyncRef = useRef(Boolean(initialCache?.pendingSync));
  const debounceTimerRef = useRef<number | null>(null);
  const saveSeqRef = useRef(0);
  const loadSeqRef = useRef(0);
  const mountedRef = useRef(true);

  const syncToServer = useCallback(
    async (textToSave: string) => {
      const targetUserId = userId;
      if (!navigator.onLine) {
        pendingSyncRef.current = true;
        writeCachedNote(targetUserId, {
          content: textToSave,
          updatedAt: updatedAtRef.current,
          pendingSync: true,
        });
        if (mountedRef.current && userIdRef.current === targetUserId) {
          setSyncState('offline');
          setErrorMessage(null);
        }
        return;
      }

      const seq = ++saveSeqRef.current;
      if (mountedRef.current && userIdRef.current === targetUserId) {
        setSyncState('saving');
        setErrorMessage(null);
      }

      try {
        const res = await api.saveUserNote(textToSave);
        if (seq !== saveSeqRef.current || userIdRef.current !== targetUserId) return;
        pendingSyncRef.current = false;
        writeCachedNote(targetUserId, {
          content: res.content,
          updatedAt: res.updatedAt,
          pendingSync: false,
        });
        if (targetUserId) {
          void deletePendingNoteIfUnchanged(targetUserId, textToSave).then(
            notifyPendingSyncChanged
          );
        }
        if (mountedRef.current) {
          setUpdatedAt(res.updatedAt);
          updatedAtRef.current = res.updatedAt;
          setSyncState('saved');
          setErrorMessage(null);
        }
      } catch (err) {
        if (seq !== saveSeqRef.current || userIdRef.current !== targetUserId) return;
        pendingSyncRef.current = true;
        writeCachedNote(targetUserId, {
          content: textToSave,
          updatedAt: updatedAtRef.current,
          pendingSync: true,
        });
        if (targetUserId) {
          void savePendingNote(targetUserId, textToSave).then(notifyPendingSyncChanged);
        }
        if (mountedRef.current) {
          if (!navigator.onLine) {
            setSyncState('offline');
            setErrorMessage(null);
          } else {
            setSyncState('error');
            setErrorMessage(err instanceof Error ? err.message : 'Failed to sync note');
          }
        }
      }
    },
    [userId]
  );

  const loadFromServer = useCallback(async () => {
    const targetUserId = userId;
    if (!navigator.onLine) {
      if (mountedRef.current && userIdRef.current === targetUserId) {
        setSyncState('offline');
        setErrorMessage(null);
      }
      return;
    }

    const seq = ++loadSeqRef.current;
    if (mountedRef.current && userIdRef.current === targetUserId) {
      setSyncState('loading');
      setErrorMessage(null);
    }

    try {
      const res = await api.getUserNote();
      if (
        !mountedRef.current ||
        seq !== loadSeqRef.current ||
        userIdRef.current !== targetUserId ||
        pendingSyncRef.current
      ) {
        return;
      }
      setContent(res.content);
      latestContentRef.current = res.content;
      setUpdatedAt(res.updatedAt);
      updatedAtRef.current = res.updatedAt;
      writeCachedNote(targetUserId, {
        content: res.content,
        updatedAt: res.updatedAt,
        pendingSync: false,
      });
      setSyncState('saved');
      setErrorMessage(null);
    } catch (err) {
      if (
        !mountedRef.current ||
        seq !== loadSeqRef.current ||
        userIdRef.current !== targetUserId ||
        pendingSyncRef.current
      ) {
        return;
      }
      if (!navigator.onLine) {
        setSyncState('offline');
        setErrorMessage(null);
      } else {
        setSyncState('error');
        setErrorMessage(err instanceof Error ? err.message : 'Failed to load note');
      }
    }
  }, [userId]);

  // Flush pending note edits only on true unmount (never on userId switch)
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      if (pendingSyncRef.current && navigator.onLine) {
        const flushUserId = userIdRef.current;
        const contentToSave = latestContentRef.current;
        void api
          .saveUserNote(contentToSave)
          .then((res) => {
            const currentCached = readCachedNote(flushUserId);
            if (currentCached?.content !== contentToSave) return;
            writeCachedNote(flushUserId, {
              content: res.content,
              updatedAt: res.updatedAt,
              pendingSync: false,
            });
            if (flushUserId) {
              void deletePendingNoteIfUnchanged(flushUserId, contentToSave).then(
                notifyPendingSyncChanged
              );
            }
          })
          .catch(() => {
            const currentCached = readCachedNote(flushUserId);
            if (currentCached?.content !== contentToSave) return;
            writeCachedNote(flushUserId, {
              content: contentToSave,
              updatedAt: currentCached.updatedAt,
              pendingSync: true,
            });
            if (flushUserId) {
              void savePendingNote(flushUserId, contentToSave).then(notifyPendingSyncChanged);
            }
          });
      } else if (pendingSyncRef.current && userIdRef.current) {
        void savePendingNote(userIdRef.current, latestContentRef.current).then(
          notifyPendingSyncChanged
        );
      }
    };
  }, []);

  // Re-hydrate when userId changes and fetch latest from server
  useEffect(() => {
    const cached = readCachedNote(userId);
    if (cached) {
      setContent(cached.content);
      latestContentRef.current = cached.content;
      setUpdatedAt(cached.updatedAt);
      updatedAtRef.current = cached.updatedAt;
      pendingSyncRef.current = cached.pendingSync;
    } else {
      setContent('');
      latestContentRef.current = '';
      setUpdatedAt(null);
      updatedAtRef.current = null;
      pendingSyncRef.current = false;
    }

    if (!navigator.onLine) {
      setSyncState('offline');
      setErrorMessage(null);
    } else if (pendingSyncRef.current) {
      void syncToServer(latestContentRef.current);
    } else {
      void loadFromServer();
    }

    return () => {
      loadSeqRef.current += 1;
      saveSeqRef.current += 1;
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
    };
  }, [loadFromServer, syncToServer, userId]);

  // Auto-sync when coming back online or when a background offline queue flush completes
  useEffect(() => {
    const handleOnline = () => {
      if (pendingSyncRef.current) {
        void syncToServer(latestContentRef.current);
      } else {
        void loadFromServer();
      }
    };
    const handleOffline = () => {
      setSyncState('offline');
    };
    const handleBackgroundNoteSynced = (event: Event) => {
      const detail = (event as CustomEvent<UserNoteSyncedEventDetail>).detail;
      if (!detail || detail.userId !== userIdRef.current) return;
      if (latestContentRef.current !== detail.content) return;
      pendingSyncRef.current = false;
      setUpdatedAt(detail.updatedAt);
      updatedAtRef.current = detail.updatedAt;
      setSyncState('saved');
      setErrorMessage(null);
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener(SERVER_RECONNECTED_EVENT, handleOnline);
    window.addEventListener(USER_NOTE_SYNCED_EVENT, handleBackgroundNoteSynced);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener(SERVER_RECONNECTED_EVENT, handleOnline);
      window.removeEventListener(USER_NOTE_SYNCED_EVENT, handleBackgroundNoteSynced);
    };
  }, [loadFromServer, syncToServer]);

  const handleChange = (nextValue: string) => {
    const clamped =
      nextValue.length > MAX_NOTE_LENGTH ? nextValue.slice(0, MAX_NOTE_LENGTH) : nextValue;
    setContent(clamped);
    latestContentRef.current = clamped;
    pendingSyncRef.current = true;
    writeCachedNote(userId, {
      content: clamped,
      updatedAt,
      pendingSync: true,
    });

    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
    }

    if (!navigator.onLine) {
      setSyncState('offline');
      if (userId) {
        void savePendingNote(userId, clamped).then(notifyPendingSyncChanged);
      }
      return;
    }

    setSyncState('saving');
    debounceTimerRef.current = window.setTimeout(() => {
      debounceTimerRef.current = null;
      void syncToServer(latestContentRef.current);
    }, AUTO_SAVE_DEBOUNCE_MS);
  };

  const wordCount = useMemo(() => {
    const trimmed = content.trim();
    if (!trimmed) return 0;
    return trimmed.split(/\s+/).length;
  }, [content]);

  const formattedUpdatedAt = formatUpdatedAt(updatedAt);

  useHeaderBackAction({ to: '/', label: 'Back to Home' });

  return (
    <div className="space-y-4">
      <PageHeader
        singleRow
        innerClassName="mx-auto max-w-6xl"
        left={
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-amber-500/30 bg-amber-500/10 text-amber-300">
              <StickyNote className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h1 className="truncate text-lg font-bold text-stone-100">Notes</h1>
              <p className="hidden text-xs text-stone-400 sm:block">
                Personal scratchpad synced to your account
              </p>
            </div>
          </div>
        }
        controls={
          <div className="flex items-center gap-2">
            {syncState === 'loading' && (
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-stone-800 bg-stone-900/80 px-2.5 py-1 text-xs text-stone-400">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Loading…
              </span>
            )}
            {syncState === 'saving' && (
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-stone-800 bg-stone-900/80 px-2.5 py-1 text-xs text-amber-300">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Saving…
              </span>
            )}
            {syncState === 'saved' && (
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-xs text-emerald-300">
                <Check className="h-3.5 w-3.5" />
                Saved
              </span>
            )}
            {syncState === 'offline' && (
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-xs text-amber-300">
                <CloudOff className="h-3.5 w-3.5" />
                Saved locally · Offline
              </span>
            )}
            {syncState === 'error' && (
              <button
                type="button"
                onClick={() => {
                  if (pendingSyncRef.current) {
                    void syncToServer(latestContentRef.current);
                  } else {
                    void loadFromServer();
                  }
                }}
                title={
                  errorMessage ??
                  (pendingSyncRef.current ? 'Retry saving note' : 'Retry loading note')
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/40 bg-red-500/15 px-2.5 py-1 text-xs font-medium text-red-200 transition hover:bg-red-500/25"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Sync failed · Retry
              </button>
            )}
          </div>
        }
      />
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4">
        {/* Scratchpad Editor */}
        <div className="flex flex-col overflow-hidden rounded-2xl border border-stone-800/80 bg-stone-900/50 shadow-sm focus-within:border-amber-500/40">
          <textarea
            id="user-notes-scratchpad"
            name="notes"
            value={content}
            onChange={(e) => handleChange(e.target.value)}
            placeholder="Jot down book ideas, listening notes, quotes, or reminders…"
            aria-label="Personal notes scratchpad"
            spellCheck
            className="min-h-[55vh] w-full resize-y bg-transparent p-4 text-sm leading-relaxed text-stone-100 placeholder:text-stone-500 focus:outline-none sm:min-h-[62vh] sm:p-5 sm:text-[15px]"
          />
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-stone-800/80 bg-stone-950/40 px-4 py-2 text-[11px] text-stone-400">
            <div className="flex items-center gap-3">
              <span>
                {wordCount} {wordCount === 1 ? 'word' : 'words'}
              </span>
              <span>
                {content.length.toLocaleString()} / {MAX_NOTE_LENGTH.toLocaleString()} chars
              </span>
            </div>
            {formattedUpdatedAt && <span>Updated {formattedUpdatedAt}</span>}
          </div>
        </div>
      </div>
    </div>
  );
}
